import "dotenv/config";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { mkdirSync } from "node:fs";
export const env = process.env;
export function number(key: string, fallback: number, min = 0, max = 1000000) {
  const value = Number(env["EVAL_" + key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw Error("Invalid EVAL_" + key);
  return value;
}
export function database() {
  const dev = new URL(env.DATABASE_URL!);
  const url = new URL(env.EVAL_DATABASE_URL || dev.href);
  if (!env.EVAL_DATABASE_URL)
    url.pathname =
      process.argv[2] === "live" ? "/twiggy_eval_live" : "/twiggy_eval";
  if (
    !/^\/twiggy_eval(?:_\w+)?$/.test(url.pathname) ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    [
      dev.pathname,
      env.TEST_DATABASE_URL && new URL(env.TEST_DATABASE_URL).pathname,
    ].includes(url.pathname) ||
    (url.searchParams.has("schema") &&
      url.searchParams.get("schema") !== "public")
  )
    throw Error("Requires separate local twiggy_eval database");
  return url.href;
}
export function setup() {
  const url = database();
  for (const name of ["db:migrate", "db:seed"])
    execFileSync("npm", ["run", name], {
      stdio: "inherit",
      env: { ...env, DATABASE_URL: url },
    });
  return new PrismaClient({ datasourceUrl: url });
}
export const runName = (s: string) => {
  if (!/^[a-zA-Z0-9][\w.-]{0,79}$/.test(s)) throw Error("Invalid run name");
  return s;
};
export const root = "evals/results";
export function directory(id: string) {
  const path = root + "/" + runName(id);
  mkdirSync(path + "/traces", { recursive: true });
  return path;
}
export const secret = randomBytes(32).toString("hex");
export const model = "gemini-3.1-flash-lite";
export const limits = {
  requests: number("MAX_REQUESTS", 10000),
  calls: number("MAX_MODEL_CALLS", 40),
  interpretationMs: number("INTERPRETATION_MS", 4100, 500, 19000),
  delay: number("DELAY_MS", 12500, 1000),
  cost: number("MAX_COST", 0, 0, 0),
  timeout: number("TIMEOUT_MS", 45000, 1000, 180000),
  concurrency: number("CONCURRENCY", 1, 1, 6),
  seed: number("SEED", 614),
};
export function liveGuard(live: boolean) {
  if (
    live &&
    (env.EVAL_ENABLE_LIVE !== "true" ||
      env.GENIE_FREE_TIER !== "true" ||
      !env.GEMINI_API_KEY ||
      (env.GEMINI_MODEL && env.GEMINI_MODEL !== model) ||
      limits.concurrency !== 1 ||
      env.CI)
  )
    throw Error(
      "Live requires explicit free tier, key, pinned model and sequential local mode",
    );
  if (
    env.EVAL_PROVIDER &&
    env.EVAL_PROVIDER !== (live ? "gemini" : "deterministic")
  )
    throw Error("Provider must agree with command");
}
