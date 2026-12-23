import { timingState } from "./temporal";
import { z } from "zod";
import { limits, diets } from "@twiggy/contracts";
import * as s from "../mcp/schemas";
export const states = z.enum([
  "IDLE",
  "DISCOVERING",
  "AWAITING_CLARIFICATION",
  "SHOWING_RECOMMENDATIONS",
  "EDITING_CART",
  "AWAITING_CONFIRMATION",
  "AWAITING_SECOND_CONFIRMATION",
  "ORDER_PLACED",
  "TRACKING_ORDER",
  "ORDER_CANCELLED",
  "RECOVERABLE_ERROR",
]);
export const categories = [
  "sweet",
  "dessert",
  "savoury",
  "light",
  "filling",
  "snack",
  "breakfast",
  "lunch",
  "dinner",
  "healthy",
  "comfort",
] as const;
export type Category = (typeof categories)[number];
export const preferences = limits.extend({
  heatOrder: z.enum(["highest", "lowest"]).optional(),
  taste_preferences: z.array(z.enum(categories)).max(11).optional(),
  priority: z.enum(["eta", "price", "rating", "value"]).optional(),
  price_priority: z.enum(["low_importance", "cheapest"]).optional(),
  delivery_priority: z.literal("fastest").optional(),
  diet: z.enum(diets).optional(),
  cuisine: z.string().max(100).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  people: z.int().positive().optional(),
  around: z.number().optional(),
});
const option =
  s.discovery.shape.restaurants.element.shape.dishes.element.extend({
    restaurant_id: z.string(),
    restaurant: z.string(),
    cuisine: z.string(),
    why: z.string().array(),
    context: z
      .object({
        venueRating: z.number().optional(),
        profileRevision: z.int().optional(),
        mealHint: z.string().array().optional(),
        posted: z.string().optional(),
        familiar: z.boolean().optional(),
        preferred: z.boolean().optional(),
        budget: z.number().optional(),
        exclusions: z.string().array().optional(),
        language: z.enum(["en", "hi"]).optional(),
        portions: z.number(),
        filters: preferences,
      })
      .optional(),
  });
const transactionBase = z.object({
  version: z.int(),
  created: z.number(),
  expires: z.number(),
  source: z.string(),
  items: s.basket.shape.items,
  total: z.number(),
});
const line = s.basket.shape.items.element;
export const transaction = z.discriminatedUnion("kind", [
  transactionBase.extend({
    kind: z.literal("switch"),
    proposal: z.string(),
    target: z.string(),
    item: line,
  }),
  transactionBase.extend({
    kind: z.literal("budget"),
    item: line,
    operation: z.enum(["add", "set", "swap"]),
    replace: z.string().optional(),
    cap: z.number(),
    gap: z.number(),
    proposed: z.number(),
    lower: z.number().nullable(),
    request: z.number().optional(),
    profileBudget: z.number(),
  }),
  transactionBase.extend({
    kind: z.literal("allergy"),
    item: line,
    excluded: z.string().array(),
  }),
  transactionBase.extend({
    kind: z.literal("line"),
    operation: z.enum(["SET_QUANTITY", "REMOVE_ITEM", "SWAP_ITEM"]),
    quantity: z.number().optional(),
    delta: z.number().optional(),
    factor: z.number().optional(),
    retain: z.boolean().optional(),
    target: z.string().optional(),
  }),
  transactionBase.extend({ kind: z.literal("clear") }),
  transactionBase.extend({ kind: z.literal("quantity"), dish: z.string() }),
  transactionBase.extend({
    kind: z.literal("replacement"),
    dish: z.string(),
    quantity: z.number(),
  }),
]);
export type Transaction = z.infer<typeof transaction>;
export type CardData =
  | Exclude<Transaction, { kind: "switch" }>
  | Omit<Extract<Transaction, { kind: "switch" }>, "proposal">;
