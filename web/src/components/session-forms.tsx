"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { createSessionAction, joinSessionAction, type SessionFormState } from "@/app/session-actions";
import { useDict } from "@/components/i18n-provider";

const IDLE: SessionFormState = { error: null, joined: false };
const field = "mt-1 w-full min-h-11 rounded-xl border border-line bg-bg px-3 py-2";

export type SessionDocument = { documentId: string; title: string; procedures: { key: string; title: string }[] };

function SessionError({ error }: { error: SessionFormState["error"] }) {
  const t = useDict();
  return error === null ? null : <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{t.sessions.errors[error]}</p>;
}

/** Admin: name, manual, and the manual's procedures (all ticked by default); the server re-checks every key. */
export function CreateSessionForm({ documents }: { documents: SessionDocument[] }) {
  const t = useDict();
  const s = t.sessions;
  const [state, action, pending] = useActionState(createSessionAction, IDLE);
  const [documentId, setDocumentId] = useState<string>("");
  const chosen = documents.find((d) => d.documentId === documentId);
  return (
    <form action={action} className="grid gap-4">
      <label className="block text-sm font-medium">
        {s.sessionTitle}
        <input name="title" required minLength={3} maxLength={120} dir="auto" placeholder={s.titlePlaceholder} className={field} />
      </label>
      <label className="block text-sm font-medium">
        {s.document}
        <select name="documentId" required value={documentId} onChange={(e) => setDocumentId(e.currentTarget.value)} className={field}>
          <option value="" disabled>{s.chooseDocument}</option>
          {documents.map((d) => <option key={d.documentId} value={d.documentId}>{d.title}</option>)}
        </select>
      </label>
      {chosen !== undefined ? (
        <fieldset key={chosen.documentId} className="grid gap-2">
          <legend className="text-sm font-medium">{s.procedures}</legend>
          {chosen.procedures.map((p) => (
            <label key={p.key} className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-bg px-3">
              <input type="checkbox" name="procedureKey" value={p.key} defaultChecked className="size-4 accent-[var(--brand)]" />
              <span dir="auto">{p.title}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <SessionError error={state.error} />
      <button type="submit" disabled={pending || chosen === undefined} aria-busy={pending} className="min-h-12 cursor-pointer rounded-2xl bg-accent font-bold text-on-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60">
        {pending ? s.starting : s.start}
      </button>
    </form>
  );
}

/** Learner: type the code the trainer shared. */
export function JoinSessionForm() {
  const t = useDict();
  const j = t.sessions.join;
  const [state, action, pending] = useActionState(joinSessionAction, IDLE);
  return (
    <form
      action={action}
      className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"
    >
      <label className="block text-sm font-medium">
        {j.code}
        <input name="code" required autoComplete="off" autoCapitalize="characters" spellCheck={false} dir="ltr" maxLength={9} placeholder="AB2C3D" className={`${field} num tracking-[0.3em] uppercase`} />
      </label>
      <button type="submit" disabled={pending} aria-busy={pending} className="min-h-11 cursor-pointer rounded-2xl bg-accent px-6 font-bold text-on-accent hover:bg-accent-strong disabled:opacity-60">
        {pending ? j.joining : j.submit}
      </button>
      <div className="sm:col-span-2" aria-live="polite">
        <SessionError error={state.error} />
        {state.joined && !pending ? <p className="text-sm font-medium text-brand">{j.joined}</p> : null}
      </div>
    </form>
  );
}

/** A submit button that shows a pending label while its form's action runs. */
export function PendingButton({ idle, busy, className }: { idle: string; busy: string; className: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={className}>
      {pending ? busy : idle}
    </button>
  );
}
