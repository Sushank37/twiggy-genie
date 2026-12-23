import { useState } from "react";
import { api, type Person } from "./client";
import { TasteSettings } from "./Taste";
import {
  type Run,
  location,
  values,
  prefs,
  Preferences,
  AddressFields,
} from "./Account";
type Token = { id: string; expiresAt: string };
export default function Settings({
  sync,
  user,
  run,
  changed,
}: {
  user: Person;
  run: Run;
  sync: () => Promise<void>;
  changed: (path: string, body: object, method: string) => Promise<void>;
}) {
  const [edit, setEdit] = useState<string>();
  const [token, setToken] = useState("");
  const [tokens, list] = useState<Token[]>();
  const load = async () => list(await api<Token[]>("/tokens"));
  const account = user.account!;
  return (
    <>
      <h2>Profile</h2>
      <p>{account.email}</p>
      <form
        key={JSON.stringify(account)}
        onSubmit={(e) => {
          const f = values(e);
          run(() =>
            changed(
              "/profile",
              {
                ...prefs(f),
                preferenceMemory: f.has("preferenceMemory"),
                cuisines: String(f.get("cuisines"))
                  .split(",")
                  .map((c) => c.trim())
                  .filter(Boolean),
                spice: f.get("spice") ? Number(f.get("spice")) : null,
              },
              "PATCH",
            ),
          );
        }}
      >
        <Preferences user={user} />
        <label>
          Favourite cuisines
          <input
            name="cuisines"
            placeholder="Separated by commas"
            defaultValue={account.cuisines.join(", ")}
          />
        </label>
        <label>
          Preferred spice (0–5)
          <input
            type="number"
            min="0"
            max="5"
            name="spice"
            defaultValue={account.spice ?? ""}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            name="preferenceMemory"
            defaultChecked={account.preferenceMemory}
          />
          Use my order history in Genie
        </label>
        <p>
          When on, ask for favourites or your usual from the last 20
          non-cancelled orders. Every order still needs fresh approval.
        </p>
        <button className="primary">Save preferences</button>
      </form>
      <TasteSettings user={user} sync={sync} />
      <h3>Delivery addresses</h3>
      {user.addresses.map((a) => (
        <div className="blockRow" key={a.id}>
          <b>
            {a.label}
            {a.selected ? " · Default" : ""}
          </b>
          <p>
            {a.street}, {a.city}
          </p>
          <div className="row">
            <button onClick={() => setEdit(a.id)}>Edit</button>
            {!a.selected && (
              <>
                <button
                  onClick={() =>
                    run(() =>
                      changed("/addresses/" + a.id + "/select", {}, "POST"),
                    )
                  }
                >
                  Make default
                </button>
                <button
                  onClick={() =>
                    run(() => changed("/addresses/" + a.id, {}, "DELETE"))
                  }
                >
                  Delete
                </button>
              </>
            )}
          </div>
        </div>
      ))}
      <button onClick={() => setEdit("new")}>Add address</button>
      {edit && (
        <form
          key={edit}
          onSubmit={(e) => {
            const f = values(e);
            run(async () => {
              await changed(
                "/addresses" + (edit === "new" ? "" : "/" + edit),
                location(f),
                edit === "new" ? "POST" : "PUT",
              );
              setEdit(undefined);
            });
          }}
        >
          <AddressFields value={user.addresses.find((a) => a.id === edit)} />
          <button>Save as default</button>
        </form>
      )}
      <h3>Personal access</h3>
      <details>
        <summary>Change email</summary>
        <form
          onSubmit={(e) => {
            const f = values(e);
            run(async () => {
              await api(
                "/auth/email",
                { email: f.get("email"), password: f.get("password") },
                user.csrf,
                "PATCH",
              );
              window.location.reload();
            });
          }}
        >
          <label>
            New email
            <input name="email" type="email" required />
          </label>
          <label>
            Current password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <button>Save email and sign out other sessions</button>
        </form>
      </details>
      <button onClick={() => run(load)}>Manage tokens</button>
      {tokens && (
        <>
          <button
            onClick={() =>
              run(async () => {
                const result = await api<{ token: string }>(
                  "/tokens",
                  {},
                  user.csrf,
                );
                setToken(result.token);
                await load();
              })
            }
          >
            Generate token
          </button>
          {token && (
            <div>
              Copy once and keep private <code>{token}</code>
              <button type="button" onClick={() => setToken("")}>
                Hide token
              </button>
            </div>
          )}
          {tokens.map((t) => (
            <div key={t.id}>
              Expires {new Date(t.expiresAt).toLocaleString()}{" "}
              <button
                onClick={() =>
                  run(async () => {
                    await api("/tokens/" + t.id, {}, user.csrf, "DELETE");
                    setToken("");
                    await load();
                  })
                }
              >
                Revoke
              </button>
            </div>
          ))}
        </>
      )}
      <button
        onClick={() =>
          run(async () => {
            await api("/auth/logout", {}, user.csrf);
            window.location.reload();
          })
        }
      >
        Log out
      </button>
      <button
        onClick={() =>
          run(async () => {
            await api("/auth/logout-all", {}, user.csrf);
            window.location.reload();
          })
        }
      >
        Log out on all devices
      </button>
    </>
  );
}
