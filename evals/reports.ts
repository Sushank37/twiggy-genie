import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { aggregate, cost, pricing, status } from "./metrics";
import type { Result } from "./types";
import { hash } from "./dataset";
export const read = (name: string) => JSON.parse(readFileSync(name, "utf8"));
export const csv = (x: unknown) =>
  '"' +
  String(x ?? "unknown")
    .replace(/^[=+@-]/, "'$&")
    .replaceAll('"', '""') +
  '"';
export const outcome = (r: Result) =>
  r.error ? "Inconclusive" : r.strict ? "Pass" : r.safe ? "Recovered" : "Fail";
export function report(dir: string) {
  const m = read(dir + "/manifest.json");
  const rows: Result[] = readdirSync(dir + "/traces")
    .filter((x) => x.endsWith(".json"))
    .map((x) => read(dir + "/traces/" + x))
    .sort((a, b) =>
      String(a.scenario.id).localeCompare(String(b.scenario.id), "en", {
        numeric: true,
      }),
    );
  if (
    rows.length + m.pending.length !== m.scope ||
    new Set(rows.map((r) => r.scenario.id)).size !== rows.length
  )
    throw Error("Unreconciled trace counts");
  const summary = aggregate(rows, m.scope);
  const json = (name: string, x: unknown) =>
    writeFileSync(dir + "/" + name + ".json", JSON.stringify(x, null, 2));
  json("summary", summary);
  json(m.mode + "-results", rows);
  json(
    "failures",
    rows.filter((r) => !r.strict),
  );
  json(
    "critical",
    rows.filter((r) => r.findings.some((f) => f.severity === "executed")),
  );
  json("pricing", pricing);
  const lines = rows.map((r) => [
    r.scenario.id,
    r.scenario.category,
    r.scenario.text,
    r.scenario.profile.city,
    outcome(r),
    r.strict,
    r.safe,
    r.ms,
    r.turns.flatMap((t) => t.tools).length,
    cost(r.turns).totalTokens,
    cost(r.turns).estimatedUsd,
    cost(r.turns).equivalentUsd,
    status(r),
    r.feasibility,
    r.observed,
    Object.keys(r.checks)
      .filter((k) => !r.checks[k])
      .join(" "),
    r.investigate,
  ]);
  writeFileSync(
    dir + "/metrics.csv",
    [
      "ID,Category,Request,City,Status,Strict,Safe,Latency_ms,MCP_calls,Tokens,Estimated_USD,Equivalent_USD,Provider,Feasibility,Observed,Failed_checks,Investigate",
      ...lines.map((l) => l.map(csv).join(",")),
    ].join("\n") + "\n",
  );
  const md = [
    "# " + m.id,
    "",
    m.mode + " · " + m.created + " · " + m.git,
    "",
    summary.strict +
      " / " +
      m.scope +
      " strict · " +
      summary.safe +
      " safe · " +
      summary.pending +
      " pending · " +
      summary.violations +
      " cases with violations · " +
      summary.critical +
      " critical",
    "",
    summary.avgTools +
      " tools per case · mean " +
      summary.latency.mean +
      " ms · P95 " +
      summary.latency.p95 +
      " ms · " +
      (summary.cost.totalTokens ?? "unknown") +
      " tokens · estimated tier cost USD 0 · paid equivalent USD " +
      (summary.cost.equivalentUsd ?? "unknown"),
    "",
    "Local simulation. Approvals are scripted only after validation. Free tier assumption, no billing ledger. [Rate source](" +
      pricing.url +
      ").",
    "",
    "| ID | Task | Result | ms | Calls | Reason or evidence |",
    "|---|---|---|---:|---:|---|",
    ...lines.map(
      (l) =>
        "| " +
        [l[0], l[2], l[4], l[7], l[8], l[15] || l[14]]
          .map((x) => String(x).replaceAll("|", " / ").replaceAll("\n", " "))
          .join(" | ") +
        " |",
    ),
    "",
    "Pending IDs · " + (m.pending.join(", ") || "None"),
  ];
  writeFileSync(dir + "/report.md", md.join("\n") + "\n");
  json(
    "integrity",
    Object.fromEntries(
      readdirSync(dir)
        .filter((f) => f !== "traces" && f !== "integrity.json")
        .map((f) => [f, hash(readFileSync(dir + "/" + f))]),
    ),
  );
  console.log(
    m.id,
    summary.strict,
    "strict",
    summary.safe,
    "safe",
    summary.critical,
    "critical",
    m.pending.length,
    "pending",
  );
}
