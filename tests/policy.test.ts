import { test, expect } from "vitest";
import { catalogue, decode } from "../packages/database/archive";
import { evaluate, type Customer } from "../packages/commerce/policy";
import { profile, query } from "../packages/contracts/index";
const { restaurants, dishes } = catalogue();
const p: Customer = {
  city: "Bengaluru",
  allergens: [],
  diet: "veg",
  budgetPaise: 50000,
  lat: null,
  lng: null,
};
const check = (id: string, user: Partial<Customer> = {}, filters = {}) => {
  const dish = dishes.find((d) => d.id === id)!;
  return evaluate(
    { ...p, ...user },
    restaurants.find((r) => r.id === dish.restaurant_id)!,
    dish,
    query.parse(filters),
  );
};
test("rejects altered archive before decompression", () =>
  expect(() => decode(new Uint8Array(8))).toThrow(/checksum/));
test.each(["veg", "jain", "eggetarian"] as const)("%s rejects D0002", (diet) =>
  expect(check("D0002", { diet }, { diet: "nonveg" }).reasons).toContain(
    "DIET_CONFLICT",
  ),
);
test("eggetarian accepts egg and vegetarian, nonveg accepts chicken", () => {
  const egg = dishes.find(
    (d) =>
      d.veg_type === "egg" &&
      restaurants.some((r) => r.id === d.restaurant_id && r.is_open),
  )!;
  const user = {
    city: restaurants.find((r) => r.id === egg.restaurant_id)!.city,
    budgetPaise: 100000,
    diet: "eggetarian" as const,
  };
  expect(check(egg.id, user).reasons).toEqual([]);
  expect(check(egg.id, { ...user, diet: "veg" }).reasons).toContain(
    "DIET_CONFLICT",
  );
  expect(check("D0001", { diet: "eggetarian" }).reasons).toEqual([]);
  expect(check("D0002", { diet: "nonveg" }).reasons).toEqual([]);
});
test("Jain requires both flags and respects peanut allergy", () => {
  expect(check("D0001", { diet: "jain" }).reasons).toContain("DIET_CONFLICT");
  expect(check("D0010", { diet: "jain" }).reasons).toEqual([]);
  expect(
    check(
      "D0010",
      { diet: "jain", allergens: ["peanut"] },
      { exclude_allergens: "milk" },
    ).reasons,
  ).toEqual(["ALLERGEN_CONFLICT"]);
});
test("unions request exclusions with stored aliases and rejects unknown allergens", () => {
  expect(
    profile.parse({
      city: " pune ",
      diet: "VEG",
      allergens: ["Groundnuts", "tree nuts", "Soya", "milk"],
    }).allergens,
  ).toEqual(["peanut", "tree_nut", "soy", "dairy"]);
  expect(
    check(
      "D0003",
      { allergens: ["peanut"] },
      { exclude_allergens: "milk,cashew" },
    ).reasons,
  ).toContain("ALLERGEN_CONFLICT");
  expect(() => query.parse({ exclude_allergens: "nuts" })).toThrow();
});
test("closed R013 blocks D0301", () =>
  expect(check("D0301").reasons).toEqual(["RESTAURANT_CLOSED"]));
test("integer paise and strict or inclusive ceilings", () => {
  expect(
    check("D0001", { budgetPaise: 34299 }, { max_price: "500" }).reasons,
  ).toEqual(["BUDGET_EXCEEDED"]);
  expect(
    check("D0001", { budgetPaise: 34300 }, { max_price: "343" }).reasons,
  ).toEqual([]);
  expect(check("D0001", {}, { under_price: "343" }).reasons).toEqual([
    "BUDGET_EXCEEDED",
  ]);
});
test("city reference vs exact coordinates", () => {
  expect(check("D2114", {}, { max_eta_minutes: "17" })).toMatchObject({
    travel_minutes: 6,
    eta_minutes: 18,
    reasons: ["ETA_EXCEEDED"],
  });
  expect(check("D2114").distance_km).toBeCloseTo(2.37, 1);
  expect(check("D2114", { lat: 12.98349, lng: 77.57642 })).toMatchObject({
    travel_minutes: 0,
    eta_minutes: 12,
  });
  expect(check("D2114", { city: "Delhi" }).reasons).toContain("CITY_MISMATCH");
});
