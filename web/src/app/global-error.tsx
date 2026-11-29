"use client";

import { useEffect, useState } from "react";
import { DEFAULT_LANGUAGE, DICTIONARIES, dirOf, isLanguage, LANG_COOKIE } from "@/lib/i18n";
import type { Language } from "@/lib/types";
import "./globals.css";

/** The UI language from the same cookie the proxy uses; this boundary only mounts on the client. */
function cookieLanguage(): Language {
  if (typeof document === "undefined") return DEFAULT_LANGUAGE;
  const cookie = document.cookie.split("; ").find((c) => c.startsWith(`${LANG_COOKIE}=`));
  const value = cookie?.slice(LANG_COOKIE.length + 1);
  return value !== undefined && isLanguage(value) ? value : DEFAULT_LANGUAGE;
}

/**
 * Root-layout error boundary. It replaces the root layout, so it brings its own html/body and
 * styles; the UI language comes from the same cookie the proxy uses.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const [lang] = useState<Language>(cookieLanguage);
  useEffect(() => {
    console.error("root layout failed", { error });
  }, [error]);
  const t = DICTIONARIES[lang];
  return (
    <html lang={lang} dir={dirOf(lang)} className="h-full">
      <body className="min-h-full bg-bg text-ink">
        <div className="grid min-h-screen place-content-center justify-items-center gap-4 p-8 text-center">
          <p className="text-lg font-medium">{t.errors.unexpected}</p>
          <button type="button" onClick={() => retry()} className="min-h-12 cursor-pointer rounded-2xl bg-accent px-6 font-bold text-on-accent hover:bg-accent-strong">
            {t.errors.tryAgain}
          </button>
        </div>
      </body>
    </html>
  );
}
