import { admission } from "./admission";
import { Router, type Response } from "express";
import { randomUUID } from "node:crypto";
import { setImmediate as yieldIO } from "node:timers/promises";
import { db } from "@twiggy/database";
import { z } from "zod";
import { requireToken } from "../auth";
import { clear, digest } from "./consent";
import { disclosure } from "./allergies";
import { canonicalText } from "./understanding";
import { runTurn } from "./controller";
import {
  memory,
  json,
  timeout,
  type Usage,
  type Event,
  type Profile,
} from "./state";
import { Channel } from "./mcp-client";
import { provider } from "./providers";
export const genie = Router();
if (process.env.NODE_ENV === "production")
  genie.post("/:id/messages", admission());
genie.use(
  (_req, res, next) => {
    res.locals.authStart = performance.now();
    next();
  },
  requireToken,
  (_req, res, next) => {
    res.locals.authMs = performance.now() - res.locals.authStart;
    next();
  },
);
function publicMemory(raw: unknown) {
  const m = memory.parse(raw);
  if (m.plan) delete m.plan.proposal;
  if (m.transaction?.kind === "switch")
    Reflect.deleteProperty(m.transaction, "proposal");
  return m;
}
function customerUsage<T>(usage: T): T {
  if (
    typeof usage !== "object" ||
    !usage ||
    !("attemptedProvider" in usage) ||
    usage.attemptedProvider !== "openai"
  )
    return usage;
  const result = { ...usage };
  for (const key of [
    "costUsd",
    "inputTokens",
    "outputTokens",
    "cachedTokens",
    "totalTokens",
    "reasoningTokens",
    "model",
  ])
    Reflect.deleteProperty(result, key);
  return result;
}
const id = z.uuid();
const title = z.string().trim().min(1).max(80);
const safe = (t: string) =>
  /\b(?:password|bearer|api key|access token|my address|delivery address|card number|cookie|confirmation[_ -]?(?:id|code)|api_key)\b/i.test(
    t,
  )
    ? "[private]"
    : t
        .replace(/\b(?:Bearer\s+)?[A-Za-z0-9_-]{32,}\b/gi, "[private]")
        .replace(/\S+@\S+\.\S+/g, "[private]")
        .replace(
          /\b\d+\s+[\w ]{1,50}\s+(?:street|road|lane|avenue|nagar|marg|rd|st)\b/gi,
          "[private]",
        );
