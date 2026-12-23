import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";
import type { Conversation } from "@prisma/client";
import { Problem, type Memory, type Basket, type Card } from "./state";
import type { Channel } from "./mcp-client";
const key = process.env.GENIE_APPROVAL_KEY
  ? Buffer.from(process.env.GENIE_APPROVAL_KEY, "hex")
  : randomBytes(32);
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const clear = {
  approval: null,
  expiresAt: null,
  ackDigest: null,
  renderId: null,
};
export type Pending = { approval: string; expiresAt: Date; renderId: string };
type Snapshot = Basket & {
  stage: 1 | 2;
  expires_at: string;
  confirmation_id: string;
  requires_second_confirmation: boolean;
  code: string;
  instruction: string;
};
export function seal(p: Snapshot, id: string, revision: number) {
  const renderId = randomUUID(),
    iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(
    Buffer.from([id, revision, renderId, p.stage, p.version].join("/")),
  );
  const ciphertext = Buffer.concat([
    iv,
    cipher.update(p.confirmation_id),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const card: Card = { ...p, renderId };
  for (const k of ["confirmation_id", "code", "instruction"])
    Reflect.deleteProperty(card, k);
  return {
    card,
    pending: {
      renderId,
      approval: ciphertext.toString("base64"),
      expiresAt: new Date(p.expires_at),
    },
  };
}
import { affirmative, type VoiceReview } from "@twiggy/contracts/options";
export { affirmative };
export async function approve(
  channel: Channel,
  row: Conversation,
  m: Memory,
  input: {
    text: string;
    ack?: string;
    source?: string;
    voiceReview?: VoiceReview;
  },
) {
  if (
    !affirmative(input.text) ||
    (input.source === "voice" &&
      (input.voiceReview?.action !== "approve" ||
        input.voiceReview.renderId !== row.renderId ||
        input.voiceReview.stage !== m.stage)) ||
    !row.approval ||
    !row.renderId ||
    !row.expiresAt ||
    !row.ackDigest ||
    !input.ack ||
    digest(input.ack) !== row.ackDigest ||
    !m.stage ||
    m.state !==
      (m.stage === 1 ? "AWAITING_CONFIRMATION" : "AWAITING_SECOND_CONFIRMATION")
  )
    throw new Problem("FRESH_APPROVAL_REQUIRED");
  if (+row.expiresAt <= Date.now()) throw new Problem("CONFIRMATION_EXPIRED");
  const cart = await channel.call("view_cart", {});
  if (cart.reasons.includes("DEADLINE_EXCEEDED"))
    throw new Problem("DEADLINE_EXCEEDED");
  if (cart.version !== m.version || !cart.checkout_eligible)
    throw new Problem("CART_CHANGED");
  const bytes = Buffer.from(row.approval, "base64");
  let proof: string;
  try {
    const dec = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    dec.setAAD(
      Buffer.from(
        [row.id, row.revision, row.renderId, m.stage, m.version].join("/"),
      ),
    );
    dec.setAuthTag(bytes.subarray(-16));
    proof = Buffer.concat([
      dec.update(bytes.subarray(12, -16)),
      dec.final(),
    ]).toString();
  } catch {
    throw new Problem("FRESH_APPROVAL_REQUIRED");
  }
  return channel.call("place_order", { confirmation_id: proof });
}
