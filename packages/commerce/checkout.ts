import { paise } from "@twiggy/contracts";
import { state, quote, guard, save, type State, type CartView } from "./cart";
import {
  locked,
  invalidate,
  secret,
  digest,
  fingerprint,
  Fault,
  json,
} from "./core";
import { due, track, scheduled } from "./lifecycle";
const high = (view: CartView) => paise(view.total_inr) > 200000;
function binding(s: State, view: CartView, stage: number) {
  return fingerprint({
    ownerId: s.p.id,
    cartId: s.c.id,
    revision: s.p.revision,
    policy: 2,
    stage,
    view,
  });
}
async function challenge(s: State, view: CartView, stage: number) {
  const confirmation_id = secret();
  const expires_at = new Date(Date.now() + 300000);
  await s.tx.orderConfirmation.create({
    data: {
      digest: digest(confirmation_id),
      cartId: s.c.id,
      version: s.c.version,
      binding: binding(s, view, stage),
      stage,
      expiresAt: expires_at,
    },
  });
  return {
    ...view,
    confirmation_id,
    expires_at,
    stage,
    requires_second_confirmation: high(view),
    code:
      stage === 2 ? "SECOND_CONFIRMATION_REQUIRED" : "CONFIRMATION_REQUIRED",
  };
}
export function preview(ownerId: string, version?: number) {
  return locked(ownerId, async (tx) => {
    const s = await state(tx, ownerId);
    if (version !== undefined && s.c.version !== version)
      throw new Fault("CART_CHANGED");
    const { view, lines } = await quote(s);
    await guard(s, view, lines);
    await invalidate(tx, s.c.id);
    return challenge(s, view, 1);
  });
}
export type Preview = Awaited<ReturnType<typeof preview>>;
export async function place(ownerId: string, confirmationId: string) {
  const result = await locked(ownerId, async (tx) => {
    const s = await state(tx, ownerId);
    const key = digest(confirmationId);
    const record = await tx.orderConfirmation.findUnique({
      where: { digest: key },
    });
    if (!record || record.cartId !== s.c.id)
      throw new Fault("CONFIRMATION_INVALID");
    if (record.usedAt) throw new Fault("CONFIRMATION_ALREADY_USED");
    if (record.version !== s.c.version) throw new Fault("CART_CHANGED");
    if (record.invalidatedAt) {
      // An older, superseded preview must never retire its replacement.
      const current = await quote(s);
      await guard(s, current.view, current.lines);
      if (binding(s, current.view, record.stage) !== record.binding)
        throw new Fault("CART_CHANGED");
      throw new Fault("CONFIRMATION_INVALID");
    }
    if (record.expiresAt <= new Date()) throw new Fault("CONFIRMATION_EXPIRED");
    const { view, lines } = await quote(s);
    try {
      await guard(s, view, lines);
      if (binding(s, view, record.stage) !== record.binding)
        throw new Fault("CART_CHANGED");
    } catch (error) {
      if (!(error instanceof Fault)) throw error;
      // Commit invalidation even if a catalogue change is later reversed.
      await invalidate(tx, s.c.id);
      return { failure: error };
    }
    const now = new Date();
    const claim = await tx.orderConfirmation.updateMany({
      where: {
        digest: key,
        cartId: s.c.id,
        usedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });
    if (!claim.count) throw new Fault("CONFIRMATION_EXPIRED");
    if (high(view) && record.stage === 1)
      return { challenge: await challenge(s, view, 2) };
    const order = await tx.order.create({
      data: {
        ownerId,
        confirmationDigest: key,
        restaurantId: view.restaurant!.id,
        restaurantName: view.restaurant!.name,
        address: json(view.address),
        constraints: json(view.constraints),
        totalPaise: paise(view.total_inr),
        etaMinutes: view.eta_minutes,
        createdAt: now,
        dueAt: due(now),
        items: {
          create: lines.map(({ dish: d, quantity }) => ({
            dishId: d.id,
            name: d.name,
            pricePaise: d.pricePaise,
            quantity,
            dietary: json({
              veg_type: d.veg_type,
              jain_friendly: d.jain_friendly,
              allergens: d.allergens,
            }),
          })),
        },
        events: { create: { status: "PLACED", createdAt: now } },
      },
      select: { id: true },
    });
    await save(s, [], {});
    return { order };
  });
  if (result.failure) throw result.failure;
  if (result.challenge) return result.challenge;
  scheduled();
  return track(ownerId, result.order!.id);
}
