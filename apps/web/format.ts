import { money } from "@twiggy/contracts/options";
export { money };
export const minutes = (n: number) => n + " min";
const diets: Record<string, string> = {
  veg: "Vegetarian",
  nonveg: "Non-vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  egg: "Contains egg",
};
const names: Record<string, string> = {
  tree_nut: "Tree nuts",
  peanut: "Peanut",
  egg: "Egg",
  soy: "Soy",
  dairy: "Dairy",
  gluten: "Gluten",
  shellfish: "Shellfish",
};
export const diet = (v: string) => diets[v] ?? v;
export const allergen = (v: string) => names[v] ?? v.replaceAll("_", " ");
export const allergensText = (a: string[]) => a.map(allergen).join(", ");
export const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
const labels: Record<string, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Restaurant accepted",
  PREPARING: "Preparing your food",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Order cancelled",
};
export const orderStatus = (v: string) => labels[v] ?? "Checking order";
export const spice = (n: number) => "Spice " + n + "/5";
export const spiceLimit = (n: number, upper: boolean) =>
  upper
    ? n === 0
      ? "No spice"
      : (n <= 2 ? "Mild, " : "Spice ") + n + "/5 or less"
    : n === 5
      ? "Extra spicy, 5/5"
      : (n >= 4 ? "Spicy, " : "Spice ") + n + "/5 or higher";
export function expiry(expires: string | Date, now: number) {
  const seconds = Math.max(
    0,
    Math.ceil((new Date(expires).getTime() - now) / 1000),
  );
  return seconds
    ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
    : null;
}
export function mode(provider?: string) {
  if (provider === "fallback")
    return [
      "Limited assistant mode",
      "Online interpretation was unavailable for this turn. Local rules can still check available food. Review your cart before retrying any change.",
    ];
  if (provider === "deterministic")
    return [
      "Local assistant mode",
      "This chat uses local language rules and live catalogue tools. No Gemini request or OpenAI request is made.",
    ];
  if (provider === "openai")
    return [
      "OpenAI",
      "OpenAI interpreted this request. Genie checks availability, prices and restrictions before showing results.",
    ];
  if (provider === "gemini")
    return [
      "Gemini",
      "Gemini helps interpret your request. The server checks the menu, prices and restrictions.",
    ];
  return ["", ""];
}
export function displayText(text: string) {
  return text
    .replace(/< ₹/g, "under ₹")
    .replace(/≤ ₹/g, "up to ₹")
    .replace(/≤ (\d+) min/g, "within $1 min")
    .replace(
      /₹([\d,]+(?:\.\d{1,2})?)/g,
      (_, v: string) =>
        money(Number(v.replaceAll(",", ""))) + (v.endsWith(",") ? "," : ""),
    )
    .replace(/\b(veg|nonveg|eggetarian|jain)\b/g, diet)
    .replace(/\btree_nut\b/g, "Tree nuts")
    .replace(
      /\b(PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED|CANCELLED)\b/g,
      orderStatus,
    )
    .replace(/^Limited mode · /, "");
}
