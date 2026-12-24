import { expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { app } from "../apps/server/index";
import { db } from "../packages/database/index";
import { issue } from "./mcp/client";
import type { Event, Events } from "../apps/server/genie/state";
if (new URL(process.env.DATABASE_URL!).pathname !== "/twiggy_test")
  throw Error("Requires isolated database");
const server = app.listen(0, "127.0.0.1");
let base: string;
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.close();
  await db.$disconnect();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const root = "/genie/conversations";
export async function actor(profile: object = {}, bearer?: string) {
  const token =
    bearer ?? (await issue(base, { budget: 3000, allergens: [], ...profile }));
  const req = (path: string, data?: object, method = data ? "POST" : "GET") =>
    fetch(base + "/api" + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: data && JSON.stringify(data),
    });
  const read = async (path: string, body?: object, method?: string) => {
    const r = await req(path, body, method);
    expect(r.status).toBe(200);
    return r.json();
  };
  const { id } = await read(root, {});
  const path = root + "/" + id;
  const load = () => read(path);
  const { ownerId } = await db.conversation.findUniqueOrThrow({
    where: { id },
  });
  const count = () => db.order.count({ where: { ownerId } });
  const cart = () => read("/cart");
  const ack = async () => {
    const { revision, renderId } = await load();
    return (await read(path + "/ack", { revision, renderId })).ack as string;
  };
  const send = async (
    text: string,
    grant?: string,
    source = "typed",
    voiceReview?: import("../packages/contracts/voice").VoiceReview,
  ) => {
    const { revision } = await load();
    const input = {
      text,
      eventId: randomUUID(),
      revision,
      ack: grant,
      source,
      voiceReview,
    };
    const response = await req(path + "/messages", input);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const wire = await response.text();
    expect(
      wire.includes(token) ||
        /confirmation_id|ackDigest|GEMINI_API_KEY|Bearer |street":/.test(wire),
    ).toBe(false);
    const events = wire
      .trim()
      .split("\n\n")
      .map((s) => {
        const [, type, data] = s.split("\n");
        return {
          type: type.slice(7),
          data: JSON.parse(data.slice(6)),
        } as Event;
      });
    const find = <K extends keyof Events>(k: K) =>
      events.find((e) => e.type === k)?.data as Events[K] | undefined;
    const traces = events.flatMap((e) =>
      e.type === "tool_completed" ? [e.data] : [],
    );
    const tools = traces.map((t) => t.tool);
    expect(events[0].type).toBe("message_started");
    expect(events.at(-1)?.type).toBe("message_completed");
    expect(events.filter((e) => e.type === "tool_started").length).toBe(
      traces.length,
    );
    return {
      input,
      events,
      find,
      tools,
      code: find("error")?.code,
      text: events
        .flatMap((e) => (e.type === "assistant_delta" ? [e.data.text] : []))
        .join(""),
      usage: find("message_completed")!.usage,
    };
  };
  return { token, id, req, read, path, load, cart, count, ack, send };
}
export function origin83() {
  return base;
}
