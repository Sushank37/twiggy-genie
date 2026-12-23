import { family } from "./food";
import type { Memory } from "./state";
import type { Frame } from "./intent";
const remember = (a: string[], v: string, n = 30) =>
  [...new Set([...a, v])].slice(-n);
export function rejection(t: string, m: Memory, local: Frame) {
  const named = m.choices
    .filter((c) => t.includes(family(c.name)))
    .sort((a, b) => family(b.name).length - family(a.name).length)[0];
  const directRefusal =
    named &&
    ["no ", "not ", "avoid ", "skip "].some((prefix) =>
      t.includes(prefix + family(named.name)),
    );
  if (
    !m.choices.length ||
    (!directRefusal &&
      !/\b(no more|don't want|do not want|don't like|do not like|dislike|hate|not this|not that|no thanks to|nahi|skip|reject|different size|different portion|another size|instead of|tired of|not another|anything but|no more of)\b/.test(
        t,
      ))
  )
    return false;
  const id = m.choices.find((c) => t.includes(c.dish_id.toLowerCase()));
  const venue = m.choices.find((c) => t.includes(c.restaurant.toLowerCase()));
  const d = id ?? venue ?? named ?? m.choices[(local.ref ?? 1) - 1];
  if (
    !d ||
    /comparison|budget|paise|teekha|spicy|allerg/.test(t) ||
    local.filters?.exclude_allergens?.length
  )
    return false;
  const key = family(d.name);
  if (venue || /restaurant|place|outlet/.test(t))
    m.rejectedVenues = remember(m.rejectedVenues, d.restaurant_id, 20);
  else if (/size|portion|regular|large|combo|special/.test(t)) {
    const size =
      t.match(/\b(regular|large|combo|special)\b/)?.[0] ??
      d.name.toLowerCase().match(/\((\w+)\)$/)?.[1] ??
      "plain";
    m.rejectedSizes = remember(m.rejectedSizes, key + "|" + size, 12);
    m.rejectedFamilies = m.rejectedFamilies.filter((v) => v !== key);
    local.dish = key;
    return true;
  } else if (id || local.ref || /this item|this one|that one/.test(t))
    m.rejected = remember(m.rejected, d.dish_id);
  else if (named || /this dish|same dish/.test(t))
    m.rejectedFamilies = remember(m.rejectedFamilies, key);
  else return false;
  delete local.dish;
  return true;
}
export function rejected(
  m: Memory,
  d: { name: string; dish_id: string; restaurant_id: string },
) {
  const key = family(d.name);
  return (
    m.rejected.includes(d.dish_id) ||
    m.rejectedFamilies.includes(key) ||
    m.rejectedVenues.includes(d.restaurant_id) ||
    m.rejectedSizes.includes(
      key + "|" + (d.name.toLowerCase().match(/\((\w+)\)$/)?.[1] ?? "plain"),
    )
  );
}

/** A new set is chat-scoped. Explicit item, venue and size refusals stay specific. */
export function rejectGroup(t: string, m: Memory) {
  if (
    !m.choices.length ||
    /\b(?:add|quantity|order|cart|size|portion|price|faster|cheaper|budget|allerg\w*|d\d{4})\b/.test(
      t,
    )
  )
    return false;
  const refusal = /\b(?:nahi|mat|don't want|not|skip|avoid|reject|no)\b/.test(
    t,
  );
  if (refusal) {
    const cuisine = m.choices.find((c) => t.includes(c.cuisine.toLowerCase()));
    if (cuisine || /\b(?:this|ye) cuisine\b/.test(t)) {
      const target = cuisine ?? m.choices[0];
      m.rejectedCuisines = remember(
        m.rejectedCuisines ?? [],
        target.cuisine.toLowerCase(),
      );
      delete m.filters.cuisine;
      return true;
    }
    if (/\b(?:sweet|meetha|dessert)\b/.test(t) && !/spicy|teekha/.test(t)) {
      m.filters.taste_preferences = ["savoury"];
      return true;
    }
  }
  if (
    m.choices.some(
      (c) =>
        t.includes(family(c.name)) || t.includes(c.restaurant.toLowerCase()),
    )
  )
    return false;
  if (
    !/\b(?:yeh? sab (?:nahi|hata\w*)|yeh? nahi(?: chahiye)?|kuch (?:aur|alag)|something different|none of these|different (?:options|picks)|same same mat|not these|skip (?:them|these)|reject (?:all|these))\b/.test(
      t,
    ) ||
    /\b(?:restaurant|place|outlet|first|second|one|this dish|same restaurant|instead of|aur (?:spicy|teekha))\b/.test(
      t,
    )
  )
    return false;
  for (const c of m.choices)
    m.rejectedFamilies = remember(m.rejectedFamilies, family(c.name));
  return true;
}
