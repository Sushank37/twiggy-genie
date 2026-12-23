import { z } from "zod";
import { allergens, diets } from "./options";
const id = z.uuid(),
  str = z.string(),
  amount = z.int().min(1).max(10000000),
  short = str.trim().max(60);
export const nickname = short
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{M} .'’\d-]+$/u);
export const config = z.strictObject({
  name: short.min(2),
  size: z.int().min(2).max(12),
  budget: amount,
  target: amount.optional(),
  cap: amount.optional(),
  meal: short.default(""),
  cuisine: short.default(""),
  fast: z.boolean().default(false),
  deadline: z.iso.datetime().optional(),
  allow: z.boolean().default(true),
  equal: z.boolean().default(false),
});
export const prefs = z.strictObject({
  unresolved: z.boolean().optional(),
  diet: z.enum(diets),
  allergens: z.array(z.enum(allergens)).max(7),
  limit: amount.optional(),
  taste: short.default(""),
  cuisine: short.default(""),
  avoid: short.default(""),
});
export type Config = z.infer<typeof config>;
export type Preferences = z.infer<typeof prefs>;
const dish = str.regex(/^D\d{4}$/),
  restaurant = str.regex(/^R\d{3}$/),
  quantity = z.int().min(1).max(50);
const line = z.strictObject({
  id,
  owner: id,
  dish,
  quantity,
  to: z.array(id).min(1).max(12),
  sponsor: z.boolean(),
});
export const linesSchema = z.array(line).max(60);
export type Line = z.infer<typeof line>;
const simple = <T extends string>(op: T) =>
  z.strictObject({ op: z.literal(op) });
const key = str.length(43);
export const commerceActions = {
  search_restaurants: z.strictObject({
    op: z.literal("plan"),
    restaurant: restaurant.optional(),
    dish: dish.optional(),
    everyone: z.boolean().optional(),
  }),
  get_menu: z.strictObject({
    op: z.literal("menu"),
    query: short,
    shared: z.boolean().optional(),
  }),
  view_cart: simple("view"),
  add_to_cart: z.union([
    z.strictObject({
      op: z.literal("line"),
      id: id.optional(),
      dish,
      quantity,
      to: line.shape.to,
      sponsor: z.boolean().default(false),
    }),
    z.strictObject({ op: z.literal("remove"), id }),
    z.strictObject({ op: z.literal("apply"), plan: str.length(64) }),
  ]),
  preview_order: simple("preview"),
  place_order: z.strictObject({
    op: z.literal("approve"),
    proof: key,
    ack: key,
  }),
  track_order: simple("track"),
  cancel_order: simple("cancel"),
};
export const coordination = z.union([
  z.strictObject({
    op: z.enum([
      "lock",
      "reopen",
      "end",
      "invite",
      "revoke",
      "leave",
      "close",
      "withdraw",
      "ready",
    ]),
  }),
  z.strictObject({ op: z.literal("config"), config }),
  z.strictObject({ op: z.literal("preferences"), prefs }),
  z.strictObject({ op: z.literal("kick"), seat: id }),
  z.strictObject({ op: z.literal("vote"), plan: str.length(64).nullable() }),
  z.strictObject({ op: z.literal("ack"), proof: key }),
]);
export const operation = z.union([
  coordination,
  ...Object.values(commerceActions),
]);
export type Action = z.infer<typeof operation>;
export const groupInput = (action: z.ZodType) =>
  z.strictObject({ group_id: id, version: z.int().positive(), action });
const food = z.object({
  dish,
  name: str,
  restaurant,
  venue: str,
  cuisine: str,
  rating: z.number(),
  stars: z.number(),
  spice: z.int(),
  diet: str,
  jain: z.boolean(),
  allergens: str.array(),
  price: amount,
  eta: z.int(),
});
export type Food = z.infer<typeof food>;
const bill = z.object({
  total: z.int(),
  eta: z.int(),
  costs: z.record(id, z.int()),
  items: z.array(food.extend(line.shape)),
  issues: str.array(),
});
export type Bill = z.infer<typeof bill>;
export const planSchema = bill.extend({
  key: str,
  labels: str.array(),
  matches: z.int(),
  votes: z.int(),
});
export type Plan = z.infer<typeof planSchema>;
export const togetherResult = z.object({
  together: z.object({
    version: z.int(),
    message: str,
    plans: z.array(planSchema).optional(),
    menu: food.array().optional(),
    bill: bill.optional(),
    proof: key.optional(),
    stage: z.int().optional(),
    until: str.optional(),
    status: str.optional(),
    events: z.array(z.object({ status: str, time: str })).optional(),
  }),
});
export type Outcome = z.infer<typeof togetherResult>["together"];
export const toolFor = (action: Action) =>
  Object.entries(commerceActions).find(
    ([, schema]) => schema.safeParse(action).success,
  )?.[0];
export const command = z.strictObject({
  version: z.int().positive(),
  action: operation,
});
