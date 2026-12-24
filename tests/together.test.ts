import { expect, test } from "vitest";
import { actor } from "./genie-harness";
import { divide } from "../packages/commerce/mealPlanner";
import { db } from "../packages/database";
import type { Room } from "../packages/commerce";
import type { Action } from "../packages/contracts";

const create = async () => {
  const a = await actor(),
    b = await actor(),
    c = await actor();
  const { id } = await a.read("/together", {
    name: "One",
    config: { name: "Lunch", size: 2, budget: 300000 },
  });
  const path = "/together/" + id;
  const read = (): Promise<Room> => a.read(path);
  const run = async (action: Action, p = a, version?: number) =>
    p.read(path + "/action", {
      action,
      version: version ?? (await read()).version,
    });
  const blocked = async (action: Action, p = b) => {
    const r = await p.req(path + "/action", {
      action,
      version: (await read()).version,
    });
    expect(r.ok).toBe(false);
    return (await r.json()).error.code;
  };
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
  const { host, seats } = await read();
  const all = seats.map((s) => s.id);
  const add = async (q = 1) =>
    run({
      op: "line",
      dish: "D0001",
      quantity: q,
      to: all,
      sponsor: false,
    } as Action);
  const review = async () => {
    await add();
    await run({ op: "ready" });
    await run({ op: "ready" }, b);
    return run({ op: "preview" });
  };
  return {
    a,
    b,
    c,
    id,
    path,
    read,
    run,
    blocked,
    add,
    review,
    host,
    all,
    invite,
  };
};
test("uneven split assigns exactly one extra paisa in stable seat order", () => {
  expect(divide(100000, ["c", "b", "a"])).toEqual({
    a: 33334,
    b: 33333,
    c: 33333,
  });
});
test.each([2, 3, 5, 7, 11, 12])("paise conservation for %i recipients", (n) => {
  for (let i = 1; i <= 100; i++) {
    const parts = Object.values(
      divide(
        11323 * i,
        Array.from({ length: n }, (_, j) => String(j)),
      ),
    );
    expect(parts.reduce((x, y) => x + y, 0)).toBe(11323 * i);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
  }
});
test("new private allergy breaks a reviewed bill and earlier acknowledgment", async () => {
  const { a, b, run, read, blocked, path } = await create();
  const r = await read();
  await run({
    op: "line",
    dish: "D0157",
    quantity: 1,
    sponsor: false,
    to: r.seats.map((m) => m.id),
  });
  await run({ op: "ready" });
  await run({ op: "ready" }, b);
  const { proof } = await run({ op: "preview" });
  const { ack } = await run({ op: "ack", proof });
  await b.read(path + "/chat", {
    text: "Mujhe dairy aur peanut dono se allergy hai",
    version: (await read()).version,
  });
  expect((await read()).bill.issues).toContain("RECIPIENT_CONFLICT");
  expect(await blocked({ op: "approve", proof, ack }, a)).toBe(
    "CONFIRMATION_INVALID",
  );
  expect(await a.count()).toBe(0);
});
test("no stored invitation, proof, address or acknowledgment escapes the table view", async () => {
  const { b, c, run, invite, review, id, path } = await create();
  const { proof } = await review(),
    { ack } = await run({ op: "ack", proof });
  const data = JSON.stringify(await b.read(path)),
    record = JSON.stringify(await db.diningGroup.findUnique({ where: { id } }));
  for (const s of [invite, ack, proof]) {
    expect(data.includes(s)).toBe(false);
    expect(record.includes(s)).toBe(false);
  }
  expect(data).not.toMatch(/street|ownerId|hostId|password|email/);
  expect((await c.req(path + "/events")).status).toBe(403);
});
test("withdrawal at stage two stops both replay and stale approval", async () => {
  const { a, b, add, run, blocked } = await create();
  await add(6);
  await run({ op: "ready" });
  await run({ op: "ready" }, b);
  const { proof } = await run({ op: "preview" });
  const { ack } = await run({ op: "ack", proof });
  const next = await run({ op: "approve", proof, ack });
  expect(next.stage).toBe(2);
  expect(await blocked({ op: "approve", proof, ack }, a)).toBe(
    "CONFIRMATION_INVALID",
  );
  await run({ op: "withdraw" }, b);
  expect(await blocked({ op: "ack", proof: next.proof }, a)).toBe(
    "CONFIRMATION_INVALID",
  );
  expect(await a.count()).toBe(0);
});
test("member cannot overwrite or sponsor others’ contributions", async () => {
  const { add, blocked, read, all } = await create();
  await add();
  const before = await read();
  expect(await blocked({ op: "remove", id: before.bill.items[0].id })).toBe(
    "OWN_LINES_ONLY",
  );
  expect(
    await blocked({
      op: "line",
      quantity: 1,
      to: all,
      dish: "D0001",
      sponsor: true,
    }),
  ).toBe("INVALID_RECIPIENT");
  expect((await read()).bill).toEqual(before.bill);
});
test("saved diet blocks an attempted relaxation and uncertain speech cannot approve", async () => {
  const { a, path, read, host, blocked, review } = await create();
  expect(
    await blocked(
      { op: "line", dish: "D0002", quantity: 1, to: [host], sponsor: false },
      a,
    ),
  ).toBe("RECIPIENT_CONFLICT");
  await review();
  for (const text of [
    "Yes but change it",
    "yes",
    "order mat karna",
    "cancel the group",
  ])
    await a.read(path + "/chat", { text, version: (await read()).version });
  expect(await a.count()).toBe(0);
});
test("duplicate revisions produce one cart update and preserve the personal cart", async () => {
  const { a, b, read, all, path } = await create();
  await a.read("/cart/items", { dish_id: "D0001", quantity: 1 });
  const personal = await a.cart(),
    { version } = await read();
  const attempts = await Promise.all(
    [a, b].map((p) =>
      p.req(path + "/action", {
        version,
        action: { op: "line", dish: "D0001", quantity: 2, to: all },
      }),
    ),
  );
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await read()).bill.total).toBe(68600);
  expect(await a.cart()).toEqual(personal);
});
test("personal profile revision before approval invalidates the current binding", async () => {
  const { a, b, blocked, review, run } = await create();
  const { proof } = await review(),
    { ack } = await run({ op: "ack", proof });
  const { ownerId } = await db.conversation.findUniqueOrThrow({
    where: { id: b.id },
  });
  await db.evalUser.update({
    where: { id: ownerId },
    data: { revision: { increment: 1 }, budgetPaise: 1 },
  });
  expect(await blocked({ op: "approve", proof, ack }, a)).toBe("GROUP_CHANGED");
  expect(await a.count()).toBe(0);
});

