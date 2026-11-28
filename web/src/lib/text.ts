/** Pure text helpers (no I/O): verification folding and display direction. */

const TASHKEEL = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;
const TATWEEL = /ـ/g;
const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const PUNCTUATION = /[«»"“”'‘’.,،؛;:!?؟()\[\]{}\-–—_/\\]/g;

export function foldDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (ch) => {
    const arabic = ARABIC_INDIC_DIGITS.indexOf(ch);
    return String(arabic >= 0 ? arabic : PERSIAN_DIGITS.indexOf(ch));
  });
}

/**
 * Folds forms that do not change meaning: tashkeel, tatweel, alef/yaa/taa-marbuta variants,
 * Arabic-Indic digits, case, punctuation, and whitespace. Never drops words or numbers.
 */
export function normalizeText(text: string): string {
  return foldDigits(text.normalize("NFKC"))
    .replace(TASHKEEL, "")
    .replace(TATWEEL, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(PUNCTUATION, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Check 1 of the anti-hallucination gate: the item's quote must exist inside its clause. */
export function quoteInClause(quote: string, clauseQuote: string): boolean {
  const q = normalizeText(quote);
  return q.length >= 3 && normalizeText(clauseQuote).includes(q);
}

const RTL_SCRIPT = /\p{Script=Arabic}|\p{Script=Hebrew}/u;
const LETTER = /\p{L}/u;

/**
 * Direction of a text by its first strong character (the first letter), like the `dir="auto"` heuristic:
 * Arabic or Hebrew script → rtl, any other letter → ltr. Digits, punctuation and marks are skipped; text
 * with no letter defaults to ltr. Used to pick a content-direction arrow regardless of the UI language.
 */
export function textDirection(text: string): "rtl" | "ltr" {
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    return RTL_SCRIPT.test(ch) ? "rtl" : "ltr";
  }
  return "ltr";
}

/** Joins ordered steps with an arrow that follows the content's direction: ← for RTL content, → for LTR. */
export function joinOrderedSteps(steps: readonly string[]): string {
  const arrow = textDirection(steps.join(" ")) === "rtl" ? "←" : "→";
  return steps.join(` ${arrow} `);
}

/** Joins correct option texts with a separator that follows the content's direction: "، " for RTL, ", " for LTR. */
export function joinOptionTexts(texts: readonly string[]): string {
  const separator = textDirection(texts.join(" ")) === "rtl" ? "، " : ", ";
  return texts.join(separator);
}
