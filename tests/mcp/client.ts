// Independent wire client. No server, commerce or database imports.
import {
  Client,
  StreamableHTTPClientTransport,
  type Tool,
} from "@modelcontextprotocol/client";
import { Ajv2020 } from "ajv/dist/2020.js";
import formats from "ajv-formats";
import assert from "node:assert/strict";
export const names = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];
export const baseProfile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget: 500,
};
export async function issue(base: string, profile: object = {}) {
  const res = await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...baseProfile, ...profile }),
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  assert.equal(res.status, 200, "token issuance");
  const data = await res.json();
  assert.deepEqual(Object.keys(data), ["token"]);
  assert(typeof data.token === "string" && data.token.length > 20);
  return data.token as string;
}
// Retain only the latest public contract. Every connection still discovers its
// own tools and every input and output is checked, including on a cache hit.
let compiled:
  { contract: string; checks: ReturnType<typeof compileTools> } | undefined;
export function validators(tools: Tool[]) {
  const contract = JSON.stringify(tools);
  if (compiled?.contract !== contract) {
    compiled = { contract, checks: compileTools(tools) };
  }
  return new Map(compiled.checks);
}
function compileTools(tools: Tool[]) {
  assert.deepEqual(tools.map((t) => t.name).sort(), [...names].sort());
  const ajv = new Ajv2020({ strict: false, validateSchema: true });
  formats(ajv);
  return new Map(
    tools.map((t) => {
      assert(
        t.description &&
          t.annotations &&
          t.inputSchema?.type === "object" &&
          t.outputSchema?.type === "object",
        t.name + " contract",
      );
      return [
        t.name,
        {
          input: ajv.compile(t.inputSchema),
          output: ajv.compile(t.outputSchema),
        },
      ];
    }),
  );
}
export async function connect(base: string, token: string, version?: string) {
  const sdk = new Client(
    { name: "twiggy-wire-check", version: "1.0.0" },
    version
      ? {
          supportedProtocolVersions: [version],
          versionNegotiation: { mode: "legacy" },
        }
      : { versionNegotiation: { mode: "auto" } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
    requestInit: {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
    },
  });
  const start = performance.now();
  try {
    await sdk.connect(transport, { timeout: 10000 });
    const protocol = sdk.getNegotiatedProtocolVersion();
    const latency = Math.round(performance.now() - start);
    const { tools } = await sdk.listTools();
    const checks = validators(tools);
    const samples: { name: string; ms: number }[] = [];
    async function call(
      name: string,
      args: Record<string, unknown> = {},
      expected?: string,
      malformed = false,
    ) {
      const check = checks.get(name)!;
      if (!malformed) assert(check.input(args), "Input schema: " + name);
      const begin = performance.now();
      const response = await sdk.callTool(
        { name, arguments: args },
        { timeout: 15000 },
      );
      samples.push({
        name,
        ms: Number((performance.now() - begin).toFixed(1)),
      });
      const data = response.structuredContent;
      const ok = check.output(data);
      assert(
        ok,
        "Output schema: " +
          name +
          " " +
          JSON.stringify(check.output.errors?.map((e) => e.keyword)),
      );
      assert(
        response.content.some((c) => c.type === "text" && c.text.length > 0),
      );
      const result = data as Record<string, unknown>;
      assert.equal(
        !!response.isError,
        !!expected,
        name + " " + String(result.code ?? "success"),
      );
      if (expected) assert.equal(result.code, expected);
      return result;
    }
    return {
      sdk,
      tools,
      protocol,
      latency,
      samples,
      call,
      close: () => sdk.close(),
    };
  } catch (e) {
    await sdk.close();
    throw e;
  }
}
