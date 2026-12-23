import { setTimeout as wait } from "node:timers/promises";
import { Problem, setting, timeout, type Usage } from "../state";

// Never persist exceptions, headers, request bodies or provider text.
export function classify(error: unknown) {
  if (error instanceof Problem) return error.code;
  const { status, message = "" } = (error ?? {}) as {
    status?: number;
    message?: string;
  };
  if (status === 429)
    return /per.?day|daily|quota.{0,35}limit: 0/i.test(message)
      ? "MODEL_DAILY_QUOTA"
      : "MODEL_RATE_LIMIT";
  if (status === 503) return "MODEL_UNAVAILABLE";
  if (status === 500) return "MODEL_INTERNAL";
  if (status === 401 || status === 403 || /api.?key.*invalid/i.test(message))
    return "MODEL_AUTH";
  if (status === 404 || /model.*(?:not found|not supported)/i.test(message))
    return "MODEL_UNSUPPORTED";
  if (status === 400 || status === 422)
    return /schema|function.?declaration|parameters_json/i.test(message)
      ? "MODEL_SCHEMA"
      : "MODEL_CONFIG";
  if (
    status === 408 ||
    status === 504 ||
    /timeout|timed out|abort/i.test(message)
  )
    return "MODEL_TIMEOUT";
  if (error instanceof SyntaxError) return "MODEL_MALFORMED";
  if (
    /fetch failed|network|ECONN|socket|ENOTFOUND/i.test(message) ||
    status === 502
  )
    return "MODEL_NETWORK";
  return "MODEL_UNKNOWN";
}
export function retryAfter(header: string | null, err: unknown) {
  if (header) {
    const n = Number(header);
    if (Number.isFinite(n)) return Math.max(0, n * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  const delay = (err instanceof Error ? err.message : "").match(
    /(?:retryDelay["\s:]+|retry in )([\d.]+)s/i,
  );
  return delay ? Number(delay[1]) * 1000 : 0;
}
const transient = new Set([
  "MODEL_RATE_LIMIT",
  "MODEL_INTERNAL",
  "MODEL_UNAVAILABLE",
  "MODEL_NETWORK",
  "MODEL_TIMEOUT",
]);
// Only wrap an interpretation. No MCP operation or controller turn may be retried here.
export async function interpretReliably<T>(
  signal: AbortSignal,
  usage: Usage,
  run: (attempt: AbortSignal) => Promise<T>,
  header: () => string | null,
) {
  const end =
    performance.now() +
    Math.min(
      setting("GENIE_MODEL_BUDGET_MS", 4300, 30000),
      timeout() * 0.8,
      timeout() - Math.min(3500, timeout() / 3),
    );
  const retries =
    process.env.GENIE_MODEL_RETRIES === "0"
      ? 0
      : setting("GENIE_MODEL_RETRIES", 1, 2);
  for (let n = 0; ; n++) {
    const remaining = Math.floor(end - performance.now());
    if (signal.aborted || remaining <= 0) throw new Problem("AGENT_DEADLINE");
    const timer = AbortSignal.timeout(
      Math.min(remaining, setting("GENIE_MODEL_TIMEOUT_MS", 3700, 30000)),
    );
    try {
      const result = await run(AbortSignal.any([signal, timer]));
      if (signal.aborted || timer.aborted) throw new Problem("MODEL_TIMEOUT");
      return result;
    } catch (error) {
      const code = signal.aborted
        ? "AGENT_DEADLINE"
        : timer.aborted
          ? "MODEL_TIMEOUT"
          : classify(error);
      (usage.failures ??= []).push(code);
      const delay = Math.max(
        retryAfter(header(), error),
        250 * 2 ** n * (1 + Math.random()),
      );
      if (
        !transient.has(code) ||
        n >= retries ||
        performance.now() + delay + 700 > end
      )
        throw new Problem(code);
      const sleepAt = performance.now();
      await wait(delay, undefined, { signal }).catch(() => {
        throw new Problem("AGENT_DEADLINE");
      });
      if (usage.timeline)
        usage.timeline.retryWaitMs =
          (usage.timeline.retryWaitMs ?? 0) + performance.now() - sleepAt;
      usage.retries++;
    }
  }
}
