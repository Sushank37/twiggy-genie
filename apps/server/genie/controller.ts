import {
  confirmsSwitch,
  resolve,
  offer,
  conflict,
  base,
  type Changes,
  type Attempt,
} from "./transactions";
import { contextual, answerContext } from "./contextual";
import { personal } from "./personal";
import { recoverDiscovery } from "./recovery";
import { disclosure } from "./allergies";
import {
  adjustment,
  requestContext,
  clearReply,
  hypothetical,
} from "./phrases";
import { interpretTime } from "./temporal";
import {
  money,
  currentMeal,
  estimate,
  timeLabel,
  clock,
} from "@twiggy/contracts";
import { family } from "./food";
import { comparison, mentionedAllergens } from "@twiggy/contracts";
import { recentMeals } from "@twiggy/commerce";
import { rejection, rejectGroup } from "./diversity";
import type { Conversation } from "@prisma/client";
import { normalize } from "@twiggy/contracts";
import { approve, seal, type Pending } from "./consent";
import {
  namedDish,
  parseTurn,
  merge,
  constraints,
  directOrder,
  cancelIntent,
} from "./intent";
import {
  Problem,
  transition,
  type Profile,
  type Memory,
  type Emit,
  type Basket,
  type Usage,
  type Choice,
} from "./state";
import type { Channel } from "./mcp-client";
import { candidates } from "./ranking";
import { summary, type Provider } from "./providers";
import { understand } from "./understanding";
import { recommendation, preferencesText } from "./replies";

