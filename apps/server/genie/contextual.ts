import { money } from "@twiggy/contracts";
import { candidates } from "./ranking";
import { constraints } from "./intent";
import type { RequestContext } from "./builder";
import type { Choice, Basket } from "./state";

type Route =
  | {
      kind: "budget";
      scope: "saved" | "order" | "unclear" | "mandatory";
      amount?: number;
    }
  | {
      kind:
        | "budgetReview"
        | "price"
        | "reference"
        | "previous"
        | "explain"
        | "decline"
        | "ack"
        | "unclear"
        | "unsupported";
    };
export function contextual({ t, m, local }: RequestContext): Route | undefined {
  if (/^(?:review|show|check) (?:my )?budget$/.test(t) && !m.transaction)
    return { kind: "budgetReview" };
  const amount = t.match(/(?:₹\s*)?(\d+(?:\.\d{1,2})?)(?![\d.])/)?.[1];
  const hard =
    /\b(?:strictly|no exceptions|hard (?:cap|limit)|(?:do not|don't|never) (?:let .* )?exceed|se zyada mat|mandatory limit)\b/.test(
      t,
    );
  const command =
    /\b(?:budget|limit)\b/.test(t) &&
    /\b(?:set|change|update|kardo|kar do|kar|karo|rakho|rakhna|rakhe|badlo)\b/.test(
      t,
    ) &&
    !/\b(?:recommend|suggest|dikha\w*|add|find|food)\b/.test(t);
  const follow =
    m.budgetScope !== undefined &&
    /^(?:saved|profile|permanent|this order|just this order|sirf is order|order only|is order)(?: only| ka| budget)?$/.test(
      t,
    );
  if (command && /\b(?:mat|don't|do not|never|what if|agar)\b/.test(t) && !hard)
    // A withdrawal must reach the transaction handler, which forgets only
    // the proposed increase and preserves the requested food and quantity.
    return m.transaction?.kind === "budget" ? undefined : { kind: "unclear" };
  const spending =
    /(?:₹|\b(?:budget|rupees?|rs|rupaye|order|limit|maximum|exceed|ke andar)\b)/.test(
      t,
    );
  if (
    hard &&
    (/\b(?:if|agar|suppose|quote|example|what happens|don't set|do not set)\b|["“”]/.test(
      t,
    ) ||
      !spending)
  )
    return { kind: "unclear" };
  if (
    (hard &&
      amount &&
      !/\b(?:minutes?|mins?|spice|d\d{4}|under|below|less than)\b/.test(t)) ||
    command ||
    follow
  )
    return {
      kind: "budget",
      scope: hard
        ? "mandatory"
        : /saved|profile|permanent/.test(t)
          ? "saved"
          : /this order|is order|order only/.test(t)
            ? "order"
            : "unclear",
      amount: follow ? m.budgetScope : amount ? Number(amount) : undefined,
    };
  // A negative instruction may accompany a read-only cost question.
  // Leave pending consent on the decline path. Never infer a mutation.
  if (
    !m.stage &&
    !m.transaction &&
    m.choices.length &&
    /\b(?:what .{1,60}(?:would|will|does) cost|how much (?:would|will|does)|kitna (?:padega|lagega))\b/.test(
      t,
    ) &&
    !/\b(?:cart|bill|time|delivery|minutes)\b/.test(t)
  )
    return { kind: "price" };
  if (
    /\b(?:order mat kar\w*|mat (?:order|mangana)|(?:don't|do not) (?:place (?:an? |the )?order|order))\b/.test(
      t,
    ) &&
    !/\b(?:options?|show|dikha\w*|instead|add|suggest|bill)\b/.test(t)
  )
    return { kind: "decline" };
  if (
    !m.stage &&
    !m.transaction &&
    /^(?:ok(?:ay)?|no problem|cool|got it|theek hai|thik hai|alright|samajh gaya)(?:,? thanks)?$/.test(
      t,
    )
  )
    return { kind: "ack" };
  if (
    /^(?:pehle|pahle|pehla|pahla|dusra|doosra|second|first) (?:wala|wali)(?: dikha\w*)?$|^show (?:me )?the (first|second) one$/.test(
      t,
    )
  )
    return { kind: "reference" };
  if (
    /^(?:show (?:me )?(?:the )?(?:previous|earlier|last) (?:options|suggestions|picks)|pehle wale (?:options )?dikha\w*)$/.test(
      t,
    )
  )
    return { kind: "previous" };
  if (
    /\b(?:kitna (?:padega|hoga|lagega|dena)|how much (?:would|will|if)|what would .*cost|price of (?:this|that))\b/.test(
      t,
    ) &&
    !/\b(?:cart|bill|time|delivery|minutes)\b/.test(t)
  )
    return { kind: "price" };
  if (
    /^(?:why (?:this|that)(?: one| dish)?|why did you (?:pick|recommend) (?:that|this)|ye kyun|aisa kyun)$/.test(
      t,
    )
  )
    return { kind: "explain" };
  if (
    /^(?:what do you mean|matlab|what was that|kya matlab|please clarify)$/.test(
      t,
    )
  )
    return { kind: "unclear" };
  if (
    !local.venue &&
    !local.ref &&
    local.intent === "DISCOVER" &&
    /^(?:what|where|how|who|why|when|can you|is this)\b/.test(t) &&
    !/\b(?:food|remember|preferences?|taste|restaurants?|dishes|meal|lunch|dinner|breakfast|menu|order|cart|allerg\w*|spice|options)\b/.test(
      t,
    ) &&
    (!local.dish || local.dish === t) &&
    !Object.keys(local.filters ?? {}).length
  )
    return { kind: "unsupported" };
}
type Response = {
  text: string;
  ask?: boolean;
  selected?: Choice[];
  cart?: Basket;
};
export async function answerContext(
  ctx: RequestContext,
  r: Route,
): Promise<Response> {
  const { m, t, user, ch, eventId, local, usage } = ctx;
  const hi = m.language === "hi";
  const ask = (text: string) => ({ text, ask: true });
  const reply = (text: string) => ({ text });
  if (r.kind === "decline")
    return reply(
      hi
        ? "Theek hai. Is message se koi order nahi kiya."
        : "Understood. I didn’t submit an order on this turn.",
    );
  if (r.kind === "unsupported")
    return ask(
      "I can help with food, preferences and your cart. What would you like to check?",
    );
  if (r.kind === "unclear")
    return ask(
      m.choices.length
        ? "Which option should I explain?"
        : "Which part should I clarify?",
    );
  if (r.kind === "budgetReview") {
    const c = await ch.call("view_cart", {});
    return reply(
      "Cart total " +
        money(c.total_inr) +
        " · " +
        (user.account ? "Preferred budget " : "Budget limit ") +
        money(user.budgetPaise / 100) +
        (c.over_preferred_inr
          ? " · " + money(c.over_preferred_inr) + " over preference"
          : "") +
        ".",
    );
  }
  if (r.kind === "ack") {
    if (!m.activeLine && !m.version)
      return reply(hi ? "Theek hai." : "Got it.");
    const c = await ch.call("view_cart", {});
    return reply(
      (hi ? "Theek hai. Cart mein " : "Your cart has ") +
        (c.items.map((i) => i.quantity + " × " + i.name).join(", ") ||
          "0 items") +
        " · " +
        money(c.total_inr) +
        ".",
    );
  }
  if (r.kind === "budget") {
    const n = r.amount;
    if (
      n === undefined ||
      n > 1000000 ||
      !Number.isSafeInteger(Math.round(n * 100)) ||
      /\d+\.\d{3}/.test(t) ||
      (t.match(/\d+(?:\.\d+)?/g)?.length ?? 0) > 1
    )
      return ask(
        hi
          ? "Budget ka amount kitna rakhna hai?"
          : "What amount should I use for the budget?",
      );
    const c = await ch.call("view_cart", {});
    const conflict =
      c.total_inr > n
        ? (hi ? "Cart abhi " : "Your cart is already ") +
          money(c.total_inr) +
          " · " +
          money(c.total_inr - n) +
          " over " +
          money(n) +
          ". "
        : "";
    if (r.scope === "unclear") {
      m.budgetScope = n;
      return ask(
        conflict +
          (hi
            ? "Sirf is order ka budget " +
              money(n) +
              " rakhna hai ya Profile mein saved budget badalna hai?"
            : "Use " +
              money(n) +
              " for this order only or change your saved Profile budget?"),
      );
    }
    if (r.scope === "saved")
      return reply(
        conflict +
          (hi
            ? "Profile → Preferred order budget mein "
            : "Open Profile → Preferred order budget to save ") +
          money(n) +
          (hi
            ? " save kar sakte hain. Abhi budget nahi badla."
            : ". I haven’t changed it."),
      );
    if (r.scope === "order") {
      m.temporaryTarget = n;
      return reply(
        conflict +
          (hi ? "Is order ka target " : "I’ll aim for ") +
          money(n) +
          (hi
            ? " hai. Saved budget aur mandatory limits wahi hain."
            : " for this order. Your saved budget and mandatory limits are unchanged."),
      );
    }
    if (conflict)
      return ask(
        conflict +
          (hi
            ? "Kuch nahi badla. Pehle kis item ki quantity kam karein?"
            : "Nothing changed. Which quantity should we reduce first?"),
      );
    if (
      (c.constraints.max_price ?? Infinity) < n ||
      (c.constraints.under_price ?? Infinity) <= n ||
      (!user.account && n * 100 > user.budgetPaise)
    )
      return ask(
        hi
          ? "Pehle se kam limit lagi hai. Wahi rakhein?"
          : "A stricter spending limit already applies. Keep that limit?",
      );
    const updated = await ch.call("add_to_cart", {
      operation: "limit",
      max_price: n,
      expected_cart_version: c.version,
      idempotency_key: eventId,
    });
    delete m.discoveryBudget;
    m.filters.max_price = Math.min(n, m.filters.max_price ?? Infinity);
    return {
      cart: updated,
      text:
        (hi ? "Mandatory order limit " : "Mandatory order limit set to ") +
        money(n) +
        (hi
          ? " hai. Saved budget nahi badla."
          : ". Your saved budget is unchanged."),
    };
  }
  const group = r.kind === "previous" ? m.previousChoices : m.choices;
  const index = local.ref
    ? local.ref - 1
    : /^(?:dusra|doosra)|\bsecond\b/.test(t)
      ? 1
      : /\b(?:first|pehla|pehle|pahle|pahla)\b/.test(t)
        ? 0
        : -1;
  const selected =
    group?.filter(
      (x, i) =>
        r.kind === "previous" ||
        (index >= 0
          ? index === i
          : group.length === 1 ||
            x.dish_id === m.selected ||
            x.dish_id === local.dish ||
            x.name.toLowerCase().includes(local.dish ?? "\0")),
    ) ?? [];
  if (!selected.length || (r.kind !== "previous" && selected.length !== 1))
    return ask(
      hi
        ? "Kaunsi dish ki baat kar rahe ho? Naam ya option number batao."
        : "Which dish do you mean? Give its name or option number.",
    );
  const quantity = local.quantity ?? selected[0].context?.portions ?? 1;
  const fresh = await candidates(
    ch,
    m,
    user,
    {
      intent: "GET_MENU",
      venue: r.kind === "previous" ? undefined : selected[0].restaurant_id,
      quantity,
      filters: constraints(m.filters),
    },
    [],
    usage,
  );
  const choices = selected.flatMap((x) =>
    fresh.filter((y) => y.dish_id === x.dish_id),
  );
  if (!choices.length)
    return ask(
      "That selection no longer fits your requirements. Check alternatives?",
    );
  const d = choices[0];
  if (r.kind === "price" || r.kind === "explain") {
    m.selected = d.dish_id;
    return reply(
      quantity +
        " × " +
        d.name +
        " · " +
        money(quantity * d.price_inr) +
        (r.kind === "explain"
          ? " · " + d.eta_minutes + " min · Spice " + d.spice_level + "/5"
          : "") +
        (hi
          ? ". Sirf jaankari hai, cart nahi badla."
          : ". Information only. No cart changes."),
    );
  }
  return {
    selected: choices,
    text: choices.map((x) => x.name + " · " + money(x.price_inr)).join(", "),
  };
}
