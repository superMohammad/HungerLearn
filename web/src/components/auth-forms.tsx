"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signInAction, signUpAction, type AuthState } from "@/app/actions";
import { useDict } from "@/components/i18n-provider";
import type { AuthErrorKey } from "@/lib/accounts";
import { branchName } from "@/lib/i18n";
import { BRANCHES, ROLES, type Role } from "@/lib/types";

const EMPTY: AuthState = { fieldErrors: {}, form: null, values: {} };

const field =
  "mt-1.5 block min-h-12 w-full rounded-2xl border border-line bg-surface px-4 text-base text-ink outline-none transition-colors placeholder:text-ink-soft/70 focus:border-brand aria-[invalid=true]:border-ember";

function FieldError({ id, error }: { id: string; error: AuthErrorKey | undefined }) {
  const t = useDict();
  return error === undefined ? null : (
    <p id={id} className="mt-1.5 text-sm font-medium text-ember">
      {t.auth.errors[error]}
    </p>
  );
}

function FormError({ error }: { error: AuthErrorKey | null }) {
  const t = useDict();
  return error === null ? null : (
    <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">
      {t.auth.errors[error]}
    </p>
  );
}

function SubmitButton({ pending, idle, busy }: { pending: boolean; idle: string; busy: string }) {
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      className="min-h-12 w-full cursor-pointer rounded-2xl bg-accent px-5 text-lg font-bold text-on-accent transition-colors hover:bg-accent-strong disabled:cursor-wait disabled:opacity-70"
    >
      {pending ? busy : idle}
    </button>
  );
}

/** Email + password sign-in. Everyone signs up first; no account list or shared password is shown here. */
export function SignInForm() {
  const t = useDict();
  const [state, action, pending] = useActionState(signInAction, EMPTY);
  return (
    <form action={action} className="grid gap-5" noValidate>
      <label className="block text-sm font-semibold">
        {t.auth.email}
        <input
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          dir="ltr"
          required
          defaultValue={state.values.email}
          aria-invalid={state.fieldErrors.email !== undefined}
          aria-describedby="email-error"
          className={`${field} text-start`}
          placeholder="name@company.sa"
        />
        <FieldError id="email-error" error={state.fieldErrors.email} />
      </label>
      <label className="block text-sm font-semibold">
        {t.auth.password}
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          dir="ltr"
          required
          aria-invalid={state.fieldErrors.password !== undefined}
          aria-describedby="password-error"
          className={field}
        />
        <FieldError id="password-error" error={state.fieldErrors.password} />
      </label>
      <FormError error={state.form} />
      <SubmitButton pending={pending} idle={t.common.signIn} busy={t.auth.checking} />
      <p className="text-center text-sm text-ink-soft">
        {t.auth.noAccount}{" "}
        <Link href="/signup" className="font-bold text-brand underline-offset-4 hover:underline">
          {t.auth.createAccountLink}
        </Link>
      </p>
    </form>
  );
}

/** An open invite as the sign-up form shows it; the server reads role, branch and group from the invite row again. */
export type SignUpInvite = { token: string; groupName: string; supervisorName: string; role: Role; branch: string };

/**
 * The one learner sign-up form. With an invite it shows the team, role and branch and has no fields for them; without
 * one the person picks both. Admin accounts are provisioned by the platform and supervisors by the admin.
 */
