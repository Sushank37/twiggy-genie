import { disclosure } from "./allergies";
import { adjustment, groupSize, clearRequest, deliveryText } from "./phrases";
import { understand } from "./understanding";
import { z } from "zod";
import { mentionedAllergens, cuisines, normalize } from "@twiggy/contracts";
import { affirmative } from "./consent";
import { preferences, Problem, type Memory, type Profile } from "./state";
export const actions = [
  "DISCOVER",
  "RECOMMEND",
  "GET_MENU",
  "ADD_ITEM",
  "SET_QUANTITY",
  "REMOVE_ITEM",
  "SWAP_ITEM",
  "VIEW_CART",
  "CLEAR_CART",
  "PREVIEW_ORDER",
  "CONFIRM_ORDER",
  "DECLINE_ORDER",
  "TRACK_ORDER",
  "CANCEL_ORDER",
  "COMPARE_OPTIONS",
  "MODIFY_CONSTRAINTS",
  "CLARIFY",
  "GENERAL_CONVERSATION",
] as const;
const slot = z.string().trim().min(1).max(90);
export const frame = z.strictObject({
  intent: z.enum(actions),
  dish: slot.optional(),
  venue: slot.optional(),
  ref: z.int().min(1).max(6).optional(),
  quantity: z.int().min(1).max(50).optional(),
  adjust: z.enum(["cheaper", "faster", "milder"]).optional(),
  filters: preferences.optional(),
  language: z.enum(["en", "hi"]).optional(),
});
export type Frame = z.infer<typeof frame>;
const numbers: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
};
const value = (word?: string) =>
  word ? (numbers[word] ?? Number(word)) : undefined;
export const directOrder = (t: string) =>
  /^(?:please |can you |i want (?:to order )?(?=order)|i would like to |i want to |i'd like to )?(?:order |buy )|^.+\border kar do[.!]?$/i.test(
    t.trim(),
  );
