import type { Frame } from "../apps/server/genie/intent";
import {
  validateProposal,
  type Provider,
} from "../apps/server/genie/providers";
import type { Memory } from "../apps/server/genie/state";

// Local rehearsal, installed ONLY via the injected provider in the test listener.
// No live client, credential lookup or simulated provider_started event.
export function reason(enabled: boolean, state: Memory, local: Frame) {
  if (!enabled) return "off";
  if (
    state.pendingEdit ||
    local.ref ||
    local.adjust ||
    !["DISCOVER", "RECOMMEND", "MODIFY_CONSTRAINTS"].includes(local.intent) ||
    /^[DR]\d+$/i.test(local.dish ?? "")
  )
    return "controller";
  const count = Object.values(local.filters ?? {}).filter(
    (x) => x !== undefined && (!Array.isArray(x) || x.length),
  ).length;
  if (local.intent === "MODIFY_CONSTRAINTS" && state.choices.length)
    return "refinement";
  if (count >= 2) return "compound";
  if (local.intent === "DISCOVER" && !local.venue && !count)
    return "open-description";
  return "resolved";
}
export function offlineSelective(
  enabled: boolean,
  propose: (why: ReturnType<typeof reason>) => unknown,
): Provider {
  return {
    name: "deterministic",
    async interpret(text, m, local, signal, usage) {
      const why = reason(enabled, m, local);
      if (why === "off" || why === "controller" || why === "resolved")
        return local;
      signal.throwIfAborted();
      const raw = propose(why);
      try {
        return validateProposal(raw, local, text, usage, m.filters);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !("code" in error) ||
          error.code !== "INVALID_PROPOSAL"
        )
          throw error;
        return local;
      }
    },
  };
}
