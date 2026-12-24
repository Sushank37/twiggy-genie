import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { issue } from "./client";
import { target } from "./verify";
import { launcher } from "./launcher";
import { mkdirSync } from "node:fs";
const origin = "http://127.0.0.1:6274";
const proxy = randomBytes(32).toString("hex");
const base = target();
if (!base.startsWith("http://127.0.0.1:")) throw Error("Loopback only");
const token = await issue(base);
const server = spawn(
  process.execPath,
  ["--input-type=module", "-e", launcher],
  {
    env: {
      ...process.env,
      MCP_INSPECTOR_API_TOKEN: proxy,
      MCP_AUTO_OPEN_ENABLED: "false",
      HOST: "127.0.0.1",
      CLIENT_PORT: "6274",
      MCP_INSPECTOR_PERSIST_TOKENS: "false",
    },
    stdio: ["pipe", "pipe", "pipe"],
  },
);
server.stdin.end(
  JSON.stringify([
    "--web",
    "--transport",
    "http",
    "--server-url",
    base + "/mcp",
    "--header",
    "Authorization: Bearer " + token,
  ]),
);
let ready = false;
server.stdout.on("data", (b) => {
  if (String(b).includes("up and running")) ready = true;
});
server.stderr.resume();
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  for (let n = 0; n < 80 && !ready; n++) await wait(150);
  if (!ready) throw Error("Inspector startup failed");
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1060 },
  });
  page.setDefaultTimeout(5000);
  await page.goto(origin + "?MCP_INSPECTOR_API_TOKEN=" + proxy).catch(() => {
    throw Error("Inspector web UI unavailable");
  });

  await page.locator(".mantine-Switch-track").first().click();
  await page
    .getByText(/^Connected/)
    .first()
    .waitFor();
  await page.getByText("Tools", { exact: true }).first().click();
  await page.getByText("search_restaurants", { exact: true }).first().click();
  await page.getByRole("button", { name: "Close monitoring sidebar" }).click();
  mkdirSync("docs/evidence", { recursive: true });
  async function capture(name: string) {
    const text = await page.locator("body").innerText();
    if (
      [proxy, token, "Authorization", "Bearer "].some((x) => text.includes(x))
    )
      throw Error("Sensitive content");
    await page.screenshot({
      path: (process.env.QA_GALLERY || "docs/evidence") + "/" + name + ".png",
      animations: "disabled",
    });
  }
  await page.getByText("Tools (8)", { exact: true }).first().waitFor();
  if (await page.getByText(/ [1-9] WARNING/).count())
    throw Error("Schema portability warning");
  await page
    .getByText("INITIALIZE", { exact: true })
    .first()
    .waitFor({ state: "hidden" });
  await capture("inspector-tools");
  await page.getByRole("button", { name: "Execute Tool", exact: true }).click();
  await page.getByText("OK", { exact: true }).first().waitFor();
  await page
    .getByText(/Chaat Hub 1/)
    .first()
    .waitFor();
  await capture("inspector-search");
  console.log(
    "Inspector connected, listed tools and returned an eligible restaurant",
  );
} finally {
  server.kill();
  await browser?.close();
}