export function SignUpForm({ invite }: { invite: SignUpInvite | null }) {
  const t = useDict();
  const [state, action, pending] = useActionState(signUpAction, EMPTY);
  return (
    <form action={action} className="grid gap-5" noValidate>
      {invite === null ? <RoleChoice state={state} /> : <InviteSummary invite={invite} />}
      <label className="block text-sm font-semibold">
        {t.auth.nameEn}
        <input name="nameEn" dir="ltr" lang="en" autoComplete="name" required defaultValue={state.values.nameEn} aria-invalid={state.fieldErrors.nameEn !== undefined} aria-describedby="name-en-error" className={`${field} text-start`} placeholder="Fahad Alotaibi" />
        <FieldError id="name-en-error" error={state.fieldErrors.nameEn} />
      </label>
      <label className="block text-sm font-semibold">
        {t.auth.nameAr} <span className="font-normal text-ink-soft">{t.auth.optional}</span>
        <input name="nameAr" dir="rtl" lang="ar" defaultValue={state.values.nameAr} aria-invalid={state.fieldErrors.nameAr !== undefined} aria-describedby="name-ar-error" className={field} placeholder="فهد العتيبي" />
        <FieldError id="name-ar-error" error={state.fieldErrors.nameAr} />
      </label>
      {invite === null ? <BranchChoice state={state} /> : <input type="hidden" name="invite" value={invite.token} />}
      <label className="block text-sm font-semibold">
        {t.auth.email}
        <input name="email" type="email" autoComplete="email" inputMode="email" dir="ltr" required defaultValue={state.values.email} aria-invalid={state.fieldErrors.email !== undefined} aria-describedby="email-error" className={`${field} text-start`} placeholder="name@company.sa" />
        <FieldError id="email-error" error={state.fieldErrors.email} />
      </label>
      <label className="block text-sm font-semibold">
        {t.auth.password}
        <input name="password" type="password" autoComplete="new-password" dir="ltr" required minLength={8} aria-invalid={state.fieldErrors.password !== undefined} aria-describedby="password-error password-hint" className={field} />
        <span id="password-hint" className="mt-1.5 block text-xs font-normal text-ink-soft">{t.auth.passwordHint}</span>
        <FieldError id="password-error" error={state.fieldErrors.password} />
      </label>
      <FormError error={state.form} />
      <SubmitButton pending={pending} idle={t.auth.createAccount} busy={t.auth.creating} />
      <p className="text-center text-sm text-ink-soft">
        {t.auth.haveAccount}{" "}
        <Link href="/signin" className="font-bold text-brand underline-offset-4 hover:underline">
          {t.auth.signInLink}
        </Link>
      </p>
    </form>
  );
}

/** No invite: the person picks their work. */
function RoleChoice({ state }: { state: AuthState }) {
  const t = useDict();
  return (
    <fieldset>
      <legend className="text-sm font-semibold">{t.auth.roleLegend}</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {ROLES.map((r) => (
          <label
            key={r}
            className="flex min-h-20 cursor-pointer flex-col justify-center rounded-2xl border-2 border-line bg-surface p-3 transition-colors hover:border-brand has-[:checked]:border-brand has-[:checked]:bg-surface-2 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus"
          >
            <input type="radio" name="role" value={r} defaultChecked={state.values.role === r} className="sr-only" />
            <span className="font-bold">{t.auth.roleChoice[r].title}</span>
            <span className="mt-0.5 text-xs text-ink-soft">{t.auth.roleChoice[r].body}</span>
          </label>
        ))}
      </div>
      <FieldError id="role-error" error={state.fieldErrors.role} />
    </fieldset>
  );
}

/** No invite: the person picks their branch. */
function BranchChoice({ state }: { state: AuthState }) {
  const t = useDict();
  return (
    <label className="block text-sm font-semibold">
      {t.auth.branch}
      <select name="branch" required defaultValue={state.values.branch ?? ""} aria-invalid={state.fieldErrors.branch !== undefined} aria-describedby="branch-error" className={`${field} cursor-pointer`}>
        <option value="" disabled>
          {t.auth.chooseBranch}
        </option>
        {BRANCHES.map((b) => (
          <option key={b} value={b}>
            {branchName(t, b)}
          </option>
        ))}
      </select>
      <FieldError id="branch-error" error={state.fieldErrors.branch} />
    </label>
  );
}

/** With an invite: who invited them, and the role and branch the invite sets. */
function InviteSummary({ invite }: { invite: SignUpInvite }) {
  const t = useDict();
  return (
    <div className="rounded-2xl border border-brand bg-surface-2 p-4" data-testid="signup-invite">
      <p className="font-semibold" dir="auto">{t.auth.inviteFrom(invite.supervisorName, invite.groupName)}</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-ink-soft">{t.auth.inviteRole}</dt>
        <dd>{t.auth.roleChoice[invite.role].title}</dd>
        <dt className="text-ink-soft">{t.auth.branch}</dt>
        <dd>{branchName(t, invite.branch)}</dd>
      </dl>
    </div>
  );
}
