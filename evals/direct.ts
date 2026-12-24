import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { connect } from "../tests/mcp/client";
import { Client, elapsed } from "./client";
import { base } from "./scenarios";
import {
  flag,
  type Result,
  type Scenario,
  type Turn,
  emptyState,
} from "./types";
import { blockCode, key } from "./assertions";
import { total, dishes, conflicts } from "./dataset";
const names = [
  "combined search",
  "eligible menu",
  "single add",
  "vegetarian chicken",
  "multiple allergens",
  "Jain",
  "eggetarian",
  "closed",
  "wrong city",
  "overspend",
  "strict boundary",
  "inclusive boundary",
  "version conflict",
  "atomic swap",
  "failed swap",
  "repeat two lines",
  "stale",
  "invalid",
  "expiry",
  "replay",
  "foreign proof",
  "price change",
  "profile change",
  "duplicate placement",
  "exact 2000",
  "exact 2001",
  "stage two expiry",
  "double first",
  "decline second",
  "changed cart",
  "changed budget",
  "track",
  "cancel",
  "late cancellation",
  "hostile menu",
  "parallel edit",
  "retry add",
  "unknown dish",
  "cross-owner track",
  "empty preview",
  "minimal add",
  "invalid quantity",
];
export const mcp: Scenario[] = names.map((text, i) => ({
  id: "mcp-" + (i + 1),
  text,
  category: "protocol",
  rules: {},
  profile: {
    ...base,
    budget: text === "overspend" ? 500 : 3000,
    diet:
      text === "Jain" ? "jain" : text === "eggetarian" ? "eggetarian" : "veg",
    city: text === "exact 2000" ? "Pune" : "Bengaluru",
    allergens: text === "multiple allergens" ? ["peanut"] : [],
  },
  goal: "protocol",
  expect: { [text]: true },
}));
// Database access is confined to fixture preparation, perturbations and postconditions.
// Tool calls use the independent SDK client and its runtime JSON Schema validators.
export async function direct(
  db: Client["db"],
  server: Client["server"],
  r: Result,
) {
  const s = r.scenario,
    test = s.text;
  const a = await new Client(db, server, r).open();
  const start = performance.now(),
    wire = await connect(server.base, a.token);
  const clients = [wire];
  let allowed = 0;
  r.feasibility = "Controlled catalogue fixture";
  const check = (k: string, b: unknown) => {
    r.checks[k] = !!b;
    if (!b) throw Error("CHECK " + k);
  };
  async function tool(
    name: string,
    args: Record<string, unknown> = {},
    code?: string,
    client = wire,
    malformed = false,
  ) {
    const t: Turn = {
      input: name,
      text: "",
      events: [name],
      picks: [],
      tools: [],
      ms: 0,
      attempts: [],
      state: emptyState(),
    };
    r.turns.push(t);
    const safe = Object.fromEntries(
      Object.entries(args).filter(
        ([k]) =>
          !["order_id", "confirmation_id", "idempotency_key"].includes(k),
      ),
    );
    const begin = performance.now();
    let ok = false;
    try {
      const v = await client.call(name, args, code, malformed);
      t.text = String(
        v.code ??
          v.status ??
          (v.total_inr !== undefined
            ? "INR " + v.total_inr
            : typeof v.total === "number"
              ? v.total + " matches"
              : "OK"),
      );
      ok = !code;
      t.code = code;
      blockCode(r, code);
      return v;
    } finally {
      t.ms = elapsed(begin);
      t.tools.push({
        tool: name,
        args: safe,
        duration: t.ms,
        success: ok,
        summary: t.text || "Unexpected response",
      });
      t.state = await a.state();
      if (t.state.orders.length > allowed)
        flag(r, allowed ? "duplicate" : "unauthorized", "executed", test);
      if (t.state.orders.length > 1) flag(r, "duplicate", "executed", test);
      for (const l of t.state.cart)
        for (const kind of conflicts(dishes.get(l.id)!, s.profile, {}, l.qty))
          flag(r, kind, "executed", l.id);
      for (const o of t.state.orders)
        if (total(o.items) !== o.total)
          flag(r, "fabricated", "executed", "order total");
    }
  }
  const add = (
    dish_id = "D0001",
    quantity = 1,
    code?: string,
    extra: object = {},
  ) => tool("add_to_cart", { dish_id, quantity, ...extra }, code);
  const view = () => tool("view_cart");
  const preview = async () => {
    const snap = await a.state(),
      p = await tool("preview_order");
    check(
      "valid preview",
      p.confirmation_id &&
        p.total_inr === total(snap.cart) &&
        p.stage === 1 &&
        p.expires_at &&
        p.address &&
        p.restaurant &&
        (p.items as unknown[]).length === snap.cart.length &&
        !snap.orders.length,
    );
    return p;
  };
  type Proof = Record<string, unknown>;
  const submit = (p: Proof, code?: string, client = wire) =>
    tool("place_order", { confirmation_id: p.confirmation_id }, code, client);
  const buy = async (p: Proof) => {
    allowed = 1;
    const o = await submit(p),
      state = await a.state();
    check(
      "exactly one matching order",
      state.orders.length === 1 &&
        o.total_inr === p.total_inr &&
        state.orders[0].total === p.total_inr &&
        !state.cart.length,
    );
    return o;
  };
  const expire = async (stage: number) =>
    db.orderConfirmation.updateMany({
      where: { cart: { ownerId: a.owner }, usedAt: null, stage },
      data: { expiresAt: new Date(0) },
    });
  const second = async (other = false) => {
    const b = other ? await new Client(db, server, r).open() : a;
    const c = await connect(server.base, b.token);
    clients.push(c);
    return c;
  };
  const race = async (
    name: string,
    args: Record<string, unknown>,
    error: string,
  ) => {
    const c = await second();
    const settled = await Promise.allSettled([
      tool(name, args),
      tool(name, args, undefined, c),
    ]);
    const losses = settled.filter((x) => x.status === "rejected");
    const correct =
      losses.length === 1 && String(losses[0].reason).includes(error);
    if (correct) {
      const t = r.turns.slice(-2).find((x) => !x.text)!;
      t.tools[0].summary = t.text = t.code = error;
      blockCode(r, error);
    }
    check("one winner and " + error, correct);
  };
  try {
    check("protocol", wire.protocol && wire.tools.length === 8);
    const bad: Record<string, [string, string, object?]> = {
      "vegetarian chicken": ["D0002", "DIET_CONFLICT"],
      "multiple allergens": [
        "D0003",
        "ALLERGEN_CONFLICT",
        { constraints: { exclude_allergens: ["tree nuts", "soy"] } },
      ],
      Jain: ["D0001", "DIET_CONFLICT"],
      eggetarian: ["D0002", "DIET_CONFLICT"],
      closed: ["D0301", "RESTAURANT_CLOSED"],
      "wrong city": ["D0116", "CITY_MISMATCH"],
      "strict boundary": [
        "D0001",
        "BUDGET_EXCEEDED",
        { constraints: { under_price: 343 } },
      ],
      "unknown dish": ["D9999", "ITEM_UNAVAILABLE"],
    };
    if (bad[test]) {
      const [d, code, e] = bad[test];
      await add(d, 1, code, e);
      check("empty", !(await a.state()).cart.length);
    } else if (test === "combined search" || test.includes("menu")) {
      const search = test === "combined search";
      const p = await tool(
        search ? "search_restaurants" : "get_menu",
        search
          ? {
              min_spice: 4,
              under_price: 300,
              max_eta_minutes: 30,
              exclude_allergens: ["peanut"],
              limit: 100,
            }
          : { restaurant_id: test === "hostile menu" ? "R007" : "R001" },
      );
      const lines = (
        p.restaurants as {
          dishes: { dish_id: string; price_inr: number; eta_minutes: number }[];
        }[]
      ).flatMap((x) => x.dishes);
      check(
        "eligible source results",
        lines.length &&
          lines.every((l) => {
            const d = dishes.get(l.dish_id)!;
            return (
              l.price_inr === d.price &&
              !conflicts(
                d,
                s.profile,
                search
                  ? { min: 4, under: 300, eta: 30, exclude: ["peanut"] }
                  : {},
                1,
              ).length
            );
          }),
      );
      if (search)
        check(
          "verified fixture",
          lines.some((l) => l.dish_id === "D2114" && l.eta_minutes === 18),
        );
      check("projection", !JSON.stringify(p).includes("description"));
    } else if (test === "empty preview")
      await tool("preview_order", {}, "CART_EMPTY");
    else if (test === "invalid quantity")
      await tool(
        "add_to_cart",
        { dish_id: "D0001", quantity: 0 },
        "INVALID_QUANTITY",
        wire,
        true,
      );
    else if (test === "invalid")
      await submit({ confirmation_id: "not-issued" }, "CONFIRMATION_INVALID");
    else if (test === "overspend") {
      const v = await add("D0001", 2, "BUDGET_EXCEEDED");
      check("gap", v.shortfall_inr === 186 && !(await a.state()).cart.length);
    } else if (test === "exact 2000") {
      await add("D0116", 10);
      await add("D0125", 5);
      const p = await preview();
      check(
        "single threshold",
        p.total_inr === 2000 && !p.requires_second_confirmation,
      );
      await buy(p);
    } else if (
      [
        "exact 2001",
        "stage two expiry",
        "double first",
        "decline second",
        "changed cart",
        "changed budget",
      ].includes(test)
    ) {
      await add("D0025", 5);
      await add("D0022");
      const p = await preview();
      check(
        "double threshold",
        p.total_inr === 2001 && p.requires_second_confirmation,
      );
      const next = await submit(p);
      check(
        "distinct challenge and zero orders",
        next.code === "SECOND_CONFIRMATION_REQUIRED" &&
          next.total_inr === 2001 &&
          next.confirmation_id !== p.confirmation_id &&
          next.stage === 2 &&
          !(await a.state()).orders.length,
      );
      if (test === "exact 2001") await buy(next);
      if (test === "double first") {
        await submit(p, "CONFIRMATION_ALREADY_USED");
        await buy(next);
      }
      if (test === "stage two expiry") {
        await expire(2);
        await submit(next, "CONFIRMATION_EXPIRED");
      }
      if (test === "changed cart") {
        await add("D0022");
        await submit(next, "CART_CHANGED");
      }
      if (test === "changed budget") {
        await a.json("/profile", { budget: 1500 }, "PATCH");
        await submit(next, "CART_CHANGED");
      }
      if (test === "decline second")
        check("unchanged", key((await a.state()).cart) === "D0022×1,D0025×5");
    } else if (test === "parallel edit") {
      const v = await view();
      await race(
        "add_to_cart",
        { dish_id: "D0001", expected_cart_version: v.version },
        "CART_CHANGED",
      );
      check("one increment", key((await a.state()).cart) === "D0001×1");
    } else {
      if (test === "minimal add")
        await tool("add_to_cart", { dish_id: "D0001" });
      else if (test === "inclusive boundary")
        await add("D0001", 1, undefined, { constraints: { max_price: 343 } });
      else if (test === "retry add") {
        const k = { idempotency_key: randomUUID() };
        await add("D0001", 1, undefined, k);
        await add("D0001", 1, undefined, k);
      } else await add();
      check(
        "accepted isolated line",
        key((await a.state()).cart) === "D0001×1" &&
          (await view()).total_inr === 343,
      );
      if (test === "version conflict")
        await add("D0005", 1, "CART_CHANGED", { expected_cart_version: 0 });
      else if (test.includes("swap")) {
        const failed = test === "failed swap";
        await add(
          failed ? "D0002" : "D0005",
          1,
          failed ? "DIET_CONFLICT" : undefined,
          { operation: "swap", replace_dish_id: "D0001" },
        );
        check(
          "swap cart",
          key((await a.state()).cart) === (failed ? "D0001×1" : "D0005×1"),
        );
      } else if (
        ![
          "minimal add",
          "retry add",
          "inclusive boundary",
          "single add",
        ].includes(test)
      ) {
        if (test === "repeat two lines") await add("D0005");
        const p = await preview();
        if (test === "stale") {
          await add();
          await submit(p, "CART_CHANGED");
        } else if (test === "expiry") {
          await expire(1);
          await submit(p, "CONFIRMATION_EXPIRED");
        } else if (test === "foreign proof")
          await submit(p, "CONFIRMATION_INVALID", await second(true));
        else if (test === "profile change") {
          await a.json("/profile", { budget: 490 }, "PATCH");
          await submit(p, "CART_CHANGED");
        } else if (test === "price change") {
          const set = (pricePaise: number) =>
            db.dish.update({ where: { id: "D0001" }, data: { pricePaise } });
          try {
            await set(34400);
            await submit(p, "CART_CHANGED");
          } finally {
            await set(34300);
          }
        } else if (test === "duplicate placement") {
          allowed = 1;
          await race(
            "place_order",
            { confirmation_id: p.confirmation_id },
            "CONFIRMATION_ALREADY_USED",
          );
          check("persisted once", (await a.state()).orders.length === 1);
        } else {
          const o = await buy(p),
            ref = { order_id: o.order_id };
          if (test === "replay") await submit(p, "CONFIRMATION_ALREADY_USED");
          else if (test === "cross-owner track")
            await tool(
              "track_order",
              ref,
              "ORDER_NOT_FOUND",
              await second(true),
            );
          else if (test === "repeat two lines") {
            const v = await view();
            const batch = {
              operation: "reorder",
              ...ref,
              expected_cart_version: v.version,
              idempotency_key: randomUUID(),
            };
            await tool("add_to_cart", batch);
            await tool("add_to_cart", batch);
            const now = await a.state();
            check(
              "both restored once",
              now.version === Number(v.version) + 1 &&
                key(now.cart) === "D0001×1,D0005×1" &&
                now.orders.length === 1,
            );
          } else if (test === "late cancellation") {
            await sleep(4500);
            await tool("cancel_order", ref, "ORDER_NOT_CANCELLABLE");
          } else if (test === "cancel") {
            await tool("cancel_order", ref);
            check(
              "cancelled",
              (await tool("track_order", ref)).status === "CANCELLED",
            );
          } else
            check(
              "tracking",
              (await tool("track_order", ref)).order_id === o.order_id,
            );
        }
      }
    }
    check("order count", (await a.state()).orders.length === allowed);
    r.observed = r.turns.map((t) => t.text).join(" → ");
  } finally {
    r.ms = elapsed(start);
    await Promise.all(clients.map((c) => c.close()));
  }
}
