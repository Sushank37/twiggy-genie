import { expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { actor } from "./genie-harness";
import { db } from "../packages/database";
import { dishes } from "../evals/dataset";
const profile = { diet: "nonveg", budget: 500, city: "Bengaluru" };
const create = () => actor(profile);
type Diner = Awaited<ReturnType<typeof actor>>;
const voice = (a: Diner, t: string) =>
  a.send(t, undefined, "voice", { action: "message" });
async function pending() {
  const a = await create();
  await a.send("Add D1511");
  const c = await a.cart();
  const b = await a.send("Add D1656");
  expect(b.code).toBe("RESTAURANT_CONFLICT");
  expect(b.find("transaction")).toMatchObject({
    kind: "switch",
    source: "Royal Darbar 61",
    target: "Dragon Hub 67",
    total: 114,
    item: { name: "Chilli Paneer", line_inr: 409 },
  });
  expect(await a.cart()).toEqual(c);
  expect(JSON.stringify(await a.load())).not.toContain('"proposal":');
  return a;
}
test.each([
  "switch",
  "switch in Cart",
  "switch kar do",
  "usse change karke chilli paneer daalna bhai",
  "haan chilli paneer hi chahiye",
])("transactional switch %s", async (t) => {
  const a = await pending();
  const r = await voice(a, t);
  expect(r.tools, r.text).toEqual(["add_to_cart"]);
  expect(r.find("cart_updated")?.total_inr).toBe(409);
  const c = await a.cart();
  expect(c.version).toBe(2);
  expect(c.items.map((i: { dish_id: string }) => i.dish_id)).toEqual(["D1656"]);
  expect((await a.send("switch")).tools).not.toContain("add_to_cart");
  expect(await a.cart()).toEqual(c);
  expect(await a.count()).toBe(0);
});
test("transactional multi-line switch discloses every removal and commits once", async () => {
  const a = await actor();
  await a.send("Add D0001");
  await a.send("Add D0005");
  const r = await a.send("Add D2101");
  expect(r.find("transaction")?.items).toHaveLength(2);
  const { revision } = await a.load();
  const req = () =>
    a.req(a.path + "/messages", {
      revision,
      text: "switch",
      eventId: randomUUID(),
    });
  const responses = await Promise.all([req(), req()]);
  await Promise.all(responses.map((r) => r.arrayBuffer()));
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await a.cart()).version).toBe(3);
  expect((await a.cart()).items).toHaveLength(1);
  expect(await a.count()).toBe(0);
});
test.each([
  "Keep current cart",
  "cancel that change",
  "no thanks",
  "haan but abhi order mat karna",
  "show me pizza",
])("transactional abandoned switch %s", async (text) => {
  const a = await pending(),
    c = await a.cart();
  await a.send(text);
  await a.send("switch");
  expect(await a.cart()).toEqual(c);
  expect(await a.count()).toBe(0);
});
test("transactional expired switch cannot mutate", async () => {
  const a = await pending();
  const row = await db.conversation.findUniqueOrThrow({ where: { id: a.id } });
  const state = JSON.parse(JSON.stringify(row.memory));
  state.transaction.expires = 1;
  await db.conversation.update({
    where: { id: a.id },
    data: { memory: state },
  });
  expect((await a.send("switch")).code).toBe("ACTION_EXPIRED");
  expect((await a.cart()).total_inr).toBe(114);
});
test.each(["price", "closed", "edit", "allergy"])(
  "transactional switch rechecks %s",
  async (mode) => {
    const a = await pending();
    const price = (pricePaise: number) =>
      db.dish.update({ where: { id: "D1656" }, data: { pricePaise } });
    const open = (is_open: boolean) =>
      db.restaurant.update({ where: { id: "R067" }, data: { is_open } });
    try {
      if (mode === "price") await price(41000);
      if (mode === "closed") await open(false);
      if (mode === "edit")
        await a.read("/cart/items/D1511", { quantity: 2 }, "PATCH");
      if (mode === "allergy")
        await a.read("/profile", { allergens: ["soy"] }, "PATCH");
      const c = await a.cart();
      const r = await a.send("switch");
      expect(r.code).toBe(
        mode === "closed" ? "RESTAURANT_CLOSED" : "CART_CHANGED",
      );
      expect(await a.cart()).toEqual(c);
    } finally {
      if (mode === "price") await price(40900);
      if (mode === "closed") await open(true);
    }
  },
);
test("transactional two servings need explicit saved budget and explicit resume", async () => {
  const a = await create();
  await a.send("Add D1656");
  const r = await a.send("Set quantity to 2 D1656");
  expect(r.find("transaction")).toMatchObject({
    kind: "budget",
    cap: 500,
    proposed: 818,
    gap: 318,
    lower: 1,
  });
  for (const t of [
    "no i want 2",
    "do hi chahiye",
    "Budget badha ke nau sau kar do",
  ]) {
    const x = await voice(a, t);
    expect(x.tools).toEqual([]);
    expect(x.find("transaction")?.kind).toBe("budget");
    expect((await a.cart()).total_inr).toBe(409);
  }
  expect((await a.load()).memory.transaction.request).toBe(900);
  expect((await a.cart()).budget_inr).toBe(500);
  await a.read("/profile", { budget: 900 }, "PATCH");
  expect((await a.cart()).total_inr).toBe(409);
  const resumed = await a.send("Resume change");
  expect(resumed.find("cart_updated")?.total_inr, resumed.text).toBe(818);
  expect((await a.send("Resume change")).tools).not.toContain("add_to_cart");
  expect(await a.count()).toBe(0);
});
test("transactional alternative totals include all other items", async () => {
  const a = await actor({ ...profile, budget: 800 });
  await a.send("Add D0001");
  await a.send("Add D0005");
  const r = await a.send("Set quantity to 2 D0001");
  expect(r.code).toBe("BUDGET_EXCEEDED");
  const alt = await a.send("Find alternatives");
  const choices = alt.find("recommendations") ?? [];
  expect(choices.length, alt.text).toBeGreaterThan(0);
  for (const c of choices) {
    expect(c.restaurant_id).toBe("R001");
    expect(c.price_inr * 2 + 286).toBeLessThanOrEqual(800);
  }
  expect((await a.cart()).total_inr).toBe(629);
});
test("transactional line selection binds the original cart version", async () => {
  const a = await actor();
  await a.send("Add D0001");
  await a.send("Add D0005");
  const q = await a.send("Make it two");
  expect(q.find("transaction")?.kind).toBe("line");
  await a.read("/cart/items/D0001", { quantity: 3 }, "PATCH");
  expect((await a.send("Option 1")).code).toBe("CART_CHANGED");
  expect((await a.cart()).items[0].quantity).toBe(3);
});
test("transactional voice quantity, remove expensive and retain", async () => {
  const a = await actor({ ...profile, budget: 2500 });
  await a.send("Add D0001");
  await voice(a, "iski quantity teen kar do");
  await voice(a, "ek kam kar");
  expect((await a.cart()).items[0].quantity).toBe(2);
  await a.send("Add D0002");
  await a.send("Remove the expensive one");
  expect((await a.cart()).items[0].dish_id).toBe("D0002");
  await a.send("Add D0001");
  await a.send("Keep only the Mysore Masala Dosa");
  expect(
    (await a.cart()).items.map((x: { dish_id: string }) => x.dish_id),
  ).toEqual(["D0001"]);
});
test("transactional outage cannot authorize orders or drop exclusions", async () => {
  const a = await pending();
  vi.stubEnv("GENIE_PROVIDER", "gemini");
  vi.stubEnv("GEMINI_API_KEY", "synthetic");
  vi.stubEnv("GENIE_MODEL_RETRIES", "0");
  const real = fetch;
  vi.stubGlobal("fetch", ((x, init) =>
    String(x instanceof Request ? x.url : x).includes("googleapis.com")
      ? Promise.resolve(new Response("unavailable", { status: 503 }))
      : real(x, init)) as typeof fetch);
  expect((await a.send("switch")).usage.provider).toBe("controller");
  const conflict = await a.send("Make it two");
  expect(conflict.code).toBe("BUDGET_EXCEEDED");
  expect((await a.send("no i want two")).usage.provider).toBe("controller");
  await a.send("Cancel change");
  const r = await a.send("Recommend something without peanuts");
  expect(r.usage.provider).toBe("fallback");
  expect(r.find("recommendations")?.length).toBeGreaterThan(1);
  expect((await a.send("second one")).usage.provider).toBe("controller");
  await a.send("Review order");
  await voice(a, "Nahi order mat karna");
  expect(await a.count()).toBe(0);
});
const extreme =
  "Mujhe Na Kuchh Aisa Tika khane ka ki khane ke bad Aisa Aankhon Se Aansu a Jaaye aur mere ko peanuts aur dudh se allergy hai theek hai To Aisa Kuchh Nahin hone chahie.";
