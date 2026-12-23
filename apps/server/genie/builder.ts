import { tighten } from "@twiggy/commerce";
import { mealTags, paise, limits } from "@twiggy/contracts";
import { family, categoriesFor } from "./food";
import { constraints, merge, namedDish, type Frame } from "./intent";
import type { Channel } from "./mcp-client";
import { candidates } from "./ranking";
import {
  Problem,
  type Choice,
  type Plan,
  type Basket,
  type Memory,
  type Profile,
  type Usage,
} from "./state";

export type Reply = {
  text: string;
  choices?: Choice[];
  cart?: Basket;
  plan?: Plan;
  compare?: boolean;
};
export type RequestContext = {
  t: string;
  m: Memory;
  user: Profile;
  ch: Channel;
  local: Frame;
  usage: Usage;
  eventId: string;
};
const commit =
  /^(?:please )?(?:add (?:the |this )?(?:entire |whole )?meal(?: to (?:my )?cart)?|switch restaurant and add meal)$/;
const edit =
  /dessert (change|hata)|replace (dessert|side|starter)|change main|main course same|cheaper (sweet|combination)|aur serving|another serving|remove dessert|^total \d|different combination|restaurant same|pura budget/;
const sweet = /dessert|sweet|meetha/;
export function mealRequest(t: string, m: Memory) {
  return (
    commit.test(t) ||
    /\b(?:cheapest|lowest[- ]priced?|least expensive) (?:eligible |veg |vegetarian )?meal for (?:two|three|four|five|six|[2-9]\d?)\b/.test(
      t,
    ) ||
    (!!m.plan && edit.test(t)) ||
    /complete (?:[a-z]+ ){0,3}meal|proper meal|meal (builder|plan)|build (me )?(a |my )?meal|full meal|starter.*main|main course.*(starter|dessert)|(?:logon?|people) (?:ka|ke liye complete) dinner|(?:dosa|filling|spicy|main|thali|biryani).*(?:aur|with|followed by|saath|and|plus).*(?:dessert|sweet|meetha)/.test(
      t,
    )
  );
}
type Line = Plan["lines"][number];
const stale = {
  text: "That meal needs a fresh quote. Build a meal again to check prices and your current cart.",
};
const isDessert = (c: Choice) => categoriesFor(c.name, c.cuisine).has("sweet");
const role = (c: Choice) => (isDessert(c) ? "Dessert" : "Main course");
const unit = (d: Choice, quantity: number, label = role(d)): Line => ({
  dish: d,
  quantity,
  role: label,
});
function quote(lines: Line[], cart: Basket, cap: number): Plan | undefined {
  if (
    !lines.length ||
    lines.length > 6 ||
    new Set(lines.map((x) => x.dish.restaurant_id)).size !== 1 ||
    new Set(lines.map((x) => x.dish.dish_id)).size !== lines.length
  )
    return;
  const switching =
    !!cart.restaurant &&
    cart.restaurant.restaurant_id !== lines[0].dish.restaurant_id;
  const existing = switching ? 0 : cart.total_inr;
  if (
    !switching &&
    (cart.reasons.length ||
      lines.some(
        (x) =>
          x.quantity +
            (cart.items.find((i) => i.dish_id === x.dish.dish_id)?.quantity ??
              0) >
          50,
      ))
  )
    return;
  const cost = lines.reduce(
    (a, x) => a + paise(x.dish.price_inr) * x.quantity,
    0,
  );
  const remaining = cap - cost - paise(existing);
  if (remaining < 0) return;
  return {
    lines,
    switching,
    existing,
    total: cost / 100,
    preferred: !Number.isFinite(cap),
    remaining:
      (Number.isFinite(cap)
        ? remaining
        : paise(cart.preferred_budget_inr ?? cart.budget_inr) -
          cost -
          paise(existing)) / 100,
    eta: Math.max(
      switching ? 0 : cart.eta_minutes,
      ...lines.map((x) => x.dish.eta_minutes),
    ),
    version: cart.version,
    created: Date.now(),
  };
}
export type Recall = {
  items: {
    dishId: string;
    pricePaise: number;
    quantity: number;
    name: string;
  }[];
  restaurantId: string;
  constraints: unknown;
};
export async function buildMeal(
  ctx: RequestContext,
  recall?: Recall,
): Promise<Reply> {
  const { t, m, user, ch, local, usage, eventId } = ctx;
  const add = commit.test(t),
    switching = t.startsWith("switch restaurant"),
    old = m.plan;
  const revising = !!old && edit.test(t) && !recall;
  const earlier = !!old && (add || revising) ? old : undefined;
  if (
    add &&
    (!old ||
      Date.now() - old.created > 300000 ||
      switching !== !!old.proposal ||
      m.timing?.future)
  )
    return stale;
  const f = { ...local.filters };
  const dessert = sweet.test(t) && !revising && !recall;
  // Component requirements apply to their own course, including subsequent edits.
  const separate = dessert || /starter.*main/.test(t);
  const course =
    earlier?.course ??
    (separate && !recall && !revising
      ? {
          mainMin:
            f.heatOrder === "highest"
              ? 5
              : /(?:spicy|teekha) main/.test(t) && /mild starter/.test(t)
                ? 4
                : f.min_spice,
          mainMax: /mild starter/.test(t) ? undefined : f.max_spice,
          starterMax: /mild starter/.test(t) ? 2 : undefined,
        }
      : undefined);
  if (!add) {
    if (separate && course) {
      delete f.min_spice;
      delete f.max_spice;
      delete f.heatOrder;
    }
    if (
      !recall &&
      !revising &&
      local.quantity &&
      local.quantity <= 50 &&
      !f.people &&
      /\b(?:for|servings?|people)\b/.test(t)
    )
      f.people = local.quantity;
    // A meal occasion describes the whole pairing, not every component.
    if (f.taste_preferences)
      f.taste_preferences = f.taste_preferences.filter(
        (t) => !["lunch", "dinner", "breakfast"].includes(t),
      );
    if (dessert || revising || recall || !f.taste_preferences?.length)
      delete f.taste_preferences;
    if (!f.people && /\bdo (?:log|logo|logon)\b/.test(t)) f.people = 2;
    merge(m, f, user);
  }
  const cart = await ch.call("view_cart", {});
  if (add && old?.version !== cart.version) return stale;
  // Carry the old request restrictions through every re-quote, except the elapsed delivery date.
  const source = recall ? limits.parse(recall.constraints) : earlier?.inherited;
  if (source) delete source.deliver_by;
  const q = tighten(
    tighten(limits.parse(cart.constraints), constraints(m.filters)),
    source,
  );
  const scope = { ...m, filters: { ...m.filters, ...q } };
  const cap = Math.min(
    user.account ? Infinity : user.budgetPaise,
    q.max_price === undefined ? Infinity : paise(q.max_price),
    q.under_price === undefined ? Infinity : paise(q.under_price) - 1,
  );
  const number = m.filters.people ?? m.servings ?? 1;
  const all = await candidates(
    ch,
    scope,
    user,
    {
      intent: "RECOMMEND",
      quantity: 1,
      venue: earlier?.lines[0].dish.restaurant_id ?? local.venue,
    },
    [],
    usage,
  );
  // A new restriction may also affect lines that are already in the cart.
  // Check that kitchen through MCP without applying soft style tags to existing lines.
  const same = cart.restaurant?.restaurant_id;
  if (same && cart.items.length && all.some((d) => d.restaurant_id === same)) {
    const menu = await ch.call("get_menu", {
      ...q,
      restaurant_id: same,
      limit: 100,
    });
    const allowed = new Set(
      menu.restaurants.flatMap((v) => v.dishes.map((d) => d.dish_id)),
    );
    if (cart.items.some((i) => !allowed.has(i.dish_id)))
      return {
        text: "An existing cart item conflicts with the current limits. Review your cart before combining meals.",
      };
  }
  const find = (id: string) => all.find((d) => d.dish_id === id);
  if (add && old) {
    if (
      old.lines.some(({ dish: d }) => {
        const now = find(d.dish_id);
        return (
          !now ||
          now.price_inr !== d.price_inr ||
          now.name !== d.name ||
          now.eta_minutes !== d.eta_minutes ||
          now.spice_level !== d.spice_level ||
          now.veg_type !== d.veg_type ||
          now.jain_friendly !== d.jain_friendly ||
          now.allergens.join() !== d.allergens.join() ||
          d.context?.profileRevision !== user.revision
        );
      }) ||
      !quote(old.lines, cart, cap)
    )
      return stale;
    try {
      const next = await ch.call("add_to_cart", {
        operation: "meal",
        items: old.lines.map((x) => ({
          dish_id: x.dish.dish_id,
          quantity: x.quantity,
          expected_unit_inr: x.dish.price_inr,
        })),
        constraints: q,
        proposal: old.proposal,
        idempotency_key: eventId,
        expected_cart_version: old.version,
      });
      delete m.plan;
      m.lastMutation = { operation: "meal", version: next.version };
      m.activeLine =
        next.items.length === 1 ? next.items[0].dish_id : undefined;
      return {
        cart: next,
        text: "Meal added together. Review your cart when you’re ready. No order placed.",
      };
    } catch (e) {
      const r = e instanceof Problem ? e.details?.replacement : undefined;
      if (r && !switching) {
        old.proposal = r.proposal;
        return {
          text:
            "Switching removes " +
            cart.items.map((i) => i.quantity + " × " + i.name).join(", ") +
            " (₹" +
            cart.total_inr +
            ") from " +
            cart.restaurant?.name +
            ". Replace them with the ₹" +
            old.total +
            " meal from " +
            r.restaurant.name +
            "? Choose “Switch restaurant and add meal” or keep the cart.",
          plan: old,
        };
      }
      throw e;
    }
  }
  const proposals: Plan[] = [];
  let minimum = Infinity;
  const fitsCourse = (d: Choice, label: string) =>
    label === "Main course"
      ? d.spice_level >= (course?.mainMin ?? 0) &&
        d.spice_level <= (course?.mainMax ?? 5)
      : label !== "Starter" || d.spice_level <= (course?.starterMax ?? 5);
  const push = (items: Line[]) => {
    if (items.some((i) => !fitsCourse(i.dish, i.role))) return;
    const quoted = quote(items, cart, Infinity);
    if (quoted)
      minimum = Math.min(minimum, paise(quoted.total) + paise(quoted.existing));
    const p = quote(items, cart, cap);
    if (p) proposals.push(p);
  };
  let note = "";
  if (recall) {
    const selected = recall.items.filter(
      (i) =>
        !(
          /dessert hata|remove dessert|skip dessert/.test(t) &&
          mealTags(i.name).includes("dessert")
        ),
    );
    if (!selected.length)
      return {
        text: "That would remove every item. Shall I find a different meal?",
      };
    if (
      selected.some(
        (i) => find(i.dishId)?.restaurant_id !== recall.restaurantId,
      )
    )
      return {
        text: "Part of that meal is unavailable or outside your current restrictions. Would you like one of these current alternatives?",
        choices: all.slice(0, 2),
      };
    push(selected.map((i) => unit(find(i.dishId)!, f.people ?? i.quantity)));
    note = selected
      .filter((i) => paise(find(i.dishId)!.price_inr) !== i.pricePaise)
      .map(
        (i) =>
          i.name +
          " was ₹" +
          i.pricePaise / 100 +
          ", now ₹" +
          find(i.dishId)!.price_inr +
          ". ",
      )
      .join("");
  } else if (revising && old) {
    const prior = old.lines;
    const remove = /dessert hata|remove dessert/.test(t);
    if ((remove || sweet.test(t)) && !prior.some((l) => l.role === "Dessert"))
      return {
        text: "This plan has no dessert. Shall I look for a main and dessert together?",
      };
    const base = prior.filter((x) => !remove || x.role !== "Dessert");
    if (base.some((l) => !find(l.dish.dish_id))) return stale;
    const lines = base.map((l) =>
      unit(
        find(l.dish.dish_id)!,
        l.quantity + Number(/aur serving|another serving/.test(t)),
        l.role,
      ),
    );
    const index = /change main/.test(t)
      ? 0
      : /sweet|dessert/.test(t)
        ? lines.findIndex((x) => x.role === "Dessert")
        : 1;
    if (
      /^total \d|cheaper combination|different combination/.test(t) &&
      lines.length === 2
    ) {
      if (/^total/.test(t)) push(lines);
      for (const first of all)
        for (const second of all) {
          if (
            family(first.name) === family(second.name) ||
            !suitable(first, lines[0].role) ||
            !suitable(second, lines[1].role)
          )
            continue;
          if (
            /different/.test(t) &&
            lines.some(
              (x) =>
                family(x.dish.name) === family(first.name) ||
                family(x.dish.name) === family(second.name),
            )
          )
            continue;
          const next = [
            unit(first, lines[0].quantity, lines[0].role),
            unit(second, lines[1].quantity, lines[1].role),
          ];
          if (
            /cheaper/.test(t) &&
            next.reduce(
              (sum, l) => sum + paise(l.dish.price_inr) * l.quantity,
              0,
            ) >= paise(old.total)
          )
            continue;
          push(next);
        }
    } else if (
      remove ||
      /serving|main course same|restaurant same|pura budget/.test(t)
    )
      push(lines);
    else if (lines[index]) {
      for (const d of all) {
        const before = lines[index];
        if (
          family(d.name) === family(before.dish.name) ||
          isDessert(d) !== (before.role === "Dessert") ||
          lines.some((x) => family(d.name) === family(x.dish.name)) ||
          (/cheaper/.test(t) && d.price_inr >= before.dish.price_inr)
        )
          continue;
        if (!suitable(d, before.role)) continue;
        push(
          lines.map((x, i) => (i === index ? unit(d, x.quantity, x.role) : x)),
        );
      }
    }
  } else {
    const companion = dessert
      ? "Dessert"
      : /starter/.test(t)
        ? "Starter"
        : "Side";
    const byPlace = new Map<string, Choice[]>();
    for (const c of all) {
      const list = byPlace.get(c.restaurant_id) ?? [];
      list.push(c);
      byPlace.set(c.restaurant_id, list);
    }
    const wanted = /^D\d{4}$/.test(local.dish ?? "")
      ? local.dish
      : namedDish(t);
    const mains = all.filter(
      (d) =>
        suitable(d, "Main course") &&
        (!wanted || family(d.name).includes(wanted) || d.dish_id === wanted) &&
        fitsCourse(d, "Main course") &&
        (!/filling/.test(t) || mealTags(d.name).includes("filling")),
    );
    for (const main of mains) {
      for (const side of byPlace.get(main.restaurant_id)!) {
        if (
          family(side.name) !== family(main.name) &&
          suitable(side, companion)
        )
          push([unit(main, number), unit(side, number, companion)]);
      }
    }
    if (!proposals.length) {
      const missingSide = !all.some(
        (x) => suitable(x, companion) && fitsCourse(x, companion),
      );
      const sideName = companion.toLowerCase();
      if (m.language === "hi") {
        const conflict = missingSide
          ? "No eligible " +
            sideName +
            " · In sharton mein main ke saath pair karne ke liye " +
            sideName +
            " nahi mila."
          : !mains.length
            ? "Is pairing ke liye main course nahi mila."
            : minimum !== Infinity
              ? "Sabse kam total ₹" +
                minimum / 100 +
                " hai, jo budget se zyada hai."
              : "Abhi kisi ek eligible restaurant mein main course aur " +
                sideName +
                " ki pairing nahi mili.";
        return {
          text:
            conflict +
            (!mains.length
              ? " Doosra main dekhein?"
              : " Sirf main course ke options dekhein?"),
        };
      }
      const reason = missingSide
        ? "No eligible " +
          companion.toLowerCase() +
          " matches your current filters. Show main courses only?"
        : !mains.length
          ? "No eligible main matches that request. Try a different main?"
          : minimum !== Infinity
            ? "The cheapest matching combination with applicable cart items costs ₹" +
              minimum / 100 +
              ". Review the spending limit or see just the main?"
            : "No eligible restaurant offers both together. Show just the main?";
      return {
        text:
          "I couldn’t pair that main and " +
          companion.toLowerCase() +
          " at one eligible restaurant within your limits. " +
          reason,
      };
    }
  }
  const position = new Map(all.map((x, i) => [x.dish_id, i]));
  const score = (p: Plan) =>
    p.lines.reduce((a, l) => a + position.get(l.dish.dish_id)!, 0);
  const objective = (p: Plan) =>
    m.filters.priority === "eta"
      ? p.eta
      : m.filters.priority === "price" || /cheaper/.test(t)
        ? p.total
        : 0;
  proposals.sort(
    (a, b) =>
      objective(a) - objective(b) ||
      Number(a.switching) - Number(b.switching) ||
      score(a) - score(b) ||
      a.total - b.total,
  );
  const plan = proposals[0];
  if (!plan)
    return {
      text: "That combination won’t fit the current cart and limits. Nothing changed. Try a different combination?",
    };
  return {
    plan: { ...plan, course, inherited: source },
    text:
      note +
      (m.filters.priority === "price"
        ? m.language === "hi"
          ? "Mile hue meal combinations mein sabse kam daam. "
          : "Lowest total among the eligible meal combinations checked. "
        : "") +
      (m.language === "hi"
        ? "Ek hi restaurant se, ₹" + plan.total + " mein. Cart mein daalun?"
        : "One restaurant, ₹" +
          plan.total +
          " for the selection. Add it to your cart?"),
  };
}
function suitable(c: Choice, label: string) {
  const tags = mealTags(c.name);
  if (label === "Dessert") return isDessert(c);
  if (isDessert(c)) return false;
  if (label === "Starter")
    return (
      tags.includes("snack") ||
      /manchurian|chilli paneer|salad/.test(family(c.name))
    );
  if (label === "Side")
    return (
      tags.some((x) => ["snack", "light"].includes(x)) ||
      /rice|paratha|manchurian|vada|salad|chilli paneer/.test(family(c.name))
    );
  return (
    tags.some((x) => ["filling", "lunch", "dinner", "breakfast"].includes(x)) &&
    !/jeera rice|salad/.test(family(c.name))
  );
}
