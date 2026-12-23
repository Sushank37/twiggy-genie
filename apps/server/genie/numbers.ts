// A lexical number parser for the interpretation copy. Keep the original utterance for review.
const units: Record<string, number> = {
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
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
  bees: 20,
  tees: 30,
  chaalis: 40,
  pachaas: 50,
  pachas: 50,
  saath: 60,
  sattar: 70,
  assi: 80,
  nabbe: 90,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पाँच: 5,
  पांच: 5,
  छह: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
  बीस: 20,
  तीस: 30,
  चालीस: 40,
  पचास: 50,
  साठ: 60,
  सत्तर: 70,
  अस्सी: 80,
  नब्बे: 90,
};
const scales: Record<string, number> = {
  hundred: 100,
  sau: 100,
  सौ: 100,
  thousand: 1000,
  hazar: 1000,
  hazaar: 1000,
  हजार: 1000,
  हज़ार: 1000,
};
const cash = /^(?:rupees?|rs|rupay(?:e)?|rupaiye|rupiya|rupaye)$/;
export function spokenNumbers(input: string) {
  const tokens = input
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 2406))
    .replace(/(\d),(\d{3})\b/g, "$1$2")
    .replace(/(\d+)[,।](?= |$)/g, "$1")
    .replace(/\brs\.?\s*(?=\d)/g, "₹")
    .replace(
      /(?<![\w.:])(\d+(?:\.\d{1,3})?)k\b(?!\s*(?:min|ratings?))/g,
      (_, n: string) => "₹" + Math.round(Number(n) * 1000),
    )
    .split(/\s+/);
  const out: string[] = [];
  for (let i = 0; i < tokens.length;) {
    let pos = i,
      sum = 0,
      group = 0,
      last = 0,
      scale = Infinity;
    while (pos < tokens.length) {
      const w = tokens[pos];
      const u = Object.hasOwn(units, w)
        ? units[w]
        : /^\d+$/.test(w)
          ? Number(w)
          : undefined;
      if (u !== undefined) {
        if (last && !(last >= 20 && last % 10 === 0 && u < 10)) break;
        group += u;
        last = u;
        pos++;
        continue;
      }
      if (
        w === "and" &&
        scale !== Infinity &&
        Object.hasOwn(units, tokens[pos + 1])
      ) {
        pos++;
        continue;
      }
      const mul = scales[w];
      if (!group || !mul || mul >= scale || group > 99) break;
      if (mul === 1000) {
        sum = group * mul;
        group = 0;
      } else group *= mul;
      scale = mul;
      last = 0;
      pos++;
    }
    const amount = group + sum;
    const suffix = tokens[pos] ?? "";
    const time = /^(?:minutes?|mins?)$/.test(suffix);
    if (
      pos > i &&
      (cash.test(suffix) ||
        scale !== Infinity ||
        time ||
        (/^[\u0900-\u097f]/.test(tokens[i]) &&
          /^(?:log|logo|plate|plates)$/.test(suffix)))
    ) {
      const currency = !time && (cash.test(suffix) || scale !== Infinity);
      out.push((currency ? "₹" : "") + amount);
      i = pos + Number(cash.test(suffix));
    } else out.push(tokens[i++]);
  }
  return out.join(" ").replace(/₹\s*₹/g, "₹");
}