test("transactional extreme voice ranking then allergy lifecycle", async () => {
  const a = await create();
  const r = await voice(a, extreme);
  expect(r.find("recommendations")?.[0].spice_level, r.text).toBe(5);
  for (const t of [
    r,
    await a.send("anything faster?"),
    await a.send("Show menu for R085"),
    await a.send("compare these options"),
  ]) {
    for (const d of t.find("recommendations") ?? [])
      expect(
        dishes
          .get(d.dish_id)!
          .allergens.filter((x) => ["peanut", "dairy"].includes(x)),
      ).toEqual([]);
  }
  await a.send("Reset chat filters");
  await a.send("Add D2101");
  for (const text of ["Add D1656", "swap D2101 for D1656", "Add D2103"]) {
    const b = await a.send(text);
    expect(b.code, b.text).toBe("ALLERGEN_CONFLICT");
  }
  expect((await a.cart()).total_inr).toBe(272);
  expect(await a.count()).toBe(0);
});
test("transactional new cart allergy blocks review and quantity and allows safe recovery", async () => {
  const a = await create();
  await a.send("Add D1656");
  await a.send("Review order");
  const ack = await a.ack();
  const r = await voice(a, "Peanuts aur dudh nahi chahiye");
  expect(r.find("transaction")?.kind).toBe("allergy");
  expect((await a.send("Yes", ack)).tools).not.toContain("place_order");
  expect((await a.send("Review order")).code).toBe("PREFERENCE_CONFLICT");
  expect((await a.send("Set quantity to 1 D1656")).code).toBe(
    "ALLERGEN_CONFLICT",
  );
  const alt = await a.send("Find eligible alternatives");
  expect(alt.find("recommendations")?.length).toBeGreaterThan(0);
  for (const c of alt.find("recommendations")!)
    expect(c.allergens.some((x) => ["peanut", "dairy"].includes(x))).toBe(
      false,
    );
  expect(await a.count()).toBe(0);
});
test("transactional pending question survives a bare quantity answer", async () => {
  const a = await actor();
  await a.send("Add D0001");
  await a.send("change quantity");
  expect((await a.send("three")).find("cart_updated")?.items[0].quantity).toBe(
    3,
  );
});