const revision = z.int().min(0);
const body = z.strictObject({
  text: z.string().trim().min(1).max(700),
  revision,
  eventId: id,
  ack: id.optional(),
  voiceReview: z
    .discriminatedUnion("action", [
      z.strictObject({ action: z.literal("message") }),
      z.strictObject({
        action: z.literal("approve"),
        renderId: id,
        stage: z.union([z.literal(1), z.literal(2)]),
      }),
      z.strictObject({ action: z.literal("cancel"), orderId: id }),
    ])
    .optional(),
  source: z.enum(["typed", "button", "voice"]).default("typed"),
});
const summary = {
  id: true,
  title: true,
  revision: true,
  updatedAt: true,
} as const;
const unavailable = (
  res: Response,
  code = "CONVERSATION_NOT_FOUND",
  status = 404,
) => res.status(status).json({ error: { code } });
const free = () => ({
  OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }],
});
genie.get("/", async (_, res) => {
  res.json(
    await db.conversation.findMany({
      where: { ownerId: res.locals.owner.id },
      select: summary,
      orderBy: { updatedAt: "desc" },
    }),
  );
});
genie.post("/", async (req, res) => {
  const args = z
    .strictObject({ title: title.optional() })
    .parse(req.body ?? {});
  res.json(
    await db.conversation.create({
      data: {
        ownerId: res.locals.owner.id,
        title: args.title && safe(args.title),
      },
      select: summary,
    }),
  );
});
genie.get("/:id", async (req, res) => {
  const row = await db.conversation.findFirst({
    where: { id: id.parse(req.params.id), ownerId: res.locals.owner.id },
    select: {
      ...summary,
      memory: true,
      expiresAt: true,
      renderId: true,
      messages: { orderBy: [{ revision: "desc" }, { role: "asc" }], take: 100 },
    },
  });
  if (!row) return unavailable(res);
  res.json({
    ...row,
    memory: publicMemory(row.memory),
    messages: row.messages
      .reverse()
      .map((message) => ({ ...message, usage: customerUsage(message.usage) })),
    provider: provider().name,
  });
});
genie.patch("/:id", async (req, res) => {
  const args = z.strictObject({ title }).parse(req.body);
  const r = await db.conversation.updateMany({
    where: {
      id: id.parse(req.params.id),
      ownerId: res.locals.owner.id,
      ...free(),
    },
    data: { title: safe(args.title) },
  });
  if (!r.count) return unavailable(res);
  res.json({ ok: true });
});
genie.delete("/:id", async (req, res) => {
  const r = await db.conversation.deleteMany({
    where: {
      id: id.parse(req.params.id),
      ownerId: res.locals.owner.id,
      ...free(),
    },
  });
  if (!r.count) return unavailable(res);
  res.json({ ok: true });
});
genie.post("/:id/ack", async (req, res) => {
  const input = z.strictObject({ revision, renderId: id }).parse(req.body);
  const ack = randomUUID();
  const r = await db.conversation.updateMany({
    where: {
      id: id.parse(req.params.id),
      ownerId: res.locals.owner.id,
      ...input,
      lockedUntil: null,
      expiresAt: { gt: new Date() },
    },
    data: { ackDigest: digest(ack) },
  });
  if (!r.count) return unavailable(res, "STALE_PREVIEW", 409);
  res.json({ ack });
});
function metrics(): Usage {
  return {
    provider: "controller",
    modelMs: 0,
    firstMs: 0,
    totalMs: 0,
    tools: 0,
    mcpMs: 0,
    retries: 0,
    costUsd: null,
  };
}
genie.get("/:id/status", async (req, res) => {
  const ownerId = res.locals.owner.id;
  const r = await db.conversation.findFirst({
    where: { id: id.parse(req.params.id), ownerId },
    select: { memory: true },
  });
  const order = r && memory.parse(r.memory).order;
  if (!order) return unavailable(res);
  const channel = new Channel(
    ownerId,
    req.socket.localPort!,
    AbortSignal.timeout(timeout()),
    () => {},
    metrics(),
  );
  try {
    res.json(await channel.call("track_order", { order_id: order }));
  } catch {
    unavailable(res, "TRACKING_UNAVAILABLE", 503);
  } finally {
    await channel.close();
  }
});
genie.post("/:id/messages", async (req, res) => {
  const started = performance.now();
  const user: Profile = res.locals.owner;
  const where = { id: id.parse(req.params.id), ownerId: user.id };
  const input = body.parse(req.body);
  const sanitized = safe(input.text);
  // Preserve only canonical exclusions when a mixed message is redacted.
  // No private text goes into conversation memory or the provider request.
  const redactedDisclosure =
    sanitized === input.text
      ? undefined
      : disclosure(canonicalText(input.text));
  input.text = sanitized;
  const row = await db.conversation.findFirst({ where });
  if (!row) return unavailable(res);
  if (input.revision !== row.revision)
    return unavailable(res, "STALE_CONVERSATION", 409);
  const loaded = performance.now();
  const next = row.revision + 1;
  // Claim the revision and consume the previous render grant before any HTTP side effect.
  const claimed = await db.$transaction(async (tx) => {
    const changed = await tx.conversation.updateMany({
      where: {
        ...where,
        revision: input.revision,
        ackDigest: row.ackDigest,
        ...free(),
      },
      data: {
        revision: next,
        ...clear,
        lockedUntil: new Date(Date.now() + timeout() + 15000),
      },
    });
    if (!changed.count) return false;
    await tx.genieMessage.create({
      data: {
        id: input.eventId,
        conversationId: row.id,
        revision: next,
        role: "user",
        content: input.text,
      },
    });
    return true;
  });
  if (!claimed) return unavailable(res, "STALE_CONVERSATION", 409);
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });
  const signal = AbortSignal.any([
    abort.signal,
    AbortSignal.timeout(timeout()),
  ]);
  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
    "Cache-Control": "private, no-store, no-transform",
  });
  res.flushHeaders();
  const events: Event[] = [];
  const usage = metrics();
  const timing = (usage.timeline = {} as Record<string, number>);
  timing.queueMs = res.locals.queueMs ?? 0;
  timing.authMs = res.locals.authMs;
  timing.loadMs = loaded - started;
  timing.claimMs = performance.now() - loaded;
  let sequence = 0;
  const send = (event: Event) => {
    if (event.type === "assistant_delta" && event.data.text.trim())
      timing.contentMs ??= performance.now() - started;
    if (!usage.firstMs && event.type !== "message_started")
      usage.firstMs = Math.ceil(performance.now() - started);
    if (
      ![
        "assistant_delta",
        "message_completed",
        "message_started",
        "tool_started",
      ].includes(event.type)
    )
      events.push(event);
    if (!res.destroyed)
      res.write(
        "id: " +
          next +
          "-" +
          ++sequence +
          "\nevent: " +
          event.type +
          "\ndata: " +
          JSON.stringify(event.data) +
          "\n\n",
      );
  };
  const engine = req.app.locals.languageProvider ?? provider();
  send({
    type: "message_started",
    data: { revision: next, provider: engine.name },
  });
  const channel = new Channel(
    user.id,
    req.socket.localPort!,
    signal,
    send,
    usage,
  );
  try {
    const m = memory.parse(row.memory);
    const result = await runTurn(
      row,
      user,
      m,
      { ...input, redactedDisclosure },
      channel,
      engine,
      usage,
      send,
      signal,
    );
    const rendering = performance.now();
    for (const text of result.text.match(
      /[\s\S]{1,32}(?:\s|$)|[\s\S]{1,32}/g,
    ) ?? []) {
      send({ type: "assistant_delta", data: { text } });
      await yieldIO();
    }
    timing.responseMs = performance.now() - rendering;
    const interrupted = signal.aborted && !!result.pending;
    if (interrupted) {
      delete m.stage;
      m.state = "RECOVERABLE_ERROR";
    }
    const saveStarted = performance.now();
    usage.totalMs = Math.ceil(performance.now() - started);
    await db.$transaction(async (tx) => {
      const done = await tx.conversation.updateMany({
        where: { ...where, revision: next },
        data: {
          lockedUntil: null,
          memory: json(memory.parse(m)),
          ...(!interrupted ? result.pending : clear),
          ...(row.title === "New conversation"
            ? { title: input.text.slice(0, 55) }
            : {}),
        },
      });
      if (!done.count) throw Error("Lease expired");
      await tx.genieMessage.create({
        data: {
          conversationId: row.id,
          role: "assistant",
          content: result.text,
          revision: next,
          usage: json(usage),
          events: json(events),
        },
      });
    });
    timing.persistMs = performance.now() - saveStarted;
    timing.finalMs =
      performance.now() - started + timing.authMs + timing.queueMs;
    usage.totalMs = Math.ceil(timing.finalMs);
    send({
      type: "message_completed",
      data: { revision: next, state: m.state, usage: customerUsage(usage) },
    });
  } catch {
    await db.conversation
      .updateMany({
        where: { ...where, revision: next },
        data: { lockedUntil: null, ...clear },
      })
      .catch(() => {
        /* Bounded lease expires even if storage is offline. */
      });
    send({ type: "error", data: { code: "TURN_INTERRUPTED" } });
  } finally {
    res.end();
    await channel.close().catch(() => {});
  }
});
