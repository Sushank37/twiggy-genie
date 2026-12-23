import { db } from "@twiggy/database";
import { z } from "zod";
import {
  signal,
  styles,
  foodWords,
  knownCuisines,
  normalize,
  dishFamily,
  currentMeal,
  mealTags,
  type tasteEdit,
  type Preference,
} from "@twiggy/contracts";
import { locked, Fault, json, type Tx } from "./core";
const controls = {
  rememberTaste: true,
  learnFeedback: true,
  pauseSuggestions: true,
  preferenceMemory: true,
  tasteRevision: true,
  tasteSince: true,
} as const;
const list = z.array(signal);
const key = (s: Preference) => s.kind + "|" + normalize(s.value);
async function valid(tx: Tx, p: Preference) {
  const v = normalize(p.value);
  switch (p.kind) {
    case "restaurant":
      return (
        /^R\d{3}$/.test(p.value) &&
        !!(await tx.restaurant.count({ where: { id: p.value } }))
      );
    case "dish":
      return (
        foodWords.some((x) => x === v) ||
        (
          await tx.dish.findMany({ select: { name: true }, distinct: ["name"] })
        ).some((x) => dishFamily(x.name) === v)
      );
    case "style":
      return (
        styles.some((x) => x === v) &&
        (!["fast", "value", "variety"].includes(v) || p.weight === "like")
      );
    case "cuisine":
      return knownCuisines.some((x) => normalize(x) === v);
    case "typical":
      return /^[1-9]\d{0,4}$/.test(v) && p.weight === "like";
  }
}
type Update =
  z.infer<typeof tasteEdit> | { action: "feedback"; item: Preference };
