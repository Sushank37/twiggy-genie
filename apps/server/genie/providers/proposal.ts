import { z } from "zod";
import { frame, parseTurn, type Frame } from "../intent";
import { memory, Problem, type Memory, type Usage } from "../state";
export type Provider = {
  name: string;
  interpret: (
    text: string,
    memory: Memory,
    local: Frame,
    signal: AbortSignal,
    usage: Usage,
    key?: import("./openai/ledger").TurnKey,
  ) => Promise<Frame>;
};
export const deterministic: Provider = {
  name: "deterministic",
  interpret: async (_t, _m, local) => local,
};
const proposals = z.strictObject({
  name: z.literal("interpret_request"),
  args: frame,
});
export function validateProposal(
  output: unknown,
  local: Frame,
  text: string,
  usage?: Usage,
  previous: Memory["filters"] = {},
): Frame {
  const raw = z
    .object({ args: z.object({ filters: z.object({ diet: z.string() }) }) })
    .safeParse(output);
  if (raw.success) {
    const diet = raw.data.args.filters.diet.toLowerCase().replace(/[ -]/g, "");
    const aliases: Record<string, string> = {
      vegetarian: "veg",
      nonvegetarian: "nonveg",
    };
    const normalized = aliases[diet] ?? diet;
    if (
      typeof normalized === "string" &&
      ["veg", "nonveg", "jain", "eggetarian"].includes(normalized)
    ) {
      const copy = structuredClone(output) as typeof raw.data;
      copy.args.filters.diet = normalized;
      output = copy;
    }
  }
  const p = proposals.safeParse(output);
  if (!p.success) throw new Problem("INVALID_PROPOSAL");
  const a = p.data.args;
  if (usage?.interpretation) usage.interpretation.proposed = summary(a);
  if (
    ![
      "DISCOVER",
      "RECOMMEND",
      "GET_MENU",
      "MODIFY_CONSTRAINTS",
      "CLARIFY",
      "GENERAL_CONVERSATION",
      "COMPARE_OPTIONS",
    ].includes(a.intent) &&
    a.intent !== local.intent
  )
    throw new Problem("INVALID_PROPOSAL");
  for (const v of [a.dish, a.venue])
    if (
      v &&
      /\b[DR]\d{3,4}\b/i.test(v) &&
      !text.toLowerCase().includes(v.toLowerCase())
    )
      throw new Problem("INVALID_PROPOSAL");
  // Product filters need positive evidence in this turn. The controller
  // already parsed synonyms, units, polarity and disclosure context. For
  // standalone provider callers reconstruct that evidence from the text.
  const f = {
    ...(local.filters ??
      parseTurn(text, memory.parse({ filters: previous })).filters),
  };
  // Delivery timestamps are owned by the clock-aware controller.
  delete f.deliver_by;
  if (usage?.interpretation) {
    const keys = new Set([...Object.keys(a.filters ?? {}), ...Object.keys(f)]);
    usage.interpretation.reconciledFields = [...keys].filter(
      (key) =>
        JSON.stringify(a.filters?.[key as keyof typeof f]) !==
        JSON.stringify(f[key as keyof typeof f]),
    );
  }
  if (
    local.intent === "ADD_ITEM" &&
    a.dish &&
    !local.dish &&
    !text.toLowerCase().includes(a.dish.toLowerCase())
  )
    throw new Problem("INVALID_PROPOSAL");
  if (
    local.intent === "ADD_ITEM" &&
    a.venue &&
    !local.venue &&
    !text.toLowerCase().includes(a.venue.toLowerCase())
  )
    throw new Problem("INVALID_PROPOSAL");
  const literal = (name?: string) =>
    name && text.toLowerCase().includes(name.toLowerCase()) ? name : undefined;
  const read = local.intent === "DISCOVER";
  const freeForm =
    local.dish &&
    !local.dish.match(/^D\d+$/) &&
    text.toLowerCase().trim().startsWith(local.dish);
  const inferred =
    read &&
    freeForm &&
    (f.taste_preferences?.length ||
      f.priority ||
      f.min_spice !== undefined ||
      f.max_spice !== undefined);
  const dish = read
    ? inferred
      ? literal(a.dish)
      : (local.dish ?? literal(a.dish))
    : local.dish;
  return frame.parse({
    ...local,
    dish,
    venue: local.venue ?? (read ? literal(a.venue) : undefined),
    filters: f,
    intent:
      read &&
      [
        "DISCOVER",
        "RECOMMEND",
        "MODIFY_CONSTRAINTS",
        "CLARIFY",
        "GENERAL_CONVERSATION",
      ].includes(a.intent)
        ? a.intent
        : local.intent,
    language: local.language ?? a.language ?? "en",
  });
}
// Keep diagnostics restricted to numeric fields and typed categories. Never echo free-form model strings.
export function summary(a: Frame) {
  const { cuisine, ...filters } = a.filters ?? {};
  return {
    intent: a.intent,
    language: a.language,
    filters,
    hasCuisine: !!cuisine,
    hasDish: !!a.dish,
    hasVenue: !!a.venue,
    adjust: a.adjust,
    quantity: a.quantity,
    ref: a.ref,
  };
}
// Model output is semantic only. References, quantities and edits belong
// to the deterministic planner. Even a direct order only needs food slots.
export function allowed(hasChoices: boolean, explicitAdd: boolean) {
  return [
    "DISCOVER",
    "RECOMMEND",
    "GET_MENU",
    "CLARIFY",
    "MODIFY_CONSTRAINTS",
    ...(hasChoices ? ["COMPARE_OPTIONS"] : []),
    ...(explicitAdd ? ["ADD_ITEM"] : []),
  ];
}
