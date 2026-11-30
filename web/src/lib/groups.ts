import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { sql, type Tx } from "@/lib/db";
import { INVITE_MAX_DAYS, inviteExpiry, inviteStatus, type InviteStatus, type LinkInviteInput } from "@/lib/invite-rules";
import type { PersonName } from "@/lib/names";
import type { Role } from "@/lib/types";

/**
 * Supervisor groups, members and invites (plan docs/plans/2026-11-30-supervisor-accounts.md). Every function that a
 * supervisor drives takes the session's supervisor account id and filters on it: a supervisor never reads or changes
 * another supervisor's group. A learner belongs to at most one group.
 */
export type GroupMember = { learnerId: string; name: PersonName; joinedAt: Date };
export type GroupInvite = { inviteId: string; personalFor: PersonName | null; uses: number; maxUses: number; expiresAt: Date; status: InviteStatus };
export type SupervisorGroup = { groupId: string; name: string; role: Role; branch: string; members: GroupMember[]; invites: GroupInvite[] };

/** An invite as the person joining sees it: whose group, which role and branch, and whether it still works. */
export type InviteView = { inviteId: string; groupId: string; groupName: string; role: Role; branch: string; supervisorName: PersonName; status: InviteStatus };

export type NewGroup = { name: string; role: Role; branch: string };

/** A group id that is not this supervisor's (a tampered form, or a deleted group). */
export class GroupNotFoundError extends Error {}

export function inviteTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Throws GroupNotFoundError unless the group belongs to this supervisor; returns its role and branch. */
async function ownedGroup(supervisorAccountId: string, groupId: string): Promise<{ role: Role; branch: string }> {
  const rows = await sql()<{ role: Role; branch: string }[]>`
    SELECT role, branch FROM supervisor_groups WHERE group_id = ${groupId} AND supervisor_account_id = ${supervisorAccountId}`;
  if (rows.length === 0) throw new GroupNotFoundError(`Group ${groupId} is not a group of supervisor ${supervisorAccountId}`);
  return rows[0];
}

export async function createGroup(supervisorAccountId: string, group: NewGroup): Promise<string> {
  const [row] = await sql()<{ group_id: string }[]>`
    INSERT INTO supervisor_groups (supervisor_account_id, name, role, branch)
    VALUES (${supervisorAccountId}, ${group.name}, ${group.role}, ${group.branch}) RETURNING group_id`;
  return row.group_id;
}

/** This supervisor's groups, oldest first, each with its members and its invites (newest first). */
export async function listGroups(supervisorAccountId: string, now: Date): Promise<SupervisorGroup[]> {
  const groups = await sql()<{ group_id: string; name: string; role: Role; branch: string }[]>`
    SELECT group_id, name, role, branch FROM supervisor_groups WHERE supervisor_account_id = ${supervisorAccountId} ORDER BY created_at, group_id`;
  if (groups.length === 0) return [];
  const ids = groups.map((g) => g.group_id);
  const members = await sql()<{ group_id: string; learner_id: string; name: string; name_ar: string | null; joined_at: Date }[]>`
    SELECT m.group_id, m.learner_id, l.name, l.name_ar, m.joined_at
    FROM group_members m JOIN learners l ON l.learner_id = m.learner_id
    WHERE m.group_id = ANY(${ids}::uuid[]) ORDER BY l.name, m.learner_id`;
  const invites = await sql()<{ group_id: string; invite_id: string; uses: number; max_uses: number; expires_at: Date; name: string | null; name_ar: string | null }[]>`
    SELECT i.group_id, i.invite_id, i.uses, i.max_uses, i.expires_at, l.name, l.name_ar
    FROM invites i LEFT JOIN learners l ON l.learner_id = i.for_learner_id
    WHERE i.group_id = ANY(${ids}::uuid[]) ORDER BY i.created_at DESC, i.invite_id`;
  return groups.map((g) => ({
    groupId: g.group_id, name: g.name, role: g.role, branch: g.branch,
    members: members.filter((m) => m.group_id === g.group_id).map((m) => ({ learnerId: m.learner_id, name: { en: m.name, ar: m.name_ar }, joinedAt: m.joined_at })),
    invites: invites.filter((i) => i.group_id === g.group_id).map((i) => ({
      inviteId: i.invite_id, personalFor: i.name === null ? null : { en: i.name, ar: i.name_ar }, uses: i.uses, maxUses: i.max_uses, expiresAt: i.expires_at,
      status: inviteStatus({ uses: i.uses, maxUses: i.max_uses, expiresAt: i.expires_at }, now),
    })),
  }));
}

