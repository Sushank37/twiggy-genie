import { money } from "@twiggy/contracts";
import type { Frame } from "./intent";
import type { Channel } from "./mcp-client";
import type { Memory, Profile } from "./state";
import { candidates } from "./ranking";

// Diagnostic searches never become displayed selections or authorize edits.
export async function recoverDiscovery(
  ch: Channel,
  m: Memory,
  user: Profile,
  action: Frame,
  beforeAdjustment: Memory["filters"] | undefined,
  complete: boolean,
) {
  const hi = m.language === "hi";
  const f = m.filters;
  if (action.adjust === "cheaper" && beforeAdjustment) {
    // Remove only the relative comparison in a copy. Preserve a pre-existing
    // strict cap, deadline, portions, venue, exclusions and personal restrictions.
    const coverage = { complete: false };
    const [floor] = await candidates(
      ch,
      { ...m, filters: { ...beforeAdjustment, priority: "price" } },
      user,
      action,
      [],
      undefined,
      coverage,
    );
    if (!complete || !coverage.complete)
      return hi
        ? "Ab tak ke results mein sasta option nahi dikha. Kis restaurant mein dekhein?"
        : "I didn’t find a cheaper option in the results checked. Which restaurant should I check next?";
    if (floor) {
      const portions = floor.context?.portions ?? 1;
      const amount = money(
        (Math.round(floor.price_inr * 100) * portions) / 100,
      );
      const total =
        amount + (portions > 1 ? " (" + portions + " portions)" : "");
      return hi
        ? "Inhi sharton mein sabse kam daam " +
            total +
            " hai. Isse sasta option nahi mila. Doosri category bata sakte hain."
        : "The lowest eligible price with your other requirements is " +
            total +
            ". I found nothing cheaper. You can name a different food category to check.";
    }
    return hi
      ? "Aapki baaki sharton mein bhi match nahi mila. Doosri dish dekhein?"
      : "No match fits your other requirements either. Which other dish should I check?";
  }
  const tags = f.taste_preferences;
  if (
    !tags?.includes("light") ||
    !tags.includes("snack") ||
    action.dish ||
    action.intent === "COMPARE_OPTIONS"
  )
    return;
  const excluded = [
    ...new Set([...user.allergens, ...(f.exclude_allergens ?? [])]),
  ]
    .map((x) => x.replaceAll("_", " "))
    .join(", ");
  const note = excluded
    ? hi
      ? " (" + excluded + " ko hata kar)"
      : " (excluding " + excluded + ")"
    : "";
  const intro = hi
    ? "Aapki sharton mein light snack nahi mila" + note + ". "
    : "I couldn’t find a light snack matching your requirements" + note + ". ";
  for (const drop of ["snack", "light"] as const) {
    const filters = { ...f, taste_preferences: tags.filter((x) => x !== drop) };
    const [alt] = await candidates(ch, { ...m, filters }, user, action);
    if (!alt) continue;
    m.alternativeStyle = drop;
    const style =
      drop === "snack"
        ? hi
          ? "doosre halke meals"
          : "other light meals"
        : hi
          ? "doosre snacks"
          : "other snacks";
    return (
      intro +
      (hi ? "Ek alag option hai " : "An alternative is ") +
      alt.name +
      " · " +
      money(alt.price_inr) +
      (hi
        ? " per item. " + style + " dekhein?"
        : " each. Should I show " + style + " instead?")
    );
  }
  return (
    intro +
    (hi
      ? "Kis doosri category mein dekhein?"
      : "Which other food style should I check?")
  );
}
