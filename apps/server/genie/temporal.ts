import { clock, localTime, minute, timeLabel } from "@twiggy/contracts";
import { z } from "zod";
import { canonicalText, noRush } from "./understanding";

export const timingState = z.object({
  reference: z.number(),
  meal: z.string().optional(),
  occasion: z.string().optional(),
  future: z.string().optional(),
  pending: z.string().optional(),
  event: z.number().optional(),
  strict: z.boolean().optional(),
  buffer: z.number().optional(),
  approximate: z.boolean().optional(),
  target: z.number().optional(),
  urgent: z.boolean().optional(),
});
type Timing = z.infer<typeof timingState>;
const occasions: [string, RegExp][] = [
  ["study", /\b(exam|study|padh)\w*/],
  ["college", /\bcollege\b/],
  ["movie", /\b(movie|film|munch)\b/],
  ["match", /\b(match (?:dekh\w*|start|snack\w*)|cricket|sports)\b/],
  ["birthday", /\bbirthday\b/],
  ["family", /\bfamily\b/],
  ["friends", /\b(friends|share karne|sharing|shareable|dost)\b/],
  ["date night", /\bdate night\b/],
  ["travel", /\b(train|flight|bus)\b/],
  ["class", /\bclass\b/],
  ["meeting", /\bmeeting\b/],
  ["break", /\b(break|office|after work)\b/],
];
const meals: [string, RegExp][] = [
  ["dessert", /\b(?:dessert|sweet) after dinner\b/],
  ["breakfast", /\b(breakfast|naa?shta|morning|subah)\b/],
  ["brunch", /\bbrunch\b/],
  ["lunch", /\b(lunch|dopahar)\b/],
  ["snack", /\b(snacks?|evening|shaam|quick bite)\b/],
  ["dinner", /\b(dinner|tonight)\b/],
  ["late night", /\b(raat|late night|midnight)\b/],
];
const hindi: Record<string, string> = {
  आधा: "aadha",
  घंटा: "ghanta",
  डेढ़: "dedh",
  डेढ़: "dedh",
  पौने: "paune",
  सवा: "sawa",
  पंद्रह: "15",
  पन्द्रह: "15",
  बजे: "baje",
  पहले: "pehle",
  तक: "tak",
  रात: "raat",
  सुबह: "subah",
  नाश्ता: "nashta",
  मिनट: "minute",
  शाम: "shaam",
  जल्दी: "jaldi",
  दोपहर: "dopahar",
  कल: "kal",
};
const hours: Record<string, number> = {
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
  chhe: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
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
  eleven: 11,
  twelve: 12,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पाँच: 5,
  छह: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
};
import { deliveryText } from "./phrases";
function timeWords(raw: string) {
  return canonicalText(
    raw
      .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 2406))
      .replace(/[\u0900-\u097f]+/g, (w) => hindi[w] ?? w)
      .replace(/[,?!]/g, " "),
  )
    .replace(/\b([ap])\.m\.?/g, "$1m")
    .replace(/\bpand?ra?h?\b/g, "15")
    .replace(/\b(?:half (?:an? )?hour|aa?dha ghant[ae])\b/g, "30 minutes")
    .replace(/\b(?:dedh|derh) ghant[ae]\b/g, "90 minutes")
    .replace(/\b(?:dedh|derh)(?= baje)/g, "1:30")
    .replace(/(\S+)(?= (?:baje|[ap]m|hours?|ghant[ae])\b)/g, (w) =>
      String(hours[w] ?? w),
    )
    .replace(
      /\b(sawa|paune|pauney|saadhe) (\S+)/g,
      (_, part: string, w: string) => {
        const n = hours[w] ?? Number(w);
        return part.startsWith("paun")
          ? ((n + 10) % 12) + 1 + ":45"
          : n + (part === "sawa" ? ":15" : ":30");
      },
    )
    .replace(
      /\b(?:abhi|now|it is|it's) \d{1,2}:\d{2}(?: ?[ap]m)? (?:hai |and |aur )+/g,
      "",
    );
}
export function interpretTime(
  raw: string,
  prev?: Timing,
  deadline?: string,
  now = clock.now(),
) {
  const local = localTime(now);
  let t = deliveryText(timeWords(raw)).trim();
  const answering =
    prev?.pending &&
    /^(?:yes |haan )?(?:am|pm|morning|evening|subah|shaam)$/.test(t.trim());
  if (answering) t = prev!.pending + " " + t;
  const meal = meals.find(([, re]) => re.test(t))?.[0];
  const occasion = occasions.find(([, re]) => re.test(t))?.[0];
  const changedMeal = !!meal && meal !== prev?.meal;
  const future = t.match(
    /\b(tomorrow|kal|next weekend|this weekend|later tonight|later today|collect later|pickup later|schedule delivery|schedule for)\b/,
  )?.[0];
  // A softer speed preference alone never revokes an arrival constraint.
  const keep =
    /\b(?:don't|do not|mat|never|keep|still|retain|must|hata(?:na)? nahi|nahi hata|nahi remove|remove nahi|no later|by \d|within \d)\b/.test(
      t,
    );
  const clear =
    !keep &&
    (/\b(?:no (?:delivery )?deadline|no time limit|time ka tension nahi|(?:remove|clear|drop|forget|lift) (?:my |the |that )?(?:delivery )?(?:deadline|time (?:limit|restriction))|(?:time (?:restriction|limit)|deadline) (?:hata|remove)|(?:delivery )?time (?:doesn't|does not) matter|kitna bhi (?:time|samay) lage chalega|late (?:aaye (?:toh? |bhi )*|bhi )?chaleg[ai]|ab jaldi ki zar(?:u|oo)rat nahi)\b/.test(
      t,
    ) ||
      (/\bjaldi (?:bhi )?nahi\b/.test(t) &&
        /\b(?:bas|only|just) (?:cheap\w*|price|sast[ai]|lowest price)\b/.test(
          t,
        )));
  const calm = clear || noRush(t);
  const urgent =
    !calm &&
    /\b(in a hurry|in a rush|time kam|abhi ke abhi|jaldi|asap)\b/.test(t);
  const timing: Timing = {
    ...prev,
    reference: now,
    meal: meal ?? prev?.meal,
    occasion: occasion ?? (changedMeal ? undefined : prev?.occasion),
    future:
      future ??
      (changedMeal || /\b(now|abhi|today|aaj)\b/.test(t)
        ? undefined
        : prev?.future),
    urgent: urgent || (!changedMeal && prev?.urgent),
  };
  if (calm) delete timing.urgent;
  let question: string | undefined,
    cutoff: string | undefined,
    window: number | undefined;
  const authorizeChange =
    clear ||
    (/\b(extend|instead|actually|change|extra|more|aur time|revise|move|make it|badha|relax)\b/.test(
      t,
    ) &&
      !/\b(don't|do not|mat|never)\b/.test(t));
  const expiredMeal =
    changedMeal && !!prev?.meal && !!deadline && Date.parse(deadline) <= now;
  const more = t.match(
    /\b(?:extend (?:it |the deadline )?(?:by )?|give me )(\d+) (?:more )?min|\b(\d+) (?:min\w* (?:more|aur)|(?:more|extra) min)/,
  );
  const foodBuffer = t.match(
    /(\d+)\s*min\w*(?: (?:extra|spare))? (?:to eat|for eating|buffer|khane ke liye)/,
  );
  const buffer = Number(foodBuffer?.[1] ?? 0);
  const base = foodBuffer ? t.replace(foodBuffer[0], "") : t;
  const relative = base.match(
    /\b(\d+)\s*(minutes?|mins?|hours?|hrs?|ghant[ae])\b/,
  );
  const absolute = base
    .replace(/\d+ baje? rah\w*/g, "")
    .replace(/\b(?:spice|heat|rating)(?: level)? at [0-5]\b/g, "")
    .match(
      /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje|tak)\b|\b(\d{1,2}):(\d{2})\b|\b(?:by|before|at) (\d{1,2})\b(?!:|\s*(?:min|hour|hr|ghant))/,
    );
  const hard =
    /\b(before|pehle|by|tak|within|andar|deadline|sirf|only|under|less than|in \d+ min|chahiye|deliver\w*|break|need)\b/.test(
      t,
    );
  const approximate =
    /\b(around|roughly|about|approximately|lagbhag|karib|kareeb)\b/.test(t);
  const strict =
    /\b(before|pehle|(?:under|less than) \d+\s*min)/.test(t) &&
    !/\b(no later than|by)\b/.test(t);
  const meeting =
    occasion === "meeting" || occasion === "class" || occasion === "match";
  let target: number | undefined;
  if (clear || expiredMeal) {
    delete timing.target;
    delete timing.event;
    delete timing.pending;
    delete timing.strict;
    delete timing.buffer;
    delete timing.urgent;
    delete timing.approximate;
  }
  if (!clear) {
    if (
      /\b(?:today or tomorrow|am or pm|aaj ya kal)\b/.test(t) ||
      /\d(?:\s*[ap]m|:\d\d| baje| min\w*)? (?:or|ya) \d+(?::|\s*(?:[ap]m|baje|minute))/.test(
        t,
      )
    )
      question = "Which single arrival time should I use, including AM or PM?";
    if (question)
      return {
        timing,
        authorizeChange,
        calm,
        question,
        cutoff,
        window,
        clear,
        expiredMeal,
        changedMeal,
        active: true,
        urgent,
        answered: false,
      };
    if (more && deadline)
      target = Date.parse(deadline) + Number(more[1] ?? more[2]) * minute;
    else if (absolute) {
      const h = Number(absolute[1] ?? absolute[4] ?? absolute[6]),
        min = Number(absolute[2] ?? absolute[5] ?? 0);
      const am =
          absolute[3] === "am" ||
          /\b(?:morning|subah)\b/.test(t) ||
          /\bam$/.test(t),
        pm =
          absolute[3] === "pm" ||
          /\b(?:evening|shaam|dopahar)\b/.test(t) ||
          /\bpm$/.test(t);
      let hour = h;
      if (
        min > 59 ||
        h > 23 ||
        ((am || pm) && (h > 12 || h === 0 || (am && pm)))
      )
        question =
          "Which valid delivery time should I use, including AM or PM?";
      else if (h > 0 && h <= 12) {
        const first = (h % 12) * 60 + min;
        const close = [first, first + 720].filter(
          (n) => n > local.minutes && n - local.minutes <= 120,
        );
        if (am || pm) hour = (h % 12) + (pm ? 12 : 0);
        else if (meal === "late night")
          hour = (h % 12) + (h >= 6 && h !== 12 ? 12 : 0);
        else if (meal === "lunch" && h <= 4) hour = h + 12;
        else if (meal === "dinner" && h >= 5 && h < 12) hour = h + 12;
        else if (close.length === 1 && !future)
          hour = Math.floor(close[0] / 60);
        else {
          timing.pending = t;
          question =
            "Did you mean " +
            h +
            ":" +
            String(min).padStart(2, "0") +
            " AM or PM (India time)?";
        }
      }
      const tomorrow = /\b(tomorrow|kal)\b/.test(t);
      target = local.start + (hour * 60 + min + (tomorrow ? 1440 : 0)) * minute;
      if (/weekend/.test(t))
        question =
          "Which day and time do you mean? I can check estimates for ordering now.";
    } else if (relative) {
      window = Number(relative[1]) * (relative[2].startsWith("min") ? 1 : 60);
      target = now + window * minute;
      if (window > 1440)
        question = "What arrival time within the next day should I check?";
    } else if (
      prev?.event &&
      (foodBuffer ||
        /just before|delivery only|no buffer|sirf delivery|without a buffer/.test(
          t,
        ))
    )
      target = prev.event;
    else if (/\b(before|pehle)\b/.test(t) && occasion && !/sabse pehle/.test(t))
      question = "What time should the food arrive by (IST)?";
    if (
      target !== undefined &&
      !Number.isFinite(new Date(target - buffer * minute).getTime())
    )
      question = "What time should the food arrive by (IST)?";
    if (target !== undefined && !question) {
      delete timing.pending;
      delete timing.event;
      if (meeting && !hard && !buffer) {
        timing.event = target;
        question =
          "Should it arrive just before " +
          timeLabel(target, now) +
          " IST, or should I leave time to eat? You can say “10 minutes to eat”.";
      } else {
        timing.target = target;
        timing.strict = strict;
        timing.buffer = buffer;
        timing.approximate =
          approximate &&
          !strict &&
          !/\b(by|within|tak|deadline|andar)\b/.test(t);
        if (!timing.approximate)
          cutoff = new Date(
            target - buffer * minute - Number(strict),
          ).toISOString();
      }
    }
  }
  const active = !!(
    meal ||
    occasion ||
    future ||
    calm ||
    clear ||
    urgent ||
    question ||
    cutoff ||
    target ||
    /kuch bhi chalega|bahut bhook|bhookh lagi|pet bhar/.test(t)
  );
  return {
    timing,
    authorizeChange,
    calm,
    question,
    cutoff,
    window,
    clear,
    expiredMeal,
    changedMeal,
    active,
    urgent,
    answered: !!answering || (!!prev?.event && !!target),
  };
}
