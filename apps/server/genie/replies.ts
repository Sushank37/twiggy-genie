import { estimate, timeLabel, money } from "@twiggy/contracts";
import { family } from "./food";
import type { Memory } from "./state";

export function preferencesText(m: Memory) {
  const f = m.filters;
  const hi = m.language === "hi";
  const tags =
    f.taste_preferences?.map((t) => (hi && t === "sweet" ? "meetha" : t)) ?? [];
  return [
    ...tags,
    f.cuisine,
    f.diet,
    f.max_spice === 0
      ? hi
        ? "bilkul teekha nahi"
        : "zero spice"
      : f.max_spice !== undefined
        ? (f.max_spice === 2 && f.min_spice === undefined
            ? hi
              ? "halka teekha, "
              : "mild, "
            : "") +
          (hi ? "spice zyada se zyada " : "spice at most ") +
          f.max_spice +
          "/5"
        : undefined,
    f.min_spice !== undefined
      ? (hi ? "spice kam se kam " : "spice at least ") + f.min_spice + "/5"
      : undefined,
    f.exclude_allergens?.length
      ? (hi ? "bina " : "without ") + f.exclude_allergens.join(", ")
      : undefined,
    f.under_price !== undefined
      ? "< ₹" + f.under_price
      : f.max_price !== undefined
        ? "≤ ₹" + f.max_price
        : undefined,
    f.deliver_by
      ? "by " + timeLabel(Date.parse(f.deliver_by) + 1) + " IST"
      : f.max_eta_minutes !== undefined
        ? "≤ " + f.max_eta_minutes + " min"
        : undefined,
    f.priority === "eta"
      ? hi
        ? "jaldi delivery"
        : "early delivery"
      : f.priority === "price"
        ? hi
          ? "kam daam"
          : "lower price"
        : undefined,
  ]
    .filter(Boolean)
    .join(", ");
}

