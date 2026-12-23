import { z } from "zod";
export { styles, foodWords, knownCuisines, matchesTaste } from "./options";
export const preference = z.strictObject({
  kind: z.enum(["dish", "restaurant", "cuisine", "style", "typical"]),
  value: z.string().trim().min(1).max(90),
  weight: z.enum(["like", "dislike", "exclude"]),
});
export const signal = preference.extend({
  source: z.enum(["saved", "feedback"]),
  at: z.iso.datetime(),
});
export type Signal = z.infer<typeof signal>;
export type Preference = z.infer<typeof preference>;
export const tasteEdit = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("settings"),
    key: z.enum([
      "rememberTaste",
      "learnFeedback",
      "pauseSuggestions",
      "preferenceMemory",
    ]),
    enabled: z.boolean(),
  }),
  z.strictObject({ action: z.literal("save"), item: preference }),
  z.strictObject({ action: z.literal("remove"), item: signal }),
  z.strictObject({
    action: z.literal("reset"),
    scope: z.enum(["feedback", "inferred", "all"]),
    confirmed: z.literal(true),
  }),
  z.strictObject({ action: z.literal("disable") }),
]);