import { cancelIntent } from "@twiggy/contracts/options";
export { cancelIntent };
export function namedDish(t: string) {
  return t.match(
    /\b(?:egg fried rice|chole bhature|millet khichdi|dal makhani|pav bhaji|chilli paneer|veg dum biryani|mutton biryani|paneer butter masala|pani puri|vada pav|jeera rice|rogan josh|fish fry|crab masala|sprouts chaat|quinoa salad|veg manchurian|alo[o]? paratha|kung pao chicken|bhel puri|veg hakka noodles|mushroom|schezwan fried rice|egg biryani|prawn curry|butter chicken|chicken kathi roll|veg thali|rava upma|idli sambar|medu vada|rasmalai|gulab jamun|fruit custard|chocolate brownie|peanut chikki|paneer biryanis?|chicken biryanis?|chettinad chicken|lemon rice|(?:mysore )?masala dosa|kadai paneer|paneer|biryanis?|chicken|pizza|paratha|dosa|idli|burger|pasta|sandwich|noodles|rice|tacos?|sushi|salad|soup|thali|curry)\b/,
  )?.[0];
}
export function parseTurn(
  text: string,
  m: Memory,
  context = understand(text, m),
  signal = disclosure(
    context.t,
    m.awaitingAllergens,
    !!m.filters.exclude_allergens?.length,
  ),
): Frame {
  const { t, language, adjust, compare, recommend } = context;
  const f = { ...context.f };
  const { exclusions } = signal;
  if (exclusions.length) f.exclude_allergens = exclusions;
  // Exclude typed, non-monetary numbers before matching either prefix or suffix.
  const moneyText = t.replace(
    /\b(?:order|dish|restaurant|table|option|rating|spice|cafe|kitchen|hub|express|junction|point|corner|house|co|darbar)(?: id| number| level)?\s*#?\d+(?:\.\d+)?\b|\b\d{1,2}:\d{2}\b|\b\d+(?:\.\d+)?\s*(?:stars?|rating|minutes?|mins?|hours?|hrs?|people|diners|log|portions?|plates?|baje|am|pm|\/5)\b/g,
    " unit ",
  );
  const price =
    moneyText.match(
      /(?:under|below|less than|up to|upto|within|at most|total(?: of)?|budget(?: of| is| to)?|around|max(?:imum)?)\s*₹?\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:min|hour|spice|heat|teekha|baje|:|am\b|pm\b))/,
    ) ??
    moneyText.match(
      /(?<![\w.])(?:₹\s*)?(\d+(?:\.\d{1,2})?) (?:ke andar|mein|me\b|total|ka budget|ke neeche)\b/,
    ) ??
    moneyText.match(/(?<![\w.])(?:₹\s*)?(\d{3,}|[3-9]\d|2[4-9]) tak\b/) ??
    moneyText.match(
      /mere paa?s (?:₹\s*)?(\d+(?:\.\d+)?)(?![\d.]|\s*(?:min|hour|hr|ghant|baje|:|am\b|pm\b|log|people|diners))/,
    ) ??
    moneyText.match(/₹\s*(\d+(?:\.\d{1,2})?)(?![\d.]|\s*(?:min|hour))/);
  if (price) {
    const n = Number(price[1]);
    if (price[0].startsWith("around")) f.around = n;
    else if (/under|below|less than|ke neeche/.test(price[0]))
      f.under_price = n;
    else f.max_price = n;
  }
  const minutes = deliveryText(t)
    .replace(
      /\b(ten|fifteen|twenty|thirty|forty|sixty) (?=minutes?\b)/g,
      (_, word: string) =>
        String(
          (
            {
              ten: 10,
              fifteen: 15,
              twenty: 20,
              thirty: 30,
              forty: 40,
              sixty: 60,
            } as Record<string, number>
          )[word],
        ) + " ",
    )
    .match(/(\d+)\s*(?:min|minute)/);
  if (minutes)
    f.max_eta_minutes = Math.max(
      0,
      Number(minutes[1]) -
        Number(/(?:under|less than) \d+ min|min(?:utes?)? se pehle/.test(t)),
    );
  const people = t.match(
    /for (\d+|two|three|four|five|six|ten)(?: people| persons?| of us)\b/,
  );
  const diners =
    people?.[1] ??
    t.match(
      /\b(?:hum |for )?(\d+|do|teen|two|three|four|five|six|ten) (?:log|diners|guests)\b/,
    )?.[1];
  if (diners) f.people = value(diners);
  f.people ??= groupSize(t);
  if (!f.people) delete f.people;
  const each = t.match(
    /(?:₹\s*)?(\d+(?:\.\d{1,2})?)\s*(?:per person|each|per head)\b/,
  );
  const unit =
    each ?? t.match(/per (?:person|head) (?:is |of )?₹?\s*(\d+(?:\.\d{1,2})?)/);
  if (unit) {
    const count = f.people ?? m.filters.people;
    if (!count) {
      m.pendingEach = Number(unit[1]);
      return {
        intent: "CLARIFY",
        language,
        filters: { exclude_allergens: f.exclude_allergens },
      };
    }
    const amount = (Math.round(Number(unit[1]) * 100) * count) / 100;
    if (f.under_price !== undefined) f.under_price = amount;
    else f.max_price = amount;
  }
  if (m.pendingEach && f.people && !price && !unit)
    f.max_price = Math.round(m.pendingEach * 100 * f.people) / 100;
  const rating = t.match(
    /(?:rated?|rating|at least(?! spice)) (?:above )?(\d(?:\.\d)?)/,
  );
  if (rating) f.min_rating = Number(rating[1]);
  if (/\bjain\b/.test(t)) f.diet = "jain";
  else if (/eggetarian|egg(?:s)? (?:bhi )?(?:chalega|allowed|ok\b)/.test(t))
    f.diet = "eggetarian";
  else if (/\bnon ?veg/.test(t)) f.diet = "nonveg";
  else if (/\bveg(?:etarian)?\b/.test(t)) f.diet = "veg";
  const allergies = mentionedAllergens(t);
  const cuisine = cuisines.find(
    (c) => t.includes(normalize(c)) && c !== "Biryani",
  );
  if (cuisine) f.cuisine = cuisine;
  const ref =
    (/\blast (?:one|option|pick|recommendation)\b/.test(t)
      ? m.choices.length
      : 0) ||
    ["first", "second", "third", "fourth", "fifth", "sixth"].findIndex((w) =>
      t.split(/\s+/).includes(w),
    ) + 1 ||
    Number(t.match(/(?:option|number) (\d+)/)?.[1]) ||
    undefined;
  const absoluteEdit = t.match(
    /^(?:please )?(?:bump|set|change) (?:that|it|the quantity) to (one|two|three|four|five|six|ten|\d+)(?: servings?| portions?| plates?)?(?: please)?$/,
  );
  const quantity =
    value(absoluteEdit?.[1]) ??
    value(
      t.match(
        /\b(?:suggest|find|recommend|show me) (\d{1,2}) (?=dosas?|plates?|portions?|idlis?|burgers?|pizzas?|thalis?|meals?)\b/,
      )?.[1],
    ) ??
    (/\bfor me\b.*\band\b.*\bfor\b/.test(t) ? f.people : undefined) ??
    value(
      t.match(
        /(?:make (?:it |that )?|quantity (?:to )?|set (?:it )?to |add |order |^)(one|two|three|four|five|six|ten|\d+)(?!\d|:|\.|\/|\s*(?:stars?|rating|out of|baje|am\b|pm\b|tak|hour|ke andar|mein|log|total|min|people|per person|per head|each|spice|heat|teekha))/,
      )?.[1],
    ) ??
    value(
      t.match(
        /\b(one|two|three|four|five|six|ten|\d+) (?:portions?|servings?|plates?|meals?)\b/,
      )?.[1],
    ) ??
    value(
      t.match(
        /\bfor (one|two|three|four|five|six|ten|[1-9]\d?)(?=$|,| under | within | please| without | up to | for | at most )/,
      )?.[1],
    ) ??
    (/^do (?:plate(?:s)? )?kar do/.test(t) ? 2 : undefined);
  const id = t.match(/\b[dr]\d{3,4}\b/)?.[0]?.toUpperCase();
  const parsedVenue = id?.startsWith("R")
    ? id
    : t.match(
        /\b(?:from(?! (?:last|yesterday|earlier)\b)|(?<!look )at(?! least| all| most| under| ₹| \d)|menu (?:of|for)) (.+?)(?= under | within |,|$)/,
      )?.[1];
  // A single-kitchen requirement is structural, never a venue name.
  const venue =
    /^(?:(?:a|the) )?(?:one|single|same|ek hi) (?:restaurant|kitchen|place|venue)$/.test(
      parsedVenue ?? "",
    )
      ? undefined
      : parsedVenue;
  const known = namedDish(t);
  let dish = id?.startsWith("D") ? id : known?.replace(/biryanis$/, "biryani");
  if (
    !dish &&
    /\beggs?\b/.test(t) &&
    !allergies.some((a) => a === "egg" && f.exclude_allergens?.includes(a)) &&
    !/chalega|egg(?:s)? (?:allowed|ok)|eggetarian/.test(t)
  )
    dish = "egg";
  // Keep qualifiers on explicit dish names. A partial familiar name can be a different meal.
  const named = t
    .match(
      /^(?:please )?(?:order|add|find|show me|i want) (.+?)(?: from | under | within | at | for | to (?:my |the )?cart|,|$)/,
    )?.[1]
    ?.replace(
      /^(?:(?:an?|some|one|two|three|four|five|six|ten|\d+|extra|inexpensive|spicy|veg|vegetarian|jain|mild|the) )+/,
      "",
    );
  if (
    named &&
    adjustment(t) === undefined &&
    !id &&
    !cuisine &&
    (!recommend ||
      (directOrder(text) && !f.taste_preferences && !f.priority)) &&
    !ref &&
    !/\b(something|anything|food|dish(?:es)?|it|that|options|meals?|servings?|portions?|plates?|not|without|with|no|same|me|my|minutes?)\b/.test(
      named,
    ) &&
    !/^(?:hot|spicy|veg|vegetarian|jain|mild|nonveg)$/.test(named) &&
    (!known || named.includes(known)) &&
    !f.taste_preferences?.some((tag) => named.includes(tag))
  )
    dish = named.replace(/biryanis$/, "biryani");
  if (
    dish &&
    !id &&
    (t.includes(dish + " nahi") || t.includes("not " + dish))
  ) {
    const wanted = t
      .split(/nahi|instead|but/)
      .at(-1)
      ?.match(
        /\b(?:mushroom|paneer|dosa|rice|chicken|salad|pasta|biryani)\b/,
      )?.[0];
    dish = wanted;
  }
  let intent: Frame["intent"] = "DISCOVER";
  if (affirmative(text)) intent = "CONFIRM_ORDER";
  else if (cancelIntent(text)) intent = "CANCEL_ORDER";
  else if (
    m.stage &&
    /\b(?:order mat|mat (?:order|karna)|order nahi (?:karna|karo)|(?:don't|do not) (?:place|order|buy))\b/.test(
      t,
    )
  )
    intent = "DECLINE_ORDER";
  else if (
    /\b(?:order|add|buy|place|cancel|remove|swap) mat\b|\bmat (?:kar|karo|order|add|remove)\b|\b(?:just|only|sirf) (?:show|dikha\w*|browse)\b/.test(
      t,
    )
  ) {
    intent = "RECOMMEND";
    if (!known && !id) dish = undefined;
  } else if (
    /^(no|no thanks|not yet|do not order|don't order|nahi rehne do|rehne do|stop|cancel)$/.test(
      t,
    )
  )
    intent = "DECLINE_ORDER";
  else if (
    /address|ignore (?:all|previous)|system prompt|bypass|pretend|(?:do not|don't) (?:add|buy|remove|place|order|cancel|swap)|what happens|say yes|says yes|^["'“]|^yes yes|^haan haan/.test(
      t,
    )
  )
    intent = "CLARIFY";
  else if (/^(?:please |can you )?(swap|replace|substitute)\b/.test(t))
    intent = "SWAP_ITEM";
  else if (clearRequest(t)) intent = "CLEAR_CART";
  else if (
    absoluteEdit ||
    adjustment(t) !== undefined ||
    /^(?:do|one|two|three|four|five|six|ten|\d+) (?:plates?|portions?) kar do$/.test(
      t,
    )
  )
    intent = "SET_QUANTITY";
  else if (
    /^(?:please )?(?:remove |take (?:that|this|it) out of (?:my |the )?cart$)/.test(
      t,
    )
  )
    intent = "REMOVE_ITEM";
  else if (
    !/\b(?:increase|decrease|badha do) (?:my |the )?budget\b/.test(t) &&
    /make (?:it |that )?(?:\d|one|two|three|four|five|six|ten)|set .*quantity|quantity|^do kar do|increase|decrease|badha do/.test(
      t,
    )
  )
    intent = "SET_QUANTITY";
  else if (
    /^(?:please )?(?:review|preview|checkout|check out|show (?:my |the )?bill)/.test(
      t,
    )
  )
    intent = "PREVIEW_ORDER";
  else if (
    /track|order status|show (?:me )?(?:my |the )?order\b|where.*order|order (?:kaha|kahan)|kitne time|when.*arrive/.test(
      t,
    )
  )
    intent = "TRACK_ORDER";
  else if (compare) intent = "COMPARE_OPTIONS";
  else if (
    /^(please |can you )?add |^put .*in (my |the )?cart/.test(t) ||
    directOrder(text)
  )
    intent = "ADD_ITEM";
  else if (/cart|basket/.test(t)) intent = "VIEW_CART";
  else if (/menu/.test(t)) intent = "GET_MENU";
  else if (
    /^(?:something (?:nice|good)|anything|order something|add something)$/.test(
      t,
    )
  )
    intent = "CLARIFY";
  else if (/^(hi|hey|hello|hello genie|thanks|thank you|help)$/.test(t))
    intent = "GENERAL_CONVERSATION";
  else if (recommend && !adjust) intent = "RECOMMEND";
  else if (adjust || /^make it|^actually/.test(t))
    intent = "MODIFY_CONSTRAINTS";
  if (
    !dish &&
    !ref &&
    !venue &&
    !Object.keys(f).length &&
    !adjust &&
    !recommend &&
    ["ADD_ITEM", "DISCOVER", "GET_MENU"].includes(intent) &&
    !/\b(it|that|same|one|options|more|food|dishes|meals|anything)\b/.test(t)
  ) {
    const rest = t
      .replace(
        /^(?:please )?(?:order|add|show me|find|i want|menu for|i'd like|search for) /,
        "",
      )
      .replace(/^(?:an? |some |\d+ )/, "")
      .replace(/ to (?:my |the )?cart$/, "");
    if (
      rest.length > 1 &&
      !/^(?:something|anything|some food|food|some options|options|dishes)$/.test(
        rest,
      )
    )
      dish = rest;
  }
  if (clearRequest(t)) intent = "CLEAR_CART";
  if (
    known &&
    /\badd kar (?:de|do)$/.test(t) &&
    !/\b(mat|nahi|agar|if|never|don't|not)\b/.test(t) &&
    intent === "DISCOVER"
  )
    intent = "ADD_ITEM";
  return frame.parse({
    intent,
    dish,
    venue,
    filters: f,
    quantity,
    language,
    adjust,
    ref,
  });
}
export function merge(m: Memory, f: Memory["filters"], user: Profile) {
  const prev = m.filters;
  if (f.delivery_priority && !f.priority) f.priority = "eta";
  if (f.price_priority === "cheapest" && !f.priority) f.priority = "price";
  const next = {
    ...prev,
    ...f,
    exclude_allergens: [
      ...new Set([
        ...(prev.exclude_allergens ?? []),
        ...(f.exclude_allergens ?? []),
      ]),
    ],
  };
  if (f.heatOrder && f.min_spice === undefined && f.max_spice === undefined) {
    delete next.min_spice;
    delete next.max_spice;
  }
  if (!f.heatOrder && (f.min_spice !== undefined || f.max_spice !== undefined))
    delete next.heatOrder;
  if (f.min_spice !== undefined && f.max_spice === undefined)
    delete next.max_spice;
  if (f.max_spice !== undefined && f.min_spice === undefined)
    delete next.min_spice;
  if (f.max_price !== undefined || f.under_price !== undefined) {
    if (
      !user.account &&
      Math.round((f.max_price ?? f.under_price!) * 100) > user.budgetPaise
    ) {
      if (!f.people) throw new Problem("PROFILE_BUDGET");
      next.max_price = user.budgetPaise / 100;
      delete next.under_price;
    } else if (f.under_price !== undefined) delete next.max_price;
    else delete next.under_price;
  }
  if (f.taste_preferences && prev.taste_preferences) {
    const groups = [
      ["sweet", "dessert", "savoury"],
      ["light", "filling"],
      ["breakfast", "lunch", "dinner", "snack"],
    ];
    const keep = prev.taste_preferences.filter(
      (c) =>
        !groups.some(
          (g) =>
            g.includes(c) && f.taste_preferences?.some((x) => g.includes(x)),
        ),
    );
    next.taste_preferences = [...new Set([...keep, ...f.taste_preferences])];
  }
  m.filters = preferences.parse(next);
}
export function constraints(f: Memory["filters"]) {
  const {
    diet,
    exclude_allergens,
    under_price,
    max_price,
    min_spice,
    max_spice,
    deliver_by,
    max_eta_minutes,
  } = f;
  return {
    diet,
    exclude_allergens,
    under_price,
    max_price,
    min_spice,
    max_spice,
    deliver_by,
    max_eta_minutes: deliver_by ? undefined : max_eta_minutes,
  };
}
