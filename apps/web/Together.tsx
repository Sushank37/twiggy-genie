import { useEffect, useState, type FormEvent } from "react";
import { ChevronRight, UsersRound, MapPin, Plus } from "lucide-react";
import {
  fromIST,
  localTime,
  allergens,
  diets,
} from "@twiggy/contracts/options";
import type { Config, Preferences } from "@twiggy/contracts";
import { money, diet, allergen } from "./format";
import { api, type Person, message } from "./client";
import { Mascot } from "./Brand";
import { Workspace } from "./GroupRoom";
import "./together.css";

type User = NonNullable<Person>;
export function Nickname({ user }: { user: User }) {
  return (
    <label>
      Group display name
      <input
        required
        name="nickname"
        maxLength={40}
        defaultValue={user.account?.fullName.split(" ")[0]}
      />
    </label>
  );
}
const paise = (data: FormData, k: string) =>
  Math.round(Number(data.get(k)) * 100) || undefined;
export function Settings({
  user,
  initial,
  submit,
  create = false,
}: {
  user: User;
  initial: Config;
  create?: boolean;
  submit: (c: Config, name: string) => void;
}) {
  const address = user.addresses.find((a) => a.selected);
  const [size, count] = useState(initial.size),
    [budget, cost] = useState(initial.budget / 100);
  return (
    <form
      className="tg-card tg-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget),
          get = (k: string) => String(data.get(k) ?? "");
        submit(
          {
            name: get("name"),
            size,
            budget: Math.round(budget * 100),
            target: paise(data, "target"),
            cap: paise(data, "cap"),
            fast: data.has("fast"),
            allow: data.has("allow"),
            equal: data.has("equal"),
            meal: get("meal"),
            cuisine: get("cuisine"),
            deadline: get("deadline")
              ? initial.deadline &&
                localTime(Date.parse(initial.deadline)).input ===
                  get("deadline")
                ? initial.deadline
                : new Date(fromIST(get("deadline"))).toISOString()
              : undefined,
          },
          get("nickname"),
        );
      }}
    >
      <h2>{create ? "Plan your gathering" : "Group settings"}</h2>
      <p className="tg-row">
        <MapPin />
        {address?.street} · {user.city} · Change delivery in Profile
      </p>
      <div className="tg-fields">
        <label>
          Group name
          <input
            required
            name="name"
            minLength={2}
            maxLength={60}
            defaultValue={initial.name}
          />
        </label>
        {create && <Nickname user={user} />}
        <label>
          People including you
          <input
            type="number"
            required
            min={2}
            max={12}
            value={size || ""}
            onChange={(e) => count(+e.target.value)}
          />
        </label>
        <label>
          Group budget (₹)
          <input
            type="number"
            required
            min=".01"
            step=".01"
            max={user.budget}
            value={budget || ""}
            onChange={(e) => cost(+e.target.value)}
          />
        </label>
      </div>
      <div className="tg-note">
        Suggested share{" "}
        <b>{money(size ? Math.round((100 * budget) / size) / 100 : 0)}</b> ·
        Host profile ceiling {money(user.budget)}. Your profile stays unchanged.
      </div>
      <details open={!create}>
        <summary>Meal, limits &amp; timing</summary>
        <div className="tg-fields">
          <label>
            Suggested target (₹)
            <input
              name="target"
              type="number"
              step=".01"
              min=".01"
              defaultValue={initial.target && initial.target / 100}
            />
          </label>
          <label>
            Hard limit each (₹)
            <input
              name="cap"
              type="number"
              step=".01"
              min=".01"
              defaultValue={initial.cap && initial.cap / 100}
            />
          </label>
          <label>
            Meal preference
            <input
              name="meal"
              placeholder="Filling, sweet…"
              maxLength={60}
              defaultValue={initial.meal}
            />
          </label>
          <label>
            Preferred cuisine
            <input
              name="cuisine"
              maxLength={60}
              defaultValue={initial.cuisine}
            />
          </label>
          <label>
            Arrive by (India time)
            <input
              name="deadline"
              type="datetime-local"
              defaultValue={
                initial.deadline &&
                localTime(Date.parse(initial.deadline)).input
              }
            />
          </label>
        </div>
        <label>
          <input type="checkbox" name="fast" defaultChecked={initial.fast} />{" "}
          Prioritize quick delivery
        </label>
      </details>
      <label>
        <input type="checkbox" name="allow" defaultChecked={initial.allow} />{" "}
        Let members add their own food
      </label>
      <label>
        <input type="checkbox" name="equal" defaultChecked={initial.equal} />{" "}
        Split equally instead of by item
      </label>
      <button className="primary">
        {create ? "Create group order" : "Save group settings"}
      </button>
    </form>
  );
}
export function PreferencesForm({
  saved,
  value,
  save,
}: {
  saved: { diet: string; allergens: string[]; budget: number };
  value: Preferences | null;
  save: (p: Preferences) => void;
}) {
  const [notice, report] = useState("");
  return (
    <form
      className="tg-card tg-form"
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        save({
          diet: d.get("diet") as Preferences["diet"],
          allergens: allergens.filter(
            (a) => d.has(a) || value?.allergens.includes(a),
          ),
          taste: String(d.get("taste")),
          cuisine: String(d.get("cuisine")),
          avoid: String(d.get("avoid")),
          limit: paise(d, "limit"),
        });
      }}
    >
      <h2>Your seat at the table</h2>
      <button
        type="button"
        onClick={async (e) => {
          const form = e.currentTarget.form!;
          try {
            const p = await api<{
              styles: string[];
              cuisines: string[];
              spice: number | null;
            }>("/taste/import");
            const taste =
              p.styles.find((x) =>
                [
                  "sweet",
                  "mild",
                  "spicy",
                  "savoury",
                  "light",
                  "filling",
                ].includes(x),
              ) ??
              (p.spice == null
                ? ""
                : p.spice <= 2
                  ? "Mild"
                  : p.spice === 3
                    ? "Medium"
                    : "Spicy");
            if (taste)
              (form.elements.namedItem("taste") as HTMLInputElement).value =
                taste;
            if (p.cuisines[0])
              (form.elements.namedItem("cuisine") as HTMLInputElement).value =
                p.cuisines[0];
            report(
              taste || p.cuisines.length
                ? "Review the imported fields before saving your seat."
                : "No saved taste or cuisine. Choose manually below.",
            );
          } catch {
            report("Enable saved tastes in Profile or choose manually below.");
          }
        }}
      >
        Use my food preferences
      </button>
      <small role="status">
        {notice ||
          "Optional · Fill taste and cuisine only, or enter them below."}
      </small>
      <p>
        Private · {diet(saved.diet)} · {money(saved.budget / 100)} profile
        limit. Group choices can only tighten dietary rules.
      </p>
      <div className="tg-fields">
        <label>
          My diet
          <select name="diet" defaultValue={value?.diet ?? saved.diet}>
            {diets.map((d) => (
              <option key={d} value={d}>
                {diet(d)}
              </option>
            ))}
          </select>
        </label>
        <label>
          My spending limit (₹)
          <input
            type="number"
            name="limit"
            min=".01"
            max={saved.budget / 100}
            step=".01"
            placeholder="Optional"
            defaultValue={value?.limit && value.limit / 100}
          />
        </label>
      </div>
      <fieldset>
        <legend>Exclude listed allergens</legend>
        <div className="tg-row">
          {allergens.map((a) => {
            const locked =
              saved.allergens.includes(a) || value?.allergens.includes(a);
            return (
              <label className="tg-chip" key={a}>
                <input
                  type="checkbox"
                  name={a}
                  defaultChecked={locked}
                  disabled={locked}
                />{" "}
                {allergen(a)}
              </label>
            );
          })}
        </div>
      </fieldset>
      <p>
        Catalogue information only. Cross-contact is unknown. Saved exclusions
        always apply.
      </p>
      <label>
        Taste and food requests
        <input
          name="taste"
          list="tastes"
          maxLength={60}
          placeholder="Mild, sweet or a favourite dish"
          defaultValue={value?.taste}
        />
      </label>
      <datalist id="tastes">
        {[
          "Mild",
          "Medium",
          "Spicy",
          "Extremely spicy",
          "Sweet",
          "Savoury",
          "Light meal",
          "Filling meal",
        ].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </datalist>
      <div className="tg-fields">
        <label>
          Cuisine
          <input name="cuisine" maxLength={60} defaultValue={value?.cuisine} />
        </label>
        <label>
          Avoid dish names
          <input
            name="avoid"
            placeholder="Comma separated"
            maxLength={60}
            defaultValue={value?.avoid}
          />
        </label>
      </div>
      <button className="primary">Confirm preferences</button>
    </form>
  );
}
export default function Together({
  user,
  start,
  login,
  blocked,
}: {
  user: Person | null;
  start: string;
  login: () => void;
  blocked: boolean;
}) {
  const [path, set] = useState(location.hash),
    [rows, list] = useState<{ name: string; id: string; state: string }[]>([]),
    [creating, create] = useState(!!start),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  type Draft = Pick<Config, "deadline" | "meal" | "fast"> & {
    question?: string;
  };
  const [plan, planFor] = useState<Draft>();
  useEffect(() => {
    if (!start || !user || !creating) return;
    let active = true;
    void api<Draft>("/together/draft", { text: start }, user.csrf)
      .then((d) => {
        if (active) planFor(d);
      })
      .catch(() => {
        if (active)
          fail("Check your meal and arrival time manually before creating.");
      });
    return () => {
      active = false;
    };
  }, [start, user?.csrf, creating]);
  const [, kind, id] = path.split("/");
  useEffect(() => {
    function change() {
      set(location.hash);
      fail("");
      create(false);
    }
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    if (user && !kind)
      void api<typeof rows>("/together")
        .then(list)
        .catch(() => fail("Reconnect to see your groups."));
  }, [user, kind]);
  async function save(data: object, join = false) {
    wait(true);
    fail("");
    try {
      const result = await api<{ id: string }>(
        "/together" + (join ? "/join" : ""),
        data,
        user?.csrf,
      );
      window.history.replaceState(null, "", "#together/room/" + result.id);
      set(location.hash);
      create(false);
    } catch (e) {
      fail(
        (
          {
            INVITE_UNAVAILABLE:
              "This invitation expired, was revoked or the room is locked. Ask the host for a fresh link.",
            GROUP_FULL:
              "All seats taken. Ask the host to increase the group size.",
            HOST_LIMIT: "Choose a budget within your profile limit.",
          } as Record<string, string>
        )[message(e).code] ??
          "Check your name, budget and connection. Try again.",
      );
    } finally {
      wait(false);
    }
  }
  const size = Number(
      start.match(/(\d+)\s*(?:log|dost|friends|people)/i)?.[1] ?? 4,
    ),
    budget = Number(
      start.match(/(?:budget\D*|₹)(\d+)/i)?.[1] ??
        Math.min(user?.budget ?? 500, 300 * size),
    );
  return (
    <main className="tg">
      <div className="tg-wrap">
        <div className="tg-row tg-between">
          <button
            onClick={() => {
              location.hash = "together";
              create(false);
            }}
          >
            <UsersRound />
            Twiggy Together
          </button>
          <span className="tg-muted">Simulated group ordering</span>
        </div>
        {error && (
          <p role="alert" className="tg-note">
            {error}
          </p>
        )}
        {user && kind === "room" && id ? (
          <Workspace key={id} user={user} id={id} blocked={blocked} />
        ) : (
          <div className="tg-start">
            <div className="tg-welcome">
              <Mascot mood="presenting" />
              <h1>
                One table.
                <br />
                <em>Everyone’s pick.</em>
              </h1>
              <p>
                {kind === "join"
                  ? "Pull up a seat. Share your food preferences privately, then vote on the meal."
                  : start
                    ? size +
                      " friends · " +
                      money(budget) +
                      " · about " +
                      money(budget / size) +
                      " each. Review before creating."
                    : "Invite your people, pick a meal together and see everyone’s share before the host orders."}
              </p>
            </div>
            <div className="tg-stack" inert={busy}>
              {!user ? (
                <button className="primary" onClick={login}>
                  Sign in to {kind === "join" ? "join" : "get started"}
                </button>
              ) : kind === "join" ? (
                <form
                  className="tg-card tg-form"
                  onSubmit={(e: FormEvent<HTMLFormElement>) => {
                    e.preventDefault();
                    void save(
                      {
                        code: id,
                        name: new FormData(e.currentTarget).get("nickname"),
                      },
                      true,
                    );
                  }}
                >
                  <h2>Join your friends</h2>
                  <Nickname user={user} />
                  <button className="primary">Join group</button>
                </form>
              ) : creating ? (
                <>
                  {plan?.question && (
                    <p className="tg-note">
                      {plan.question} Set your deadline below before creating.
                    </p>
                  )}
                  <Settings
                    key={JSON.stringify(plan)}
                    user={user}
                    create
                    initial={{
                      name: "Friday Food Squad",
                      size,
                      budget: budget * 100,
                      meal: plan?.meal ?? "",
                      deadline: plan?.deadline,
                      cuisine: "",
                      fast: plan?.fast ?? false,
                      equal: false,
                      allow: true,
                    }}
                    submit={(config, name) => void save({ config, name })}
                  />
                </>
              ) : (
                <>
                  <button className="primary" onClick={() => create(true)}>
                    <Plus />
                    New group
                  </button>
                  {rows.map((r) => (
                    <button
                      className="tg-card tg-row tg-between"
                      key={r.id}
                      onClick={() => (location.hash = "together/room/" + r.id)}
                    >
                      <strong>{r.name}</strong>
                      <small>{r.state.toLowerCase()}</small>
                      <ChevronRight />
                    </button>
                  ))}
                  {!rows.length && (
                    <p>
                      Already invited? Open your host’s link in this browser.
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
