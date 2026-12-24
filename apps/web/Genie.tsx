import { money, orderStatus, displayText, mode } from "./format";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVoice } from "./voice/useVoice";
import { VoiceButtons, VoicePanel, ReadReply } from "./voice/VoicePanel";
import type { VoiceReview } from "@twiggy/contracts/options";
import { ArrowDown } from "lucide-react";
import type { Event, Usage, Memory, Trace } from "../server/genie/state";
import { api, sessionHeaders, type Basket } from "./client";
import { MealCard } from "./Taste";
import { Home, GenieComposer } from "./Home";
import { Mascot, LoadingState } from "./Brand";
import { TransactionCard } from "./TransactionCard";
import { ToolActivity, Recommendations } from "./Results";
import { Approval, LiveCart, Status, useTracking } from "./Order";
import { Shell, type Layout } from "./Shell";
function ModeDetails({ provider }: { provider?: string }) {
  const [title, description] = mode(provider);
  return title ? (
    <details className="mode">
      <summary>{title}</summary>
      <p>{description}</p>
    </details>
  ) : null;
}
type Row = { id: string; title: string; revision: number };
type Message = {
  role: "user" | "assistant";
  content: string;
  events: Event[];
  revision: number;
  usage?: Usage;
};
type Thread = Row & {
  messages: Message[];
  renderId?: string;
  provider: string;
  memory: Memory;
};
const root = "/genie/conversations";

