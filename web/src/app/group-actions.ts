"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authFieldErrors, createSupervisorAccount, SupervisorSchema, type AuthErrorKey } from "@/lib/accounts";
import { acceptPersonalInvite, createGroup, createLinkInvite, invitePersonally, type AcceptOutcome, type PersonalInviteOutcome } from "@/lib/groups";
import { LinkInviteSchema } from "@/lib/invite-rules";
import { requireAdmin, requireLearner, requireSupervisor } from "@/lib/session";
import { BRANCHES, ROLES } from "@/lib/types";

const GROUP_ERROR_KEYS = ["groupName", "role", "branch", "maxUses", "days", "email"] as const;
/** Expected failures of the supervisor forms, as keys of `supervisor.errors` in the UI dictionaries. */
export type GroupErrorKey = (typeof GROUP_ERROR_KEYS)[number];

function isGroupErrorKey(value: string): value is GroupErrorKey {
  return (GROUP_ERROR_KEYS as readonly string[]).includes(value);
}

export type SupervisorFormState = { fieldErrors: Partial<Record<string, AuthErrorKey>>; form: AuthErrorKey | null; created: boolean };
export type GroupFormState = { error: GroupErrorKey | null };
/** `link` is the sign-up path with the raw token, returned once right after the invite is made. */
export type LinkInviteState = { error: GroupErrorKey | null; link: string | null };
export type PersonalInviteState = { error: GroupErrorKey | null; outcome: PersonalInviteOutcome | null };
export type AcceptInviteState = { outcome: AcceptOutcome | null };

const GroupSchema = z.object({
  name: z.string({ error: "groupName" }).trim().min(1, { error: "groupName" }).max(80, { error: "groupName" }),
  role: z.enum(ROLES, { error: "role" }),
  branch: z.enum(BRANCHES, { error: "branch" }),
});
const EmailSchema = z.string({ error: "email" }).trim().toLowerCase().pipe(z.email({ error: "email" }));
const IdSchema = z.uuid();

function groupError(error: z.ZodError): GroupErrorKey {
  const key = error.issues[0]?.message;
  if (key === undefined || !isGroupErrorKey(key)) throw new Error(`Validation issue without a dictionary key: ${JSON.stringify(error.issues)}`);
  return key;
}

/** Admin: creates a supervisor account with a first password the admin hands over. */
export async function createSupervisorAction(_previous: SupervisorFormState, formData: FormData): Promise<SupervisorFormState> {
  await requireAdmin();
  const parsed = SupervisorSchema.safeParse(Object.fromEntries(["nameEn", "nameAr", "email", "password"].map((k) => [k, formData.get(k)])));
  if (!parsed.success) return { fieldErrors: authFieldErrors(parsed.error), form: null, created: false };
  const accountId = await createSupervisorAccount(parsed.data);
  if (accountId === null) return { fieldErrors: { email: "emailTaken" }, form: null, created: false };
  revalidatePath("/admin/supervisors");
  return { fieldErrors: {}, form: null, created: true };
}

/** Supervisor: a new group of their own for one role and branch. */
export async function createGroupAction(_previous: GroupFormState, formData: FormData): Promise<GroupFormState> {
  const { supervisorAccountId } = await requireSupervisor();
  const parsed = GroupSchema.safeParse({ name: formData.get("name"), role: formData.get("role"), branch: formData.get("branch") });
  if (!parsed.success) return { error: groupError(parsed.error) };
  await createGroup(supervisorAccountId, parsed.data);
  revalidatePath("/supervisor");
  return { error: null };
}

/** Supervisor: a link invite into one of their groups (another supervisor's group id throws). */
export async function createLinkInviteAction(groupId: string, _previous: LinkInviteState, formData: FormData): Promise<LinkInviteState> {
  const { supervisorAccountId } = await requireSupervisor();
  const id = IdSchema.parse(groupId);
  const parsed = LinkInviteSchema.safeParse({ maxUses: formData.get("maxUses"), days: formData.get("days") });
  if (!parsed.success) return { error: groupError(parsed.error), link: null };
  const token = await createLinkInvite(supervisorAccountId, id, parsed.data, new Date());
  revalidatePath("/supervisor");
  return { error: null, link: `/signup?invite=${encodeURIComponent(token)}` };
}

/** Supervisor: invites an existing learner, who accepts from their inbox. */
export async function invitePersonallyAction(groupId: string, _previous: PersonalInviteState, formData: FormData): Promise<PersonalInviteState> {
  const { supervisorAccountId } = await requireSupervisor();
  const id = IdSchema.parse(groupId);
  const email = EmailSchema.safeParse(formData.get("email"));
  if (!email.success) return { error: "email", outcome: null };
  const outcome = await invitePersonally(supervisorAccountId, id, email.data, new Date());
  revalidatePath("/supervisor");
  return { error: null, outcome };
}

/** Learner: accepts a personal invite made for them (the learner comes from the session, never the form). */
export async function acceptInviteAction(inviteId: string): Promise<AcceptInviteState> {
  const { learnerId } = await requireLearner();
  const outcome = await acceptPersonalInvite(IdSchema.parse(inviteId), learnerId, new Date());
  revalidatePath(`/learn/invite/${inviteId}`);
  return { outcome };
}
