import { randomUUID } from "node:crypto";
import { db } from "@twiggy/database";
import { Prisma } from "@prisma/client";
import {
  clock,
  config,
  prefs,
  linesSchema,
  planSchema,
  type Action,
  type Config,
  type Outcome,
  type Plan,
  type Line,
  money,
  normalize,
} from "@twiggy/contracts";
import {
  locked,
  secret,
  digest,
  fingerprint,
  json,
  Fault,
  type Tx,
} from "./core";
import { due, scheduled, tick } from "./lifecycle";
import { prepare, quoteGroup, ceiling, limit, optimize } from "./mealPlanner";

const expiry = () => new Date(Date.now() + 3600000);
function checkConfig(c: Config, budget: number) {
  if (c.budget > budget) throw new Fault("HOST_LIMIT");
  if (c.deadline && Date.parse(c.deadline) <= clock.now())
    throw new Fault("DEADLINE");
}
export async function createTable(
  ownerId: string,
  name: string,
  c: Config,
  key?: string,
) {
  return locked(ownerId, async (tx) => {
    const operation = key ? fingerprint({ ownerId, key }) : randomUUID();
    if (key) {
      const existing = await tx.groupEvent.findFirst({
        where: { operation, version: 1, group: { hostId: ownerId } },
        select: { groupId: true },
      });
      if (existing) return { id: existing.groupId };
    }
    const user = await tx.evalUser.findUniqueOrThrow({
      where: { id: ownerId },
    });
    checkConfig(c, user.budgetPaise);
    return tx.diningGroup.create({
      data: {
        hostId: ownerId,
        config: json(c),
        expires: new Date(Date.now() + 86400000),
        seats: { create: { ownerId, name } },
        events: {
          create: {
            version: 1,
            text: name + " started the group",
            operation,
          },
        },
      },
      select: { id: true },
    });
  });
}
export async function joinTable(ownerId: string, name: string, code: string) {
  const invite = digest(code);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "DiningGroup" WHERE invite=${invite} FOR UPDATE`;
    const group = await tx.diningGroup.findUnique({
      where: { invite },
      include: { seats: true },
    });
    if (
      !group ||
      !group.inviteUntil ||
      group.inviteUntil <= new Date() ||
      group.expires <= new Date() ||
      group.state !== "OPEN"
    )
      throw new Fault("INVITE_UNAVAILABLE");
    const existing = group.seats.find((m) => m.ownerId === ownerId);
    if (existing?.departed) throw new Fault("INVITE_UNAVAILABLE");
    if (existing) return { id: group.id };
    if (
      group.seats.filter((m) => !m.departed).length >=
      config.parse(group.config).size
    )
      throw new Fault("GROUP_FULL");
    await tx.groupSeat.updateMany({
      where: { groupId: group.id },
      data: { ready: null, vote: null },
    });
    return tx.diningGroup.update({
      where: { id: group.id },
      data: {
        version: { increment: 1 },
        plans: [],
        pollClosed: false,
        seats: { create: { ownerId, name } },
        events: {
          create: {
            version: group.version + 1,
            text: name + " joined",
            operation: randomUUID(),
          },
        },
      },
      select: { id: true },
    });
  });
}
export async function tables(ownerId: string) {
  return (
    await db.diningGroup.findMany({
      where: { seats: { some: { ownerId, departed: null } } },
      orderBy: { created: "desc" },
      take: 50,
      select: {
        id: true,
        config: true,
        state: true,
        expires: true,
        order: { select: { status: true } },
      },
    })
  ).map((g) => ({
    id: g.id,
    name: config.parse(g.config).name,
    state: g.order?.status ?? (g.expires <= new Date() ? "EXPIRED" : g.state),
  }));
}
async function load(
  tx: Tx,
  id: string,
  ownerId: string,
  scope: "write" | "plan" | "snapshot",
) {
  const write = scope === "write";
  if (write)
    await tx.$queryRaw`SELECT id FROM "DiningGroup" WHERE id=${id}::uuid FOR UPDATE`;
  const where = { groupId: id, departed: null };
  if (!(await tx.groupSeat.count({ where: { ...where, ownerId } })))
    throw new Fault("GROUP_UNAVAILABLE", {}, 403);
  if (write)
    await tx.$queryRaw`SELECT id FROM "EvalUser" WHERE id IN (SELECT "ownerId" FROM "GroupSeat" WHERE "groupId"=${id}::uuid AND departed IS NULL) ORDER BY id FOR SHARE`;
  const g = await tx.diningGroup.findUniqueOrThrow({
    where: { id },
    include: {
      seats: {
        where: { departed: null },
        orderBy: { joined: "asc" },
        include: { owner: true },
      },
      events: { orderBy: { version: "desc" }, take: 15 },
      order: {
        select: {
          status: true,
          address: true,
          events: {
            orderBy: { id: "asc" },
            select: { status: true, createdAt: true },
          },
        },
      },
    },
  });
  const seats = g.seats.map((s) => ({
    ...s,
    p: s.preferences ? prefs.parse(s.preferences) : null,
  }));
  const me = seats.find((s) => s.ownerId === ownerId)!,
    host = seats.find((s) => s.ownerId === g.hostId)!;
  const address = g.order
    ? (g.order.address as { city: string; street?: string })
    : await tx.address.findFirst({
        where: { ownerId: g.hostId, selected: true },
        select: { street: true, label: true, city: true, lat: true, lng: true },
      });
  const c = config.parse(g.config),
    lines = linesSchema.parse(g.lines);
  if (write) {
    await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE city=${host.owner.city} ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "Dish" WHERE restaurant_id IN (SELECT id FROM "Restaurant" WHERE city=${host.owner.city}) ORDER BY id FOR SHARE`;
  }
  // A room snapshot quotes only persisted lines and proposed plans. Planning and
  // writes still require full discovery, with all original locks and validation.
  const storedPlans = planSchema.array().parse(g.plans);
  const lineIds = lines.map((l) => l.dish);
  const required =
    scope === "snapshot"
      ? [
          ...new Set([
            ...lineIds,
            ...storedPlans.flatMap((p) => p.items.map((item) => item.dish)),
          ]),
        ]
      : undefined;
  const venues =
    required?.length === 0
      ? []
      : await tx.restaurant.findMany({
          where: required
            ? { dishes: { some: { id: { in: required } } } }
            : {
                OR: [
                  { city: host.owner.city },
                  { dishes: { some: { id: { in: lineIds } } } },
                ],
              },
          omit: { description: true },
          include: {
            dishes: required ? { where: { id: { in: required } } } : true,
          },
          orderBy: { id: "asc" },
        });
  const t = prepare(seats, host, c, venues);
  const live = quoteGroup(t, lines);
  const bill = g.receipt
    ? planSchema
        .omit({ votes: true, key: true, labels: true, matches: true })
        .parse(g.receipt)
    : live;
  const binding = fingerprint({
    bill,
    c,
    address,
    people: seats.map((m) => [m.id, m.owner.revision, m.p]),
    city: host.owner.city,
  });
  const ready = (m: typeof me) =>
    m.ready === binding && !!m.p && !bill.issues.length;
  const complete =
    seats.length === c.size &&
    seats.every((m) => bill.items.some((l) => l.to.includes(m.id)));
  const plans = storedPlans
    .filter((p) => {
      const q = quoteGroup(
        t,
        linesSchema.parse(
          p.items.map(({ dish, quantity, to, sponsor, id, owner }) => ({
            dish,
            quantity,
            to,
            sponsor,
            id,
            owner,
          })),
        ),
      );
      return !q.issues.length && fingerprint(q) === p.key;
    })
    .map((p) => ({
      ...p,
      votes: seats.filter((m) => m.vote === p.key).length,
    }));
  const state =
    g.order?.status ?? (g.expires <= new Date() ? "EXPIRED" : g.state);
  return {
    g,
    seats,
    me,
    host,
    address,
    c,
    t,
    lines,
    bill,
    binding,
    ready,
    complete,
    plans,
    state,
    where,
  };
}
type Context = Awaited<ReturnType<typeof load>>;
function tracking({ g }: Context) {
  return g.order?.events.map((e) => ({
    status: e.status,
    time: e.createdAt.toISOString(),
  }));
}
export async function snapshot(id: string, ownerId: string) {
  return db.$transaction(
    async (tx) => {
      const ctx = await load(tx, id, ownerId, "snapshot");
      const {
        g,
        me,
        host,
        t,
        c,
        seats,
        state,
        plans,
        ready,
        bill,
        complete,
        address,
      } = ctx;
      return {
        id,
        version: g.version,
        host: host.id,
        me: me.id,
        city: address?.city ?? host.owner.city,
        location: me === host ? address?.street : undefined,
        c,
        state,
        order: !!g.order,
        events: tracking(ctx),
        expires: g.expires,
        until: g.until,
        inviteUntil: g.inviteUntil,
        myPreferences: me.p,
        saved: {
          diet: me.owner.diet,
          allergens: me.owner.allergens,
          budget: me.owner.budgetPaise,
        },
        limit: limit(t, me),
        bill,
        complete,
        plans,
        pollClosed: g.pollClosed,
        vote: me.vote,
        seats: seats.map((m) => ({
          id: m.id,
          name: m.name,
          ready: ready(m),
          done: !!m.p,
          seen: m.seen,
        })),
        activity: g.events.map((e) => ({
          v: e.version,
          at: e.created,
          text: e.text,
        })),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
export type Room = Awaited<ReturnType<typeof snapshot>>;
function checkBill(ctx: Context, lines: Line[]) {
  const q = quoteGroup(ctx.t, linesSchema.parse(lines));
  const code = q.issues[0];
  if (code === "BUDGET_EXCEEDED" && ctx.host.owner.budgetPaise < ctx.c.budget)
    throw new Fault("HOST_LIMIT");
  if (code)
    throw new Fault(
      code,
      code === "BUDGET_EXCEEDED"
        ? {
            proposed_inr: q.total / 100,
            budget_inr: ceiling(ctx.t) / 100,
            shortfall_inr: (q.total - ceiling(ctx.t)) / 100,
          }
        : {},
    );
  return q;
}
export async function readMeal(
  ownerId: string,
  id: string,
  version: number,
  a: Action,
): Promise<Outcome> {
  return db.$transaction(
    async (tx) => {
      const ctx = await load(tx, id, ownerId, "plan");
      const { g, t, bill, seats, me, state } = ctx;
      if (version !== g.version) throw new Fault("GROUP_CHANGED");
      if (a.op === "track" || a.op === "view")
        return {
          version,
          bill,
          status: state,
          events: tracking(ctx),
          message: "Group total " + money(bill.total / 100),
        };
      if (state !== "OPEN") throw new Fault("GROUP_LOCKED");
      if (!me.p || me.p.unresolved) throw new Fault("PREFERENCES_REQUIRED");
      if (a.op === "plan") {
        if (seats.some((m) => !m.p || m.p.unresolved))
          throw new Fault("PREFERENCES_REQUIRED");
        let plans = optimize(t, a.restaurant);
        if (a.dish) {
          const food = t.foods.get(a.dish);
          if (!food) throw new Fault("UNAVAILABLE");
          const baseline = optimize(t, food.restaurant).find((p) =>
            p.labels.includes("Best value"),
          );
          if (!baseline && !a.everyone) throw new Fault("NO_COMPLETE_PLAN");
          const proposal: Line[] = (baseline?.items ?? []).flatMap((i) =>
            i.owner === me.id
              ? []
              : [
                  {
                    dish: i.dish,
                    owner: i.owner,
                    to: i.to,
                    quantity: 1,
                    id: i.id,
                    sponsor: false,
                  },
                ],
          );
          const selected: Line = {
            dish: a.dish,
            owner: me.id,
            id: me.id,
            to: a.everyone ? seats.map((s) => s.id) : [me.id],
            quantity: 1,
            sponsor: false,
          };
          const q = checkBill(
            ctx,
            a.everyone ? [selected] : [...proposal, selected],
          );
          const key = fingerprint(q);
          plans = [
            {
              ...q,
              key,
              matches: 0,
              votes: 0,
              labels: [a.everyone ? "Shared suggestion" : "Diner’s suggestion"],
            },
            ...ctx.plans.filter((p) => p.key !== key),
          ].slice(0, 6);
        }
        return {
          version,
          plans,
          message: plans.length
            ? a.everyone
              ? "One shared order unit for all recipients. Confirm whether you need more portions."
              : plans.length === 1
                ? "One complete plan found for this search. Review each portion."
                : "One portion per joined diner. Compare price, taste and arrival."
            : "No complete single-kitchen plan fits. Check availability, individual limits and the deadline.",
        };
      }
      if (a.op !== "menu") throw new Fault("INVALID_OPERATION");
      const ids = a.shared ? seats.map((s) => s.id) : [me.id];
      const menu = [...t.foods.values()]
        .filter(
          (d) =>
            ids.every((k) => t.allowed.get(k)?.has(d.dish)) &&
            normalize([d.name, d.venue, d.cuisine, d.dish].join(" ")).includes(
              normalize(a.query),
            ) &&
            !quoteGroup(t, [
              {
                id: me.id,
                dish: d.dish,
                owner: me.id,
                quantity: 1,
                to: ids,
                sponsor: false,
              },
            ]).issues.length,
        )
        .sort((a, b) => a.price - b.price || a.eta - b.eta)
        .slice(0, 40);
      return {
        version,
        menu,
        message: menu.length
          ? "Eligible individually. The full bill is checked on every edit."
          : "No match. Try another food or cuisine.",
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

type Change = Action | { op: "publish"; plans: Plan[] };
export async function changeTable(
  ownerId: string,
  id: string,
  version: number,
  a: Change,
): Promise<Outcome & { invite?: string; ack?: string }> {
  if (a.op === "cancel") await tick(undefined, { ownerId });
  const result = await db.$transaction(
    async (tx) => {
      const ctx = await load(tx, id, ownerId, "write");
      const {
        g,
        host,
        me,
        seats,
        where,
        c,
        bill,
        lines,
        plans,
        ready,
        complete,
        address,
        binding,
      } = ctx;
      const admin = host === me;
      const hostOnly = () => {
        if (!admin) throw new Fault("HOST_ONLY", {}, 403);
      };
      if (g.version !== version) throw new Fault("GROUP_CHANGED");
      if (g.order) {
        hostOnly();
        if (a.op !== "cancel") throw new Fault("ORDER_FINAL");
        const result = await tx.order.updateMany({
          where: {
            id: g.orderId!,
            ownerId,
            status: { in: ["PLACED", "ACCEPTED"] },
            dueAt: { gt: new Date() },
          },
          data: { status: "CANCELLED", dueAt: null },
        });
        if (!result.count) throw new Fault("ORDER_NOT_CANCELLABLE");
        await tx.orderStatusEvent.create({
          data: { orderId: g.orderId!, status: "CANCELLED" },
        });
      } else if (g.expires <= new Date() || g.state === "ENDED")
        throw new Fault("SESSION_ENDED");
      const op = a.op;
      if (
        ![
          "preferences",
          "ready",
          "withdraw",
          "vote",
          "leave",
          "line",
          "remove",
          "publish",
        ].includes(op)
      )
        hostOnly();
      if (
        g.state !== "OPEN" &&
        ![
          "reopen",
          "end",
          "ack",
          "approve",
          "cancel",
          "withdraw",
          "preferences",
          "preview",
        ].includes(op)
      )
        throw new Fault("GROUP_LOCKED");
      const data: Prisma.DiningGroupUpdateInput = { version: { increment: 1 } };
      let text = "",
        reset = false,
        discard = false;
      const out: Outcome & { invite?: string; ack?: string } = {
        version: version + 1,
        message: "",
      };
      const clear = () =>
        Object.assign(data, {
          state: "OPEN",
          proof: null,
          binding: null,
          ack: null,
          until: null,
        });
      const setLine = (next: Line[]) => {
        data.lines = json(linesSchema.parse(next));
        reset = true;
        clear();
      };
      const challenge = (stage: number) => {
        const proof = secret(),
          until = new Date(Date.now() + 300000);
        Object.assign(data, {
          state: stage === 1 ? "REVIEW" : "SECOND",
          proof: digest(proof),
          ack: null,
          until,
          binding,
        });
        Object.assign(out, { proof, stage, until: until.toISOString(), bill });
        text =
          stage === 1
            ? "is reviewing the final bill"
            : "requested the second review. No order placed";
      };
      const validate = () => {
        if (
          !complete ||
          !seats.every(ready) ||
          seats.some((s) => s.p?.unresolved)
        )
          throw new Fault("READINESS_REQUIRED");
        checkBill(ctx, lines);
      };
      switch (a.op) {
        case "invite":
          out.invite = secret();
          data.invite = digest(out.invite);
          data.inviteUntil = expiry();
          text = "created a new invitation";
          break;
        case "revoke":
          data.invite = null;
          data.inviteUntil = null;
          text = "revoked invitations";
          break;
        case "config":
          checkConfig(a.config, host.owner.budgetPaise);
          if (a.config.size < seats.length) throw new Fault("GROUP_FULL");
          data.config = json(a.config);
          reset = discard = true;
          text = "updated the group settings";
          break;
        case "preferences": {
          const p = a.prefs;
          if (me.p?.unresolved) p.unresolved = true;
          if (me.p) {
            p.allergens = [...new Set([...p.allergens, ...me.p.allergens])];
            const rank = ["nonveg", "eggetarian", "veg", "jain"];
            if (rank.indexOf(me.p.diet) > rank.indexOf(p.diet))
              p.diet = me.p.diet;
          }
          await tx.groupSeat.update({
            where: { id: me.id },
            data: { preferences: json(p) },
          });
          clear();
          reset = discard = true;
          text = "updated their preferences";
          break;
        }
        case "kick":
        case "leave": {
          const who = a.op === "kick" ? seats.find((s) => s.id === a.seat) : me;
          if (!who || who === host) throw new Fault("INVALID_MEMBER");
          await tx.groupSeat.update({
            where: { id: who.id },
            data: {
              departed: new Date(),
              preferences: Prisma.DbNull,
              ready: null,
              vote: null,
            },
          });
          setLine(
            lines.filter((l) => l.owner !== who.id && !l.to.includes(who.id)),
          );
          discard = true;
          text = a.op === "leave" ? "left the group" : "removed a participant";
          break;
        }
        case "publish":
          if (g.pollClosed) throw new Fault("POLL_CLOSED");
          data.plans = json(a.plans);
          await tx.groupSeat.updateMany({
            where: { ...where, vote: { notIn: a.plans.map((p) => p.key) } },
            data: { vote: null },
          });
          text = "suggested meal plans";
          break;
        case "vote":
          if (g.pollClosed) throw new Fault("POLL_CLOSED");
          if (!me.p || (a.plan && !plans.some((p) => p.key === a.plan)))
            throw new Fault("PLAN_CHANGED");
          await tx.groupSeat.update({
            where: { id: me.id },
            data: { vote: a.plan },
          });
          text = a.plan ? "voted on a meal" : "withdrew a vote";
          break;
        case "close":
          data.pollClosed = true;
          text = "closed voting";
          break;
        case "line":
        case "remove": {
          const prev = lines.find((l) => l.id === a.id);
          if (
            !me.p ||
            me.p.unresolved ||
            (!admin && !c.allow) ||
            (a.id && (!prev || prev.owner !== me.id))
          )
            throw new Fault("OWN_LINES_ONLY", {}, 403);
          const next = lines.filter((l) => l.id !== a.id);
          if (a.op === "line") {
            if ((a.sponsor && !admin) || (!a.to.includes(me.id) && !admin))
              throw new Fault("INVALID_RECIPIENT");
            if (
              a.to.some(
                (id) => id !== me.id && seats.find((m) => m.id === id)?.ready,
              )
            )
              throw new Fault("WITHDRAW_FIRST");
            if (!ctx.t.foods.has(a.dish)) throw new Fault("UNAVAILABLE");
            // A restaurant switch cannot make an incompatible dish eligible.
            if (a.to.some((id) => !ctx.t.allowed.get(id)?.has(a.dish)))
              throw new Fault("RECIPIENT_CONFLICT");
            if (
              prev &&
              ctx.t.foods.get(prev.dish)?.restaurant !==
                ctx.t.foods.get(a.dish)?.restaurant
            )
              throw new Fault("RESTAURANT_CONFLICT");
            next.push({
              id: a.id ?? randomUUID(),
              owner: me.id,
              to: a.to,
              sponsor: a.sponsor,
              dish: a.dish,
              quantity: a.quantity,
            });
            out.bill = checkBill(ctx, next);
          } else if (!prev) throw new Fault("INVALID_LINE");
          setLine(next);
          text =
            a.op === "line"
              ? "updated the shared cart"
              : "removed a contribution";
          break;
        }
        case "apply": {
          const plan = plans.find((p) => p.key === a.plan);
          if (!plan) throw new Fault("PLAN_CHANGED");
          if (seats.some((s) => s.ready)) throw new Fault("WITHDRAW_FIRST");
          const next = plan.items.map(
            ({ owner, to, dish, quantity, sponsor }) => ({
              id: randomUUID(),
              owner,
              to,
              dish,
              quantity,
              sponsor,
            }),
          );
          out.bill = checkBill(ctx, next);
          setLine(next);
          text = "applied a plan for everyone to review";
          break;
        }
        case "ready":
          if (
            !me.p ||
            me.p.unresolved ||
            !bill.items.some((l) => l.to.includes(me.id))
          )
            throw new Fault("MISSING_SELECTION");
          checkBill(ctx, lines);
          await tx.groupSeat.update({
            where: { id: me.id },
            data: { ready: binding },
          });
          text = "confirmed their share";
          break;
        case "withdraw":
          clear();
          await tx.groupSeat.update({
            where: { id: me.id },
            data: { ready: null },
          });
          text = "withdrew readiness";
          break;
        case "lock":
          validate();
          data.state = "LOCKED";
          text = "locked editing";
          break;
        case "reopen":
          clear();
          data.pollClosed = false;
          text = "reopened editing";
          break;
        case "end":
          clear();
          data.state = "ENDED";
          data.invite = null;
          text = "ended the group";
          break;
        case "preview":
          if (!["OPEN", "LOCKED"].includes(g.state))
            throw new Fault("GROUP_LOCKED");
          validate();
          challenge(1);
          break;
        case "ack":
        case "approve": {
          if (
            !["REVIEW", "SECOND"].includes(g.state) ||
            !g.proof ||
            digest(a.proof) !== g.proof
          )
            throw new Fault("CONFIRMATION_INVALID");
          if (!g.until || g.until <= new Date())
            throw new Fault("CONFIRMATION_EXPIRED");
          if (binding !== g.binding) throw new Fault("GROUP_CHANGED");
          validate();
          if (a.op === "ack") {
            const ack = secret();
            await tx.diningGroup.update({
              where: { id },
              data: { ack: digest(ack) },
            });
            return { version, ack, message: "Review displayed" };
          }
          if (!g.ack || g.ack !== digest(a.ack))
            throw new Fault("RENDER_REQUIRED");
          if (g.state === "REVIEW" && bill.total > 200000) {
            challenge(2);
            break;
          }
          const restaurant = bill.items[0];
          const now = new Date();
          const order = await tx.order.create({
            data: {
              ownerId,
              confirmationDigest: g.proof,
              restaurantId: restaurant.restaurant,
              restaurantName: restaurant.venue,
              address: json(
                address ?? { city: host.owner.city, label: "City estimate" },
              ),
              constraints: {},
              totalPaise: bill.total,
              etaMinutes: bill.eta,
              createdAt: now,
              dueAt: due(now),
              events: { create: { status: "PLACED", createdAt: now } },
              items: {
                create: [...new Set(bill.items.map((i) => i.dish))].map(
                  (dishId) => {
                    const group = bill.items.filter((i) => i.dish === dishId),
                      d = group[0];
                    return {
                      dishId,
                      name: d.name,
                      pricePaise: d.price,
                      quantity: group.reduce((a, b) => a + b.quantity, 0),
                      dietary: json({
                        veg_type: d.diet,
                        jain_friendly: d.jain,
                        allergens: d.allergens,
                      }),
                    };
                  },
                ),
              },
            },
            select: { id: true },
          });
          clear();
          data.order = { connect: { id: order.id } };
          data.receipt = json(bill);
          data.state = "ORDERED";
          data.invite = null;
          data.plans = [];
          out.status = "PLACED";
          out.bill = bill;
          text = "placed the simulated order";
          break;
        }
        case "cancel":
          if (!g.order) throw new Fault("ORDER_NOT_FOUND");
          out.status = "CANCELLED";
          text = "cancelled the order";
          break;
        default:
          throw new Fault("INVALID_OPERATION");
      }
      if (discard) {
        data.plans = [];
        data.pollClosed = false;
      }
      if (reset || discard)
        await tx.groupSeat.updateMany({
          where,
          data: {
            ...(reset ? { ready: null } : {}),
            ...(discard ? { vote: null } : {}),
          },
        });
      out.message = me.name + " " + text;
      data.events = {
        create: {
          version: version + 1,
          operation: randomUUID(),
          text: out.message,
        },
      };
      await tx.diningGroup.update({ where: { id }, data });
      return out;
    },
    { timeout: 12000, maxWait: 5000 },
  );
  if ("status" in result && result.status === "PLACED") scheduled();
  return result;
}
