/**
 * Translated procedure titles (pure, no I/O): an Arabic document's procedures get an English title and an English
 * document's an Arabic one, shown under the original in the other UI language. The LLM call lives in
 * generation.ts; this file checks its answer, so a bad answer is retried or fails loudly instead of being stored.
 */
import type { Language } from "@/lib/types";

const ARABIC_LETTER = /\p{Script=Arabic}/u;
const LATIN_LETTER = /[A-Za-z]/;
const CLAUSE_ID_IN_TEXT = /\bC\d+\b|\bP\d+\b/;

export type TitleTranslationOut = { procedure_id: string; title: string };

/** The UI language a document's titles are translated into: the other one. */
export function translationTarget(documentLanguage: Language): Language {
  return documentLanguage === "ar" ? "en" : "ar";
}

/** Whether a title is written in the target language's script (at least one letter of it, none of the other). */
function inTargetScript(title: string, target: Language): boolean {
  return target === "ar" ? ARABIC_LETTER.test(title) && !LATIN_LETTER.test(title) : LATIN_LETTER.test(title) && !ARABIC_LETTER.test(title);
}

/**
 * Checks the LLM's translations against the procedures asked for and returns procedure id → trimmed title.
 * Throws (naming the procedure) on a missing, unknown, empty, wrong-script or id-leaking title.
 */
export function checkTitleTranslations(expectedIds: readonly string[], target: Language, out: readonly TitleTranslationOut[]): Map<string, string> {
  const expected = new Set(expectedIds);
  const byId = new Map<string, string>();
  for (const item of out) {
    if (!expected.has(item.procedure_id)) throw new Error(`translation for unknown procedure ${item.procedure_id}`);
    const title = item.title.trim();
    if (title === "") throw new Error(`empty translated title for ${item.procedure_id}`);
    if (!inTargetScript(title, target)) throw new Error(`translated title for ${item.procedure_id} is not in ${target === "ar" ? "Arabic" : "English"}: "${title}"`);
    if (CLAUSE_ID_IN_TEXT.test(title)) throw new Error(`clause or procedure id written into the translated title of ${item.procedure_id}: "${title}"`);
    byId.set(item.procedure_id, title);
  }
  return new Map(expectedIds.map((id) => {
    const title = byId.get(id);
    if (title === undefined) throw new Error(`no translation for ${id}`);
    return [id, title];
  }));
}