/**
 * A link invite into one of this supervisor's groups. Returns the raw token, shown once; only its SHA-256 is stored.
 * Throws GroupNotFoundError for another supervisor's group.
 */
export async function createLinkInvite(supervisorAccountId: string, groupId: string, input: LinkInviteInput, now: Date): Promise<string> {
  const group = await ownedGroup(supervisorAccountId, groupId);
  const token = randomBytes(32).toString("base64url");
  await sql()`
    INSERT INTO invites (token_hash, group_id, role, branch, max_uses, expires_at)
    VALUES (${inviteTokenHash(token)}, ${groupId}, ${group.role}, ${group.branch}, ${input.maxUses}, ${inviteExpiry(now, input.days)})`;
  return token;
}

/**
 * "cannot_invite" covers both an email without a learner account and a learner of another role or branch, so the
 * form does not tell a supervisor which emails exist or what role someone has.
 */
export type PersonalInviteOutcome = "sent" | "cannot_invite" | "already_member" | "already_invited";

/**
 * Invites an existing learner (by account email) into one of this supervisor's groups: a one-use invite bound to that
 * learner and a `group_invite` inbox message that opens it. The learner must already have the group's role and branch.
 * While an open invite for the same learner and group exists, no second one (or message) is made.
 */
export async function invitePersonally(supervisorAccountId: string, groupId: string, email: string, now: Date): Promise<PersonalInviteOutcome> {
  const group = await ownedGroup(supervisorAccountId, groupId);
  const learners = await sql()<{ learner_id: string; account_id: string; role: Role; branch: string; group_id: string | null }[]>`
    SELECT l.learner_id, a.account_id, l.role, l.branch, m.group_id
    FROM accounts a JOIN learners l ON l.learner_id = a.learner_id LEFT JOIN group_members m ON m.learner_id = l.learner_id
    WHERE a.email = ${email} AND a.kind = 'learner'`;
  if (learners.length === 0) return "cannot_invite";
  const learner = learners[0];
  if (learner.role !== group.role || learner.branch !== group.branch) return "cannot_invite";
  if (learner.group_id === groupId) return "already_member";
  return sql().begin(async (tx): Promise<PersonalInviteOutcome> => {
    // Serialises two sends for the same learner and group, so the open-invite check below cannot race.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`invite:${groupId}:${learner.learner_id}`}))`;
    const open = await tx<{ one: number }[]>`
      SELECT 1 AS one FROM invites WHERE group_id = ${groupId} AND for_learner_id = ${learner.learner_id} AND uses < max_uses AND expires_at > ${now}`;
    if (open.length > 0) return "already_invited";
    const [invite] = await tx<{ invite_id: string }[]>`
      INSERT INTO invites (group_id, role, branch, max_uses, expires_at, for_learner_id)
      VALUES (${groupId}, ${group.role}, ${group.branch}, 1, ${inviteExpiry(now, INVITE_MAX_DAYS)}, ${learner.learner_id}) RETURNING invite_id`;
    await tx`
      INSERT INTO notifications (recipient_account_id, kind, payload)
      VALUES (${learner.account_id}, 'group_invite', ${tx.json({ invite_id: invite.invite_id, group_id: groupId })})`;
    return "sent";
  });
}

type InviteRow = { invite_id: string; group_id: string; group_name: string; role: Role; branch: string; uses: number; max_uses: number; expires_at: Date; display_name: string; display_name_ar: string | null };

function toView(r: InviteRow, now: Date): InviteView {
  return {
    inviteId: r.invite_id, groupId: r.group_id, groupName: r.group_name, role: r.role, branch: r.branch,
    supervisorName: { en: r.display_name, ar: r.display_name_ar },
    status: inviteStatus({ uses: r.uses, maxUses: r.max_uses, expiresAt: r.expires_at }, now),
  };
}

/** The link invite for this raw token, or null when no invite has it. */
export async function findLinkInvite(token: string, now: Date): Promise<InviteView | null> {
  const rows = await sql()<InviteRow[]>`
    SELECT i.invite_id, g.group_id, g.name AS group_name, i.role, i.branch, i.uses, i.max_uses, i.expires_at, a.display_name, a.display_name_ar
    FROM invites i JOIN supervisor_groups g ON g.group_id = i.group_id JOIN accounts a ON a.account_id = g.supervisor_account_id
    WHERE i.token_hash = ${inviteTokenHash(token)} AND i.for_learner_id IS NULL`;
  return rows.length === 0 ? null : toView(rows[0], now);
}