const plan = z.object({
  course: z
    .object({
      mainMin: z.number().optional(),
      mainMax: z.number().optional(),
      starterMax: z.number().optional(),
    })
    .optional(),
  inherited: limits.optional(),
  lines: z.array(
    z.object({ dish: option, quantity: z.int(), role: z.string() }),
  ),
  total: z.number(),
  preferred: z.boolean().optional(),
  remaining: z.number(),
  eta: z.number(),
  version: z.int(),
  created: z.number(),
  existing: z.number(),
  switching: z.boolean(),
  proposal: z.string().optional(),
});
export type Plan = z.infer<typeof plan>;
export const memory = z.object({
  chatTaste: z.record(z.string(), z.enum(["like", "dislike"])).optional(),
  discoveryBudget: z.boolean().optional(),
  budgetScope: z.number().optional(),
  temporaryTarget: z.number().optional(),
  rejectedCuisines: z.string().array().optional(),
  plan: plan.optional(),
  previousChoices: option.array().max(6).optional(),
  surprises: z.string().array().max(20).optional(),
  timing: timingState.optional(),
  state: states.default("IDLE"),
  filters: preferences.default({}),
  transaction: transaction.optional(),
  rejectedFamilies: z.string().array().max(30).default([]),
  rejectedVenues: z.string().array().max(20).default([]),
  rejectedSizes: z.string().array().max(12).default([]),
  rejected: z.string().array().max(30).default([]),
  choices: option.array().max(6).default([]),
  language: z.enum(["en", "hi"]).default("en"),
  selected: z.string().optional(),
  earlier: option.optional(),
  activeLine: z.string().optional(),
  lastMutation: z
    .object({
      operation: z.string(),
      version: z.number(),
      dish: z.string().optional(),
    })
    .optional(),
  servings: z.int().min(1).max(50).optional(),
  variant: z.enum(["regular", "large", "combo", "special"]).optional(),
  excludedTerms: z.array(z.string()).max(24).default([]),
  pinnedVenue: z.string().optional(),
  awaitingAllergens: z.boolean().optional(),
  pendingEach: z.number().optional(),
  pendingDelta: z.int().optional(),
  restaurant: z.string().optional(),
  lastEdit: z.string().optional(),
  version: z.int().optional(),
  clarification: z.string().optional(),
  alternativeStyle: z.enum(["light", "snack"]).optional(),
  stage: z.union([z.literal(1), z.literal(2)]).optional(),
  order: z.uuid().optional(),
  subject: z.string().optional(),
  quantity: z.int().optional(),
  pendingEdit: z.enum(["SET_QUANTITY", "REMOVE_ITEM", "SWAP_ITEM"]).optional(),
});
export type Memory = z.infer<typeof memory>;
export type Choice = z.infer<typeof option>;
export type Basket = z.infer<typeof s.basket>;
export type Order = z.infer<typeof s.receipt>;
export type Profile = {
  revision?: number;
  id: string;
  diet: (typeof diets)[number];
  allergens: string[];
  account?: { ownerId: string } | null;
  budgetPaise: number;
  city: string;
};
export type Card = Basket & {
  stage: 1 | 2;
  renderId: string;
  expires_at: string;
  requires_second_confirmation: boolean;
};
export type Trace = {
  tool: string;
  purpose: string;
  args: Record<string, unknown>;
  duration: number;
  success: boolean;
  summary: string;
};
export type Usage = {
  provider: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  attemptedProvider?: string;
  timeline?: Record<string, number>;
  modelMs: number;
  firstMs: number;
  totalMs: number;
  tools: number;
  mcpMs: number;
  retries: number;
  providerError?: string;
  failures?: string[];
  interpretation?: Record<string, unknown>;
  ranking?: {
    eligibleDigest?: string;
    rankedDigest?: string;
    fetched: number;
    eligible: number;
    complete: boolean;
    priority: string;
    rejected: number;
    top: string[];
  };
  costUsd: number | null;
};
export type Events = {
  provider_started: { provider: string };
  message_started: { revision: number; provider: string };
  assistant_delta: { text: string };
  tool_started: Pick<Trace, "tool" | "purpose" | "args">;
  tool_completed: Trace;
  meal_plan: Plan & { requiresSwitch: boolean };
  recommendations: Choice[];
  comparison: Choice[];
  transaction: CardData;
  recovery: {
    gap: number;
    total: number;
    limit: number;
    alternatives: string[];
  };
  clarification_required: { question: string };
  cart_updated: Basket;
  preview_ready: Card;
  second_confirmation_required: Card;
  order_placed: Order;
  order_status_updated: Order;
  error: { code: string };
  message_completed: { revision: number; state: string; usage: Usage };
};
export type Event = {
  [K in keyof Events]: { type: K; data: Events[K] };
}[keyof Events];
export type Emit = (event: Event) => void;
export class Problem extends Error {
  constructor(
    public code: string,
    public details?: z.infer<typeof s.failure>,
  ) {
    super(code);
  }
}
export function transition(m: Memory, to: Memory["state"]) {
  const restricted: Partial<Record<Memory["state"], Memory["state"][]>> = {
    AWAITING_SECOND_CONFIRMATION: ["AWAITING_CONFIRMATION"],
    ORDER_PLACED: ["AWAITING_CONFIRMATION", "AWAITING_SECOND_CONFIRMATION"],
  };
  if (restricted[to] && !restricted[to]?.includes(m.state))
    throw new Problem("INVALID_TRANSITION");
  if (
    (to === "ORDER_CANCELLED" ||
      to === "ORDER_PLACED" ||
      to === "TRACKING_ORDER") &&
    !m.order
  )
    throw new Problem("ORDER_REQUIRED");
  if (to === "SHOWING_RECOMMENDATIONS" && !m.choices.length)
    throw new Problem("NO_OPTIONS");
  m.state = states.parse(to);
  if (!to.startsWith("AWAITING_")) {
    delete m.stage;
    delete m.clarification;
  }
}
export function setting(key: string, def: number, max: number) {
  const n = Number(process.env[key]);
  return Number.isInteger(n) && n > 0 ? Math.min(max, n) : def;
}
export const timeout = () => setting("GENIE_REQUEST_TIMEOUT_MS", 25000, 60000);
export const json = (v: unknown) => JSON.parse(JSON.stringify(v));