export function editTaste(ownerId: string, command: Update) {
  return locked(ownerId, async (tx) => {
    const row = await tx.account.findUnique({
      where: { ownerId },
      select: { ...controls, signals: true },
    });
    if (!row) throw new Fault("ACCOUNT_REQUIRED", {}, 403);
    const off = {
      rememberTaste: false,
      learnFeedback: false,
      preferenceMemory: false,
      pauseSuggestions: true,
    };
    const items = list.parse(row.signals);
    const update = async (
      data: Parameters<typeof tx.account.update>[0]["data"],
    ) => {
      await tx.account.update({
        where: { ownerId },
        data: { ...data, tasteRevision: { increment: 1 } },
        select: { tasteRevision: true },
      });
    };
    switch (command.action) {
      case "disable":
        return update(off);
      case "settings":
        return update({ [command.key]: command.enabled });
      case "reset":
        return update(
          command.scope === "all"
            ? {
                ...off,
                signals: [],
                tasteSince: new Date(),
                cuisines: [],
                spice: null,
              }
            : command.scope === "feedback"
              ? { signals: json(items.filter((x) => x.source !== "feedback")) }
              : { tasteSince: new Date() },
        );
      case "remove":
        return update({
          signals: json(
            items.filter(
              (x) =>
                x.source !== command.item.source ||
                x.at !== command.item.at ||
                key(x) !== key(command.item),
            ),
          ),
        });
      default: {
        const source = command.action === "save" ? "saved" : "feedback";
        if (!(source === "saved" ? row.rememberTaste : row.learnFeedback))
          throw new Fault("MEMORY_DISABLED");
        if (!(await valid(tx, command.item)))
          throw new Fault("UNKNOWN_PREFERENCE");
        if (
          items.some(
            (x) =>
              x.source === source &&
              key(x) === key(command.item) &&
              x.weight === command.item.weight,
          )
        )
          return;
        const next = items.filter(
          (x) => x.source !== source || key(x) !== key(command.item),
        );
        if (next.length >= 100) throw new Fault("TASTE_FULL");
        next.unshift({ ...command.item, source, at: new Date().toISOString() });
        return update({ signals: json(next) });
      }
    }
  });
}
function tally(orders: string[][]) {
  const stats = new Map<
    string,
    { name: string; count: number; score: number }
  >();
  orders.forEach((names, i) => {
    for (const name of new Set(names)) {
      const x = stats.get(name) ?? { name, count: 0, score: 0 };
      x.count++;
      x.score += i < 5 ? 2 : 1;
      stats.set(name, x);
    }
  });
  return [...stats.values()].sort(
    (a, b) =>
      b.score - a.score || b.count - a.count || a.name.localeCompare(b.name),
  );
}
export async function tasteProfile(
  ownerId: string,
  purpose: "review" | "ranking" | "import" = "ranking",
) {
  const flags = await db.account.findUnique({
    where: { ownerId },
    select: controls,
  });
  if (!flags) return null;
  const active = purpose === "review" || !flags.pauseSuggestions;
  const saved = flags.rememberTaste && active;
  const learn = flags.learnFeedback && active && purpose !== "import";
  const data =
    purpose === "review" || flags.rememberTaste || learn
      ? await db.account.findUnique({
          where: { ownerId },
          select: { signals: true, cuisines: true, spice: true },
        })
      : null;
  const signals = list
    .parse(data?.signals ?? [])
    .filter(
      (s) =>
        purpose === "review" ||
        (s.source === "saved"
          ? saved || (flags.rememberTaste && s.weight === "exclude")
          : learn),
    );
  const past =
    active && purpose !== "import" && flags.preferenceMemory
      ? await db.order.findMany({
          where: {
            ownerId,
            status: "DELIVERED",
            table: null,
            createdAt: { gt: flags.tasteSince ?? undefined },
            owner: { account: { preferenceMemory: true } },
          },
          take: 20,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            createdAt: true,
            restaurantName: true,
            restaurantId: true,
            totalPaise: true,
            etaMinutes: true,
            items: { select: { dishId: true, name: true } },
          },
        })
      : [];
  const metadata = past.length
    ? await db.dish.findMany({
        where: {
          id: { in: past.flatMap((o) => o.items.map((i) => i.dishId)) },
        },
        select: {
          id: true,
          spice_level: true,
          restaurant: { select: { cuisine: true } },
        },
      })
    : [];
  const menu = new Map(metadata.map((d) => [d.id, d]));
  const values = past.map((o) => o.totalPaise).sort((a, b) => a - b);
  const count = past.length;
  const restaurants = signals.some((x) => x.kind === "restaurant")
    ? await db.restaurant.findMany({
        where: {
          id: {
            in: signals
              .filter((x) => x.kind === "restaurant")
              .map((x) => x.value),
          },
        },
        select: { id: true, name: true },
      })
    : [];
  return {
    ...flags,
    signals,
    restaurants,
    cuisines: saved
      ? (data?.cuisines.filter((c) => knownCuisines.includes(c)) ?? [])
      : [],
    spice: saved ? data?.spice : null,
    history: {
      count,
      median: count
        ? (values[Math.floor((count - 1) / 2)] +
            values[Math.floor(count / 2)]) /
          200
        : null,
      families: tally(past.map((o) => o.items.map((i) => dishFamily(i.name)))),
      venues: tally(past.map((o) => [o.restaurantName])),
      cuisines: tally(
        past.map((o) =>
          o.items.flatMap((i) => menu.get(i.dishId)?.restaurant.cuisine ?? []),
        ),
      ),
      spice: tally(
        past.map((o) =>
          o.items.flatMap((i) => {
            const d = menu.get(i.dishId);
            return d ? [String(d.spice_level)] : [];
          }),
        ),
      ),
      styles: tally(past.map((o) => o.items.flatMap((i) => mealTags(i.name)))),
      periods: tally(past.map((o) => [currentMeal(+o.createdAt)])),
      windows: tally(
        past.map((o) => [
          Math.floor(o.etaMinutes / 10) * 10 +
            "–" +
            (Math.floor(o.etaMinutes / 10) * 10 + 9) +
            " min",
        ]),
      ),
      byPeriod: past.map((o) => ({
        period: currentMeal(+o.createdAt),
        ids: o.items.map((i) => i.dishId),
      })),
    },
  };
}
export type Taste = NonNullable<Awaited<ReturnType<typeof tasteProfile>>>;
export async function importTaste(id: string) {
  const p = await tasteProfile(id, "import");
  if (!p?.rememberTaste || p.pauseSuggestions)
    throw new Fault("MEMORY_DISABLED");
  const likes = p.signals.filter((x) => x.weight === "like");
  return {
    cuisines: [
      ...new Set([
        ...p.cuisines,
        ...likes.filter((x) => x.kind === "cuisine").map((x) => x.value),
      ]),
    ],
    spice: p.spice,
    styles: likes.filter((x) => x.kind === "style").map((x) => x.value),
  };
}
