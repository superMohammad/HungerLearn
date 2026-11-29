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

/** The words of an already-normalized text (whitespace-split, empty tokens dropped). */
function wordsOf(normalized: string): string[] {
  return normalized.split(" ").filter((word) => word !== "");
}

/** A quote must carry at least three words, so a single word can no longer pass the quote check. */
export function quoteTooShort(quote: string): boolean {
  return wordsOf(normalizeText(quote)).length < 3;
}

/** Check 1 of the anti-hallucination gate: the item's quote must exist inside its clause and be ≥3 words. */
export function quoteInClause(quote: string, clauseQuote: string): boolean {
  const q = normalizeText(quote);
  return wordsOf(q).length >= 3 && normalizeText(clauseQuote).includes(q);
}

const NUMBER_RUN = /\d+(?:[.:]\d+)*/g;
const LETTER_CHAR = /\p{L}/u;

/**
 * The numbers printed in a text, after folding Arabic-Indic digits: integers, decimals (10.5) and times
 * (10:30), each occurrence in order. Skipped: a digit run touching a letter (letter-digit tokens B7, CW02),
 * and list markers — a run at the start of a line followed by ")" or by "." then whitespace/end, or a run
 * preceded by "#". A number ending a sentence ("wait 10.") or closing a parenthesis ("(within 10)") is kept. Decimals and
 * times keep their internal "." / ":" because the whole run is matched at once.
 */
export function numbersInText(text: string): string[] {
  const folded = foldDigits(text);
  const run = new RegExp(NUMBER_RUN.source, "g");
  const numbers: string[] = [];
  let match = run.exec(folded);
  while (match !== null) {
    const end = match.index + match[0].length;
    const before = folded[match.index - 1] ?? "";
    const after = folded[end] ?? "";
    const afterDot = folded[end + 1] ?? "";
    const letterToken = LETTER_CHAR.test(before) || LETTER_CHAR.test(after);
    const lineStart = /(^|\n)[ \t]*$/.test(folded.slice(0, match.index));
    const listMarker = before === "#" || (lineStart && (after === ")" || (after === "." && (afterDot === "" || /\s/.test(afterDot)))));
    if (!letterToken && !listMarker) numbers.push(match[0]);
    match = run.exec(folded);
  }
  return numbers;
}

/** The item's numbers that its cited source does not print, once each, after folding digits (whole numbers: 15 is not 150). */
export function numbersNotInSource(itemText: string, sourceText: string): string[] {
  const source = new Set(numbersInText(sourceText));
  return [...new Set(numbersInText(itemText))].filter((number) => !source.has(number));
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

/**
 * A bracketed clause reference the generator copies from its input ("C1", "C2", … in generation.ts clauseRefs):
 * "(C1)", "[C2]", "(C1, C2)", "(C2، C3)", "(C1-C3)", "(C1 و C2)", "(البند C4)", "(clause C5)", with the space before it.
 * Generation should not write them at all (plan step 1.10); this keeps the learner's screen clean meanwhile.
 */
const CLAUSE_IDS = /\s*[(\[]\s*(?:(?:البند|بند|clause)\s*)?C\d+(?:\s*(?:[,،\-–]|و|and)\s*C\d+)*\s*[)\]]/giu;

/** Learner-facing text without clause references such as "(C1)"; text without one comes back unchanged. */
export function stripClauseIds(text: string): string {
  return text.replace(CLAUSE_IDS, "");
}

/** The feedback already quotes the source, so the separate quote block would repeat it. */
export function feedbackHasQuote(feedback: string, quote: string): boolean {
  const q = normalizeText(quote);
  return q !== "" && normalizeText(feedback).includes(q);
}
