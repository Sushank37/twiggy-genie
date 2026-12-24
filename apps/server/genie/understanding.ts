import { spokenNumbers } from "./numbers";
import { foodWords } from "./phrases";
import { normalize } from "@twiggy/contracts";
import type { Category, Memory } from "./state";

export function canonicalText(text: string) {
  return spokenNumbers(
    foodWords(normalize(text))
      .replace(/जल्दी/g, " jaldi ")
      .replace(/नहीं|नही/g, " nahi ")
      .replace(/चाहिए|चाहिये/g, " chahiye ")
      .replace(/बस/g, " bas ")
      .replace(/सस्त[ाी]/g, " sasta ")
      .replace(/समय सीमा/g, " time limit ")
      .replace(/हटा दो/g, " hata do ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\b(?:nahin|nhi)\b/g, "nahi")
      .replace(
        /^(?:(?:bhai|yaar) )?ek kaa?m kar(?:na)? (?=[a-z].*\b(?:add|dikha|bata|suggest|clear|hata)\b)/,
        "",
      )
      .replace(/\bek\s*(?:adam|dam|dum)\b/g, "ekdam")
      .replace(/\bbahut (?:jyada|zyada)\b/g, "bahut")
      .replace(/\b(?:chahie|chaiye)\b/g, "chahiye")
      .replace(/\bbus (?=(?:cheap|sasta|jaldi|price))/g, "bas ")
      .replace(/\bisase\b/g, "isse")
      .replace(
        /\bprofile mil\b(?=.*\b(?:spicy|teekha|dessert|sweet|meetha)\b)/g,
        "proper meal",
      )
      .replace(/[.!?।]+$/, ""),
  )
    .replace(/\bisse (?:bhi |thoda )+sasta\b/g, "isse sasta")
    .replace(
      /\b(paneer|chicken|mushroom|rice|dosa) (?:wale |wali )?ki jagah\b/g,
      "$1 nahi",
    )
    .replace(/’/g, "'")
    .replace(/[.!?]+$/, "")
    .replace(/\bdelivey\b/g, "delivery")
    .replace(/\bcomparision\b/g, "comparison")
    .replace(/\bt(?:h?ee|i)kh?[ai]+\b|\btheeka\b/g, "teekha")
    .replace(/\bm(?:ee|i)t+h?a+\b/g, "meetha")
    .replace(/\bac+h+a\b/g, "acha")
    .replace(/\bkuchh+\b/g, "kuch")
    .replace(/\bchaiye\b/g, "chahiye")
    .replace(/\b(nahee|nahin|nhi)\b/g, "nahi");
}
const tastes: [Category, RegExp][] = [
  [
    "sweet",
    /\b(sweet(?:s| tooth)?|meetha|meethi|mithai|mithaas|mithas|sugary)\b/,
  ],
  ["dessert", /\bdesserts?\b/],
  ["savoury", /\b(savou?ry|namkeen)\b/],
  ["light", /\b(light|halka|halki)\b/],
  [
    "filling",
    /\b(hearty|substantial|satiating|filling|heavy|bahut bhookh?|bhar pet|pet bhar\w*)\b/,
  ],
  ["snack", /\b(snacks?|nibble)\b/],
  ["breakfast", /\b(breakfast|nashta)\b/],
  ["lunch", /\blunch\b/],
  ["dinner", /\bdinner\b/],
  ["healthy", /\b(healthy|healthier)\b/],
  ["comfort", /\bcomfort(?:ing)?\b/],
];
// Consume scoped phrases before interpreting the remaining positive mentions.
function spiceRange(input: string) {
  let min: number | undefined, max: number | undefined;
  const cap = (v: number) => {
    max = Math.min(max ?? 5, v);
  };
  const floor = (v: number) => {
    min = Math.max(min ?? 0, v);
  };
  const t = input
    .replace(/\bnothing (?:spicy|hot|teekha)\b/g, "no heat")
    .replace(/\b(?:tone|turn|simmer) down (?:the )?(?:spice|heat)\b/g, "mild")
    .replace(/\bcap (?:the )?(?:spice|heat) at ([0-5])\b/g, "max heat $1")
    .replace(/\b(?:spice|heat) (?:at most|max) ([0-5])\b/g, "max heat $1")
    .replace(/\bspice house\b/g, "")
    .replace(/\b(?:spicy|hot|teekha|spices?|heat)\b/g, "heat")
    .replace(/\b([0-5])(?:\/5)? heat\b/g, "heat $1")
    .replace(
      /\b(?:max(?:imum)?|at most|up to|min(?:imum)?|at least|exactly)?\s*heat(?: level)?\s*(?:of |at |is )?([0-5])(?:\/5)?\b/g,
      (s, n) => {
        if (!/max|at most|up to/.test(s)) floor(+n);
        if (!/min|at least/.test(s)) cap(+n);
        return " ";
      },
    )
    .replace(
      /\b(?:(?:not|nothing) (?:so |very |too |that |overly )|less |kam |thoda (?:sa )?|halka (?:sa )?|(?:zyada|bahut) nahi )heat\b|\b(?:zyada|bahut) heat (?:mat|nahi)\b|\b(mild|milder|gentle)\b/g,
      () => {
        cap(2);
        return " ";
      },
    )
    .replace(
      /\b(?:not|no|without|avoid|zero|don't|do not|nahi|mat)(?: (?:want|like|any|something|anything|it|a|the|too|bilkul|very|much|make|please|serve|me|give|really|prefer|eat|get|dena|karo|super|extra|more|heavy|on|that|so|to|be|food|dish|itself|zyada)){0,8} heat\b|\bheat (?:(?:bilkul(?: bhi)?|zyada|chahiye|mujhe|pasand) )?(?:nahi|mat|free)\b|\b(?:ye|yeh|these|too|too much) (?:sab |are |all |bahut |too )*heat\b/g,
      () => {
        cap(0);
        return " ";
      },
    )
    .replace(/\bmedium(?: heat)?\b/g, () => {
      floor(2);
      cap(3);
      return " ";
    })
    .replace(/\b(?:extra|very|super|bahut|ekdam|really) heat\b/g, () => {
      floor(5);
      return " ";
    });
  if (/\bheat\b/.test(t)) floor(4);
  return { min, max, conflict: (min ?? 0) > (max ?? 5) };
}
export function noRush(t: string) {
  return /\b(jaldi ki zar(?:u|oo)rat nahi|speed (?:is )?less important|no rush|time ka tension nahi|take your time|jaldi nahi|jaldi (?:bhi )?nahi|(?:not|no need to be) (?:in a hurry|fast|quick)|(?:doesn't|does not) matter how long|delivery time (?:doesn't|does not) matter)\b/.test(
    t,
  );
}
export function understand(text: string, m: Memory) {
  const t = canonicalText(text);
  // The public "hi" locale includes mixed Romanized Hindi. Food words
  // in English are weak evidence compared with Hindi grammar.
  const language =
    /[\u0900-\u097f]|\b(?:sau|tak|hazaar|rupaye)\b/iu.test(text) ||
    /\b(mujh[ae]y?|muje|mer[aei]|bhai+|ya+r|kuc+h+|chah+i?y?e+|chaiye|krdo|kro|batao|btao|sa[u]|rupaye|khaana|karna|khaun|dijiye|dikhana|mil sakta|ke liye|ka tension|waala|wala|aur|abhi|aaj|jaldi|mera|meri|pasand|bhook|sab|kardo|thoda|bahut|ekdam|bhai|kuch|hai|hain|mein|ke andar|nahi|rehne|teekha|dikha\w*|kar do|haan|moongfali|sasta|badha|kam|aayega|jaldi|meetha|apne|bata\w*|chahiye|karo|tujhe|yaar|maine|bola|pehle|wahi|phir|tu|khana|samjha|paise|zyada|bas|koi|isse|yaad|alag|pet|bharna|samajh|bilkul)\b/.test(
      t,
    )
      ? "hi"
      : /\b(i|please|want|recommend|suggest|food|faster|cheaper|sweet|spicy|something|delivery|dessert|you|which|no|without)\b/.test(
            t,
          )
        ? "en"
        : m.language;
  const f: Memory["filters"] = {};
  const subject = t
    .replace(
      /\b(?:sweet|spice) (?:corner|kitchen|junction|express|point|cafe|house|co|hub|darbar)\b/g,
      "",
    )
    .split(/\b(?:from|menu for|menu of)\b/)[0];
  const requested = tastes
    .filter(([, r]) =>
      r.test(subject.replace(/\bhalka (?:sa )?(?:teekha|spicy)\b/g, "mild")),
    )
    .map(([v]) => v);
  if (
    /\b(?:no|not|avoid|without) (?:a |any )?(sweet|meetha|desserts?)\b|\b(?:sweet|meetha|dessert) (?:nahi|ke alawa|ke ilawa)\b/.test(
      subject,
    )
  ) {
    for (const k of ["sweet", "dessert"] as const)
      if (requested.includes(k)) requested.splice(requested.indexOf(k), 1);
    requested.push("savoury");
  }
  if (requested.length) f.taste_preferences = [...new Set(requested)];
  const spice = spiceRange(
    subject
      .replace(
        /\b(?:spicy|teekha) (?:bola tha )?(?:par|but) (?:itna bhi nahi|not that much)\b/g,
        "mild",
      )
      .replace(/\b(?:i like|usually) spicy (?:food )?but (?:today )?/g, ""),
  );
  const peak =
    /\b(?:spiciest|hottest|max(?:imum)? (?:spice|heat)|(?:sabse|ekdam|extremely|full) (?:teekha|spicy)|bahut teekha|aankh\w* se aa?nsu|tears? in my eyes)\b/.test(
      subject,
    );
  if (
    peak &&
    spice.max === undefined &&
    !/\b(?:not|no|don't want|avoid) (?:the )?(?:spiciest|hottest|max)/.test(
      subject,
    )
  )
    f.heatOrder = "highest";
  if (/\b(?:least spicy|least heat|mildest|sabse kam teekha)\b/.test(subject))
    f.heatOrder = "lowest";
  if (
    spice.min !== undefined &&
    (!f.heatOrder || /\b(?:minimum|at least|exactly|[0-5]\/5)\b/.test(subject))
  )
    f.min_spice = spice.min;
  if (spice.max !== undefined) f.max_spice = spice.max;
  const dissatisfaction =
    !!m.choices.length &&
    !/\b(?:not|nothing) too spicy\b/.test(t) &&
    /\b(maine|bola tha|i (?:said|asked|wanted|meant)|misunderstood|samjha nahi|arey nahi|nahi bhai|not what i|yeh? (?:sab |nahi)|too spicy|too expensive|budget ke bahar|same (?:results|nahi)|phir (?:se )?wahi|kuch (?:alag|aur)|different|something else|wrong|actually)\b/.test(
      t,
    );
  const recall = /\b(yaad|kya bola|what did i (?:say|ask)|remember my)\b/.test(
    t,
  );
  const correction = dissatisfaction && !recall;
  const noCompare =
    /\b(?:no|without|don't|do not|mat|not|bina)(?: want| a| any| to)?(?: a)? compar\w*|compar\w* (?:mat|nahi)\b/.test(
      t,
    );
  const compare =
    !noCompare &&
    /\b(compare|comparison|versus|vs|which (?:one |of (?:these|them) )?(?:is |are )?(?:faster|cheaper|better|milder|spicier))\b/.test(
      t,
    );
  const cheapest =
    /\b(cheap\w*|lowest[- ]priced?|least expensive|budget (?:bahut )?kam|tight budget|inexpensive|sasta|sasti|less expensive|affordable|budget ke bahar|too expensive)\b/.test(
      t,
    );
  const fast =
    !noRush(t) &&
    /\b(fast(?:er|est)?|quick(?:er|est|ly)?|soon(?:er|est)?|jaldi|asap|in a hurry|sabse pehle|shortest eta|speed (?:matters|first)|earliest)\b/.test(
      t,
    );
  const flexible =
    /\b(?:budget|paise|price|cost|money|paisa)\b.{0,25}\b(?:nahi|doesn't matter|does not matter|no object|flexible|no issue|isn't an issue|not important)\b|\b(?:no|without) budget (?:preference|worries|limit)\b/.test(
      t,
    );
  if (fast) {
    f.delivery_priority = "fastest";
    f.priority = "eta";
  }
  if (cheapest) {
    f.price_priority = "cheapest";
    f.priority = fast ? "eta" : "price";
  }
  if (flexible && !(cheapest && noRush(t))) {
    f.price_priority = "low_importance";
    if (m.filters.priority === "price" && !fast)
      f.priority = m.filters.delivery_priority ? "eta" : "rating";
  }
  if (/\b(top rated|highest rated|best rated)\b/.test(t)) f.priority = "rating";
  if (/\bbest value\b/.test(t) && !fast && !cheapest) f.priority = "value";
  const relative =
    !!m.choices.length || /\b(swap|replace|substitute)\b/.test(t);
  const adjust =
    compare || !relative
      ? undefined
      : /\b(?:less spicy|milder|kam teekha)\b/.test(t)
        ? "milder"
        : /\b(?:cheaper|isse sasta|less expensive)\b/.test(t)
          ? "cheaper"
          : /\b(?:faster|quicker|isse jaldi|sooner)\b/.test(t)
            ? "faster"
            : undefined;
  if (/\b(?:best rated|highest rated|top rated)\b/.test(t))
    f.priority = "rating";
  const recommend =
    !!f.heatOrder ||
    noCompare ||
    correction ||
    recall ||
    !!requested.length ||
    fast ||
    flexible ||
    cheapest ||
    /\b(recommend\w*|suggest\w*|best|better|tasty|acha|decide|bata\w*|kuch|chahiye|apne|restaurant koi bhi|bas|surprise me|dikha\w*|jo tujhe|kaisa bhi)\b/.test(
      t,
    );
  return {
    t,
    language,
    f,
    adjust,
    noCompare,
    compare,
    correction,
    recall,
    recommend,
    conflict:
      spice.conflict ||
      (requested.includes("savoury") &&
        requested.some((c) => c === "sweet" || c === "dessert")),
  };
}
