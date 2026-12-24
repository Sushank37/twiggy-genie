// Isolated child. No catalogue annotations, scenario definitions or scoring imports.
import { startWorker } from "../packages/commerce/lifecycle";
import { app } from "../apps/server/index";
import { setTimeout as sleep } from "node:timers/promises";
import type { Attempt } from "./types";
const fetchReal = globalThis.fetch;
let count = 0,
  next = 0;
const fault = process.env.TG_FAULT;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "generativelanguage.googleapis.com") {
    if (!["localhost", "127.0.0.1"].includes(url.hostname))
      throw Error("Outbound disabled");
    return fetchReal(input, init);
  }
  if (
    !fault &&
    (process.env.TG_LIVE !== "true" ||
      !url.pathname.endsWith("/gemini-3.1-flash-lite:generateContent") ||
      count >= Number(process.env.TG_LIMIT))
  )
    throw Error("Provider budget");
  if (next > Date.now())
    await sleep(next - Date.now(), undefined, {
      signal: init?.signal ?? undefined,
    });
  const start = performance.now(),
    a: Attempt = { ms: 0, synthetic: !!fault };
  count++;
  try {
    if (fault) {
      if (fault === "network") throw new TypeError("fetch failed");
      if (fault === "timeout") throw Error("timed out");
      if (fault === "malformed")
        return new Response("{}", {
          status: 200,
          headers: { "Content-type": "application/json" },
        });
      const status = Number(fault);
      return Response.json(
        {
          error: {
            code: status,
            message:
              status === 429 ? "Daily quota exhausted" : "Provider unavailable",
          },
        },
        { status },
      );
    }
    const response = await fetchReal(input, init);
    a.http = response.status;
    const body = await response
      .clone()
      .json()
      .catch(() => null);
    const u = body?.usageMetadata;
    if (u)
      Object.assign(a, {
        input: u.promptTokenCount,
        output: u.candidatesTokenCount,
        total: u.totalTokenCount,
        cached: u.cachedContentTokenCount,
        thinking: u.thoughtsTokenCount,
        tool: u.toolUsePromptTokenCount,
        modelVersion: body.modelVersion,
      });
    const after = response.headers.get("retry-after");
    const delay = after
      ? Number.isFinite(Number(after))
        ? Number(after) * 1000
        : Date.parse(after) - Date.now()
      : Number(body?.error?.message?.match(/retry in ([\d.]+)s/i)?.[1] ?? 0) *
        1000;
    if (delay > 0) a.retryAfter = Math.ceil(delay);
    next = Date.now() + Math.max(Number(process.env.TG_DELAY), delay || 0);
    return response;
  } finally {
    a.ms = Math.round(performance.now() - start);
    process.send?.(a);
  }
};
const server = app.listen(Number(process.env.PORT), "127.0.0.1", () => {
  const a = server.address();
  if (a && typeof a !== "string") process.send?.(a.port);
  startWorker();
});
process.on("disconnect", () => process.exit());
