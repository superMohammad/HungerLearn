import { ar } from "@/lib/i18n/ar";
import { en } from "@/lib/i18n/en";
import { LANGUAGES, type Language } from "@/lib/types";

/**
 * UI languages. The URL never shows the language: `src/proxy.ts` rewrites every page request to
 * `/[lang]/…` from the `hl_lang` cookie (Arabic by default), and `/en/…` or `/ar/…` links set it.
 */
export type Dict = typeof ar;

export const DICTIONARIES: Record<Language, Dict> = { ar, en };
export const DEFAULT_LANGUAGE: Language = "ar";
export const LANG_COOKIE = "hl_lang";

export function isLanguage(value: string): value is Language {
  return (LANGUAGES as readonly string[]).includes(value);
}

export function dirOf(lang: Language): "rtl" | "ltr" {
  return lang === "ar" ? "rtl" : "ltr";
}

export function otherLanguage(lang: Language): Language {
  return lang === "ar" ? "en" : "ar";
}

/** Display name of a stored branch value; branches outside the known list are shown as stored. */
export function branchName(dict: Dict, branch: string): string {
  return branch in dict.labels.branch ? dict.labels.branch[branch as keyof Dict["labels"]["branch"]] : branch;
}

/**
 * One cell of a readiness answer in the UI language: the stored state, role and branch values (readiness_v's
 * codes such as `mastered`) become their labels; unknown values and every other column are shown as stored. Pure.
 */
export function answerCell(dict: Dict, column: string, value: string): string {
  if (column === "state" && value in dict.labels.mastery) return dict.labels.mastery[value as keyof Dict["labels"]["mastery"]];
  if (column === "role" && value in dict.labels.role) return dict.labels.role[value as keyof Dict["labels"]["role"]];
  if (column === "branch") return branchName(dict, value);
  return value;
}

/**
 * Display name for an audit actor: the system actors are translated, an admin (`admin:<email>`) is shown by
 * their email, and any other actor (e.g. legacy demo data such as `trainer:demo`) is shown as stored. Pure.
 */
export function actorLabel(actor: string, labels: Dict["admin"]["review"]["actor"]): string {
  if (actor === "ai:generator" || actor === "ai:pipeline") return labels[actor];
  if (actor.startsWith("admin:")) return actor.slice("admin:".length);
  return actor;
}
