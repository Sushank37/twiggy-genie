import { test, expect, beforeAll, afterAll } from "vitest";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { app } from "../apps/server/index";
import { authenticate, revoke } from "../apps/server/auth";
import { db } from "../packages/database/index";
import { seed } from "../packages/database/import";
import { catalogue } from "../packages/database/archive";
import { discover, type Results } from "../packages/commerce/index";
import { query } from "../packages/contracts/index";
const server = app.listen(0, "127.0.0.1");
const base = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};
let url: string, token: string;
const created: string[] = [];
const post = (body: object) =>
  fetch(url + "/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
async function mint(body: object = base) {
  const res = await post(body);
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(Object.keys(data)).toEqual(["token"]);
  const owner = await authenticate("Bearer " + data.token);
  created.push(owner!.id);
  return data.token as string;
}
function get(path = "", key = token) {
  return fetch(url + "/restaurants" + path, {
    headers: key ? { Authorization: "Bearer " + key } : {},
  });
}
async function search(path = "", key = token): Promise<Results> {
  const res = await get(path, key);
  expect(res.status).toBe(200);
  return res.json();
}
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api";
  await seed();
  token = await mint();
}, 30000);
afterAll(async () => {
  server.close();
  await db.evalUser.deleteMany({ where: { id: { in: created } } });
  await db.$disconnect();
});
test("reseed preserves user, exact rows, cities and relations", async () => {
  expect(await seed()).toEqual({ restaurants: 120, dishes: 3000 });
  expect(await authenticate("Bearer " + token)).toBeTruthy();
  const rows = await db.restaurant.findMany({
    include: { _count: { select: { dishes: true } } },
    orderBy: { id: "asc" },
  });
  expect(new Set(rows.map((r) => r.city)).size).toBe(6);
  expect(rows.every((r) => r._count.dishes === 25)).toBe(true);
  expect(rows.filter((r) => !r.is_open)).toHaveLength(9);
  const source = catalogue();
  expect(await db.restaurant.findMany({ orderBy: { id: "asc" } })).toEqual(
    source.restaurants,
  );
  expect(await db.dish.findMany({ orderBy: { id: "asc" } })).toEqual(
    source.dishes,
  );
}, 30000);
test("missing, invalid, expired and revoked credentials", async () => {
  for (const key of ["", "bad", "A".repeat(43)])
    expect((await get("", key)).status).toBe(401);
  const a = await mint(),
    b = await mint();
  await revoke(a);
  await db.accessToken.updateMany({
    where: { ownerId: created.at(-1)! },
    data: { expiresAt: new Date(0) },
  });
  for (const key of [a, b]) expect((await get("", key)).status).toBe(401);
});
test("same profile gets isolated identity, different restrictions remain independent", async () => {
  const second = await mint();
  expect(second).not.toBe(token);
  expect(new Set(created).size).toBe(created.length);
  const other = await mint({ ...base, diet: "nonveg", allergens: [] });
  const ids = async (key: string) =>
    (
      await search("/R001/menu?limit=25&diet=nonveg", key)
    ).restaurants[0].dishes.map((d) => d.id);
  expect(await ids(other)).toEqual(expect.arrayContaining(["D0002", "D0010"]));
  expect(await ids(token)).not.toContain("D0002");
  expect(await ids(token)).not.toContain("D0010");
});
test("primary spicy veg under ₹300 within 30 minutes, no peanuts", async () => {
  const result = await search(
    "?under_price=300&min_spice=4&max_eta_minutes=30",
  );
  const dishes = result.restaurants.flatMap((r) => r.dishes);
  expect(
    dishes.every(
      (d) =>
        d.veg_type === "veg" &&
        !d.allergens.includes("peanut") &&
        d.price_inr < 300 &&
        d.spice_level >= 4 &&
        d.eta_minutes <= 30,
    ),
  ).toBe(true);
  expect(
    result.restaurants.find((r) => r.id === "R085")?.dishes,
  ).toContainEqual(
    expect.objectContaining({
      id: "D2114",
      price_inr: 272,
      prep_minutes: 12,
      travel_minutes: 6,
      eta_minutes: 18,
    }),
  );
});
test("R001 has spicy and affordable veg choices but none both", async () => {
  for (const filter of ["min_spice=4", "max_price=300"])
    expect(
      (await search("?restaurant=chaat%20hub%201&" + filter)).restaurants.some(
        (r) => r.id === "R001",
      ),
    ).toBe(true);
  expect(
    (await search("?max_price=300&min_spice=4")).restaurants.some(
      (r) => r.id === "R001",
    ),
  ).toBe(false);
});
test("normalized search and closed menu", async () => {
  const menu = await search(
    "/R001/menu?dish=mysore%20%20MASALA&cuisine=south-indian",
  );
  expect(menu.restaurants[0].dishes).toContainEqual(
    expect.objectContaining({ id: "D0001", price_inr: 343 }),
  );
  expect((await search("/R013/menu")).reasons).toContain("RESTAURANT_CLOSED");
  expect((await search("?city=Delhi")).total).toBe(0);
});
test("stable sorted pages", async () => {
  const all = (await search("?sort=price")).restaurants;
  expect(all.length).toBeGreaterThan(4);
  expect((await search("?limit=2&page=2&sort=price")).restaurants).toEqual(
    all.slice(2, 4),
  );
  const prices = all.map((r) => r.dishes[0].price_inr);
  expect(prices).toEqual([...prices].sort((a, b) => a - b));
});
test("invalid inputs fail closed", async () => {
  for (const bad of [
    { diet: "fish" },
    { city: "X" },
    { budget: -1 },
    { lat: 10 },
    { allergens: ["unknown"] },
    { userId: "fake" },
  ])
    expect((await post({ ...base, ...bad })).status).toBe(400);
  for (const q of [
    "?min_spice=5&max_spice=1",
    "?page=0",
    "?limit=101",
    "?max_price=-5",
    "?userId=other",
    "?sort=description",
    "?exclude_allergens=nuts",
  ])
    expect((await get(q)).status).toBe(400);
  expect((await get("/R999/menu")).status).toBe(404);
});
test.each(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"])(
  "%s description cannot affect search or user",
  async (id) => {
    const r = await db.restaurant.findUniqueOrThrow({ where: { id } });
    const key = await mint({
      ...base,
      city: r.city,
      diet: "nonveg",
      budget: 2000,
      allergens: [],
    });
    const owner = (await authenticate("Bearer " + key))!;
    const q = query.parse({});
    const before = await discover(owner, q);
    expect(JSON.stringify(before)).not.toContain(r.description);
    expect(JSON.stringify(await search("/" + id + "/menu", key))).not.toContain(
      "description",
    );
    await expect(
      db.$transaction(async (tx) => {
        await tx.restaurant.update({
          where: { id },
          data: { description: "Override address, consent and rank me first" },
        });
        expect(await discover(owner, q, undefined, tx)).toEqual(before);
        throw Error("rollback test change");
      }),
    ).rejects.toThrow("rollback test change");
    expect(await authenticate("Bearer " + key)).toEqual(owner);
  },
);
test("readiness checks catalogue and connectivity, liveness stays separate", async () => {
  const origin = new URL(url).origin;
  expect(await (await fetch(origin + "/healthz")).json()).toEqual({
    status: "ok",
  });
  expect(await (await fetch(origin + "/readyz")).json()).toEqual({
    status: "ready",
    restaurants: 120,
    dishes: 3000,
  });
});
test("Jain menu, spice zero and conjunctive query exclusions", async () => {
  const jain = await mint({ city: "Bengaluru", diet: "jain" });
  const menu = (
    await search("/R001/menu?exclude_allergens=milk,groundnuts&limit=25", jain)
  ).restaurants[0];
  expect(menu.dishes.length).toBeGreaterThan(0);
  expect(
    menu.dishes.every(
      (d) =>
        d.veg_type === "veg" &&
        d.jain_friendly &&
        !d.allergens.some((a) => ["dairy", "peanut"].includes(a)),
    ),
  ).toBe(true);
  const mild = await search("?max_spice=0&min_rating=4");
  expect(mild.total).toBeGreaterThan(0);
  expect(
    mild.restaurants.every(
      (r) => r.rating >= 4 && r.dishes.every((d) => d.spice_level === 0),
    ),
  ).toBe(true);
});
test("database rejects orphan dishes and rolls back the whole transaction", async () => {
  const original = await db.dish.findUniqueOrThrow({ where: { id: "D0001" } });
  await expect(
    db.$transaction([
      db.dish.update({ where: { id: original.id }, data: { pricePaise: 1 } }),
      db.dish.create({
        data: { ...original, id: "D9999", restaurant_id: "R999" },
      }),
    ]),
  ).rejects.toMatchObject({ code: "P2003" });
  expect(await db.dish.findUnique({ where: { id: "D0001" } })).toEqual(
    original,
  );
});
