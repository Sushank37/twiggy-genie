import { describe, it, expect, vi } from "vitest";
import {
  clock,
  estimate,
  fromIST,
  localTime,
  minute,
  mealTags,
  postedHours,
  timeLabel,
} from "../packages/contracts";
import { interpretTime } from "../apps/server/genie/temporal";
import { interpret } from "../apps/server/together";
import { actor } from "./genie-harness";
import type { Room } from "../packages/commerce";

const at = (time: string) => fromIST("2026-12-25T" + time);
const now = at("12:30");
const iso = (n: number) => new Date(n).toISOString();
const read = (s: string, n = now) => interpretTime(s, undefined, undefined, n);
describe("Phase 7.3", () => {
  it.each([
    ["00:59", "late night"],
    ["01:00", "midnight"],
    ["05:00", "early morning"],
    ["08:00", "breakfast"],
    ["11:00", "brunch"],
    ["12:30", "lunch"],
    ["15:30", "afternoon"],
    ["17:00", "evening snacks"],
    ["19:00", "dinner"],
    ["22:30", "late night"],
  ])("IST at %s", (h, p) => expect(localTime(at(h)).period).toBe(p));
  it("rolls to Saturday independently of system timezone", () => {
    const n = Date.parse("2026-12-25T18:30:00Z");
    expect(localTime(n - 1).weekend).toBe(false);
    expect(localTime(n)).toMatchObject({
      date: "2026-12-26",
      weekend: true,
      minutes: 0,
    });
    expect(timeLabel(n, n - minute)).toContain("2026-12-26");
  });
  it.each([
    ["Within half an hour", 30],
    ["Mere paas sirf aadha ghanta hai", 30],
    ["Bees minute mein khana chahiye", 20],
    ["पंद्रह मिनट में खाना चाहिए", 15],
    ["dedh ghanta", 90],
    ["15 minute ke andar", 15],
    ["Lunch break sirf 30 minutes ka hai", 30],
    ["within twenty five minutes", 25],
    ["1:30 tak", 60],
    ["paune do", 75],
    ["sawa ek", 45],
    ["dedh baje tak", 60],
    ["Abhi 12:30 hai aur 1 baje tak khana chahiye", 30],
  ] as const)("relative or local time · %s", (s, n) => {
    expect(read(s).cutoff).toBe(iso(now + n * minute));
  });
  it("distinguishes strict, inclusive, past and tomorrow", () => {
    expect(estimate(30, read("Before 1 PM").cutoff, now).fits).toBe(false);
    expect(estimate(30, read("By 1 pm").cutoff, now).fits).toBe(true);
    expect(read("By 11 AM").cutoff).toBe(iso(at("11:00")));
    expect(read("by 12:30 am tomorrow", at("23:50")).cutoff).toBe(
      iso(at("00:30") + 1440 * minute),
    );
    expect(read("around 1 PM").cutoff).toBeUndefined();
  });
  it("asks about an ambiguous hour and keeps an eating buffer anchored", () => {
    const pending = read("2 baje", at("08:15"));
    expect(pending.question).toContain("AM or PM");
    expect(interpretTime("PM", pending.timing, undefined, now).cutoff).toBe(
      iso(at("14:00")),
    );
    const event = read("I have a meeting in 40 minutes");
    expect(event.question).toContain("eat");
    expect(
      interpretTime("10 minutes to eat", event.timing, undefined, now + minute)
        .cutoff,
    ).toBe(iso(at("13:00")));
  });
  it("shows arrival and shrinking slack without double counting", () => {
    const by = iso(at("13:00"));
    expect(estimate(18, by, now)).toEqual({
      fits: true,
      arrival: at("12:48"),
      margin: 12,
    });
    expect(estimate(18, by, at("12:50")).fits).toBe(false);
  });
  it("parses schedules as metadata only", () => {
    expect(postedHours("18:00-02:00", at("01:50"))?.closingSoon).toBe(true);
    expect(postedHours("18:00-02:00", at("02:00"))?.within).toBe(false);
    expect(postedHours("10:00-12:00, 14:00-18:00", now)?.within).toBe(false);
    expect(postedHours("10:00-23:00", now)?.within).toBe(true);
    expect(postedHours("24:90-00:00")).toBeUndefined();
    expect(postedHours(null)).toBeUndefined();
  });
  it("keeps unknown families neutral and classifies menu variants", () => {
    expect(mealTags("Mystery Special")).toEqual([]);
    expect(mealTags("Masala Dosa (Combo)")).toEqual(
      expect.arrayContaining(["breakfast", "lunch", "quick bite"]),
    );
  });
  it("changes broad recommendations with time while respecting direct requests", async () => {
    const spy = vi.spyOn(clock, "now").mockReturnValue(at("08:00"));
    const a = await actor();
    const breakfast = await a.send("Kuch bhi chalega");
    expect(breakfast.find("recommendations")?.[0].context?.mealHint).toEqual([
      "breakfast",
    ]);
    const sweet = await a.send("Gulab Jamun");
    expect(sweet.find("recommendations")?.[0].name).toContain("Gulab Jamun");
    spy.mockReturnValue(at("00:00"));
    const b = await actor();
    expect((await b.send("Dosa")).find("recommendations")?.[0].name).toContain(
      "Dosa",
    );
  });
  it("keeps exclusions, budget and original deadline across reviewed voice and typed refinement", async () => {
    vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor({ budget: 300, allergens: ["peanut"] });
    const r = await a.send(
      "Bees minute mein khana chahiye",
      undefined,
      "voice",
      { action: "message" },
    );
    expect(r.tools).toContain("search_restaurants");
    const dishes = r.find("recommendations")!;
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      expect(d.allergens).not.toContain("peanut");
      expect(d.eta_minutes).toBeLessThanOrEqual(20);
      expect(d.price_inr).toBeLessThanOrEqual(300);
    }
    const original = iso(now + 20 * minute);
    expect((await a.load()).memory.filters.deliver_by).toBe(original);
    vi.spyOn(clock, "now").mockReturnValue(now + minute);
    await a.send("Thoda cheaper");
    await a.send("Spicy wala dikhao");
    expect((await a.load()).memory.filters.deliver_by).toBe(original);
    await a.send("Actually time ka tension nahi");
    expect((await a.load()).memory.filters.deliver_by).toBeUndefined();
  });
  it("preserves the cart and refuses a stale approval even if the challenge itself is fresh", async () => {
    const spy = vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor();
    const food = await a.send("Find D2114 by 1 PM");
    expect(food.find("recommendations")?.[0].eta_minutes).toBe(18);
    await a.send("Add D2114");
    expect((await a.cart()).constraints.deliver_by).toBe(iso(at("13:00")));
    const r = await a.send("Preview");
    expect(r.find("preview_ready")).toBeTruthy();
    const ack = await a.ack();
    spy.mockReturnValue(at("12:50"));
    const blocked = await a.send("Yes", ack);
    expect(blocked.code).toBe("DEADLINE_EXCEEDED");
    expect(await a.count()).toBe(0);
    expect((await a.cart()).items).toHaveLength(1);
    await a.send("Remove delivery deadline");
    expect((await a.cart()).constraints.deliver_by).toBeUndefined();
    expect((await a.send("Yes", ack)).tools).not.toContain("place_order");
  });
  it("never renders a relaxed match without permission", async () => {
    vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor();
    const r = await a.send("Something spicy within 1 minute");
    expect(r.find("recommendations")).toBeUndefined();
    expect(r.text).toMatch(/Earliest estimate/);
    expect((await a.load()).memory.filters.deliver_by).toBe(iso(now + minute));
  });
  it("keeps the first time until explicitly extended, then handles an expired meal change", async () => {
    const spy = vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor({ budget: 350 });
    await a.send("Lunch under ₹300 within 30 minutes, no peanuts");
    await a.send("By 2 PM");
    expect((await a.load()).memory.filters.deliver_by).toBe(iso(at("13:00")));
    await a.send("Extend by 15 minutes");
    expect((await a.load()).memory.filters.deliver_by).toBe(iso(at("13:15")));
    spy.mockReturnValue(at("18:00"));
    await a.send("Ab dinner ke liye suggest karo");
    const m = (await a.load()).memory;
    expect(m.timing.meal).toBe("dinner");
    expect(m.filters.deliver_by).toBeUndefined();
    expect(m.filters.under_price).toBe(300);
    expect(m.filters.exclude_allergens).toContain("peanut");
  });
  it("blocks an estimate that slips between distinct high-value approvals", async () => {
    const spy = vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor();
    await a.send("Add 5 D0025");
    await a.send("Add D0022");
    await a.send("Change deadline to 2 PM");
    expect(
      (await a.send("Review order")).find("preview_ready")?.total_inr,
    ).toBe(2001);
    const first = await a.send("Yes", await a.ack());
    expect(first.find("second_confirmation_required")?.stage).toBe(2);
    spy.mockReturnValue(at("13:59"));
    expect((await a.send("Yes", await a.ack())).code).toBe("DEADLINE_EXCEEDED");
    expect(await a.count()).toBe(0);
    expect((await a.cart()).items).toHaveLength(2);
  });
  it("revalidates a direct placement even without the chat check", async () => {
    const spy = vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor();
    await a.send("Add D2114 by 1 PM");
    const preview = await a.read("/orders/preview", {});
    spy.mockReturnValue(at("12:50"));
    const r = await a.req("/orders/place", {
      confirmation_id: preview.confirmation_id,
    });
    expect((await r.json()).error.code).toBe("DEADLINE_EXCEEDED");
    expect(await a.count()).toBe(0);
  });
  it("keeps meeting time anchored through streaming buffer clarification", async () => {
    const spy = vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor();
    const first = await a.send("I have a meeting in 40 minutes");
    expect(first.find("clarification_required")).toBeTruthy();
    spy.mockReturnValue(now + minute);
    await a.send("10 minutes to eat");
    expect((await a.load()).memory.filters.deliver_by).toBe(iso(at("13:00")));
  });
  it("does not assume group size, open a room or invent scheduled delivery", async () => {
    vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor();
    const birthday = await a.send("Birthday celebrate karna hai");
    expect(birthday.find("recommendations")?.[0].context?.mealHint).toContain(
      "dessert",
    );
    expect((await a.load()).memory.filters.people).toBeUndefined();
    const future = await a.send("Order dosa tomorrow at 9 AM");
    expect(future.tools).not.toContain("add_to_cart");
    expect(future.text).toMatch(/schedul/i);
    expect((await a.cart()).items).toHaveLength(0);
  });
  it("keeps no-rush distinct from permission to remove a hard limit", () => {
    expect(read("no rush").clear).toBe(false);
    expect(read("time ka tension nahi").clear).toBe(true);
    expect(read("do not remove my deadline").clear).toBe(false);
    expect(read("jaldi se jaldi delivery chahiye").urgent).toBe(true);
    expect(read("Meri class 2 baje hai usse pehle khana chahiye").cutoff).toBe(
      iso(at("14:00") - 1),
    );
    expect(
      read("Office jaane se pehle breakfast chahiye").question,
    ).toBeTruthy();
  });
  it("gives speed priority over the current meal period", async () => {
    vi.spyOn(clock, "now").mockReturnValue(at("08:30"));
    const a = await actor();
    const r = await a.send("Fastest meal");
    const source = await a.read("/restaurants?sort=eta&limit=100");
    expect(r.find("recommendations")?.[0].eta_minutes).toBe(
      source.restaurants[0].dishes[0].eta_minutes,
    );
  });
  it("allows a host to review an India-time draft before creating any room", async () => {
    vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor();
    const groups = await a.read("/together");
    expect(
      await a.read("/together/draft", {
        text: "Hum 5 log hain sabka lunch 1:30 tak chahiye",
      }),
    ).toMatchObject({ meal: "lunch", deadline: iso(at("13:30")) });
    expect(await a.read("/together")).toEqual(groups);
  });
  it("filters expired plans and restricts group deadline drafts to hosts", async () => {
    const spy = vi.spyOn(clock, "now").mockReturnValue(now);
    const a = await actor(),
      b = await actor();
    const { id } = await a.read("/together", {
      name: "One",
      config: {
        name: "Lunch",
        size: 2,
        budget: 300000,
        deadline: iso(now + 60 * minute),
      },
    });
    const path = "/together/" + id;
    const room = (): Promise<Room> => a.read(path);
    const run = async (action: object, p = a) =>
      p.read(path + "/action", { version: (await room()).version, action });
    const { invite } = await run({ op: "invite" });
    await b.read("/together/join", { name: "Two", code: invite });
    for (const p of [a, b])
      await run(
        { op: "preferences", prefs: { diet: "veg", allergens: ["peanut"] } },
        p,
      );
    const r = await room();
    expect(
      interpret(r, "Hum 2 log hain sabka lunch 1:30 tak chahiye").settings
        ?.deadline,
    ).toBe(iso(at("13:30")));
    expect(interpret(await b.read(path), "by 2 PM").settings).toBeUndefined();
    await run({ op: "plan" });
    expect((await room()).plans.length).toBeGreaterThan(0);
    spy.mockReturnValue(now + 59 * minute);
    expect((await room()).plans).toHaveLength(0);
  });
});
