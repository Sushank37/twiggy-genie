// Only exact, standalone utterances can select a decision button.
export const affirmative = (s: string) =>
  /^(?:yes|confirm|confirm order|place (?:the |my )?order|go ahead|haan(?: order kar do)?|kar do|order kar do|हाँ|हां|पुष्टि करें)[.!।]?$/i.test(
    s.trim(),
  );
export const cancelIntent = (s: string) =>
  /^(?:please )?(?:cancel (?:my |the |this )?(?:current )?order|order cancel kar do|मेरा ऑर्डर रद्द करो)[.!।]?$/i.test(
    s.trim(),
  );
export type VoiceReview =
  | { action: "message" }
  | { action: "approve"; renderId: string; stage: 1 | 2 }
  | { action: "cancel"; orderId: string };