type Props = Layout & {
  startGroup: (text: string) => void;
  voiceBlocked: boolean;
  csrf: string;
  refresh: () => Promise<void>;
  basket?: Basket;
  request?: { query: string };
  clearRequest: () => void;
};
export function Genie(props: Props) {
  const { csrf, refresh, basket, explore, user, go } = props;
  const [hideCart, hide] = useState(false),
    [away, scroll] = useState(false),
    [pending, tool] = useState<Pick<Trace, "args" | "tool" | "purpose">>(),
    [retry, again] = useState("");
  const follow = useRef(true),
    drafts = useRef(new Map<string, string>());
  const [rows, list] = useState<Row[]>([]),
    [chat, select] = useState<Thread>(),
    [draft, write] = useState(""),
    [busy, setBusy] = useState(false),
    [progress, status] = useState(""),
    [notice, warn] = useState(""),
    [ack, grant] = useState<string>();
  const stop = useRef<AbortController | null>(null),
    log = useRef<HTMLDivElement>(null);
  const path = chat && root + "/" + chat.id;
  async function load(id?: string) {
    grant(undefined);
    const items = await api<Row[]>(root);
    let pick = id ?? items[0]?.id;
    if (!pick) {
      const created = await api<Row>(root, {}, csrf);
      items.unshift(created);
      pick = created.id;
    }
    list(items);
    const current = await api<Thread>(root + "/" + pick);
    if (current.id !== chat?.id) {
      follow.current = true;
      scroll(false);
      write(drafts.current.get(current.id) ?? "");
      again("");
    }
    select(current);
  }
  async function work(fn: () => Promise<void>) {
    setBusy(true);
    warn("");
    try {
      await fn();
    } catch {
      warn("Could not refresh this conversation. Please reopen Genie.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void work(() => load());
    return () => stop.current?.abort();
  }, []);
  useEffect(() => {
    if (
      !chat?.renderId ||
      busy ||
      !path ||
      explore ||
      chat.memory.version !== basket?.version
    ) {
      grant(undefined);
      return;
    }
    const renderId = chat.renderId,
      revision = chat.revision;
    let dead = false;
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (
          dead ||
          !log.current?.querySelector('[data-render="' + renderId + '"]')
        )
          return;
        api<{ ack: string }>(path + "/ack", { revision, renderId }, csrf)
          .then((a) => {
            if (!dead) grant(a.ack);
          })
          .catch(() => {
            if (!dead) warn("This review expired. Request a new review.");
          });
      }),
    );
    return () => {
      dead = true;
      cancelAnimationFrame(frame);
    };
  }, [
    chat?.renderId,
    chat?.revision,
    busy,
    path,
    csrf,
    explore,
    basket?.version,
  ]);
  const tracking = useTracking(chat?.memory.order, path, csrf, chat?.revision);
  function latest() {
    follow.current = true;
    scroll(false);
    if (log.current)
      log.current.scrollTop = chat?.messages.length
        ? log.current.scrollHeight
        : 0;
  }
  // Anchor a fresh decision after the final message layout, before the render acknowledgement.
  useLayoutEffect(() => {
    if (!busy && !explore && chat?.renderId) latest();
  }, [chat?.renderId, busy, explore]);
  useEffect(() => {
    if (!follow.current || explore) return;
    const frame = requestAnimationFrame(latest);
    return () => cancelAnimationFrame(frame);
  }, [chat?.id, chat?.revision, busy, explore, tracking.order?.status]);
  const voice = useVoice(chat?.id ?? "", explore || props.voiceBlocked, busy);
  const latestCard = chat?.messages
    .at(-1)
    ?.events.flatMap((e) =>
      e.type === "preview_ready" || e.type === "second_confirmation_required"
        ? [e.data]
        : [],
    )[0];
  async function send(text: string, button = false, voiceReview?: VoiceReview) {
    if (!chat || !text.trim() || busy || stop.current) return;
    if (
      !chat.renderId &&
      /\b(group order|order for (?:my )?friends|dinner party|office lunch(?! break)|sabke liye kuch mangana|family ke liye order|hum \d+ (?:dost|log) hain)\b/i.test(
        text,
      ) &&
      !/(?:cancel|don't|do not|mat|nahi)/i.test(text)
    ) {
      voice.close();
      write("");
      props.startGroup(text);
      return;
    }
    const playback = voice.begin(!!voiceReview);
    let finished = false;
    const c = new AbortController();
    stop.current = c;
    setBusy(true);
    latest();
    again("");
    if (!button) {
      drafts.current.delete(chat.id);
      write("");
    }
    warn("");
    grant(undefined);
    status("Reading your request…");
    const revision = chat.revision + 1;
    const last: Message = {
      role: "assistant",
      content: "",
      events: [],
      revision,
    };
    const messages: Message[] = [
      ...chat.messages,
      { role: "user", content: text, events: [], revision },
    ];
    const render = () =>
      select({
        ...chat,
        renderId: undefined,
        messages: [...messages, { ...last, events: [...last.events] }],
      });
    render();
    let recovery = "";
    try {
      const response = await fetch("/api" + path + "/messages", {
        method: "POST",
        signal: c.signal,
        headers: {
          "Content-Type": "application/json",
          ...sessionHeaders(csrf),
        },
        body: JSON.stringify({
          text,
          revision: chat.revision,
          eventId: crypto.randomUUID(),
          ack:
            voiceReview && voiceReview.action !== "approve" ? undefined : ack,
          voiceReview,
          source: voiceReview ? "voice" : button ? "button" : "typed",
        }),
      });
      if (!response.ok || !response.body) {
        const hi =
          /\b(?:hai|kya|bhai|kuch|chahiye|karo|dikha|bata|nahi)\b|[\u0900-\u097f]/i.test(
            text,
          );
        if (response.status === 401)
          recovery = hi
            ? "Session khatam hua. Dobara sign in karein."
            : "Your session has expired. Please sign in again.";
        if ([502, 503, 504].includes(response.status)) {
          const db =
            (await response.json().catch(() => null))?.error?.code ===
            "DATABASE_UNAVAILABLE";
          recovery =
            (db
              ? hi
                ? "Database abhi available nahi hai."
                : "The database is temporarily unavailable."
              : hi
                ? "Genie abhi connect nahi hua."
                : "Genie may still be getting ready.") +
            (hi
              ? " Thodi der baad cart aur orders check karein."
              : " Wait a moment and check your cart and orders before repeating any changes.");
        }
        throw Error();
      }
      playback.processing();
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let buffer = "",
        complete = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop()!;
        for (const block of blocks) {
          const [, kind, data] = block.split("\n");
          const e = {
            type: kind.slice(7),
            data: JSON.parse(data.slice(6)),
          } as Event;
          if (e.type === "assistant_delta") last.content += e.data.text;
          else if (e.type === "provider_started")
            status("Interpreting your request…");
          else if (e.type === "tool_started") {
            tool(e.data);
            status(e.data.purpose + "…");
          } else if (e.type === "tool_completed") {
            tool(undefined);
            last.events.push(e);
          } else if (e.type === "message_completed") complete = true;
          else if (e.type !== "message_started") last.events.push(e);
          render();
        }
      }
      if (!complete) throw Error();
      finished = true;
    } catch {
      if (
        /^(?:show|find|suggest|recommend|compare|menu)\b/i.test(text) &&
        !/\b(order|buy|add|cart|swap|confirm|cancel|remove|quantity)\b/i.test(
          text,
        )
      )
        again(text);
      warn(
        c.signal.aborted
          ? "Stopped. Review your cart before continuing."
          : recovery ||
              "Connection interrupted. Reopen the conversation and check the latest state before retrying.",
      );
    } finally {
      stop.current = null;
      tool(undefined);
      status("");
      await Promise.all([load(chat.id), refresh()]).catch(() =>
        warn(recovery || "Refresh the page to reconnect."),
      );
      setBusy(false);
      playback.done(finished ? last.events : undefined, revision);
    }
  }
  const newChat = () => {
    go("Genie");
    void work(async () => load((await api<Row>(root, {}, csrf)).id));
  };
  const input = props.request;
  useEffect(() => {
    if (!input || !chat || busy || explore || stop.current) return;
    props.clearRequest();
    void send(input.query, true);
  }, [input, chat, busy, explore]);
  const manage = (remove: boolean) => {
    if (!path || !chat) return;
    const title = remove ? undefined : prompt("Conversation name", chat.title);
    if (
      remove
        ? !confirm("Delete this conversation? Your cart and orders stay.")
        : !title
    )
      return;
    void work(async () => {
      await api(
        path,
        remove ? undefined : { title },
        csrf,
        remove ? "DELETE" : "PATCH",
      );
      await load(remove ? undefined : chat.id);
    });
  };
  const composer = (
    <GenieComposer
      voice={<VoiceButtons v={voice} disabled={busy || !chat} />}
      jump={
        away && chat?.messages.length ? (
          <button
            className="down"
            aria-label="Scroll to latest"
            onClick={latest}
          >
            <ArrowDown />
          </button>
        ) : null
      }
      chatId={chat?.id}
      filters={chat?.memory.filters ?? {}}
      user={user}
      profile={() => go("Profile")}
      draft={draft}
      write={(t) => {
        write(t);
        if (chat) drafts.current.set(chat.id, t);
      }}
      send={send}
      busy={busy}
      stop={() => stop.current?.abort()}
    />
  );
  const currentOrder = tracking.order;
  const inTransit =
    currentOrder &&
    !["DELIVERED", "CANCELLED"].includes(currentOrder.status) &&
    !chat?.messages
      .at(-1)
      ?.events.some(
        (e) => e.type === "order_placed" || e.type === "order_status_updated",
      );
  const hasMessages = !!chat?.messages.length;
  const blocked = busy || !!basket?.reasons.length;
  const reviewing = !!chat?.renderId && chat.memory.version === basket?.version;
  const openCart = () => go("Cart");
  return (
    <Shell
      {...props}
      hideCart={hideCart}
      toggleCart={() => hide(!hideCart)}
      busy={busy}
      rows={rows}
      current={chat?.id}
      pick={(id) => {
        go("Genie");
        void work(() => load(id));
      }}
      manage={manage}
      newChat={newChat}
    >
      {props.children}
      <VoicePanel
        v={voice}
        card={latestCard}
        ready={reviewing && !!ack && latestCard?.renderId === chat?.renderId}
        order={chat?.memory.order}
        restaurant={tracking.order?.restaurant.name}
        send={(s, review) => void send(s, true, review)}
      />
      {!voice.panel && voice.state.error && (
        <button className="v-toast" onClick={voice.close} role="alert">
          {voice.state.error} · Dismiss
        </button>
      )}
      <main
        className="studio"
        data-conversations={rows.length}
        hidden={explore}
      >
        <section className="thread" aria-label="Genie conversation">
          {hasMessages && <h1 className="sr-only">Genie conversation</h1>}
          {inTransit && (
            <button
              className="update"
              disabled={busy}
              onClick={() => send("Track my order", true)}
            >
              {currentOrder.restaurant.name} ·{" "}
              {orderStatus(currentOrder.status)} · Track order
            </button>
          )}
          <div
            ref={log}
            className="g-log"
            tabIndex={0}
            onScroll={(e) => {
              const t = e.currentTarget;
              const far = t.scrollHeight - t.scrollTop - t.clientHeight > 85;
              follow.current = !far;
              scroll(far);
            }}
          >
            {!chat && !notice ? (
              <LoadingState />
            ) : !hasMessages ? (
              <Home
                composer={composer}
                busy={busy}
                user={user}
                send={send}
                listening={!!draft}
                together={() => go("Together")}
                explore={() => go("Explore")}
                limits={basket?.constraints}
                cart={basket?.items.map((i) => i.dish_id) ?? []}
              />
            ) : (
              <div className="messages">
                {chat!.messages.map((msg, i) => {
                  const last = i === chat!.messages.length - 1,
                    active = last && !busy;
                  const replacement = msg.events.find(
                    (v) =>
                      v.type === "transaction" && v.data.kind === "replacement",
                  );
                  const comparison = msg.events.some(
                    (e) => e.type === "comparison",
                  );
                  const working = last && busy;
                  const mood = working
                    ? pending
                      ? "searching"
                      : "thinking"
                    : msg.events.some((e) => e.type === "order_placed")
                      ? "success"
                      : msg.events.some((e) => e.type === "error")
                        ? "error"
                        : "presenting";
                  if (msg.role === "user")
                    return (
                      <div className="g-msg user" key={i}>
                        {msg.content}
                      </div>
                    );
                  return (
                    <div key={i} className="g-msg assistant">
                      <div className="author">
                        <Mascot mood={mood} />
                        <b>Genie</b>
                        <ModeDetails provider={msg.usage?.provider} />
                        {!working && (
                          <ReadReply
                            disabled={busy}
                            v={voice}
                            revision={msg.revision}
                            events={msg.events}
                          />
                        )}
                      </div>
                      {msg.content && <p>{displayText(msg.content)}</p>}
                      {active &&
                        msg.events.some(
                          (v) =>
                            v.type === "tool_completed" &&
                            v.data.tool === "search_restaurants" &&
                            v.data.success,
                        ) &&
                        !msg.events.some(
                          (v) =>
                            v.type === "meal_plan" ||
                            v.type === "recommendations" ||
                            v.type === "cart_updated",
                        ) && (
                          <button onClick={() => go("Explore")}>
                            Browse eligible meals
                          </button>
                        )}
                      <ToolActivity
                        events={msg.events}
                        pending={last ? pending : undefined}
                      />
                      {msg.events.map((e, j) => {
                        switch (e.type) {
                          case "meal_plan":
                            return (
                              <MealCard
                                key={j}
                                p={e.data}
                                active={last && !busy}
                                confirmSwitch={e.data.requiresSwitch}
                                send={send}
                              />
                            );
                          case "recommendations":
                            return (
                              <Recommendations
                                key={j}
                                latest={last}
                                profileRevision={user?.revision}
                                options={e.data}
                                compare={comparison}
                                replace={
                                  replacement?.type === "transaction" &&
                                  replacement.data.kind === "replacement"
                                    ? replacement.data
                                    : undefined
                                }
                                active={
                                  !busy &&
                                  (last ||
                                    (!replacement &&
                                      chat!.memory.transaction?.kind !==
                                        "replacement"))
                                }
                                filters={last ? chat!.memory.filters : {}}
                                cart={basket}
                                send={send}
                              />
                            );
                          case "cart_updated":
                            return (
                              <div key={j} className="update">
                                {e.data.items
                                  .map((l) => l.quantity + " × " + l.name)
                                  .join(", ") || "Cart empty"}{" "}
                                · {money(e.data.total_inr)}
                              </div>
                            );
                          case "transaction":
                            return (
                              <TransactionCard
                                key={j}
                                data={e.data}
                                last={last}
                                busy={busy}
                                version={basket?.version}
                                budget={user?.budget}
                                send={send}
                                profile={() => go("Profile")}
                              />
                            );
                          case "recovery":
                            if (
                              msg.events.some((v) => v.type === "transaction")
                            )
                              return null;
                            return (
                              <section key={j} className="warning">
                                <b>{money(e.data.gap)} over budget</b>
                                <p>
                                  {money(e.data.total)} requested ·{" "}
                                  {money(e.data.limit)} limit
                                </p>
                                {e.data.alternatives.map((a) => (
                                  <p key={a}>{displayText(a)}</p>
                                ))}
                              </section>
                            );
                          case "preview_ready":
                          case "second_confirmation_required":
                            return (
                              <Approval
                                key={j}
                                card={e.data}
                                active={
                                  active &&
                                  chat!.renderId === e.data.renderId &&
                                  e.data.version === basket?.version
                                }
                                ack={ack}
                                send={send}
                              />
                            );
                          case "order_placed":
                          case "order_status_updated": {
                            const tracked =
                              tracking.order?.order_id === e.data.order_id
                                ? tracking.order
                                : e.data;
                            return (
                              <Status
                                orders={user ? () => go("Orders") : undefined}
                                key={j}
                                order={tracked}
                                active={active}
                                send={send}
                              />
                            );
                          }
                          case "error":
                            if (
                              active &&
                              [
                                "CONFIRMATION_EXPIRED",
                                "CART_CHANGED",
                                "CONFIRMATION_INVALID",
                              ].includes(e.data.code)
                            )
                              return (
                                <button key={j} onClick={openCart}>
                                  Review current cart
                                </button>
                              );
                            if (
                              active &&
                              [
                                "ITEM_UNAVAILABLE",
                                "RESTAURANT_CLOSED",
                                "RESTAURANT_NOT_FOUND",
                                "DIET_CONFLICT",
                                "ALLERGEN_CONFLICT",
                              ].includes(e.data.code)
                            )
                              return (
                                <button key={j} onClick={() => go("Explore")}>
                                  Explore other meals
                                </button>
                              );
                            if (
                              !active ||
                              ![
                                "MCP_UNAVAILABLE",
                                "MCP_TIMEOUT",
                                "MODEL_UNAVAILABLE",
                              ].includes(e.data.code)
                            )
                              return null;
                            return msg.events.some(
                              (v) =>
                                v.type === "tool_completed" &&
                                ["search_restaurants", "get_menu"].includes(
                                  v.data.tool,
                                ),
                            ) &&
                              !msg.events.some(
                                (v) =>
                                  v.type === "tool_completed" &&
                                  !["search_restaurants", "get_menu"].includes(
                                    v.data.tool,
                                  ),
                              ) ? (
                              <button
                                key={j}
                                onClick={() =>
                                  send(
                                    chat!.messages[i - 1]?.content ?? "",
                                    true,
                                  )
                                }
                              >
                                Retry search
                              </button>
                            ) : (
                              <button key={j} onClick={openCart}>
                                Check your cart
                              </button>
                            );
                        }
                      })}
                    </div>
                  );
                })}
              </div>
            )}
            {progress && (
              <p className="progress" role="status">
                {progress}
              </p>
            )}
            {notice && (
              <p role="alert">
                {notice}{" "}
                {retry && (
                  <button onClick={() => send(retry, true)}>
                    Retry search
                  </button>
                )}
              </p>
            )}
            {tracking.pending && (
              <p role="status">Reconnecting to order updates…</p>
            )}
          </div>
          {hasMessages && (
            <div className="footer">
              {props.hasCart && !reviewing && (
                <div className={"compactCart row " + (hideCart ? "force" : "")}>
                  <button onClick={openCart}>
                    View cart · {money(props.total)}
                  </button>
                  <button
                    disabled={blocked}
                    onClick={() => send("Review order", true)}
                  >
                    Review order
                  </button>
                </div>
              )}
              {composer}
              <small>Illustrative photos · Simulated orders</small>
            </div>
          )}
        </section>
        {basket?.items.length && !hideCart ? (
          <LiveCart
            cart={basket}
            send={send}
            busy={busy}
            reviewing={reviewing}
            open={openCart}
          />
        ) : null}
      </main>
    </Shell>
  );
}
