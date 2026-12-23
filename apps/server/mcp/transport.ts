import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import type { RequestHandler } from "express";
import { authenticate } from "../auth";
import { serverFor } from "./server";
const maxRequestBodySize = 64 * 1024;
const origins = new Set(
  (process.env.MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => new URL(x).origin),
);
const local = new Set(["127.0.0.1", "localhost", "[::1]"]);
function validOrigin(value: string) {
  try {
    const u = new URL(value);
    if (process.env.NODE_ENV === "production")
      return (
        value === (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_ORIGIN)
      );
    return (
      u.origin === value &&
      (origins.has(value) ||
        (local.has(u.hostname) && ["http:", "https:"].includes(u.protocol)))
    );
  } catch {
    return false;
  }
}
export const mcp: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const origin = req.get("Origin");
  if (origin !== undefined && !validOrigin(origin)) {
    res.status(403).end();
    return;
  }
  const owner = await authenticate(req.get("authorization"));
  if (!owner) {
    res.set(
      "WWW-Authenticate",
      'Bearer realm="twiggy-mcp"' +
        (req.get("authorization") ? ', error="invalid_token"' : ""),
    );
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const handler = createMcpHandler(() => serverFor(owner), {
    legacy: "stateless",
    maxRequestBodySize,
    logger: {},
    onerror: () => {},
  });
  const timeout = setTimeout(() => {
    if (!res.headersSent) res.status(504).end();
    else res.destroy();
  }, 30000);
  res.once("close", () => {
    clearTimeout(timeout);
    void handler.close();
  });
  await toNodeHandler(handler, { maxRequestBodySize })(req, res);
};
