import { allergen, diet } from "./format";
import { useState, type FormEvent } from "react";
import { allergens, cities, diets } from "@twiggy/contracts/options";
import { api, type Person } from "./client";
export type Run = (work: () => Promise<void>) => void;
export function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return new FormData(e.currentTarget);
}
export function location(f: FormData) {
  return {
    label: f.get("label"),
    street: f.get("street"),
    city: f.get("city"),
    ...(f.get("lat") || f.get("lng")
      ? {
          lat: f.get("lat") ? Number(f.get("lat")) : null,
          lng: f.get("lng") ? Number(f.get("lng")) : null,
        }
      : {}),
  };
}
export function AddressFields({
  value,
}: {
  value?: Person["addresses"][number];
}) {
  return (
    <>
      <label>
        Address label
        <input
          required
          name="label"
          defaultValue={value?.label ?? "Home"}
          maxLength={40}
        />
      </label>
      <label>
        Delivery address
        <input
          name="street"
          required
          minLength={3}
          maxLength={240}
          defaultValue={value?.street}
        />
      </label>
      <label>
        Delivery city
        <select name="city" defaultValue={value?.city}>
          {cities.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <details open={value?.lat != null}>
        <summary>Coordinates (optional)</summary>
        <label>
          Latitude
          <input
            type="number"
            step="any"
            name="lat"
            min="-90"
            max="90"
            defaultValue={value?.lat ?? ""}
          />
        </label>
        <label>
          Longitude
          <input
            type="number"
            step="any"
            name="lng"
            min="-180"
            max="180"
            defaultValue={value?.lng ?? ""}
          />
        </label>
      </details>
    </>
  );
}
export function prefs(f: FormData) {
  return {
    fullName: f.get("fullName"),
    diet: f.get("diet"),
    budget: Number(f.get("budget")),
    allergens: f.getAll("allergens"),
  };
}
export function Preferences({ user }: { user?: Person }) {
  return (
    <>
      <label>
        Full name
        <input
          name="fullName"
          required
          maxLength={100}
          autoComplete="name"
          defaultValue={user?.account?.fullName}
        />
      </label>
      <div className="pair">
        <label>
          Dietary preference
          <select name="diet" defaultValue={user?.diet}>
            {diets.map((d) => (
              <option key={d} value={d}>
                {diet(d)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Preferred order budget (₹)
          <input
            type="number"
            min="0"
            max="1000000"
            step=".01"
            aria-describedby="budget-help"
            name="budget"
            required
            defaultValue={user?.budget ?? 500}
          />
        </label>
      </div>
      <small id="budget-help">
        Genie uses this amount for suggestions and alerts you when you go over
        it. You can still order above it. Explicit limits and group budgets
        still apply.
      </small>
      <fieldset>
        <legend>Exclude allergens</legend>
        <p>
          We filter dishes with these listed allergens. Check cross-contact
          risks with the restaurant.
        </p>
        {allergens.map((a) => (
          <label className="check" key={a}>
            <input
              type="checkbox"
              name="allergens"
              value={a}
              defaultChecked={user?.allergens.includes(a)}
            />
            {allergen(a)}
          </label>
        ))}
      </fieldset>
    </>
  );
}
export function Login({ run }: { run: Run }) {
  const [signup, set] = useState(false);
  return (
    <>
      <h2>{signup ? "Create account" : "Welcome back"}</h2>
      <p>
        {signup
          ? "Set your food preferences and first delivery address. You can change them later."
          : "Sign in to see your conversations, saved preferences and orders."}
      </p>
      <form
        onSubmit={(e) => {
          const f = values(e);
          run(async () => {
            await api(signup ? "/auth/register" : "/auth/login", {
              email: f.get("email"),
              password: f.get("password"),
              ...(signup ? { ...prefs(f), address: location(f) } : {}),
            });
            window.location.reload();
          });
        }}
      >
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password · 12 characters minimum
          <input
            type="password"
            name="password"
            minLength={12}
            maxLength={128}
            autoComplete={signup ? "new-password" : "current-password"}
            required
          />
        </label>
        {signup && (
          <>
            <Preferences />
            <AddressFields />
          </>
        )}
        <button className="primary">
          {signup ? "Create account" : "Log in"}
        </button>
      </form>
      <button onClick={() => set(!signup)}>
        {signup ? "Already registered? Log in" : "Sign up"}
      </button>
    </>
  );
}
