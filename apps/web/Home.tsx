import { matchesTaste } from "@twiggy/contracts/options";
import {
  money,
  diet,
  minutes,
  allergen,
  allergensText,
  spiceLimit,
} from "./format";
import {
  mealTags,
  periodMeal,
  dishFamily,
  type Period,
} from "@twiggy/contracts/options";
import { byLabel, usePeriod } from "./Arrival";
import { useEffect, useState, useRef } from "react";
import { TasteHome } from "./Taste";
import type { Taste, Results } from "@twiggy/commerce";
import type { Memory } from "../server/genie/state";
import {
  ArrowUp,
  SlidersHorizontal,
  Square,
  Flame,
  Timer,
  Shuffle,
  CakeSlice,
  UsersRound,
  ChevronRight,
  ChevronLeft,
  Star,
  Clock3,
  Plus,
  History,
  Leaf,
  Check,
} from "lucide-react";
import { api, type Person } from "./client";
import { FoodImage, LoadingState, Mascot } from "./Brand";
export type Send = (text: string, button?: boolean) => void;
export type Filters = Memory["filters"];
export function preferences(f: Filters) {
  return [
    f.diet && diet(f.diet),
    ...(f.taste_preferences ?? []),
    f.cuisine,
    ...(f.exclude_allergens ?? []).map((a) => "No " + allergen(a)),
    f.under_price
      ? "Under " + money(f.under_price)
      : f.max_price !== undefined
        ? "Up to " + money(f.max_price)
        : null,
    f.max_spice !== undefined ? spiceLimit(f.max_spice, true) : null,
    f.min_spice !== undefined ? spiceLimit(f.min_spice, false) : null,
    f.deliver_by
      ? byLabel(f.deliver_by)
      : f.max_eta_minutes !== undefined
        ? "Within " + minutes(f.max_eta_minutes)
        : f.priority === "eta"
          ? "Fast delivery"
          : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function GenieComposer({
  voice,
  jump,
  chatId,
  draft,
  write,
  busy,
  stop,
  send,
  filters,
  user,
  profile,
}: {
  voice: React.ReactNode;
  jump: React.ReactNode;
  chatId?: string;
  draft: string;
  write: (s: string) => void;
  busy: boolean;
  stop: () => void;
  send: Send;
  filters: Filters;
  user: Person | null;
  profile: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null),
    prefs = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const t = field.current;
    if (t) {
      t.style.height = "auto";
      t.style.height = Math.min(t.scrollHeight, 140) + "px";
    }
  }, [draft]);
  const submit = () => {
    if (draft.trim() && !busy && chatId) send(draft.trim());
  };
  const summary = preferences(filters);
  return (
    <div className="composer">
      <textarea
        ref={field}
        aria-label="Message Genie"
        placeholder="Tell Genie what you're craving..."
        rows={1}
        maxLength={700}
        value={draft}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="row">
        <button
          className="pref"
          aria-label={
            summary ? "Chat preferences · " + summary : "Chat preferences"
          }
          onClick={() => prefs.current?.showModal()}
        >
          <SlidersHorizontal />
          <span>{summary || "Preferences"}</span>
        </button>
        {jump}
        {voice}
        {busy ? (
          <button className="send pulse" aria-label="Stop" onClick={stop}>
            <Square fill="currentColor" />
          </button>
        ) : (
          <button
            className="send"
            aria-label="Send message"
            disabled={!draft.trim() || !chatId}
            onClick={submit}
          >
            <ArrowUp />
          </button>
        )}
      </div>
      <dialog className="filters" ref={prefs} aria-label="Chat preferences">
        <div className="panel">
          <form method="dialog">
            <h2>Food preferences</h2>
            <h3>{user ? "Saved profile" : "Guest session"}</h3>
            <p>
              {diet(user?.diet ?? "veg")} · {money(user?.budget ?? 500)}{" "}
              {user?.account ? "preferred budget" : "limit"} ·{" "}
              {user?.allergens.length
                ? "Excludes " + allergensText(user.allergens)
                : "No exclusions"}
            </p>
            <button
              onClick={() => {
                prefs.current?.close();
                profile();
              }}
            >
              Manage profile
            </button>
            <h3>This conversation</h3>
            <p>{summary || "No extra filters"}</p>
            <p>
              Add a preference to your message. Your profile always applies.
            </p>
            <div className="options">
              {[
                "Mild food",
                "Extra spicy",
                "Fast delivery",
                "Under ₹300",
                "No peanuts",
                "Jain food",
                "Something sweet",
              ].map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    write([draft, t].filter(Boolean).join(", "));
                    setTimeout(() => field.current?.focus(), 50);
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            {filters.deliver_by && (
              <button
                disabled={busy}
                onClick={() => send("Remove delivery deadline", true)}
              >
                Remove delivery deadline
              </button>
            )}
            {summary && (
              <button onClick={() => send("Reset chat filters", true)}>
                Reset extras, keep diet and exclusions
              </button>
            )}
            <button className="primary">Done</button>
          </form>
        </div>
      </dialog>
    </div>
  );
}
const welcome: Record<Period, [string, string, string, string]> = {
  "early morning": [
    "Good morning",
    "A fresh start",
    "Light breakfast",
    "Quick South Indian breakfast",
  ],
  breakfast: [
    "Breakfast time",
    "Good morning",
    "Breakfast under ₹250",
    "Fastest breakfast",
  ],
  brunch: ["Ready for brunch", "Brunch time", "Filling brunch", "Quick dosa"],
  lunch: [
    "Ready for lunch",
    "Lunch time",
    "Lunch under ₹300",
    "Quick filling lunch",
  ],
  afternoon: ["Good afternoon", "Afternoon break", "Light snack", "Quick bite"],
  "evening snacks": [
    "Evening cravings",
    "Good evening",
    "Street food",
    "Snacks under ₹200",
  ],
  dinner: ["Dinner time", "Good evening", "Dinner for two", "Comfort food"],
  "late night": [
    "Late-night cravings",
    "Good evening",
    "Fastest available",
    "Something light",
  ],
  midnight: [
    "Midnight cravings",
    "A late bite",
    "Midnight dessert",
    "Fastest available",
  ],
};
const prompts = (a: string, b: string) =>
  [
    ["Something spicy under ₹300", Flame],
    [a, Timer],
    ["Something sweet", CakeSlice],
    [b, Shuffle],
  ] as const;
export function Home({
  user,
  send,
  busy,
  composer,
  explore,
  together,
  listening,
  limits,
  cart,
}: {
  user: Person | null;
  send: Send;
  busy: boolean;
  composer: React.ReactNode;
  together: () => void;
  explore: () => void;
  listening: boolean;
  limits?: Filters;
  cart: string[];
}) {
  const { period, weekend } = usePeriod();
  const [variant] = useState(() => Math.random() < 0.5);
  const [first, second, a, b] = welcome[period];
  const greeting =
    weekend && variant ? "Happy weekend" : variant ? first : second;
  const ideas = prompts(a, b);
  const strip = useRef<HTMLDivElement>(null);
  const move = (by: number) => {
    const el = strip.current;
    if (!el) return;
    const cards = el.querySelectorAll("article");
    if (cards.length < 2) return;
    el.scrollBy({
      left:
        by *
        (cards[1].getBoundingClientRect().left -
          cards[0].getBoundingClientRect().left),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };
  const request = new URLSearchParams({ limit: "100", sort: "eta" });
  for (const [key, value] of Object.entries(limits ?? {}))
    if (value !== undefined && String(value)) request.set(key, String(value));
  const path = "/restaurants?" + request.toString();
  const [taste, profile] = useState<Taste>();
  const [data, set] = useState<Results>(),
    [failed, error] = useState(false),
    [tries, retry] = useState(0);
  useEffect(() => {
    let active = true;
    set(undefined);
    error(false);
    profile(undefined);
    Promise.all([
      api<Results>(path),
      user?.account ? api<Taste>("/taste/suggestions") : undefined,
    ])
      .then(([d, p]) => {
        if (active) {
          set(d);
          profile(p);
        }
      })
      .catch(() => {
        if (active) error(true);
      });
    const fetched = Date.now();
    const update = () => retry((n) => n + 1);
    window.addEventListener("taste-changed", update);
    const wake = () => {
      if (!document.hidden && Date.now() - fetched > 300000)
        retry((x) => x + 1);
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      active = false;
      window.removeEventListener("taste-changed", update);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [user, tries, path]);
  const all =
    data?.restaurants.flatMap((r) =>
      r.dishes
        .filter(
          (d) =>
            !taste?.signals.some(
              (x) =>
                x.weight === "exclude" &&
                matchesTaste(x, {
                  ...d,
                  restaurant_id: r.id,
                  cuisine: r.cuisine,
                }),
            ),
        )
        .map((d) => ({ ...d, venue: r.name })),
    ) ?? [];
  const meal = periodMeal[period];
  const matched = all.filter((d) => mealTags(d.name).includes(meal));
  const picks: typeof all = [];
  const families = new Set<string>();
  for (const dish of (matched.length ? matched : all).sort(
    (a, b) =>
      a.eta_minutes - b.eta_minutes ||
      b.rating - a.rating ||
      a.id.localeCompare(b.id),
  )) {
    const family = dishFamily(dish.name);
    if (families.has(family)) continue;
    families.add(family);
    picks.push(dish);
    if (picks.length === 4) break;
  }
  const name = user?.account?.fullName.split(" ")[0];
  return (
    <div className="home">
      <div className="welcome">
        <Mascot mood={listening ? "listening" : "idle"} />
        <p>
          {greeting}
          {name ? ", " + name : ""}!
        </p>
        <h1>
          What are you <em>craving?</em>
        </h1>
      </div>
      {composer}
      <div className="ideas">
        {ideas.map(([t, Icon]) => (
          <button key={t} disabled={busy} onClick={() => send(t, true)}>
            <Icon />
            {t}
          </button>
        ))}
        <button onClick={together}>
          <UsersRound />
          Start a group order
        </button>
        {user?.account?.preferenceMemory && (
          <button onClick={() => send("Show my favourites", true)}>
            <History />
            My favourites
          </button>
        )}
      </div>
      {taste && <TasteHome p={taste} send={send} />}
      <section className="picks">
        <div className="row">
          <h2>
            {matched.length
              ? meal[0].toUpperCase() + meal.slice(1) + " picks nearby"
              : "On the menu nearby"}
          </h2>
          <button onClick={explore}>
            Explore all
            <ChevronRight />
          </button>
        </div>
        {failed ? (
          <button onClick={() => retry(tries + 1)}>Retry nearby picks</button>
        ) : !data ? (
          <LoadingState />
        ) : (
          <div
            ref={strip}
            className="foodStrip"
            role="region"
            aria-label="Nearby meals"
            aria-roledescription="carousel"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                move(e.key === "ArrowRight" ? 1 : -1);
              }
            }}
          >
            {picks.map((d) => (
              <article key={d.id}>
                <div className="photoWrap">
                  <FoodImage priority name={d.name} />
                  <span
                    role="img"
                    className={"dot " + d.veg_type}
                    aria-label={diet(d.veg_type)}
                  />
                  <button
                    className="plus"
                    aria-label={"Add " + d.name}
                    disabled={busy || cart.includes(d.id)}
                    onClick={() => send("Add " + d.id, true)}
                  >
                    {cart.includes(d.id) ? <Check /> : <Plus />}
                  </button>
                </div>
                <h3>{d.name}</h3>
                <p>{d.venue}</p>
                <div className="stats">
                  <b>{money(d.price_inr)}</b>
                  <Clock3 />
                  {minutes(d.eta_minutes)} <Star />
                  {d.rating}
                </div>
              </article>
            ))}
          </div>
        )}
        {data && !picks.length && (
          <p>
            No nearby picks yet.{" "}
            <button onClick={explore}>Browse eligible meals</button>
          </p>
        )}
        {picks.length > 2 && (
          <div className="stripMove">
            <button onClick={() => move(-1)} aria-label="Previous nearby meal">
              <ChevronLeft />
            </button>
            <span>Swipe for more</span>
            <button onClick={() => move(1)} aria-label="Next nearby meal">
              <ChevronRight />
            </button>
          </div>
        )}
        <small>
          <Leaf /> Illustrative photos · Based on listed allergens only
        </small>
      </section>
    </div>
  );
}
