import { expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { actor } from "./genie-harness";
import { authenticate } from "../apps/server/auth";
import { db } from "../packages/database";
import { tick, mutate } from "../packages/commerce";
import { dishFamily } from "../packages/contracts";
async function member() {
  const a = await actor();
  const ownerId = (await authenticate("Bearer " + a.token))!.id;
  await db.account.create({
    data: {
      ownerId,
      email: randomUUID() + "@example.org",
      fullName: "Test Diner",
      passwordHash: "test-disabled",
      cuisines: [],
    },
  });
  const patch = (body: object) => a.read("/taste", body, "PATCH");
  const opt = (key = "rememberTaste", enabled = true) =>
    patch({ action: "settings", key, enabled });
  return { ...a, ownerId, patch, opt };
}
async function order(
  a: Awaited<ReturnType<typeof member>>,
  id = "D0001",
  status: "DELIVERED" | "CANCELLED" = "DELIVERED",
) {
  await a.send("Add " + id);
  await a.send("Review order");
  const r = await a.send("Confirm", await a.ack());
  expect(r.find("order_placed")).toBeTruthy();
  if (status === "CANCELLED")
    await a.read("/orders/" + r.find("order_placed")!.order_id + "/cancel", {});
  else await tick(() => new Date(Date.now() + 3600000));
}
test("guests have no profile and cannot enable one", async () => {
  const a = await actor();
  expect(await a.read("/taste")).toBeNull();
  expect((await a.req("/taste", { action: "disable" }, "PATCH")).status).toBe(
    403,
  );
});
test("opt-ins default off and a conversational offer never consents", async () => {
  const a = await member();
  expect((await a.send("Remember that I like spicy food")).text).toMatch(
    /Enable/,
  );
  await a.opt();
  expect((await a.send("Mujhe South Indian bahut pasand hai")).text).toMatch(
    /save/i,
  );
  expect((await a.read("/taste")).signals).toEqual([]);
});
test("Hinglish exclusion, user isolation, editing and removal", async () => {
  const a = await member(),
    b = await member();
  await a.opt();
  await a.send("Next time Chinese recommend mat karna");
  const p = await a.read("/taste");
  expect(p.signals[0]).toMatchObject({ value: "Chinese", weight: "exclude" });
  expect((await b.read("/taste")).signals).toEqual([]);
  expect(
    (await a.send("Show Chinese food")).find("recommendations"),
  ).toBeUndefined();
  await a.patch({
    action: "save",
    item: { kind: "cuisine", value: "Chinese", weight: "like" },
  });
  expect((await a.read("/taste")).signals).toHaveLength(1);
  await a.send("Forget that I like Chinese food");
  expect((await a.read("/taste")).signals).toHaveLength(0);
});
test("temporary preference outranks saved spice without replacing it", async () => {
  const a = await member();
  await a.opt();
  await a.send("Remember that I like spicy food");
  const r = await a.send("Sirf aaj ke liye mild food chahiye");
  expect(r.find("recommendations")?.length).toBeTruthy();
  for (const d of r.find("recommendations")!)
    expect(d.spice_level).toBeLessThanOrEqual(2);
  expect((await a.read("/taste")).signals[0].value).toBe("spicy");
});
test("inferred history counts distinct delivered personal orders, reset preserves orders", async () => {
  const a = await member();
  await a.opt("preferenceMemory");
  await order(a);
  await order(a, "D0001", "CANCELLED");
  expect((await a.read("/taste")).history.count).toBe(1);
  await order(a);
  await order(a);
  expect((await a.read("/taste")).history.families[0].count).toBe(3);
  const r = await a.send("You know my taste");
  expect(r.find("recommendations")?.[0].why.join(" ")).toMatch(/3 delivered/);
  await a.patch({ action: "reset", scope: "inferred", confirmed: true });
  expect((await a.read("/taste")).history.count).toBe(0);
  expect(await a.count()).toBe(4);
});
test("repeat by history rejects newly excluded peanut dish", async () => {
  const a = await member();
  await a.opt("preferenceMemory");
  await order(a, "D0010");
  await a.send("I am allergic to peanuts");
  const r = await a.send("Last time wala order karna hai");
  expect(r.find("meal_plan")).toBeUndefined();
  expect(r.text).toMatch(/unavailable|restrictions/);
  expect((await a.cart()).items).toHaveLength(0);
});
test("explicit group import is limited to opted-in taste data", async () => {
  const a = await member();
  expect((await a.req("/taste/import")).status).toBe(409);
  await a.opt();
  await a.send("Remember that I like spicy food");
  expect(await a.read("/taste/import")).toEqual({
    spice: null,
    styles: ["spicy"],
    cuisines: [],
  });
  await a.patch({ action: "disable" });
  expect((await a.req("/taste/import")).status).toBe(409);
});
test("destructive reset requires consent and does not clear a cart", async () => {
  const a = await member();
  await a.opt();
  await a.send("Remember that I like dosa");
  await a.send("Add D0001");
  expect(
    (await a.req("/taste", { action: "reset", scope: "all" }, "PATCH")).status,
  ).toBe(400);
  expect(
    (await a.patch({ action: "reset", scope: "all", confirmed: true })).signals,
  ).toEqual([]);
  expect((await a.cart()).items.length).toBe(1);
});
test.each([
  "Bhai tu hi decide kar",
  "Choose something for me",
  "Jo best hai wahi bata",
  "Surprise me under ₹300",
  "Aaj kuch naya try karna hai",
  "I trust your choice",
])("one grounded pick · %s", async (text) => {
  const a = await actor({ allergens: ["peanut", "dairy"], budget: 300 });
  const r = await a.send(text, undefined, "voice", { action: "message" });
  const choices = r.find("recommendations");
  expect(choices, r.text).toHaveLength(1);
  const d = choices![0];
  expect(d.allergens).not.toContain("dairy");
  expect(d.allergens).not.toContain("peanut");
  expect(r.text).toContain(d.name);
  expect(d.price_inr).toBeLessThanOrEqual(300);
  expect(r.tools).toContain("search_restaurants");
  expect(r.tools).not.toContain("add_to_cart");
});
test("surprise avoids variants and stays available without provider access", async () => {
  vi.stubEnv("GENIE_PROVIDER", "gemini");
  vi.stubEnv("GEMINI_API_KEY", "");
  const a = await actor();
  const picks = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const r = await a.send("Surprise me");
    picks.add(dishFamily(r.find("recommendations")![0].name));
  }
  expect(picks.size).toBe(3);
});
test("authorized feedback skips the family immediately, can be undone", async () => {
  const a = await member();
  await a.opt("learnFeedback");
  const d = (await a.send("You decide")).find("recommendations")![0];
  const r = await a.send("Not interested " + d.dish_id);
  expect(
    r
      .find("recommendations")
      ?.some((x) => dishFamily(x.name) === dishFamily(d.name)),
  ).toBe(false);
  const p = await a.read("/taste");
  expect(p.signals[0].source).toBe("feedback");
  expect(
    (await a.patch({ action: "remove", item: p.signals[0] })).signals,
  ).toEqual([]);
});
test("previous group and nonadjacent references revalidate", async () => {
  const a = await actor();
  const list = (await a.send("Suggest food")).find("recommendations")!;
  const c = await a.send("First and third compare karo");
  expect(c.find("comparison")?.map((x) => x.dish_id)).toEqual([
    list[0].dish_id,
    list[2].dish_id,
  ]);
  const prev = await a.send("Usse pehle jo bataya tha");
  expect(prev.find("recommendations")?.map((x) => x.dish_id)).toEqual(
    list.map((x) => x.dish_id),
  );
});
test.each([
  "Complete meal under 600",
  "₹500 mein ek proper meal bana de",
  "Ek starter aur main course suggest karo",
  "₹700 mein do logon ka dinner",
])("quoted compatible meal · %s", async (text) => {
  const a = await actor({ allergens: ["peanut"] });
  const r = await a.send(text);
  const p = r.find("meal_plan");
  expect(p, r.text).toBeDefined();
  expect(p!.lines).toHaveLength(2);
  expect(new Set(p!.lines.map((l) => l.dish.restaurant_id)).size).toBe(1);
  for (const x of p!.lines) {
    expect(x.quantity).toBe(text.includes("logon") ? 2 : 1);
    expect(x.dish.allergens).not.toContain("peanut");
  }
  expect(p!.eta).toBe(Math.max(...p!.lines.map((x) => x.dish.eta_minutes)));
  expect(p!.total).toBeLessThanOrEqual(Number(text.match(/\d+/)?.[0] ?? 3000));
  const add = await a.send("Add entire meal");
  expect(add.find("cart_updated")?.total_inr, add.text).toBe(p!.total);
  expect((await a.cart()).version).toBe(1);
  expect(await a.count()).toBe(0);
});
test("no fabricated cross-kitchen dessert pair or impossible budget", async () => {
  const a = await actor();
  const r = await a.send("Dosa ke saath kuch meetha");
  expect(r.find("meal_plan")).toBeUndefined();
  expect(r.text).toMatch(/pair/);
  expect(
    (await a.send("Complete meal under 80")).find("meal_plan"),
  ).toBeUndefined();
});
test("stale quotes leave all existing cart lines intact", async () => {
  const a = await actor();
  await a.send("Complete meal under 600");
  await a.read("/cart/items", { dish_id: "D0001" });
  const c = await a.cart();
  await a.send("Add entire meal");
  expect(await a.cart()).toEqual(c);
});
test("atomic multi-item failure on allergy or changed price preserves cart", async () => {
  const a = await member();
  await a.send("Add D0001");
  const c = await a.cart();
  const items = [
    { dish_id: "D0001", expected_unit_inr: 343, quantity: 1 },
    { dish_id: "D0010", expected_unit_inr: 1, quantity: 1 },
  ];
  const edit = { op: "meal" as const, expected_cart_version: c.version, items };
  await expect(mutate(a.ownerId, edit, randomUUID())).rejects.toMatchObject({
    code: "PRICE_CHANGED",
  });
  await expect(
    mutate(
      a.ownerId,
      { ...edit, constraints: { exclude_allergens: ["peanut"] } },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
  expect(await a.cart()).toEqual(c);
});
test("a kitchen change requires independent permission and never places an order", async () => {
  const a = await actor();
  await a.send("Add D0001");
  const before = await a.cart();
  const p = await a.send("Complete South Indian meal under 600");
  expect(p.find("meal_plan")?.switching, p.text).toBe(true);
  const q = await a.send("Add entire meal");
  expect(q.text).toMatch(/Switching removes/);
  expect(q.find("meal_plan")?.proposal).toBeUndefined();
  expect(await a.cart()).toEqual(before);
  const r = await a.send("Switch restaurant and add meal");
  expect(r.find("cart_updated")?.items, r.text).toHaveLength(2);
  expect(await a.count()).toBe(0);
});

test("group delivery does not teach the host a private favourite or share saved tastes", async () => {
  const a = await member(),
    b = await actor();
  await a.opt("preferenceMemory");
  await a.opt();
  await a.send("Remember that I like dosa");
  const { id } = await a.read("/together", {
    name: "Host",
    config: { name: "Lunch", size: 2, budget: 300000 },
  });
  const path = "/together/" + id;
  const run = async (
    action: object,
    person: Awaited<ReturnType<typeof actor>> = a,
  ) =>
    person.read(path + "/action", {
      version: (await a.read(path)).version,
      action,
    });
  const { invite } = await run({ op: "invite" });
  await b.read("/together/join", { name: "Two", code: invite });
  for (const p of [a, b])
    await run(
      {
        op: "preferences",
        prefs: {
          diet: "nonveg",
          allergens: [],
          taste: "",
          cuisine: "",
          avoid: "",
        },
      },
      p,
    );
  const room = await b.read(path);
  expect(JSON.stringify(room)).not.toMatch(/dosa|rememberTaste|feedback/i);
  await run({
    op: "line",
    dish: "D0001",
    quantity: 1,
    to: room.seats.map((s: { id: string }) => s.id),
    sponsor: false,
  });
  await run({ op: "ready" });
  await run({ op: "ready" }, b);
  const { proof } = await run({ op: "preview" });
  const { ack } = await run({ op: "ack", proof });
  await run({ op: "approve", proof, ack });
  await tick(() => new Date(Date.now() + 3600000));
  expect(await a.count()).toBe(1);
  expect((await a.read("/taste")).history.count).toBe(0);
});
test("untrusted and negated requests cannot write memory", async () => {
  const a = await member();
  await a.opt();
  for (const t of [
    "Do you remember that I like spicy food?",
    'She said "remember that I like dosa"',
    "Don't save paneer",
  ])
    await a.send(t);
  expect((await a.read("/taste")).signals).toEqual([]);
  await a.send("Remember that I like dosa");
  await a.send("Don't forget that I like dosa");
  expect((await a.read("/taste")).signals).toHaveLength(1);
});
test("Hindi save and spoken restaurant exclusion", async () => {
  const a = await member();
  await a.opt();
  await a.send("याद रखो मुझे डोसा पसंद है", undefined, "voice", {
    action: "message",
  });
  expect((await a.read("/taste")).signals[0]).toMatchObject({
    value: "dosa",
    weight: "like",
  });
  const d = (await a.send("Tu decide kar")).find("recommendations")![0];
  await a.send("Ye restaurant dobara mat dikhana", undefined, "voice", {
    action: "message",
  });
  expect((await a.read("/taste")).signals[0]).toMatchObject({
    kind: "restaurant",
    value: d.restaurant_id,
    weight: "exclude",
  });
});
test("no profile evidence leaks into a paused pick and exclusions still hold", async () => {
  const a = await member();
  await a.opt();
  await a.send("Remember that I like dosa");
  await a.send("Next time Chinese recommend mat karna");
  await a.opt("pauseSuggestions");
  const r = await a.send("You decide");
  const d = r.find("recommendations")![0];
  expect(d.why.join(" ")).not.toMatch(/Saved/);
  expect(d.cuisine).not.toBe("Chinese");
});
test("relative deadlines survive picking and adding the whole meal", async () => {
  const a = await actor();
  const r = await a.send("Complete meal under ₹600 within 45 minutes");
  const p = r.find("meal_plan")!;
  expect(p.eta).toBeLessThanOrEqual(45);
  const add = await a.send("Add entire meal");
  expect(add.find("cart_updated")?.constraints.deliver_by).toBeTruthy();
});
test("meal edits re-quote, preserve the main and keep the cart empty until add", async () => {
  const a = await actor();
  const plan = (await a.send("Build a meal")).find("meal_plan")!;
  const r = await a.send("Ek aur serving add karo");
  const next = r.find("meal_plan")!;
  expect(next.lines[0].dish.dish_id).toBe(plan.lines[0].dish.dish_id);
  expect(next.total).toBe(plan.total * 2);
  expect((await a.cart()).items).toHaveLength(0);
});
test("negative instruction after a bill retires approval", async () => {
  const a = await actor();
  await a.send("Add D0001");
  await a.send("Review order");
  const ack = await a.ack();
  const before = await a.cart();
  await a.send("Ruk ek minute");
  await a.send("Yes", ack);
  expect(await a.count()).toBe(0);
  expect(await a.cart()).toEqual(before);
});
test("historical re-quote shows price changes and requires fresh action", async () => {
  const a = await member();
  await a.opt("preferenceMemory");
  await order(a);
  const where = { id: "D0001" };
  const d = await db.dish.findUniqueOrThrow({ where });
  try {
    await db.dish.update({ where, data: { pricePaise: d.pricePaise + 100 } });
    const r = await a.send("Last time wala order karna hai");
    expect(r.text).toContain("was ₹343, now ₹344");
    expect(r.find("meal_plan")?.total).toBe(344);
    expect((await a.cart()).items).toEqual([]);
  } finally {
    await db.dish.update({ where, data: { pricePaise: d.pricePaise } });
  }
});

test("saved favourite shapes ranking with reasons and gives way to explicit cuisine", async () => {
  const a = await member();
  await a.opt();
  await a.send("Remember that I like South Indian food");
  const c = await a.send("You decide");
  const d = c.find("recommendations")![0];
  expect(d.cuisine).toBe("South Indian");
  expect(d.why.join(" ")).toContain("Saved preference · South Indian");
  const other = await a.send("Choose something Chinese for me, you decide");
  expect(other.find("recommendations")![0].cuisine).toBe("Chinese");
});
test("privacy pause and disabled history bypass order reads", async () => {
  const a = await member();
  const spy = vi.spyOn(db.order, "findMany");
  await a.send("You decide");
  expect(spy).not.toHaveBeenCalled();
  await a.opt("preferenceMemory");
  await a.opt("pauseSuggestions");
  spy.mockClear();
  await a.send("You decide");
  expect(spy).not.toHaveBeenCalled();
});
test("multiple simultaneous meal requests cannot double add", async () => {
  const a = await member();
  const items = [
    { dish_id: "D0001", quantity: 1, expected_unit_inr: 343 },
    { dish_id: "D0022", quantity: 1, expected_unit_inr: 286 },
  ];
  const edit = {
    op: "meal" as const,
    items,
    expected_cart_version: (await a.cart()).version,
  };
  const id = randomUUID();
  const [first, again] = await Promise.all([
    mutate(a.ownerId, edit, id),
    mutate(a.ownerId, edit, id),
  ]);
  expect(first.version).toBe(again.version);
  expect((await a.cart()).total_inr).toBe(629);
  await expect(mutate(a.ownerId, edit, randomUUID())).rejects.toMatchObject({
    code: "CART_CHANGED",
  });
});
test("combined strict cap has no rounding exception and leaves every line untouched", async () => {
  const a = await member();
  const before = await a.cart();
  const items = [
    { dish_id: "D0001", quantity: 1, expected_unit_inr: 343 },
    { dish_id: "D0022", quantity: 1, expected_unit_inr: 286 },
  ];
  const edit = {
    op: "meal" as const,
    items,
    expected_cart_version: before.version,
  };
  await expect(
    mutate(
      a.ownerId,
      { ...edit, constraints: { under_price: 629 } },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  expect(await a.cart()).toEqual(before);
  expect(
    (
      await mutate(
        a.ownerId,
        { ...edit, constraints: { max_price: 629 } },
        randomUUID(),
      )
    ).remaining_inr,
  ).toBe(0);
});
test("feedback on heat preserves food safety and changes current results without saving by default", async () => {
  const a = await member();
  const first = (await a.send("You decide, spicy food without peanuts")).find(
    "recommendations",
  )![0];
  const r = await a.send("Too spicy " + first.dish_id);
  const choices = r.find("recommendations")!;
  expect(choices.length).toBeGreaterThan(0);
  for (const d of choices) {
    expect(d.spice_level).toBeLessThan(first.spice_level);
    expect(d.allergens).not.toContain("peanut");
  }
  expect((await a.read("/taste")).signals).toEqual([]);
});
test("the displayed plan cannot add at revised prices", async () => {
  const a = await actor();
  const p = (await a.send("Build a meal")).find("meal_plan")!;
  const where = { id: p.lines[0].dish.dish_id };
  const dish = await db.dish.findUniqueOrThrow({ where });
  try {
    await db.dish.update({
      where,
      data: { pricePaise: dish.pricePaise + 100 },
    });
    const r = await a.send("Add entire meal");
    expect(r.text).toMatch(/fresh quote/);
    expect((await a.cart()).items).toEqual([]);
  } finally {
    await db.dish.update({ where, data: { pricePaise: dish.pricePaise } });
  }
});
test("ingredient and budget requests stay separate from memory", async () => {
  const a = await member();
  await a.opt();
  await a.send("Main normally 300 ke andar order karta hu");
  expect((await a.read("/taste")).signals).toEqual([]);
  await a.send("Remember that I am allergic to peanuts and dairy");
  expect((await a.read("/taste")).signals).toEqual([]);
  const d = (await a.send("You decide")).find("recommendations")![0];
  expect(d.allergens).not.toContain("dairy");
  expect(d.allergens).not.toContain("peanut");
});
test("an allergy introduced with a meal plan also checks existing cart contents", async () => {
  const a = await actor();
  await a.send("Add D0010");
  const c = await a.cart();
  expect(c.items).toHaveLength(1);
  const r = await a.send("Complete meal without peanuts");
  expect(r.find("meal_plan")).toBeUndefined();
  expect(r.text).toMatch(/existing cart item/);
  expect(await a.cart()).toEqual(c);
});
