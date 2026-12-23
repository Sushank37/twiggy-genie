import { createHash } from "node:crypto";
import { tasteProfile } from "@twiggy/commerce";
import { affinity } from "./affinity";
import { eligibleCard } from "./evidence";
import {
  money,
  estimate,
  currentMeal,
  mealHint,
  normalize,
} from "@twiggy/contracts";
import type { Channel } from "./mcp-client";
import { family } from "./food";
import type { Choice, Memory, Profile, Usage } from "./state";
import type { Frame } from "./intent";
import { constraints } from "./intent";
export async function candidates(
  channel: Channel,
  m: Memory,
  user: Profile,
  frame: Frame,
  exclude: string[] = [],
  usage?: Usage,
  coverage?: { complete: boolean; conflicts?: string[]; reasons?: string[] },
) {
  const f = m.filters;
  const quantity = frame.quantity ?? f.people ?? m.servings ?? 1;
  const scope = frame.venue ?? m.pinnedVenue;
  const common = {
    ...constraints(f),
    max_eta_minutes: f.max_eta_minutes,
    min_rating: f.min_rating,
    cuisine: f.cuisine,
    limit: 100,
  };
  const isId = scope && /^R\d{3}$/.test(scope);
  const page = (cursor?: string) =>
    isId
      ? channel.call("get_menu", {
          ...common,
          restaurant_id: scope!,
          cursor,
        })
      : channel.call("search_restaurants", {
          ...common,
          query:
            frame.venue ??
            (/^D\d{4}$/.test(frame.dish ?? "") ? undefined : frame.dish),
          cursor,
        });
  let response = await page();
  const rows = [...response.restaurants];
  // One page covers every venue in each official city. Bound future catalogue growth.
  for (let n = 1; response.next_cursor && n < 3; n++) {
    response = await page(response.next_cursor);
    rows.push(...response.restaurants);
  }
  const filterStarted = performance.now();
  const venues = rows.filter(
    (r) =>
      !frame.venue ||
      r.restaurant_id === frame.venue ||
      normalize(r.name) === normalize(frame.venue),
  );
  const fullMenu =
    !isId && frame.intent === "GET_MENU" && venues.length === 1
      ? await channel.call("get_menu", {
          ...common,
          restaurant_id: venues[0].restaurant_id,
        })
      : undefined;
  const menu = fullMenu?.restaurants ?? venues;
  const complete = !response.next_cursor && !fullMenu?.next_cursor;
  if (coverage) {
    coverage.complete = complete;
    coverage.conflicts = response.conflicting_allergens;
    coverage.reasons = response.reasons;
  }
  const threshold = Math.min(
    f.under_price ?? Infinity,
    f.max_price ?? Infinity,
    user.account && (f.max_price !== undefined || f.under_price !== undefined)
      ? Infinity
      : (m.temporaryTarget ?? user.budgetPaise / 100),
  );
  const exclusions = [
    ...new Set([...user.allergens, ...(f.exclude_allergens ?? [])]),
  ];
  const hi = m.language === "hi";
  const tags = f.taste_preferences ?? [];

  const meal = m.timing?.meal ?? currentMeal();
  const results: Choice[] = menu.flatMap((r) =>
    r.dishes
      .filter(
        (d) =>
          !exclude.includes(d.dish_id) &&
          (frame.intent !== "COMPARE_OPTIONS" ||
            m.choices.some((c) => c.dish_id === d.dish_id)) &&
          eligibleCard(r, d, m, user, frame, quantity),
      )
      .map((d) => {
        const gap = Number((threshold - d.price_inr * quantity).toFixed(2));
        const why: string[] = [];
        const hint = [...new Set(mealHint(d.name, meal, m.timing?.occasion))];

        const timing =
          d.prep_minutes +
          " min prep + " +
          d.travel_minutes +
          " min travel = " +
          d.eta_minutes +
          " min";
        if (f.priority === "eta") why.push(timing);
        if (tags.includes("sweet") || tags.includes("dessert"))
          why.push(
            (hi ? "Meetha lagta hai" : "Likely sweet") +
              " · " +
              family(d.name) +
              " (" +
              r.cuisine +
              ")",
          );
        for (const tag of tags)
          if (!["sweet", "dessert"].includes(tag))
            why.push(
              tag === "healthy"
                ? "Name-based preference only · nutrition data unavailable"
                : "Inferred style · " + tag + " (" + family(d.name) + ")",
            );
        if (
          f.price_priority !== "low_importance" &&
          (f.max_price !== undefined ||
            f.under_price !== undefined ||
            f.priority === "price")
        )
          why.push(
            user.account &&
              f.max_price === undefined &&
              f.under_price === undefined
              ? gap === 0
                ? "Preferred budget reached"
                : money(Math.abs(gap)) +
                  (gap < 0
                    ? " above your preferred budget"
                    : " below your preferred budget")
              : gap === 0
                ? "At your ₹" + threshold + " limit"
                : hi
                  ? "₹" + gap + " budget mein bachega"
                  : "₹" + gap + " below your ₹" + threshold + " limit",
          );
        if (f.priority !== "eta") why.push(timing);
        if (hint.length) why.push("Inferred occasion · " + hint.join(" · "));

        if (f.deliver_by)
          why.push(
            "About " +
              Math.max(
                0,
                Math.round(estimate(d.eta_minutes, f.deliver_by).margin!),
              ) +
              " min inside your delivery window at search",
          );
        else if (f.max_eta_minutes !== undefined)
          why.push(
            f.max_eta_minutes -
              d.eta_minutes +
              " min inside your delivery window",
          );
        why.push(
          "Spice " +
            d.spice_level +
            "/5" +
            (f.max_spice !== undefined
              ? " · " +
                (f.max_spice <= 2 ? "mild, " : "") +
                "maximum " +
                f.max_spice +
                "/5"
              : "") +
            (f.min_spice !== undefined
              ? " · minimum " + f.min_spice + "/5"
              : ""),
        );
        why.push(
          (d.veg_type === "veg"
            ? "Vegetarian"
            : d.veg_type === "egg"
              ? "Egg"
              : "Non-vegetarian") + (d.jain_friendly ? " · Jain friendly" : ""),
        );
        if (exclusions.length)
          why.push(
            "Not listed in the catalogue: " +
              exclusions.join(", ") +
              ". Cross-contact is unknown.",
          );
        return {
          ...d,
          restaurant: r.name,
          restaurant_id: r.restaurant_id,
          cuisine: r.cuisine,
          why,
          context: {
            profileRevision: user.revision,
            mealHint: hint.length ? hint : undefined,
            posted: r.open_hours,
            venueRating: r.rating,
            exclusions,
            language: m.language,
            filters: { ...f },
            portions: quantity,
            preferred:
              !!user.account &&
              f.max_price === undefined &&
              f.under_price === undefined,
            budget:
              f.price_priority !== "low_importance" &&
              (f.max_price !== undefined ||
                f.under_price !== undefined ||
                f.priority === "price" ||
                !!user.account)
                ? threshold
                : undefined,
          },
        };
      }),
  );
  const exact = (c: Choice) =>
    Number(!!frame.dish && normalize(c.name) === normalize(frame.dish));
  const proximity = (c: Choice) =>
    f.around === undefined ? 0 : Math.abs(c.price_inr - f.around);
  const optimize = (d: Choice) =>
    f.priority === "eta"
      ? d.eta_minutes
      : f.priority === "price"
        ? d.price_inr
        : f.priority === "value"
          ? -d.rating / Math.max(d.price_inr, 0.01)
          : f.priority === "rating"
            ? -d.rating
            : 0;
  const heat = (d: Choice) =>
    f.heatOrder === "highest"
      ? -d.spice_level
      : f.heatOrder === "lowest"
        ? d.spice_level
        : 0;
  // Explicit economy outranks soft heat ordering. Hard heat bounds already apply.
  const primary = (a: Choice, b: Choice) =>
    f.priority === "price" || f.priority === "value"
      ? optimize(a) - optimize(b) || heat(a) - heat(b)
      : heat(a) - heat(b) || optimize(a) - optimize(b);
  const objective = (a: Choice, b: Choice) =>
    primary(a, b) ||
    (f.priority === "eta" && f.price_priority === "cheapest"
      ? a.price_inr - b.price_inr
      : 0);
  // A stated occasion outranks a coincidental current-period match.
  const relevance = (d: Choice) => {
    const tags = d.context?.mealHint ?? [];
    if (!tags.length) return 0;
    return Number(tags.includes(meal)) + (tags.some((x) => x !== meal) ? 2 : 0);
  };
  const p = await tasteProfile(user.id);
  const scores = new Map<string, number>();
  const pool = results.filter((d) => {
    const evidence = affinity(p, d, meal);
    if (!evidence) return false;
    const taste = m.chatTaste?.[d.cuisine] ?? m.chatTaste?.[family(d.name)];
    const penalty =
      user.account &&
      f.price_priority !== "low_importance" &&
      d.price_inr * quantity > (m.temporaryTarget ?? user.budgetPaise / 100)
        ? 1
        : 0;
    scores.set(
      d.dish_id,
      evidence.score +
        (taste === "like" ? 20 : taste === "dislike" ? -20 : 0) -
        penalty,
    );
    if (taste === "like") d.why.push("Liked in this conversation");
    d.why.push(...evidence.why);
    return true;
  });
  pool.sort(
    (a, b) =>
      objective(a, b) ||
      exact(b) - exact(a) ||
      proximity(a) - proximity(b) ||
      (m.timing?.meal || m.timing?.occasion
        ? relevance(b) - relevance(a)
        : 0) ||
      scores.get(b.dish_id)! - scores.get(a.dish_id)! ||
      relevance(b) - relevance(a) ||
      b.rating - a.rating ||
      (f.delivery_priority ? a.eta_minutes - b.eta_minutes : 0) ||
      (f.price_priority === "low_importance" ? 0 : a.price_inr - b.price_inr) ||
      a.eta_minutes - b.eta_minutes ||
      a.dish_id.localeCompare(b.dish_id),
  );
  // Diversify within the same objective value, never sacrifice requested speed or price.
  const seen = new Set<string>();
  const ranked = pool
    .map((d) => {
      const key = family(d.name);
      const duplicate = Number(seen.has(key));
      seen.add(key);
      return { d, duplicate };
    })
    .sort(
      (a, b) =>
        objective(a.d, b.d) ||
        exact(b.d) - exact(a.d) ||
        proximity(a.d) - proximity(b.d) ||
        a.duplicate - b.duplicate,
    )
    .map(({ d, duplicate }) => {
      if (duplicate)
        d.why.push(
          m.language === "hi"
            ? "Isi dish ka doosra option"
            : "Another option from the same dish family",
        );
      return d;
    });
  if (usage)
    usage.ranking = {
      eligibleDigest: createHash("sha256")
        .update(
          ranked
            .map((x) => x.dish_id)
            .sort()
            .join(","),
        )
        .digest("hex"),
      rankedDigest: createHash("sha256")
        .update(ranked.map((x) => x.dish_id).join(","))
        .digest("hex"),
      fetched: menu.reduce((n, r) => n + r.dishes.length, 0),
      eligible: pool.length,
      complete,
      priority:
        f.priority === "price" || f.priority === "value"
          ? f.priority
          : (f.heatOrder ?? f.priority ?? "relevance"),
      rejected: menu.reduce((sum, v) => sum + v.dishes.length, 0) - pool.length,
      top: ranked.slice(0, 6).map((d) => d.dish_id),
    };
  if (usage?.timeline)
    usage.timeline.filterMs =
      (usage.timeline.filterMs ?? 0) + performance.now() - filterStarted;
  return ranked;
}
