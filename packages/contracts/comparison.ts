const whole = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
const fractional = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export function money(rupees: number) {
  const value = Math.round(rupees * 100) / 100;
  return (Number.isInteger(value) ? whole : fractional).format(value);
}
type Meal = {
  name: string;
  eta_minutes: number;
  price_inr: number;
  rating: number;
  spice_level: number;
};
type Pref = {
  priority?: "price" | "eta" | "rating" | "value";
  price_priority?: string;
  min_spice?: number;
  max_spice?: number;
};
export const metrics = [
  "eta_minutes",
  "price_inr",
  "rating",
  "spice_level",
] as const;
export type Metric = (typeof metrics)[number];
// Full ties are shown once in prose. Partial winners share the same treatment.
export function leaders<T extends Meal>(items: T[], key: Metric, hot = false) {
  const best = (
    key === "rating" || (key === "spice_level" && hot) ? Math.max : Math.min
  )(...items.map((d) => d[key]));
  return items.filter((d) => d[key] === best);
}
export function comparison(items: Meal[], pref: Pref = {}, hi = false) {
  if (items.length < 2) return "";
  const first = items[0],
    hot = (pref.min_spice ?? 0) >= 4;
  const primary: Metric =
    pref.priority === "eta"
      ? "eta_minutes"
      : pref.priority === "price"
        ? "price_inr"
        : "rating";
  const sequence = [
    ...new Set<Metric>([
      primary,
      ...(pref.max_spice !== undefined || hot ? ["spice_level" as const] : []),
      "rating",
      "eta_minutes",
      "spice_level",
      "price_inr",
    ]),
  ];
  const same = (k: Metric) => items.every((i) => i[k] === first[k]);
  const ties = [];
  if (same("eta_minutes"))
    ties.push(
      hi
        ? first.eta_minutes + " min mein aayenge"
        : "arrive in " + first.eta_minutes + " minutes",
    );
  if (same("price_inr"))
    ties.push(
      hi
        ? money(first.price_inr) + " ke hain"
        : "cost " + money(first.price_inr),
    );
  if (same("rating"))
    ties.push(
      hi
        ? "inki rating " + first.rating + " hai"
        : "are rated " + first.rating + "/5",
    );
  if (same("spice_level"))
    ties.push(
      hi
        ? "spice " + first.spice_level + "/5 hai"
        : "have spice " + first.spice_level + "/5",
    );
  const prefix =
    items.length === 2 ? (hi ? "Dono" : "Both") : hi ? "Teeno" : "All three";
  const intro = ties.length
    ? prefix +
      " " +
      new Intl.ListFormat(hi ? "en-IN" : "en", { style: "long" })
        .format(ties)
        .replace(" and ", hi ? " aur " : " and ") +
      ". "
    : "";
  const clauses: string[] = [];
  let shortlist = items;
  for (const key of sequence) {
    if (same(key)) continue;
    const winners = leaders(shortlist, key, hot);
    if (winners.length === shortlist.length) continue;
    const joint = winners.length > 1;
    const names = winners.map((d) => d.name).join(hi ? " aur " : " and ");
    const d = winners[0],
      label = {
        eta_minutes: hi
          ? "sabse jaldi · " + d.eta_minutes + " min"
          : "fastest at " + d.eta_minutes + " min",
        price_inr: hi
          ? "sabse kam daam · " + money(d.price_inr)
          : "lowest price at " + money(d.price_inr),
        rating: hi
          ? "zyada rating · " + d.rating + "/5"
          : "higher rating at " + d.rating + "/5",
        spice_level:
          d.spice_level === 0
            ? hi
              ? "bilkul teekha nahi"
              : "zero spice"
            : (hot
                ? hi
                  ? "zyada teekha"
                  : "more spice"
                : hi
                  ? "kam teekha"
                  : "milder") +
              " at " +
              d.spice_level +
              "/5",
      }[key];
    const qualifier =
      shortlist === items ? "" : hi ? "Inmein se " : "Between those two, ";
    const verb = hi
      ? " · "
      : joint
        ? " tie for "
        : key === "eta_minutes" || label.startsWith("milder")
          ? " is "
          : key === "spice_level"
            ? " has "
            : " has the ";
    clauses.push(qualifier + names + verb + label + ".");
    if (joint) shortlist = winners;
    else if (shortlist !== items || clauses.length === 2) break;
  }
  return (intro + clauses.join(" ")).trim();
}