/** A personal invite as its learner sees it: `isMember` once they are in that group (accepted, or joined otherwise). */
export type PersonalInviteView = InviteView & { isMember: boolean };

/** A personal invite, only when it was made for this learner; null for anyone else. */
export async function findPersonalInvite(inviteId: string, learnerId: string, now: Date): Promise<PersonalInviteView | null> {
  const rows = await sql()<(InviteRow & { is_member: boolean })[]>`
    SELECT i.invite_id, g.group_id, g.name AS group_name, i.role, i.branch, i.uses, i.max_uses, i.expires_at, a.display_name, a.display_name_ar,
           EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.group_id AND m.learner_id = ${learnerId}) AS is_member
    FROM invites i JOIN supervisor_groups g ON g.group_id = i.group_id JOIN accounts a ON a.account_id = g.supervisor_account_id
    WHERE i.invite_id = ${inviteId} AND i.for_learner_id = ${learnerId}`;
  return rows.length === 0 ? null : { ...toView(rows[0], now), isMember: rows[0].is_member };
}

/** An invite row locked for this transaction; concurrent uses of the same invite wait here and then see the new count. */
export type LockedInvite = { inviteId: string; groupId: string; role: Role; branch: string; status: InviteStatus };

type LockedRow = { invite_id: string; group_id: string; role: Role; branch: string; uses: number; max_uses: number; expires_at: Date };

function toLocked(r: LockedRow, now: Date): LockedInvite {
  return { inviteId: r.invite_id, groupId: r.group_id, role: r.role, branch: r.branch, status: inviteStatus({ uses: r.uses, maxUses: r.max_uses, expiresAt: r.expires_at }, now) };
}

export async function lockLinkInvite(tx: Tx, token: string, now: Date): Promise<LockedInvite | null> {
  const rows = await tx<LockedRow[]>`
    SELECT invite_id, group_id, role, branch, uses, max_uses, expires_at FROM invites
    WHERE token_hash = ${inviteTokenHash(token)} AND for_learner_id IS NULL FOR UPDATE`;
  return rows.length === 0 ? null : toLocked(rows[0], now);
}

/** Counts one use of a locked, open invite and puts the learner in its group (moving them out of any other). */
export async function consumeInvite(tx: Tx, invite: LockedInvite, learnerId: string): Promise<void> {
  if (invite.status !== "open") throw new Error(`Invite ${invite.inviteId} is ${invite.status}; it cannot be used`);
  await tx`UPDATE invites SET uses = uses + 1 WHERE invite_id = ${invite.inviteId}`;
  await tx`
    INSERT INTO group_members (group_id, learner_id) VALUES (${invite.groupId}, ${learnerId})
    ON CONFLICT (learner_id) DO UPDATE SET group_id = EXCLUDED.group_id, joined_at = now()`;
}

export type AcceptOutcome = "joined" | "closed" | "not_found";

/** The learner accepts a personal invite made for them; "closed" when it expired or was already used. */
export async function acceptPersonalInvite(inviteId: string, learnerId: string, now: Date): Promise<AcceptOutcome> {
  return sql().begin(async (tx) => {
    const rows = await tx<LockedRow[]>`
      SELECT invite_id, group_id, role, branch, uses, max_uses, expires_at FROM invites
      WHERE invite_id = ${inviteId} AND for_learner_id = ${learnerId} FOR UPDATE`;
    if (rows.length === 0) return "not_found";
    const invite = toLocked(rows[0], now);
    if (invite.status !== "open") return "closed";
    await consumeInvite(tx, invite, learnerId);
    return "joined";
  });
}

export type SupervisorSummary = { accountId: string; email: string; name: PersonName; groups: number; members: number };

/** Every supervisor account with how many groups and members it has (admin page). */
export async function listSupervisors(): Promise<SupervisorSummary[]> {
  const rows = await sql()<{ account_id: string; email: string; display_name: string; display_name_ar: string | null; groups: number; members: number }[]>`
    SELECT a.account_id, a.email, a.display_name, a.display_name_ar,
           count(DISTINCT g.group_id)::int AS groups, count(m.learner_id)::int AS members
    FROM accounts a LEFT JOIN supervisor_groups g ON g.supervisor_account_id = a.account_id
    LEFT JOIN group_members m ON m.group_id = g.group_id
    WHERE a.kind = 'supervisor' GROUP BY a.account_id ORDER BY a.display_name, a.account_id`;
  return rows.map((r) => ({ accountId: r.account_id, email: r.email, name: { en: r.display_name, ar: r.display_name_ar }, groups: r.groups, members: r.members }));
}
