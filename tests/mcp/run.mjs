import process from "node:process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { URL } from "node:url";
import "dotenv/config";
const entry =
  process.argv[2] === "web"
    ? "web"
    : process.argv[2] === "inspector"
      ? "inspector"
      : "check";
let server;
try {
  if (!process.env.MCP_BASE_URL) {
    const url = new URL(
      process.env.TEST_DATABASE_URL || process.env.DATABASE_URL,
    );
    if (!process.env.TEST_DATABASE_URL) url.pathname = "/twiggy_test";
    if (
      url.pathname !== "/twiggy_test" ||
      new URL(process.env.DATABASE_URL).pathname === url.pathname
    )
      throw Error("Need separate twiggy_test");
    server = spawn(
      process.execPath,
      ["--import", "tsx", "apps/server/main.ts"],
      {
        env: {
          ...process.env,
          DATABASE_URL: url.href,
          PORT: "0",
          SIM_STEP_MS: "60000",
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    const [line] = await once(server.stdout, "data", {
      signal: globalThis.AbortSignal.timeout(20000),
    });
    const base = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (!base) throw Error("Test listener failed");
    process.env.MCP_BASE_URL = base;
  }
  delete process.env.DATABASE_URL;
  delete process.env.TEST_DATABASE_URL;
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "tests/mcp/" + entry + ".ts"],
    { stdio: "inherit" },
  );
  const [code] = await once(child, "exit");
  process.exitCode = code ?? 1;
} finally {
  server?.kill();
}
