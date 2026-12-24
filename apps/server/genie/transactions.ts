import { limits } from "@twiggy/contracts";
import { tighten } from "@twiggy/commerce";
import { family } from "./food";
import {
  Problem,
  type Basket,
  type Memory,
  type Transaction,
  type Profile,
  type Emit,
  type Usage,
} from "./state";
import { constraints, merge, type Frame } from "./intent";
import type { Channel } from "./mcp-client";
import { candidates } from "./ranking";

export type Attempt = {
  cart: Basket;
  operation: "add" | "set" | "swap" | "remove";
  replace?: string;
};
export function base(cart: Basket) {
  const created = Date.now();
  return {
    created,
    expires: created + 300000,
    version: cart.version,
    items: cart.items,
    source: cart.restaurant?.name ?? "",
    total: cart.total_inr,
  };
}
export function offer(m: Memory, p: Transaction, send: Emit) {
  m.transaction = p;
  const card = { ...p };
  Reflect.deleteProperty(card, "proposal");
  send({ type: "transaction", data: card });
}
export function conflict(
  m: Memory,
  user: Profile,
  send: Emit,
  attempt: Attempt,
  problem: Problem,
) {
  const d = problem.details;
  if (!d) return;
  const hi = m.language === "hi",
    { cart, operation, replace } = attempt;
  const r = d.replacement;
  if (r && r.version === cart.version) {
    offer(
      m,
      {
        ...base(cart),
        kind: "switch",
        proposal: r.proposal,
        target: r.restaurant.name,
        item: r.item,
      },
      send,
    );
    const from = cart.items.map((i) => i.quantity + " × " + i.name).join(", ");
    return (
      cart.restaurant?.name +
      " · " +
      from +
      " (₹" +
      cart.total_inr +
      ")" +
      (hi ? " hata kar " : " will be removed. Switch to ") +
      r.restaurant.name +
      " · " +
      r.item.quantity +
      " × " +
      r.item.name +
      " (₹" +
      r.item.line_inr +
      ")" +
      (hi ? " daal doon?" : "?")
    );
  }
  if (problem.code === "ALLERGEN_CONFLICT") {
    const excluded = [
      ...new Set([
        ...user.allergens,
        ...(m.filters.exclude_allergens ?? []),
        ...(cart.constraints.exclude_allergens ?? []),
      ]),
    ];
    const item = d.items?.find((i) => i.reasons.includes("ALLERGEN_CONFLICT"));
    if (item) {
      const listed = item.allergens.filter((a) => excluded.includes(a));
      offer(
        m,
        { ...base(cart), kind: "allergy", item, excluded: listed },
        send,
      );
      return (
        item.name +
        (hi ? " mein " : " lists ") +
        listed.join(", ").replaceAll("_", " ") +
        (hi
          ? " hai. Cart nahi badla. Doosre options dekhein?"
          : ". I kept your cart. Find eligible alternatives?")
      );
    }
  }
  if (
    operation !== "remove" &&
    d.focus &&
    d.budget_inr !== undefined &&
    d.shortfall_inr !== undefined &&
    d.proposed_inr !== undefined &&
    problem.code === "BUDGET_EXCEEDED"
  ) {
    offer(
      m,
      {
        ...base(cart),
        kind: "budget",
        item: d.focus,
        operation,
        replace,
        cap: d.budget_inr,
        lower: d.lower_quantity ?? null,
        proposed: d.proposed_inr,
        gap: d.shortfall_inr,
        profileBudget: user.budgetPaise / 100,
      },
      send,
    );
    return (
      d.focus.quantity +
      " × " +
      d.focus.name +
      " · ₹" +
      d.proposed_inr +
      (hi
        ? " total. ₹" +
          d.budget_inr +
          " se ₹" +
          d.shortfall_inr +
          " zyada. Saste options ya budget dekhein?"
        : " total. ₹" +
          d.shortfall_inr +
          " over your ₹" +
          d.budget_inr +
          " limit. Find alternatives or review the budget?")
    );
  }
}
const words: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  एक: 1,
  दो: 2,
  तीन: 3,
};
function number(s: string) {
  return words[s] ?? Number(s);
}
const end =
  /^(?:please )?(?:keep (?:the |my )?(?:old one|current cart|original|it|one)|leave it|rehne do|nahi chahiye|cancel (?:that |the |this )?(?:change|modification|switch)|no(?: thanks)?|nahi|(?:actually )?(?:previous quantity|ek|one)(?: hi)? rehne do|stop)$/;