export type Turn = {
  text: string;
  eventId: string;
  revision: number;
  ack?: string;
  redactedDisclosure?: ReturnType<typeof disclosure>;
  voiceReview?: import("@twiggy/contracts/options").VoiceReview;
  source?: "button" | "typed" | "voice";
};
export async function runTurn(
  row: Conversation,
  user: Profile,
  m: Memory,
  input: Turn,
  ch: Channel,
  provider: Provider,
  usage: Usage,
  send: Emit,
  signal: AbortSignal,
) {
  const text = input.text;
  const result: { text: string; pending?: Pending } = { text: "" };
  let sensitive = false;
  let attempt: Attempt | undefined;
  const pending = m.transaction;
  const parsing = performance.now();
  let changed: Basket | undefined;
  const say = (en: string, hi?: string) => {
    result.text =
      (usage.provider === "fallback"
        ? m.language === "hi"
          ? "Limited mode · "
          : "Limited mode · "
        : "") + (m.language === "hi" && hi ? hi : en);
    if (
      changed?.over_preferred_inr &&
      changed.version !== undefined &&
      !result.pending
    )
      result.text +=
        m.language === "hi"
          ? " Preferred budget se " +
            money(changed.over_preferred_inr) +
            " zyada hai."
          : " You’re " +
            money(changed.over_preferred_inr) +
            " over your preferred budget of " +
            money(changed.preferred_budget_inr!) +
            ".";
    return result;
  };
  const ask = (en: string, hi?: string) => {
    if (m.transaction === pending) delete m.transaction;
    transition(m, "AWAITING_CLARIFICATION");
    delete m.stage;
    say(en, hi);
    m.clarification = result.text;
    send({ type: "clarification_required", data: { question: result.text } });
    return result;
  };
  const present = (p: Parameters<typeof seal>[0]) => {
    const { card, pending } = seal(p, row.id, row.revision + 1);
    transition(
      m,
      p.stage === 1 ? "AWAITING_CONFIRMATION" : "AWAITING_SECOND_CONFIRMATION",
    );
    m.version = p.version;
    m.stage = p.stage;
    result.pending = pending;
    send({
      type: p.stage === 1 ? "preview_ready" : "second_confirmation_required",
      data: card,
    });
    return p.stage === 1
      ? say(
          "Review your bill and delivery location. Shall I place this ₹" +
            p.total_inr +
            " order?",
          "Bill aur delivery location dekh lo. ₹" +
            p.total_inr +
            " ka order kar doon?",
        )
      : say(
          "No order yet. This total exceeds ₹2,000. Confirm ₹" +
            p.total_inr +
            " once more?",
          "Abhi order nahi hua. ₹" +
            p.total_inr +
            " ke liye dobara confirm karein?",
        );
  };
  // Time-only edits use the same optimistic lock and invalidation as any other edit.
  const bindDeadline = async (
    deadline: string | null,
    allowRelax: boolean,
    version?: number,
  ) => {
    const cart = await ch.call("view_cart", {});
    if (version !== undefined && cart.version !== version)
      throw new Problem("CART_CHANGED");
    const old = cart.constraints.deliver_by;
    if (
      !cart.items.length ||
      old === (deadline ?? undefined) ||
      (!allowRelax &&
        old &&
        (!deadline || Date.parse(old) < Date.parse(deadline)))
    )
      return cart.version;
    const updated = await ch.call("add_to_cart", {
      operation: "deadline",
      deliver_by: deadline,
      expected_cart_version: cart.version,
      idempotency_key: input.eventId + ".time",
    });
    showCart(updated);
    return updated.version;
  };
  const preview = async (version?: number) => {
    if (m.timing?.event || m.timing?.pending)
      return ask(
        "Please clarify your delivery time or explicitly remove the deadline before review.",
      );
    if (m.filters.deliver_by && version === undefined)
      version = await bindDeadline(m.filters.deliver_by, false, version);
    const p = await ch.call("preview_order", {});
    if (version !== undefined && p.version !== version)
      throw new Problem("CART_CHANGED");
    // A diner may tighten a constraint without making a cart edit. Check those deltas
    // through MCP before allowing the returned proof into the controller.
    const f = constraints(m.filters);
    if (
      p.total_inr > (f.max_price ?? Infinity) ||
      p.total_inr >= (f.under_price ?? Infinity)
    )
      throw new Problem("CHAT_BUDGET");
    const extra = Object.entries(f).some(
      ([key, v]) =>
        v !== undefined &&
        JSON.stringify(v) !==
          JSON.stringify(
            p.constraints[key as keyof typeof f] ??
              (key === "exclude_allergens" ? [] : undefined),
          ),
    );
    if (extra && p.restaurant) {
      const menu = await ch.call("get_menu", {
        ...f,
        restaurant_id: p.restaurant.restaurant_id,
        limit: 100,
      });
      const eligible = new Set(
        menu.restaurants.flatMap((r) => r.dishes.map((d) => d.dish_id)),
      );
      if (p.items.some((i) => !eligible.has(i.dish_id)))
        throw new Problem("PREFERENCE_CONFLICT");
    }
    return present(p);
  };
  function showCart(cart: Basket) {
    changed = cart;
    m.version = cart.version;
    send({ type: "cart_updated", data: cart });
  }
  function show(choices: Choice[]) {
    if (m.choices.length) m.previousChoices = m.choices;
    delete m.plan;
    m.selected = choices.length === 1 ? choices[0].dish_id : undefined;
    m.choices = choices;
    transition(m, "SHOWING_RECOMMENDATIONS");
    send({ type: "recommendations", data: choices });
  }
  const previousStage = m.stage;
  try {
    const context = understand(text, m);
    const alternative = m.alternativeStyle;
    delete m.alternativeStyle;
    // Safety deltas must survive early returns (private text, per-person
    // pricing, ambiguous requests) and rejected model proposals.
    const allergy =
      input.redactedDisclosure ??
      disclosure(
        context.t,
        m.awaitingAllergens,
        !!user.allergens.length || !!m.filters.exclude_allergens?.length,
      );
    if (allergy.exclusions.length) {
      merge(m, { exclude_allergens: allergy.exclusions }, user);
      delete m.awaitingAllergens;
    }
    if (allergy.unresolved) m.awaitingAllergens = true;
    // Accept a one-turn offer to broaden the style only. No consent,
    // mutation, cached quote, or model proposal is involved.
    if (
      alternative &&
      m.state === "AWAITING_CLARIFICATION" &&
      !pending &&
      !previousStage &&
      !input.ack &&
      input.source === "typed" &&
      /^(?:yes|yes please|haan|haan please|sure)$/.test(context.t)
    ) {
      const filters = {
        ...m.filters,
        taste_preferences: m.filters.taste_preferences?.filter(
          (x) => x !== alternative,
        ),
      };
      const picks = await candidates(
        ch,
        { ...m, filters },
        user,
        { intent: "RECOMMEND" },
        [],
        usage,
      );
      if (!picks.length)
        return ask(
          "No alternative fits your current limits. Which food style should I check?",
        );
      m.filters = filters;
      m.restaurant = picks[0].restaurant_id;
      show(picks.slice(0, 3));
      return say(recommendation(m, context, usage.ranking?.complete));
    }
    const time = interpretTime(
      /^(ruk (?:ek|1) minute|wait a minute)$/.test(context.t) ? "" : text,
      m.timing,
      m.filters.deliver_by,
    );
    if (time.active) context.recommend = true;
    const local = parseTurn(text, m, context, allergy);
    // Explicit meal categories constrain broad searches. With a named dish or
    // dessert, the meal is only an occasion ("rasmalai for lunch").
    const splitPreferences = (f: Memory["filters"]) => {
      if (
        time.timing.meal &&
        f.taste_preferences &&
        (local.dish ||
          f.taste_preferences.some((tag) => ["sweet", "dessert"].includes(tag)))
      ) {
        f.taste_preferences = f.taste_preferences.filter(
          (tag) =>
            !["breakfast", "lunch", "dinner"].includes(tag) &&
            (tag !== "snack" || !local.dish),
        );
        if (!f.taste_preferences.length) delete f.taste_preferences;
      }
    };
    const t = context.t,
      reference = requestContext(t, m);
    const change: Changes = { delta: adjustment(t) };
    if (usage.timeline)
      usage.timeline.interpretMs = performance.now() - parsing;
    if (
      allergy.exclusions.length ||
      allergy.unresolved ||
      text.includes("[private]")
    )
      delete m.transaction;
    if (local.intent !== "CLARIFY") delete m.pendingEach;
    sensitive = [
      "CONFIRM_ORDER",
      "ADD_ITEM",
      "SWAP_ITEM",
      "REMOVE_ITEM",
      "SET_QUANTITY",
      "CANCEL_ORDER",
      "CLEAR_CART",
      "PREVIEW_ORDER",
    ].includes(local.intent);
    usage.interpretation = {
      local: summary(local),
      previous: summary({ intent: "DISCOVER", filters: m.filters }).filters,
      correction: context.correction,
      comparison_requested: context.compare,
      explicit_order_requested: local.intent === "ADD_ITEM",
    };
    if (
      /\b(?:password|bearer|api key|token|credit card|address|apartment|delivery location)\b/i.test(
        text,
      ) ||
      text.includes("[private]")
    )
      return ask(
        "Please keep personal details in Profile. Which dish or preference should we discuss?",
      );
    if (
      (m.awaitingAllergens &&
        ![
          "VIEW_CART",
          "REMOVE_ITEM",
          "CLEAR_CART",
          "TRACK_ORDER",
          "CANCEL_ORDER",
          "DECLINE_ORDER",
        ].includes(local.intent)) ||
      (/\b(?:without|exclude|avoid)\b/i.test(text) &&
        !/\b(?:without|avoid) (?:any )?(?:spices?|spicy|heat|teekha|comparison)\b/i.test(
          text,
        ) &&
        !allergy.exclusions.length)
    ) {
      // An ordinary "without..." request can also refer to taste or style.
      // Only persist the safety gate for an allergy or intolerance disclosure.
      return ask(
        "Which listed allergen do you want me to exclude? I can check peanut, tree nuts, dairy, gluten, egg, soy and shellfish.",
      );
    }
    if (local.language) m.language = local.language;
    if (input.source === "voice") {
      const decision = input.voiceReview;
      if (!decision)
        return ask("Please review the complete transcript before sending it.");
      if (
        local.intent === "CANCEL_ORDER"
          ? decision.action !== "cancel" ||
            !m.order ||
            decision.orderId !== m.order
          : decision.action === "cancel"
      )
        return ask("Which active order do you want to cancel?");
      if (
        local.intent === "CONFIRM_ORDER"
          ? decision.action !== "approve"
          : decision.action === "approve"
      )
        return ask(
          "Please check the current bill and use its confirmation control.",
        );
      if (
        local.intent !== "CONFIRM_ORDER" &&
        !confirmsSwitch(t, m.transaction) &&
        /^(?:yes|haan|हाँ|हां|confirm)\s*[, ]/i.test(t)
      )
        return ask("No order placed. Which detail should I change?");
      const diet = local.filters?.diet;
      const diets = ["jain", "veg", "eggetarian", "nonveg"];
      if (
        (diet &&
          diets.indexOf(diet) >
            Math.min(
              diets.indexOf(user.diet),
              diets.indexOf(m.filters.diet ?? "nonveg"),
            )) ||
        /\b(?:veg|vegetarian) (?:or|ya) non ?veg\b/.test(t)
      )
        return ask(
          "Your saved diet still applies. Should I look for meals that fit it?",
        );
      if (
        mentionedAllergens(t).length &&
        !local.filters?.exclude_allergens?.length &&
        (!local.dish || local.dish === "egg" || t.split(/\s+/).length === 1)
      ) {
        m.awaitingAllergens = true;
        return ask(
          "Which allergens should I exclude? Please name them. Your existing restrictions still apply.",
        );
      }
      if (
        (t.match(/₹\s*\d+/g)?.length ?? 0) > 1 ||
        /\b(?:or|ya)\s*(?:₹?\d+|one|two|three|four|five|six|ek|do|teen)\b/.test(
          t,
        )
      )
        return ask("Which single quantity or spending limit should I use?");
      if (
        /\b(?:not|no longer) allergic|allergy (?:ab )?nahi|remove .*allerg/i.test(
          t,
        )
      )
        return ask(
          "I’ve kept the existing exclusions. Should I search with those restrictions?",
        );
    }
    const request = { t, m, user, ch, local, usage, eventId: input.eventId };
    // Explicit recommendation prices scope a search. They never cancel a limit
    // already attached to the cart by the commerce service.
    if (
      user.account &&
      m.discoveryBudget &&
      ["ADD_ITEM", "SET_QUANTITY", "SWAP_ITEM", "PREVIEW_ORDER"].includes(
        local.intent,
      )
    ) {
      delete m.filters.max_price;
      delete m.filters.under_price;
      delete m.discoveryBudget;
    }
    const route = contextual(request);
    delete m.budgetScope;
    if (
      route &&
      !(
        pending?.kind === "budget" &&
        !user.account &&
        route.kind === "budget" &&
        route.scope !== "mandatory"
      )
    ) {
      usage.interpretation.route = route.kind;
      const response = await answerContext(request, route);
      delete m.transaction;
      delete m.stage;
      transition(m, "IDLE");
      if (response.selected) show(response.selected);
      if (response.cart) showCart(response.cart);
      return response.ask ? ask(response.text) : say(response.text);
    }
    // Never reuse destructive consent across intervening turns or checkout stages.
    if (m.transaction?.kind === "clear") {
      const review = m.transaction;
      delete m.transaction;
      if (clearReply(t) && !input.ack && input.source !== "voice") {
        if (review.expires <= Date.now()) throw new Problem("ACTION_EXPIRED");
        const before = await ch.call("view_cart", {});
        if (
          before.version !== review.version ||
          before.total_inr !== review.total ||
          before.items.length !== review.items.length ||
          before.items.some(
            (i) =>
              !review.items.some(
                (x) =>
                  x.dish_id === i.dish_id &&
                  x.quantity === i.quantity &&
                  x.unit_inr === i.unit_inr,
              ),
          )
        )
          throw new Problem("CART_CHANGED");
        delete m.restaurant;
        delete m.pinnedVenue;
        m.choices = [];
        const empty = await ch.call("add_to_cart", {
          operation: "clear",
          expected_cart_version: before.version,
          idempotency_key: input.eventId,
        });
        showCart(empty);
        m.lastMutation = { operation: "clear", version: empty.version };
        delete m.lastEdit;
        delete m.activeLine;
        delete m.selected;
        delete m.pendingEdit;
        delete m.pendingDelta;
        delete m.quantity;
        transition(m, "EDITING_CART");
        return say(
          "Your cart is empty. Would you like a fresh suggestion?",
          "Your cart is empty. Kuch naya dekhein?",
        );
      }

      if (
        /^(?:no\b|keep\b|nahi\b|cancel\b|don't\b|do not\b|mat\b|rehne\b)/.test(
          t,
        ) ||
        clearReply(t)
      )
        return say(
          "I kept your items. To clear them, request a new review.",
          "Cart nahi badla. Khaali karne ke liye dobara review karein.",
        );
    }
    if (local.intent === "CLEAR_CART") {
      delete m.stage;
      delete m.plan;
      delete m.transaction;
      delete m.pendingEdit;
      delete m.pendingDelta;
      const cart = await ch.call("view_cart", {});
      showCart(cart);
      if (!cart.items.length)
        return say("Your cart is already empty.", "Cart pehle se empty hai.");
      if (
        m.choices.length &&
        !m.activeLine &&
        !m.lastMutation &&
        /\bsab\b/.test(t) &&
        !/cart|basket/.test(t)
      )
        return ask(
          "Do you mean the items in your cart or the recommendations?",
          "Cart ke items ya ye suggestions hatane hain?",
        );
      offer(m, { ...base(cart), kind: "clear" }, send);
      const n = cart.items.reduce((sum, line) => sum + line.quantity, 0);
      const cost = "₹" + cart.total_inr.toLocaleString("en-IN");
      return ask(
        "Your personal cart has " +
          n +
          (n === 1 ? " item" : " items") +
          " worth " +
          cost +
          ". Remove everything?",
        "Personal cart mein " +
          n +
          " item hain, total " +
          cost +
          ". Sab hata doon?",
      );
    }
    if (
      /\b(?:don't|do not|never) (?:empty|clear|delete|discard)|\b(?:clear|khali|khaali|hata) mat\b/.test(
        t,
      )
    )
      return ask("Your cart is unchanged. What would you like to see?");
    if (
      /^(?:how much is everything|show me everything in (?:my|the) cart|(?:show )?(?:my |the )?final bill\b.*(?:don't|do not) order)$/.test(
        t,
      )
    ) {
      delete m.stage;
      delete m.transaction;
      const cart = await ch.call("view_cart", {});
      showCart(cart);
      return say("Your cart totals ₹" + cart.total_inr + ". No order placed.");
    }
    if (hypothetical(t) && !/\b(?:can|could) i get\b/.test(t)) {
      merge(m, local.filters ?? {}, user);
      return ask(
        "Nothing changed in your cart. Which dish and quantity should I check?",
      );
    }
    if (hypothetical(t)) local.intent = "RECOMMEND";
    // A singular target is meaningful only against the same, one-line cart.
    const singleLine =
      local.intent === "REMOVE_ITEM" &&
      /^(?:please )?remove (?:(?:my|the) )?(?:only|sole|single) (?:cart )?(?:item|line|dish)(?: (?:from|in) (?:my |the )?(?:cart|basket))?(?: please)?$/.test(
        t,
      );

    if (
      local.intent === "REMOVE_ITEM" &&
      !time.clear &&
      !singleLine &&
      !/^(?:please )?take (?:that|this|it) out of (?:my |the )?cart$/.test(t) &&
      !local.dish &&
      !local.ref &&
      !/^(?:please )?remove (?:that|this|it|one|the (?:most )?expensive (?:one|item)|(?:this|that) (?:item|dish))(?: please)?$/.test(
        t,
      )
    )
      return ask(
        "Which current cart item should I remove? Please give its name or number.",
      );
    if (
      time.active &&
      local.intent !== "CONFIRM_ORDER" &&
      local.intent !== "CANCEL_ORDER" &&
      local.intent !== "DECLINE_ORDER"
    ) {
      const f = (local.filters ??= {});
      if (
        time.timing.future &&
        ["ADD_ITEM", "PREVIEW_ORDER"].includes(local.intent)
      ) {
        merge(m, f, user);
        return ask(
          "Delivery and collection can’t be scheduled. Should I check current estimates for ordering now?",
          "Delivery schedule nahi hoti. Abhi order karne ke options dekhein?",
        );
      }
      if (time.calm) {
        if (
          !time.clear &&
          context.f.priority === "price" &&
          /\b(?:bas|only|just)\b/.test(t)
        ) {
          if (m.filters.deliver_by || m.timing?.strict)
            return ask(
              "Keep your delivery deadline or remove it? Other restrictions stay active.",
              "Delivery ki time limit rakhein ya hata dein? Baaki shartein wahi rahengi.",
            );
          delete m.filters.max_eta_minutes;
          delete f.max_eta_minutes;
        }
        delete m.filters.delivery_priority;
        if (m.filters.priority === "eta") delete m.filters.priority;
      }
      if (time.clear && (local.intent === "REMOVE_ITEM" || !sensitive))
        local.intent = "RECOMMEND";
      if (time.urgent && !time.calm && !time.clear) {
        f.priority = "eta";
        f.delivery_priority = "fastest";
      }
      if (time.changedMeal && m.timing?.meal) {
        delete m.subject;
        if (m.filters.taste_preferences)
          m.filters.taste_preferences = m.filters.taste_preferences.filter(
            (tag) => !["breakfast", "lunch", "dinner", "snack"].includes(tag),
          );
      }
      splitPreferences(f);
      if (time.question) {
        merge(m, { ...f, max_eta_minutes: m.filters.max_eta_minutes }, user);
        if (local.dish) m.subject = local.dish;
        m.timing = time.timing;
        return ask(time.question);
      }
      if (time.answered && !local.dish) local.dish = m.subject;
      if (time.clear || time.expiredMeal || time.cutoff) {
        if (
          time.cutoff &&
          m.filters.deliver_by &&
          Date.parse(time.cutoff) > Date.parse(m.filters.deliver_by) &&
          !time.authorizeChange &&
          !time.expiredMeal
        ) {
          merge(m, { ...f, max_eta_minutes: m.filters.max_eta_minutes }, user);
          return ask(
            "That is later than your current deadline. To extend it, say “change deadline to " +
              timeLabel(Date.parse(time.cutoff) + 1) +
              "”.",
          );
        }

        // Do not relax a separate cart's deadline while refining discovery.
        const hadDeadline = !!m.filters.deliver_by && m.version !== undefined;
        delete m.transaction;
        delete m.filters.max_eta_minutes;
        delete f.max_eta_minutes;
        if (time.cutoff) {
          m.filters.deliver_by = time.cutoff;
          if (time.window !== undefined)
            f.max_eta_minutes = Math.max(
              0,
              time.window - Number(time.timing.strict),
            );
        } else {
          delete m.filters.deliver_by;
          delete m.filters.delivery_priority;
          if (m.filters.priority === "eta") delete m.filters.priority;
        }
        if (
          (time.clear && hadDeadline) ||
          (time.cutoff && m.version !== undefined && m.version > 0)
        ) {
          const allow = time.authorizeChange;
          await bindDeadline(time.cutoff ?? null, allow, m.version);
        }
      } else if (time.timing.approximate) delete f.max_eta_minutes;
      m.timing = time.timing;
      if (time.clear) {
        delete m.stage;
        transition(m, "IDLE");
        if (context.f.priority === "price") {
          f.priority = "price";
          f.price_priority = "cheapest";
          delete f.delivery_priority;
        } else if (
          input.source === "button" ||
          !m.choices.length ||
          sensitive ||
          m.version
        )
          return say(
            "Delivery deadline removed. Your other limits still apply. What would you like next?",
            "Time limit hata di. Baaki preferences wahi hain. Ab kya dekhein?",
          );
      }
    }
    if (context.conflict && !/mild starter.*spicy main/.test(t))
      return ask(
        "Those limits conflict. Which taste or spice level should I use?",
        "Dono pasand alag hain. Kaunsa taste ya spice level rakhoon?",
      );
    const avoided = t.match(
      /\b(paneer|chicken|mushroom|rice|dosa) (?:nahi|(?:recommend |suggest |dikha\w* )?mat|(?:wale |wali )?ki jagah)\b|\b(?:not|skip|no|avoid|don't recommend|don't like|dislike) (paneer|chicken|mushroom|rice|dosa)\b/,
    );
    if (avoided)
      m.excludedTerms = [
        ...new Set([...m.excludedTerms, avoided[1] ?? avoided[2]]),
      ].slice(-24);
    if (avoided && !sensitive) {
      const banned = avoided[1] ?? avoided[2];
      if (local.dish?.includes(banned)) delete local.dish;
      if (m.subject?.includes(banned)) delete m.subject;
      local.intent = "RECOMMEND";
    }
    if (
      /\b(?:overall|any meal|all dishes|sab mein|sab kuch)\b/.test(t) &&
      context.f.priority === "price" &&
      !/\b(?:lunch|dinner|breakfast)\b/.test(t)
    ) {
      if (m.filters.taste_preferences)
        m.filters.taste_preferences = m.filters.taste_preferences.filter(
          (c) => !["breakfast", "lunch", "dinner", "snack"].includes(c),
        );
      if (m.timing) delete m.timing.meal;
    }
    const groupRejected = !sensitive && !context.compare && rejectGroup(t, m);
    if (groupRejected) {
      local.intent = "RECOMMEND";
      delete local.dish;
      delete local.ref;
      delete local.venue;
      delete m.subject;
      context.correction = true;
      if (local.filters) delete local.filters.cuisine;
    }
    const answer = groupRejected
      ? undefined
      : await personal({
          m,
          user,
          t,
          ch,
          local,
          usage,
          eventId: input.eventId,
        });
    if (answer) {
      if (answer.choices?.length || answer.plan || answer.cart)
        usage.interpretation.validated = summary({
          intent: answer.cart
            ? "ADD_ITEM"
            : answer.compare
              ? "COMPARE_OPTIONS"
              : "RECOMMEND",
          filters: m.filters,
          language: m.language,
        });
      delete m.transaction;
      delete m.plan;
      if (answer.choices && !answer.choices.length) {
        m.previousChoices = m.choices;
        m.choices = [];
        delete m.selected;
      }
      transition(m, "IDLE");
      if (answer.choices?.length) {
        show(answer.choices);
        if (answer.compare) send({ type: "comparison", data: answer.choices });
      }
      if (answer.plan) {
        if (m.choices.length) m.previousChoices = m.choices;
        m.choices = [];
        delete m.selected;
        m.plan = answer.plan;
        const publicPlan = {
          ...answer.plan,
          requiresSwitch: !!answer.plan.proposal,
        };
        delete publicPlan.proposal;
        send({ type: "meal_plan", data: publicPlan });
      }
      if (answer.cart) {
        transition(m, "EDITING_CART");
        showCart(answer.cart);
      }
      return say(answer.text);
    }
    delete m.plan;
    const started = performance.now();
    const outcome = await resolve(
      t,
      m,
      user,
      local,
      ch,
      send,
      usage,
      input.eventId,
      change,
    );
    if (usage.timeline) usage.timeline.contextMs = performance.now() - started;
    const delta = change.delta;
    if (outcome) {
      if (usage.interpretation)
        usage.interpretation.context = pending?.kind ?? "cart";
      delete m.stage;
      if (outcome.cart) {
        const c = outcome.cart;
        showCart(c);
        const line = c.items.length === 1 ? c.items[0].dish_id : undefined;
        m.activeLine = line;
        m.selected = line;
        m.restaurant = c.restaurant?.restaurant_id;
        m.lastMutation = {
          operation: pending?.kind ?? "edit",
          version: c.version,
          dish: line,
        };
        m.choices = [];
        delete m.pinnedVenue;
        delete m.subject;
        transition(m, "EDITING_CART");
      }
      if (outcome.choices) show(outcome.choices);
      return outcome.ask ? ask(outcome.message) : say(outcome.message);
    }
    if (
      allergy.exclusions.length &&
      (m.activeLine || m.version) &&
      !sensitive
    ) {
      const cart = await ch.call("view_cart", {});
      const excluded = [
        ...new Set([...user.allergens, ...(m.filters.exclude_allergens ?? [])]),
      ];
      const item = cart.items.find((i) =>
        i.allergens.some((a) => excluded.includes(a)),
      );
      if (item) {
        const listed = item.allergens.filter((a) => excluded.includes(a));
        offer(
          m,
          { ...base(cart), kind: "allergy", item, excluded: listed },
          send,
        );
        return ask(
          item.name +
            " lists " +
            listed.join(", ").replaceAll("_", " ") +
            ". I’ve kept your cart and blocked checkout here. Find alternatives?",
        );
      }
    }
    sensitive ||= [
      "SET_QUANTITY",
      "SWAP_ITEM",
      "ADD_ITEM",
      "REMOVE_ITEM",
    ].includes(local.intent);
    if (local.intent === "CONFIRM_ORDER") {
      if (!m.stage)
        return ask(
          "Please review your cart first. Would you like a fresh preview?",
          "Pehle bill dekhna hai?",
        );
      const receipt = await approve(ch, row, m, input);
      if ("stage" in receipt) return present(receipt);
      delete m.timing;
      m.order = receipt.order_id;
      m.rejectedFamilies = [];
      m.rejectedVenues = [];
      m.rejected = [];
      m.rejectedSizes = [];
      delete m.rejectedCuisines;
      delete m.previousChoices;
      transition(m, "ORDER_PLACED");
      send({ type: "order_placed", data: receipt });
      delete m.temporaryTarget;
      delete m.discoveryBudget;
      m.filters = {
        exclude_allergens: m.filters.exclude_allergens,
        diet: m.filters.diet,
      };
      m.choices = [];
      delete m.servings;
      delete m.activeLine;
      delete m.earlier;
      delete m.pinnedVenue;
      delete m.variant;
      delete m.lastEdit;
      delete m.selected;
      delete m.subject;
      return say(
        "Order placed for ₹" + receipt.total_inr + ". You can track it here.",
        "₹" + receipt.total_inr + " ka order ho gaya. Yahin track karein.",
      );
    }
    delete m.stage;
    delete m.clarification;
    if (/^reset chat filters$/i.test(context.t)) {
      delete m.timing;
      delete m.temporaryTarget;
      delete m.discoveryBudget;
      m.filters = {
        exclude_allergens: m.filters.exclude_allergens,
        diet: m.filters.diet,
      };
      m.choices = [];
      m.rejected = [];
      m.rejectedFamilies = [];
      delete m.rejectedCuisines;
      m.rejectedVenues = [];
      m.rejectedSizes = [];
      m.excludedTerms = [];
      delete m.pinnedVenue;
      delete m.variant;
      delete m.earlier;
      delete m.servings;
      delete m.pendingEach;
      delete m.subject;
      delete m.selected;
      transition(m, "IDLE");
      return say(
        "Chat filters reset. Diet, exclusions, profile and existing cart limits still apply.",
      );
    }
    const contextualHistory =
      /\b((?:usual|preferred|favou?rite) (?:breakfast|dinner|lunch)|(?:previous|last) (?:breakfast|lunch|dinner))\b/.test(
        t,
      );
    const past =
      /\b(last time|previous (?:meal|order)|last order|pichhl\w* (?:order|baar))\b/.test(
        t,
      ) && /\b(same|wahi|repeat|again|reorder|phir|previous)\b/.test(t);
    if (
      past ||
      contextualHistory ||
      /^(?:please )?(?:order (?:my usual|the same as last time)|(?:your|my) usual|show my favou?rites|something similar to my last (?:dinner|meal|order))$/.test(
        context.t,
      )
    ) {
      merge(m, local.filters ?? {}, user);
      const allMeals = await recentMeals(user.id);
      const meals = contextualHistory
        ? (allMeals?.filter(
            (x) => currentMeal(+x.createdAt) === m.timing?.meal,
          ) ?? (allMeals ? [] : null))
        : allMeals;
      if (!meals)
        return ask(
          "Order memory is off. Enable it in Profile to use past meals. What would you like instead?",
        );
      if (!meals.length)
        return ask("I have no past meals to use yet. What are you craving?");
      const request = context.t.replace(/^please /, "");
      const last = meals[0],
        repeat =
          request.startsWith("order ") ||
          /^(?:repeat|reorder) (?:my )?(?:last|previous) (?:meal|order)$/.test(
            request,
          );
      const favourites =
        request.startsWith("show") ||
        (contextualHistory && request.includes("usual"));
      const counts = new Map<string, number>();
      for (const meal of meals.filter(
        (x) => !contextualHistory || x.status === "DELIVERED",
      ))
        for (const i of meal.items)
          counts.set(i.dishId, (counts.get(i.dishId) ?? 0) + 1);
      if (
        contextualHistory &&
        favourites &&
        ![...counts.values()].some((x) => x >= 3)
      )
        return ask(
          "I don’t have enough repeated orders for a usual pick. Would you like current options?",
        );
      const menu = await candidates(
        ch,
        m,
        user,
        {
          intent: favourites ? "DISCOVER" : "GET_MENU",
          venue: favourites ? undefined : last.restaurantId,
        },
        [],
        usage,
      );
      const previous = last.items.map((i) =>
        menu.find((c) => c.dish_id === i.dishId),
      );
      if (!repeat) {
        const similar = request.startsWith("something");
        const list = favourites
          ? menu
              .filter(
                (d) =>
                  (counts.get(d.dish_id) ?? 0) >= (contextualHistory ? 3 : 1),
              )
              .sort((a, b) => counts.get(b.dish_id)! - counts.get(a.dish_id)!)
          : menu.filter((d) => previous.includes(d) !== similar);
        if (!list.length)
          return ask(
            "Those past picks have no eligible matches today. Try another meal?",
          );
        show(list.slice(0, 3));
        return say(
          favourites
            ? "Previously ordered dishes at current prices."
            : similar
              ? "Other options from your last restaurant."
              : "Your last meal at today’s prices.",
        );
      }
      const lines = last.items;
      if (previous.some((c) => !c) || !lines.length)
        return ask(
          "Some items are unavailable or outside your current limits. Show alternatives?",
        );
      const total = lines.reduce(
        (sum, i, n) =>
          sum + Math.round(previous[n]!.price_inr * 100) * i.quantity,
        0,
      );
      if (
        (!user.account && total > user.budgetPaise) ||
        total / 100 > (m.filters.max_price ?? Infinity) ||
        total / 100 >= (m.filters.under_price ?? Infinity)
      )
        return ask(
          "Your past meal exceeds today's budget. Find cheaper options?",
        );
      const cart = await ch.call("view_cart", {});
      if (cart.items.length)
        return ask(
          "Your cart already has items. Would you like to review them first?",
        );
      const restored = await ch.call("add_to_cart", {
        operation: "reorder",
        order_id: last.id,
        expected_cart_version: cart.version,
        idempotency_key: input.eventId,
        constraints: constraints(m.filters),
      });
      showCart(restored);
      const p = await preview(restored.version);
      const old = lines.reduce((sum, i) => sum + i.pricePaise * i.quantity, 0);
      if (old !== Math.round(restored.total_inr * 100))
        p.text = "Previous total ₹" + old / 100 + ". " + p.text;
      return p;
    }
    if (
      !sensitive &&
      /^(?:it|this one|that one|that dish|the same|same again|another one|something similar)(?: please)?$/.test(
        t,
      )
    ) {
      if (!reference.one) {
        if (!m.choices.length && m.activeLine) local.intent = "VIEW_CART";
        else return ask("Which dish or option do you mean?");
      } else if (reference.different || t.includes("another")) {
        local.intent = "RECOMMEND";
        local.dish = m.subject;
        context.correction = true;
      } else {
        local.intent = "DISCOVER";
        delete local.dish;
        local.ref = m.choices.indexOf(reference.one) + 1;
      }
    }
    if (local.intent === "CLARIFY" && m.pendingEach)
      return ask(
        "How many people should I plan for?",
        "Kitne logon ke liye khana chahiye?",
      );
    if (!sensitive && reference.unknown) {
      merge(m, local.filters ?? {}, user);
      return ask(
        "The catalogue does not provide oil quantities, nutrition or serving weights. Should I use listed dish names and spice levels instead?",
        "Menu mein tel, nutrition aur portion ka exact weight nahi hai. Dish aur spice level se options dekhein?",
      );
    }
    if (
      !sensitive &&
      /\b(how much|what.*cost|what.*price|kitne paise|kitne ka)\b/.test(t) &&
      !local.dish &&
      !local.venue &&
      !local.ref
    ) {
      if (reference.one) local.ref = m.choices.indexOf(reference.one) + 1;
      else if (m.activeLine && !m.choices.length) local.intent = "VIEW_CART";
      else return ask("Which dish or cart total do you mean?");
    }
    if (
      !sensitive &&
      /^(?:change )?(?:same|that|this|it|another one|something similar|go back)(?: one)?(?: again|,? please| as before)?$/.test(
        t,
      ) &&
      !m.choices.length &&
      !m.activeLine
    )
      return ask("Which dish do you have in mind?");
    if (reference.earlier) {
      if (sensitive || !m.earlier)
        return ask("Which earlier dish would you like to see?");
      local.intent = "GET_MENU";
      local.dish = m.earlier.dish_id;
      local.venue = m.earlier.restaurant_id;
    }
    if (reference.samePlace && !sensitive) {
      const venues = new Set(m.choices.map((c) => c.restaurant_id));
      const id =
        reference.one?.restaurant_id ??
        (venues.size > 1 ? undefined : m.restaurant);
      if (!id) return ask("Which restaurant should I keep?");
      m.pinnedVenue = id;
      local.venue = id;
      local.intent = "GET_MENU";
      if (reference.different) {
        delete local.dish;
        delete m.subject;
        context.correction = true;
      } else if (m.activeLine && !m.choices.length)
        return say(
          "I’ll keep the current restaurant. Your cart hasn’t changed.",
        );
    }
    if (!sensitive && /\b(same dish|same one|that dish)\b/.test(t)) {
      const families = new Set(m.choices.map((c) => family(c.name)));
      const shared =
        m.subject &&
        m.choices.length &&
        m.choices.every((c) => family(c.name).includes(m.subject!));
      if (!reference.one && families.size !== 1 && !shared)
        return ask("Which dish should I use?");
      local.dish =
        shared && !reference.one
          ? m.subject
          : family((reference.one ?? m.choices[0]).name);
      local.intent = "DISCOVER";
    }
    if (
      !sensitive &&
      !reference.earlier &&
      local.intent !== "GET_MENU" &&
      !local.ref
    ) {
      if (reference.variant) m.variant = reference.variant;
      else if ((local.dish && local.dish !== m.subject) || reference.different)
        delete m.variant;
    }
    if (
      !sensitive &&
      local.dish &&
      !avoided &&
      /\b(?:show|want|again|phir|wapas|dikha|chahiye)\b/.test(t)
    ) {
      const requested = family(local.dish);
      m.rejectedFamilies = m.rejectedFamilies.filter(
        (x) => !x.includes(requested),
      );
    }
    const rejectedChoice =
      groupRejected || (!sensitive && rejection(context.t, m, local));
    if (rejectedChoice) {
      local.intent = "RECOMMEND";
      delete local.venue;
      delete local.ref;
      delete m.subject;
      context.correction = true;
    }
    if (local.intent === "DECLINE_ORDER") {
      transition(m, "IDLE");
      return say(
        "I stopped checkout. Your cart is unchanged.",
        "Theek hai, order nahi kiya. Cart wahi hai.",
      );
    }
    if (local.intent === "CLARIFY")
      return ask(
        /address/i.test(text)
          ? "Please choose a delivery address in Profile. Would you like to review the cart after that?"
          : "What cuisine or dish would you like?",
        "Kaunsi dish ya cuisine pasand hai?",
      );
    if (local.intent === "GENERAL_CONVERSATION")
      return ask(
        "I can find food, edit your cart or track your order. What are you craving?",
        "Kya khana pasand karenge?",
      );
    if (local.intent === "TRACK_ORDER" || local.intent === "CANCEL_ORDER") {
      if (!m.order) {
        if (m.choices.length && local.intent === "TRACK_ORDER")
          return say(
            "Estimated delivery is " + m.choices[0].eta_minutes + " minutes.",
            m.choices[0].eta_minutes + " minute lag sakte hain.",
          );
        return ask(
          "Which conversation did you order in? Open it to track or cancel.",
        );
      }
      const o = await ch.call(
        cancelIntent(text) ? "cancel_order" : "track_order",
        { order_id: m.order },
      );
      transition(
        m,
        o.status === "CANCELLED" ? "ORDER_CANCELLED" : "TRACKING_ORDER",
      );
      send({ type: "order_status_updated", data: o });
      return say(
        "Your order is " + o.status.toLowerCase().replaceAll("_", " ") + ".",
        "Order ka status " + o.status.replaceAll("_", " ") + " hai.",
      );
    }
    if (local.intent === "PREVIEW_ORDER") {
      merge(m, local.filters ?? {}, user);
      return await preview();
    }
    if (local.intent === "VIEW_CART") {
      const cart = await ch.call("view_cart", {});
      showCart(cart);
      transition(m, "EDITING_CART");
      return say(
        cart.items.length
          ? "Your cart totals ₹" + cart.total_inr + "."
          : "Your cart is empty.",
        cart.items.length
          ? "Cart mein ₹" + cart.total_inr + " ka khana hai."
          : "Cart khaali hai.",
      );
    }
    const shouldInterpret =
      !rejectedChoice &&
      !(
        provider.name === "openai" &&
        (local.intent === "ADD_ITEM" || !!pending || !!m.pendingEdit)
      ) &&
      !(
        (provider.name === "gemini" || provider.name === "openai") &&
        local.dish &&
        (user.allergens.length || m.filters.exclude_allergens?.length) &&
        namedDish(t) === local.dish
      ) &&
      !reference.samePlace &&
      !reference.earlier &&
      [
        "DISCOVER",
        "RECOMMEND",
        "MODIFY_CONSTRAINTS",
        "GET_MENU",
        "ADD_ITEM",
      ].includes(local.intent) &&
      !local.ref &&
      !local.dish?.match(/^D\d{4}$/) &&
      !local.adjust &&
      !/\b(it|that(?! arrives)|same as before)\b/i.test(text);
    if (shouldInterpret) {
      usage.provider = provider.name;
      if (provider.name === "gemini" || provider.name === "openai") {
        usage.attemptedProvider = provider.name;
        send({ type: "provider_started", data: { provider: provider.name } });
      }
    }
    let action = local;
    if (shouldInterpret) {
      try {
        action = await provider.interpret(text, m, local, signal, usage, {
          session: user.id,
          event: row.id + "/" + input.eventId,
        });
      } catch (e) {
        if (!["gemini", "openai"].includes(provider.name) || signal.aborted)
          throw e;
        usage.providerError = e instanceof Problem ? e.code : "MODEL_UNKNOWN";
        usage.provider = "fallback";
        if (sensitive) {
          showCart(await ch.call("view_cart", {}));
          return ask(
            "I haven’t changed your cart. Which item should we review?",
            "Cart nahi badla. Kaunsi dish dekhein?",
          );
        }
        if (
          !local.venue &&
          !Object.keys(local.filters ?? {}).length &&
          !context.recommend &&
          !local.adjust &&
          (!local.dish ||
            (local.dish === context.t &&
              !/^(?:dosa|rice|pizza|salad|biryani|rasmalai|gulab jamun|fruit custard)$/.test(
                local.dish,
              )))
        )
          return ask(
            "What kind of food would you like?",
            "Kaisa khana chahiye?",
          );
        action = local;
      }
    }
    if (usage.provider === "fallback" && (sensitive || m.pendingEdit))
      return ask("Which dish should I look up? Your cart is unchanged.");
    usage.interpretation.validated = summary(action);
    if (action.language) m.language = action.language;
    if (time.calm) {
      const prefs = (action.filters ??= {});
      delete prefs.delivery_priority;
      if (prefs.priority === "eta") delete prefs.priority;
      if (context.f.priority === "price") prefs.priority = "price";
      if (!m.filters.max_eta_minutes) delete prefs.max_eta_minutes;
    }
    if (
      action.intent === "ADD_ITEM" &&
      action.filters?.people &&
      action.filters.people > 1 &&
      !action.quantity
    )
      return ask(
        "How many portions should I add for " +
          action.filters.people +
          " people?",
        "Kitni servings chahiye?",
      );
    if (action.intent === "CLARIFY" || action.intent === "GENERAL_CONVERSATION")
      return ask("Which dish would you like to find?", "Kaunsi dish chahiye?");
    const f = action.filters ?? {};
    // Neither provider output nor a restored proposal can set server time.
    delete f.deliver_by;
    if (time.active) {
      if (local.filters?.max_eta_minutes === undefined)
        delete f.max_eta_minutes;
      splitPreferences(f);
    }
    if (m.pendingEdit && action.ref && !action.dish) {
      action.intent = m.pendingEdit;
      action.quantity = m.quantity;
    }
    const editing = ["SET_QUANTITY", "REMOVE_ITEM", "SWAP_ITEM"].includes(
      action.intent,
    );
    if (editing && action.adjust === "milder") delete f.max_spice;
    if (
      !editing &&
      /\b(?:other light meals?|light meals? instead|doosre halke meals?)\b/.test(
        t,
      ) &&
      m.filters.taste_preferences?.includes("light")
    )
      m.filters.taste_preferences = m.filters.taste_preferences.filter(
        (x) => x !== "snack",
      );
    if (
      user.account &&
      (f.max_price !== undefined || f.under_price !== undefined)
    ) {
      m.discoveryBudget =
        !sensitive &&
        !/\b(?:strictly|mandatory|no exceptions|hard limit|this order)\b/.test(
          t,
        ) &&
        /\b(?:suggest|recommend|show|find|dikha\w*|options?)\b/.test(t);
    }
    merge(m, f, user);
    if (!editing && !action.ref && action.intent !== "ADD_ITEM") {
      if (action.quantity || f.people) m.servings = action.quantity ?? f.people;
      if (m.servings && !action.quantity) action.quantity = m.servings;
    }
    const current = m.choices[(action.ref ?? 1) - 1];
    const edit = async (
      cart: Basket,
      operation: "add" | "set" | "remove" | "swap",
      dish_id: string,
      quantity?: number,
      replace_dish_id?: string,
    ) => {
      attempt = { cart, operation, replace: replace_dish_id };
      const next = await ch.call("add_to_cart", {
        dish_id,
        operation,
        quantity,
        replace_dish_id,
        expected_cart_version: cart.version,
        idempotency_key: input.eventId,
        constraints:
          operation === "remove" ? undefined : constraints(m.filters),
      });
      showCart(next);
      m.lastEdit = dish_id;
      m.lastMutation = { operation, version: next.version, dish: dish_id };
      m.activeLine = operation === "remove" ? undefined : dish_id;
      delete m.pendingDelta;
      m.selected = operation === "remove" ? undefined : dish_id;
      m.restaurant = next.restaurant?.restaurant_id;
      delete m.pendingEdit;
      delete m.quantity;
      transition(m, "EDITING_CART");
      if (
        !m.awaitingAllergens &&
        (previousStage || directOrder(text)) &&
        next.checkout_eligible
      )
        return await preview(operation === "remove" ? undefined : next.version);
      return say(
        (operation === "remove"
          ? "Removed " +
            (cart.items.find((i) => i.dish_id === dish_id)?.name ?? "item")
          : operation === "swap"
            ? "Replaced " +
              (cart.items.find((i) => i.dish_id === replace_dish_id)?.name ??
                "item") +
              " with " +
              (next.items.find((i) => i.dish_id === dish_id)?.name ??
                "your selection")
            : "Cart updated") +
          ". Your total is ₹" +
          next.total_inr +
          ".",
        "Cart update ho gaya. Total ₹" + next.total_inr + " hai.",
      );
    };
    if (editing) {
      const cart = await ch.call("view_cart", {});
      if (
        singleLine &&
        (cart.items.length !== 1 ||
          (m.version !== undefined && m.version !== cart.version))
      ) {
        showCart(cart);
        return ask(
          cart.items.length
            ? "Which current cart item should I remove?"
            : "Your cart is empty. What would you like to see?",
        );
      }
      if (change.bound !== undefined && cart.version !== change.bound)
        throw new Problem("CART_CHANGED");
      const replacement = t
        .match(/\b(?:for|with|to) (d\d{4})\b/)?.[1]
        .toUpperCase();
      if (replacement === action.dish && action.intent === "SWAP_ITEM")
        delete action.dish;
      if (
        (delta !== undefined || /\b(that|this|it)\b/.test(t)) &&
        !action.ref &&
        !action.dish &&
        m.activeLine &&
        m.version === cart.version &&
        cart.items.length === 1
      )
        action.dish = m.activeLine;
      if (
        m.pendingEdit &&
        action.ref &&
        m.version !== undefined &&
        m.version !== cart.version
      ) {
        delete m.pendingEdit;
        delete m.pendingDelta;
        showCart(cart);
        return ask("Your cart changed. Which cart item do you mean now?");
      }
      const matches = cart.items.filter((line, i) =>
        change.expensive
          ? line.line_inr === Math.max(...cart.items.map((x) => x.line_inr))
          : action.ref
            ? i === action.ref - 1
            : !action.dish ||
              line.dish_id === action.dish ||
              normalize(line.name).includes(normalize(action.dish)),
      );
      if (matches.length !== 1) {
        showCart(cart);
        if (cart.items.length)
          offer(
            m,
            {
              ...base(cart),
              kind: "line",
              operation: action.intent as NonNullable<Memory["pendingEdit"]>,
              quantity: action.quantity,
              delta,
              factor: change.factor,
              retain: change.retain,
              target: change.target,
            },
            send,
          );
        return ask(
          cart.items.length
            ? "Which cart item do you mean? Choose by number."
            : "Which dish should I change? Your cart is empty.",
          "Kaunsi dish badalni hai?",
        );
      }
      const item = matches[0];
      if (change.retain) {
        const next = await ch.call("add_to_cart", {
          operation: "retain",
          dish_id: item.dish_id,
          expected_cart_version: cart.version,
          idempotency_key: input.eventId,
          constraints: constraints(m.filters),
        });
        showCart(next);
        m.activeLine = item.dish_id;
        m.selected = item.dish_id;
        transition(m, "EDITING_CART");
        return say("Kept only " + item.name + " · ₹" + next.total_inr);
      }
      if (action.intent === "REMOVE_ITEM")
        return await edit(cart, "remove", item.dish_id);
      if (action.intent === "SET_QUANTITY") {
        const changesFactor = change.factor;
        const by = delta ?? (m.pendingEdit ? m.pendingDelta : undefined);
        const n =
          changesFactor !== undefined
            ? item.quantity * changesFactor
            : by !== undefined
              ? item.quantity + by
              : (action.quantity ??
                (/badha|increase/i.test(text)
                  ? item.quantity + 1
                  : /decrease/i.test(text)
                    ? item.quantity - 1
                    : undefined));
        if (!n || !Number.isInteger(n) || n < 1 || n > 50) {
          offer(
            m,
            { ...base(cart), kind: "quantity", dish: item.dish_id },
            send,
          );
          return ask("What quantity between 1 and 50 would you like?");
        }
        return await edit(cart, "set", item.dish_id, n);
      }
      if (change.target) {
        if (
          family(item.name) === change.target ||
          item.dish_id === change.target
        ) {
          showCart(cart);
          return say(
            item.name + " is already in the cart. No changes made.",
            item.name + " cart mein hai. Kuch nahi badla.",
          );
        }
        if (/^D\d{4}$/.test(change.target))
          return await edit(
            cart,
            "swap",
            change.target,
            change.portions ?? item.quantity,
            item.dish_id,
          );
        const options = await candidates(
          ch,
          { ...m, pinnedVenue: undefined },
          user,
          { intent: "DISCOVER", dish: change.target, quantity: item.quantity },
          cart.items.map((i) => i.dish_id),
          usage,
        );
        const same = options.filter(
          (c) => c.restaurant_id === cart.restaurant?.restaurant_id,
        );
        const list = same.length ? same : options;
        if (!list.length)
          return ask(
            "No matching replacement meets your limits. I kept your cart. Try a different dish?",
          );
        if (list.length === 1)
          return await edit(
            cart,
            "swap",
            list[0].dish_id,
            item.quantity,
            item.dish_id,
          );
        show(list.slice(0, 3));
        offer(
          m,
          {
            ...base(cart),
            kind: "replacement",
            dish: item.dish_id,
            quantity: item.quantity,
          },
          send,
        );
        return ask("Which option should replace " + item.name + "?");
      }
      if (replacement && action.intent === "SWAP_ITEM")
        return await edit(
          cart,
          "swap",
          replacement,
          item.quantity,
          item.dish_id,
        );
      if (!action.adjust) {
        offer(
          m,
          {
            ...base(cart),
            kind: "replacement",
            dish: item.dish_id,
            quantity: item.quantity,
          },
          send,
        );
        return ask(
          "What should replace " +
            item.name +
            "? Name a dish or ask for a milder or cheaper alternative.",
        );
      }
      const less = action.adjust === "milder";
      const options = await candidates(
        ch,
        m,
        user,
        { intent: "GET_MENU", venue: cart.restaurant!.restaurant_id },
        cart.items.map((i) => i.dish_id),
      );
      const match = options.find(
        (d) =>
          (less
            ? d.spice_level < item.spice_level
            : d.price_inr < item.unit_inr) &&
          Math.round(
            (cart.total_inr - item.line_inr + d.price_inr * item.quantity) *
              100,
          ) <=
            Math.round(
              (cart.preferred_budget_inr !== undefined &&
              cart.constraints.max_price === undefined &&
              cart.constraints.under_price === undefined
                ? Infinity
                : cart.budget_inr) * 100,
            ),
      );
      if (!match)
        return ask(
          "No eligible " +
            (less ? "milder" : "cheaper") +
            " swap at this restaurant. I kept your cart. Would you like to see the menu?",
        );
      return await edit(
        cart,
        "swap",
        match.dish_id,
        item.quantity,
        item.dish_id,
      );
    }
    delete m.pendingEdit;
    delete m.pendingDelta;
    if (action.intent === "COMPARE_OPTIONS" && !m.choices.length)
      return ask("Which dish should I find options for?");
    if (
      action.intent === "ADD_ITEM" &&
      action.dish?.match(/^D\d{4}$/) &&
      text.toUpperCase().includes(action.dish)
    ) {
      return await edit(
        await ch.call("view_cart", {}),
        "add",
        action.dish,
        action.quantity,
      );
    }
    if (
      action.intent === "ADD_ITEM" &&
      m.selected &&
      !action.dish &&
      !action.ref &&
      /\b(it|that(?! arrives)|same as before)\b/i.test(text)
    ) {
      return await edit(
        await ch.call("view_cart", {}),
        "add",
        m.selected,
        action.quantity,
      );
    }
    if (
      action.intent === "ADD_ITEM" &&
      (action.ref || /\b(it|that(?! arrives)|same as before)\b/i.test(text)) &&
      !action.dish
    ) {
      if (!current || (!action.ref && m.choices.length > 1 && !m.selected))
        return ask("Which option should I add?", "Kaunsa option add karoon?");
      return await edit(
        await ch.call("view_cart", {}),
        "add",
        action.ref ? current.dish_id : (m.selected ?? current.dish_id),
        action.quantity ?? current.context?.portions,
      );
    }
    if (action.ref && !action.adjust && action.intent !== "COMPARE_OPTIONS") {
      if (!current) return ask("Which dish would you like to see?");
      // A prior card may predate a profile change, a new exclusion or a catalogue edit.
      const fresh = await candidates(
        ch,
        m,
        user,
        { ...action, intent: "GET_MENU", venue: current.restaurant_id },
        [],
        usage,
      );
      const selected = fresh.find((d) => d.dish_id === current.dish_id);
      if (!selected) {
        delete m.selected;
        m.choices = [];
        return ask(
          "That pick no longer fits your current preferences. Shall I find another?",
          "Yeh ab aapki pasand se match nahi karta. Kuch aur dekhein?",
        );
      }
      m.earlier = m.choices.find((c) => c.dish_id !== selected.dish_id);
      m.selected = selected.dish_id;
      show([selected]);
      return say(
        "Here is your selection. Add it to the cart?",
        "Isse cart mein daal doon?",
      );
    }
    if (action.adjust === "milder" && current?.spice_level === 0) {
      return ask(
        "That dish is already at the lowest spice level. Should I find other mild options?",
      );
    }
    const beforeAdjustment = { ...m.filters };
    if (action.adjust && current) {
      if (action.adjust === "cheaper")
        m.filters.under_price = Math.min(
          (Math.round(current.price_inr * 100) *
            (action.quantity ??
              m.filters.people ??
              m.servings ??
              current.context?.portions ??
              1)) /
            100,
          m.filters.under_price ?? Infinity,
        );
      if (action.adjust === "faster") {
        m.filters.max_eta_minutes = Math.min(
          m.filters.max_eta_minutes ?? Infinity,
          Math.max(0, current.eta_minutes - 1),
        );
        if (m.filters.deliver_by)
          m.filters.deliver_by = new Date(
            Math.min(
              Date.parse(m.filters.deliver_by),
              clock.now() + m.filters.max_eta_minutes * 60000,
            ),
          ).toISOString();
      }
      if (action.adjust === "milder" && current.spice_level > 0) {
        delete m.filters.min_spice;
        m.filters.max_spice = Math.min(
          m.filters.max_spice ?? Infinity,
          current.spice_level - 1,
        );
      }
    }
    if (action.intent === "GET_MENU" && !action.venue) {
      action.venue = m.restaurant ?? current?.restaurant_id;
      if (!action.venue) return ask("Which restaurant’s menu would you like?");
    }
    if (
      (action.intent === "DISCOVER" &&
        Object.keys(f).length > 0 &&
        !f.cuisine &&
        !f.taste_preferences &&
        !action.venue) ||
      (action.intent === "RECOMMEND" &&
        !f.taste_preferences &&
        !f.cuisine &&
        !context.correction) ||
      action.intent === "MODIFY_CONSTRAINTS" ||
      action.intent === "COMPARE_OPTIONS" ||
      /same as before/i.test(text)
    )
      action.dish ??= m.subject;
    if (
      action.intent === "ADD_ITEM" &&
      ((!action.dish && !action.venue && !Object.keys(f).length) ||
        /^(?:order|add) (?:something nice|anything|something)$/i.test(text))
    )
      return ask("What dish should I add?");
    if (m.choices.length) m.earlier = reference.one ?? m.choices[0];
    transition(m, "DISCOVERING");
    if (
      !rejectedChoice &&
      context.correction &&
      !sensitive &&
      !context.compare
    ) {
      m.rejected = [
        ...new Set([...m.rejected, ...m.choices.map((c) => c.dish_id)]),
      ].slice(-30);
    }
    usage.interpretation.merged = summary({
      ...action,
      filters: m.filters,
    }).filters;
    if (context.recall && !preferencesText(m) && !m.subject)
      return ask(
        "Which preference should I use?",
        "Kaunsi pasand yaad rakhoon?",
      );
    const comparePair =
      action.intent === "COMPARE_OPTIONS" &&
      /\b(?:two|both|dono)\b/i.test(text);
    const scope = comparePair ? { ...m, choices: m.choices.slice(0, 2) } : m;
    const coverage: {
      complete: boolean;
      conflicts?: string[];
      reasons?: string[];
    } = { complete: false };
    const options = await candidates(
      ch,
      scope,
      user,
      action,
      [],
      usage,
      coverage,
    );
    if (!options.length) {
      m.selected = undefined;
      m.choices = [];
      m.subject = action.dish;
      const units = action.quantity ?? scope.filters.people ?? m.servings ?? 1;
      const cap = scope.filters.under_price ?? scope.filters.max_price;
      if (
        action.dish &&
        units > 1 &&
        cap !== undefined &&
        !coverage.reasons?.length
      ) {
        const [single] = await candidates(ch, scope, user, {
          ...action,
          quantity: 1,
        });
        if (
          single &&
          (scope.filters.under_price !== undefined
            ? single.price_inr * units >= cap
            : single.price_inr * units > cap)
        ) {
          const bill =
            units +
            " × " +
            single.name +
            " = " +
            money(single.price_inr * units);
          return ask(
            "No eligible " +
              action.dish +
              " for " +
              units +
              " portions " +
              (scope.filters.under_price !== undefined ? "under " : "up to ") +
              money(cap) +
              ". " +
              bill +
              ". Check fewer portions?",
            money(cap) +
              " ke budget mein " +
              units +
              " portions ka match nahi mila. " +
              bill +
              ". Kam portions dekhein?",
          );
        }
      }
      if (action.dish && coverage.reasons?.length && !action.venue) {
        const issues = coverage.reasons
          .map(
            (code) =>
              ({
                ALLERGEN_CONFLICT:
                  "listed allergen · " + coverage.conflicts?.join(", "),
                DIET_CONFLICT: "dietary restriction",
                SPICE_MISMATCH: "spice range",
                RESTAURANT_CLOSED: "restaurant closed",
                CITY_MISMATCH: "outside your delivery city",
                BUDGET_EXCEEDED: "budget",
                ETA_EXCEEDED: "delivery time",
                DEADLINE_EXCEEDED: "delivery deadline",
              })[code] ?? "active restriction",
          )
          .join("; ");
        const alt = (
          await candidates(ch, m, user, {
            intent: "RECOMMEND",
            quantity: action.quantity,
          })
        )[0];
        const next = alt ? alt.name + " · " + money(alt.price_inr) : "";
        if (coverage.conflicts?.length && m.language === "hi")
          return ask(
            action.dish +
              " ke liye " +
              coverage.conflicts.join(", ") +
              " listed hai. Aapki allergy ki wajah se cart mein nahi dala. " +
              (coverage.reasons.length > 1 ? "(" + issues + ") " : "") +
              (alt ? next + " dekhein?" : "Doosri category dekhein?"),
          );
        return ask(
          "No eligible " +
            action.dish +
            ". Catalogue conflicts include " +
            issues +
            ". Nothing added. " +
            (alt ? "Check " + next + " instead?" : "Try a different dish?"),
          action.dish +
            " nahi mila (" +
            issues +
            "). Cart nahi badla. " +
            (alt ? next + " dekhein?" : "Doosri dish dekhein?"),
        );
      }
      if (
        groupRejected ||
        (m.rejectedFamilies.length &&
          !action.dish &&
          !action.venue &&
          !action.adjust)
      )
        return ask(
          "No different eligible option fits those constraints. Change the food style or revisit the earlier options?",
          "In sharton par koi alag option nahi mila. Doosri category dekhein ya pehle wale?",
        );
      const recovery = await recoverDiscovery(
        ch,
        scope,
        user,
        action,
        current ? beforeAdjustment : undefined,
        usage.ranking?.complete === true,
      );
      if (recovery) return ask(recovery);
      if (m.filters.deliver_by) {
        const filters = { ...m.filters, priority: "eta" as const };
        delete filters.deliver_by;
        delete filters.max_eta_minutes;
        delete filters.heatOrder;
        const [best] = await candidates(
          ch,
          { ...scope, filters },
          user,
          action,
        );
        const past = Date.parse(m.filters.deliver_by) <= clock.now();
        const extra = best
          ? " Earliest estimate without that deadline is " +
            best.eta_minutes +
            " min."
          : "";
        return ask(
          (past
            ? "That deadline has passed."
            : "No eligible match within your deadline.") +
            extra +
            " What delivery window would work for your meal?",
          (past
            ? "Deadline nikal gayi."
            : "Is deadline mein match nahi mila.") +
            (best
              ? " Deadline ke bina sabse jaldi kareeb " +
                best.eta_minutes +
                " min lagenge."
              : "") +
            " Koi aur dish ya naya time dekhein?",
        );
      }
      // Explicit recovery is a suggestion to change the request. It never
      // populates the current match list or grants a mutation.
      const terms = normalize(action.dish ?? "")
        .split(" ")
        .filter(
          (x) =>
            x.length >= 3 && !["the", "veg", "for", "and", "with"].includes(x),
        );
      const related =
        terms.length > 1 && !action.venue && !m.variant
          ? (
              await candidates(ch, m, user, {
                intent: "DISCOVER",
                quantity: action.quantity,
              })
            ).find((c) =>
              terms.some((x) => normalize(c.name).split(" ").includes(x)),
            )
          : undefined;
      const focus = preferencesText(m);
      const reason = action.venue
        ? "No eligible match at " + action.venue
        : action.dish
          ? "No eligible " + action.dish + " in " + user.city
          : "No eligible match in " + user.city;
      const next = related
        ? "An alternative is " +
          related.name +
          " from " +
          related.restaurant +
          ". Should I look for that dish instead?"
        : action.venue
          ? "Which other restaurant should I check?"
          : m.filters.max_eta_minutes !== undefined
            ? "Which other dish should I check within that deadline?"
            : "Which other dish or cuisine should I check?";
      return ask(
        reason +
          " with your " +
          user.diet +
          " profile" +
          (focus ? " (" + focus + ")" : " and current limits") +
          ". " +
          next,
        (context.correction ? "Samajh gaya. " : "") +
          (action.dish ?? action.venue ?? focus) +
          " ke liye match nahi mila. " +
          (related
            ? "Alternative " + related.name + " hai. Yeh dish dekhein?"
            : "Kaunsi doosri dish dekhein?"),
      );
    }
    m.subject = action.dish;
    if (reference.earlier && options.length === 1)
      m.selected = options[0].dish_id;
    const choices = options.slice(0, /\bmore\b/i.test(text) ? 6 : 3);
    m.restaurant = choices[0].restaurant_id;
    if (!reference.earlier) m.selected = undefined;
    show(choices);
    if (action.intent === "COMPARE_OPTIONS" && choices.length < 2)
      return say(
        "Only one option still fits. Would you like to look for another dish?",
        "Sirf ek option abhi match karta hai. Doosri dish dekhein?",
      );
    if (action.intent === "COMPARE_OPTIONS" && choices.length >= 2)
      send({ type: "comparison", data: choices.slice(0, 3) });
    if (action.intent === "ADD_ITEM") {
      if (!directOrder(text) && options.length > 1)
        return ask(
          "Which of these options should I add?",
          "Kaunsa option add karoon?",
        );
      return await edit(
        await ch.call("view_cart", {}),
        "add",
        choices[0].dish_id,
        action.quantity,
      );
    }
    if (time.clear && action.intent === "RECOMMEND") {
      const summary = recommendation(m, context, usage.ranking?.complete);
      return say(
        "Delivery deadline removed. " + summary,
        "Time limit hata di. " + summary,
      );
    }
    return say(
      action.intent === "COMPARE_OPTIONS"
        ? comparison(choices.slice(0, 3), m.filters, m.language === "hi")
        : recommendation(m, context, usage.ranking?.complete),
    );
  } catch (e) {
    const problem = e instanceof Problem ? e : new Problem("INVALID_REQUEST");
    const d = problem.details;
    delete m.stage;
    send({ type: "error", data: { code: problem.code } });
    if (problem.code === "DEADLINE_EXCEEDED") {
      const cart = await ch.call("view_cart", {});
      showCart(cart);
      const eta = cart.items.length
        ? timeLabel(estimate(cart.eta_minutes).arrival) + " IST"
        : "";
      return ask(
        "That delivery window no longer fits. " +
          (eta ? "Current cart estimate is " + eta + ". " : "") +
          "I’ve kept your cart. Try faster options, change the time or remove the deadline?",
      );
    }
    if (d?.shortfall_inr !== undefined)
      send({
        type: "recovery",
        data: {
          gap: d.shortfall_inr,
          total: d.proposed_inr!,
          limit: d.budget_inr!,
          alternatives:
            d.alternatives?.map((a) => a.name + " · ₹" + a.total_inr) ?? [],
        },
      });
    const recovery = attempt && conflict(m, user, send, attempt, problem);
    if (recovery) return ask(recovery);
    if (d?.shortfall_inr !== undefined)
      return ask(
        "₹" +
          d.proposed_inr +
          " is ₹" +
          d.shortfall_inr +
          " over your ₹" +
          d.budget_inr +
          " limit. " +
          (d.lower_quantity
            ? "Try " + d.lower_quantity + " instead?"
            : "Would you like cheaper options?") +
          (d.alternatives?.length
            ? " Alternatives include " +
              d.alternatives
                .map((a) => a.name + " ₹" + a.total_inr)
                .join(", ") +
              "."
            : ""),
      );
    if (
      [
        "MCP_TIMEOUT",
        "MCP_UNAVAILABLE",
        "DATABASE_UNAVAILABLE",
        "MCP_CONTRACT",
      ].includes(problem.code)
    ) {
      transition(m, "RECOVERABLE_ERROR");
      if (ch.writeDispatched)
        return say(
          "I couldn’t verify the update. Check your cart and orders before making another change.",
          "Update verify nahi hua. Kuch aur badalne se pehle cart aur orders check karein.",
        );
      if (problem.code === "DATABASE_UNAVAILABLE")
        return say(
          "I can’t reach the catalogue database right now. Please try again shortly.",
          "Abhi catalogue se connection nahi hua. Thodi der baad try karein.",
        );
      if (problem.code === "MCP_TIMEOUT")
        return usage.tools === 0
          ? say(
              "Genie took too long to connect. Please try again in a moment.",
              "Genie ko connect hone mein der lagi. Thodi der baad try karein.",
            )
          : say(
              "That lookup took too long. Please try again.",
              "Jawab aane mein der lagi. Dobara try karein?",
            );
      return say(
        "I couldn’t connect to the food service. Please try again shortly.",
        "Thoda connection issue aa raha hai. Ek baar phir try karein?",
      );
    }
    const reasons: Record<string, string> = {
      ACTION_EXPIRED:
        "This change expired. Your cart is unchanged. Request a fresh change.",
      CART_CHANGED:
        "Your cart or profile changed. Review the current cart and request a new change.",
      INVALID_REQUEST:
        "That request could not be validated. Check your current cart and tell me the dish and quantity.",
      CHAT_BUDGET:
        "This cart exceeds your stated limit. Would you like cheaper options?",
      PREFERENCE_CONFLICT:
        "Your cart conflicts with the preferences in this chat. Which item would you like to change?",
      RESTAURANT_CONFLICT:
        "Your cart belongs to another restaurant. Keep the current cart or switch in Cart?",
      ALLERGEN_CONFLICT:
        "This dish lists an excluded allergen. Would you like a different option?",
      DIET_CONFLICT:
        "That dish conflicts with your diet. Find an eligible alternative?",
      PROFILE_BUDGET:
        "That exceeds your saved budget. Which lower limit would you like?",
      RESTAURANT_CLOSED:
        "This restaurant has closed. Which other restaurant should I check?",
      ITEM_UNAVAILABLE:
        "That item is no longer on the menu. Which dish should I look for instead?",
      CART_NOT_EMPTY:
        "Your cart already contains food. Review it before repeating an order.",
      CART_EMPTY: "Your cart is empty. What would you like to add?",
      RESTAURANT_NOT_FOUND:
        "I could not find that restaurant. Which one did you mean?",
    };
    const recoveryHi: Record<string, string> = {
      ALLERGEN_CONFLICT:
        "Is dish mein aapka allergen listed hai. Doosri dish dekhein?",
      DIET_CONFLICT:
        "Yeh dish aapki diet se match nahi karti. Doosra option dekhein?",
      RESTAURANT_CLOSED: "Restaurant abhi band hai. Doosra restaurant dekhein?",
      RESTAURANT_NOT_FOUND: "Yeh restaurant nahi mila. Naam dobara bataenge?",
      RESTAURANT_CONFLICT:
        "Cart mein doosre restaurant ka khana hai. Purana cart rakhein ya badlein?",
      ITEM_UNAVAILABLE:
        "Yeh dish abhi menu mein nahi hai. Doosri dish dekhein?",
      CHAT_BUDGET:
        "Cart aapki batayi limit se zyada hai. Saste options dekhein?",
      PROFILE_BUDGET: "Yeh saved limit se zyada hai. Kitna budget rakhein?",
      CART_EMPTY: "Cart khaali hai. Kya daalein?",
    };
    if (reasons[problem.code])
      return ask(reasons[problem.code], recoveryHi[problem.code]);
    transition(m, "RECOVERABLE_ERROR");
    return say(
      /CONFIRMATION|APPROVAL|CART_CHANGED/.test(problem.code)
        ? "This approval is no longer valid. Review the cart again before confirming."
        : !sensitive
          ? "I couldn’t check the menu just now. Your preferences are saved."
          : "I couldn’t finish that request (" +
            problem.code.replaceAll("_", " ").toLowerCase() +
            "). Check your cart or orders before retrying.",
      /CONFIRMATION|APPROVAL|CART_CHANGED/.test(problem.code)
        ? "Approval ab valid nahi hai. Cart dobara review karein."
        : !sensitive
          ? "Abhi menu check nahi ho paaya. Aapki pasand yaad hai."
          : "Dobara koshish se pehle cart ya order check karein.",
    );
  }
}
