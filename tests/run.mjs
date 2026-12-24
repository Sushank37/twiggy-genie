import process from "node:process";
import { URL } from "node:url";
import { execFileSync } from "node:child_process";
import "dotenv/config";
const dev = new URL(process.env.DATABASE_URL);
const url = new URL(process.env.TEST_DATABASE_URL || dev.href);
if (!process.env.TEST_DATABASE_URL) url.pathname = "/twiggy_test";
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.pathname !== "/twiggy_test" ||
  dev.pathname === url.pathname
)
  throw Error("Separate local twiggy_test database required");
const judge = process.argv[2] === "judge";
if (process.argv.length > (judge ? 3 : 2))
  throw Error("Unexpected test arguments");
Object.assign(process.env, {
  DATABASE_URL: url.href,
  OPENAI_ENABLED: "false",
  TWIGGY_OFFLINE: "1",
  OPENAI_API_KEY: "",
  GEMINI_API_KEY: "",
  OPENAI_LIVE_TESTS: "false",
  PORT: "4191",
  MCP_INTERNAL_URL: "",
  GENIE_PROVIDER: "deterministic",
  SIM_STEP_MS: "5000",
});
for (const script of ["db:migrate", "db:seed"])
  execFileSync("npm", ["run", script], { stdio: "inherit" });
execFileSync(
  "vitest",
  [
    "run",
    judge ? "judge83.test.ts" : ".test.ts",
    "--no-file-parallelism",
    ...(judge ? ["--reporter=verbose"] : []),
    "--testTimeout=30000",
  ],
  { stdio: "inherit" },
);
