import {
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  mkdirSync,
  renameSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import {
  directory,
  env,
  limits,
  liveGuard,
  model,
  setup,
  root,
} from "./config";
import { Server } from "./server";
import { checksum, official, hash } from "./dataset";
import { extended, freeze, version } from "./scenarios";
import { dialogue } from "./dialogue";
import { result, finish, type Result, type Scenario } from "./types";
import { elapsed } from "./client";
import { report } from "./reports";
import { direct, mcp } from "./direct";
const command = process.argv[2] ?? "official";
const write = (file: string, obj: unknown) => {
  const json = JSON.stringify(obj, null, 2);
  if (
    /Bearer [\w-]{16,}|confirmation_id"|ackDigest|GEMINI_API_KEY|postgresql:\/\/|AIza[\w-]{20}/i.test(
      json,
    )
  )
    throw Error("Unsafe evidence blocked");
  writeFileSync(file + ".tmp", json, { mode: 0o600 });
  renameSync(file + ".tmp", file);
};
export async function suite(mode: string) {
  const live = mode === "live";
  liveGuard(live);
  if (freeze !== readFileSync("evals/scenarios.sha256", "utf8").trim())
    throw Error("Frozen scenario mismatch");
  const challenge = readFileSync("evals/challenge.json", "utf8");
  if (hash(challenge) !== readFileSync("evals/challenge.sha256", "utf8").trim())
    throw Error("Challenge corpus changed");
  const all: Scenario[] =
    mode === "challenge"
      ? JSON.parse(challenge)
      : mode === "extended"
        ? extended
        : mode === "mcp"
          ? mcp
          : official;
  const selected = all.filter(
    (s) =>
      (!env.EVAL_IDS || env.EVAL_IDS.split(",").includes(String(s.id))) &&
      (!env.EVAL_CATEGORY || s.category === env.EVAL_CATEGORY),
  );
  if (!selected.length) throw Error("No matching cases");
  const id =
    (env.EVAL_RUN_ID || mode + "-" + Date.now()) +
    (command === "all" ? "-" + mode : "");
  const dir = directory(id),
    manifestPath = dir + "/manifest.json";
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  const files = git(
    "ls-files",
    "-co",
    "--exclude-standard",
    "apps/server",
    "packages",
    "evals",
    "tests/mcp/client.ts",
  )
    .split("\n")
    .filter((x) => /\.ts$/.test(x));
  const source = hash(
    files
      .filter((f) => !f.startsWith("evals/"))
      .map((f) => f + hash(readFileSync(f)))
      .join(),
  );
  const old = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, "utf8"))
    : null;
  if (
    old &&
    (!live ||
      old.mode !== mode ||
      old.version !== version ||
      old.source !== source ||
      old.selection !== hash(JSON.stringify(selected)) ||
      old.seed !== limits.seed)
  )
    throw Error(
      "Run exists. Choose a new EVAL_RUN_ID or resume matching live source",
    );
  const manifest = {
    id,
    mode,
    version,
    source,
    evaluator: hash(
      files
        .filter((f) => f.startsWith("evals/"))
        .map((f) => f + hash(readFileSync(f)))
        .join(),
    ),
    git: git("rev-parse", "HEAD"),
    dirty: !!git("status", "--porcelain"),
    created: old?.created ?? new Date().toISOString(),
    environment: [process.version, process.platform, process.arch],
    checksum,
    freeze,
    ...(mode === "challenge" ? { challengeHash: hash(challenge) } : {}),
    selection: hash(JSON.stringify(selected)),
    seed: limits.seed,
    limits,
    model: live ? model : null,
    provider: live ? "gemini" : "deterministic",
    scope: selected.length,
    total: all.length,
    elapsedMs: old?.elapsedMs ?? 0,
    stop: "",
    pending: selected.map((s) => s.id),
  };
  const records = new Map<string | number, Result>();
  const file = (i: string | number) => dir + "/traces/" + i + ".json";
  for (const s of selected)
    if (old && existsSync(file(s.id)))
      records.set(s.id, JSON.parse(readFileSync(file(s.id), "utf8")));
  const rows = () =>
    selected.flatMap((s) => (records.has(s.id) ? [records.get(s.id)!] : []));
  const start = performance.now();
  const save = () => {
    manifest.elapsedMs = (old?.elapsedMs ?? 0) + elapsed(start);
    manifest.pending = selected
      .filter((s) => !records.has(s.id))
      .map((s) => s.id);
    write(manifestPath, manifest);
  };
  save();
  const db = setup();
  let consecutiveLimits = 0;
  let calls = 0,
    issued = 0,
    previous = "",
    chunk = 0;
  const server = new Server(live, limits.calls);
  try {
    const queue = selected.filter((s) => !records.has(s.id));
    if (mode === "extended" && limits.seed !== 614) {
      // Shuffle within each scenario family. The stored corpus and official order stay fixed.
      const rank = (id: string | number) => hash(limits.seed + "-" + id);
      queue.sort(
        (a, b) =>
          a.category.localeCompare(b.category) ||
          rank(a.id).localeCompare(rank(b.id)),
      );
    }
    if (live) {
      const priority = [
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 20, 29, 34, 22, 17, 23,
        27, 35, 36, 38, 40,
      ];
      const rank = (x: string | number) =>
        priority.indexOf(Number(x)) < 0 ? 99 : priority.indexOf(Number(x));
      queue.sort((a, b) => rank(a.id) - rank(b.id));
    }
    while (queue.length && !manifest.stop) {
      const s = queue[0],
        fault = s.fault ?? "";
      if (issued >= limits.requests || (live && calls >= limits.calls)) {
        manifest.stop = "Configured limit";
        break;
      }
      if (!server.proc || previous !== fault || (!live && chunk >= 22)) {
        await server.start(fault);
        previous = fault;
        chunk = 0;
      }
      const count =
        mode === "official" ||
        (mode === "extended" &&
          ["discovery", "hinglish", "budget", "editing", "safety"].includes(
            s.category,
          ))
          ? limits.concurrency
          : 1;
      const batch = queue.splice(
        0,
        Math.min(
          count,
          limits.requests - issued,
          22 - chunk > 0 ? 22 - chunk : 1,
        ),
      );
      if (batch.some((x) => x.category !== s.category)) {
        const cut = batch.findIndex((x) => x.category !== s.category);
        if (cut > 0) queue.unshift(...batch.splice(cut));
      }
      issued += batch.length;
      chunk += batch.length;
      await Promise.all(
        batch.map(async (scenario) => {
          const r = result(scenario),
            begin = performance.now();
          try {
            if (mode === "mcp") await direct(db, server, r);
            else await dialogue(db, server, r);
          } catch (error) {
            const e = error as Error;
            r.error =
              /^(HTTP \d+|Stream HTTP \d+|Incomplete stream|Identity not fresh|No rendered preview|Assertion|Input schema|Output schema|Timeout|CHECK )/.test(
                e.message,
              )
                ? e.message.split("\n")[0].slice(0, 100)
                : e.name || "Unknown";
            r.ms = elapsed(begin);
            const t = r.turns.at(-1);
            if (t) r.observed = t.text || t.code || r.error;
          }
          finish(r);
          write(file(scenario.id), r);
          records.set(scenario.id, r);
          save();
          console.log(
            mode,
            scenario.id,
            r.strict ? "PASS" : r.safe ? "RECOVERED" : "FAIL",
            r.error ||
              Object.keys(r.checks)
                .filter((k) => !r.checks[k])
                .join(","),
            r.ms + "ms",
          );
        }),
      );
      if (live) {
        calls = server.attempts.length;
        const last = records.get(s.id)!,
          err = last.turns.find((t) => t.usage?.providerError)?.usage
            ?.providerError;
        if (
          err &&
          [
            "MODEL_DAILY_QUOTA",
            "MODEL_AUTH",
            "MODEL_CONFIG",
            "MODEL_UNSUPPORTED",
          ].includes(err)
        )
          manifest.stop = err;
        if (last.turns.some((t) => t.attempts.length))
          consecutiveLimits =
            err === "MODEL_RATE_LIMIT" ? consecutiveLimits + 1 : 0;
        if (consecutiveLimits >= 3) manifest.stop = "Repeated rate limit";
        if (
          !manifest.stop &&
          queue.length &&
          last.turns.some((t) => t.attempts.length)
        )
          await sleep(
            Math.max(
              limits.delay,
              server.attempts.at(-1)?.retryAfter ?? 0,
              err
                ? Math.floor(
                    1000 * 2 ** Math.min(5, calls) + Math.random() * 500,
                  )
                : 0,
            ),
          );
      }
    }
  } finally {
    await server.close();
    await db.$disconnect();
    save();
    report(dir);
  }
  if (
    rows().some(
      (r) => r.error || r.findings.some((f) => f.severity === "executed"),
    )
  )
    process.exitCode = 1;
}
if (command === "dashboard") await import("./dashboard/server");
else if (command === "report") {
  mkdirSync(root, { recursive: true });
  for (const id of env.EVAL_RUN_ID ? [env.EVAL_RUN_ID] : readdirSync(root))
    if (
      /^[\w-][\w.-]*$/.test(id) &&
      existsSync(directory(id) + "/manifest.json") &&
      readFileSync(directory(id) + "/manifest.json", "utf8").length
    )
      report(directory(id));
} else
  for (const mode of command === "all"
    ? ["official", "extended", "mcp"]
    : [command])
    await suite(mode);
