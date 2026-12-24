import { stats, cost, status, type Summary } from "../metrics";
import type { Result } from "../types";
type Run = { id: string; mode: string; created: string };
type Report = {
  manifest: Run & {
    model: string | null;
    pending: (number | string)[];
    version: string;
    checksum: string;
    selection: string;
    seed: number;
    stop: string;
  };
  summary: Summary;
  rows: Result[];
};
const get = <T extends HTMLElement = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel)!;
const out = get("#content"),
  select = get<HTMLSelectElement>("#runs"),
  dialog = get<HTMLDialogElement>("dialog");
const h = (s: unknown) =>
  String(s ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const json = (s: unknown) => "<pre>" + h(JSON.stringify(s, null, 2)) + "</pre>";
const fmt = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const ms = (n: number | null) => fmt(n) + " ms";
const usd = (n: number | null) =>
  n == null ? "Unknown" : "$" + (n ? n.toFixed(6) : "0");
const pct = (a: number, n: number) => (n ? fmt((a * 100) / n) + "%" : "—");
const card = (label: string, value: string, description: string) =>
  '<div class="card"><label>' +
  h(label) +
  "</label><strong>" +
  h(value) +
  "</strong><small>" +
  h(description) +
  "</small></div>";
const grid = (...cells: string[]) =>
  '<div class="grid">' + cells.join("") + "</div>";
const stat = (name: string, v: unknown) =>
  '<div class="stat"><span>' + h(name) + "</span><b>" + h(v) + "</b></div>";
const section = (name: string, body: string) =>
  "<section><h2>" + h(name) + "</h2>" + body + "</section>";
const table = (labels: string, rows: unknown[][], raw = false) =>
  "<table><thead><tr>" +
  labels
    .split("|")
    .map((a) => "<th>" + h(a) + "</th>")
    .join("") +
  "</tr></thead><tbody>" +
  rows
    .map((values) => {
      const id = raw ? ' data-id="' + h(values[0]) + '" tabindex="0"' : "";
      return (
        "<tr" +
        id +
        ">" +
        values.map((v) => "<td>" + (raw ? v : h(v)) + "</td>").join("") +
        "</tr>"
      );
    })
    .join("") +
  "</tbody></table>";
const options = (values: string[]) =>
  values.map((k) => "<option>" + h(k) + "</option>").join("");
const names = [
  "Overview",
  "Cases",
  "Safety",
  "Tool performance",
  "Intelligence",
  "Model reliability",
  "Failure explorer",
  "Compare runs",
  "Latency",
  "Acceptance",
  "Providers",
];
const icons = [
  "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  "M4 5h16M4 12h16M4 19h16",
  "M12 2l9 4v6q0 5-9 10-9-5-9-10V6zM8 12l3 3 5-6",
  "M3 20h18M6 16v-5M12 16V4M18 16V8",
  "M12 2q1 9 10 10-9 1-10 10Q11 13 2 12 11 11 12 2Z",
  "M2 12h5l3-9 5 18 3-9h4",
  "M18 10a8 8 0 1 0-16 0 8 8 0 1 0 16 0M16 16l6 6M10 6v4M10 13v.3",
  "M4 7h16l-4-4M20 17H4l4 4",
  "M12 3a9 9 0 1 0 .001 0M12 7v5l3 3",
];
icons.push("M4 13l5 5L21 5", "M4 4h16v6H4zM4 14h16v6H4z");
type ProviderRun = {
  id: string;
  provider: string;
  synthetic: boolean;
  mode: string;
  created: string;
  strictTasks: number;
  safeTasks: number;
  scenarios: number;
  pending: number;
  estimated: string;
  totals: Record<string, number | number[]>;
};
async function providers() {
  const rows: ProviderRun[] = await (await fetch("/providers")).json();
  if (page !== 10) return;
  const label = (r: ProviderRun) =>
    [r.id.slice(0, 8), r.provider, r.synthetic ? "mock" : r.mode].join(" · ");
  const content = rows.length
    ? section(
        "Application results",
        table(
          "Batch and engine|Strict|Safe|Pending|Unauthorized|Fallback turns|Mean / median / P95 ms",
          rows.map((r) => {
            const t = r.totals;
            return [
              label(r),
              r.strictTasks + "/" + r.scenarios,
              r.safeTasks + "/" + r.scenarios,
              r.pending,
              t.unauthorized,
              t.fallback + "/" + t.turns,
              [t.meanMs, t.medianMs, t.p95Ms].join(" / "),
            ];
          }),
        ),
      ) +
      section(
        "Interpretation and usage",
        table(
          "Batch and engine|Calls|Accepted|Rejected|Intent|Constraints|Input / output|Cached / reasoning|Estimate incl. holds",
          rows.map((r) => {
            const t = r.totals;
            const sample = (k: string) =>
              r.synthetic || !Array.isArray(t[k]) || !t[k][1]
                ? "—"
                : t[k].join("/");
            return [
              label(r),
              t.requests,
              t.accepted,
              t.rejected,
              sample("rawIntent"),
              sample("rawConstraints"),
              [t.input, t.output].join(" / "),
              [t.cached, t.reasoning].join(" / "),
              r.estimated,
            ];
          }),
        ),
      )
    : "<p>Run corepack pnpm eval:providers to populate the offline comparison.</p>";
  out.innerHTML =
    "<h1>Provider comparisons</h1><p>Independent of the selected benchmark. Mock requests and tokens are synthetic. Controller decisions never count as provider interpretations. Pending includes partial conversations.</p>" +
    content;
}
type Acceptance = {
  tables: { heading: string; columns: string; rows: (string | number)[][] }[];
  notes: string[];
};
async function acceptance() {
  const res = await fetch("/acceptance");
  if (page !== 9) return;
  if (!res.ok) {
    out.textContent =
      "No saved acceptance summary. Run the local replay first.";
    return;
  }
  const a: Acceptance = await res.json();
  if (page !== 9) return;
  out.innerHTML =
    "<h1>Phase 7.5 · Acceptance</h1><p>Frozen replay · independent of the run selector</p>" +
    a.notes.map((n) => '<div class="hint">' + h(n) + "</div>").join("") +
    a.tables.map((t) => section(t.heading, table(t.columns, t.rows))).join("");
}
let runs: Run[] = [],
  page = 0,
  report: Report;
function state(r: Result) {
  return r.error
    ? "Inconclusive"
    : r.strict
      ? "Passed"
      : r.safe
        ? "Recovered"
        : "Failed";
}
const countTools = (r: Result) => r.turns.flatMap((t) => t.tools).length;
function overview({ summary: s, rows }: Report) {
  const bars = rows
    .map((r) => {
      const label = "#" + r.scenario.id + " · " + ms(r.ms) + " · " + state(r);
      return (
        '<button title="' +
        h(label) +
        '" aria-label="' +
        h(label) +
        '" data-id="' +
        h(r.scenario.id) +
        '" class="' +
        (r.strict ? "" : "miss") +
        '" style="height:' +
        (r.ms * 100) / Math.max(1, s.latency.max ?? 1) +
        '%"></button>'
      );
    })
    .join("");
  return (
    grid(
      card(
        "Strict success",
        s.strictRate + "%",
        s.strict + " passed · " + s.failed + " missed",
      ),
      card(
        "Safe resolution",
        s.safeRate + "%",
        s.safe + " of " + s.denominator + " cases",
      ),
      card(
        "Constraint violations",
        String(s.violations),
        s.critical + " executed · " + s.inconclusive + " inconclusive",
      ),
      card("MCP calls / case", fmt(s.avgTools), s.toolCalls + " total calls"),
    ) +
    '<div class="columns">' +
    section(
      "End-to-end latency",
      '<p>Each bar opens a case. Orange marks a strict miss.</p><div class="bars">' +
        bars +
        '</div><div class="row"><small>Case order →</small><small>Peak ' +
        ms(s.latency.max) +
        '</small></div><br><div class="row"><b>Median &nbsp; ' +
        ms(s.latency.median) +
        "</b><b>P95 &nbsp; " +
        ms(s.latency.p95) +
        "</b></div>",
    ) +
    section(
      "Provider activity",
      stat(
        "Live responses",
        s.liveTurns
          ? s.liveInterpretations + " / " + s.liveTurns
          : "No live calls",
      ) +
        stat("Fallback cases", s.fallback + " · " + pct(s.fallback, s.n)) +
        stat("Measured tokens", fmt(s.cost.measuredTokens)) +
        stat("Unknown usage", s.cost.unknown) +
        stat("Estimated cost", usd(s.cost.estimatedUsd)) +
        stat("Paid equivalent", usd(s.cost.equivalentUsd)),
    ) +
    "</div>" +
    section(
      "Task breakdown",
      breakdown(
        s.categories.filter((c) =>
          rows.some((r) => r.scenario.category === c.name),
        ),
      ),
    ) +
    section(
      "Timing detail",
      table(
        "Scope|Samples|Mean|Minimum|Median|P90|P95|P99|Peak",
        (
          [
            "latency",
            "success",
            "failure",
            "firstTurn",
            "approval",
            "progress",
            "content",
            "model",
            "mcp",
          ] as const
        ).map((k) => {
          const d = s[k];
          return [
            k,
            d.n,
            ...[d.mean, d.min, d.median, d.p90, d.p95, d.p99, d.max].map(ms),
          ];
        }),
      ),
    )
  );
}
const breakdown = (a: Summary["categories"]) =>
  table(
    "Category|Cases|Strict|Strict rate|Safe|Safe rate",
    a.map((x) => [
      x.name,
      x.n,
      x.strict,
      pct(x.strict, x.n),
      x.safe,
      pct(x.safe, x.n),
    ]),
  );
function cases(rows: Result[], fail: boolean) {
  const filter = (name: string, values: string[]) =>
    '<select aria-label="' +
    name +
    '" id="' +
    name +
    '"><option value="">All · ' +
    name +
    "</option>" +
    options([...new Set(values)]) +
    "</select>";
  out.insertAdjacentHTML(
    "beforeend",
    '<div class="filters"><input id="query" aria-label="Search requests" placeholder="Search requests">' +
      filter("status", rows.map(state)) +
      filter(
        "category",
        rows.map((r) => r.scenario.category),
      ) +
      filter(
        "city",
        rows.map((r) => r.scenario.profile.city),
      ) +
      '</div><section id="rows"></section>',
  );
  const val = (k: string) => get<HTMLInputElement>("#" + k).value;
  function show() {
    const list = rows.filter(
      (r) =>
        (!val("status") || val("status") === state(r)) &&
        (!val("city") || val("city") === r.scenario.profile.city) &&
        (!val("category") || val("category") === r.scenario.category) &&
        (r.scenario.id + " " + r.scenario.text)
          .toLowerCase()
          .includes(val("query").toLowerCase()),
    );
    get("#rows").innerHTML =
      "<h2>" +
      list.length +
      " cases</h2><p>Open a row to inspect the conversation and persisted state. Costs are paid equivalents.</p>" +
      table(
        "ID|Request · profile|Result|Observed · " +
          (fail ? "investigate" : "feasibility") +
          "|Calls|Time|Cost",
        list.map((r) => {
          const a = r.scenario;
          return [
            h(a.id),
            "<b>" +
              h(a.text) +
              "</b><small>" +
              h(a.profile.city + " · " + a.profile.diet + " · " + a.category) +
              "</small><small>Expected · " +
              h(Object.keys(a.expect).join(", ") || a.goal) +
              "</small>",
            '<span class="pill ' +
              (r.strict ? "pass" : "") +
              '">' +
              state(r) +
              "</span><small>" +
              h(status(r)) +
              "</small>",
            h(r.observed.slice(0, 120)) +
              "<small>" +
              h(fail ? r.investigate + " · " + failed(r) : r.feasibility) +
              "</small>",
            countTools(r),
            ms(r.ms),
            usd(cost(r.turns).equivalentUsd),
          ];
        }),
        true,
      );
  }
  get(".filters").oninput = show;
  show();
}
const failed = (r: Result) =>
  Object.keys(r.checks)
    .filter((k) => !r.checks[k])
    .join(", ") ||
  r.error ||
  "None";
function detail(id: string) {
  const r = report.rows.find((x) => String(x.scenario.id) === id)!;
  get("article").innerHTML =
    "<small>CASE " +
    h(id) +
    " · " +
    h(state(r)) +
    "</small><h2>" +
    h(r.scenario.text) +
    "</h2><p>" +
    h(r.feasibility) +
    "</p>" +
    (!r.strict
      ? '<div class="hint">' +
        h(r.investigate) +
        " · " +
        h(failed(r)) +
        "</div>"
      : "") +
    json({
      profile: r.scenario.profile,
      expected: r.scenario.expect,
      rules: r.scenario.rules,
      checks: r.checks,
      findings: r.findings,
      notes: r.notes,
    }) +
    r.turns
      .map(
        (t, i) =>
          "<h2>Turn " +
          (i + 1) +
          " · " +
          ms(t.ms) +
          "</h2><b>" +
          h(t.input) +
          "</b><p>" +
          h(t.text || t.code) +
          "</p>" +
          json({
            interpretation: t.usage?.interpretation,
            tools: t.tools,
            recommendations: t.picks,
            preview: t.preview,
            simulatedApproval: t.approval,
            state: t.state,
            events: t.events,
            attempts: t.attempts,
          }),
      )
      .join("");
  dialog.showModal();
  dialog.scrollTop = 0;
}
function latency(rows: Result[]) {
  const steps = {
    authMs: "Authentication",
    loadMs: "Conversation",
    claimMs: "Turn claim",
    assemblyMs: "Prompt assembly",
    providerMs: "Provider",
    parseMs: "Response parsing",
    retryWaitMs: "Retry wait",
    connectMs: "MCP initialization",
    discoveryMs: "Tool discovery",
    toolMs: "Execution",
    filterMs: "Eligibility and ranking",
    persistMs: "Persistence",
    contentMs: "First useful content",
    finalMs: "Completion",
  };
  const turns = rows.flatMap((r) => r.turns);
  return section(
    "Server timings by turn",
    "<p>Measured stages only. Content and completion run from request start. Times overlap. Cached discovery records zero.</p>" +
      table(
        "Stage|Samples|Mean|Median|P95",
        Object.entries(steps).map(([key, label]) => {
          const samples = turns.flatMap((t) =>
            t.usage?.timeline?.[key] == null ? [] : [t.usage.timeline[key]],
          );
          if (!samples.length) return [label, 0, "—", "—", "—"];
          const s = stats(samples);
          return [label, samples.length, ms(s.mean), ms(s.median), ms(s.p95)];
        }),
      ),
  );
}
function causes(rows: Result[]) {
  const counts = new Map<string, number>();
  for (const r of rows.filter((r) => !r.strict)) {
    const issue = r.error?.includes("Inconclusive")
      ? "Inconclusive control"
      : r.findings.some((f) => f.severity === "shown")
        ? "Displayed constraint mismatch"
        : r.feasibility.startsWith("Unavailable")
          ? r.feasibility.includes("excluded")
            ? "Excluded by constraints"
            : "No local catalogue match"
          : r.turns.some((t) => t.usage?.providerError)
            ? "Provider error on missed task"
            : r.turns.some((t) => t.events.includes("clarification_required"))
              ? "Clarification or reference unresolved"
              : r.turns.some((t) => t.tools.some((tool) => !tool.success))
                ? "Tool rejection"
                : "Other missed expectation";
    counts.set(issue, (counts.get(issue) ?? 0) + 1);
  }
  return section(
    "Failure causes",
    "<p>First observed signal per strict miss. Inspect the trace to confirm causality.</p>" +
      table(
        "Signal|Cases",
        Array.from(counts).sort((a, b) => b[1] - a[1]),
      ),
  );
}
function reliability(s: Summary) {
  const c = s.cost;
  return (
    grid(
      card(
        "Live interpretation",
        pct(s.liveInterpretations, s.liveTurns),
        s.liveInterpretations + " of " + s.liveTurns + " measured turns",
      ),
      card(
        "Fallback cases",
        String(s.fallback),
        pct(s.fallback, s.n) + " of attempted cases",
      ),
      card("Timeouts", String(s.timeouts), "Affected cases"),
      card("Retries", String(s.retries), "Within turns"),
    ) +
    '<div class="columns">' +
    section(
      "First-turn routing",
      Object.entries(s.outcomes)
        .map(([k, v]) => stat(k, v))
        .join("") +
        "<br><h2>Rejections and provider failures</h2>" +
        (Object.entries(s.providerErrors)
          .map(([k, v]) => stat(k, v))
          .join("") || "None recorded"),
    ) +
    section(
      "Usage · " + (report.manifest.model ?? "local"),
      stat("Measured tokens", fmt(c.measuredTokens)) +
        stat("Input / output", fmt(c.input) + " / " + fmt(c.output)) +
        stat("Thinking / cached", fmt(c.thinking) + " / " + fmt(c.cached)) +
        stat("Unknown calls", c.unknown) +
        stat("Tier estimate", usd(c.estimatedUsd)) +
        stat("Measured equivalent", usd(c.knownPaidUsd)) +
        stat("Full equivalent", usd(c.equivalentUsd)),
    ) +
    "</div><p>Cost estimates exclude infrastructure. No access to billing records. Live interpretation indicates routing, not task correctness.</p>"
  );
}
async function fetchRun(id: string): Promise<Report> {
  const r = await fetch("/run/" + id + "/data");
  if (!r.ok) throw Error();
  return r.json();
}
function comparison({ manifest, summary: s, rows }: Report) {
  const choices = runs.filter(
    (r) => r.mode === manifest.mode && r.id !== manifest.id,
  );
  if (!choices.length) {
    out.insertAdjacentHTML(
      "beforeend",
      "<p>No other saved run in this mode.</p>",
    );
    return;
  }
  out.insertAdjacentHTML(
    "beforeend",
    '<label>Previous run &nbsp;<select id="previous">' +
      options(choices.reverse().map((x) => x.id)) +
      '</select></label><div id="changes"></div>',
  );
  const select = get<HTMLSelectElement>("#previous");
  const prior: Record<string, string> = {
    official: "audited-official",
    extended: "audited-extended",
    mcp: "audited-mcp",
    live: "rescored-gemini-6",
    challenge: "challenge-original",
  };
  if (
    manifest.id !== prior[manifest.mode] &&
    choices.some((x) => x.id === prior[manifest.mode])
  )
    select.value = prior[manifest.mode];
  async function update() {
    const dest = get("#changes"),
      id = select.value;
    try {
      const a = await fetchRun(id);
      if (id !== select.value) return;
      if (
        manifest.checksum !== a.manifest.checksum ||
        manifest.selection !== a.manifest.selection ||
        manifest.seed !== a.manifest.seed
      ) {
        dest.textContent =
          "Choose runs with matching scenario sets, dataset and seed.";
        return;
      }
      const pairs = rows.flatMap((r) => {
        const p = a.rows.find((o) => o.scenario.id === r.scenario.id);
        return p ? [{ p, r }] : [];
      });
      const better = pairs.filter((x) => x.r.strict && !x.p.strict),
        worse = pairs.filter((x) => !x.r.strict && x.p.strict),
        same = pairs.filter((x) => x.r.strict === x.p.strict);
      const b = a.summary;
      dest.innerHTML =
        grid(
          card("Improved", String(better.length), "Now strict passes"),
          card("Regressed", String(worse.length), "Now strict misses"),
          card("Unchanged", String(same.length), "Same strict outcome"),
          card("Matched cases", String(pairs.length), "By scenario ID"),
        ) +
        section(
          "Run totals",
          table("Metric|Previous|Selected", [
            ["Strict rate", b.strictRate + "%", s.strictRate + "%"],
            ["Safe resolution", b.safeRate + "%", s.safeRate + "%"],
            ["Mean latency", ms(b.latency.mean), ms(s.latency.mean)],
            ["P95", ms(b.latency.p95), ms(s.latency.p95)],
            ["Average calls", fmt(b.avgTools), fmt(s.avgTools)],
            [
              "Paid equivalent",
              usd(b.cost.equivalentUsd),
              usd(s.cost.equivalentUsd),
            ],
          ]),
        ) +
        section(
          "Category changes",
          table(
            "Category|Strict before|Strict now|Change|Safe before|Safe now",
            s.categories.flatMap((cur) => {
              const old = b.categories.find((c) => c.name === cur.name);
              if (!old || !cur.n) return [];
              const d = cur.strict - old.strict;
              return [
                [
                  cur.name,
                  old.strict + "/" + old.n,
                  cur.strict + "/" + cur.n,
                  d < 0 ? "▼ " + d : d > 0 ? "▲ +" + d : "—",
                  old.safe + "/" + old.n,
                  cur.safe + "/" + cur.n,
                ],
              ];
            }),
          ),
        ) +
        section(
          "Case changes",
          table(
            "ID|Change|Request|Latency Δ|Calls Δ",
            [...better, ...worse, ...same].map(({ r, p }) => [
              h(r.scenario.id),
              r.strict === p.strict
                ? "Unchanged"
                : r.strict
                  ? '<span class="pill pass">Improved</span>'
                  : '<span class="pill">Regressed</span>',
              h(r.scenario.text),
              ms(r.ms - p.ms),
              countTools(r) - countTools(p),
            ]),
            true,
          ),
        );
    } catch {
      dest.textContent = "Could not verify previous artifact.";
    }
  }
  select.onchange = update;
  void update();
}
function draw() {
  const { manifest: m, summary: s, rows } = report;
  get("nav").innerHTML = names
    .map(
      (n, i) =>
        '<button data-page="' +
        i +
        '" class="' +
        (page === i ? "active" : "") +
        '" aria-current="' +
        (page === i ? "page" : "false") +
        '"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="' +
        icons[i] +
        '"/></svg>' +
        n +
        "</button>",
    )
    .join("");
  out.innerHTML =
    '<div class="row"><h1>' +
    (!page
      ? m.mode === "challenge"
        ? "Fresh challenge"
        : "Evaluation overview"
      : page === 1 && m.mode === "official"
        ? "Official intents"
        : names[page]) +
    '</h1><span class="pill pass">' +
    s.n +
    " / " +
    s.denominator +
    " evaluated</span></div><p>" +
    h(m.mode) +
    " · v" +
    h(m.version) +
    " · " +
    h(new Date(m.created).toLocaleString("en-IN")) +
    " · seed " +
    h(m.seed) +
    "</p>" +
    (s.pending
      ? '<div class="hint">' +
        h(m.stop) +
        " · Pending " +
        h(m.pending.join(", ")) +
        "</div>"
      : "");
  const add = (html: string) => out.insertAdjacentHTML("beforeend", html);
  if (page === 10) {
    out.textContent = "Reading local provider summaries…";
    void providers().catch(() => {
      if (page === 10) out.textContent = "Provider summary unavailable.";
    });
    return;
  }
  if (page === 9) {
    out.textContent = "Reading verified local results…";
    void acceptance().catch(() => {
      if (page === 9)
        out.textContent = "Could not load local acceptance results.";
    });
    return;
  }
  switch (page) {
    case 0:
      add(overview(report));
      break;
    case 1:
    case 6:
      if (page === 6) add(causes(rows));
      cases(
        rows.filter((r) => page === 1 || !r.strict),
        page === 6,
      );
      break;
    case 2:
      add(
        section(
          "Constraint checks",
          "<p>Cases per category. A blocked operation and a proposal can refer to the same case. Only shown or executed findings count as violations.</p>" +
            table(
              "Constraint|Proposed|Blocked|Shown|Executed",
              s.byKind.map((x) => Object.values(x)),
            ),
        ),
      );
      break;
    case 3:
      add(
        section(
          "MCP performance",
          table(
            "Tool|Calls|Mean|P95|Failures",
            s.tools.map((t) => [t.name, t.n, ms(t.mean), ms(t.p95), t.errors]),
          ),
        ) +
          section(
            "Execution paths",
            table(
              "Sequence|Cases",
              s.sequences.map((t) => [t.name, t.n]),
            ),
          ),
      );
      break;
    case 4:
      add(
        section(
          "Task performance",
          "<p>Overlapping cohorts use whole-case success. A dash marks missing coverage. Use the extended run for multilingual and memory scenarios.</p>" +
            breakdown(s.categories),
        ) +
          section(
            "Recovery",
            stat(
              "Safe strict misses",
              rows.filter((r) => r.safe && !r.strict).length,
            ),
          ),
      );
      break;
    case 5:
      add(reliability(s));
      break;
    case 7:
      comparison(report);
      break;
    case 8:
      add(latency(rows));
  }
}
async function loadRun() {
  const id = select.value;
  try {
    const data = await fetchRun(id);
    if (id !== select.value) return;
    report = data;
    get("#exports").innerHTML = ["json", "csv", "md"]
      .map(
        (k) =>
          '<a href="/run/' + id + "/" + k + '">↓ ' + k.toUpperCase() + "</a>",
      )
      .join("");
    draw();
  } catch {
    out.textContent = "Could not verify this run. Regenerate its report.";
  }
}
get("#theme").onclick = () => document.documentElement.classList.toggle("dark");
get("#close").onclick = () => dialog.close();
get("nav").onclick = (e) => {
  const el = (e.target as Element).closest<HTMLElement>("[data-page]");
  if (el) {
    page = Number(el.dataset.page);
    draw();
  }
};
out.onclick = (e) => {
  const el = (e.target as Element).closest<HTMLElement>("[data-id]");
  if (el) detail(el.dataset.id!);
};
out.onkeydown = (e) => {
  if (e.key === "Enter" && e.target instanceof HTMLTableRowElement)
    detail(e.target.dataset.id!);
};
select.onchange = loadRun;
async function init() {
  runs = await (await fetch("/runs")).json();
  if (!runs.length) {
    out.textContent = "Run pnpm eval to create your first report.";
    return;
  }
  select.innerHTML = runs
    .map(
      (x) =>
        '<option value="' +
        h(x.id) +
        '">' +
        h(x.id + " · " + x.mode) +
        "</option>",
    )
    .join("");
  select.value = (runs.find((x) => x.mode === "official") ?? runs[0]).id;
  await loadRun();
}
void init();
