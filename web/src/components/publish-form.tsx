"use client";

import { startTransition, useActionState } from "react";
import { publishAction, type PublishState } from "@/app/actions";
import { useDict } from "@/components/i18n-provider";

const IDLE: PublishState = { published: 0, heldBack: 0 };

/** Publishes the approved content, then confirms how many went live and how many blocked approvals were held back. */
export function PublishForm({ documentId, versionId, approved }: { documentId: string; versionId: string; approved: number }) {
  const t = useDict();
  const d = t.admin.doc;
  // The bound action ignores the form state and payload; the annotation lets useActionState infer FormData.
  const publish: (previous: PublishState, formData: FormData) => Promise<PublishState> = publishAction.bind(null, documentId, versionId);
  const [state, action, pending] = useActionState(publish, IDLE);
  const confirmed = state.published > 0 || state.heldBack > 0;
  return (
    <form
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        startTransition(() => action(new FormData(form)));
      }}
      className="mt-3"
    >
      <button type="submit" disabled={approved === 0 || pending} aria-busy={pending} className="min-h-11 w-full cursor-pointer rounded-2xl bg-accent font-bold text-on-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50">
        {pending ? d.publishing : d.publish(approved)}
      </button>
      {confirmed ? (
        <p className="mt-2 rounded-2xl bg-surface-2 p-3 text-sm font-medium text-ink-soft">
          {state.heldBack > 0 ? d.publishHeld(state.published, state.heldBack) : d.publishDone(state.published)}
        </p>
      ) : null}
    </form>
  );
}