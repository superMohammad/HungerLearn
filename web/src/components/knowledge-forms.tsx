"use client";

import { useActionState } from "react";
import { answerQuestionAction, postKnowledgeAction, type KnowledgeFormState } from "@/app/knowledge-actions";
import { useDict } from "@/components/i18n-provider";

const IDLE: KnowledgeFormState = { error: null, done: false };
const field = "mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2";

function KnowledgeError({ error }: { error: KnowledgeFormState["error"] }) {
  const t = useDict();
  return error === null ? null : <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{t.knowledge.errors[error]}</p>;
}

/** Learner: ask a question or share a tip on this procedure; it waits for an admin. */
export function KnowledgePostForm({ documentId, procedureKey }: { documentId: string; procedureKey: string }) {
  const t = useDict();
  const k = t.knowledge;
  const [state, action, pending] = useActionState(postKnowledgeAction, IDLE);
  return (
    // A new key after each success clears the textarea.
    <form key={state.done ? "sent" : "draft"} action={action} className="grid gap-3">
      <input type="hidden" name="documentId" value={documentId} />
      <input type="hidden" name="procedureKey" value={procedureKey} />
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-1 text-sm font-medium">{k.kindLabel}</legend>
        {(["question", "tip"] as const).map((kind) => (
          <label key={kind} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line bg-bg px-3 has-[:checked]:border-brand">
            <input type="radio" name="kind" value={kind} defaultChecked={kind === "question"} className="accent-[var(--brand)]" />
            {k.kind[kind]}
          </label>
        ))}
      </fieldset>
      <label className="block text-sm font-medium">
        {k.body}
        <textarea name="body" required minLength={3} maxLength={1000} rows={3} dir="auto" placeholder={k.bodyPlaceholder} className={field} />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="branchOnly" className="size-4 accent-[var(--brand)]" />
        {k.branchOnly}
      </label>
      <div aria-live="polite">
        <KnowledgeError error={state.error} />
        {state.done && !pending ? <p className="text-sm font-medium text-brand">{k.sent}</p> : null}
      </div>
      <button type="submit" disabled={pending} aria-busy={pending} className="min-h-11 cursor-pointer justify-self-start rounded-2xl bg-accent px-6 font-bold text-on-accent hover:bg-accent-strong disabled:opacity-60">
        {pending ? k.sending : k.send}
      </button>
    </form>
  );
}

/** Admin: answer one visible question. */
export function AnswerForm({ questionId }: { questionId: string }) {
  const t = useDict();
  const k = t.knowledge;
  const [state, action, pending] = useActionState(answerQuestionAction, IDLE);
  return (
    <form key={state.done ? "sent" : "draft"} action={action} className="grid gap-2">
      <input type="hidden" name="questionId" value={questionId} />
      <label className="block text-sm font-medium">
        {k.admin.answer}
        <textarea name="body" required minLength={3} maxLength={1000} rows={2} dir="auto" className={field} />
      </label>
      <KnowledgeError error={state.error} />
      <button type="submit" disabled={pending} aria-busy={pending} className="min-h-11 cursor-pointer justify-self-start rounded-2xl bg-accent px-5 font-bold text-on-accent hover:bg-accent-strong disabled:opacity-60">
        {pending ? k.admin.answering : k.admin.sendAnswer}
      </button>
    </form>
  );
}
