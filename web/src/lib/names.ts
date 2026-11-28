/**
 * Person names in two languages (pure, no I/O). The English name is required at sign-up and is the
 * primary name: stored in `learners.name` / `accounts.display_name` and shown everywhere, including the
 * readiness view. The Arabic name is optional; the Arabic UI shows it when the person gave one.
 */
import { z } from "zod";
import type { Language } from "@/lib/types";

const LATIN_NAME = /^[A-Za-z][A-Za-z .'-]*[A-Za-z.]$/;
const ARABIC_NAME = /^[ء-ي٠-٩ٮ-ۓۺ-ۿ][ء-يً-ْٮ-ۓۺ-ۿ ]*[ء-يً-ْٮ-ۓۺ-ۿ]$/;

/** Validation messages are keys of `auth.errors` in the UI dictionaries. */
export const EnglishNameSchema = z
  .string({ error: "nameEnglish" })
  .trim()
  .min(2, { error: "nameEnglish" })
  .max(80, { error: "nameLong" })
  .regex(LATIN_NAME, { error: "nameEnglish" });

/** Empty or missing means "no Arabic name" (null); anything else must be Arabic letters and spaces. */
export const ArabicNameSchema = z
  .string({ error: "nameArabic" })
  .nullable()
  .transform((value) => (value === null || value.trim() === "" ? null : value.trim()))
  .pipe(z.string().min(2, { error: "nameArabic" }).max(80, { error: "nameLong" }).regex(ARABIC_NAME, { error: "nameArabic" }).nullable());

export type PersonName = { en: string; ar: string | null };

/** The name to show in a UI language: the Arabic name in the Arabic UI when it exists, the English name otherwise. */
export function nameFor(name: PersonName, lang: Language): string {
  return lang === "ar" && name.ar !== null ? name.ar : name.en;
}
