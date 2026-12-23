import { db } from "@twiggy/database";
import type { Status, Prisma } from "@prisma/client";
import { Fault } from "./core";
const next: Partial<Record<Status, Status>> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};
export const step = Number(process.env.SIM_STEP_MS ?? 15000);
if (!Number.isInteger(step) || step < 250 || step > 86400000)
  throw Error("Invalid SIM_STEP_MS");
export const due = (at: Date) => new Date(at.getTime() + step);
const fields = {
  id: true,
  restaurantId: true,
  restaurantName: true,
  address: true,
  totalPaise: true,
  etaMinutes: true,
  status: true,
  createdAt: true,
  items: { orderBy: { dishId: "asc" } },
  events: { orderBy: { id: "asc" } },
} as const;
function present(o: Prisma.OrderGetPayload<{ select: typeof fields }>) {
  const { totalPaise, items, ...other } = o;
  return {
    ...other,
    total_inr: totalPaise / 100,
    items: items.map(({ pricePaise, ...i }) => ({
      ...i,
      unit_inr: pricePaise / 100,
      line_inr: (pricePaise * i.quantity) / 100,
    })),
    simulation_step_ms: step,
  };
}
export async function orders(ownerId: string, skip = 0) {
  await tick(undefined, { ownerId });
  return (
    await db.order.findMany({
      where: { ownerId },
      select: fields,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
      skip,
    })
  ).map(present);
}
export async function track(ownerId: string, id: string) {
  await tick(undefined, { ownerId, id });
  const row = await db.order.findFirst({
    where: { id, ownerId },
    select: fields,
  });
  if (!row) throw new Fault("NOT_FOUND", {}, 404);
  return present(row);
}
export type Receipt = Awaited<ReturnType<typeof track>>;
export async function cancel(ownerId: string, id: string) {
  await tick(undefined, { ownerId, id });
  await db.$transaction(async (tx) => {
    const result = await tx.order.updateMany({
      where: {
        ownerId,
        id,
        status: { in: cancellable },
        dueAt: { gt: new Date() },
      },
      data: { status: "CANCELLED", dueAt: null },
    });
    if (!result.count) {
      if (!(await tx.order.count({ where: { ownerId, id } })))
        throw new Fault("NOT_FOUND", {}, 404);
      throw new Fault("ORDER_NOT_CANCELLABLE");
    }
    await tx.orderStatusEvent.create({
      data: { orderId: id, status: "CANCELLED" },
    });
  });
  return track(ownerId, id);
}
export async function tick(
  clock = () => new Date(),
  scope: { ownerId: string; id?: string } | undefined = undefined,
) {
  const now = clock();
  // Rebase on persisted due time so missed steps catch up after downtime.
  for (let i = 0; i < 4; i++) {
    const rows = await db.order.findMany({
      where: { ...scope, dueAt: { lte: now } },
      orderBy: { dueAt: "asc" },
      take: 100,
      select: { id: true, status: true, dueAt: true },
    });
    if (!rows.length) break;
    for (const row of rows) {
      const status = next[row.status];
      if (!status || !row.dueAt) continue;
      const at = row.dueAt;
      await db.$transaction(async (tx) => {
        const result = await tx.order.updateMany({
          where: row,
          data: { status, dueAt: next[status] ? due(at) : null },
        });
        if (result.count)
          await tx.orderStatusEvent.create({
            data: { orderId: row.id, status, createdAt: at },
          });
      });
    }
  }
}
// A single Render instance wakes on boot and after each committed placement.
// With no scheduled orders there is no idle PostgreSQL heartbeat.
let wake: (() => void) | undefined;
export function scheduled() {
  wake?.();
}
export function startWorker() {
  let stopped = false,
    busy = false,
    queued = false,
    timer: NodeJS.Timeout | undefined;
  const run = async () => {
    if (stopped) return;
    if (busy) {
      queued = true;
      return;
    }
    busy = true;
    clearTimeout(timer);
    let delay: number | undefined;
    try {
      await tick();
      const nextDue = await db.order.findFirst({
        where: { dueAt: { not: null } },
        orderBy: { dueAt: "asc" },
        select: { dueAt: true },
      });
      if (nextDue?.dueAt)
        delay = Math.min(
          86400000,
          Math.max(1, nextDue.dueAt.getTime() - Date.now()),
        );
    } catch {
      console.error("Order simulator temporarily unavailable");
      delay = 15000;
    } finally {
      busy = false;
      if (queued) {
        delay = 0;
        queued = false;
      }
      if (!stopped && delay !== undefined)
        timer = setTimeout(run, delay).unref();
    }
  };
  wake = () => {
    void run();
  };
  wake();
  return () => {
    stopped = true;
    clearTimeout(timer);
    wake = undefined;
  };
}

const cancellable: Status[] = ["PLACED", "ACCEPTED"];
export function canCancel(status: Status) {
  return cancellable.includes(status);
}
