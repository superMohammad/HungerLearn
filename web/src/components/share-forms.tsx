"use client";

import { useActionState, useState } from "react";
import { createShareLinkAction, type ShareFormState } from "@/app/share-actions";
import { useDict } from "@/components/i18n-provider";
import { DEFAULT_SHARE_DAYS, SHARE_DAYS } from "@/lib/share-link-rules";

const IDLE: ShareFormState = { error: null, path: null };

/** Admin: pick a lifetime and create a link; the full URL is shown once, with a copy button. */
export function CreateShareLinkForm({ itemId }: { itemId: string }) {
  const t = useDict();
  const s = t.share;
  const [state, action, pending] = useActionState(createShareLinkAction, IDLE);
  const [copied, setCopied] = useState<string | null>(null);
  const url = state.path === null ? null : `${window.location.origin}${state.path}`;
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="itemId" value={itemId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm font-medium">
          {s.lifetime}
          <select name="days" defaultValue={String(DEFAULT_SHARE_DAYS)} className="mt-1 block min-h-11 rounded-xl border border-line bg-bg px-3">
            {SHARE_DAYS.map((d) => <option key={d} value={d}>{s.days(d)}</option>)}
          </select>
        </label>
        <button type="submit" disabled={pending} aria-busy={pending} className="min-h-11 cursor-pointer rounded-2xl bg-accent px-5 font-bold text-on-accent hover:bg-accent-strong disabled:opacity-60">
          {pending ? s.creating : s.create}
        </button>
      </div>
      <div aria-live="polite">
        {state.error !== null ? <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{s.errors[state.error]}</p> : null}
        {url !== null && !pending ? (
          <div className="grid gap-2 rounded-2xl border border-brand bg-surface-2 p-3">
            <p className="text-sm font-medium">{s.created}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input readOnly value={url} dir="ltr" aria-label={s.copy} data-share-url className="num min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-xs" onFocus={(e) => e.currentTarget.select()} />
              <button
                type="button"
                onClick={() => { void navigator.clipboard.writeText(url).then(() => setCopied(url)); }}
                className="min-h-11 cursor-pointer rounded-2xl border border-line px-4 text-sm font-medium hover:border-brand"
              >
                {copied === url ? s.copied : s.copy}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </form>
  );
}
