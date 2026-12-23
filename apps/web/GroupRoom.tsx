import { useState, useEffect, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  ThumbsUp,
  ArrowUp,
  UsersRound,
  Clock3,
  Share2,
  Copy,
  Plus,
  Minus,
  Trash2,
  Sparkles,
} from "lucide-react";
import type { Room } from "@twiggy/commerce";
import type {
  Action,
  Config,
  Preferences,
  Food,
  Outcome,
  Plan,
  Bill,
} from "@twiggy/contracts";
import { money, diet, allergensText, expiry, orderStatus } from "./format";
import { api, message, type Person } from "./client";
import { PreferencesForm, Settings } from "./Together";
import { FoodImage, Mascot } from "./Brand";
import { Timeline } from "./Timeline";
import { useVoice } from "./voice/useVoice";
import { VoiceButtons, VoicePanel } from "./voice/VoicePanel";

type Tab =
  | "Plans"
  | "Menu"
  | "Group bill"
  | "My preferences"
  | "Settings"
  | "Invite"
  | "Activity";
const warnings: Record<string, string> = {
  GROUP_CHANGED:
    "The table changed. Check the latest choices before trying again.",
  GROUP_LOCKED: "Editing is locked. Ask the host to reopen the table.",
  INVITE_UNAVAILABLE: "Ask for a fresh invitation.",
  INVALID_INPUT: "Check the fields and choose a valid quantity and recipients.",
  HOST_LIMIT: "Keep the group budget within your saved spending limit.",
  READINESS_REQUIRED:
    "Fill every seat, resolve any conflicts and confirm all shares.",
  DEADLINE: "No longer within the arrival window. Review timing in Settings.",
  WITHDRAW_FIRST:
    "Ask affected diners to withdraw readiness before replacing selections.",
  MCP_UNAVAILABLE:
    "The ordering service is unavailable. Check the bill before retrying.",
  DATABASE_UNAVAILABLE:
    "Storage is unavailable. Reconnect and check the latest bill.",
  INDIVIDUAL_LIMIT:
    "One share exceeds a diner’s limit. Try a lower-cost dish or a host-sponsored item.",
  RECIPIENT_CONFLICT:
    "A diner needs another eligible dish. Review recipients or search for a shared alternative.",
  PREFERENCES_REQUIRED: "Everyone who joined needs to finish My preferences.",
  RESTAURANT_CONFLICT:
    "This comes from a different kitchen. Preview a full replacement before switching.",
  GROUP_UNAVAILABLE: "This table is unavailable. Check your membership.",
  CONFIRMATION_EXPIRED:
    "Review expired. Reopen editing and request a fresh bill.",
  UNAVAILABLE:
    "One selection is unavailable. Remove it and make another choice.",
  MISSING_SELECTION: "Choose a dish for your seat first.",
  PLAN_CHANGED: "The proposal is stale. Ask for fresh plans.",
  POLL_CLOSED: "Voting is closed. Ask the host to reopen editing.",
  ORDER_FINAL: "This order has already been submitted. Check tracking.",
  ORDER_NOT_CANCELLABLE: "Preparation has begun. Check tracking.",
  UNAUTHORIZED: "Sign in again to restore your group.",
};
const cash = (p: number) => money(p / 100);
function Info({ d }: { d: Food }) {
  return (
    <div className="tg-food">
      <FoodImage name={d.name} />
      <div>
        <strong>{d.name}</strong>
        <p>
          {diet(d.diet)}
          {d.jain ? " · Jain friendly" : ""} · Spice {d.spice}/5 · ★ {d.rating}
        </p>
        <small>
          {d.allergens.length
            ? "Lists " + allergensText(d.allergens)
            : "No allergens listed"}
        </small>
      </div>
    </div>
  );
}
function invitationOrigin() {
  try {
    const u = new URL(import.meta.env.VITE_TOGETHER_ORIGIN || location.origin);
    if (u.protocol === "https:" || u.origin === location.origin)
      return u.origin;
  } catch {
    /* Invalid configuration falls back to the same origin. */
  }
  return location.origin;
}
function renderClock(v: Date | string) {
  return new Date(v).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
type Result = Outcome & {
  invite?: string;
  ack?: string;
  draft?: Preferences;
  settings?: Config;
  intent?: string;
  offer?: Action;
  revision?: number;
};
export function Workspace({
  user,
  id,
  blocked,
}: {
  user: Person;
  id: string;
  blocked: boolean;
}) {
  const path = "/together/" + id;
  const [r, set] = useState<Room>(),
    [busy, working] = useState(false),
    [error, fail] = useState(""),
    [tab, change] = useState<Tab>("Plans"),
    [online, presence] = useState<string[]>([]),
    [live, connected] = useState(false);
  const [text, write] = useState(""),
    [answer, say] = useState(""),
    [code, invite] = useState(""),
    [foods, list] = useState<Food[]>([]),
    [query, search] = useState(""),
    [shared, share] = useState(false),
    [conflict, replan] = useState(""),
    [draft, edit] = useState<Preferences>(),
    [cfg, settings] = useState<Config>(),
    [review, proof] = useState<Result>(),
    [ack, rendered] = useState(""),
    [now, clock] = useState(Date.now()),
    [target, replace] = useState<string>(),
    [choice, choose] = useState<Food>(),
    [preferred, prefer] = useState("");
  const [dialogue, remember] = useState<{ question: string; reply: string }[]>(
    [],
  );
  const [offer, pending] = useState<Result>();
  const voice = useVoice(id, blocked, busy);
  useEffect(() => {
    choose(undefined);
    list([]);
  }, [r?.version, JSON.stringify(r?.saved)]);
  const top = useRef<HTMLDivElement>(null),
    seq = useRef(0),
    latestApplied = useRef(0),
    active = useRef(false);
  function go(next: Tab) {
    change(next);
    say("");
    fail("");
    replan("");
    choose(undefined);
    replace(undefined);
    requestAnimationFrame(() =>
      top.current?.scrollIntoView({ block: "start" }),
    );
  }
  const [expiredVote, flagExpiry] = useState<number>();
  // Re-fetch when a plan or the bill crosses a deadline, even without an SSE edit.
  useEffect(() => {
    if (!r?.c.deadline || r.order) return;
    const end = Date.parse(r.c.deadline);
    const at = serverNow();
    const delays = [
      ...r.plans.map((p) => p.eta),
      ...(r.bill.items.length && !r.bill.issues.includes("DEADLINE")
        ? [r.bill.eta]
        : []),
    ].map((eta) => end - eta * minute - at);
    const next = Math.min(...delays);
    const refreshTiming = () => {
      void refresh()
        .then((next) => {
          if (next.version === r.version && next.plans.length < r.plans.length)
            flagExpiry(r.version);
        })
        .catch(() => connected(false));
    };
    const timer = Number.isFinite(next)
      ? window.setTimeout(
          refreshTiming,
          Math.min(2147483647, Math.max(1500, next + 1100)),
        )
      : undefined;
    window.addEventListener("focus", refreshTiming);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refreshTiming);
    };
  }, [r]);
  async function refresh() {
    const n = ++seq.current;
    const data = await api<Room>(path);
    // A later SSE refresh may still be in flight when a write finishes.
    // Apply the committed version now. Never regress to an older response.
    if (n > latestApplied.current) {
      latestApplied.current = n;
      set((old) => (old && old.version > data.version ? old : data));
    }
    return data;
  }
  useEffect(() => {
    const events = new EventSource("/api" + path + "/events");
    const load = () =>
      void refresh().catch((e) => {
        if (["UNAUTHORIZED", "GROUP_UNAVAILABLE"].includes(message(e).code))
          set(undefined);
        fail(warnings[message(e).code] ?? "Reconnect to refresh this group.");
      });
    // The initial event always contains a fresh membership stamp. Avoid
    // racing its fetch with a duplicate full read on every room entry.
    const initial = window.setTimeout(load, 1500);
    events.onmessage = (e) => {
      clearTimeout(initial);
      presence(JSON.parse(e.data).online);
      connected(true);
      load();
    };
    events.addEventListener("gone", () => {
      clearTimeout(initial);
      events.close();
      latestApplied.current = ++seq.current;
      set(undefined);
      fail("This seat is no longer available. Sign in or check membership.");
    });
    events.onerror = () => {
      connected(false);
      if (events.readyState === 2) load();
    };
    const timer = setInterval(() => clock(Date.now()), 1000);
    return () => {
      clearInterval(timer);
      clearTimeout(initial);
      events.close();
      latestApplied.current = ++seq.current;
    };
  }, [id]);
  useEffect(() => {
    rendered("");
    if (
      !review?.proof ||
      review.version !== r?.version ||
      !r.seats.every((m) => m.ready)
    )
      return;
    let alive = true;
    const frame = requestAnimationFrame(() => {
      if (document.visibilityState === "visible")
        void api<Result>(
          path + "/action",
          {
            version: review.version,
            action: { op: "ack", proof: review.proof },
          },
          user.csrf,
        )
          .then((v) => {
            if (alive) rendered(v.ack ?? "");
          })
          .catch(() => fail("Reopen editing and review the updated bill."));
    });
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
    };
  }, [review, r?.version, r?.seats.every((m) => m.ready)]);
  async function doIt(action: Action | string) {
    if (active.current || !r) return;
    active.current = true;
    working(true);
    pending(undefined);
    fail("");
    replan("");
    say("");
    const chat = typeof action === "string";
    try {
      const result = await api<Result>(
        path + (chat ? "/chat" : "/action"),
        { version: r.version, ...(chat ? { text: action } : { action }) },
        user.csrf,
      );
      if (!chat && action.op === "leave") {
        location.hash = "together";
        return;
      }
      if (result.proof) {
        clock(Date.now());
        proof(result);
        go("Group bill");
      }
      if (result.invite) invite(result.invite);
      if (!chat && action.op === "revoke") invite("");
      if (
        !chat &&
        ["line", "apply", "remove", "preferences", "config", "reopen"].includes(
          action.op,
        )
      ) {
        go(
          action.op === "preferences" || action.op === "config"
            ? "Plans"
            : "Group bill",
        );
        edit(undefined);
        settings(undefined);
        list([]);
      }
      if (chat) {
        remember((old) => [
          ...old.slice(-4),
          { question: action, reply: result.message },
        ]);
        write("");
        if (result.offer) pending(result);
        if (result.draft) {
          edit(result.draft);
          go("My preferences");
        }
        if (result.settings) {
          settings(result.settings);
          go("Settings");
        }
        if (["bill", "share"].includes(result.intent ?? "")) go("Group bill");
        if (
          ["fast", "plan", "value", "popular"].includes(result.intent ?? "")
        ) {
          prefer(result.intent ?? "");
          go("Plans");
        }
      }
      if (result.menu) {
        list(result.menu);
        if (chat) {
          go("Menu");
          share(result.intent === "shared");
        }
      }
      if (result.plans) go("Plans");
      say(chat ? "" : result.message);
      await refresh();
    } catch (e) {
      const p = message(e);
      if (p.code === "RESTAURANT_CONFLICT") replan(choice?.restaurant ?? "");
      fail(
        p.code === "BUDGET_EXCEEDED"
          ? "That would cost " +
              money(p.proposed_inr!) +
              " · " +
              money(p.shortfall_inr!) +
              " over. Try fewer portions or Best value."
          : (warnings[p.code] ??
              p.code.replaceAll("_", " ").toLowerCase() +
                ". Refresh the bill before retrying."),
      );
      await refresh().catch(() => connected(false));
    } finally {
      working(false);
      active.current = false;
    }
  }
  if (!r) return <p role="status">{error || "Opening your table…"}</p>;
  const me = r.seats.find((m) => m.id === r.me)!,
    admin = r.me === r.host,
    open = r.state === "OPEN",
    done = r.order || ["ENDED", "EXPIRED"].includes(r.state),
    bill = r.bill,
    c = r.c;
  const names = (ids: string[]) =>
    ids.map((i) => r.seats.find((m) => m.id === i)?.name).join(", ");
  const url = new URL("/#together/join/" + code, invitationOrigin()).href;
  const ready = r.seats.every((m) => m.ready) && r.complete;
  const lead = Math.max(...r.plans.map((p) => p.votes), 0);
  const canEdit =
    open && !r.myPreferences?.unresolved && !!me.done && (admin || c.allow);
  const missing = c.size - r.seats.length;
  const tabs: Tab[] = [
    "Plans",
    "Menu",
    "Group bill",
    "My preferences",
    ...(admin ? (["Invite", "Settings"] as Tab[]) : []),
    "Activity",
  ];
  const shown =
    done || (!open && tab !== "Activity" && tab !== "My preferences")
      ? "Group bill"
      : !me.done && tab === "Plans"
        ? "My preferences"
        : tab;
  const current = review?.version === r.version ? review : undefined;
  const editLine = (l: Bill["items"][number], quantity: number) =>
    doIt({
      op: "line",
      dish: l.dish,
      id: l.id,
      to: l.to,
      sponsor: l.sponsor,
      quantity,
    });
  const order = !!r.order;
  function planCard(p: Plan) {
    const d = p.items[0],
      diff = p.eta - bill.eta;
    return (
      <article className="tg-card tg-stack" key={p.key}>
        <div className="tg-row tg-between">
          <div className="tg-row">
            {p.labels.map((x) => (
              <b className="tg-chip" key={x}>
                {x}
              </b>
            ))}
            {lead > 0 && lead === p.votes && (
              <b className="tg-green">
                {r!.plans.filter((x) => x.votes === lead).length > 1
                  ? "Tied lead"
                  : "Most liked"}
              </b>
            )}
          </div>
          <strong>
            {p.votes} {p.votes === 1 ? "vote" : "votes"}
          </strong>
        </div>
        <div className="tg-row tg-between">
          <h2>{d.venue}</h2>
          <b>
            {cash(p.total)} · {p.eta} min
          </b>
        </div>
        <p>
          <Arrival eta={p.eta} deadline={c.deadline} />
          {d.cuisine} · ★ {d.stars} ·{" "}
          {new Set(p.items.flatMap((i) => i.to)).size} joined diners covered ·{" "}
          {cash(c.budget - p.total)} left
        </p>
        <div className="tg-plan">
          {p.items.map((i) => (
            <div key={i.id}>
              <small>
                {names(i.to)} · {cash(i.price)}
              </small>
              <Info d={i} />
            </div>
          ))}
        </div>
        {p.labels.some((x) => x.includes("suggestion")) ? (
          <p>
            {p.items.length}{" "}
            {p.items.length === 1 ? "order unit" : "order units"} for{" "}
            {r!.seats.length} recipients. Confirm portions before accepting.
          </p>
        ) : (
          <p>
            One eligible selection per joined diner. {p.matches} taste or
            cuisine matches.{" "}
            {p.matches < p.items.length ? "Some preferences may be unmet." : ""}
          </p>
        )}
        {bill.items.length > 0 && (
          <div className="tg-note">
            {bill.items.length === 1
              ? "Replace 1 line"
              : "Replace all " + bill.items.length + " lines"}{" "}
            from {bill.items[0].venue} for {names(r!.seats.map((s) => s.id))}.{" "}
            {cash(bill.total)} → {cash(p.total)} · {diff >= 0 ? "+" : ""}
            {diff} min. Everyone reviews again.
          </div>
        )}
        <div className="tg-row">
          <button
            disabled={!open || r!.pollClosed || !me.done}
            aria-pressed={p.key === r!.vote}
            onClick={() =>
              doIt({ op: "vote", plan: p.key === r!.vote ? null : p.key })
            }
          >
            <ThumbsUp />
            {p.key === r!.vote ? "Withdraw vote" : "Vote for this"}
          </button>
          {admin && open && (
            <button
              className="primary"
              onClick={() => {
                if (
                  !bill.items.length ||
                  confirm(
                    "Replace the full group cart with these selections and request new reviews?",
                  )
                )
                  void doIt({ op: "apply", plan: p.key });
              }}
            >
              {bill.items.length ? "Replace group cart" : "Apply plan"}
            </button>
          )}
        </div>
      </article>
    );
  }
  return (
    <>
      <div className="tg-head" data-version={r.version}>
        <div>
          <h1>{c.name}</h1>
          <p>
            {r.city} · {r.seats.length} of {c.size} joined ·{" "}
            {c.equal ? "Equal split" : "By item"} ·{" "}
            {live ? "Live" : "Reconnecting…"}
          </p>
        </div>
        <div className="tg-row">
          {admin && open && (
            <button className="primary" onClick={() => go("Invite")}>
              <UsersRound />
              Invite friends
            </button>
          )}
          <button className="tg-chip" onClick={() => go("Group bill")}>
            {cash(bill.total)} of {cash(c.budget)}
          </button>
        </div>
      </div>
      {!done && (
        <div className="tg-seats-mini" aria-label="Joined diners">
          {r.seats.map((m) => (
            <span key={m.id} title={m.name}>
              {m.name[0]}
              {m.ready ? " ✓" : ""}
            </span>
          ))}
          <progress aria-label="Budget" value={bill.total} max={c.budget} />
        </div>
      )}
      <div className="tg-grid">
        <div className="tg-stack">
          {!done && (
            <section className="tg-assist">
              <div className="tg-row">
                <Mascot mood={busy ? "thinking" : "presenting"} />
                <div>
                  <h3>Plan with Genie</h3>
                  <small>Private · Local assistant mode</small>
                </div>
              </div>
              {dialogue.length > 0 && (
                <details className="tg-chat" open>
                  <summary>Private conversation</summary>
                  <div aria-live="polite" aria-relevant="additions text">
                    {dialogue.slice(-3).map((x, i) => (
                      <div key={i}>
                        <b>{x.question}</b>
                        <p>{x.reply}</p>
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {offer?.offer && offer.revision === r.version && open && (
                <div className="tg-row">
                  <button
                    className="primary"
                    onClick={() => doIt(offer.offer!)}
                  >
                    Apply my edit
                  </button>
                  <button onClick={() => pending(undefined)}>
                    Keep current items
                  </button>
                </div>
              )}
              <div className="tg-ask">
                <input
                  maxLength={400}
                  aria-label="Ask group Genie"
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.nativeEvent.isComposing &&
                      !busy &&
                      text.trim()
                    )
                      void doIt(text);
                  }}
                  placeholder="Ask Genie…"
                  value={text}
                  onChange={(e) => write(e.target.value)}
                />
                <VoiceButtons v={voice} disabled={busy} />
                <button
                  className="primary"
                  disabled={busy || !text.trim()}
                  aria-label="Ask Together"
                  onClick={() => doIt(text)}
                >
                  <ArrowUp />
                </button>
              </div>
              <VoicePanel
                v={voice}
                ready={false}
                send={(s) => {
                  voice.close();
                  void doIt(s);
                }}
              />
            </section>
          )}
          <div ref={top} className="tg-stack tg-anchor">
            {!done && (
              <div className="tg-tabs">
                {tabs.map((t) => (
                  <button
                    key={t}
                    aria-pressed={shown === t}
                    onClick={() => go(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            <div aria-live="polite">
              {error ? (
                <div role="alert" className="tg-warn">
                  {error}{" "}
                  {error === warnings.RECIPIENT_CONFLICT && open && (
                    <button
                      onClick={() => {
                        go("Menu");
                        share(true);
                        search("");
                        void doIt({ op: "menu", query: "", shared: true });
                      }}
                    >
                      Show shared alternatives
                    </button>
                  )}
                  {conflict && (
                    <button
                      onClick={() => doIt({ op: "plan", restaurant: conflict })}
                    >
                      Preview replacement
                    </button>
                  )}
                </div>
              ) : answer || busy ? (
                <div className="tg-note">
                  {busy ? "Checking your table…" : answer}
                </div>
              ) : null}
            </div>
            {open && expiredVote === r.version && (
              <div className="tg-note" role="status">
                Some plans no longer fit. Your selections are unchanged.{" "}
                <button onClick={() => doIt({ op: "plan" })}>
                  Refresh eligible plans
                </button>
              </div>
            )}
            {!done && c.deadline && <p>Group · {byLabel(c.deadline)}</p>}
            {!done && bill.issues.includes("DEADLINE") && (
              <div className="tg-warn" role="status">
                The shared estimate no longer fits. Your selections are saved.{" "}
                {open ? (
                  <button onClick={() => doIt({ op: "plan" })}>
                    Check faster plans
                  </button>
                ) : (
                  "Ask the host to reopen editing."
                )}{" "}
                {open && admin && (
                  <button onClick={() => go("Settings")}>
                    Revise deadline
                  </button>
                )}
              </div>
            )}
            {bill.issues.length > 0 && (
              <p className="tg-warn">
                {warnings[bill.issues[0]] ?? "Review the shared bill."} Checkout
                blocked.
              </p>
            )}
          </div>
          {r.myPreferences?.unresolved && (
            <p className="tg-warn">
              Unverified allergy. Ordering is blocked for this seat for the
              session.
            </p>
          )}
          <div className="tg-stack" inert={busy}>
            {shown === "Invite" && (
              <section className="tg-card tg-stack">
                <h2>Bring friends to your table</h2>
                <p>
                  Each person needs a separate signed-in account. A new link
                  invalidates the previous one.
                </p>
                {code &&
                  r.inviteUntil &&
                  Date.parse(String(r.inviteUntil)) > now && (
                    <>
                      <div className="tg-qr">
                        <QRCodeSVG
                          value={url}
                          size={185}
                          marginSize={3}
                          title="Join invitation QR code"
                        />
                      </div>
                      <input readOnly value={url} aria-label="Invitation URL" />
                      <div className="tg-row">
                        <button
                          onClick={() =>
                            navigator.clipboard.writeText(url).then(
                              () => say("Link copied."),
                              () => fail("Select and copy the link manually."),
                            )
                          }
                        >
                          <Copy />
                          Copy link
                        </button>
                        {!!navigator.share && (
                          <button
                            onClick={() =>
                              void navigator.share({ url }).catch(() => {})
                            }
                          >
                            <Share2 />
                            Share
                          </button>
                        )}
                      </div>
                    </>
                  )}
                {["localhost", "127.0.0.1", "[::1]"].includes(
                  new URL(url).hostname,
                ) && (
                  <div className="tg-note">
                    Local link · works only on this computer. Use another
                    browser profile.
                  </div>
                )}
                {r.inviteUntil && (
                  <p>
                    Invitation valid until {renderClock(r.inviteUntil)}. Only
                    the browser that generated it holds the link.
                  </p>
                )}
                <div className="tg-row">
                  <button
                    disabled={!open}
                    className="primary"
                    onClick={() => doIt({ op: "invite" })}
                  >
                    {r.inviteUntil ? "Regenerate link" : "Create invite link"}
                  </button>
                  {r.inviteUntil && (
                    <button onClick={() => doIt({ op: "revoke" })}>
                      Revoke link
                    </button>
                  )}
                </div>
              </section>
            )}
            {shown === "Settings" && (
              <Settings
                user={user}
                key={JSON.stringify(cfg)}
                initial={cfg ?? c}
                submit={(config) => doIt({ op: "config", config })}
              />
            )}
            {shown === "My preferences" && (
              <PreferencesForm
                key={JSON.stringify(draft)}
                saved={r.saved}
                value={draft ?? r.myPreferences}
                save={(prefs) => doIt({ op: "preferences", prefs })}
              />
            )}
            {shown === "Plans" && (
              <>
                <section className="tg-card tg-stack">
                  <h2>
                    {r.plans.length
                      ? "Compare the kitchens"
                      : "What should we share?"}
                  </h2>
                  <p>
                    {missing
                      ? missing +
                        " seats still open. Plans cover joined diners only. "
                      : ""}{" "}
                    {r.seats.some((s) => !s.done)
                      ? "Waiting for private preferences."
                      : "Compare cost, delivery and preference matches at one restaurant."}
                  </p>
                  <div className="tg-row">
                    <button
                      className="primary"
                      disabled={r.pollClosed || r.seats.some((s) => !s.done)}
                      onClick={() => doIt({ op: "plan" })}
                    >
                      <Sparkles />
                      Plan our meal
                    </button>
                    {admin && !!r.plans.length && (
                      <button
                        onClick={() =>
                          doIt({ op: r.pollClosed ? "reopen" : "close" })
                        }
                      >
                        {r.pollClosed ? "Reopen voting" : "Close voting"}
                      </button>
                    )}
                  </div>
                </section>
                {[...r.plans]
                  .sort((a, b) =>
                    preferred === "fast"
                      ? a.eta - b.eta
                      : preferred === "value"
                        ? a.total - b.total
                        : b.votes - a.votes,
                  )
                  .map(planCard)}
              </>
            )}

            {shown === "Menu" && (
              <section className="tg-card tg-stack">
                <h2>{target ? "Replace my selection" : "Find a dish"}</h2>
                <form
                  className="tg-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    choose(undefined);
                    void doIt({ op: "menu", query, shared });
                  }}
                >
                  <div className="tg-ask">
                    <input
                      aria-label="Find a dish"
                      maxLength={60}
                      placeholder="Dish, cuisine or restaurant"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                    <button className="primary" disabled={!me.done}>
                      Search menu
                    </button>
                  </div>
                  <label>
                    <input
                      type="checkbox"
                      checked={shared}
                      onChange={(e) => {
                        list([]);
                        choose(undefined);
                        share(e.target.checked);
                      }}
                    />{" "}
                    Eligible for everyone
                  </label>
                </form>
                {choice ? (
                  <form
                    key={choice.dish}
                    className="tg-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void doIt({
                        op: "line",
                        id: target,
                        dish: choice.dish,
                        to: f.getAll("who").map(String),
                        quantity: Number(f.get("qty")),
                        sponsor: f.has("sponsor"),
                      });
                    }}
                  >
                    <Info d={choice} />
                    <p>
                      {choice.venue} · {cash(choice.price)} · {choice.eta} min
                    </p>
                    <label>
                      Portions
                      <input
                        type="number"
                        name="qty"
                        min={1}
                        max={50}
                        defaultValue={
                          bill.items.find((i) => i.id === target)?.quantity ?? 1
                        }
                        required
                      />
                    </label>
                    <fieldset>
                      <legend>Who will eat this?</legend>
                      {r.seats.map((s) => (
                        <label key={s.id}>
                          <input
                            type="checkbox"
                            name="who"
                            value={s.id}
                            defaultChecked={
                              bill.items
                                .find((i) => i.id === target)
                                ?.to.includes(s.id) ??
                              (shared || s.id === me.id)
                            }
                          />{" "}
                          {s.name}
                        </label>
                      ))}
                    </fieldset>
                    {admin && (
                      <label>
                        <input
                          type="checkbox"
                          name="sponsor"
                          defaultChecked={
                            bill.items.find((i) => i.id === target)?.sponsor
                          }
                        />{" "}
                        I’ll sponsor this line
                      </label>
                    )}
                    <div className="tg-row">
                      <button className="primary" disabled={!canEdit}>
                        {target ? "Confirm replacement" : "Add to group"}
                      </button>
                      <button type="button" onClick={() => choose(undefined)}>
                        Back to results
                      </button>
                    </div>
                  </form>
                ) : (
                  foods.map((d) => (
                    <div key={d.dish} className="tg-item">
                      <Info d={d} />
                      <p>
                        {d.venue} · {cash(d.price)} · {d.eta} min
                      </p>
                      <div className="tg-row">
                        <button disabled={!canEdit} onClick={() => choose(d)}>
                          Choose {d.name}
                        </button>
                        <button
                          disabled={r.pollClosed}
                          onClick={() =>
                            doIt({ op: "plan", dish: d.dish, everyone: shared })
                          }
                        >
                          {shared ? "Propose sharing" : "Propose to group"}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </section>
            )}
            {shown === "Group bill" && (
              <>
                {order && (
                  <div className="tg-card tg-stack">
                    <h2>{orderStatus(r.state)}</h2>
                    <p>
                      Simulated group order · {bill.eta} min estimated delivery
                    </p>
                    <Timeline
                      status={r.state}
                      events={r.events!.map((e) => ({
                        status: e.status,
                        createdAt: e.time,
                      }))}
                    />
                    {admin && ["PLACED", "ACCEPTED"].includes(r.state) && (
                      <button
                        onClick={() => {
                          if (confirm("Cancel this order for everyone?"))
                            void doIt({ op: "cancel" });
                        }}
                      >
                        Cancel group order
                      </button>
                    )}
                  </div>
                )}
                <section className="tg-card tg-stack">
                  <h2>
                    {order
                      ? "Order summary"
                      : done
                        ? r.state
                        : open
                          ? "Shared cart"
                          : r.state === "SECOND"
                            ? "Step 2 of 2 · Confirm high-value order"
                            : r.state === "REVIEW"
                              ? bill.total > 200000
                                ? "Step 1 of 2 · Review your order"
                                : "Review your order"
                              : "Editing locked"}
                  </h2>
                  {!open && !done && (
                    <p>
                      No order has been placed yet.{" "}
                      {admin
                        ? "Review all items before approving."
                        : "Waiting for the host."}
                    </p>
                  )}
                  {!bill.items.length ? (
                    <p>
                      Add your own selection from Menu or apply a meal plan.
                    </p>
                  ) : (
                    <h3>
                      {bill.items[0].venue} · ★ {bill.items[0].stars} ·{" "}
                      {bill.eta} min
                    </h3>
                  )}
                  {!done && bill.items.length > 0 && (
                    <Arrival eta={bill.eta} deadline={c.deadline} />
                  )}
                  {bill.items.map((l) => (
                    <div key={l.id} className="tg-item">
                      <Info d={l} />
                      <p>
                        {names(l.to)} · {l.quantity} × {cash(l.price)} ={" "}
                        <b>{cash(l.quantity * l.price)}</b>{" "}
                        {l.sponsor ? "· Host sponsored" : ""}
                      </p>
                      {canEdit && l.owner === me.id && (
                        <div className="tg-row">
                          <button
                            aria-label="Decrease"
                            disabled={l.quantity === 1}
                            onClick={() => editLine(l, l.quantity - 1)}
                          >
                            <Minus />
                          </button>
                          {l.quantity}
                          <button
                            aria-label="Increase"
                            onClick={() => editLine(l, l.quantity + 1)}
                          >
                            <Plus />
                          </button>
                          <button
                            onClick={() => {
                              go("Menu");
                              replace(l.id);
                              choose(l);
                            }}
                          >
                            Recipients
                          </button>
                          <button
                            onClick={() => {
                              go("Menu");
                              replace(l.id);
                              list([]);
                            }}
                          >
                            Replace
                          </button>
                          <button
                            aria-label="Remove item"
                            onClick={() => doIt({ op: "remove", id: l.id })}
                          >
                            <Trash2 />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  <h3>Simulated split · {c.equal ? "Equal" : "By item"}</h3>
                  {r.seats.map((m) => (
                    <div key={m.id} className="tg-row tg-between">
                      <span>
                        {m.name}
                        {m.id === r.me ? " (you)" : ""}
                      </span>
                      <b>{cash(bill.costs[m.id])}</b>
                    </div>
                  ))}
                  <p>
                    Shared items are divided between recipients. Extra paise go
                    to the first seats by stable ID. Sponsored lines go to the
                    host before splitting.
                  </p>
                  <div className="tg-row tg-between">
                    <h2>Total {cash(bill.total)}</h2>
                    <b>{cash(c.budget - bill.total)} left</b>
                  </div>
                  <p>
                    {admin && r.location ? r.location + " · " : ""}
                    {r.city} · No payments or real deliveries.
                  </p>
                  {!done && admin && (
                    <div className="tg-row">
                      {["OPEN", "LOCKED"].includes(r.state) && (
                        <button
                          className="primary"
                          disabled={!ready}
                          onClick={() => doIt({ op: "preview" })}
                        >
                          Review group order
                        </button>
                      )}
                      {open && ready && (
                        <button onClick={() => doIt({ op: "lock" })}>
                          Lock editing
                        </button>
                      )}
                      {current?.proof && current.until && (
                        <>
                          <b>
                            <Clock3 />
                            {expiry(
                              current.until,
                              Math.max(now, Date.parse(current.until) - 300000),
                            ) ?? "Expired · reopen to review"}
                          </b>
                          <button
                            className="primary"
                            key={current.proof}
                            disabled={
                              !ack ||
                              Date.parse(current.until) <= now ||
                              !estimate(bill.eta, c.deadline, serverNow()).fits
                            }
                            onClick={() =>
                              doIt({
                                op: "approve",
                                proof: current.proof!,
                                ack,
                              })
                            }
                          >
                            {current.stage === 2
                              ? "Confirm high-value order"
                              : bill.total > 200000
                                ? "First approval"
                                : "Place simulated order"}{" "}
                            · {cash(bill.total)}
                          </button>
                        </>
                      )}
                      {!open && (
                        <button onClick={() => doIt({ op: "reopen" })}>
                          Reopen editing
                        </button>
                      )}
                    </div>
                  )}
                </section>
              </>
            )}
            {shown === "Activity" && (
              <section className="tg-card tg-stack">
                <h2>Across the table</h2>
                {r.activity.map((e) => (
                  <p key={e.v}>
                    {renderClock(e.at)} · {e.text}
                  </p>
                ))}
              </section>
            )}
          </div>
        </div>
        <aside className="tg-stack">
          <div className="tg-card tg-stack">
            <div className="tg-row tg-between">
              <h3>Group spending</h3>
              <strong>{cash(bill.total)}</strong>
            </div>
            <progress
              aria-label="Group budget spent"
              max={c.budget}
              value={bill.total}
            />
            <p>
              {cash(c.budget - bill.total)} left ·{" "}
              {cash(c.target ?? Math.round(c.budget / c.size))} suggested each
              {c.cap ? " · " + cash(c.cap) + " cap" : ""}
            </p>
            <button className="tg-note" onClick={() => go("Group bill")}>
              Your share {cash(bill.costs[r.me])} <span>View bill</span>
            </button>
            {!done && (me.ready || open) && (
              <button
                className={me.ready ? "" : "primary"}
                disabled={
                  busy ||
                  (!me.ready &&
                    (!bill.items.some((i) => i.to.includes(r.me)) ||
                      !!bill.issues.length))
                }
                onClick={() => doIt({ op: me.ready ? "withdraw" : "ready" })}
              >
                {me.ready
                  ? "Withdraw readiness"
                  : "Ready · accept " + cash(bill.costs[r.me])}
              </button>
            )}
          </div>
          <section className="tg-card tg-stack">
            <h3>At the table</h3>
            {r.seats.map((m) => (
              <div key={m.id} className="tg-seat">
                <b>{m.name.slice(0, 1).toUpperCase()}</b>
                <div>
                  <strong>{m.name}</strong> {m.id === r.host ? "· Host" : ""}
                  <p>
                    {live && !online.includes(m.id)
                      ? "Disconnected"
                      : m.ready
                        ? "Ready"
                        : !m.done
                          ? "Choosing preferences"
                          : bill.items.some((i) => i.to.includes(m.id))
                            ? "Has food"
                            : "Choosing food"}
                  </p>
                </div>
                {m.ready && <Check className="tg-green" />}
                {open && admin && m.id !== me.id && (
                  <button
                    aria-label={"Remove " + m.name}
                    onClick={() => {
                      if (
                        confirm(
                          "Remove this diner and all lines they own or share? Everyone must review again.",
                        )
                      )
                        void doIt({ op: "kick", seat: m.id });
                    }}
                  >
                    <Minus />
                  </button>
                )}
              </div>
            ))}
            {missing > 0 && <small>{missing} seats available</small>}
            {open && (
              <button
                onClick={() => {
                  if (
                    confirm(
                      admin
                        ? "End the session and stop all group edits?"
                        : "Leave and remove all items you own or share?",
                    )
                  )
                    void doIt({ op: admin ? "end" : "leave" });
                }}
              >
                {admin ? "End session" : "Leave group"}
              </button>
            )}
          </section>
          <p aria-live="polite" className="tg-muted">
            {r.activity[0]?.text}
          </p>
          <small>
            Only listed allergens can be checked. Cross-contact is unknown.
            Review every selection. No real charges.
          </small>
        </aside>
      </div>
    </>
  );
}
import { Arrival, byLabel } from "./Arrival";
import { serverNow } from "./client";
import { estimate, minute } from "@twiggy/contracts/options";
