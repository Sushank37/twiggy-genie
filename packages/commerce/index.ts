import { db } from "@twiggy/database";
import { normalize, type Filters } from "@twiggy/contracts";
import { evaluate, type Customer } from "./policy";

const contains = (value: string, term?: string) =>
  !term || normalize(value).includes(term);
export async function discover(
  p: Customer,
  q: Filters,
  id?: string,
  source: Pick<typeof db, "restaurant"> = db,
) {
  const venues = await source.restaurant.findMany({
    where: id
      ? { id }
      : q.query
        ? {
            OR: [
              { city: p.city },
              {
                dishes: {
                  some: { name: { contains: q.query, mode: "insensitive" } },
                },
              },
            ],
          }
        : { city: p.city, is_open: true },
    omit: { description: true },
    include: { dishes: true },
  });
  if (id && !venues.length) return null;
  const rejected = new Set<string>();
  const conflicts = new Set<string>();
  const blocked = new Set<string>();
  let local = false,
    closed = false,
    elsewhere = false;
  const results = venues.flatMap((r) => {
    if (
      !contains(r.name, q.restaurant) ||
      !contains(r.cuisine, q.cuisine) ||
      r.rating < (q.min_rating ?? 0)
    )
      return [];
    const dishes = r.dishes
      .flatMap((d) => {
        if (
          !contains(d.name, q.dish) ||
          ![r.name, r.cuisine, d.name].some((s) => contains(s, q.query))
        )
          return [];
        const { reasons, ...timing } = evaluate(p, r, d, q);
        if (!id && q.query && contains(d.name, q.query)) {
          if (r.city !== p.city) elsewhere = true;
          else if (!r.is_open) closed = true;
          else {
            local = true;
            for (const reason of reasons) blocked.add(reason);
            if (reasons.includes("ALLERGEN_CONFLICT"))
              for (const a of [...p.allergens, ...(q.exclude_allergens ?? [])])
                if (d.allergens.includes(a)) conflicts.add(a);
          }
        }
        if (reasons.length) {
          if (id) reasons.forEach((reason) => rejected.add(reason));
          return [];
        }
        return [
          {
            id: d.id,
            name: d.name,
            price_inr: d.pricePaise / 100,
            rating: d.rating,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            allergens: d.allergens,
            spice_level: d.spice_level,
            prep_minutes: d.prep_minutes,
            ...timing,
          },
        ];
      })
      .sort(
        (a, b) =>
          (q.sort === "price"
            ? a.price_inr - b.price_inr
            : q.sort === "eta"
              ? a.eta_minutes - b.eta_minutes
              : q.sort === "name"
                ? a.name.localeCompare(b.name)
                : b.rating - a.rating) || a.id.localeCompare(b.id),
      );
    if (!dishes.length && !id) return [];
    return [
      {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        is_open: r.is_open,
        open_hours: r.open_hours,
        price_band: r.price_band,
        rating: r.rating,
        dishes,
      },
    ];
  });
  results.sort(
    (a, b) =>
      (q.sort === "price"
        ? a.dishes[0].price_inr - b.dishes[0].price_inr
        : q.sort === "eta"
          ? a.dishes[0].eta_minutes - b.dishes[0].eta_minutes
          : q.sort === "name"
            ? a.name.localeCompare(b.name)
            : b.rating - a.rating) || a.id.localeCompare(b.id),
  );
  const start = (q.page - 1) * q.limit;
  if (id) {
    const menu = results[0],
      items = menu?.dishes ?? [];
    return {
      page: q.page,
      limit: q.limit,
      total: items.length,
      restaurants: menu
        ? [{ ...menu, dishes: items.slice(start, start + q.limit) }]
        : [],
      reasons: items.length ? [] : [...rejected].sort(),
    };
  }
  return {
    page: q.page,
    limit: q.limit,
    total: results.length,
    restaurants: results.slice(start, start + q.limit),
    ...(results.length === 0 && conflicts.size
      ? { conflicting_allergens: [...conflicts].sort() }
      : {}),
    reasons:
      q.city && q.city !== p.city
        ? ["CITY_MISMATCH"]
        : results.length || !q.query
          ? []
          : local
            ? [...blocked].sort()
            : closed
              ? ["RESTAURANT_CLOSED"]
              : elsewhere
                ? ["CITY_MISMATCH"]
                : [],
  };
}
export type Results = NonNullable<Awaited<ReturnType<typeof discover>>>;
export { tighten } from "./bill";
export * from "./cart";
export * from "./checkout";
export * from "./lifecycle";
export * from "./core";
export * from "./profile";
export { recentMeals } from "./recall";
export { checkEvidence } from "./policy";
export * from "./together";
export * from "./taste";
