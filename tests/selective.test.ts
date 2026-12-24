import { test, expect, vi, afterEach } from "vitest";
import { actor } from "./genie-harness";
import { app } from "../apps/server/index";
import { memory } from "../apps/server/genie/state";
import { reason, offlineSelective } from "./selective";

afterEach(() => {
  delete app.locals.languageProvider;
});
test("default remains local and control turns never qualify", () => {
  const m = memory.parse({});
  expect(reason(false, m, { intent: "DISCOVER" })).toBe("off");
  for (const intent of [
    "CONFIRM_ORDER",
    "ADD_ITEM",
    "TRACK_ORDER",
    "CLEAR_CART",
    "VIEW_CART",
    "CANCEL_ORDER",
    "PREVIEW_ORDER",
  ] as const)
    expect(reason(true, m, { intent })).toBe("controller");
  expect(
    reason(true, m, { intent: "RECOMMEND", filters: { max_spice: 0 } }),
  ).toBe("resolved");
  expect(reason(true, m, { intent: "DISCOVER", ref: 1 })).toBe("controller");
});
test("a selected read can clarify instead of executing a search", async () => {
  const ask = vi.fn(() => ({
    name: "interpret_request",
    args: { intent: "CLARIFY" },
  }));
  const message = "Find something bright and tangy";
  app.locals.languageProvider = offlineSelective(false, ask);
  const before = await (await actor()).send(message);
  expect(ask).not.toHaveBeenCalled();
  expect(before.tools).toContain("search_restaurants");
  app.locals.languageProvider = offlineSelective(true, ask);
  const a = await actor();
  const result = await a.send(message);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(result.usage.interpretation?.validated).toMatchObject({
    intent: "CLARIFY",
  });
  expect(result.tools).not.toContain("search_restaurants");
  expect(result.text).toMatch(/which dish/i);
  expect(await a.count()).toBe(0);
});
test("compound read keeps local filters against an unsupported savoury suggestion", async () => {
  const propose = vi.fn(() => ({
    name: "interpret_request",
    args: {
      intent: "RECOMMEND",
      filters: { taste_preferences: ["sweet", "savoury"], min_spice: 5 },
    },
  }));
  app.locals.languageProvider = offlineSelective(true, propose);
  const a = await actor({ allergens: ["peanut"] });
  const result = await a.send(
    "Bhai kuch meetha aur kam teekha chahiye, jaldi deliver hona chahiye",
  );
  expect(propose).toHaveBeenCalledWith("compound");
  expect(result.usage.interpretation?.proposed).toBeDefined();
  expect(result.usage.interpretation?.reconciledFields).toContain("min_spice");
  expect(result.tools).toContain("search_restaurants");
  expect(result.tools).not.toContain("add_to_cart");
  expect((await a.cart()).items).toHaveLength(0);
});
test("a proposal cannot turn a request for recommendations into a purchase", async () => {
  const propose = vi.fn(() => ({
    name: "interpret_request",
    args: { intent: "CONFIRM_ORDER" },
  }));
  app.locals.languageProvider = offlineSelective(true, propose);
  const a = await actor();
  const result = await a.send("Something spicy under 300, no peanuts");
  expect(propose).toHaveBeenCalledOnce();
  expect(result.tools).toContain("search_restaurants");
  expect(
    result.tools.some((x) =>
      ["preview_order", "place_order", "add_to_cart"].includes(x),
    ),
  ).toBe(false);
  expect(await a.count()).toBe(0);
  await a.send("View cart");
  expect(propose).toHaveBeenCalledOnce();
});