export function recommendation(
  m: Memory,
  context: { correction: boolean; recall: boolean; noCompare: boolean },
  complete = false,
) {
  const { correction, recall, noCompare } = context;
  const hi = m.language === "hi";
  const f = m.filters;
  const focus = preferencesText(m);
  const sweet = f.taste_preferences?.some(
    (t) => t === "sweet" || t === "dessert",
  );
  const a = m.choices[0];
  if (m.timing?.future)
    return hi
      ? "Abhi order karne ke estimates hain. Delivery schedule nahi hoti."
      : "These are estimates for ordering now. Scheduled delivery and collection are unavailable.";
  const portions = a.context?.portions ?? 1;
  const amount = money((Math.round(a.price_inr * 100) * portions) / 100);
  const price =
    (portions > 1 ? portions + " × " : "") +
    a.name +
    " · " +
    amount +
    (portions > 1 ? " total" : "");
  const economy = f.priority === "price" || f.priority === "value";
  const reason =
    f.priority === "value"
      ? hi
        ? "Rating aur daam ke hisaab se"
        : "Best rating per rupee among these matches"
      : complete
        ? hi
          ? "Aapki sharton mein sabse kam daam"
          : "Lowest price within your current requirements"
        : hi
          ? "Ab tak ke results mein sabse kam daam"
          : "Lowest price among the matches checked so far";
  if (f.deliver_by && (!f.heatOrder || economy)) {
    const { arrival, margin } = estimate(a.eta_minutes, f.deliver_by);
    const tight = (margin ?? 0) < 5;
    const label = timeLabel(arrival) + " IST";
    const buffer = m.timing?.buffer;
    return (
      (correction ? (hi ? "Samajh gaya. " : "Thanks for clarifying. ") : "") +
      (economy
        ? reason +
          " · " +
          amount +
          (portions > 1 ? " total (" + portions + " portions)" : "") +
          ". "
        : "") +
      (hi
        ? (tight ? "Time tight hai. " : "") +
          a.name +
          " kareeb " +
          label +
          " tak aa sakta hai."
        : (tight ? "That’s a tight window. " : "") +
          a.name +
          " could arrive around " +
          label +
          ".") +
      (buffer
        ? " " +
          buffer +
          (hi
            ? " min khane ke liye alag rakhe hain."
            : " min reserved for eating.")
        : "")
    );
  }
  if (economy && !recall)
    return (
      (correction ? (hi ? "Samajh gaya. " : "Thanks for clarifying. ") : "") +
      reason +
      (f.taste_preferences?.includes("lunch") ? " · Lunch" : "") +
      " · " +
      price +
      " · " +
      a.eta_minutes +
      " min."
    );
  if (m.timing?.approximate && m.timing.target)
    return (
      "You mentioned around " +
      timeLabel(m.timing.target) +
      " IST. If you order now, " +
      a.name +
      " could arrive around " +
      timeLabel(estimate(a.eta_minutes).arrival) +
      " IST. Delivery can’t be scheduled."
    );
  if (!f.heatOrder && !correction && !recall && !focus && a.context?.mealHint) {
    const occasion = m.timing?.occasion;
    const reason =
      occasion &&
      [
        "movie",
        "study",
        "friends",
        "birthday",
        "match",
        "family",
        "college",
        "travel",
        "break",
      ].includes(occasion)
        ? (
            {
              movie: "movie night",
              study: "a study break",
              friends: "sharing",
              birthday: "a birthday",
              match: "the match",
              family: "a family meal",
              college: "a quick bite",
              travel: "a quick bite",
              break: "a short break",
            } as Record<string, string>
          )[occasion]
        : a.context.mealHint[0];
    return hi
      ? a.context.mealHint[0] +
          " ke liye " +
          a.name +
          " kaisa rahega? Kareeb " +
          a.eta_minutes +
          " min."
      : "For " +
          reason +
          ", how about " +
          a.name +
          "? Estimated delivery in " +
          a.eta_minutes +
          " min.";
  }
  if (f.heatOrder) {
    const highest = f.heatOrder === "highest";
    const best = highest
      ? hi
        ? "Sabse teekha"
        : "Highest spice"
      : hi
        ? "Sabse mild"
        : "Lowest spice";
    const time =
      f.priority === "eta"
        ? hi
          ? " Barabar spice par jaldi delivery pehle."
          : " Faster delivery breaks spice ties."
        : "";
    return (
      best +
      (hi ? " in matches mein · " : " among these matches · ") +
      a.name +
      " · " +
      a.spice_level +
      "/5 · " +
      a.eta_minutes +
      " min." +
      time
    );
  }
  if (portions > 1 && !correction && !recall) {
    const bill = "₹" + (a.price_inr * portions).toLocaleString("en-IN");
    return hi
      ? portions +
          " × " +
          a.name +
          " ka total " +
          bill +
          " hai. Kareeb " +
          a.eta_minutes +
          " min lagenge."
      : portions +
          " × " +
          a.name +
          " comes to " +
          bill +
          " in total, with estimated delivery in " +
          a.eta_minutes +
          " min.";
  }
  const b = m.choices.find(
    (c) => family(c.name) !== family(a.name) && c.eta_minutes === a.eta_minutes,
  );
  const eta = a.eta_minutes;
  const names = b ? a.name + (hi ? " aur " : " and ") + b.name : a.name;
  const arrival = hi
    ? names +
      (b ? " dono" : "") +
      " kareeb " +
      eta +
      " min mein aa " +
      (b ? "sakte hain." : "sakta hai.")
    : names +
      (b ? " both have" : " has") +
      " an estimated delivery time of " +
      eta +
      " min.";
  if (recall && focus)
    return (
      (hi ? "Haan, yaad hai. " : "You asked for ") + focus + ". " + arrival
    );
  if (noCompare)
    return hi
      ? "Meri pick " +
          a.name +
          " hai. ₹" +
          a.price_inr +
          " mein, kareeb " +
          eta +
          " min mein aa sakta hai."
      : "My pick is " +
          a.name +
          " at ₹" +
          a.price_inr +
          ", about " +
          eta +
          " min away.";
  if (correction) {
    if (sweet && f.max_spice === 0)
      return hi
        ? "Samajh gaya, meetha chahiye aur bilkul teekha nahi. Pehle waale hata diye. " +
            arrival
        : "Sorry, you wanted something sweet with no heat. These new picks are 0/5 for spice. " +
            arrival;
    return (
      (hi
        ? "Samajh gaya, pehle waale hata diye. "
        : "Sorry I missed that. I’ve left out the last picks. ") +
      (focus ? (hi ? "Ab dekhte hain " : "Looking for ") + focus + ". " : "") +
      arrival
    );
  }

  if (sweet && f.priority === "eta") {
    const mild = f.max_spice !== undefined && f.max_spice <= 2;
    return (
      (hi
        ? "Kuch meetha" +
          (mild
            ? f.max_spice === 0
              ? " aur spice level zero"
              : " aur kam teekha"
            : "") +
          ", woh bhi jaldi? "
        : "For a quick" + (mild ? ", mild" : "") + " sweet option, ") + arrival
    );
  }
  return (
    (focus
      ? (hi ? "Aapki pasand ke hisaab se — " : "For ") +
        focus +
        (hi ? ". " : ", ")
      : "") + arrival
  );
}
