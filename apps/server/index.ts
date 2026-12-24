import { together } from "./together";
import { genie } from "./genie/routes";
import { mcp } from "./mcp/transport";
import { accounts } from "./accounts";
import { shop } from "./shop";
import { Fault } from "@twiggy/commerce";
import { ZodError } from "zod";
import express, {
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import { rateLimit } from "express-rate-limit";
import { releaseOrigin, edge, frontend, readiness } from "./release";
import { profile, query } from "@twiggy/contracts";
import { discover } from "@twiggy/commerce";
import { issue, requireToken } from "./auth";
export const app = express();
app.disable("x-powered-by");
if (process.env.NODE_ENV === "production")
  edge(app, releaseOrigin(process.env));
app.get("/healthz", (_, res) =>
  res.set("Cache-Control", "no-store").json({ status: "ok" }),
);
app.get("/readyz", readiness);
const throttle = (limit: number) =>
  rateLimit({
    windowMs: 60000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED" } },
  });
app.all("/mcp", throttle(600), mcp);
app.use(
  "/api",
  (_, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  throttle(600),
);
app.post(
  "/api/eval/token",
  throttle(120),
  express.json({ limit: "4kb" }),
  async (req, res) => {
    const parsed = profile.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "INVALID_PROFILE",
          fields: parsed.error.issues.map((i) => i.path.join(".")),
        },
      });
      return;
    }
    res.json(await issue(parsed.data));
  },
);
const search: RequestHandler = async (req, res) => {
  const filters = query.safeParse(req.query);
  const id = req.params.id;
  if (
    !filters.success ||
    (id !== undefined && (typeof id !== "string" || !/^R\d{3}$/.test(id)))
  ) {
    res.status(400).json({ error: { code: "INVALID_FILTERS" } });
    return;
  }
  const result = await discover(res.locals.owner, filters.data, id);
  if (!result) {
    res.status(404).json({ error: { code: "NOT_FOUND" } });
    return;
  }
  res.json(result);
};
app.get("/api/restaurants", requireToken, search);
app.get("/api/restaurants/:id/menu", requireToken, search);
app.use("/api", express.json({ limit: "12kb" }), accounts, shop);
app.use("/api/together", requireToken, together);
app.use("/api/genie/conversations", genie);
frontend(app);
app.use((_, res) => res.status(404).json({ error: { code: "NOT_FOUND" } }));
const errors: ErrorRequestHandler = (err, _req, res, next) => {
  void next;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (err instanceof Fault) {
    res.status(err.status).json({ error: { code: err.code, ...err.details } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: err.issues.some((i) => i.path.includes("quantity"))
          ? "INVALID_QUANTITY"
          : "INVALID_INPUT",
      },
    });
    return;
  }
  if (err.code === "P2002") {
    res.status(409).json({ error: { code: "ALREADY_EXISTS" } });
    return;
  }
  if (
    ["P1001", "P1002", "P1017", "P2024"].includes(err.code ?? err.errorCode)
  ) {
    res.status(503).json({ error: { code: "DATABASE_UNAVAILABLE" } });
    return;
  }
  const status = [400, 413, 415].includes(err.status) ? err.status : 500;
  res.status(status).json({
    error: { code: status === 500 ? "INTERNAL_ERROR" : "INVALID_BODY" },
  });
};
app.use(errors);
