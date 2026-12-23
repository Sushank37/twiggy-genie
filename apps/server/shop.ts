import { Router, type Request } from "express";
import { z } from "zod";
import {
  tasteEdit,
  addition,
  change,
  dishId,
  swap,
  version,
  edit,
} from "@twiggy/contracts";
import {
  tasteProfile,
  editTaste,
  importTaste,
  cart,
  mutate,
  preview,
  place,
  orders,
  track,
  cancel,
  Fault,
} from "@twiggy/commerce";
import { db } from "@twiggy/database";
import { requireToken, resolve } from "./auth";
export const shop = Router();
shop.use(["/cart", "/orders", "/taste"], requireToken);
shop.get("/taste/suggestions", async (_, res) => {
  const p = await tasteProfile(res.locals.owner.id);
  res.json(
    p && {
      signals: p.signals.filter((s) => s.weight === "exclude"),
      pauseSuggestions: p.pauseSuggestions,
      history: { count: p.history.count, families: p.history.families },
    },
  );
});
shop.get("/taste/import", async (_, res) => {
  res.json(await importTaste(res.locals.owner.id));
});
shop.get("/taste", async (_, res) => {
  res.json(await tasteProfile(res.locals.owner.id, "review"));
});
shop.patch("/taste", async (req, res) => {
  const id = res.locals.owner.id;
  await editTaste(id, tasteEdit.parse(req.body));
  res.json(await tasteProfile(id, "review"));
});
const key = (req: Request) =>
  z
    .string()
    .regex(/^[\w.-]{1,100}$/)
    .optional()
    .parse(req.get("Idempotency-Key"));
shop.get("/cart", async (_, res) => {
  res.json(await cart(res.locals.owner.id));
});
shop.post("/cart/items", async (req, res) => {
  res.json(
    await mutate(
      res.locals.owner.id,
      { op: "add", ...addition.parse(req.body) },
      key(req),
    ),
  );
});
shop.patch("/cart/items/:dish", async (req, res) => {
  res.json(
    await mutate(
      res.locals.owner.id,
      {
        op: "set",
        dish_id: dishId.parse(req.params.dish),
        ...change.parse(req.body),
      },
      key(req),
    ),
  );
});
shop.delete("/cart/items/:dish", async (req, res) => {
  res.json(
    await mutate(
      res.locals.owner.id,
      {
        op: "remove",
        dish_id: dishId.parse(req.params.dish),
        ...version.parse(req.body ?? {}),
      },
      key(req),
    ),
  );
});
shop.delete("/cart", async (req, res) => {
  res.json(
    await mutate(
      res.locals.owner.id,
      { op: "clear", ...version.parse(req.body ?? {}) },
      key(req),
    ),
  );
});
shop.post("/cart/swap", async (req, res) => {
  res.json(
    await mutate(
      res.locals.owner.id,
      { op: "swap", ...swap.parse(req.body) },
      key(req),
    ),
  );
});
shop.post("/orders/preview", async (req, res) => {
  res.json(
    await preview(
      res.locals.owner.id,
      version.parse(req.body ?? {}).expected_cart_version,
    ),
  );
});
shop.post("/orders/place", async (req, res) => {
  if (!req.body?.confirmation_id)
    throw new Fault("CONFIRMATION_REQUIRED", {}, 400);
  const { confirmation_id } = z
    .strictObject({ confirmation_id: z.string().max(128) })
    .parse(req.body);
  res.json(await place(res.locals.owner.id, confirmation_id));
});
shop.get("/orders", async (req, res) => {
  const page = z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .default(1)
    .parse(req.query.page);
  res.json(await orders(res.locals.owner.id, (page - 1) * 50));
});
shop.get(["/orders/:id", "/orders/:id/track"], async (req, res) => {
  res.json(await track(res.locals.owner.id, z.uuid().parse(req.params.id)));
});
shop.post("/orders/:id/cancel", async (req, res) => {
  z.strictObject({}).parse(req.body ?? {});
  res.json(await cancel(res.locals.owner.id, z.uuid().parse(req.params.id)));
});
shop.post("/orders/:id/reorder", async (req, res) => {
  res.json(
    await mutate(
      res.locals.owner.id,
      {
        op: "reorder",
        orderId: z.uuid().parse(req.params.id),
        ...edit.parse(req.body ?? {}),
      },
      key(req),
    ),
  );
});
shop.get("/orders/:id/events", async (req, res) => {
  const id = z.uuid().parse(req.params.id),
    ownerId = res.locals.owner.id;
  let cursor = z.coerce
    .number()
    .int()
    .min(0)
    .max(2147483647)
    .default(0)
    .parse(req.get("Last-Event-ID") ?? req.query.after);
  if (!(await db.order.count({ where: { ownerId, id } })))
    throw new Fault("NOT_FOUND", {}, 404);
  res.set({
    "Content-Type": "text/event-stream",
    "X-Accel-Buffering": "no",
    "Cache-Control": "no-store, no-transform",
  });
  res.flushHeaders();
  let timer: NodeJS.Timeout | undefined;
  res.on("close", () => clearTimeout(timer));
  const poll = async () => {
    try {
      if (res.destroyed) return;
      if ((await resolve(req)).owner?.id !== ownerId) {
        res.end();
        return;
      }
      const events = await db.orderStatusEvent.findMany({
        where: { orderId: id, id: { gt: cursor }, order: { ownerId } },
        orderBy: { id: "asc" },
      });
      for (const event of events) {
        cursor = event.id;
        res.write(
          "id: " + cursor + "\ndata: " + JSON.stringify(event) + "\n\n",
        );
      }
      if (!events.length) res.write(": alive\n\n");
      if (!res.destroyed) timer = setTimeout(poll, 1000);
    } catch {
      res.end();
    }
  };
  await poll();
});
