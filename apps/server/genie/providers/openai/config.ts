import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "dotenv";
import { Problem } from "../../state";

// USD billionths per token, standard short context. Review before the sunset.
export const luna = Object.freeze({
  model: "gpt-6-luna",
  version: "standard-2026-12-23",
  until: Date.parse("2027-01-23T00:00:00Z"),
  input: 100n,
  cached: 10n,
  shortWrite: 125n,
  longWrite: 250n,
  output: 500n,
});
export function approved(model?: string, now = Date.now()) {
  return model === luna.model &&
    Number.isFinite(now) &&
    now >= Date.parse("2026-12-22") &&
    now < luna.until
    ? luna
    : undefined;
}
export function dollars(s = "") {
  if (!/^(0|[1-9]\d{0,5})(\.\d{1,9})?$/.test(s)) return 0n;
  const [a, b = ""] = s.split(".");
  return BigInt(a + b.padEnd(9, "0"));
}
export function usd(n: bigint) {
  const value = n.toString().padStart(10, "0");
  return "$" + value.slice(0, -9) + "." + value.slice(-9);
}
export function settings(env: NodeJS.ProcessEnv = process.env) {
  const path =
    env.TWIGGY_OPENAI_ENV_FILE ||
    join(homedir(), ".config", "twiggy-genie", "openai.env");
  let file = "not used";
  let local: Record<string, string> = {};
  if (
    env.NODE_ENV !== "production" &&
    !env.VITEST &&
    !env.CI &&
    env.NODE_ENV !== "test" &&
    !env.TWIGGY_OFFLINE
  ) {
    try {
      const s = statSync(path);
      if (!s.isFile() || s.size > 16384) file = "invalid";
      else {
        local = parse(readFileSync(path));
        file = "found";
      }
    } catch (e) {
      file =
        (e as NodeJS.ErrnoException).code === "ENOENT"
          ? "missing"
          : "unreadable";
    }
  }
  const get = (key: string) => env["OPENAI_" + key] ?? local["OPENAI_" + key];
  const key = get("API_KEY")?.trim();
  const model = get("MODEL");
  const pricing = approved(model);
  const total = dollars(get("MAX_TOTAL_USD"));
  const session = dollars(get("MAX_SESSION_USD"));
  const request = dollars(get("MAX_REQUEST_USD"));
  const output = get("MAX_OUTPUT_TOKENS") ?? "";
  const enabled = get("ENABLED") === "true";
  const valid =
    request > 0n &&
    request <= session &&
    session <= total &&
    total <= 500000000n &&
    session <= 50000000n &&
    request <= 5000000n &&
    /^[1-9]\d{0,2}$/.test(output) &&
    Number(output) <= 350;
  const reason = !enabled
    ? "OPENAI_DISABLED"
    : !key || /\s/.test(key)
      ? "KEY_MISSING"
      : !model
        ? "MODEL_CONFIG"
        : model !== luna.model
          ? "MODEL_UNSUPPORTED"
          : !pricing
            ? "PRICING_UNAVAILABLE"
            : !valid
              ? "LIMIT_CONFIG"
              : undefined;
  return {
    file,
    hasKey: !!key,
    enabled,
    live: get("LIVE_TESTS") === "true",
    model: model === luna.model ? model : "missing or unapproved",
    pricing,
    valid,
    reason,
    total,
    session,
    request,
    output: Number(output),
    credential: () => {
      if (reason || !key) throw new Problem(reason ?? "KEY_MISSING");
      return key;
    },
  };
}
export type Config = ReturnType<typeof settings>;
export function offline() {
  return !!(
    process.env.VITEST ||
    process.env.CI ||
    process.env.TWIGGY_OFFLINE ||
    process.env.NODE_ENV === "test" ||
    /\/twiggy_(?:eval|test)/.test(process.env.DATABASE_URL ?? "")
  );
}
