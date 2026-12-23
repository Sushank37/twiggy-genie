import type { Event } from "../../server/genie/state";
import { orderStatus, diet, allergen } from "../format";
const small =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const tens =
  "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
export function numberWords(n: number): string {
  if (n < 0 || !Number.isSafeInteger(n))
    return String(n).replace(".", " point ");
  if (n < 20) return small[n];
  if (n < 100)
    return tens[Math.floor(n / 10)] + (n % 10 ? " " + small[n % 10] : "");
  const [k, word]: [number, string] =
    n >= 10000000
      ? [10000000, "crore"]
      : n >= 100000
        ? [100000, "lakh"]
        : n >= 1000
          ? [1000, "thousand"]
          : [100, "hundred"];
  return (
    numberWords(Math.floor(n / k)) +
    " " +
    word +
    (n % k ? (n % k < 100 ? " and " : " ") + numberWords(n % k) : "")
  );
}
export const inr = (n: number, hi = false) => {
  const p = Math.round(100 * n),
    whole = Math.floor(p / 100),
    fraction = p % 100;
  return hi
    ? whole + " रुपये" + (fraction ? " और " + fraction + " पैसे" : "")
    : numberWords(whole) +
        (whole === 1 ? " rupee" : " rupees") +
        (fraction
          ? " and " +
            numberWords(fraction) +
            (fraction === 1 ? " paisa" : " paise")
          : "");
};
export const duration = (n: number, hi = false) =>
  hi ? n + " मिनट" : numberWords(n) + (n === 1 ? " minute" : " minutes");
export const score = (n: number, hi = false) =>
  hi ? "पाँच में से " + n : numberWords(n) + " out of five";
const hindi: Record<string, string> = {
  PLACED: "ऑर्डर हो गया",
  ACCEPTED: "रेस्तरां ने ऑर्डर स्वीकार कर लिया",
  PREPARING: "खाना बन रहा है",
  OUT_FOR_DELIVERY: "ऑर्डर निकल गया है",
  DELIVERED: "ऑर्डर पहुँच गया",
  CANCELLED: "ऑर्डर रद्द हो गया",
  veg: "शाकाहारी",
  nonveg: "मांसाहारी",
  egg: "अंडा",
  peanut: "मूंगफली",
  tree_nut: "मेवे",
  dairy: "डेयरी",
  gluten: "ग्लूटेन",
  soy: "सोया",
  shellfish: "शेलफिश",
};
function food(name: string, hi: boolean) {
  return /^[a-z ]{2,44}(?: \((?:regular|large|special|combo|coastal)\))?$/i.test(
    name,
  ) &&
    !/\b(?:password|token|secret|key|address|confirm|order|street|road)\b/i.test(
      name,
    )
    ? name.replace(/[()]/g, "").trim()
    : hi
      ? "यह व्यंजन"
      : "This dish";
}
// Construct new summaries from validated facts. Never speak arbitrary assistant/user strings.
export function summarize(events: Event[], hi = false) {
  for (const e of [...events].reverse()) {
    switch (e.type) {
      case "preview_ready":
      case "second_confirmation_required": {
        const p = e.data;
        if (Date.parse(p.expires_at) <= Date.now())
          return hi
            ? "फिर से बिल देखें।"
            : "This review has expired. Request a new bill.";
        return (
          (hi ? "अभी ऑर्डर नहीं हुआ। कुल " : "No order placed yet. Total ") +
          inr(p.total_inr, hi) +
          ". " +
          duration(p.eta_minutes, hi) +
          ". " +
          (p.stage === 2
            ? hi
              ? "दूसरी मंजूरी ज़रूरी है।"
              : "A separate second approval is required."
            : hi
              ? "स्क्रीन पर बिल देखें।"
              : "Review the bill on screen.")
        );
      }
      case "order_placed":
      case "order_status_updated":
        return (
          (hi ? hindi[e.data.status] : orderStatus(e.data.status)) +
          ". " +
          inr(e.data.total_inr, hi) +
          "."
        );
      case "cart_updated":
        return e.data.items.length
          ? (hi ? "कार्ट में " : "In your cart, ") +
              e.data.items
                .slice(0, 2)
                .map(
                  (x) =>
                    (hi ? x.quantity : numberWords(x.quantity)) +
                    " " +
                    food(x.name, hi),
                )
                .join(", ") +
              ". " +
              (hi ? "कुल " : "Total ") +
              inr(e.data.total_inr, hi) +
              "."
          : hi
            ? "कार्ट खाली है।"
            : "Your cart is empty.";
      case "meal_plan":
        return (
          (hi ? "भोजन का सुझाव। " : "Meal suggestion. ") +
          e.data.lines
            .map((l) => l.quantity + " " + food(l.dish.name, hi))
            .join(", ") +
          ". " +
          inr(e.data.total, hi) +
          ". " +
          duration(e.data.eta, hi) +
          ". " +
          (hi ? "अभी ऑर्डर नहीं हुआ।" : "No order placed.")
        );
      case "recommendations":
      case "comparison":
        return e.data
          .slice(0, 2)
          .map((c) => {
            const q = c.context?.portions ?? 1;
            const restrictions =
              c.context?.exclusions
                ?.filter((x) => Object.hasOwn(hindi, x))
                .map((x) => (hi ? hindi[x] : allergen(x))) ?? [];
            return (
              (q === 1 ? "" : (hi ? q : numberWords(q)) + " ") +
              food(c.name, hi) +
              ". " +
              inr(q * c.price_inr, hi) +
              ", " +
              duration(c.eta_minutes, hi) +
              ". " +
              (hi ? hindi[c.veg_type] : diet(c.veg_type)) +
              ". " +
              (hi ? "तीखापन " : "Spice ") +
              score(c.spice_level, hi) +
              ". " +
              (hi ? "रेटिंग " : "Rating ") +
              score(c.rating, hi) +
              ". " +
              (restrictions.length
                ? (hi ? "सूची के अनुसार परहेज़, " : "Catalogue exclusions, ") +
                  restrictions.join(", ") +
                  ". "
                : "")
            );
          })
          .join(" ");
      case "recovery":
        return (
          (hi ? "बजट से अधिक " : "Over budget by ") + inr(e.data.gap, hi) + "."
        );
      case "error":
        return hi
          ? "कृपया स्क्रीन पर जानकारी देखें।"
          : "Please check the issue on screen before continuing.";
      case "clarification_required":
        return hi
          ? "मुझे कुछ और जानकारी चाहिए।"
          : "I need a little more information. Please check the question on screen.";
    }
  }
  return hi ? "जवाब स्क्रीन पर देखें।" : "Please read the response on screen.";
}
export function chooseVoice(
  list: SpeechSynthesisVoice[],
  uri: string,
  lang: string,
) {
  const exact = (loc: string) =>
    list.find(
      (v) => v.lang.toLowerCase().replace("_", "-") === loc.toLowerCase(),
    );
  return (
    list.find((v) => v.voiceURI === uri) ||
    exact(lang) ||
    list.find((v) => v.lang.slice(0, 2) === lang.slice(0, 2)) ||
    exact("en-IN") ||
    list.find((v) => v.lang.startsWith("en"))
  );
}
