import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@twiggy/database";
export type Tx = Prisma.TransactionClient;
export class Fault extends Error {
  constructor(
    public code: string,
    public details: object = {},
    public status = 409,
  ) {
    super(code);
  }
}
export const secret = () => randomBytes(32).toString("base64url");
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const fingerprint = (data: unknown) =>
  digest(
    JSON.stringify(data, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
          )
        : v,
    ),
  );
export const json = (v: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(v));
export function locked<T>(ownerId: string, work: (tx: Tx) => Promise<T>) {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "EvalUser" WHERE id=${ownerId}::uuid FOR UPDATE`;
      return work(tx);
    },
    { timeout: 15000, maxWait: 10000 },
  );
}
export function invalidate(tx: Tx, cartId: string) {
  return tx.orderConfirmation.updateMany({
    where: { cartId, usedAt: null, invalidatedAt: null },
    data: { invalidatedAt: new Date() },
  });
}
