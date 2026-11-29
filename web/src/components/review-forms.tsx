"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import { approveOverrideAction, approvePackageAction, editQuestionAction, type PackageReviewState, type RejectState, type ReviewState } from "@/app/actions";
import { useDict } from "@/components/i18n-provider";
import type { QuestionItem } from "@/lib/types";
import { reviewErrorMessage } from "@/lib/user-messages";

const IDLE: ReviewState = { error: null };
const PACKAGE_IDLE: PackageReviewState = { error: null, approved: 0, skipped: 0 };

const field = "mt-1 w-full min-h-11 rounded-xl border border-line bg-bg px-3 py-2";

function ReviewError({ error }: { error: ReviewState["error"] }) {
  const t = useDict();
  return error === null ? null : (
    <p role="alert" className="mt-2 w-full rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{reviewErrorMessage(t, error)}</p>
  );
}

/** One review decision form: runs the bound action and shows an expected failure inline. */
export function ReviewForm({ action, className, children }: { action: (previous: ReviewState, formData: FormData) => Promise<ReviewState>; className: string; children: ReactNode }) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    // startTransition keeps React 19 from resetting the fields on an expected error; the fieldset
    // disables the submit button while the action runs, so a double click cannot start two actions.
    <form
      action={formAction}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        startTransition(() => formAction(new FormData(form)));
      }}
      className={className}
    >
      <fieldset disabled={pending} aria-busy={pending} className="contents">
        {children}
      </fieldset>
      <ReviewError error={state.error} />
    </form>
  );
}

/** Approve a blocked item with a recorded reason; the publication gate refuses it without one. */
export function OverrideApproveForm({ itemId }: { itemId: string }) {
  const t = useDict();
  const r = t.admin.review;
  return (
    <ReviewForm action={approveOverrideAction.bind(null, itemId)} className="grid gap-2">
      <label className="text-sm font-medium" htmlFor="override-reason">{r.overrideReason}</label>
      <input id="override-reason" name="reason" dir="auto" required minLength={10} maxLength={500} placeholder={r.overridePlaceholder} className={field} />
      <button type="submit" className="min-h-11 cursor-pointer rounded-2xl border border-brand px-5 font-bold text-brand hover:bg-surface-2">{r.approveOverride}</button>
    </ReviewForm>
  );
}

/** Approve the whole package: publishable items are approved, blocked ones are skipped and counted inline. */
export function ApprovePackageForm({ packageId }: { packageId: string }) {
  const t = useDict();
  const r = t.admin.review;
  // The bound action ignores the form state and payload; the annotation lets useActionState infer FormData.
  const approve: (previous: PackageReviewState, formData: FormData) => Promise<PackageReviewState> = approvePackageAction.bind(null, packageId);
  const [state, action, pending] = useActionState(approve, PACKAGE_IDLE);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        startTransition(() => action(new FormData(form)));
      }}
    >
      <fieldset disabled={pending} aria-busy={pending} className="contents">
        <button type="submit" className="min-h-12 w-full cursor-pointer rounded-2xl border-2 border-brand text-lg font-bold text-brand hover:bg-surface-2 disabled:cursor-wait disabled:opacity-70">{r.approveAll}</button>
      </fieldset>
      <ReviewError error={state.error} />
      {state.skipped > 0 ? <p className="mt-2 w-full rounded-2xl bg-surface-2 p-3 text-sm font-medium text-ink-soft">{r.packageSkipped(state.approved, state.skipped)}</p> : null}
    </form>
  );
}

const REJECT_IDLE: RejectState = { error: null, confirmed: false };

/** Reject a package with a reason: an expected failure shows inline, and a one-line confirmation after success. */
export function RejectForm({ action }: { action: (previous: RejectState, formData: FormData) => Promise<RejectState> }) {
  const t = useDict();
  const r = t.admin.review;
  const [state, formAction, pending] = useActionState(action, REJECT_IDLE);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        startTransition(() => formAction(new FormData(form)));
      }}
      className="flex flex-wrap gap-2"
    >
      <fieldset disabled={pending} aria-busy={pending} className="contents">
        <label className="sr-only" htmlFor="reason">{r.rejectReason}</label>
        <input id="reason" name="reason" dir="auto" maxLength={500} placeholder={r.rejectPlaceholder} className="min-h-11 flex-1 rounded-xl border border-line bg-bg px-3" />
        <button type="submit" className="min-h-11 cursor-pointer rounded-2xl border border-ember px-5 font-bold text-ember hover:bg-ember-bg disabled:cursor-wait disabled:opacity-70">{pending ? r.rejecting : r.reject}</button>
      </fieldset>
      <ReviewError error={state.error} />
      <p aria-live="polite" className={state.confirmed ? "mt-2 w-full text-sm font-medium text-brand" : "sr-only"}>{state.confirmed ? r.rejected : ""}</p>
    </form>
  );
}

/** Edit a question's texts; the same verification gate re-checks them on save. */
export function EditQuestionForm({ item }: { item: QuestionItem }) {
  const t = useDict();
  const r = t.admin.review;
  const [state, action, pending] = useActionState(editQuestionAction.bind(null, item.id), IDLE);
  return (
    <details className="rounded-2xl border border-line p-4">
      <summary className="cursor-pointer font-semibold">{r.edit}</summary>
      <form
        action={action}
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          startTransition(() => action(new FormData(form)));
        }}
        className="mt-3 grid gap-3"
      >
        <label className="text-sm font-medium">{r.prompt}<textarea name="prompt" dir="auto" defaultValue={item.payload.prompt} required rows={2} className={field} /></label>
        {item.payload.options.map((o, i) => (
          <label key={i} className="text-sm font-medium">{r.option(i + 1, o.correct)}<input name="option" dir="auto" defaultValue={o.text} required className={field} /></label>
        ))}
        <label className="text-sm font-medium">{r.feedbackField}<textarea name="feedback" dir="auto" defaultValue={item.payload.feedback} required rows={2} className={field} /></label>
        <ReviewError error={state.error} />
        <button type="submit" disabled={pending} aria-busy={pending} className="min-h-11 cursor-pointer rounded-2xl border border-brand font-bold text-brand hover:bg-surface-2 disabled:cursor-wait disabled:opacity-70">
          {pending ? r.saving : r.saveRecheck}
        </button>
      </form>
    </details>
  );
}
