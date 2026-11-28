"use client";

import { useActionState } from "react";
import type { ConfirmState } from "@/app/actions";
import { useDict } from "@/components/i18n-provider";
import { confirmErrorMessage } from "@/lib/user-messages";

const IDLE: ConfirmState = { confirmed: false, error: null };

/**
 * A single-button action form (publish, generate, generate all, re-render): the button shows a pending
 * label while the action runs, a one-line confirmation appears in a polite live region on success, and
 * an expected failure (a generation already running) shows as a short alert. The form action is the only
 * submit path, so it also works without JS. The confirmation clears once the button is disabled again or
 * the form remounts. Every string comes from the dictionary; nothing here is literal UI text.
 */
export function ConfirmForm({ action, className, buttonClassName, label, pendingLabel, confirmation, disabled }: {
  action: () => Promise<ConfirmState>;
  className: string;
  buttonClassName: string;
  label: string;
  pendingLabel: string;
  confirmation: string;
  disabled: boolean;
}) {
  const t = useDict();
  const [state, formAction, pending] = useActionState(async (): Promise<ConfirmState> => action(), IDLE);
  const showConfirmation = state.confirmed && !disabled;
  return (
    <form action={formAction} className={className}>
      <button type="submit" disabled={pending || disabled} aria-busy={pending} className={buttonClassName}>
        {pending ? pendingLabel : label}
      </button>
      <p aria-live="polite" className={showConfirmation ? "mt-2 text-sm font-medium text-brand" : "sr-only"}>
        {showConfirmation ? confirmation : ""}
      </p>
      {state.error !== null ? <p role="alert" className="mt-2 text-sm font-medium text-ember">{confirmErrorMessage(t, state.error)}</p> : null}
    </form>
  );
}