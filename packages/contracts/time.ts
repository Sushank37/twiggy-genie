// The catalogue currently covers only India. Explicit zone, independent of the process TZ.
export const deliveryZone = "Asia/Kolkata";
export interface Clock {
  now(): number;
}
export const clock: Clock = { now: () => Date.now() };
export const minute = 60000;
export const periods = [
  [60, "midnight"],
  [300, "early morning"],
  [480, "breakfast"],
  [660, "brunch"],
  [750, "lunch"],
  [930, "afternoon"],
  [1020, "evening snacks"],
  [1140, "dinner"],
  [1350, "late night"],
] as const;
export type Period = (typeof periods)[number][1];
const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: deliveryZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function localTime(
  at = clock.now(),
  schedule: readonly (readonly [number, Period])[] = periods,
) {
  const {
    year,
    month,
    day,
    hour,
    minute: mm,
  } = Object.fromEntries(
    formatter.formatToParts(at).map((x) => [x.type, x.value]),
  );
  const minutes = Number(hour) * 60 + Number(mm);
  const date = year + "-" + month + "-" + day;
  const start = fromIST(date + "T00:00");
  const next = schedule.findIndex(([n]) => n > minutes);
  const period = schedule[(next <= 0 ? schedule.length : next) - 1][1];
  const boundary =
    start + (next < 0 ? 1440 + schedule[0][0] : schedule[next][0]) * minute;
  return {
    at,
    date,
    minutes,
    period,
    boundary,
    weekend: [0, 6].includes(new Date(date).getUTCDay()),
    start,
    input: date + "T" + hour + ":" + mm,
  };
}
// Modern IST has a fixed offset. Never parse datetime-local using the device's zone.
export const fromIST = (value: string) => Date.parse(value + "+05:30");
const display = new Intl.DateTimeFormat("en-US", {
  timeZone: deliveryZone,
  hour: "numeric",
  minute: "2-digit",
});
export function timeLabel(at: number, now = clock.now()) {
  const date = localTime(at).date;
  return (
    display.format(at) + (date === localTime(now).date ? "" : " · " + date)
  );
}
export function estimate(eta: number, deadline?: string, now = clock.now()) {
  const arrival = now + eta * minute;
  const margin = deadline
    ? (Date.parse(deadline) - arrival) / minute
    : undefined;
  return { arrival, margin, fits: margin === undefined || margin >= 0 };
}
export function postedHours(hours?: string | null, at = clock.now()) {
  if (!hours) return;
  const ranges: number[][] = [];
  for (const piece of hours.split(/[,;]/)) {
    const match = piece
      .trim()
      .match(/^([01]\d|2[0-3]):([0-5]\d)\s*[-–]\s*([01]\d|2[0-3]):([0-5]\d)$/);
    if (!match) return;
    const [, a, b, c, d] = match.map(Number),
      start = a * 60 + b,
      end = c * 60 + d;
    if (start === end) return;
    ranges.push([start, end]);
  }
  const { minutes } = localTime(at);
  const remaining = Math.max(
    0,
    ...ranges.map(([a, b]) => {
      const duration = (b - a + 1440) % 1440,
        elapsed = (minutes - a + 1440) % 1440;
      return duration - elapsed;
    }),
  );
  return {
    within: remaining > 0,
    closingSoon: remaining > 0 && remaining <= 30,
  };
}
export const periodMeal: Record<Period, string> = {
  "early morning": "breakfast",
  breakfast: "breakfast",
  brunch: "brunch",
  lunch: "lunch",
  afternoon: "snack",
  "evening snacks": "snack",
  dinner: "dinner",
  "late night": "late night",
  midnight: "late night",
};
