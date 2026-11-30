"use client";

import { useActionState } from "react";
import {
  acceptInviteAction, createGroupAction, createLinkInviteAction, createSupervisorAction, invitePersonallyAction,
  type AcceptInviteState, type GroupErrorKey, type GroupFormState, type LinkInviteState, type PersonalInviteState, type SupervisorFormState,
} from "@/app/group-actions";
import { useDict } from "@/components/i18n-provider";
import type { AuthErrorKey } from "@/lib/accounts";
import { branchName } from "@/lib/i18n";
import { INVITE_MAX_DAYS, INVITE_MAX_USES } from "@/lib/invite-rules";
import { BRANCHES, ROLES } from "@/lib/types";

const field = "mt-1 w-full min-h-11 rounded-xl border border-line bg-bg px-3 py-2";
const submit = "min-h-11 cursor-pointer rounded-2xl bg-accent px-5 font-bold text-on-accent hover:bg-accent-strong disabled:cursor-wait disabled:opacity-60";

function GroupError({ error }: { error: GroupErrorKey | null }) {
  const t = useDict();
  return error === null ? null : <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{t.supervisor.errors[error]}</p>;
}

function AuthFieldError({ error }: { error: AuthErrorKey | undefined }) {
  const t = useDict();
  return error === undefined ? null : <p className="mt-1 text-sm font-medium text-ember">{t.auth.errors[error]}</p>;
}

/** Admin: a supervisor account with names, email and a first password. */
export function CreateSupervisorForm() {
  const t = useDict();
  const s = t.admin.supervisors;
  const [state, action, pending] = useActionState<SupervisorFormState, FormData>(createSupervisorAction, { fieldErrors: {}, form: null, created: false });
  return (
    <form action={action} className="grid gap-4" noValidate>
      <label className="block text-sm font-medium">
        {t.auth.nameEn}
        <input name="nameEn" dir="ltr" lang="en" required className={field} placeholder="Abdulrahman Alqahtani" />
        <AuthFieldError error={state.fieldErrors.nameEn} />
      </label>
      <label className="block text-sm font-medium">
        {t.auth.nameAr} <span className="font-normal text-ink-soft">{t.auth.optional}</span>
        <input name="nameAr" dir="rtl" lang="ar" className={field} placeholder="عبدالرحمن القحطاني" />
        <AuthFieldError error={state.fieldErrors.nameAr} />
      </label>
      <label className="block text-sm font-medium">
        {t.auth.email}
        <input name="email" type="email" dir="ltr" required className={field} placeholder="name@company.sa" />
        <AuthFieldError error={state.fieldErrors.email} />
      </label>
      <label className="block text-sm font-medium">
        {s.firstPassword}
        <input name="password" type="password" autoComplete="new-password" dir="ltr" required minLength={8} className={field} />
        <span className="mt-1 block text-xs text-ink-soft">{s.firstPasswordHint}</span>
        <AuthFieldError error={state.fieldErrors.password} />
      </label>
      <button type="submit" disabled={pending} aria-busy={pending} className={submit}>{pending ? s.creating : s.create}</button>
      <p aria-live="polite" className="text-sm font-medium text-brand">{state.created && !pending ? s.created : ""}</p>
    </form>
  );
}

/** Supervisor: a team for one role and branch. */
export function CreateGroupForm() {
  const t = useDict();
  const s = t.supervisor;
  const [state, action, pending] = useActionState<GroupFormState, FormData>(createGroupAction, { error: null });
  return (
    <form action={action} className="grid gap-4">
      <label className="block text-sm font-medium">
        {s.groupName}
        <input name="name" required maxLength={80} dir="auto" placeholder={s.groupNamePlaceholder} className={field} />
      </label>
      <label className="block text-sm font-medium">
        {s.role}
        <select name="role" required defaultValue="" className={`${field} cursor-pointer`}>
          <option value="" disabled>{s.chooseRole}</option>
          {ROLES.map((r) => <option key={r} value={r}>{t.labels.roleShort[r]}</option>)}
        </select>
      </label>
      <label className="block text-sm font-medium">
        {s.branch}
        <select name="branch" required defaultValue="" className={`${field} cursor-pointer`}>
          <option value="" disabled>{t.auth.chooseBranch}</option>
          {BRANCHES.map((b) => <option key={b} value={b}>{branchName(t, b)}</option>)}
        </select>
      </label>
      <GroupError error={state.error} />
      <button type="submit" disabled={pending} aria-busy={pending} className={submit}>{pending ? s.creating : s.createGroup}</button>
    </form>
  );
}

/** Supervisor: a link invite; the full link is shown once, right after it is made. */
export function LinkInviteForm({ groupId }: { groupId: string }) {
  const t = useDict();
  const s = t.supervisor;
  const [state, action, pending] = useActionState<LinkInviteState, FormData>(createLinkInviteAction.bind(null, groupId), { error: null, link: null });
  // The link only exists after the action ran in the browser, so window is there whenever it is shown.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <form action={action} className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          {s.maxUses}
          <input name="maxUses" type="number" inputMode="numeric" min={1} max={INVITE_MAX_USES} defaultValue={10} required className={`${field} num`} />
        </label>
        <label className="block text-sm font-medium">
          {s.days}
          <input name="days" type="number" inputMode="numeric" min={1} max={INVITE_MAX_DAYS} defaultValue={7} required className={`${field} num`} />
        </label>
      </div>
      <GroupError error={state.error} />
      <button type="submit" disabled={pending} aria-busy={pending} className={submit}>{s.createLink}</button>
      {state.link !== null && !pending ? (
        <div className="grid gap-2 rounded-2xl border border-brand bg-surface-2 p-3" data-testid="invite-link">
          <p className="text-sm">{s.linkReady}</p>
          <input readOnly value={`${origin}${state.link}`} dir="ltr" onFocus={(e) => e.currentTarget.select()} className={`${field} num text-xs`} aria-label={s.linkTitle} />
        </div>
      ) : null}
    </form>
  );
}

/** Supervisor: invite a learner who already has an account, by email. */
export function PersonalInviteForm({ groupId }: { groupId: string }) {
  const t = useDict();
  const s = t.supervisor;
  const [state, action, pending] = useActionState<PersonalInviteState, FormData>(invitePersonallyAction.bind(null, groupId), { error: null, outcome: null });
  return (
    <form action={action} className="grid gap-3">
      <label className="block text-sm font-medium">
        {s.learnerEmail}
        <input name="email" type="email" dir="ltr" required className={field} placeholder="name@company.sa" />
      </label>
      <GroupError error={state.error} />
      <button type="submit" disabled={pending} aria-busy={pending} className={submit}>{pending ? s.sending : s.send}</button>
      <p aria-live="polite" className={`text-sm font-medium ${state.outcome === "sent" ? "text-brand" : "text-ember"}`}>
        {state.outcome !== null && !pending ? s.outcomes[state.outcome] : ""}
      </p>
    </form>
  );
}

/** Learner: accept a personal invite. */
export function AcceptInviteForm({ inviteId }: { inviteId: string }) {
  const t = useDict();
  const a = t.supervisor.accept;
  const [state, action, pending] = useActionState<AcceptInviteState>(acceptInviteAction.bind(null, inviteId), { outcome: null });
  if (state.outcome === "joined") return <p role="status" className="font-medium text-brand">{a.joined}</p>;
  if (state.outcome !== null) return <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{a.closed}</p>;
  return (
    <form action={action}>
      <button type="submit" disabled={pending} aria-busy={pending} className={submit}>{pending ? a.joining : a.submit}</button>
    </form>
  );
}
