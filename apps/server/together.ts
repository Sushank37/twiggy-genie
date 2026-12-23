import { adjustment, amount as numeral } from "./genie/phrases";
import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { db } from "@twiggy/database";
import {
  config,
  command,
  nickname,
  toolFor,
  money,
  type Action,
  type Outcome,
  type Preferences,
} from "@twiggy/contracts";
import {
  createTable,
  joinTable,
  tables,
  snapshot,
  changeTable,
  Fault,
  type Room,
} from "@twiggy/commerce";
import { resolve } from "./auth";
import { Channel } from "./genie/mcp-client";
import { canonicalText } from "./genie/understanding";
import { disclosure } from "./genie/allergies";
export const together = Router();
// Process-local invalidation only. No identity or room contents travel on
// this channel. Every emission still authenticates and reads membership.
const watchers = new Map<string, Set<() => void>>();
function wakeGroup(group: string) {
  watchers.get(group)?.forEach((wake) => wake());
}
const guard = rateLimit({
  windowMs: 60000,
  limit: 60,
  legacyHeaders: false,
  standardHeaders: "draft-7",
  message: { error: { code: "RATE_LIMITED" } },
});
const id = (req: Request) => z.uuid().parse(req.params.id);
const owner = (res: Response): string => res.locals.owner.id;
together.get("/", async (_, res) => {
  res.json(await tables(owner(res)));
});
together.post("/", guard, async (req, res) => {
  const data = z.strictObject({ name: nickname, config }).parse(req.body);
  res.json(
    await createTable(
      owner(res),
      data.name,
      data.config,
      z.string().min(8).max(128).optional().parse(req.get("Idempotency-Key")),
    ),
  );
});
// Planning only. A separate reviewed create command remains mandatory.
together.post("/draft", guard, (req, res) => {
  const { text } = z
    .strictObject({ text: z.string().max(700) })
    .parse(req.body);
  const { timing, question, cutoff, urgent } = interpretTime(text);
  res.json({
    meal: [timing.occasion, timing.meal].filter(Boolean).join(" "),
    deadline: cutoff,
    fast: urgent,
    question,
  });
});
together.post("/join", guard, async (req, res) => {
  const { name, code } = z
    .strictObject({ name: nickname, code: z.string().regex(/^[\w-]{43}$/) })
    .parse(req.body);
  res.json(await joinTable(owner(res), name, code));
});
together.get("/:id", async (req, res) => {
  res.json(await snapshot(id(req), owner(res)));
});
together.get("/:id/events", async (req, res) => {
  const groupId = id(req),
    ownerId = owner(res);
  const where = { groupId, ownerId, departed: null };
  const inspect = () =>
    db.groupSeat.findFirst({
      where,
      select: {
        group: {
          select: {
            version: true,
            expires: true,
            order: { select: { status: true } },
            seats: {
              where: { departed: null },
              select: {
                id: true,
                seen: true,
                owner: { select: { revision: true } },
              },
              orderBy: { id: "asc" },
            },
          },
        },
      },
    });
  if (!(await inspect())) throw new Fault("GROUP_UNAVAILABLE", {}, 403);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  let last = "",
    beat = 0,
    timer: ReturnType<typeof setTimeout> | undefined,
    closed = false;
  let running = false,
    queued = false;
  function wake() {
    if (closed) return;
    if (running) {
      queued = true;
      return;
    }
    clearTimeout(timer);
    void poll();
  }
  const groupListeners = watchers.get(groupId) ?? new Set<() => void>();
  groupListeners.add(wake);
  watchers.set(groupId, groupListeners);
  res.on("close", () => {
    groupListeners.delete(wake);
    if (!groupListeners.size) watchers.delete(groupId);
    closed = true;
    clearTimeout(timer);
  });
  async function poll() {
    running = true;
    let interval = 650;
    try {
      if (closed) return;
      if ((await resolve(req)).owner?.id !== ownerId) {
        res.write("event: gone\ndata: {}\n\n");
        return res.end();
      }
      if (Date.now() - beat > 6000) {
        beat = Date.now();
        await db.groupSeat.updateMany({ where, data: { seen: new Date() } });
        res.write(": keepalive\n\n");
      }
      const startedRead = performance.now();
      const row = await inspect();
      const readMs = Number((performance.now() - startedRead).toFixed(2));
      if (!row) {
        res.write("event: gone\ndata: {}\n\n");
        return res.end();
      }
      const { version, order, seats } = row.group;
      if (order) interval = 220;
      const stamp = [
        version,
        order?.status,
        row.group.expires <= new Date(),
        ...seats.map(
          (s) =>
            s.id + s.owner.revision + (Date.now() - s.seen.getTime() < 16000),
        ),
      ].join(":");
      if (stamp !== last) {
        last = stamp;
        res.write(
          "id: " +
            version +
            "\ndata: " +
            JSON.stringify({
              version,
              publishedAt: Date.now(),
              readMs,
              online: seats
                .filter((s) => Date.now() - s.seen.getTime() < 16000)
                .map((s) => s.id),
            }) +
            "\n\n",
        );
      }
    } catch {
      res.end();
    } finally {
      running = false;
      if (!closed && !res.writableEnded)
        timer = setTimeout(poll, queued ? 0 : interval);
      queued = false;
    }
  }
  void poll();
});
async function run(req: Request, uid: string, v: number, a: Action) {
  const group = id(req);
  if (!toolFor(a)) {
    const changed = await changeTable(uid, group, v, a);
    if (changed.version !== v) wakeGroup(group);
    return changed;
  }
  const client = new Channel(
    uid,
    req.socket.localPort!,
    AbortSignal.timeout(11500),
    () => {},
    {
      provider: "controller",
      tools: 0,
      retries: 0,
      modelMs: 0,
      totalMs: 0,
      firstMs: 0,
      mcpMs: 0,
      costUsd: 0,
    },
  );
  const result = await client.together(group, v, a);
  if (result.plans?.length) {
    const published = await changeTable(uid, group, v, {
      op: "publish",
      plans: result.plans,
    });
    result.version = published.version;
  }
  if (result.version !== v) wakeGroup(group);
  return result;
}
together.post("/:id/action", async (req, res) => {
  const { version, action } = command.parse(req.body);
  const started = performance.now();
  const result = await run(req, owner(res), version, action);
  res.set(
    "Server-Timing",
    "operation;dur=" + (performance.now() - started).toFixed(2),
  );
  res.json(result);
});
import { interpretTime } from "./genie/temporal";
import { timeLabel } from "@twiggy/contracts";
import { clearRequest } from "./genie/phrases";
export function interpret(room: Room, input: string) {
  const t = canonicalText(input),
    { bill, c, seats, plans, me } = room;
  const hi =
    /[\u0900-\u097f]|\b(?:sabka|mera|kitna|hua|bach\w*|jaldi|dikhao|karo|hai)\b/.test(
      t,
    );
  const base = room.myPreferences ?? {
    diet: room.saved.diet,
    allergens: [],
    taste: "",
    avoid: "",
    cuisine: "",
  };
  const d = disclosure(t, false, !!base.allergens.length);
  const reply = (
    intent: string,
    message: string,
    action?: Action,
    draft?: Preferences,
    settings?: typeof c,
  ) => ({ intent, message, action, draft, settings });
  if (clearRequest(t))
    return reply(
      "personal",
      "Your personal cart is separate. Open Genie there to clear it. To change a shared meal, edit your own contributions here.",
    );
  if (
    /\b(friend|log|one|ek|someone|except|sabko|another|1 ko|1 jain)\b/.test(
      t,
    ) &&
    /allerg|jain|veg|spicy/.test(t)
  )
    return reply(
      "private",
      "Each diner needs to confirm their own restrictions privately. Ask them to open My preferences before planning.",
    );
  if (d.exclusions.length && !d.unresolved) {
    const allergenDraft = {
      ...base,
      allergens: [...new Set([...base.allergens, ...d.exclusions])],
    };
    if (/jain/.test(t)) allergenDraft.diet = "jain";
    else if (/\b(?:vegetarian|veg)\b/.test(t) && !/non ?veg/.test(t))
      allergenDraft.diet = "veg";
    return reply(
      "preferences",
      "I added the listed exclusions to your seat. Review your remaining preferences.",
      { op: "preferences", prefs: allergenDraft },
      allergenDraft,
    );
  }
  if (d.unresolved)
    return reply(
      "unknown",
      "This table cannot verify that allergy. Your seat is blocked for this session. Contact the restaurant directly.",
      {
        op: "preferences",
        prefs: {
          ...base,
          unresolved: true,
          allergens: [...new Set([...base.allergens, ...d.exclusions])],
        },
      },
    );
  if (
    /order mat|order nahi|don.t order|do not order|not yet|abhi nahi/.test(t) &&
    /\b(?:bill|total)\b/.test(t)
  )
    return reply(
      "bill",
      "No order submitted. Group total " +
        money(bill.total / 100) +
        (hi ? " · aapka hissa " : " · your share ") +
        money(bill.costs[me] / 100),
      { op: "view" },
    );
  if (/order mat|don.t order|do not order|not yet|abhi nahi/.test(t))
    return reply(
      "decline",
      "No order submitted. Only the host can approve a displayed bill.",
    );
  if (/cancel|end group/.test(t))
    return reply(
      "end",
      "Use the host controls to confirm ending this group or cancelling an eligible order.",
    );
  const time = interpretTime(input, undefined, c.deadline);
  if (time.question) return reply("clarify", time.question);
  if (
    time.cutoff ||
    time.clear ||
    (time.timing.meal && /family|plan|birthday|match|together/.test(t))
  ) {
    if (me !== room.host)
      return reply(
        "setup",
        "Only the host can change the shared deadline or meal. Ask them to review Settings.",
      );
    const deadline = time.clear ? undefined : (time.cutoff ?? c.deadline);
    const meal = time.timing.meal
      ? [time.timing.occasion, time.timing.meal].filter(Boolean).join(" ")
      : c.meal;
    return reply(
      "setup",
      "Review " +
        (meal || "the group meal") +
        (deadline
          ? " · requested by " + timeLabel(Date.parse(deadline) + 1) + " IST"
          : " · no delivery deadline") +
        ". Save in Settings to apply. Everyone must review again.",
      undefined,
      undefined,
      { ...c, meal, deadline, fast: time.urgent || c.fast },
    );
  }
  if (/\b\d+ (?:dost|log|friends|people)\b/.test(t))
    return reply(
      "setup",
      c.size +
        " seats · " +
        money(c.budget / 100) +
        ". The host can review changes in Settings.",
    );
  const delta = adjustment(t);
  const exact =
    t.match(/^(?:make (?:it|mine)|set (?:it|mine) to|quantity) (\w+)$/)?.[1] ??
    t.match(/^(\w+) kar do$/)?.[1];
  const drop =
    /^(?:remove (?:mine|my (?:dish|selection|item))|mera hata do)$/.test(t);
  if (delta !== undefined || exact || drop) {
    const mine = bill.items.filter((i) => i.owner === me);
    if (mine.length !== 1 || room.state !== "OPEN")
      return reply(
        "bill",
        "Open your group bill to choose a line when editing is available.",
        { op: "view" },
      );
    const line = mine[0];
    const q = drop
      ? 0
      : delta !== undefined
        ? line.quantity + delta
        : numeral(exact!);
    if (!Number.isInteger(q) || q < 0 || q > 50)
      return reply(
        "clarify",
        "How many portions? Choose between 1 and 50, or remove the line.",
      );
    const offer: Action =
      q === 0
        ? { op: "remove", id: line.id }
        : {
            op: "line",
            dish: line.dish,
            id: line.id,
            quantity: q,
            to: line.to,
            sponsor: line.sponsor,
          };
    const total = bill.total + (q - line.quantity) * line.price;
    return {
      ...reply(
        "edit",
        line.name +
          " · " +
          line.quantity +
          " → " +
          q +
          " portions. Proposed group bill " +
          money(total / 100) +
          ". Everyone must review again.",
        { op: "view" },
      ),
      offer,
      revision: room.version,
    };
  }
  const amount = Number(
    t.match(/(?:₹|budget\D*|under |limit )(\d+)/)?.[1] ??
      t.match(/(\d+) (?:per person|each)/)?.[1],
  );
  if (amount && /group|sabko|per person|each|badha/.test(t))
    return me !== room.host
      ? reply("budget", "Only the host can change group limits.")
      : reply(
          "budget",
          "Review the new limits before saving.",
          undefined,
          undefined,
          {
            ...c,
            ...(/each|per person/.test(t)
              ? { cap: amount * 100 }
              : { budget: amount * 100 }),
          },
        );
  if (/kisne|not selected|still choosing/.test(t)) {
    const waiting = seats.filter(
      (s) => !bill.items.some((l) => l.to.includes(s.id)),
    );
    return reply(
      "ready",
      waiting.length
        ? "Still choosing food · " + waiting.map((s) => s.name).join(", ")
        : "All joined diners have a selection.",
      { op: "view" },
    );
  }
  if (/\b(ready|kaun|waiting)\b/.test(t)) {
    const waiting = seats.filter((s) => !s.ready).map((s) => s.name);
    return reply(
      "ready",
      waiting.length || seats.length < c.size
        ? "Still waiting for " +
            [
              ...waiting,
              ...(c.size > seats.length
                ? [c.size - seats.length + " invitees"]
                : []),
            ].join(", ")
        : "Everyone confirmed their share.",
    );
  }
  if (/popular|vote|liked/.test(t)) {
    const max = Math.max(0, ...plans.map((p) => p.votes));
    return reply(
      "popular",
      max
        ? "Leading with " +
            max +
            " votes · " +
            plans
              .filter((p) => p.votes === max)
              .map((p) => p.labels[0])
              .join(" & ")
        : "No votes yet. Choose a meal plan to vote.",
    );
  }
  if (
    /(?:sirf|only|just).*(?:mine|mera|my)/.test(t) &&
    !/spicy|mild|sweet/.test(t)
  )
    return reply(
      "bill",
      "Choose Replace beside your own item. The rest of the table stays unchanged.",
      { op: "view" },
    );
  if (/dessert|sweet/.test(t) && /everyone|sab|shared/.test(t))
    return reply("shared", "Review eligible desserts and select recipients.", {
      op: "menu",
      query: "Desserts",
      shared: true,
    });
  if (
    d.exclusions.length ||
    /spicy|teekha|sweet|meetha|mild|veg|jain|egg|biryani|allerg|under |avoid|less spicy/.test(
      t,
    )
  ) {
    const diet = /jain/.test(t)
      ? "jain"
      : /egg chalega|eggetarian/.test(t)
        ? "eggetarian"
        : /non ?veg/.test(t)
          ? "nonveg"
          : /veg/.test(t)
            ? "veg"
            : base.diet;
    const taste = /less spicy|kam teekha|mild|not spicy/.test(t)
      ? "Mild"
      : /extreme/.test(t)
        ? "Extremely spicy"
        : /spicy|teekha/.test(t)
          ? "Spicy"
          : /sweet|meetha/.test(t)
            ? "Sweet"
            : /biryani/.test(t)
              ? "Biryani"
              : base.taste;
    const draft: Preferences = {
      ...base,
      diet,
      taste,
      allergens: [...new Set([...base.allergens, ...d.exclusions])],
      ...(amount ? { limit: amount * 100 - Number(/under /.test(t)) } : {}),
    };
    return reply(
      "preferences",
      "Review your own preferences. Saved and prior exclusions still apply.",
      diet !== base.diet
        ? { op: "preferences", prefs: { ...base, diet } }
        : undefined,
      draft,
    );
  }
  if (
    /(?:add|aur kya|more).*(?:budget|add)|budget.*(?:aur kya|add|more)/.test(t)
  )
    return reply(
      "extras",
      "Review eligible additions. We check the final amount again at Add.",
      { op: "menu", query: "" },
    );
  if (
    /cheap|sasta|value|fast|jaldi|quick|earliest|suggest|plan|kitchen|restaurant|sabke liye|recommend/.test(
      t,
    )
  )
    return reply(
      /cheap|value|sasta/.test(t)
        ? "value"
        : /fast|jaldi|quick|earliest/.test(t)
          ? "fast"
          : "plan",
      "",
      { op: "plan" },
    );
  if (/contribution|share|mera (?:hissa|total)/.test(t))
    return reply(
      "share",
      "Your simulated share is " + money(bill.costs[me] / 100),
      { op: "view" },
    );
  if (/budget|bach|remaining/.test(t))
    return reply(
      "budget",
      money((c.budget - bill.total) / 100) +
        (hi ? " bache hain, group budget " : " remaining from ") +
        money(c.budget / 100),
      { op: "view" },
    );
  if (/bill|total|final|cart|order dikhao/.test(t))
    return reply(
      "bill",
      (hi ? "Sabka total " : "Group total ") +
        money(bill.total / 100) +
        (hi ? " · aapka hissa " : " · your share ") +
        money(bill.costs[me] / 100),
      { op: "view" },
    );
  return reply(
    "clarify",
    "Do you mean your own selection or the shared meal? Choose My preferences, Menu or Group bill.",
  );
}
together.post("/:id/chat", async (req, res) => {
  const { version, text } = z
    .strictObject({
      version: z.int().positive(),
      text: z.string().trim().min(1).max(400),
    })
    .parse(req.body);
  const room = await snapshot(id(req), owner(res));
  if (room.version !== version) throw new Fault("GROUP_CHANGED");
  const { action, ...result } = interpret(room, text);
  const response: Outcome | undefined = action
    ? await run(req, owner(res), version, action)
    : undefined;
  const best = response?.plans?.find((p) =>
    p.labels.includes(
      result.intent === "fast"
        ? "Fastest delivery"
        : result.intent === "value"
          ? "Best value"
          : "Genie’s pick",
    ),
  );
  res.json({
    ...result,
    tool: action && toolFor(action),
    menu: response?.menu,
    message: best
      ? best.items[0].venue +
        " · " +
        money(best.total / 100) +
        " · " +
        best.eta +
        " min for " +
        room.seats.length +
        " diners. Review before applying."
      : action?.op === "plan" &&
          response?.plans?.length === 0 &&
          /[\u0900-\u097f]|\b(?:sabke|ke liye|sasta|jaldi|bata\w*|karo|hai)\b/i.test(
            text,
          )
        ? "Ek restaurant se sabke liye poora plan nahi mila. Availability, har member ki limit aur delivery time check karein."
        : result.message || response?.message,
  });
});