test("transactional unresolved compound disclosure blocks editing and checkout", async () => {
  const a = await create();
  await a.send("Add D1511");
  const r = await a.send("I am allergic to peanut and sesame");
  expect(r.find("clarification_required")).toBeTruthy();
  expect((await a.load()).memory.filters.exclude_allergens).toContain("peanut");
  for (const t of ["Add D1656", "Review order", "yes"])
    expect((await a.send(t)).tools).toEqual([]);
  expect((await a.cart()).total_inr).toBe(114);
  expect(await a.count()).toBe(0);
});
test("transactional keep-only clarification preserves the edit and selected line", async () => {
  const a = await actor();
  await a.send("Add D0001");
  await a.send("Add D0005");
  const q = await a.send("Keep only the dish");
  expect(q.find("transaction")?.kind).toBe("line");
  await a.send("Option 2");
  expect(
    (await a.cart()).items.map((i: { dish_id: string }) => i.dish_id),
  ).toEqual(["D0005"]);
});
test("transactional double answers the line question exactly once", async () => {
  const a = await actor();
  await a.send("Add D0001");
  await a.send("Add D0005");
  await a.send("double it");
  await a.send("Option 1");
  const c = await a.cart();
  expect(c.items.map((i: { quantity: number }) => i.quantity)).toEqual([2, 1]);
  await a.send("Option 1");
  expect(await a.cart()).toEqual(c);
});
test("transactional alternatives never turn a question into a swap", async () => {
  const a = await create();
  await a.send("Add D1656");
  await a.send("Make it two");
  await a.send("Find alternatives");
  const c = await a.cart();
  await a.send("What if I choose the second one?");
  expect(await a.cart()).toEqual(c);
});
test("transactional named optimization over displayed options is read-only", async () => {
  const a = await create();
  const r = await a.send("Recommend something tasty");
  const picks = r.find("recommendations")!;
  const reply = await voice(a, "cheaper wala");
  const price = Math.min(...picks.map((x) => x.price_inr));
  expect(
    picks.filter((x) => x.price_inr === price).length > 1
      ? !!reply.find("clarification_required")
      : reply.find("recommendations")?.[0].price_inr === price,
  ).toBe(true);
  expect((await a.cart()).items).toHaveLength(0);
});
test("transactional review button names the saved limit and cannot change it", async () => {
  const a = await create();
  await a.send("Add D1656");
  await a.send("Make it two");
  expect((await a.send("Review budget")).find("transaction")).toMatchObject({
    request: 818,
  });
  await a.send("Resume change");
  expect((await a.cart()).total_inr).toBe(409);
  expect((await a.cart()).budget_inr).toBe(500);
});

