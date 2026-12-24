import { createHash } from "node:crypto";

import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { db } from "@twiggy/database";
import { Problem, timeout } from "../../state";
import { classify } from "../reliability";
import type { Provider } from "../proposal";
import { settings, offline, type Config, approved } from "./config";
import { reconcile, reserve, type Run } from "./ledger";
import { prepare, decode, type Probe } from "./semantic";

export function failure(e: unknown) {
  if (e instanceof Problem) return e.code;
  const { code, status, name } = (e ?? {}) as {
    code?: string;
    status?: number;
    name?: string;
  };
  if (
    status === 402 ||
    /insufficient_quota|billing_hard_limit|credits_exhausted/.test(code ?? "")
  )
    return "CREDIT_EXHAUSTED";
  if (status === 403) return "MODEL_ACCESS";
  if (status === 404) return "MODEL_UNSUPPORTED";
  if (status === 429) return "MODEL_RATE_LIMIT";
  if (name === "APIConnectionTimeoutError") return "MODEL_TIMEOUT";
  if (name === "APIConnectionError") return "MODEL_NETWORK";
  if (status && status >= 500 && status !== 504) return "MODEL_UNAVAILABLE";
  return classify(e);
}

type Options = {
  ledger: typeof db;
  run?: Run;
  probe?: Probe;
  mock?: {
    config: Config;
    respond: (body: ResponseCreateParamsNonStreaming) => Promise<Response>;
  };
};
export function adapter({ ledger, run, mock, probe }: Options): Provider {
  return {
    name: "openai",
    async interpret(text, m, local, signal, usage, key) {
      if (!key || !key.session || !key.event) throw new Problem("MISSING_TURN");
      if (
        !["RECOMMEND", "DISCOVER", "MODIFY_CONSTRAINTS", "GET_MENU"].includes(
          local.intent,
        )
      )
        throw new Problem("INVALID_PROPOSAL");
      if (
        !mock &&
        offline() &&
        !(
          run &&
          !process.env.CI &&
          !process.env.VITEST &&
          process.env.NODE_ENV !== "test" &&
          !process.env.TWIGGY_OFFLINE &&
          process.env.TWIGGY_AUTHORIZE_PAID === "yes"
        )
      )
        throw new Problem("OFFLINE_ONLY");
      const config = mock?.config ?? settings();
      if (config.reason) throw new Problem(config.reason);
      if (run && !config.live) throw new Problem("LIVE_DISABLED");
      if (signal.aborted) throw new Problem("MODEL_CANCELLED");
      const start = performance.now();
      if (probe && !run && !mock) throw new Problem("MODEL_CONFIG");
      const { instructions, input, format, schema } = prepare(text, m, probe);
      const body: ResponseCreateParamsNonStreaming = {
        model: config.model,
        instructions,
        input,
        store: false,
        reasoning: { effort: "none" },
        service_tier: "default",
        max_output_tokens: config.output,
        text: { format },
      };
      const timeline = usage.timeline;
      if (timeline) timeline.assemblyMs = performance.now() - start;
      const { default: OpenAI } = await import("openai");
      const hold = await reserve(ledger, config, key, body, run).catch((e) => {
        throw e instanceof Problem ? e : new Problem("LEDGER_UNAVAILABLE");
      });
      if (probe) {
        probe.reservation = hold.id;
        probe.requested = config.model;
      }
      const began = performance.now();
      if (timeline)
        timeline.reservationMs = began - start - timeline.assemblyMs;
      let interpretation: ReturnType<typeof decode> | undefined;
      let raw: unknown,
        requestId: string | undefined,
        code: string | undefined,
        attempted = false;
      const deadline = probe && run ? 15000 : 3800;
      const timer = AbortSignal.timeout(
        Math.max(1, Math.min(deadline, timeout() - 1800)),
      );
      const stop = AbortSignal.any([signal, timer]);
      try {
        const client = new OpenAI({
          apiKey: mock ? "synthetic" : config.credential(),
          baseURL: "https://api.openai.com/v1",
          logLevel: "off",
          maxRetries: 0,
          timeout: deadline,
          fetch: async (url, init) => {
            if (
              attempted ||
              String(url) !== "https://api.openai.com/v1/responses" ||
              init?.method !== "POST" ||
              stop.aborted ||
              !approved(config.model)
            )
              throw new Problem("MODEL_CONFIG");
            attempted = true;
            usage.model = config.model;
            if (mock) return mock.respond(body);
            return fetch(url, { ...init, redirect: "error" });
          },
        });
        const { data, request_id, response } = await client.responses
          .create(body, { signal: stop })
          .withResponse();
        requestId = request_id ?? undefined;
        raw = data.usage;
        if (probe) {
          probe.http = response.status;
          if (
            typeof data.model === "string" &&
            /^gpt-[a-z0-9.-]{1,75}$/.test(data.model)
          )
            probe.returned = data.model;
          if (
            !probe.returned ||
            !/^gpt-6-luna(?:-\d{4}-\d{2}-\d{2})?$/.test(probe.returned) ||
            (data.service_tier && data.service_tier !== "default")
          )
            probe.invalidMetadata = true;
          const ms = response.headers.get("openai-processing-ms");
          if (ms && /^\d+(\.\d+)?$/.test(ms)) probe.processingMs = Number(ms);
        }
        if (timeline) timeline.providerMs = performance.now() - began;
        const parse = performance.now();
        try {
          interpretation = decode(
            data,
            schema,
            local,
            text,
            usage,
            m.filters,
            probe,
          );
        } finally {
          if (timeline) timeline.parseMs = performance.now() - parse;
        }
      } catch (e) {
        code = signal.aborted
          ? "MODEL_CANCELLED"
          : timer.aborted
            ? "MODEL_TIMEOUT"
            : failure(e);
        if (e instanceof OpenAI.APIError) {
          requestId = e.requestID ?? undefined;
          if (probe) probe.http = e.status;
        }
      }
      {
        if (probe && requestId)
          probe.requestHash = createHash("sha256")
            .update(requestId)
            .digest("hex")
            .slice(0, 16);
        usage.modelMs = Math.ceil(performance.now() - began);
        if (timeline) timeline.providerMs ??= usage.modelMs;
        const charge = await reconcile(
          ledger,
          hold,
          raw,
          code,
          requestId,
          usage.modelMs,
        ).catch((e) => {
          throw e instanceof Problem ? e : new Problem("LEDGER_UNAVAILABLE");
        });
        if (!charge && !code) code = "USAGE_UNKNOWN";
        if (charge) {
          usage.inputTokens = charge.inputTokens;
          usage.outputTokens = charge.outputTokens;
          usage.totalTokens = charge.inputTokens + charge.outputTokens;
          usage.cachedTokens = charge.cachedTokens;
          usage.reasoningTokens = charge.reasoning;
        }
      }
      if (code || !interpretation) throw new Problem(code ?? "MODEL_EMPTY");
      return interpretation;
    },
  };
}
export const openai = adapter({ ledger: db });
