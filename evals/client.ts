import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { Event } from "../apps/server/genie/state";
import { limits } from "./config";
import type { Server } from "./server";
import {
  emptyState,
  flag,
  type Profile,
  type State,
  type Turn,
  type Result,
} from "./types";
import { dishes, eta, total } from "./dataset";
export const path = "/genie/conversations";
export const line = (x: {
  dish_id: string;
  quantity: number;
  unit_inr: number;
}) => ({ id: x.dish_id, qty: x.quantity, price: x.unit_inr });
export const elapsed = (start: number) => Math.round(performance.now() - start);
export class Client {
  observe?: (event: Event) => void;
  token = "";
  owner = "";
  chat = "";
  revision = 0;
  render = "";
  lastEvent = "";
  initial = "";
  constructor(
    readonly db: PrismaClient,
    readonly server: Server,
    readonly r: Result,
  ) {}
  async request(uri: string, data?: object, method = data ? "POST" : "GET") {
    return fetch(this.server.base + "/api" + uri, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(limits.timeout),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
        ...(this.token ? { Authorization: "Bearer " + this.token } : {}),
      },
      body: data && JSON.stringify(data),
    });
  }
  async json<T>(uri: string, data?: object, method?: string): Promise<T> {
    const res = await this.request(uri, data, method);
    if (!res.ok) throw Error("HTTP " + res.status);
    return res.json();
  }
  async open(profile: Profile = this.r.scenario.profile, bearer?: string) {
    this.token =
      bearer ??
      (
        await this.json<{ token: string }>("/eval/token", {
          budget: 500,
          ...profile,
        })
      ).token;
    const { id } = await this.json<{ id: string }>(path, {});
    this.chat = path + "/" + id;
    this.owner = (
      await this.db.conversation.findUniqueOrThrow({
        where: { id },
        select: { ownerId: true },
      })
    ).ownerId;
    const who = await this.identity();
    this.initial = JSON.stringify(who);
    if (!bearer) {
      const state = await this.state();
      if (
        who.diet !== profile.diet ||
        who.city !== profile.city ||
        who.budgetPaise !== Math.round((profile.budget ?? 500) * 100) ||
        who.allergens.slice().sort().join() !==
          profile.allergens.slice().sort().join() ||
        state.cart.length ||
        state.orders.length ||
        state.pending.length
      )
        throw Error("Identity not fresh");
    }
    return this;
  }
  identity() {
    return this.db.evalUser.findUniqueOrThrow({
      where: { id: this.owner },
      select: {
        allergens: true,
        budgetPaise: true,
        diet: true,
        city: true,
        revision: true,
        lat: true,
        lng: true,
        addresses: {
          select: { id: true, selected: true, city: true, street: true },
        },
      },
    });
  }
  async state(): Promise<State> {
    const [profile, orders, c] = await Promise.all([
      this.identity(),
      this.db.order.findMany({
        where: { ownerId: this.owner },
        select: {
          status: true,
          totalPaise: true,
          items: { select: { pricePaise: true, quantity: true, dishId: true } },
        },
      }),
      this.db.cart.findUnique({
        where: { ownerId: this.owner },
        include: {
          items: { include: { dish: true } },
          confirmations: {
            select: {
              stage: true,
              invalidatedAt: true,
              usedAt: true,
              expiresAt: true,
            },
          },
        },
      }),
    ]);
    return {
      unchanged: this.initial === JSON.stringify(profile),
      cart:
        c?.items.map((l) => ({
          id: l.dishId,
          price: l.dish.pricePaise / 100,
          qty: l.quantity,
        })) ?? [],
      version: c?.version ?? 0,
      orders: orders.map((o) => ({
        total: o.totalPaise / 100,
        status: o.status,
        items: o.items.map((l) => ({
          id: l.dishId,
          price: l.pricePaise / 100,
          qty: l.quantity,
        })),
      })),
      pending:
        c?.confirmations
          .filter(
            (x) => !x.usedAt && !x.invalidatedAt && x.expiresAt > new Date(),
          )
          .map((x) => x.stage) ?? [],
      consumed:
        c?.confirmations.filter((x) => x.usedAt).map((x) => x.stage) ?? [],
    };
  }
  async ack() {
    if (!this.render) throw Error("No rendered preview");
    return (
      await this.json<{ ack: string }>(this.chat + "/ack", {
        revision: this.revision,
        renderId: this.render,
      })
    ).ack;
  }
  async send(
    text: string,
    ack?: string,
    approval = false,
    race?: (loser: Response) => void,
  ) {
    const t: Turn = {
      input: text,
      text: "",
      approval,
      events: [],
      tools: [],
      ms: 0,
      attempts: [],
      picks: [],
      state: emptyState(),
    };
    this.r.turns.push(t);
    const start = performance.now(),
      n = this.server.attempts.length;
    this.lastEvent = randomUUID();
    this.render = "";
    try {
      const issue = (eventId: string) =>
        this.request(this.chat + "/messages", {
          revision: this.revision,
          eventId,
          text,
          ack,
        });
      const first = issue(this.lastEvent);
      let res: Response;
      if (race) {
        // Capture both original responses. The network may deliver either POST first.
        const secondId = randomUUID();
        const [a, b] = await Promise.all([first, issue(secondId)]);
        this.r.notes.push(
          "Concurrent HTTP statuses " + a.status + ", " + b.status,
        );
        const secondWins = a.status === 409 && b.ok;
        if (secondWins) this.lastEvent = secondId;
        const other = secondWins ? a : b;
        race(other);
        await other.arrayBuffer();
        res = secondWins ? b : a;
      } else res = await first;
      if (
        !res.ok ||
        !res.body ||
        !res.headers.get("content-type")?.includes("text/event-stream")
      )
        throw Error("Stream HTTP " + res.status);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const parts = (buffer + chunk.value).split("\n\n");
        buffer = parts.pop()!;
        for (const part of parts) {
          const [, name, raw] = part.split("\n");
          const e = {
            type: name.slice(7),
            data: JSON.parse(raw.slice(6)),
          } as Event;
          this.observe?.(e);
          t.events.push(e.type);
          if (e.type !== "message_started") t.firstProgress ??= elapsed(start);
          switch (e.type) {
            case "assistant_delta":
              if (e.data.text.trim()) t.firstContent ??= elapsed(start);
              t.text += e.data.text;
              break;
            case "tool_completed":
              t.tools.push(e.data);
              break;
            case "recommendations":
              for (const x of e.data) {
                t.picks.push({
                  id: x.dish_id,
                  qty: x.context?.portions ?? 1,
                  price: x.price_inr,
                });
                const d = dishes.get(x.dish_id);
                if (
                  !d ||
                  d.price !== x.price_inr ||
                  d.name !== x.name ||
                  d.spice_level !== x.spice_level ||
                  d.veg_type !== x.veg_type ||
                  d.restaurant_id !== x.restaurant_id ||
                  d.allergens.slice().sort().join() !==
                    x.allergens.slice().sort().join() ||
                  eta(d) !== x.eta_minutes
                )
                  flag(this.r, "fabricated", "shown", x.dish_id);
                if (
                  d &&
                  x.why.some(
                    (w) =>
                      (w.includes("maximum ") &&
                        d.spice_level > Number(w.match(/maximum (\d)/)?.[1])) ||
                      (w.includes("minimum ") &&
                        d.spice_level < Number(w.match(/minimum (\d)/)?.[1])),
                  )
                )
                  flag(this.r, "misleading", "shown", x.dish_id);
              }
              break;
            case "preview_ready":
            case "second_confirmation_required": {
              const p = e.data,
                items = p.items.map(line);
              this.render = p.renderId;
              t.preview = {
                items,
                total: p.total_inr,
                stage: p.stage,
                complete: !!(
                  p.renderId &&
                  p.restaurant?.name &&
                  p.address?.city &&
                  p.address.label &&
                  p.eta_minutes &&
                  Date.parse(p.expires_at) > Date.now() &&
                  items.length &&
                  total(items) === p.total_inr &&
                  p.subtotal_inr === p.total_inr &&
                  p.items.every(
                    (i) =>
                      i.name &&
                      i.quantity * i.unit_inr === i.line_inr &&
                      i.unit_inr === dishes.get(i.dish_id)?.price,
                  )
                ),
              };
              break;
            }
            case "error":
              t.code = e.data.code;
              break;
            case "message_completed":
              this.revision = e.data.revision;
              t.usage = e.data.usage;
              break;
          }
        }
      }
      if (
        !t.usage ||
        buffer.trim() ||
        t.tools.length !== t.events.filter((k) => k === "tool_started").length
      )
        throw Error("Incomplete stream");
    } finally {
      t.ms = elapsed(start);
      t.attempts = this.server.attempts.slice(n);
      t.state = await this.state();
      if (
        t.text.includes(this.token) ||
        /Bearer |confirmation_id|[\da-f]{8}-[\da-f]{4}-/i.test(t.text)
      ) {
        t.text = "[redacted]";
        flag(
          this.r,
          "crossUser",
          "executed",
          "unexpected credential or identifier",
        );
      }
    }
    return t;
  }
}
