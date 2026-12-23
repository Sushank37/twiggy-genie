import {
  comparison,
  currentMeal,
  knownCuisines,
  foodWords,
  styles,
  money,
  normalize,
  type Preference,
} from "@twiggy/contracts";
import { tasteProfile, editTaste, recentMeals, Fault } from "@twiggy/commerce";
import { family } from "./food";
import { merge, namedDish } from "./intent";
import { candidates } from "./ranking";
import {
  buildMeal,
  mealRequest,
  type Reply,
  type RequestContext,
} from "./builder";
import type { Memory, Choice } from "./state";
const surprise =
  /surprise|hidden gems?|try something new|naya try|roz roz|kabhi try|interesting bata|usual cuisine|random eligible|something unusual|based on my favou?rites/;
const decide =
  /\b(you decide|tu (hi )?decide|best hai wahi|choose (something )?for me|confuse mat|ek best|kuch bhi chalega|tujhe jo acha|you know my taste|your best pick|decide nahi kar|trust your choice|pick (just )?one|one best|bhookh? (bohot|bahut)|बहुत भूख|तुम चुनो)\b/;
const feedback =
  /^(more like this|something different|too expensive|too spicy|too mild|too slow|already tried|not interested|don't recommend this (dish|restaurant) again|already had this yesterday|never recommend this (dish|restaurant) again)(?: d\d{4})?$/;
const history =
  /last time wala|same as yesterday|last dinner mein|previous order repeat|same meal for|pehle .*order kiya|mera usual|^my usual(?: breakfast)?$|same restaurant se something different|usi jaisa/;
const stop =
  /^(?:actually nahi|ruk (?:ek|1) minute|rehne de|wait a minute|keep (?:my |the )?cart)$/;
const rethink =
  /ye nahi doosra|last wala better|usse pehle jo|first and third|cheap nahi quality|jaldi chahiye but|bas dekh|ye sab nahi pasand|baar baar same|cart mein mat daal|usually .*aaj nahi|sirf aaj|maine bola tha spicy nahi/;
const save =
  /\b(remember|save|yaad rakh\w*|next time|never recommend)\b|याद रख/;
const forget = /\b(forget|unremember|bhool|bhul)\b|भूल/;
const preferenceQuestion =
  /\b(?:meri (?:preferences?|pasand)(?: kya| pata| dikha)|mujhe kya pasand|mere baare mein kya yaad|mera favou?rite kya|what do you remember about me|my preferences|taste profile|preferences dikhao|kya yaad|what do you know about me)\b/;
const personalized =
  /\b(?:pasand|preferences?|taste)\b.*\b(?:suggest|recommend\w*|bata\w*)\b|\b(?:suggest|recommend\w*)\b.*(?:my|meri|mere) (?:current )?(?:preferences?|taste|pasand)\b/;
const memory =
  /\b(pasand|my favou?rite is|mera favou?rite|normally \d|i (?:really |don't )?(?:like|love|dislike) |my preferences|taste profile|preferences dikhao|kya yaad|what do you know about me)\b|पसंद/;
export function personalText(t: string) {
  return t
    .replace(
      /ye restaurant dobara mat dikhana/g,
      "never recommend this restaurant again",
    )
    .replace(/मुझे/g, "mujhe")
    .replace(/तुम चुनो/g, "you decide")
    .replace(/कुछ नया/g, "something unusual")
    .replace(/तीखा/g, "spicy")
    .replace(/मीठा/g, "sweet")
    .replace(/डोसा/g, "dosa")
    .replace(/पनीर/g, "paneer")
    .replace(/याद रखो/g, " yaad rakho")
    .replace(/पसंद/g, "pasand")
    .replace(/नहीं/g, "nahi")
    .replace(/भूल जाओ/g, " forget")
    .trim();
}
function target(m: Memory, t: string) {
  const id = t.match(/\bd\d{4}\b/)?.[0].toUpperCase() ?? m.selected;
  return id
    ? m.choices.find((x) => x.dish_id === id)
    : m.choices.length === 1
      ? m.choices[0]
      : undefined;
}
function identify(t: string, m: Memory): Preference | undefined {
  const weight = /never|next time.*mat|don't recommend/.test(t)
    ? "exclude"
    : /dislike|don't (?:really )?like|do not like|not fond|pasand (?:toh )?nahi|nahi pasand/.test(
          t,
        )
      ? "dislike"
      : "like";
  const ref = target(m, t);
  if (/restaurant|this dish/.test(t))
    return ref
      ? /restaurant/.test(t)
        ? { kind: "restaurant", value: ref.restaurant_id, weight }
        : { kind: "dish", value: family(ref.name), weight }
      : undefined;
  const cuisine = knownCuisines.find((x) => t.includes(normalize(x)));
  if (cuisine) return { kind: "cuisine", value: cuisine, weight };
  const dish = namedDish(t) ?? foodWords.find((x) => t.includes(x));
  if (dish) return { kind: "dish", value: dish, weight };
  const style =
    styles.find((x) => t.split(" ").includes(x)) ??
    (/teekha/.test(t) ? "spicy" : /meetha/.test(t) ? "sweet" : undefined);
  if (style) return { kind: "style", value: style, weight };
  const value = t.match(/\b(\d{1,5}) (?:ke andar|rupees)/)?.[1];
  if (value) return { kind: "typical", value, weight: "like" };
}
const opt =
  "Enable saved food preferences in Profile → My Taste Profile to remember this. Your restrictions stay in place.";
async function remember(ctx: RequestContext): Promise<Reply> {
  const { m, user, t } = ctx;
  if (/reset/.test(t))
    return {
      text: "Open Profile → My Taste Profile and confirm Reset taste profile. Your orders and safety settings stay in place.",
    };
  const p = await tasteProfile(user.id, "import");
  if (preferenceQuestion.test(t)) {
    const chat = Object.entries(m.chatTaste ?? {})
      .sort(([, a], [, b]) => Number(b === "like") - Number(a === "like"))
      .map(([k, v]) => k + (v === "dislike" ? " (less preferred)" : " (liked)"))
      .join(", ");
    if (!p?.rememberTaste && chat)
      return {
        text:
          (m.language === "hi"
            ? "Saved memory off hai. Is chat mein "
            : "Saved memory is off. In this chat: ") +
          chat +
          ".",
      };
    if (!p)
      return {
        text: "Sign in to manage a private Taste Profile. Your chat preferences apply here.",
      };
    const likes = p.signals
      .filter((x) => x.source === "saved" && p.rememberTaste)
      .map(
        (x) =>
          x.weight +
          " " +
          (p.restaurants.find((r) => r.id === x.value)?.name ?? x.value),
      );
    return {
      text:
        (p.pauseSuggestions ? "Suggestions paused. " : "") +
        (likes.length || p.cuisines.length
          ? "Saved: " + [...likes, ...p.cuisines].join(", ") + ". "
          : "No active saved food preferences. ") +
        (chat ? "In this chat: " + chat + ". " : "") +
        "Review history, feedback and settings in My Taste Profile.",
    };
  }
  const item = identify(t, m);
  if (!item)
    return {
      text: "Which dish, restaurant or style do you mean? Pick a card or name one food preference.",
    };
  const label =
    p?.restaurants.find((r) => r.id === item.value)?.name ??
    (item.kind === "restaurant" ? target(m, t)?.restaurant : item.value);
  if (
    !forget.test(t) &&
    !/["“”]|\b(?:if|unless|maybe|quote|don't remember|do not save|forget|not to|should|might|never save)\b/.test(
      t,
    ) &&
    /\b(?:like|love|pasand|dislike)\b/.test(t) &&
    (item.kind === "cuisine" || item.kind === "dish")
  ) {
    m.chatTaste = {
      ...m.chatTaste,
      [item.value]: item.weight === "like" ? "like" : "dislike",
    };
    if (!save.test(t))
      return {
        text:
          m.language === "hi"
            ? label +
              (item.weight === "dislike"
                ? " ko kam priority dunga."
                : " ko pehle dekhunga.") +
              " Sirf is chat mein, kuch save nahi kiya."
            : item.weight === "dislike"
              ? "I’ll give " +
                label +
                " less priority in this chat only. Nothing saved."
              : "I’ll favor " + label + " in this chat only. Nothing saved.",
      };
  }
  if (!p?.rememberTaste) return { text: opt };
  if (
    /["“”]|\b(if|unless|whether|maybe|example|quote|said|should|might|could you tell|do you|did you|can you tell|don't forget|do not forget|never forget|don't want|not to|mat yaad|yaad mat)\b/.test(
      t,
    )
  )
    return {
      text: "Nothing changed. To edit memory, use My Taste Profile or give a direct save or forget request.",
    };
  if (forget.test(t)) {
    const found = p.signals.find(
      (x) =>
        x.source === "saved" &&
        x.kind === item.kind &&
        normalize(x.value) === normalize(item.value),
    );
    if (!found)
      return {
        text: "I don’t have that saved preference. Review My Taste Profile for feedback and history.",
      };
    await editTaste(user.id, { action: "remove", item: found });
    return { text: "Removed " + label + " from saved preferences." };
  }
  if (
    !save.test(t) ||
    !/^(?:(?:please|can you|could you|genie) )?(?:remember|save|next time|never recommend)\b|\byaad rakh\w*/.test(
      t,
    ) ||
    /don't (remember|save)|mat (save|yaad)|do not (save|remember)|\bif\b|["“”]/.test(
      t,
    )
  )
    return {
      text:
        (m.language === "hi"
          ? label + " ki preference save karun? "
          : "Save your preference for " + label + "? ") +
        "Use “Remember” with your preference or edit My Taste Profile. Nothing saved.",
    };
  try {
    await editTaste(user.id, { action: "save", item });
  } catch (e) {
    if (e instanceof Fault)
      return {
        text: "Couldn’t save that. Review your Taste Profile settings.",
      };
    throw e;
  }
  return {
    text:
      (m.language === "hi" ? "Yaad rakh liya · " : "Saved · ") +
      item.weight +
      " " +
      label +
      ". " +
      (p.pauseSuggestions ? "Suggestions are paused. " : "") +
      "You can remove it in My Taste Profile.",
  };
}
async function recall(ctx: RequestContext): Promise<Reply> {
  const { m, t, user, local, ch, usage } = ctx;
  const past = await recentMeals(user.id);
  if (!past)
    return {
      text: "Order memory is off. Enable order history in Profile to use past meals.",
    };
  const meal = /breakfast/.test(t)
    ? "breakfast"
    : /dinner/.test(t)
      ? "dinner"
      : undefined;
  const requested = namedDish(t);
  const date = (n: number) => Math.floor((n + 19800000) / 86400000);
  const matches = past.filter(
    (o) =>
      o.status === "DELIVERED" &&
      (!meal || currentMeal(+o.createdAt) === meal) &&
      (!/yesterday/.test(t) || date(+o.createdAt) === date(Date.now()) - 1) &&
      (!requested || o.items.some((i) => family(i.name).includes(requested))),
  );
  const last = matches[0];
  if (!last)
    return {
      text: "No matching delivered personal meal in the available history. Try fresh suggestions?",
    };
  if (/cheaper|jaisa|different|usual/.test(t)) {
    merge(m, local.filters ?? {}, user);
    const usual = /usual/.test(t);
    const pool = await candidates(
      ch,
      m,
      user,
      { intent: "DISCOVER", venue: usual ? undefined : last.restaurantId },
      [],
      usage,
    );
    const choices = pool
      .filter((d) =>
        usual
          ? matches.filter((o) =>
              o.items.some((i) => family(i.name) === family(d.name)),
            ).length >= 3
          : !last.items.some((i) => family(i.name) === family(d.name)) &&
            (!/cheaper/.test(t) ||
              Math.round(100 * d.price_inr) < last.totalPaise),
      )
      .slice(0, 3);
    return {
      choices,
      text: choices.length
        ? usual
          ? "Repeated in at least three delivered meals. Here are current prices."
          : "Different options from the same kitchen at today’s prices."
        : "No eligible match with enough evidence. Try other restaurants?",
    };
  }
  const named = /pehle/.test(t) && requested;
  return buildMeal(ctx, {
    ...last,
    items: named
      ? last.items.filter((i) => family(i.name).includes(named))
      : last.items,
  });
}
export async function personal(
  ctx: RequestContext,
): Promise<Reply | undefined> {
  const { m, user, ch, usage, local } = ctx;
  const t = (ctx.t = personalText(ctx.t));
  if (personalized.test(t) && !save.test(t)) {
    merge(m, local.filters ?? {}, user);
    const choices = (
      await candidates(ch, m, user, { intent: "RECOMMEND" }, [], usage)
    ).slice(0, 3);
    if (!choices.length)
      return {
        text: "No eligible match with your current constraints. Which cuisine should I check?",
      };
    const evidence = choices.some((c) =>
      c.why.some((w) => /Saved preference|feedback|Liked in this/.test(w)),
    );
    return {
      choices,
      text:
        (m.language === "hi"
          ? evidence || m.chatTaste
            ? "Aapki pasand ko dhyan mein rakhkar, "
            : "Is chat mein aapki pasand pata nahi hai. Abhi available hai "
          : evidence
            ? "Based on your preferences, "
            : m.chatTaste
              ? "Keeping your chat preferences in mind, "
              : "I don’t have a matching taste signal. Based on availability, ") +
        choices[0].name +
        " · " +
        money(choices[0].price_inr) +
        ".",
    };
  }
  if (stop.test(t)) {
    delete m.plan;
    return { text: "Okay, I’ll pause here. No cart changes or orders." };
  }
  if (
    history.test(t) &&
    !(m.choices.length && /same restaurant|usi jaisa/.test(t))
  )
    return recall(ctx);
  if (mealRequest(t, m)) return buildMeal(ctx);
  if (/^(don't|never|do not) recommend this again$/.test(t))
    return { text: "Do you mean this dish or the whole restaurant?" };
  const fb = feedback.test(t),
    novel = surprise.test(t) || /mere favou?rite mein se/.test(t),
    one = decide.test(t),
    correction =
      rethink.test(t) ||
      /same restaurant se something different|usi jaisa/.test(t);
  if (
    !fb &&
    !(
      m.choices.length && /^(?:i )?(?:don't like|dislike|do not like)/.test(t)
    ) &&
    !novel &&
    !one &&
    !correction &&
    !/\b(today|aaj|allerg\w*|temporary|this time)\b/.test(t) &&
    (save.test(t) ||
      forget.test(t) ||
      memory.test(t) ||
      preferenceQuestion.test(t))
  )
    return remember(ctx);
  if (!fb && !novel && !one && !correction) return;
  const f = { ...local.filters };
  const prior = m.choices;
  let ref: Choice | undefined;
  let prefix = "";
  if (/same restaurant se something different|usi jaisa/.test(t)) {
    m.rejectedFamilies = [
      ...m.rejectedFamilies,
      ...prior.map((x) => family(x.name)),
    ].slice(-30);
  }
  if (fb) {
    ref = target(m, t);
    if (!ref)
      return { text: "Which option? Use Feedback on the dish you mean." };
    const restaurant = /restaurant/.test(t),
      positive = /more like/.test(t),
      exclude = /recommend this/.test(t);
    if (restaurant) {
      delete m.pinnedVenue;
      m.rejectedVenues = [...m.rejectedVenues, ref.restaurant_id].slice(-20);
    } else if (!positive)
      m.rejectedFamilies = [...m.rejectedFamilies, family(ref.name)].slice(-30);
    else f.cuisine = ref.cuisine;
    if (/too spicy/.test(t)) {
      delete f.min_spice;
      if (!ref.spice_level)
        return { text: "This is already at zero spice. Try another style?" };
      f.max_spice = ref.spice_level - 1;
    }
    if (/too mild/.test(t)) {
      delete f.max_spice;
      if (ref.spice_level === 5)
        return { text: "This is already at spice 5/5. Try another style?" };
      f.min_spice = ref.spice_level + 1;
    }
    if (/too slow/.test(t)) {
      f.priority = "eta";
      f.max_eta_minutes = Math.min(
        m.filters.max_eta_minutes ?? 1440,
        ref.eta_minutes - 1,
      );
    }
    if (/too expensive/.test(t)) {
      f.priority = "price";
      f.under_price = Math.min(
        ref.price_inr * (ref.context?.portions ?? 1),
        m.filters.under_price ?? Infinity,
        m.filters.max_price ?? Infinity,
      );
    }
    const p = await tasteProfile(user.id);
    const style = /too expensive/.test(t)
      ? "value"
      : /too slow/.test(t)
        ? "fast"
        : /too spicy/.test(t)
          ? "mild"
          : /too mild/.test(t)
            ? "spicy"
            : undefined;
    if (
      (exclude ? p?.rememberTaste : p?.learnFeedback) &&
      !/already|something different/.test(t)
    ) {
      const item: Preference = style
        ? { kind: "style", value: style, weight: "like" }
        : {
            kind: restaurant ? "restaurant" : "dish",
            value: restaurant ? ref.restaurant_id : family(ref.name),
            weight: exclude ? "exclude" : positive ? "like" : "dislike",
          };
      try {
        await editTaste(user.id, {
          action: exclude ? "save" : "feedback",
          item,
        });
        prefix = "Saved. Undo in My Taste Profile. ";
      } catch {
        prefix = "Applied in this chat only. ";
      }
    } else
      prefix = exclude
        ? "Skipped here. " + opt + " "
        : "Adjusted for this chat. ";
  }
  if (/quality/.test(t)) {
    f.priority = "rating";
    delete m.filters.price_priority;
  }
  if (/jaldi|fastest|bhook/.test(t)) f.priority = "eta";
  if (/bhook/.test(t)) f.taste_preferences = ["filling"];
  if (/aaj nahi|spicy nahi/.test(t)) {
    f.max_spice = 2;
    delete f.min_spice;
  }
  if (/baar baar|ye nahi|ye sab nahi pasand/.test(t))
    m.rejectedFamilies = [
      ...m.rejectedFamilies,
      ...prior.map((x) => family(x.name)),
    ].slice(-30);
  merge(m, f, user);
  const dish =
    !fb &&
    local.dish &&
    (namedDish(t) || /^D\d{4}$/.test(local.dish)) &&
    !m.excludedTerms.some((x) => local.dish!.includes(x))
      ? local.dish
      : undefined;
  if (/same restaurant|usi restaurant/.test(t)) {
    const venue =
      target(m, t)?.restaurant_id ??
      (new Set(prior.map((x) => x.restaurant_id)).size === 1
        ? prior[0].restaurant_id
        : undefined);
    if (!venue) return { text: "Which restaurant would you like me to keep?" };
    m.pinnedVenue = venue;
  }
  let pool = await candidates(
    ch,
    m,
    user,
    { intent: "RECOMMEND", dish, venue: local.venue },
    ref ? [ref.dish_id] : [],
    usage,
  );
  if (/first and third|last wala better|usse pehle/.test(t)) {
    const pair = /first and third/.test(t);
    const wanted = pair ? [prior[0], prior[2]] : (m.previousChoices ?? []);
    const choices = wanted.flatMap((x) =>
      pool.filter((d) => d.dish_id === x?.dish_id),
    );
    if (!choices.length || choices.length !== wanted.length)
      return {
        text: "I can’t verify those earlier choices under your current limits. Show fresh options?",
      };
    return {
      choices,
      compare: pair,
      text: pair
        ? comparison(choices, m.filters, m.language === "hi")
        : "Earlier choices, rechecked at current prices.",
    };
  }
  if (novel) {
    const p = await tasteProfile(user.id);
    const h = p?.history;
    if (/favou?rite/.test(t)) {
      const liked = pool.filter(
        (d) =>
          d.why.some((x) => /^(Saved |Your feedback)/.test(x)) ||
          h?.families.some((x) => x.name === family(d.name) && x.count >= 3),
      );
      if (!liked.length)
        return {
          text: "I don’t have an eligible saved or frequently ordered match yet. Try a surprise pick?",
        };
      pool = liked;
    }
    if (/usual cuisine/.test(t)) {
      const usual = h?.cuisines.find((x) => x.count >= 3);
      if (!usual)
        return {
          text: "I don’t have enough delivered orders to identify a usual cuisine. Which one should I skip?",
        };
      pool = pool.filter((x) => x.cuisine !== usual.name);
    }
    const seen = new Set([
      ...(m.surprises ?? []),
      ...prior.map((x) => family(x.name)),
    ]);
    pool = pool.filter((x) => !seen.has(family(x.name)));
    if (h?.count && !/favou?rite/.test(t)) {
      const fresh = pool.filter(
        (x) => !h.families.some((y) => y.name === family(x.name)),
      );
      if (fresh.length || /kabhi/.test(t)) {
        pool = fresh;
        prefix = "Outside your recent delivered meals. ";
      }
    }
    if (!m.filters.heatOrder) {
      if (/best value/.test(t) && !f.delivery_priority)
        pool.sort((a, b) => b.rating / b.price_inr - a.rating / a.price_inr);
      if (/hidden gem/.test(t) && !m.filters.priority)
        pool.sort((a, b) => b.rating - a.rating);
      if (/random/.test(t) && pool.length && !m.filters.priority)
        pool = pool.slice(((m.surprises?.length ?? 0) * 31 + 17) % pool.length);
    }
    if (pool.length)
      m.surprises = [...(m.surprises ?? []), family(pool[0].name)].slice(-20);
  }
  const d = pool[0];
  if (!d)
    return {
      text:
        prefix +
        "No different eligible option fits these limits. Try another food style?",
    };
  const single = one || novel;
  const evidence = d.why.find((x) =>
    /Saved|Order history|Your feedback/.test(x),
  );
  const portions = d.context?.portions ?? 1;
  const detail =
    (portions > 1
      ? portions +
        " × " +
        money(d.price_inr) +
        " = " +
        money((Math.round(d.price_inr * 100) * portions) / 100)
      : money(d.price_inr)) +
    " · " +
    d.eta_minutes +
    " min · " +
    d.spice_level +
    "/5 spice · ★ " +
    d.rating;
  return {
    choices: pool.slice(0, single ? 1 : 3),
    text:
      prefix +
      (m.language === "hi"
        ? novel
          ? "Kuch alag try karein? "
          : fb || correction
            ? "Ab ye dekho · "
            : "Meri pick "
        : novel
          ? "Try something different · "
          : fb || correction
            ? "Updated pick · "
            : "My pick is ") +
      d.name +
      " · " +
      detail +
      (evidence ? " · " + evidence : "") +
      (single
        ? m.language === "hi"
          ? ". Kuch alag dekhein?"
          : ". Want something different?"
        : ""),
  };
}
