import { chromium } from "@playwright/test";
import { deepStrictEqual as same, ok } from "node:assert/strict";
import { readFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { aggregate } from "../metrics";
import { read } from "../reports";
import type { Result } from "../types";
const base = "http://127.0.0.1:" + (process.env.EVAL_PORT ?? "4186");
const latest = process.env.CHECK_PHASE61 === "1";
const dir = process.env.QA_GALLERY
  ? process.env.QA_GALLERY + "/dashboard/"
  : latest
    ? "docs/evidence/phase61/"
    : "docs/evidence/phase6/";
mkdirSync(dir, { recursive: true });
const runs: { id: string; mode: string }[] = await (
  await fetch(base + "/runs")
).json();
for (const { id, mode } of runs) {
  const folder = "evals/results/" + id + "/";
  const res = await fetch(base + "/run/" + id + "/json");
  ok(res.ok, id);
  const { manifest, summary, rows } = (await res.json()) as {
    manifest: { scope: number };
    summary: ReturnType<typeof aggregate>;
    rows: Result[];
  };
  same(rows, read(folder + mode + "-results.json"));
  same(summary, aggregate(rows, manifest.scope));
  same(summary, read(folder + "summary.json"));
  same(
    readdirSync(folder + "traces").filter((x) => x.endsWith(".json")).length,
    rows.length,
  );
  for (const r of rows)
    same(r, read(folder + "traces/" + r.scenario.id + ".json"));
  for (const [ext, file] of [
    ["csv", "metrics.csv"],
    ["md", "report.md"],
  ])
    same(
      await (await fetch(base + "/run/" + id + "/" + ext)).text(),
      readFileSync(folder + file, "utf8"),
    );
  console.log("Reconciled", id, rows.length);
}
same((await fetch(base + "/runs", { method: "POST" })).status, 403);
same(
  (
    await fetch(base + "/runs", {
      headers: { Origin: "https://invalid.example" },
    })
  ).status,
  403,
);
same(
  (await fetch(base + "/run/audited-official/json", { method: "PUT" })).status,
  403,
);
if (process.env.CHECK_CONSUMER === "1") {
  for (const file of [
    "evals/results/audited-official/summary.json",
    "docs/evidence/phase75/summary.json",
    "docs/evidence/phase75/final160.json",
    "docs/evidence/phase75/dashboard.png",
  ]) {
    const path = "/@fs" + process.cwd() + "/" + file;
    const files = await fetch("http://127.0.0.1:5173" + path);
    ok(
      [403, 404].includes(files.status),
      "Vite should deny private evaluation files",
    );
  }
  for (const path of [
    "/runs",
    "/acceptance",
    "/docs/evidence/phase75/summary.json",
    "/run/audited-official/json",
    "/evals/results/audited-official/summary.json",
  ])
    same((await fetch("http://127.0.0.1:4100" + path)).status, 404);
}
const browser = await chromium.launch({
  channel: process.env.CI ? undefined : "chrome",
});
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.name));
  await p.goto(base);
  p.setDefaultTimeout(8000);
  const click = (label: string) =>
    p.getByRole("button", { name: label, exact: true }).click();
  const shot = async (name: string) => {
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: dir + name + ".png" });
  };
  const change = async (id: string) => {
    const s = read("evals/results/" + id + "/summary.json");
    await p.selectOption("#runs", id);
    await p.locator('#exports a[href="/run/' + id + '/json"]').waitFor();
    same(await p.locator(".card strong").allTextContents(), [
      s.strictRate + "%",
      s.safeRate + "%",
      String(s.violations),
      s.avgTools.toLocaleString("en-IN", { maximumFractionDigits: 3 }),
    ]);
    same(await p.locator(".bars button").count(), s.n);
    return s;
  };
  await p.locator(".bars").waitFor();
  const s = await change("audited-official");
  await shot("overview");
  await click("Cases");
  same(await p.locator("tr[data-id]").count(), 40);
  await p.selectOption("#status", "Recovered");
  same(await p.locator("tr[data-id]").count(), s.failed);
  await p.selectOption("#city", "Pune");
  await p.selectOption("#category", "order");
  await p.fill("#query", "paneer");
  same(await p.locator("tr[data-id]").count(), 1);
  await click("Failure explorer");
  same(await p.locator("tr[data-id]").count(), s.failed);
  await shot("failures");
  await p.locator('tr[data-id="5"]').click();
  await p.locator("dialog[open]").waitFor();
  ok((await p.innerText("article")).includes("asks_again_above_2000"));
  await shot("trace");
  await p.keyboard.press("Escape");
  await click("Compare runs");
  await p.selectOption("#previous", "rescored-baseline-6");
  await p.locator("#changes table").first().waitFor();
  same(await p.locator("#changes tr[data-id]").count(), 40);
  await shot("comparison");
  await click("Overview");
  await change("audited-extended");
  await click("Switch theme");
  await click("Intelligence");
  await shot("extended");
  await click("Safety");
  same(await p.locator("tbody tr").count(), 14);
  await click("Overview");
  await change("audited-mcp");
  await click("Tool performance");
  same(await p.locator("table").first().locator("tbody tr").count(), 8);
  await shot("tools");
  if (existsSync("evals/results/rescored-gemini-6/integrity.json")) {
    await click("Overview");
    await change("rescored-gemini-6");
    await click("Model reliability");
    await shot("live");
    await click("Failure explorer");
    await p.selectOption("#status", "Inconclusive");
    same(await p.locator("tr[data-id]").count(), 1);
  }
  if (latest) {
    await click("Switch theme");
    await click("Overview");
    const now = await change(
      existsSync("evals/results/validated61-extended/integrity.json")
        ? "validated61-extended"
        : "phase61-extended",
    );
    await click("Compare runs");
    await p.locator("#changes table").first().waitFor();
    same(await p.inputValue("#previous"), "audited-extended");
    same(await p.locator("#changes tr[data-id]").count(), now.n);
    ok((await p.innerText("#changes")).includes("Category changes"));
    await shot("comparison");
    await p
      .getByText("Category changes", { exact: true })
      .evaluate((el) => el.scrollIntoView());
    await shot("categories");
    await p.evaluate(() => window.scrollTo(0, 0));
    await click("Safety");
    same(await p.locator("tbody tr").count(), 14);
    await shot("safety");
    await click("Failure explorer");
    same(await p.locator("tr[data-id]").count(), now.failed);
    await shot("failures");
    await click("Overview");
    const fresh = await change("phase61-challenge");
    same(fresh.n, 60);
    await shot("challenge");
    await click("Intelligence");
    await shot("challenge-groups");
    if (existsSync("evals/results/p61-live/integrity.json")) {
      await click("Overview");
      await change("p61-live");
      await click("Model reliability");
      await shot("provider");
      await click("Latency");
      same(await p.locator("tbody tr td:first-child").allTextContents(), [
        "Authentication",
        "Conversation",
        "Turn claim",
        "Prompt assembly",
        "Provider",
        "Response parsing",
        "Retry wait",
        "MCP initialization",
        "Tool discovery",
        "Execution",
        "Eligibility and ranking",
        "Persistence",
        "First useful content",
        "Completion",
      ]);
      await shot("timing");
    }
  }
  if (process.env.QA_GALLERY) {
    await click("Acceptance");
    await p.getByRole("heading", { name: "Phase 7.5 · Acceptance" }).waitFor();
    const stored: { tables: { rows: unknown[][] }[] } = read(
      "docs/evidence/phase75/summary.json",
    );
    same(
      await p.locator("tbody tr").count(),
      stored.tables.reduce((n, t) => n + t.rows.length, 0),
    );
    await shot("acceptance");
  }
  same(errors, []);
  console.log("Dashboard and downloads verified");
} finally {
  await browser.close();
}