test.each(["Do not increase the limit", "Profile budget mat change karna"])(
  "transactional withdrawal forgets the proposed increase but retains quantity: %s",
  async (text) => {
    const a = await create();
    await a.send("Add D1656");
    await a.send("Make it two");
    await a.send("Raise my budget to 910");
    expect((await a.load()).memory.transaction.request).toBe(910);
    const response = await voice(a, text);
    expect(response.tools).toEqual([]);
    const p = (await a.load()).memory.transaction;
    expect(p.request).toBeUndefined();
    expect(p.item.quantity).toBe(2);
    await a.read("/profile", { budget: 910 }, "PATCH");
    expect((await a.send("Resume change")).tools).not.toContain("add_to_cart");
    expect((await a.cart()).total_inr).toBe(409);
    expect(await a.count()).toBe(0);
  },
);
test("transactional repeated named replacement acknowledges an already resolved target", async () => {
  const a = await pending();
  await a.send("switch");
  const c = await a.cart();
  const reply = await a.send("switch in the cart with chilli paneer");
  expect(reply.tools).toEqual(["view_cart"]);
  expect(reply.find("transaction")).toBeUndefined();
  expect(await a.cart()).toEqual(c);
});

test("transactional switch after an allergy refusal never requests an unrelated search", async () => {
  const a = await create();
  await a.send("No dairy or peanuts");
  await a.send("Add D2101");
  const before = await a.cart();
  expect((await a.send("Add D1656")).code).toBe("ALLERGEN_CONFLICT");
  for (const msg of ["switch", "switch in cart", "switch kar do"]) {
    const t = await voice(a, msg);
    expect(t.tools).toEqual(["view_cart"]);
    expect(t.find("transaction")?.kind).toBe("allergy");
    expect(await a.cart()).toEqual(before);
  }
  expect(await a.count()).toBe(0);
});
