import { beforeAll, expect, test } from "vitest";
import { db } from "../packages/database";
import { actor } from "./genie-harness";
import { recommendation } from "../apps/server/genie/replies";

// Read all matching catalogue rows independently of discovery, ranking and meal tags.
async function rows() {
  const rows = await db.dish.findMany({
    where: {
      veg_type: "veg",
      restaurant: { city: "Bengaluru", is_open: true },
    },
    include: {
      restaurant: {
        select: { cuisine: true, rating: true, lat: true, lng: true },
      },
    },
  });
  return rows.map((d) => {
    const r = d.restaurant,
      rad = Math.PI / 180;
    const h =
      Math.sin(((r.lat - 12.9716) * rad) / 2) ** 2 +
      Math.cos(r.lat * rad) *
        Math.cos(12.9716 * rad) *
        Math.sin(((r.lng - 77.5946) * rad) / 2) ** 2;
    return {
      ...d,
      eta:
        d.prep_minutes +
        Math.ceil((2 * 6371 * Math.asin(Math.sqrt(h)) * 60) / 25),
    };
  });
}
type Row = Awaited<ReturnType<typeof rows>>[number];
let catalog: Row[];
beforeAll(async () => {
  catalog = await rows();
  expect(catalog.length).toBeGreaterThan(300);
});
const floor = (rows: Row[]) => Math.min(...rows.map((x) => x.pricePaise)) / 100;
test.each([
  "Sabse sasta kya hai?",
  "Cheapest available dish.",
  "Budget kam hai.",
  "Lowest price doesn't matter how long it takes.",
  "Jaldi nahi chahiye bas cheap chahiye.",
  "Sabse sasta vegetarian option.",
])("price first across the full eligible catalogue · %s", async (text) => {
  const a = await actor(),
    r = await a.send(text);
  const choices = r.find("recommendations")!;
  expect(r.usage.ranking).toMatchObject({
    priority: "price",
    complete: true,
    eligible: catalog.length,
  });
  expect(choices[0].price_inr).toBe(floor(catalog));
  expect(r.text).toContain(choices[0].name);
  expect(r.text).toMatch(/lowest price|kam daam/i);
  expect(r.text).not.toMatch(/jaldi delivery|fastest/i);
  expect(r.tools).toEqual(["search_restaurants"]);
});
test.each([
  [
    "Cheapest South Indian dish",
    (r: Row) => r.restaurant.cuisine === "South Indian",
  ],
  ["Cheapest at R001", (r: Row) => r.restaurant_id === "R001"],
  ["Cheapest within 17 minutes", (r: Row) => r.eta <= 17],
] as const)("lowest scoped price · %s", async (text, accept) => {
  const a = await actor(),
    result = await a.send(text),
    scope = catalog.filter(accept);
  const choices = result.find("recommendations")!;
  expect(result.usage.ranking?.complete).toBe(true);
  expect(choices[0].price_inr).toBe(floor(scope));
  expect(choices.every((x) => scope.some((d) => d.id === x.dish_id))).toBe(
    true,
  );
  expect(result.text).toContain("Lowest price");
});
test("price and spice ranking only see dishes meeting the requested rating", async () => {
  const scope = catalog.filter(
    (d) => d.restaurant.rating >= 4 && d.rating >= 4 && d.spice_level >= 4,
  );
  const below = catalog.filter(
    (d) => d.restaurant.rating >= 4 && d.rating < 4 && d.spice_level >= 4,
  );
  expect(below.length).toBeGreaterThan(0);
  for (const request of [
    "Find something spicy rated at least 4",
    "Cheapest spicy dish rated at least 4",
  ]) {
    const result = await (await actor()).send(request);
    expect(result.usage.ranking?.eligible).toBe(scope.length);
    const picks = result.find("recommendations")!;
    expect(picks.length).toBeGreaterThan(0);
    for (const pick of picks)
      expect(scope.some((d) => d.id === pick.dish_id)).toBe(true);
    if (request.startsWith("Cheapest"))
      expect(picks[0].price_inr).toBe(floor(scope));
  }
});
test("stored and conversational allergens intersect with strict price and Jain requirements", async () => {
  const a = await actor({ diet: "jain", allergens: ["peanut"], budget: 500 });
  const r = await a.send("Cheapest under ₹300 without dairy");
  const ok = catalog.filter(
    (d) =>
      d.jain_friendly &&
      d.pricePaise < 30000 &&
      !d.allergens.some((x) => ["peanut", "dairy"].includes(x)),
  );
  const picks = r.find("recommendations")!;
  expect(picks[0].price_inr).toBe(floor(ok));
  expect(picks.every((c) => ok.some((d) => d.id === c.dish_id))).toBe(true);
});
test("fast under a budget and rating per rupee are different objectives", async () => {
  const r = await (await actor()).send("Under ₹300 and fastest.");
  expect(r.find("recommendations")![0].eta_minutes).toBe(
    Math.min(...catalog.filter((d) => d.pricePaise < 30000).map((d) => d.eta)),
  );
  const best = await (await actor()).send("Best value");
  const d = best.find("recommendations")![0];
  expect(d.rating / d.price_inr).toBeCloseTo(
    Math.max(...catalog.map((x) => (x.rating * 100) / x.pricePaise)),
    8,
  );
  expect(best.text).toMatch(/rating per rupee/i);
});
test.each(["Cheapest meal for two.", "Cheapest complete meal for two."])(
  "whole meal minimum for two · %s",
  async (text) => {
    const a = await actor(),
      r = await a.send(text),
      p = r.find("meal_plan")!;
    expect(p.lines).toHaveLength(2);
    expect(p.lines.map((x) => x.quantity)).toEqual([2, 2]);
    expect(new Set(p.lines.map((x) => x.dish.restaurant_id)).size).toBe(1);
    expect(p.total).toBe(4 * floor(catalog)); // attains a lower bound even ignoring pairing constraints
    expect(r.text).toContain("Lowest total");
    expect((await a.cart()).items).toEqual([]);
  },
);
test("relative price keeps the named restaurant", async () => {
  const a = await actor();
  const first = (await a.send("Show me R001")).find("recommendations")!;
  const r = await a.send("Cheaper but same restaurant.");
  const ok = catalog.filter(
    (x) =>
      x.restaurant_id === "R001" && x.pricePaise < first[0].price_inr * 100,
  );
  if (ok.length)
    expect(r.find("recommendations")![0].price_inr).toBe(floor(ok));
  else expect(r.text).toMatch(/nothing cheaper/i);
  for (const d of r.find("recommendations") ?? [])
    expect(d.restaurant_id).toBe("R001");
});
test.each(["A bit cheaper too", "Isse bhi sasta kuch hai?"])(
  "verified floor with a deadline · %s",
  async (text) => {
    const a = await actor();
    const first = await a.send("Cheapest within 35 minutes");
    const cutoff = (await a.load()).memory.filters.deliver_by;
    expect(cutoff).toBeTruthy();
    const r = await a.send(text);
    expect(r.find("recommendations")).toBeUndefined();
    expect(r.text).toContain("₹" + floor(catalog.filter((d) => d.eta <= 35)));
    expect(r.text).toMatch(/nothing cheaper|sasta option nahi/i);
    expect(r.text).not.toMatch(/deadline|delivery window/i);
    expect((await a.load()).memory.filters.deliver_by).toBe(cutoff);
    expect(r.tools).toEqual(["search_restaurants", "search_restaurants"]);
    expect(first.usage.ranking?.complete).toBe(true);
  },
);
test("partial results cannot establish a global minimum", async () => {
  const a = await actor();
  await a.send("Cheapest dish");
  const answer = recommendation(
    (await a.load()).memory,
    { noCompare: false, correction: false, recall: false },
    false,
  );
  expect(answer).toContain("checked so far");
});
test.each([
  ["Thoda spicy", 0, 2],
  ["Thoda sa teekha", 0, 2],
  ["Medium spicy", 2, 3],
  ["Not too spicy", 0, 2],
  ["Zyada teekha nahi", 0, 2],
  ["Bahut spicy", 5, 5],
  ["Ekdam teekha", 5, 5],
  ["Bilkul bhi spicy nahi", 0, 0],
] as const)("spoken intensity · %s", async (text, lo, hi) => {
  const r = await (await actor()).send(text);
  const picks = r.find("recommendations")!;
  expect(picks.length).toBeGreaterThan(0);
  expect(picks.every((d) => d.spice_level >= lo && d.spice_level <= hi)).toBe(
    true,
  );
  if (hi === 2) expect(r.text).toMatch(/mild|halka/i);
});
test("optional style recovery is read only and preserves both sources of allergy restrictions", async () => {
  const a = await actor({ allergens: ["soy"] });
  await a.send("Please skip peanuts");
  const r = await a.send("Find me a light snack");
  expect(r.find("recommendations")).toBeUndefined();
  expect(r.text).toMatch(/other light meals/i);
  expect(r.text).toMatch(/peanut/);
  const next = await a.send("Yes");
  const picks = next.find("recommendations")!;
  expect(picks.length).toBeGreaterThan(0);
  expect(r.text).toContain(picks[0].name);
  expect(
    picks.every((d) => !d.allergens.some((x) => ["peanut", "soy"].includes(x))),
  ).toBe(true);
  expect((await a.cart()).items).toEqual([]);
  expect(await a.count()).toBe(0);
});
