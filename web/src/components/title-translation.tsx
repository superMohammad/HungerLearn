import type { Language } from "@/lib/types";

/**
 * The translated procedure title, shown under the original only when the UI language differs from the document's
 * (the original stays the title; the translation helps a reader of the other language). Renders nothing otherwise.
 */
export function TitleTranslation({ translation, documentLanguage, uiLanguage, className }: { translation: string | null; documentLanguage: Language; uiLanguage: Language; className: string }) {
  if (translation === null || documentLanguage === uiLanguage) return null;
  return (
    <span className={className} dir="auto" lang={uiLanguage}>
      {translation}
    </span>
  );
}
