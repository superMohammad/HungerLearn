/**
 * Person names in two languages (pure, no I/O). The English name is required at sign-up and is the
 * primary name: stored in `learners.name` / `accounts.display_name` and shown everywhere, including the
 * readiness view. The Arabic name is optional; the Arabic UI shows it when the person gave one.
 */
import { z } from "zod";
import type { Language } from "@/lib/types";

/** Unaccented Latin letters, inner spaces, `.`, `'` and `-` (José or Müller are typed as Jose, Muller). */
const LATIN_NAME = /^[A-Za-z][A-Za-z .'-]*[A-Za-z.]$/;
/** Arabic letters without tatweel or digits. */
const ARABIC_LETTER = "\\u0621-\\u063A\\u0641-\\u064A\\u066E-\\u06D3\\u06FA-\\u06FF";
/** Arabic letters at both ends; harakat (incl. combining hamza and madda) and single spaces between. */
const ARABIC_NAME = new RegExp(`^[${ARABIC_LETTER}][${ARABIC_LETTER}\\u064B-\\u0655 ]*[${ARABIC_LETTER}\\u064B-\\u0655]$`);

/** NFC-normalizes, trims and collapses runs of whitespace, so "Fahad   Alotaibi" is stored as "Fahad Alotaibi". */
function tidy(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ");
}

/** Validation messages are keys of `auth.errors` in the UI dictionaries. */
export const EnglishNameSchema = z
  .string({ error: "nameEnglish" })
  .transform(tidy)
  .pipe(z.string().min(2, { error: "nameEnglish" }).max(80, { error: "nameLong" }).regex(LATIN_NAME, { error: "nameEnglish" }));

/** Empty or missing means "no Arabic name" (null); anything else must be Arabic letters and spaces. */
export const ArabicNameSchema = z
  .string({ error: "nameArabic" })
  .nullable()
  .transform((value) => (value === null || value.trim() === "" ? null : tidy(value)))
  .pipe(z.string().min(2, { error: "nameArabic" }).max(80, { error: "nameLong" }).regex(ARABIC_NAME, { error: "nameArabic" }).nullable());

export type PersonName = { en: string; ar: string | null };

/** The name to show in a UI language: the Arabic name in the Arabic UI when it exists, the English name otherwise. */
export function nameFor(name: PersonName, lang: Language): string {
  return lang === "ar" && name.ar !== null ? name.ar : name.en;
}
