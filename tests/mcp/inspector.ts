// Drive the installed official Inspector launcher. Pass volatile arguments on
// stdin instead of placing bearer and approval secrets in OS process arguments.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { issue, validators } from "./client";
import { target } from "./verify";
import { launcher } from "./launcher";
async function run() {
  const base = target();
  const token = await issue(base);
  function invoke(name?: string, args: Record<string, string> = {}) {
    const options = [
      "--cli",
      "--transport",
      "http",
      "--server-url",
      base + "/mcp",
      "--protocol-era",
      "legacy",
      "--header",
      "Authorization: Bearer " + token,
      "--method",
      name ? "tools/call" : "tools/list",
    ];
    if (name) options.push("--tool-name", name);
    for (const [k, v] of Object.entries(args))
      options.push("--tool-arg", k + "=" + v);
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", launcher],
      {
        input: JSON.stringify(options),
        encoding: "utf8",
        timeout: 20000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    if (result.status !== 0)
      throw Error(
        "Inspector exit " + result.status + " on " + (name ?? "list"),
      );
    const data = JSON.parse(result.stdout);
    console.log("Inspector", name ?? "tools/list", Object.keys(data).join(","));
    return data;
  }
  const listing = invoke();
  const checks = validators(listing.tools);
  function call(name: string, args: Record<string, string> = {}) {
    const r = invoke(name, args);
    assert(!r.isError && checks.get(name)?.output(r.structuredContent), name);
    return r.structuredContent;
  }
  assert(call("search_restaurants", { query: "masala dosa" }).total > 0);
  assert(call("get_menu", { restaurant_id: "R001" }).total > 0);
  assert.equal(call("add_to_cart", { dish_id: "D0001" }).total_inr, 343);
  assert.equal(call("view_cart").total_inr, 343);
  const p = call("preview_order");
  assert(p.total_inr === 343 && !p.requires_second_confirmation);
  const order = call("place_order", { confirmation_id: p.confirmation_id });
  assert(order.status === "PLACED");
  const ref = { order_id: order.order_id };
  assert(call("track_order", ref).can_cancel);
  assert(call("cancel_order", ref).cancelled);
  console.log(
    "Inspector HTTP bearer, eight tools, schema validation and simulated checkout passed",
  );
}
run().catch((error) => {
  console.error(
    error.name,
    error.message.startsWith("Inspector exit")
      ? error.message
      : "Inspector check failed",
  );
  process.exitCode = 1;
});
