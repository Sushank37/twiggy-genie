import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma } from "@prisma/client";
import { limits, type Limits } from "@twiggy/contracts";
import { bill, recovery, tighten, type Line } from "./bill";
import { Fault, locked, invalidate, fingerprint, json, type Tx } from "./core";
// One request-scoped accumulator. No identity or cart data crosses the tool boundary.
export const billingTime = new AsyncLocalStorage<{ ms: number }>();
function measuredBill(...args: Parameters<typeof bill>) {
  const timing = billingTime.getStore();
  if (!timing) return bill(...args);
  const start = performance.now();
  try {
    return bill(...args);
  } finally {
    timing.ms += performance.now() - start;
  }
}
const venue = { restaurant: { omit: { description: true } } } as const;
export async function state(tx: Tx, ownerId: string) {
  const p = await tx.evalUser.findUniqueOrThrow({
    where: { id: ownerId },
    include: {
      account: { select: { ownerId: true } },
      addresses: { where: { selected: true } },
    },
  });
  const c = await tx.cart.upsert({
    where: { ownerId },
    create: { ownerId },
    update: {},
    include: { items: true },
  });
  const a = p.addresses[0];
  const address = {
    label: a?.label ?? "Evaluation location",
    street: a?.street ?? p.city,
    city: p.city,
    lat: p.lat,
    lng: p.lng,
  };
  return { tx, p, c, address };
}
export type State = Awaited<ReturnType<typeof state>>;
export async function quote(
  s: State,
  quantities = new Map(s.c.items.map((i) => [i.dishId, i.quantity])),
  q = limits.parse(s.c.constraints),
) {
  const { tx, p, c, address } = s;
  const ids = [...quantities.keys()].sort();
  if (ids.length) {
    // Share locks keep prices and open flags stable through commit.
    await tx.$queryRaw`SELECT d.id FROM "Dish" d JOIN "Restaurant" r ON r.id=d.restaurant_id WHERE d.id IN (${Prisma.join(ids)}) ORDER BY d.id FOR SHARE OF d,r`;
  }
  const dishes = await tx.dish.findMany({
    where: { id: { in: ids } },
    include: venue,
    orderBy: { id: "asc" },
  });
  if (dishes.length !== ids.length)
    throw new Fault("ITEM_UNAVAILABLE", {
      dish_ids: ids.filter((id) => !dishes.some((d) => d.id === id)),
    });
  const lines = dishes.map((dish) => ({
    dish,
    quantity: quantities.get(dish.id)!,
  }));
  const existing = lines.find((l) =>
    c.items.some((i) => i.dishId === l.dish.id),
  );
  if (
    existing &&
    lines.some((l) => l.dish.restaurant_id !== existing.dish.restaurant_id)
  ) {
    throw new Fault("RESTAURANT_CONFLICT", {
      current_restaurant: existing.dish.restaurant.name,
      action: "Clear the current cart first to switch restaurants.",
    });
  }
  const view = {
    ...measuredBill(p, lines, q),
    cart_id: c.id,
    version: c.version,
    address,
    diet: p.diet,
    allergens: p.allergens,
  };
  return { view, lines };
}
export type CartView = Awaited<ReturnType<typeof quote>>["view"];
export async function guard(
  s: State,
  view: CartView,
  lines: Line[],
  dishId?: string,
) {
  if (!lines.length) throw new Fault("CART_EMPTY");
  const code = view.reasons.find((r) => r !== "BUDGET_EXCEEDED");
  const conflicts = {
    items: view.items.filter((i) => i.reasons.length),
    reasons: view.reasons,
  };
  if (view.reasons.includes("BUDGET_EXCEEDED")) {
    const focus =
      lines.find((l) => l.dish.id === dishId) ??
      lines.reduce((a, b) =>
        a.quantity * a.dish.pricePaise > b.quantity * b.dish.pricePaise ? a : b,
      );
    const candidates = await s.tx.dish.findMany({
      where: { restaurant_id: focus.dish.restaurant_id },
      include: venue,
    });
    throw new Fault(code ?? "BUDGET_EXCEEDED", {
      ...conflicts,
      focus: view.items.find((i) => i.dish_id === focus.dish.id),
      proposed_inr: view.total_inr,
      budget_inr: view.budget_inr,
      shortfall_inr: -view.remaining_inr,
      ...recovery(s.p, lines, view.constraints, focus, candidates),
    });
  }
  if (code) throw new Fault(code, conflicts);
}
export async function save(s: State, lines: Line[], q: Limits) {
  const { tx, c } = s;
  await invalidate(tx, c.id);
  await tx.cartItem.deleteMany({ where: { cartId: c.id } });
  if (lines.length)
    await tx.cartItem.createMany({
      data: lines.map((l) => ({
        dishId: l.dish.id,
        cartId: c.id,
        quantity: l.quantity,
        version: c.version + 1,
      })),
    });
  await tx.cart.update({
    where: { id: c.id },
    data: {
      version: { increment: 1 },
      constraints: json(q),
    },
  });
}
export function cart(ownerId: string) {
  return locked(
    ownerId,
    async (tx) => (await quote(await state(tx, ownerId))).view,
  );
}
type Edit = {
  op:
    | "add"
    | "set"
    | "remove"
    | "clear"
    | "swap"
    | "reorder"
    | "switch"
    | "limit"
    | "deadline"
    | "meal"
    | "retain";
  items?: { dish_id: string; quantity: number; expected_unit_inr: number }[];
  deliver_by?: string | null;
  proposal?: string;
  dish_id?: string;
  replace_dish_id?: string;
  quantity?: number;
  expected_cart_version?: number;
  constraints?: Limits;
  orderId?: string;
};
export function mutate(ownerId: string, e: Edit, key?: string) {
  return locked(ownerId, async (tx) => {
    const s = await state(tx, ownerId),
      { c } = s;
    const cartId = c.id;
    if (key) {
      const prev = await tx.idempotencyRecord.findUnique({
        where: { cartId_key: { cartId, key } },
      });
      if (prev) {
        if (prev.fingerprint !== fingerprint(e))
          throw new Fault("IDEMPOTENCY_CONFLICT");
        return { ...(await quote(s)).view, replayed: true };
      }
    }
    if (
      e.expected_cart_version !== undefined &&
      c.version !== e.expected_cart_version
    )
      throw new Fault("CART_CHANGED", { version: c.version });
    if (e.op === "add" && !key && e.expected_cart_version === undefined)
      throw new Fault("IDEMPOTENCY_REQUIRED", {}, 400);
    const quantities = new Map(c.items.map((i) => [i.dishId, i.quantity]));
    const id = e.dish_id!,
      old = quantities.get(id);
    let q = tighten(limits.parse(c.constraints), e.constraints);
    const previous = new Map<string, number>();
    let originalVenue: string | undefined;
    // A cross-venue edit can only quote a replacement. Applying the quote
    // requires a distinct, versioned command under the same owner lock.
    if (
      e.op === "switch" ||
      (quantities.size &&
        (e.op === "add" ||
          (e.op === "swap" && quantities.has(e.replace_dish_id!))))
    ) {
      const target = await tx.dish.findUnique({
        where: { id },
        select: { restaurant_id: true },
      });
      const current = await tx.dish.findUnique({
        where: { id: c.items[0]?.dishId ?? "" },
        select: { restaurant_id: true },
      });
      if (!target) throw new Fault("ITEM_UNAVAILABLE");
      if (current && current.restaurant_id !== target.restaurant_id) {
        const count =
          e.quantity ??
          (e.op === "swap" ? quantities.get(e.replace_dish_id!)! : 1);
        if (!Number.isInteger(count) || count < 1 || count > 50)
          throw new Fault("INVALID_QUANTITY");
        const before = (await quote(s)).view;
        const proposed = await quote(s, new Map([[id, count]]), q);
        const next = proposed.view;
        const proposal = fingerprint({
          cartId,
          version: c.version,
          revision: s.p.revision,
          before: before.items,
          source: before.restaurant,
          target: next.restaurant,
          items: next.items,
          q,
        });
        await guard(s, next, proposed.lines, id);
        if (e.op !== "switch")
          throw new Fault("RESTAURANT_CONFLICT", {
            current_restaurant: before.restaurant!.name,
            action:
              "Disclose every removal and the new total. Ask before switching.",
            replacement: {
              proposal,
              restaurant: next.restaurant,
              item: next.items[0],
              version: c.version,
            },
          });
        if (
          !key ||
          e.expected_cart_version !== c.version ||
          proposal !== e.proposal
        )
          throw new Fault("CART_CHANGED");
      } else if (e.op === "switch") throw new Fault("CART_CHANGED");
    }
    switch (e.op) {
      case "meal": {
        const items = e.items ?? [];
        const lines = new Map(items.map((i) => [i.dish_id, i.quantity]));
        if (
          !key ||
          c.version !== e.expected_cart_version ||
          !items.length ||
          lines.size !== items.length
        )
          throw new Fault("INVALID_MEAL");
        const target = await quote(s, lines, q),
          next = target.view;
        await guard(s, next, target.lines);
        if (
          items.some(
            (i) =>
              next.items.find((l) => l.dish_id === i.dish_id)?.unit_inr !==
              i.expected_unit_inr,
          )
        )
          throw new Fault("PRICE_CHANGED");
        const before = (await quote(s)).view;
        if (before.restaurant && before.restaurant.id !== next.restaurant!.id) {
          const proposal = fingerprint({
            operation: "meal",
            cartId,
            version: c.version,
            revision: s.p.revision,
            before: before.items,
            source: before.restaurant,
            target: next.restaurant,
            items: next.items,
            q,
          });
          if (!e.proposal)
            throw new Fault("RESTAURANT_CONFLICT", {
              current_restaurant: before.restaurant.name,
              action: "Review every removal before switching.",
              replacement: {
                proposal,
                restaurant: next.restaurant,
                item: next.items[0],
                version: c.version,
              },
            });
          if (e.proposal !== proposal) throw new Fault("CART_CHANGED");
          quantities.clear();
        } else if (e.proposal) throw new Fault("CART_CHANGED");
        for (const [id, count] of lines)
          quantities.set(id, (quantities.get(id) ?? 0) + count);
        break;
      }
      case "limit":
        if (
          !key ||
          e.expected_cart_version !== c.version ||
          e.constraints?.max_price === undefined
        )
          throw new Fault("CART_CHANGED");
        break;
      case "deadline":
        if (
          !key ||
          c.version !== e.expected_cart_version ||
          e.deliver_by === undefined
        )
          throw new Fault("CART_CHANGED");
        if (!quantities.size) throw new Fault("CART_EMPTY");
        if (e.deliver_by === null) delete q.deliver_by;
        else q = limits.parse({ ...q, deliver_by: e.deliver_by });
        break;
      case "switch":
        quantities.clear();
        quantities.set(id, e.quantity!);
        break;
      case "retain":
        if (!old || e.expected_cart_version !== c.version || !key)
          throw new Fault("CART_CHANGED");
        quantities.clear();
        quantities.set(id, old);
        break;
      case "add":
        quantities.set(id, (old ?? 0) + (e.quantity ?? 1));
        break;
      case "set":
        if (!old) throw new Fault("ITEM_NOT_IN_CART");
        quantities.set(id, e.quantity!);
        break;
      case "remove":
        if (!quantities.delete(id)) throw new Fault("ITEM_NOT_IN_CART");
        break;
      case "clear":
        quantities.clear();
        break;
      case "swap": {
        const from = e.replace_dish_id!,
          amount = quantities.get(from);
        if (!amount || from === id) throw new Fault("INVALID_SWAP");
        quantities.delete(from);
        quantities.set(id, (old ?? 0) + (e.quantity ?? amount));
        break;
      }
      case "reorder": {
        const order = await tx.order.findFirst({
          where: { ownerId, id: e.orderId },
          include: { items: true },
        });
        if (!order) throw new Fault("NOT_FOUND", {}, 404);
        if (quantities.size) throw new Fault("CART_NOT_EMPTY");
        if (!order.items.length) throw new Fault("ITEM_UNAVAILABLE");
        originalVenue = order.restaurantId;
        const past = limits.parse(order.constraints);
        delete past.deliver_by;
        q = tighten(q, past);
        for (const item of order.items) {
          quantities.set(item.dishId, item.quantity);
          previous.set(item.dishId, item.pricePaise);
        }
        break;
      }
    }
    if (
      [...quantities.values()].some(
        (n) => !Number.isInteger(n) || n < 1 || n > 50,
      )
    )
      throw new Fault("INVALID_QUANTITY");
    if (!quantities.size && e.op !== "limit") q = {};
    const { lines, view } = await quote(s, quantities, q);
    if (
      originalVenue &&
      lines.some((l) => l.dish.restaurant_id !== originalVenue)
    )
      throw new Fault("RESTAURANT_CONFLICT");
    if (
      e.op === "swap" &&
      lines[0].dish.restaurant_id !==
        (await tx.dish.findUniqueOrThrow({ where: { id: e.replace_dish_id } }))
          .restaurant_id
    )
      throw new Fault("RESTAURANT_CONFLICT");
    // Removal is always available to resolve conflicts after a profile change.
    if (lines.length && e.op !== "remove" && e.op !== "deadline")
      await guard(s, view, lines, id);
    await save(s, lines, q);
    if (key)
      await tx.idempotencyRecord.create({
        data: { cartId, key, fingerprint: fingerprint(e) },
      });
    const price_changes = lines
      .filter(
        (l) =>
          previous.has(l.dish.id) &&
          previous.get(l.dish.id) !== l.dish.pricePaise,
      )
      .map((l) => ({
        dish_id: l.dish.id,
        old_inr: previous.get(l.dish.id)! / 100,
        new_inr: l.dish.pricePaise / 100,
      }));
    return { ...view, version: c.version + 1, price_changes };
  });
}
