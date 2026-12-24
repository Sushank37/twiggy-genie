import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { connect, issue } from "./client";
export function target() {
  const u = new URL(process.env.MCP_BASE_URL || "http://127.0.0.1:4100");
  assert(
    !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      ["/", "/mcp", "/mcp/"].includes(u.pathname),
    "Supply an origin or /mcp URL",
  );
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname);
  if (!local)
    assert(
      u.protocol === "https:" &&
        process.env.MCP_AUTHORIZED_SIMULATION === "yes",
      "Remote testing needs HTTPS and explicit authorization",
    );
  return u.origin;
}
export async function verify(doctor = false) {
  const base = target();
  if (doctor)
    assert(
      ["127.0.0.1", "[::1]", "localhost"].includes(new URL(base).hostname),
      "Local doctor only",
    );
  const ready = await fetch(base + "/readyz", {
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  });
  assert.equal(ready.status, 200);
  console.log("Server reachable, database ready");
  const token = await issue(base);
  console.log("Fresh evaluation token issued");
  const a = await connect(base, token);
  try {
    if (
      !doctor &&
      process.env.MCP_WRITE_SCHEMAS === "1" &&
      new URL(base).hostname === "127.0.0.1"
    ) {
      writeFileSync(
        "docs/MCP_SCHEMAS.json",
        JSON.stringify(a.tools, null, 2) + "\n",
      );
    }
    console.log(
      "Authenticated. Negotiated",
      a.protocol,
      "in",
      a.latency,
      "ms. All eight tools and 16 schemas validated.",
    );
    const found = await a.call("search_restaurants", {
      query: "masala dosa",
      max_price: 299,
      max_eta_minutes: 30,
      min_spice: 4,
      exclude_allergens: ["peanut"],
    });
    assert(
      JSON.stringify(found).includes("D2114"),
      "expected competition match",
    );
    console.log("Search passed");
    if (!doctor) {
      const menu = await a.call("get_menu", { restaurant_id: "R001" });
      assert(JSON.stringify(menu).includes("D0001"));
      await a.call("add_to_cart", { dish_id: "D0001" });
      assert.equal((await a.call("view_cart")).total_inr, 343);
      const p = await a.call("preview_order");
      assert.equal(p.total_inr, 343);
      assert.equal(p.requires_second_confirmation, false);
      const order = await a.call("place_order", {
        confirmation_id: p.confirmation_id,
      });
      assert.equal(
        (await a.call("track_order", { order_id: order.order_id })).total_inr,
        343,
      );
      assert.equal(
        (await a.call("cancel_order", { order_id: order.order_id })).status,
        "CANCELLED",
      );
      console.log(
        "Menu, cart, reviewed simulated placement, tracking and cancellation passed",
      );
      const b = await connect(
        base,
        await issue(base, { budget: 3000, allergens: [] }),
      );
      try {
        await b.call("add_to_cart", { dish_id: "D0025", quantity: 5 });
        await b.call("add_to_cart", { dish_id: "D0022" });
        assert.equal((await a.call("view_cart")).total_inr, 0);
        const first = await b.call("preview_order");
        assert.equal(first.total_inr, 2001);
        assert.equal(first.requires_second_confirmation, true);
        const second = await b.call("place_order", {
          confirmation_id: first.confirmation_id,
        });
        assert.equal(second.code, "SECOND_CONFIRMATION_REQUIRED");
        assert.equal(second.total_inr, 2001);
        assert(second.confirmation_id !== first.confirmation_id);
        // This explicit fixture-only test decision is separate from the standard client.
        const decision = process.env.MCP_TEST_SECOND_APPROVAL === "2001";
        if (decision) {
          assert.equal(
            (
              await b.call("place_order", {
                confirmation_id: second.confirmation_id,
              })
            ).total_inr,
            2001,
          );
          console.log("Separate scripted test approval passed");
        } else
          console.log(
            "Second challenge verified and left unsubmitted. Both stages are tested in pnpm test.",
          );
      } finally {
        await b.close();
      }
    }
    console.table(a.samples);
  } finally {
    await a.close();
  }
}
