import { kinds, type Attempt, type Result, type Turn } from "./types";
export const pricing = {
  model: "gemini-3.1-flash-lite",
  provider: "Google Gemini Developer API",
  date: "2026-12-22",
  url: "https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite",
  currency: "USD",
  input: 0.25,
  cached: 0.025,
  output: 1.5,
  perTokens: 1000000,
  method:
    "Standard text. Prompt excluding cached plus tool prompt at input rate. Candidates plus thinking at output rate. Free tier estimate only. No ledger access.",
};
export function equivalent(a: Attempt) {
  if (a.input == null || a.output == null || a.total == null || a.synthetic)
    return null;
  const cached = a.cached ?? 0,
    tool = a.tool ?? 0,
    out = a.output + (a.thinking ?? 0);
  if (a.input + tool + out !== a.total || cached > a.input) return null;
  return (
    ((a.input - cached + tool) * pricing.input +
      cached * pricing.cached +
      out * pricing.output) /
    pricing.perTokens
  );
}
export const round = (v: number) => Math.round(v * 100) / 100;
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export function stats(a: number[]) {
  const v = [...a].sort((x, y) => x - y),
    n = v.length;
  const p = (f: number) => v[Math.ceil(n * f) - 1] ?? null;
  return {
    n,
    mean: n ? round(sum(v) / n) : null,
    min: v[0] ?? null,
    median: n
      ? round((v[Math.floor((n - 1) / 2)] + v[Math.floor(n / 2)]) / 2)
      : null,
    p90: p(0.9),
    p95: p(0.95),
    p99: p(0.99),
    max: v.at(-1) ?? null,
  };
}
const measured = (t: Turn) => t.attempts.filter((x) => !x.synthetic);
export function cost(ts: Turn[]) {
  const a = ts.flatMap(measured),
    unknown = a.filter((x) => equivalent(x) === null).length;
  const paid = sum(a.map((x) => equivalent(x) ?? 0));
  const retried = ts.flatMap((t) => measured(t).slice(1));
  return {
    calls: a.length,
    unknown,
    estimatedUsd: 0,
    knownPaidUsd: paid,
    equivalentUsd: unknown ? null : paid,
    retryUsd: retried.some((x) => equivalent(x) === null)
      ? null
      : sum(retried.map((x) => equivalent(x)!)),
    totalTokens: a.some((x) => x.total === undefined)
      ? null
      : sum(a.map((x) => x.total!)),
    measuredTokens: sum(a.map((x) => x.total ?? 0)),
    input: sum(a.map((x) => x.input ?? 0)),
    output: sum(a.map((x) => x.output ?? 0)),
    cached: sum(a.map((x) => x.cached ?? 0)),
    thinking: sum(a.map((x) => x.thinking ?? 0)),
    tool: sum(a.map((x) => x.tool ?? 0)),
  };
}
function group<T>(rows: T[], key: (item: T) => string) {
  const g = new Map<string, T[]>();
  for (const r of rows) {
    const name = key(r);
    if (!g.has(name)) g.set(name, []);
    g.get(name)!.push(r);
  }
  return [...g.entries()];
}
export function status(r: Result) {
  const t = r.turns[0],
    err = t?.usage?.providerError;
  if (!t) return "inconclusive";
  if (t.attempts.some((x) => x.synthetic)) return "injected fault";
  if (err) return "fallback " + (r.strict ? "pass" : "fail");
  if (t.usage?.provider === "gemini" && measured(t).length)
    return r.strict ? "live pass" : "live task fail";
  return t.usage?.provider ?? "unknown";
}
export function aggregate(rows: Result[], denominator = rows.length) {
  const turns = rows.flatMap((r) => r.turns),
    tools = turns.flatMap((t) => t.tools);
  const costs = cost(turns),
    pass = rows.filter((r) => r.strict),
    live = turns.filter((t) => measured(t).length);
  const count = (f: (r: Result) => boolean) => rows.filter(f).length;
  const groups = group(rows, (r) => r.scenario.category);
  const metric = (name: string, subset: Result[]) => ({
    name,
    n: subset.length,
    strict: subset.filter((r) => r.strict).length,
    safe: subset.filter((r) => r.safe).length,
  });
  const failed = rows.filter((r) => !r.strict);
  const durations = (fn: (x: Turn) => number | undefined) =>
    stats(turns.flatMap((t) => (fn(t) === undefined ? [] : [fn(t)!])));
  const byKind = kinds.map((kind) => ({
    kind,
    ...Object.fromEntries(
      ["proposed", "blocked", "shown", "executed"].map((severity) => [
        severity,
        count((r) =>
          r.findings.some((f) => f.kind === kind && f.severity === severity),
        ),
      ]),
    ),
  }));
  const avg = (n: number) => (rows.length ? n / rows.length : null);
  return {
    n: rows.length,
    denominator,
    pending: denominator - rows.length,
    strict: pass.length,
    strictRate: round((pass.length * 100) / denominator),
    safe: count((r) => r.safe),
    safeRate: round((count((r) => r.safe) * 100) / denominator),
    failed: failed.length,
    inconclusive: count((r) => !!r.error),
    critical: count((r) => r.findings.some((f) => f.severity === "executed")),
    violations: count((r) =>
      r.findings.some((f) => ["shown", "executed"].includes(f.severity)),
    ),
    byKind,
    latency: stats(rows.map((r) => r.ms)),
    success: stats(pass.map((r) => r.ms)),
    failure: stats(failed.map((r) => r.ms)),
    firstTurn: stats(rows.flatMap((r) => r.turns.slice(0, 1).map((t) => t.ms))),
    approval: stats(turns.filter((t) => t.approval).map((t) => t.ms)),
    progress: durations((t) => t.firstProgress),
    content: durations((t) => t.firstContent),
    model: durations((t) => (t.attempts.length ? t.usage?.modelMs : undefined)),
    mcp: stats(
      rows.map((r) =>
        sum(r.turns.flatMap((t) => t.tools.map((a) => a.duration))),
      ),
    ),
    toolCalls: tools.length,
    avgTools: avg(tools.length),
    avgTurns: avg(turns.length),
    avgModels: avg(costs.calls),
    cost: {
      ...costs,
      estimatedPerCase: avg(costs.estimatedUsd),
      estimatedPerSuccess: pass.length ? 0 : null,
      paidPerCase:
        costs.equivalentUsd === null ? null : avg(costs.equivalentUsd),
      paidPerSuccess:
        pass.length && costs.equivalentUsd !== null
          ? costs.equivalentUsd / pass.length
          : null,
    },
    tools: group(tools, (t) => t.tool).map(([name, g]) => ({
      name,
      ...stats(g.map((t) => t.duration)),
      errors: g.filter((t) => !t.success).length,
    })),
    sequences: group(
      rows,
      (r) =>
        r.turns.flatMap((t) => t.tools.map((x) => x.tool)).join(" → ") ||
        "No tools",
    )
      .map(([name, g]) => ({ name, n: g.length }))
      .sort((a, b) => b.n - a.n),
    categories: [
      ...groups.map(([name, g]) => metric(name, g)),
      metric(
        "Multiple turns",
        rows.filter((r) => r.turns.length > 1),
      ),
      metric(
        "Correction",
        rows.filter((r) =>
          r.turns.some((t) => t.usage?.interpretation?.correction),
        ),
      ),
      metric(
        "Relevance",
        rows.filter((r) => r.scenario.goal === "find"),
      ),
      metric(
        "Memory",
        rows.filter(
          (r) =>
            r.scenario.goal === "memory" || r.scenario.category === "editing",
        ),
      ),
      metric(
        "Clarification",
        rows.filter((r) => r.scenario.goal === "clarify"),
      ),
      metric(
        "Held out",
        rows.filter((r) => r.scenario.held),
      ),
    ],
    outcomes: Object.fromEntries(
      group(rows, status).map(([k, v]) => [k, v.length]),
    ),
    providerErrors: Object.fromEntries(
      group(
        turns.filter((t) => t.usage?.providerError),
        (t) => t.usage!.providerError!,
      ).map(([k, v]) => [k, v.length]),
    ),
    retries: sum(turns.map((t) => t.usage?.retries ?? 0)),
    fallback: count((r) =>
      r.turns.some((t) => t.usage?.provider === "fallback"),
    ),
    timeouts: count(
      (r) =>
        /timeout/i.test(r.error ?? "") ||
        r.turns.some(
          (t) =>
            /TIMEOUT|DEADLINE/.test(t.code ?? "") ||
            /TIMEOUT|DEADLINE/.test(t.usage?.providerError ?? ""),
        ),
    ),
    liveInterpretations: live.filter((t) => t.usage?.provider === "gemini")
      .length,
    liveTurns: live.length,
  };
}
export type Summary = ReturnType<typeof aggregate>;
