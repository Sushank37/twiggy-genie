import { Registry, checkTools, productionValidators } from "./registry";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Fault } from "@twiggy/commerce";
import { togetherResult, type Action, toolFor } from "@twiggy/contracts";
import { issueInternal } from "../auth";
import { z } from "zod";
import * as s from "../mcp/schemas";
import { Problem, setting, type Usage, type Emit } from "./state";
const contract = {
  search_restaurants: [
    s.searchInput,
    s.discovery,
    "Searching nearby restaurants",
  ],
  get_menu: [s.menuInput, s.discovery, "Checking eligible menu items"],
  add_to_cart: [s.editInput, s.basket, "Updating your cart"],
  view_cart: [s.empty, s.basket, "Checking cart and dietary preferences"],
  preview_order: [s.empty, s.previewOutput, "Preparing your order preview"],
  place_order: [s.placeInput, s.placement, "Submitting your approval"],
  track_order: [s.orderInput, s.receipt, "Checking delivery progress"],
  cancel_order: [s.cancelInput, s.cancelled, "Cancelling your order"],
} as const;
type Name = keyof typeof contract;
type Result<K extends Name> = z.infer<(typeof contract)[K][1]>;
const names = Object.keys(contract);
const registry = new Registry(names, productionValidators());
export class Channel {
  writeDispatched = false;
  private client?: Client;
  private credential?: Awaited<ReturnType<typeof issueInternal>>;
  constructor(
    private owner: string,
    private port: number,
    private signal: AbortSignal,
    private send: Emit,
    private usage: Usage,
  ) {}
  async close() {
    try {
      await this.client?.close();
    } finally {
      await this.credential?.dispose();
    }
  }
  private async open() {
    const start = performance.now();
    const url = new URL(
      process.env.MCP_INTERNAL_URL || "http://127.0.0.1:" + this.port + "/mcp",
    );
    if (
      url.pathname !== "/mcp" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      )
    )
      throw new Problem("MCP_CONFIGURATION");
    this.credential = await issueInternal(this.owner);
    const transport = new StreamableHTTPClientTransport(url, {
      // Include negotiation requests, which precede the SDK tool-call timeout.
      fetch: (url, init) =>
        fetch(url, {
          ...init,
          redirect: "error",
          signal: AbortSignal.any([
            this.signal,
            ...(init?.signal ? [init.signal] : []),
          ]),
        }),
      requestInit: {
        headers: {
          Authorization: "Bearer " + this.credential.token,
          // The first schema compilation can outlast the listener's keep-alive
          // on limited CPUs. Avoid stale loopback sockets without retrying writes.
          ...(!process.env.MCP_INTERNAL_URL ? { Connection: "close" } : {}),
        },
        redirect: "error",
      },
    });
    const client = (this.client = new Client(
      { name: "twiggy-genie-controller", version: "1.0.0" },
      {
        versionNegotiation: { mode: "auto" },
        ...(!process.env.MCP_INTERNAL_URL
          ? { jsonSchemaValidator: registry.validator }
          : {}),
      },
    ));
    const opts = { signal: this.signal, timeout: 6000 };
    await client.connect(transport, opts);
    const discovered = performance.now();
    const timing = this.usage.timeline;
    if (timing) {
      timing.connectMs = discovered - start;
      timing.discoveryMs = 0;
    }
    const load = async () => (await client.listTools({}, opts)).tools;
    if (process.env.MCP_INTERNAL_URL) {
      checkTools(names, await load());
      if (timing) timing.discoveryMs = performance.now() - discovered;
    } else {
      const leader = await registry.ensure(load);
      this.signal.throwIfAborted();
      if (timing) {
        const elapsed = performance.now() - discovered;
        if (leader) timing.discoveryMs = elapsed;
        else timing.contractWaitMs = elapsed;
      }
    }
    return client;
  }
  private options(name: string) {
    return {
      signal: this.signal,
      timeout: 8500,
      ...(!process.env.MCP_INTERNAL_URL
        ? { toolDefinition: registry.get(name) }
        : {}),
    };
  }
  async together(group_id: string, version: number, action: Action) {
    const name = toolFor(action);
    if (!name) throw new Fault("INVALID_OPERATION");
    try {
      const client = await this.open();
      const response = await client.callTool(
        { name, arguments: { group_id, version, action } },
        this.options(name),
      );
      if (response.isError) {
        const detail = s.failure.parse(response.structuredContent);
        throw new Fault(
          detail.code,
          detail,
          detail.code === "HOST_ONLY" || detail.code === "GROUP_UNAVAILABLE"
            ? 403
            : 409,
        );
      }
      return togetherResult.parse(response.structuredContent).together;
    } catch (error) {
      if (error instanceof Fault) throw error;
      throw new Fault("MCP_UNAVAILABLE", {}, 503);
    } finally {
      await this.close();
    }
  }
  async call<K extends Name>(
    name: K,
    input: z.input<(typeof contract)[K][0]>,
  ): Promise<Result<K>> {
    this.signal.throwIfAborted();
    if (this.usage.tools >= setting("GENIE_MAX_TOOL_STEPS", 8, 16))
      throw new Problem("STEP_LIMIT");
    const [schema, output, purpose] = contract[name];
    const args = schema.parse(input);
    const trace = {
      tool: name,
      purpose,
      args: Object.fromEntries(
        Object.entries(args).filter(
          ([key]) =>
            ![
              "proposal",
              "confirmation_id",
              "idempotency_key",
              "order_id",
              "reason",
              "query",
            ].includes(key),
        ),
      ),
    };
    this.send({ type: "tool_started", data: trace });
    const start = performance.now();
    let executed: number | undefined;
    let summary = "MCP_UNAVAILABLE",
      success = false;
    try {
      const client = this.client ?? (await this.open());
      this.signal.throwIfAborted();
      this.usage.tools++;
      executed = performance.now();
      if (
        [
          "add_to_cart",
          "preview_order",
          "place_order",
          "cancel_order",
        ].includes(name)
      )
        this.writeDispatched = true;
      const response = await client.callTool(
        { name, arguments: args },
        this.options(name),
      );
      const elapsed = response._meta?.["twiggy.local/billMs"];
      if (
        this.usage.timeline &&
        typeof elapsed === "number" &&
        Number.isFinite(elapsed) &&
        elapsed >= 0
      )
        this.usage.timeline.billMs =
          (this.usage.timeline.billMs ?? 0) + elapsed;
      if (response.isError) {
        const d = s.failure.parse(response.structuredContent);
        throw new Problem(d.code, d);
      }
      const result = output.parse(response.structuredContent);
      summary =
        "restaurants" in result
          ? result.total + " matches"
          : "status" in result
            ? result.status
            : "₹" + result.total_inr;
      success = true;
      return result as Result<K>;
    } catch (e) {
      const problem =
        e instanceof Problem
          ? e
          : new Problem(
              this.signal.aborted ||
                (e instanceof Error && /tim(e|ed) ?out/i.test(e.message))
                ? "MCP_TIMEOUT"
                : "MCP_UNAVAILABLE",
            );
      summary = problem.code;
      throw problem;
    } finally {
      const duration = Math.round(performance.now() - start);
      if (this.usage.timeline && executed)
        this.usage.timeline.toolMs =
          (this.usage.timeline.toolMs ?? 0) + performance.now() - executed;
      this.usage.mcpMs += duration;
      this.send({
        type: "tool_completed",
        data: { ...trace, duration, success, summary },
      });
    }
  }
}
