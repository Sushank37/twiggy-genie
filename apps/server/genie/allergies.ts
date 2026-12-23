import { allergen, mentionedAllergens } from "@twiggy/contracts";

// Work on normalized text only. A dish containing a named allergen isn't
// by itself a request to exclude it. Short lists can answer a question.
export function disclosure(t: string, awaiting = false, prior = false) {
  const names = mentionedAllergens(t);
  const medical =
    /\b(?:allerg\w*|intoleran\w*|sensitive to|(?:can't|cannot|can not|unable to) (?:eat|have|tolerate|consume))\b/.test(
      t,
    );
  const exclusion =
    /\b(?:without|no|exclude|avoid|leave out|omit|bina|skip|nahi|na ho|free|don't want|do not want|mat)\b/.test(
      t,
    );
  const continuation =
    prior && /^(?:and|also|aur|plus)\b|\b(?:too|as well|bhi|either)$/.test(t);
  const list =
    (awaiting || continuation) &&
    names.length > 0 &&
    t
      .replace(/\b(?:also|too|please|as well|bhi|either)\b/g, " ")
      .split(/[,/&+]|\b(?:and|or|aur|plus)\b/)
      .map((part) => part.trim())
      .filter(Boolean)
      .every(
        (part) =>
          part === "nuts" || part === "nut" || allergen.safeParse(part).success,
      );
  // Keep recognized exclusions even if another part of the disclosure is unresolved.
  const phrase = t
    .match(/\b(?:allergic|allergy|intolerant|sensitive) to (.+)$/)?.[1]
    ?.split(/\b(?:so|please|but|suggest|show|find|can you|i want)\b/)[0];
  const unknownList = phrase
    ?.split(/[,/&+]|\b(?:and|or|aur|plus)\b/)
    .map((part) => part.trim())
    .filter(Boolean)
    .some((part) => !mentionedAllergens(part).length);
  const outsideVocabulary =
    /\b(?:sesame|til|mustard|sarson|celery|lupin|sulphites?|sulfites?|kiwi|mango|strawberr(?:y|ies)|latex|buckwheat)\b/.test(
      t,
    );
  return {
    exclusions: medical || exclusion || list ? names : [],
    unresolved:
      medical && (!names.length || outsideVocabulary || !!unknownList),
  };
}