const accept =
  /^(?:please )?(?:(?:yes )?(?:switch|replace|change|swap)(?: it| in (?:the )?cart| restaurants?| (?:my |the )?cart| kar do)?|go ahead and switch|yes(?: please)?|haan(?: bhai)? (?:change kar|kar de|wahi)|usse hata ke ye daal|बदल दो|स्विच करो)$/;
const ordinal =
  /\b(first|second|third|pehl[ae]|doo?sr[ae]|du[s]r[ae]|teesr[ae])\b/;
const pos = (word: string) =>
  /first|pehl/.test(word) ? 1 : /third|teesr/.test(word) ? 3 : 2;
function replacement(t: string) {
  const hit = t.match(
    /^(?:(.+?) (?:hata ke|hata kar|ki jagah|change kar(?:ke| ke))|(?:replace|swap|switch) (.+?) (?:with|for|to)) (.+?)(?: daal(?:na)?| dal(?:na)?| add)?(?: do)?(?: bhai)?$/,
  );
  if (!hit) return;
  const old = (hit[1] ?? hit[2]).replace(/^the /, "");
  return {
    source:
      /^(?:it|this|that|in (?:the )?cart|usse|ise|iski|uski|isko|ye)$/.test(old)
        ? undefined
        : old,
    target: hit[3],
  };
}
type Outcome = {
  message: string;
  cart?: Basket;
  choices?: Memory["choices"];
  ask?: boolean;
};
export type Changes = {
  portions?: number;
  delta?: number;
  factor?: number;
  target?: string;
  retain?: boolean;
  expensive?: boolean;
  bound?: number;
  preserve?: boolean;
};
export function confirmsSwitch(t: string, p: Transaction | undefined) {
  if (p?.kind !== "switch") return false;
  const named = family(p.item.name),
    repl = replacement(t);
  return (
    accept.test(t) ||
    (!repl?.source && repl?.target === named) ||
    t === "haan " + named + " hi chahiye"
  );
}
export async function resolve(
  t: string,
  m: Memory,
  user: Profile,
  local: Frame,
  ch: Channel,
  send: Emit,
  usage: Usage,
  eventId: string,
  change: Changes,
): Promise<Outcome | undefined> {
  const pending = m.transaction,
    hi = m.language === "hi";
  delete m.transaction;
  const hasNewFilters = Object.keys(local.filters ?? {}).length > 0;
  const kept = {
    message: hi ? "Cart wahi rakha hai." : "I kept your cart unchanged.",
  };
  const prompt = (message: string) => ({ message, ask: true });
  const repl = replacement(t);
  const order = ordinal.exec(t);
  const ref = order ? pos(order[1]) : local.ref;
  const cancel = end.test(t);
  const check = async (p: Transaction) => {
    if (p.expires <= Date.now()) throw new Problem("ACTION_EXPIRED");
    const cart = await ch.call("view_cart", {});
    if (cart.version !== p.version) throw new Problem("CART_CHANGED");
    return cart;
  };
  if (pending && cancel) return kept;
  // Refusing a budget change withdraws that proposal only. Do not keep
  // a previously suggested increase available for a later "resume".
  if (
    pending?.kind === "budget" &&
    /\b(?:budget|limit|ceiling)\b/.test(t) &&
    /\b(?:don't|do not|never|mat|unchanged|nahi badh\w*|keep (?:the |my )?(?:current|old|same))\b/.test(
      t,
    )
  ) {
    if (pending.expires <= Date.now()) throw new Problem("ACTION_EXPIRED");
    const next = { ...pending };
    delete next.request;
    offer(m, next, send);
    const amount =
      pending.item.quantity +
      " × " +
      pending.item.name +
      " · ₹" +
      pending.proposed +
      ". ";
    return prompt(
      amount +
        (hi
          ? "Budget nahi badlega. Saste options dekhein?"
          : "Your spending limit stays the same. Find alternatives for that quantity?"),
    );
  }
  if (
    pending &&
    /^(?:yes|haan|ok|okay)\b.*\b(?:but|lekin|after|pehle|except)\b/.test(t)
  )
    return prompt(
      "I kept the cart as it was. Which detail should I change first?",
    );
  if (
    pending &&
    /^(?:what if|how about|what happens|can i|should i|don't|do not|never)\b/.test(
      t,
    )
  )
    return kept;
  if (
    pending &&
    /^(?:no|yes|haan|okay)\b.*\b(?:wait|stop|mat|not now|hold)\b/.test(t)
  )
    return kept;
  if (pending && pending.expires <= Date.now())
    throw new Problem("ACTION_EXPIRED");
  if (
    pending?.kind === "switch" &&
    /^(?:same quantity|wahi wala|pehle wala hata|doosra wala daal)$/.test(t)
  ) {
    offer(m, { ...pending }, send);
    return prompt(
      "Replace the entire cart with " +
        pending.item.name +
        " for ₹" +
        pending.item.line_inr +
        "?",
    );
  }
  if (pending?.kind === "switch") {
    if (confirmsSwitch(t, pending) && !hasNewFilters) {
      const cart = await ch.call("add_to_cart", {
        operation: "switch",
        dish_id: pending.item.dish_id,
        quantity: pending.item.quantity,
        proposal: pending.proposal,
        expected_cart_version: pending.version,
        idempotency_key: eventId,
        constraints: constraints(m.filters),
      });
      return {
        cart,
        message:
          (hi
            ? "Restaurant badal diya. "
            : "Replaced " +
              pending.items.map((i) => i.name).join(", ") +
              " with ") +
          pending.item.name +
          " · ₹" +
          cart.total_inr +
          ".",
      };
    }
    if (
      /^(?:switch|change|replace|yes|haan)\b/.test(t) &&
      !repl &&
      !hasNewFilters
    ) {
      return prompt(
        "I kept your cart. Which dish and quantity should replace it?",
      );
    }
  }
  // A switch is actionable only after a priced, eligible proposal. In
  // particular, an allergen refusal must never route "switch" to search.
  if (
    pending &&
    pending.kind !== "switch" &&
    /^(?:please )?(?:switch|replace it|change it|swap it)(?: it| in (?:the )?cart| restaurants?| kar do)?$/.test(
      t,
    )
  ) {
    await check(pending);
    offer(m, { ...pending }, send);
    if (pending.kind === "allergy")
      return prompt(
        hi
          ? "Allergen conflict hai. Cart nahi badla. Doosre options dekhein?"
          : "That change conflicts with your exclusions. I kept the cart. Find eligible alternatives?",
      );
    if (pending.kind === "budget")
      return prompt(
        hi
          ? "Budget se zyada hai. Saste options dekhein?"
          : "That change exceeds the current limit. Keep the affordable quantity or find alternatives?",
      );
    return prompt("Which dish should replace it? I kept your cart as it was.");
  }
  if (pending?.kind === "budget") {
    const p = pending,
      item = p.item;
    const more =
      /\b(?:want|need|chahiye|chahie|both|tension|badha|limit|budget|insist|hi chahiye)\b/.test(
        t,
      );
    const alternatives =
      /\b(?:cheaper|alternatives?|sasta|saste|kuch aur|instead|under|within|andar)\b/.test(
        t,
      ) && !/\b(?:make|set)\b/.test(t);
    const proposed =
      local.filters?.max_price ?? Number(t.match(/\b(\d+) tak\b/)?.[1] ?? 0);
    const unchanged = /\b(?:don't|do not|mat|tension|nahi)\b/.test(t);
    if (
      /^(?:resume|resume change|apply change|retry quantity|keep affordable quantity|try \d+)$/.test(
        t,
      )
    ) {
      const now = await ch.call("view_cart", {});
      const profileOnly =
        p.request !== undefined &&
        now.version === p.version + 1 &&
        user.budgetPaise === p.request * 100 &&
        p.profileBudget !== p.request &&
        JSON.stringify(
          now.items.map((i) => [i.dish_id, i.quantity, i.unit_inr]),
        ) ===
          JSON.stringify(
            p.items.map((i) => [i.dish_id, i.quantity, i.unit_inr]),
          );
      if (now.version !== p.version && !profileOnly)
        throw new Problem("CART_CHANGED");
      const lower = t.startsWith("keep") || t.startsWith("try");
      const n = lower ? p.lower : item.quantity;
      if (!n || (t.startsWith("try") && t !== "try " + n))
        return prompt("Which quantity would you like?");
      if (!lower && (!p.request || p.request > user.budgetPaise / 100)) {
        offer(m, { ...p }, send);
        return prompt(
          "Your saved budget is unchanged. Review Profile settings before resuming.",
        );
      }
      const old = now.items.find((i) => i.dish_id === item.dish_id);
      if (old?.quantity === n) return kept;
      if (!lower && p.request && p.request <= user.budgetPaise / 100)
        merge(m, { max_price: p.request }, user);
      const editOp = p.operation === "swap" ? "swap" : old ? "set" : "add";
      const cart = await ch
        .call("add_to_cart", {
          operation: editOp,
          dish_id: item.dish_id,
          replace_dish_id: p.replace,
          quantity: n,
          expected_cart_version: now.version,
          idempotency_key: eventId,
          constraints: constraints(m.filters),
        })
        .catch((error) => {
          if (error instanceof Problem) {
            const message = conflict(
              m,
              user,
              send,
              { cart: now, operation: editOp, replace: p.replace },
              error,
            );
            if (message) {
              send({ type: "error", data: { code: error.code } });
              return { ask: true, message };
            }
          }
          throw error;
        });
      if ("message" in cart) return cart;
      return {
        cart,
        message:
          (hi ? "Ab " : "Updated to ") +
          n +
          " × " +
          item.name +
          " · ₹" +
          cart.total_inr +
          ".",
      };
    }
    if (alternatives && !local.dish?.startsWith("D")) {
      const current = await check(p);
      const remaining = current.items.filter(
        (i) => i.dish_id !== (p.replace ?? item.dish_id),
      );
      const rest =
        remaining.reduce((s, i) => s + Math.round(i.line_inr * 100), 0) / 100;
      const room =
        Math.min(
          p.cap,
          local.filters?.max_price ?? Infinity,
          (local.filters?.under_price ?? Infinity) - 0.01,
        ) - rest;
      if (room <= 0)
        return prompt(
          "The other items use the budget. Which line should I change?",
        );
      const scope = {
        ...m,
        filters: {
          ...m.filters,
          ...tighten(limits.parse(current.constraints), constraints(m.filters)),
          max_price: Math.floor(room * 100) / 100,
          priority: "price" as const,
        },
      };
      const choices = await candidates(
        ch,
        scope,
        user,
        {
          intent: "RECOMMEND",
          quantity: item.quantity,
          venue: remaining.length
            ? current.restaurant?.restaurant_id
            : undefined,
        },
        current.items.map((i) => i.dish_id),
        usage,
      );
      if (!choices.length)
        return prompt(
          "No eligible replacement fits with the other items. Review the cart?",
        );
      const selected = choices.slice(0, 3);
      if (current.items.some((i) => i.dish_id === (p.replace ?? item.dish_id)))
        offer(
          m,
          {
            ...base(current),
            kind: "replacement",
            dish: p.replace ?? item.dish_id,
            quantity: item.quantity,
          },
          send,
        );
      return {
        choices: selected,
        message:
          (hi ? "Har option ka total" : "Each option, including other items") +
          " · " +
          selected
            .map(
              (c) =>
                c.name +
                " ₹" +
                Number((rest + c.price_inr * item.quantity).toFixed(2)),
            )
            .join(" · ") +
          ". " +
          (hi ? "Kaunsa badlein?" : "Which should I use?"),
      };
    }
    if (
      (more || proposed || /^review budget$/.test(t)) &&
      (!local.dish ||
        /\b(?:budget|limit|tak|chahiye|quantity)\b/.test(t) ||
        /^(?:\d+|one|two|three|four|five|six|ek|do|teen)$/.test(local.dish) ||
        /\b(?:want|need|insist on) (?:both|\d+|one|two|three|four|five|six)(?: of (?:them|these)| portions?| plates?)?(?: please)?$/.test(
          t,
        ))
    ) {
      const price =
        !unchanged && proposed
          ? proposed
          : t === "review budget"
            ? p.proposed
            : p.request;
      if (proposed && !unchanged) {
        if (proposed * 100 > user.budgetPaise)
          send({ type: "error", data: { code: "PROFILE_BUDGET" } });
        else merge(m, { max_price: proposed }, user);
      }
      offer(m, { ...p, request: price }, send);
      const total =
        item.quantity + " × " + item.name + " · ₹" + p.proposed + ". ";
      if (price || /^review budget$|limit badha/.test(t)) {
        return prompt(
          total +
            (price && price <= user.budgetPaise / 100
              ? "Resume to apply ₹" +
                price +
                " for this chat. Existing cart caps still apply."
              : "Review Profile settings. Saving " +
                (price ? "₹" + price : "a higher limit") +
                " changes your saved budget for future orders. Then choose Resume change. No changes yet."),
        );
      }
      return prompt(
        total +
          (hi
            ? "Quantity yaad hai. Budget wahi hai. Saste options ya budget dekhein?"
            : "Your limit is unchanged. Find alternatives or review the budget?"),
      );
    }
  }
  if (pending?.kind === "allergy") {
    if (t === "review restrictions")
      return {
        message:
          "Exclusions · " +
          [
            ...new Set([
              ...user.allergens,
              ...(m.filters.exclude_allergens ?? []),
            ]),
          ]
            .join(", ")
            .replaceAll("_", " ") +
          ". Cross-contact information is unavailable.",
      };
    if (/^(?:find |show )?(?:eligible )?alternatives?$/.test(t)) {
      const current = await check(pending);
      const selected = pending.item;
      const other = current.items.filter((i) => i.dish_id !== selected.dish_id);
      const room =
        (current.preferred_budget_inr !== undefined &&
        current.constraints.max_price === undefined &&
        current.constraints.under_price === undefined
          ? 1000000
          : current.budget_inr) - other.reduce((s, i) => s + i.line_inr, 0);
      if (room <= 0) return prompt("Review the other cart items first.");
      const scope = {
        ...m,
        filters: {
          ...m.filters,
          ...tighten(limits.parse(current.constraints), constraints(m.filters)),
          max_price: Math.min(room, m.filters.max_price ?? Infinity),
        },
      };
      const choices = (
        await candidates(
          ch,
          scope,
          user,
          {
            intent: "RECOMMEND",
            quantity: selected.quantity,
            venue: other.length ? current.restaurant?.restaurant_id : undefined,
          },
          current.items.map((i) => i.dish_id),
          usage,
        )
      ).slice(0, 3);
      if (!choices.length)
        return prompt("No replacements fit these limits. Review cart?");
      if (other.length < current.items.length)
        offer(
          m,
          {
            ...base(current),
            kind: "replacement",
            dish: selected.dish_id,
            quantity: selected.quantity,
          },
          send,
        );
      return {
        choices,
        message:
          "These options have no listed conflicts. Cross-contact information is unavailable. Which do you prefer?",
      };
    }
  }
  const selection =
    /^(?:(?:the|option|nahi|use|take|choose|add) )?(?:\d+|one|two|three|first|second|third|pehl[ae]|doo?sr[ae]|dusr[ae]|teesr[ae])(?: one| item| wala| wali)?(?: daal| please)?$/.test(
      t,
    );
  if (
    pending &&
    /^(?:don't|do not|not |what if|never|yes but|can i |why |how |no )|\bmat\b/.test(
      t,
    )
  )
    return kept;
  if (
    pending?.kind === "line" &&
    ref &&
    selection &&
    !local.dish &&
    !/^add /.test(t)
  ) {
    change.bound = pending.version;
    local.ref = ref;
    local.intent = pending.operation;
    local.quantity = pending.quantity;
    change.delta = pending.delta;
    change.factor = pending.factor;
    change.retain = pending.retain;
    change.target = pending.target;
    return;
  }
  if (
    pending?.kind === "quantity" &&
    /^(?:\d+|one|two|three|four|five|six|ek|do|teen)$/.test(t)
  ) {
    change.bound = pending.version;
    local.intent = "SET_QUANTITY";
    local.quantity = number(t);
    local.dish = pending.dish;
    return;
  }
  if (
    pending?.kind === "replacement" &&
    ((ref && selection) || /^add d\d{4}$/.test(t))
  ) {
    const target = ref ? m.choices[ref - 1]?.dish_id : local.dish;
    if (!target || !m.choices.some((c) => c.dish_id === target))
      return prompt("Which replacement do you mean?");
    change.bound = pending.version;
    change.target = target;
    change.portions = pending.quantity;
    local.intent = "SWAP_ITEM";
    local.dish = pending.dish;
    delete local.ref;
    return;
  }
  if (
    pending?.kind === "replacement" &&
    local.dish &&
    !hasNewFilters &&
    m.choices.some((c) => family(c.name) === t || c.dish_id.toLowerCase() === t)
  ) {
    change.bound = pending.version;
    change.target = local.dish;
    local.dish = pending.dish;
    local.intent = "SWAP_ITEM";
    return;
  }
  if (
    !pending &&
    /^(?:switch(?: in (?:the )?cart| it| restaurant| kar do)?|resume change|cancel change|keep current cart|keep affordable quantity)$/.test(
      t,
    )
  )
    return prompt(
      "There is no active change. Which dish would you like to change?",
    );
  if (/^don't|^do not|^not |^what if|^never|^yes but|\bmat\b/.test(t)) return;
  const pickBy = t.match(
    /^(?:the )?(cheaper|cheapest|sasta|fastest|faster|jaldi aane|less spicy|milder|kam teekha) (?:one|wala|wali)(?: please)?$/,
  );
  if (
    pickBy ||
    /^(?:nahi (?:dusra|doosra)|pehle wala better tha|jo tune pehle bataya tha|wahi wala|haan wahi|same as before)$/.test(
      t,
    )
  ) {
    const criterion = pickBy?.[1];
    const key =
      criterion && /cheap|sasta/.test(criterion)
        ? "price_inr"
        : criterion && /fast|jaldi/.test(criterion)
          ? "eta_minutes"
          : "spice_level";
    const selected = criterion
      ? m.choices.filter(
          (c) => c[key] === Math.min(...m.choices.map((x) => x[key])),
        )
      : /pehle|nahi/.test(t)
        ? m.choices.slice(
            t.startsWith("nahi") ? 1 : 0,
            t.startsWith("nahi") ? 2 : 1,
          )
        : m.choices.filter(
            (c) => m.choices.length === 1 || c.dish_id === m.selected,
          );
    if (selected.length !== 1)
      return prompt(
        hi
          ? "Kaunsa option? Dish ka naam ya number batao."
          : "Which option do you mean? Tell me its number or dish name.",
      );
    local.intent = "DISCOVER";
    local.ref = m.choices.indexOf(selected[0]) + 1;
    delete local.dish;
    delete local.adjust;
    local.filters = {};
    return;
  }
  // A comparative describes the replacement, not a catalogue name. Keep the
  // source so two matching cart lines still require an explicit selection.
  if (
    repl &&
    !/\bd\d{4}\b/i.test(t) &&
    local.adjust === "milder" &&
    /^(?:(?:something|anything|a|an|some) )?(?:a little |a bit )?(?:less spicy|milder|kam teekha)(?: one| option| alternative)?(?: please)?$/.test(
      repl.target,
    )
  ) {
    local.intent = "SWAP_ITEM";
    local.dish = repl.source;
    return;
  }
  if (repl && !/cheaper|milder|faster|d\d{4}/.test(t)) {
    local.intent = "SWAP_ITEM";
    local.dish = repl.source;
    change.target = repl.target;
    return;
  }
  if (/^keep only (?:the )?/.test(t)) {
    local.intent = "REMOVE_ITEM";
    local.dish = t.replace(/^keep only (?:the )?/, "");
    change.retain = true;
    return;
  }
  if (/^(?:remove|delete) (?:the )?(?:most )?expensive one$/.test(t)) {
    local.intent = "REMOVE_ITEM";
    delete local.dish;
    change.expensive = true;
    return;
  }
  if (
    /^(?:ye|yeh|isko|isse) hata (?:do|de)$|^remove (?:it|that|one)$/.test(t)
  ) {
    local.intent = "REMOVE_ITEM";
    delete local.dish;
    return;
  }
  if (
    /^(?:cart mein kya hai|kitne ka ho gaya|cart total|review cart)$/.test(t)
  ) {
    local.intent = "VIEW_CART";
    return;
  }
  if (
    ref &&
    /\b(?:add|daal|dal|डाल)\b/.test(t) &&
    !local.dish?.startsWith("D")
  ) {
    local.intent = "ADD_ITEM";
    local.ref = ref;
    delete local.dish;
    return;
  }
  const quantity = t.match(
    /^(?:actually )?(?:iski |uski |set |change |make )?(?:quantity(?: to)?|it|that) (\w+)(?: kar do| please| instead)?$/,
  );
  const relative = t.match(
    /^(?:add )?(\d+|one|two|three|four|ek|do|teen|दो|एक)(?: plates?)? (more|aur|kam|less|fewer)(?: kar| daal| dal| डाल| add kar)?(?: do| de)?$/,
  );
  const scale = t.match(
    /^(?:please )?(double|half|halve)(?: kar de| it| the quantity)?$/,
  );
  const hindi = t.match(/^(ek|do|teen|chaar) kar do$/);
  if (relative || quantity || scale || hindi) {
    const n = number((relative ?? quantity ?? hindi)?.[1] ?? "1");
    if (!Number.isInteger(n)) return;
    local.intent = "SET_QUANTITY";
    delete local.dish;
    if (scale) change.factor = scale[1] === "double" ? 2 : 0.5;
    else if (relative)
      change.delta = n * (/kam|less|fewer/.test(relative[2]) ? -1 : 1);
    else local.quantity = n;
  }
  if (!pending && /^(?:which one should i remove|remove which one)$/.test(t))
    return prompt("Which cart item would you like to remove?");
}
