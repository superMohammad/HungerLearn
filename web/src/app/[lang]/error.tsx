"use client";

import { useEffect } from "react";
import { useDict } from "@/components/i18n-provider";

/** Route-segment error boundary: one translated sentence and a retry, never the raw error or stack. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useDict();
  useEffect(() => {
    console.error("route segment failed", { error });
  }, [error]);
  return (
    <div className="grid justify-items-start gap-4 rounded-3xl border border-line bg-surface p-8">
      <p className="text-lg font-medium">{t.errors.unexpected}</p>
      <button type="button" onClick={() => retry()} className="min-h-12 cursor-pointer rounded-2xl bg-accent px-6 font-bold text-on-accent hover:bg-accent-strong">
        {t.errors.tryAgain}
      </button>
    </div>
  );
}
