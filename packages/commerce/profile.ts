import { db } from "@twiggy/database";
import type { Prisma } from "@prisma/client";
import { paise, type settings, type address } from "@twiggy/contracts";
import type { z } from "zod";
import { locked, invalidate, Fault } from "./core";
import { state, quote } from "./cart";
type Edit = {
  settings?: z.infer<typeof settings>;
  add?: z.infer<typeof address>;
  select?: string;
  remove?: string;
  replace?: string;
};
export async function identity(id: string) {
  const user = await db.evalUser.findUniqueOrThrow({
    where: { id },
    select: {
      diet: true,
      allergens: true,
      city: true,
      budgetPaise: true,
      revision: true,
      account: {
        select: {
          preferenceMemory: true,
          fullName: true,
          email: true,
          cuisines: true,
          spice: true,
        },
      },
      addresses: { orderBy: { createdAt: "asc" }, omit: { ownerId: true } },
    },
  });
  const { budgetPaise, ...rest } = user;
  return { ...rest, budget: budgetPaise / 100 };
}
export function profileEdit(ownerId: string, e: Edit) {
  return locked(ownerId, async (tx) => {
    const data: Prisma.EvalUserUpdateInput = { revision: { increment: 1 } };
    if (e.settings) {
      const { diet, budget, allergens, ...details } = e.settings;
      Object.assign(data, {
        diet,
        allergens,
        budgetPaise: budget === undefined ? undefined : paise(budget),
      });
      if (Object.keys(details).length) {
        if (!(await tx.account.count({ where: { ownerId } })))
          throw new Fault("ACCOUNT_REQUIRED", {}, 403);
        await tx.account.update({ where: { ownerId }, data: details });
      }
    }
    if (e.remove) {
      const deleted = await tx.address.deleteMany({
        where: { ownerId, id: e.remove, selected: false },
      });
      if (!deleted.count) throw new Fault("ADDRESS_NOT_REMOVABLE");
    }
    if (e.add || e.select) {
      let selected = e.select;
      if (e.add) {
        const fields = {
          ...e.add,
          lat: e.add.lat ?? null,
          lng: e.add.lng ?? null,
        };
        if (e.replace) {
          if (
            !(
              await tx.address.updateMany({
                where: { ownerId, id: e.replace },
                data: fields,
              })
            ).count
          )
            throw new Fault("NOT_FOUND", {}, 404);
          selected = e.replace;
        } else {
          if ((await tx.address.count({ where: { ownerId } })) >= 12)
            throw new Fault("ADDRESS_LIMIT");
          selected = (await tx.address.create({ data: { ownerId, ...fields } }))
            .id;
        }
      }
      const a = await tx.address.findFirst({
        where: { id: selected, ownerId },
      });
      if (!a) throw new Fault("NOT_FOUND", {}, 404);
      await tx.address.updateMany({
        where: { ownerId, selected: true },
        data: { selected: false },
      });
      await tx.address.update({
        where: { id: a.id },
        data: { selected: true },
      });
      Object.assign(data, { city: a.city, lat: a.lat, lng: a.lng });
    }
    await tx.evalUser.update({ where: { id: ownerId }, data });
    const s = await state(tx, ownerId);
    await invalidate(tx, s.c.id);
    await tx.cart.update({
      where: { id: s.c.id },
      data: {
        version: { increment: 1 },
        items: {
          updateMany: { where: {}, data: { version: { increment: 1 } } },
        },
      },
    });
    return { ...(await quote(s)).view, version: s.c.version + 1 };
  });
}
