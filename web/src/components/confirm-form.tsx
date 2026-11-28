"use client";

import { startTransition, useActionState } from "react";
import type { ConfirmState } from "@/app/actions";

const IDLE: ConfirmState = { confirmed: false };

/**
 * A single-button action form (publish, generate, generate all, re-render): the button shows a pending
 * label while the action runs, and a one-line confirmation appears in a polite live region on success.
 * Every string is passed in from the dictionary by the server component; nothing here is literal UI text.
 */
export function ConfirmForm({ action, className, buttonClassName, label, pendingLabel, confirmation, disabled }: {
  action: (previous: ConfirmState, formData: FormData) => Promise<ConfirmState>;
  className: string;
  buttonClassName: string;
  label: string;
  pendingLabel: string;
  confirmation: string;
  disabled: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        startTransition(() => formAction(new FormData(form)));
      }}
      className={className}
    >
      <button type="submit" disabled={pending || disabled} aria-busy={pending} className={buttonClassName}>
        {pending ? pendingLabel : label}
      </button>
      <p aria-live="polite" className={state.confirmed ? "mt-2 text-sm font-medium text-brand" : "sr-only"}>
        {state.confirmed ? confirmation : ""}
      </p>
    </form>
  );
}