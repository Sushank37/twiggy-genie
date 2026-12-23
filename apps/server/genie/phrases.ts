import type { Memory } from "./state";
// Normalize food vocabulary, never translate a fuzzy affirmative or mutation.
export function foodWords(text: string) {
  return text
    .replace(
      /गेहूँ|गेहूं|गेहू|ग्लूटेन|सोया|सोय|बादाम|काजू|अखरोट|अंडे|मूँगफली|डेयरी|एलर्जी|एलर्जिक|और|जैन|ज़्यादा|ज्यादा|है|कम|लोगों|लोग|के अंदर|से अधिक नहीं|नॉनवेज|वेज|रुपये|रुपए|रुपया|प्लेट|मिनट|ऑर्डर|मत|करना|करो|दिखाओ|सुझाओ/g,
      (word) =>
        (
          ({
            गेहूँ: "wheat",
            गेहूं: "wheat",
            गेहू: "wheat",
            ग्लूटेन: "gluten",
            सोया: "soy",
            सोय: "soy",
            बादाम: "almond",
            काजू: "cashew",
            अखरोट: "walnut",
            अंडे: "eggs",
            मूँगफली: "peanut",
            डेयरी: "dairy",
            एलर्जी: "allergy",
            एलर्जिक: "allergic",
            और: "aur",
            जैन: "jain",
            ज़्यादा: "zyada",
            ज्यादा: "zyada",
            है: "hai",
            कम: "kam",
            लोगों: "logo",
            लोग: "log",
            "के अंदर": "ke andar",
            "से अधिक नहीं": "se zyada nahi",
            नॉनवेज: "nonveg",
            वेज: "veg",
            रुपये: "rupees",
            रुपए: "rupees",
            रुपया: "rupees",
            प्लेट: "plate",
            मिनट: "minute",
            ऑर्डर: "order",
            मत: "mat",
            करना: "karna",
            करो: "karo",
            दिखाओ: "dikhao",
            सुझाओ: "suggest",
          }) as Record<string, string>
        )[word],
    )
    .replace(
      /मुझे|चाहिए|खाना|कुछ|शाकाहारी|तीखा|नहीं|मीठ[ाी]|मिठाई|जल्दी|चावल|मिर्च|शाम|सिर्फ|बिल्कुल|दूध|अंडा|बिना|नाश्ता|मूंगफली|सस्ता/g,
      (word) =>
        (
          ({
            मुझे: "mujhe",
            चाहिए: "chahiye",
            खाना: "khana",
            कुछ: "kuch",
            शाकाहारी: "vegetarian",
            तीखा: "teekha",
            नहीं: "nahi",
            मीठा: "meetha",
            मीठी: "meethi",
            मिठाई: "mithai",
            जल्दी: "jaldi",
            चावल: "rice",
            मिर्च: "teekha",
            शाम: "shaam",
            सिर्फ: "sirf",
            बिल्कुल: "bilkul",
            दूध: "milk",
            अंडा: "egg",
            बिना: "bina",
            नाश्ता: "nashta",
            मूंगफली: "peanut",
            सस्ता: "sasta",
          }) as Record<string, string>
        )[word],
    )
    .replace(/\b(mirch|mirchi|teekhi)\b/g, "teekha")
    .replace(/\b(doodh|dudh)\b/g, "milk")
    .replace(/\b(anda|ande|anday)\b/g, "egg")
    .replace(/\b(chawal|chaawal)\b/g, "rice")
    .replace(/\b(biriyani|biryanee|biryaani|briyani)\b/g, "biryani")
    .replace(/\b(dosai|dosaa)\b/g, "dosa")
    .replace(/\b(idly|idlis)\b/g, "idli")
    .replace(/\b(paneeer|panir|panneer)\b/g, "paneer")
    .replace(/\b(masalla|masaala)\b/g, "masala")
    .replace(/\b(chiken|chikn)\b/g, "chicken")
    .replace(/\b(gulabjamun|gulaab jamun)\b/g, "gulab jamun")
    .replace(/\bras malai\b/g, "rasmalai")
    .replace(/\b(?:raat ka khana|raat ko khana)\b/g, "dinner")
    .replace(/\b(less oil|kam tel)\b/g, "less oily")
    .replace(/\b(?:very little|halka sa|thodi kam) teekha\b/g, "kam teekha")
    .replace(/\b(gluten|dairy|egg|soy|peanut) free\b/g, "without $1");
}
const words: Record<string, number> = {
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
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
};
export const amount = (s: string) => words[s] ?? Number(s);
const numeral = "(\\d+|" + Object.keys(words).join("|") + ")";
export function groupSize(t: string) {
  const party =
    t.match(new RegExp("\\b(?:hum|we are|there are) " + numeral + "\\b")) ??
    t.match(
      new RegExp(
        "\\b" +
          numeral +
          " (?:log(?:o|on)?|diners|friends|guests|people|persons?|of us)\\b",
      ),
    );
  if (party) return amount(party[1]);
  const shares = Array.from(
    t.matchAll(
      new RegExp(
        "\\b" + numeral + " (?:for (?:me|my |a |our )|mere liye|dost ke liye)",
        "g",
      ),
    ),
  );
  return shares.length > 1
    ? shares.reduce((sum, x) => sum + amount(x[1]), 0)
    : undefined;
}
export function adjustment(t: string) {
  t = t.replace(/, please$/, " please");
  if (
    /^(?:please )?(?:add )?another(?: one)? (?:of (?:those|these|the same)|like that)(?: please)?$/.test(
      t,
    )
  )
    return 1;
  const off = t.match(
    new RegExp("^(?:please )?take " + numeral + " off (?:the |my )?quantity$"),
  );
  if (off) return -amount(off[1]);
  const fewer = t.match(
    new RegExp(
      "^" +
        numeral +
        " (?:plates? |portions? )?(?:kam|less|fewer)(?: kar do)?$",
    ),
  );
  if (fewer) return -amount(fewer[1]);
  const inc = t.match(
    new RegExp(
      "^(?:please )?(?:add |increase (?:it |the quantity )?by )?" +
        numeral +
        " (?:plates? |portions? )?(?:more|aur)(?: of (?:that|it|those|these|the same)| add karo| add kar do| kar do)?(?: please)?$",
    ),
  );
  if (inc) return amount(inc[1]);
  const by = t.match(
    new RegExp(
      "^(?:please )?(add|increase|decrease|reduce)(?: it| the quantity)? by " +
        numeral +
        "$",
    ),
  );
  if (by) return amount(by[2]) * (/decrease|reduce/.test(by[1]) ? -1 : 1);
}
export function requestContext(t: string, m: Memory) {
  const selected = m.choices.find((x) => x.dish_id === m.selected);
  const one = selected ?? (m.choices.length === 1 ? m.choices[0] : undefined);
  const earlier =
    /\b(earlier|previous|original) (?:pick|choice|selection)\b/.test(t);
  const samePlace =
    /\b(?:same (?:place|restaurant|outlet)|usi restaurant|restaurant change mat)\b/.test(
      t,
    );
  const different = /\b(?:alag|else|different|something similar)\b/.test(t);
  const smaller =
    /\b(?:chota|chhota|smaller|small|regular)(?: size| portion| wala)?\b/.test(
      t,
    );
  const variant = smaller
    ? "regular"
    : (t.match(/\b(large|combo|special)\b/i)?.[0] as Memory["variant"]);
  const unknown =
    /\b(?:oil|oily|calories|protein|macros|grams|full wala|half|full portion|nutrition)\b/.test(
      t,
    );
  return { one, earlier, samePlace, different, variant, unknown };
}

