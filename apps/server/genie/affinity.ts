import type { Taste } from "@twiggy/commerce";
import { normalize, matchesTaste } from "@twiggy/contracts";
import { family, categoriesFor } from "./food";
import type { Choice } from "./state";
// This layer can suppress a candidate or reorder peers. It cannot admit a dish.
export function affinity(p: Taste | null, d: Choice, period: string) {
  let score = 0;
  const why: string[] = [];
  if (!p) return { score, why };
  const key = family(d.name),
    tags = categoriesFor(d.name, d.cuisine);
  const style = (v: string) =>
    v === "spicy"
      ? d.spice_level >= 4
      : v === "mild"
        ? d.spice_level <= 2
        : [...tags].some((t) => t === v);
  for (const item of p.signals) {
    const v = normalize(item.value);
    const match = matchesTaste(item, d);
    const source =
      item.source === "saved" ? "Saved preference" : "Your feedback";
    if (!match) {
      if (item.kind === "style" && item.weight === "like")
        score +=
          v === "fast"
            ? 10 / (1 + d.eta_minutes)
            : v === "value"
              ? 100 / (1 + d.price_inr)
              : v === "variety" &&
                  !p.history.families.some((x) => x.name === key)
                ? 1
                : 0;
      continue;
    }
    if (item.weight === "exclude") return null;
    score +=
      (item.weight === "like" ? 1 : -1) * (item.source === "saved" ? 12 : 6);
    if (item.weight === "like")
      why.push(
        source +
          " · " +
          (item.kind === "restaurant"
            ? d.restaurant
            : item.kind === "typical"
              ? "within ₹" + v
              : item.value),
      );
  }
  if (
    p.cuisines.includes(d.cuisine) &&
    !p.signals.some(
      (x) =>
        x.kind === "cuisine" && normalize(x.value) === normalize(d.cuisine),
    )
  ) {
    score += 8;
    why.push("Saved cuisine · " + d.cuisine);
  }
  if (p.spice === d.spice_level) {
    score += 4;
    why.push("Saved spice · " + p.spice + "/5");
  }
  const h = p.history;
  const f = h.families.find((x) => x.name === key);
  if (f) {
    score += Math.min(f.score, 7);
    why.push(
      "Order history · " +
        key +
        " in " +
        f.count +
        " delivered " +
        (f.count === 1 ? "order" : "orders"),
    );
  }
  for (const x of [
    h.cuisines.find((x) => x.name === d.cuisine),
    h.spice.find((x) => x.name === String(d.spice_level)),
    h.venues.find((x) => x.name === d.restaurant),
    h.styles.find((x) => style(x.name)),
  ]) {
    if (x && x.count >= 3) {
      score += Math.min(3, x.score / 3);
      why.push(
        "Order history · " +
          (h.spice.includes(x) ? "spice " + x.name + "/5" : x.name) +
          " in " +
          x.count +
          " orders",
      );
    }
  }
  if (
    h.byPeriod.some((x) => x.period === period && x.ids.includes(d.dish_id))
  ) {
    score += 2;
    why.push("Ordered before at this meal period");
  }
  return { score, why: why.slice(0, 2) };
}
