import { db } from "@twiggy/database";
// No account identifiers, addresses, messages or payment data leave this projection.
export async function recentMeals(ownerId: string) {
  const owner = await db.account.findUnique({
    where: { ownerId },
    select: { preferenceMemory: true, tasteSince: true },
  });
  if (!owner?.preferenceMemory) return null;
  return db.order.findMany({
    where: {
      ownerId,
      table: null,
      createdAt: { gt: owner.tasteSince ?? undefined },
      status: { not: "CANCELLED" },
      owner: { account: { preferenceMemory: true } },
    },
    take: 20,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      restaurantId: true,
      status: true,
      constraints: true,
      totalPaise: true,
      createdAt: true,
      items: {
        select: { dishId: true, name: true, pricePaise: true, quantity: true },
      },
    },
  });
}
