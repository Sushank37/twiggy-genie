import { createHash } from "node:crypto";
import type { PrismaClient, OpenAIUsage } from "@prisma/client";
import { z } from "zod";
import { Problem } from "../../state";
import { approved, luna, type Config } from "./config";

export type TurnKey = { session: string; event: string };
export type Run = {
  kind: "smoke" | "comparison";
  id: string;
  calls: number;
  cap: bigint;
};
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const lock = async (tx: Pick<PrismaClient, "$queryRaw">) => {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(81920261223::bigint)`;
};
export function quote(body: object, c: Config) {
  if (c.reason) throw new Problem(c.reason);
  if (!c.pricing || approved(c.model) !== c.pricing)
    throw new Problem("PRICING_UNAVAILABLE");
  // Text-only UTF-8 byte envelope (includes the whole JSON schema) plus framing headroom.
  const inputBound = Buffer.byteLength(JSON.stringify(body), "utf8") + 8192;
  if (inputBound > 16000) throw new Problem("INPUT_UNBOUNDED");
  const outputBound = c.output;
  const reservedNano =
    ((BigInt(inputBound) * luna.longWrite + BigInt(outputBound) * luna.output) *
      11n) /
    10n;
  if (reservedNano > c.request) throw new Problem("REQUEST_LIMIT");
  return { inputBound, outputBound, reservedNano };
}
export async function reserve(
  db: PrismaClient,
  c: Config,
  key: TurnKey,
  body: object,
  run?: Run,
) {
  const bound = quote(body, c);
  const session = hash(key.session),
    id = hash(JSON.stringify([key.session, key.event]));
  const category = run ? run.kind + "-" + run.id : "conversation";
  return db.$transaction(
    async (tx) => {
      await lock(tx);
      const ledger = tx.openAIUsage;
      if (await ledger.findUnique({ where: { id } }))
        throw new Problem("DUPLICATE_REQUEST");
      if (await ledger.count({ where: { state: "ANOMALY" } }))
        throw new Problem("PRICING_REVIEW");
      for (const [where, limit, code] of [
        [{}, c.total, "TOTAL_LIMIT"],
        [{ session }, c.session, "SESSION_LIMIT"],
        ...(run ? [[{ category }, run.cap, "RUN_LIMIT"] as const] : []),
      ] as const) {
        const totals = await ledger.aggregate({
          where,
          _sum: { chargedNano: true },
          _count: true,
        });
        if (
          (totals._sum.chargedNano ?? 0n) + bound.reservedNano > limit ||
          (code === "RUN_LIMIT" && run && totals._count >= run.calls)
        )
          throw new Problem(code);
      }
      return ledger.create({
        data: {
          id,
          session,
          category,
          model: luna.model,
          pricing: luna.version,
          ...bound,
          chargedNano: bound.reservedNano,
        },
      });
    },
    { isolationLevel: "ReadCommitted", maxWait: 1400, timeout: 1800 },
  );
}

const count = z.int().min(0).max(10000000);
const receipt = z.object({
  input_tokens: count.positive(),
  output_tokens: count,
  total_tokens: count,
  input_tokens_details: z.object({
    cached_tokens: count,
    cache_write_tokens: count,
    cache_write_tokens_details: z
      .object({ ttl_12h_tokens: count, ttl_30m_tokens: count })
      .nullish(),
  }),
  output_tokens_details: z.object({ reasoning_tokens: count }),
});
export function bill(raw: unknown) {
  const r = receipt.safeParse(raw);
  if (!r.success) return;
  const {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    total_tokens,
    input_tokens_details: d,
    output_tokens_details: { reasoning_tokens: reasoning },
  } = r.data;
  const {
    cached_tokens: cachedTokens,
    cache_write_tokens: writeTokens,
    cache_write_tokens_details: split,
  } = d;
  if (
    total_tokens !== inputTokens + outputTokens ||
    cachedTokens + writeTokens > inputTokens ||
    reasoning > outputTokens ||
    (split && split.ttl_12h_tokens + split.ttl_30m_tokens !== writeTokens)
  )
    return;
  const shortWrites = split?.ttl_30m_tokens ?? 0;
  const inputNano =
    BigInt(inputTokens - cachedTokens - writeTokens) * luna.input +
    BigInt(cachedTokens) * luna.cached +
    BigInt(shortWrites) * luna.shortWrite +
    BigInt(writeTokens - shortWrites) * luna.longWrite;
  // Reasoning tokens are already included in output_tokens.
  const outputNano = BigInt(outputTokens) * luna.output;
  return {
    inputTokens,
    outputTokens,
    cachedTokens,
    writeTokens,
    shortWrites,
    reasoning,
    inputNano,
    outputNano,
    chargedNano: inputNano + outputNano,
  };
}
export async function reconcile(
  db: PrismaClient,
  hold: OpenAIUsage,
  raw: unknown,
  error?: string,
  requestId?: string,
  durationMs?: number,
) {
  if (hold.pricing !== luna.version || hold.model !== luna.model)
    throw new Problem("PRICING_REVIEW");
  const cost = bill(raw);
  const anomaly =
    cost &&
    (cost.inputTokens > hold.inputBound ||
      cost.outputTokens > hold.outputBound ||
      cost.chargedNano > hold.reservedNano);
  const state = !cost ? "UNRESOLVED" : anomaly ? "ANOMALY" : "SETTLED";
  const providerId =
    requestId && /^req_[a-zA-Z0-9_-]{4,96}$/.test(requestId)
      ? requestId
      : undefined;
  const updated = await db.$transaction(async (tx) => {
    await lock(tx);
    return tx.openAIUsage.updateMany({
      where: { id: hold.id, state: { in: ["RESERVED", "UNRESOLVED"] } },
      data: {
        ...cost,
        state,
        error: error ?? (!cost ? "USAGE_UNKNOWN" : undefined),
        providerId,
        durationMs,
        resolvedAt: cost ? new Date() : undefined,
      },
    });
  });
  if (updated.count !== 1) throw new Problem("LEDGER_CONFLICT");
  if (anomaly) throw new Problem("PRICING_REVIEW");
  return cost;
}