// A full utterance can propose a clear. A separate, unqualified reply must authorize it.
export function clearRequest(t: string) {
  const request = t
    .replace(/^(?:(?:could|can|would) you |please |kindly )+/, "")
    .replace(/,? please$/, "")
    .replace(
      /^(?:(?:actually|bhai|yaar|abhi ke liye|rehne de|chhod|nahi chahiye mujhe|(?:ek|1) kaa?m kar) *,? +)+/,
      "",
    );
  if (
    /^(?:sab(?: kuch)? (?:hata+|nika+l|remove|clear)(?: kar)?(?: de| do)?|cart kha+li kar)$/.test(
      request,
    )
  )
    return true;
  return (
    /^(?:(?:start (?:over|again) with (?:an? )?)?(?:empty|clear|reset|wipe)(?: out)? (?:(?:my|the|this|entire|whole|shopping|personal) )*(?:cart|basket)(?: completely)?|(?:remove|discard|delete|take) (?:everything|all(?: the)?(?: items| dishes)?|every item)(?: (?:from|in|out of) (?:my |the )?(?:basket|cart))?)$/.test(
      request,
    ) ||
    /^(?:(?:(?:mera|poora|pura|mere) )*(?:cart|basket) kha+li (?:kar do|karo|karna)|(?:(?:cart|basket) se )?sab(?: kuch)? (?:hata+|nika+l) (?:do|dena)|mujhe kuch bhi nahi chahiye)$/.test(
      request,
    )
  );
}
export function clearReply(t: string) {
  return /^(?:yes|haan|हाँ|हां|confirm|confirm clearing cart|(?:yes,? )?clear (?:it|my cart|the cart|everything)|(?:haan,? )?hata do)(?: please)?$/.test(
    t,
  );
}
export function hypothetical(t: string) {
  return /\b(?:should (?:i|we)|i (?:might|may)|what (?:would|if)|how much (?:would|if)|if (?:i|we)|just checking|karna chahiye|karne se kitna|liya to kitna|can i get|could i get)\b/.test(
    t,
  );
}
export function deliveryText(t: string) {
  // A break length by itself says nothing about when the food must arrive.
  return t.replace(
    /\b(?:\d+|ten|fifteen|twenty|thirty|forty|sixty)[ -](?:mins?|minutes?|hours?)[ -]break\b/g,
    "break",
  );
}