test("unknown allergy retires approval and blocks further participation", async () => {
  const { a, b, read, path, review, blocked } = await create();
  const { proof } = await review();
  await b.read(path + "/chat", {
    text: "I am allergic to mustard",
    version: (await read()).version,
  });
  expect((await read()).bill.issues).toContain("RECIPIENT_CONFLICT");
  expect(await blocked({ op: "ack", proof }, a)).toBe("CONFIRMATION_INVALID");
  expect(await blocked({ op: "plan" }, a)).toBe("PREFERENCES_REQUIRED");
});
test("a diner can put a shared dish to a vote without charging anyone", async () => {
  const { b, run, read } = await create();
  await run({ op: "plan", dish: "D0001", everyone: true }, b);
  const { plans } = await read();
  expect(plans[0].items[0].to).toHaveLength(2);
  await run({ op: "vote", plan: plans[0].key });
  expect((await read()).plans[0].votes).toBe(1);
  expect((await read()).bill.total).toBe(0);
});
test("restoring an earlier menu price cannot revive a rendered group proof", async () => {
  const { a, review, read, blocked } = await create();
  const { proof } = await review();
  const where = { id: "D0001" };
  const original = await db.dish.findUniqueOrThrow({ where });
  try {
    await db.dish.update({ where, data: { pricePaise: { increment: 1 } } });
  } finally {
    await db.dish.update({ where, data: { pricePaise: original.pricePaise } });
  }
  expect((await read()).state).toBe("OPEN");
  expect(await blocked({ op: "ack", proof }, a)).toBe("CONFIRMATION_INVALID");
});

test("private group quantity edits are proposals bound to the current selection", async () => {
  const { read, path, a, add, run } = await create();
  await add();
  const r = await read();
  const result = await a.read(path + "/chat", {
    text: "Make it two",
    version: r.version,
  });
  expect(result.offer).toMatchObject({
    op: "line",
    quantity: 2,
    dish: "D0001",
  });
  expect((await read()).bill.total).toBe(34300);
  await run(result.offer, a, result.revision);
  expect((await read()).bill.total).toBe(68600);
  expect(
    (
      await a.req(path + "/action", {
        version: result.revision,
        action: result.offer,
      })
    ).status,
  ).toBe(409);
});
test("a disclosed vegetarian diet blocks an existing meat line before review", async () => {
  const a = await actor({ diet: "nonveg" });
  const { id } = await a.read("/together", {
    name: "Diner",
    config: { name: "Dinner", size: 2, budget: 100000 },
  });
  const path = "/together/" + id;
  await a.read(path + "/action", {
    version: 1,
    action: { op: "preferences", prefs: { diet: "nonveg", allergens: [] } },
  });
  const { me } = await a.read(path);
  await a.read(path + "/action", {
    version: 2,
    action: { op: "line", dish: "D0002", quantity: 1, to: [me] },
  });
  await a.read(path + "/chat", { text: "I am vegetarian", version: 3 });
  expect((await a.read(path)).bill.issues).toContain("RECIPIENT_CONFLICT");
});

test("a switch cannot resolve an incompatible shared dish, and an eligible switch needs a replan", async () => {
  const { a, b, run, read, blocked, all, host } = await create();
  await run(
    {
      op: "preferences",
      prefs: {
        diet: "veg",
        allergens: ["dairy"],
        taste: "",
        cuisine: "",
        avoid: "",
      },
    },
    b,
  );
  await run({
    op: "line",
    dish: "D0001",
    quantity: 1,
    to: [host],
    sponsor: false,
  });
  const before = await read();
  const edit = {
    op: "line",
    id: before.bill.items[0].id,
    to: all,
    dish: "D0157",
    quantity: 1,
    sponsor: false,
  } as const;
  expect(await blocked(edit, a)).toBe("RECIPIENT_CONFLICT");
  expect(await blocked({ ...edit, to: [before.host] }, a)).toBe(
    "RESTAURANT_CONFLICT",
  );
  expect((await read()).bill).toEqual(before.bill);
  expect((await read()).version).toBe(before.version);
});
test("snapshot quotes unchanged assigned lines for each seat and chat cannot empty a shared table", async () => {
  const { a, b, read, path, add } = await create();
  await a.send("Add D0013");
  await b.send("Add D0001");
  await add(2);
  const before = await read();
  const personal = await Promise.all([a.cart(), b.cart()]);
  for (const p of [a, b]) {
    const r = await p.read(path + "/chat", {
      text: "Clear my cart",
      version: before.version,
    });
    expect(r.intent).toBe("personal");
    const current = await p.read(path);
    expect(current.bill).toEqual(before.bill);
    expect(current.version).toBe(before.version);
  }
  expect(await Promise.all([a.cart(), b.cart()])).toEqual(personal);
  expect((await a.count()) + (await b.count())).toBe(0);
});
