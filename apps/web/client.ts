import type { identity, CartView, Preview, Receipt } from "@twiggy/commerce";
export type Person = Awaited<ReturnType<typeof identity>> & { csrf: string };
export type Basket = CartView & {
  price_changes?: { dish_id: string; old_inr: number; new_inr: number }[];
};
export type { Preview, Receipt };
export type Problem = {
  code: string;
  action?: string;
  proposed_inr?: number;
  budget_inr?: number;
  shortfall_inr?: number;
  lower_quantity?: number;
  alternatives?: {
    dish_id: string;
    name: string;
    total_inr: number;
    quantity: number;
  }[];
  items?: CartView["items"];
};
export class ApiError extends Error {
  constructor(public detail: Problem) {
    super(detail.code);
  }
}
// Anonymous diners have a short-lived isolated session, only in memory.
let guest: string | undefined;
export function useGuestCredential(token: string) {
  guest = token;
}
export function sessionHeaders(csrf?: string): Record<string, string> {
  return csrf
    ? { "X-CSRF-Token": csrf }
    : guest
      ? { Authorization: "Bearer " + guest }
      : {};
}
// The HTTP Date is a display anchor only. Authoritative checks always run on the server.
let offset = 0;
export const serverNow = () => Date.now() + offset;
export async function api<T>(
  path: string,
  body?: object,
  csrf?: string,
  method = body ? "POST" : "GET",
): Promise<T> {
  const headers: Record<string, string> = path.startsWith("/auth/")
    ? {}
    : sessionHeaders(csrf);
  if (body) {
    headers["Content-Type"] = "application/json";
    headers["Idempotency-Key"] = crypto.randomUUID();
  }
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const response = await fetch("/api" + path, {
    method,
    headers,
    body: body && JSON.stringify(body),
  });
  const stamp = Date.parse(response.headers.get("date") ?? "");
  if (Number.isFinite(stamp)) offset = stamp - Date.now();
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.error);
  return data;
}
export function message(e: unknown): Problem {
  return e instanceof ApiError ? e.detail : { code: "CONNECTION_ERROR" };
}
export const words = (code: string) => code.toLowerCase().replaceAll("_", " ");
