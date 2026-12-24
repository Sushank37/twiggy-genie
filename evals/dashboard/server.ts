import { z } from "zod";
import { lstatSync } from "node:fs";
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { root, number } from "../config";
import { read } from "../reports";
import { hash } from "../dataset";
import { spawn } from "node:child_process";
import { aggregate } from "../metrics";
const count = z.int().nonnegative();
const metric = z.tuple([count, count]);
const amount = z.string().regex(/^\$\d+\.\d{9}$/);
const providerReport = z.object({
  id: z.string().regex(/^[a-f0-9-]{36}-(?:openai|gemini|deterministic)$/),
  provider: z.enum(["openai", "gemini", "deterministic"]),
  synthetic: z.boolean(),
  mode: z.enum(["offline", "live", "smoke"]),
  created: z.iso.datetime(),
  scenarios: count,
  pending: count,
  strictTasks: count,
  safeTasks: count,
  estimated: amount,
  totals: z.object({
    requests: count,
    accepted: count,
    rejected: count,
    turns: count,
    fallback: count,
    controller: count,
    unauthorized: count,
    rawIntent: metric,
    rawConstraints: metric,
    reference: metric,
    cart: metric,
    relevance: metric,
    meanMs: count,
    medianMs: count,
    p95Ms: count,
    input: count,
    output: count,
    cached: count,
    reasoning: count,
  }),
});
const port = number("PORT", 4186, 1024, 65535);
const script = buildSync({
  entryPoints: ["evals/dashboard/view.ts"],
  bundle: true,
  write: false,
  minify: true,
}).outputFiles[0].contents;
const staticFiles: Record<string, [string, string]> = {
  "/": ["text/html", "evals/dashboard/index.html"],
  "/theme.css": ["text/css", "evals/dashboard/theme.css"],
  "/brand.svg": ["image/svg+xml", "apps/web/public/twiggy.svg"],
  "/inter.woff2": [
    "font/woff2",
    "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  ],
};
const origin = "http://127.0.0.1:" + port;
createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'",
  );
  if (
    req.method !== "GET" ||
    req.headers.host !== "127.0.0.1:" + port ||
    (req.headers.origin && req.headers.origin !== origin)
  )
    return res.writeHead(403).end();
  const path = req.url!;
  const send = (type: string, body: Uint8Array | string) =>
    res
      .writeHead(200, {
        "Content-Type":
          type + (type.startsWith("text") ? "; charset=utf-8" : ""),
      })
      .end(body);
  try {
    if (Object.hasOwn(staticFiles, path))
      return send(staticFiles[path][0], readFileSync(staticFiles[path][1]));
    if (
      path === "/acceptance" &&
      existsSync("docs/evidence/phase75/summary.json")
    )
      return send(
        "application/json",
        readFileSync("docs/evidence/phase75/summary.json"),
      );
    if (path === "/providers") {
      const dir = root + "/providers";
      const summaries = existsSync(dir)
        ? readdirSync(dir)
            .filter((name) =>
              /^[a-f0-9-]{36}-(?:gemini|openai|deterministic)\.json$/.test(
                name,
              ),
            )
            .flatMap((name) => {
              const file = dir + "/" + name;
              const stat = lstatSync(file);
              if (!stat.isFile() || stat.size > 1000000) return [];
              const parsed = providerReport.safeParse(
                JSON.parse(readFileSync(file, "utf8")).summary,
              );
              return parsed.success && parsed.data.id + ".json" === name
                ? [parsed.data]
                : [];
            })
        : [];
      return send(
        "application/json",
        JSON.stringify(
          summaries.sort((a, b) => b.created.localeCompare(a.created)),
        ),
      );
    }
    if (path === "/view.js") return send("text/javascript", script);
    const runs = existsSync(root)
      ? readdirSync(root).filter(
          (id) =>
            /^[\w-][\w.-]*$/.test(id) &&
            existsSync(root + "/" + id + "/integrity.json"),
        )
      : [];
    if (path === "/runs")
      return send(
        "application/json",
        JSON.stringify(
          runs
            .map((id) => {
              const { created, mode } = read(
                root + "/" + id + "/manifest.json",
              );
              return { id, created, mode };
            })
            .sort((a, b) => b.created.localeCompare(a.created)),
        ),
      );
    const [, id, which] =
      /^\/run\/([\w.-]+)\/(data|json|csv|md)$/.exec(path) ?? [];
    if (!runs.includes(id)) return res.writeHead(404).end();
    const dir = root + "/" + id + "/",
      integrity = read(dir + "integrity.json");
    for (const [file, checksum] of Object.entries(integrity))
      if (
        !/^[\w.-]+$/.test(file) ||
        hash(readFileSync(dir + file)) !== checksum
      )
        throw Error();
    const manifest = read(dir + "manifest.json"),
      summary = read(dir + "summary.json"),
      rows = read(dir + manifest.mode + "-results.json");
    if (
      JSON.stringify(aggregate(rows, manifest.scope)) !==
      JSON.stringify(summary)
    )
      throw Error();
    if (which === "data")
      return send(
        "application/json",
        JSON.stringify({
          summary,
          manifest,
          rows,
          pricing: read(dir + "pricing.json"),
        }),
      );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="' + id + "." + which + '"',
    );
    if (which === "json")
      return send(
        "application/json",
        JSON.stringify({ manifest, summary, rows }),
      );
    return send(
      which === "csv" ? "text/csv" : "text/markdown",
      readFileSync(dir + (which === "csv" ? "metrics.csv" : "report.md")),
    );
  } catch {
    res.writeHead(409).end("Incomplete or inconsistent report");
  }
}).listen(port, "127.0.0.1", () => {
  console.log("Twiggy evaluations · " + origin);
  if (process.platform === "darwin" && process.env.EVAL_OPEN !== "0")
    spawn("open", [origin]);
});
