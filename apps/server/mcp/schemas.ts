import { z } from "zod";
import { diets, dishId } from "@twiggy/contracts";
const str = z.string(),
  num = z.number(),
  int = z.int(),
  bool = z.boolean(),
  strings = str.array();
const money = num.min(0).max(1000000).multipleOf(0.01);
const spice = int.min(0).max(5);
const term = str.trim().min(1).max(100);
const restaurantId = str.regex(/^R\d{3}$/);
const restrictions = z.strictObject({
  diet: z.enum(diets).optional(),
  exclude_allergens: z.array(str.min(1).max(40)).max(24).optional(),
  max_price: money
    .describe("Inclusive INR ceiling per match or for the entire cart")
    .optional(),
  under_price: money.min(0.01).describe("Exclusive INR ceiling").optional(),
  deliver_by: z.iso
    .datetime()
    .describe("Latest estimated arrival as a UTC instant")
    .optional(),
  max_eta_minutes: int.min(0).max(1440).optional(),
  min_spice: spice.optional(),
  max_spice: spice.optional(),
});
export const searchInput = restrictions.extend({
  query: term.optional(),
  cuisine: term.optional(),
  veg: bool.optional(),
  min_rating: num.min(0).max(5).multipleOf(0.01).optional(),
  limit: int.min(1).max(100).optional(),
  cursor: str
    .regex(/^[1-9]\d{0,4}$/)
    .describe("Use next_cursor from the preceding page with unchanged filters")
    .optional(),
});
export const menuInput = searchInput.extend({ restaurant_id: restaurantId });
export const singleEdit = z.strictObject({
  dish_id: dishId,
  quantity: int.min(1).max(50).optional(),
  operation: z.enum(["add", "set", "remove", "swap"]).optional(),
  replace_dish_id: dishId.optional(),
  expected_cart_version: int.min(0).optional(),
  idempotency_key: str.regex(/^[\w.-]{1,100}$/).optional(),
  constraints: restrictions.optional(),
});
// Reuse the immutable, owner-scoped lines. The caller never supplies prices or quantities.
export const batchReorder = z.strictObject({
  operation: z.literal("reorder"),
  order_id: z
    .uuid()
    .describe(
      "Your previous order. Rebuild every line together in an empty cart.",
    ),
  expected_cart_version: int.min(0),
  idempotency_key: str.regex(/^[\w.-]{1,100}$/),
  constraints: restrictions.optional(),
});
export const editInput = z.discriminatedUnion("operation", [
  singleEdit,
  batchReorder,
  z.strictObject({
    operation: z.literal("meal"),
    items: z
      .array(
        z.strictObject({
          dish_id: dishId,
          quantity: int.min(1).max(50),
          expected_unit_inr: z.number().positive(),
        }),
      )
      .min(1)
      .max(6),
    proposal: str.regex(/^[a-f0-9]{64}$/).optional(),
    expected_cart_version: int.min(0),
    idempotency_key: str.regex(/^[\w.-]{1,100}$/),
    constraints: restrictions.optional(),
  }),
  z.strictObject({
    operation: z.literal("limit"),
    max_price: money,
    expected_cart_version: int.min(0),
    idempotency_key: str.regex(/^[\w.-]{1,100}$/),
  }),
  z.strictObject({
    operation: z.literal("deadline"),
    deliver_by: z.iso.datetime().nullable(),
    expected_cart_version: int.min(0),
    idempotency_key: str.regex(/^[\w.-]{1,100}$/),
  }),
  z.strictObject({
    operation: z.literal("switch"),
    dish_id: dishId,
    quantity: int.min(1).max(50),
    proposal: str.regex(/^[a-f0-9]{64}$/),
    expected_cart_version: int.min(0),
    idempotency_key: str.regex(/^[\w.-]{1,100}$/),
    constraints: restrictions.optional(),
  }),
  z.strictObject({
    operation: z.literal("retain"),
    dish_id: dishId,
    expected_cart_version: int.min(0),
    idempotency_key: str.regex(/^[\w.-]{1,100}$/),
    constraints: restrictions.optional(),
  }),
  z.strictObject({
    operation: z.literal("clear"),
    expected_cart_version: int.min(0),
    idempotency_key: str.regex(/^[\w.-]{1,100}$/),
  }),
]);
export const empty = z.strictObject({});
export const placeInput = z.strictObject({
  confirmation_id: str.min(1).max(128),
});
export const orderInput = z.strictObject({ order_id: z.uuid() });
export const cancelInput = orderInput.extend({
  reason: str.trim().min(1).max(240).optional(),
});
const timing = { prep_minutes: int, eta_minutes: int };
const dietary = {
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: bool,
  allergens: strings,
};
const dish = z.object({
  dish_id: dishId,
  name: str,
  price_inr: num,
  rating: num,
  ...dietary,
  spice_level: spice,
  ...timing,
  distance_km: num,
  travel_minutes: int,
  origin: str,
});
const restaurant = z.object({ restaurant_id: restaurantId, name: str });
const venue = restaurant.extend({
  city: str,
  cuisine: str,
  is_open: bool,
  open_hours: str,
  price_band: int,
  rating: num,
  dishes: dish.array(),
});
export const discovery = z.object({
  restaurants: venue.array(),
  total: int,
  limit: int,
  conflicting_allergens: strings.optional(),
  next_cursor: str.regex(/^[1-9]\d{0,4}$/).nullable(),
  reasons: strings,
});
const line = z.object({
  dish_id: dishId,
  name: str,
  quantity: int,
  unit_inr: num,
  line_inr: num,
});
const item = line.extend({
  ...dietary,
  spice_level: spice,
  ...timing,
  reasons: strings,
});
export const basket = z.object({
  cart_id: z.uuid(),
  version: int,
  restaurant: restaurant.nullable(),
  items: item.array(),
  subtotal_inr: num,
  total_inr: num,
  preferred_budget_inr: money.optional(),
  over_preferred_inr: num.nonnegative().optional(),
  remaining_inr: num,
  budget_inr: num,
  eta_minutes: int,
  diet: z.enum(diets),
  allergens: strings,
  constraints: restrictions,
  reasons: strings,
  checkout_eligible: bool,
  replayed: bool.optional(),
  address: z.object({ label: str, city: str }),
});
export const previewOutput = basket.extend({
  confirmation_id: str,
  expires_at: z.iso.datetime(),
  requires_second_confirmation: bool,
  stage: z.literal(1),
  code: z.literal("CONFIRMATION_REQUIRED"),
  instruction: str,
});
const status = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export const receipt = z.object({
  order_id: z.uuid(),
  address: z.object({ city: str, label: str }).optional(),
  restaurant,
  status,
  items: line.array(),
  total_inr: num,
  eta_minutes: int,
  events: z.array(z.object({ id: int, status, created_at: z.iso.datetime() })),
  can_cancel: bool,
});
export const cancelled = receipt.extend({ cancelled: z.literal(true) });
export const placement = z.union([
  receipt,
  previewOutput.extend({
    stage: z.literal(2),
    code: z.literal("SECOND_CONFIRMATION_REQUIRED"),
  }),
]);
export const failure = z.object({
  replacement: z
    .object({
      proposal: str,
      restaurant: z.object({ id: restaurantId, name: str }),
      item,
      version: int,
    })
    .optional(),
  focus: item.optional(),
  code: str,
  message: str,
  action: str.optional(),
  reasons: strings.optional(),
  items: item.array().optional(),
  version: int.optional(),
  current_restaurant: str.optional(),
  dish_ids: strings.optional(),
  proposed_inr: num.optional(),
  budget_inr: num.optional(),
  shortfall_inr: num.optional(),
  dish_id: dishId.optional(),
  lower_quantity: int.nullable().optional(),
  alternatives: z
    .array(
      z.object({
        dish_id: dishId,
        name: str,
        quantity: int,
        unit_inr: num,
        total_inr: num,
      }),
    )
    .optional(),
});
