/**
 * Supervisor accounts, groups and invites (migration 013, plan docs/plans/2026-11-30-supervisor-accounts.md): the
 * invite decides role, branch and group; closed invites are refused; a one-use invite is used once even when two
 * people sign up at the same moment; a supervisor never sees or changes another supervisor's group; a personal
 * invite works only for its learner.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { createInvitedLearnerAccount, createSupervisorAccount, InviteSignUpSchema } from "@/lib/accounts";
import { sql } from "@/lib/db";
import { acceptPersonalInvite, createGroup, createLinkInvite, findLinkInvite, findPersonalInvite, GroupNotFoundError, invitePersonally, listGroups, listSupervisors } from "@/lib/groups";
import { listInbox } from "@/lib/inbox";
import { appEnv, runScript, testAdminUrl, withDatabase } from "./helpers";

const adminUrl = testAdminUrl();
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = withDatabase(adminUrl, dbName);
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
let db: postgres.Sql | undefined;
let appEnvSet = false;

function testDb(): postgres.Sql {
  if (db === undefined) throw new Error("test database not created (see the before hook)");
  return db;
}

function runMigrate(): void {
  const result = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(result.status, 0, `pnpm db:migrate failed:\n${result.stdout}\n${result.stderr}`);
}

const MALQA = "فرع حي الملقا";
const NOW = new Date("2026-12-01T09:00:00Z");

async function supervisor(email: string): Promise<string> {
  const id = await createSupervisorAccount({ nameEn: "Sup Ervisor", nameAr: null, email, password: "sup-password-1" });
  if (id === null) throw new Error(`supervisor ${email} already exists`);
  return id;
}

function person(email: string): ReturnType<typeof InviteSignUpSchema.parse> {
  return InviteSignUpSchema.parse({ nameEn: "New Courier", nameAr: "", email, password: "learner-pass-1" });
}

async function learnerOf(accountId: string): Promise<{ learner_id: string; role: string; branch: string; group_id: string | null }> {
  const [row] = await testDb()<{ learner_id: string; role: string; branch: string; group_id: string | null }[]>`
    SELECT l.learner_id, l.role, l.branch, m.group_id FROM accounts a JOIN learners l ON l.learner_id = a.learner_id
    LEFT JOIN group_members m ON m.learner_id = l.learner_id WHERE a.account_id = ${accountId}`;
  return { ...row };
}

/** An existing learner with an account (as self sign-up makes them); returns the learner id. */
async function existingLearner(learnerId: string, role: string): Promise<string> {
  const t = testDb();
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${learnerId}, ${learnerId}, ${role}, ${MALQA}, 'ar', 'phone')`;
  await t`INSERT INTO accounts (email, password_hash, display_name, kind, learner_id) VALUES (${`${learnerId}@sup.test`}, 'x', ${learnerId}, 'learner', ${learnerId})`;
  return learnerId;
}

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  runMigrate();
  runMigrate();
  Object.assign(process.env, appEnv(testUrl, "postgresql://unused@127.0.0.1:1/unused", 1));
  appEnvSet = true;
});

after(async () => {
  const closing = await Promise.allSettled([appEnvSet ? sql().end() : Promise.resolve(), db?.end() ?? Promise.resolve()]);
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
  const failed = closing.find((r) => r.status === "rejected");
  if (failed !== undefined) throw failed.reason;
});

test("a link invite decides role, branch and group; only the token's hash is stored", async () => {
  const sup = await supervisor("sup-a@sup.test");
  const group = await createGroup(sup, { name: "مناديب الملقا", role: "courier", branch: MALQA });
  const token = await createLinkInvite(sup, group, { maxUses: 5, days: 7 }, NOW);
  const [stored] = await testDb()<{ token_hash: string }[]>`SELECT token_hash FROM invites WHERE group_id = ${group}`;
  assert.notEqual(stored.token_hash, token);
  assert.equal((await findLinkInvite(token, NOW))?.status, "open");

  // The form has no role or branch on the invite path; even a schema that saw them would drop them.
  const tampered = InviteSignUpSchema.parse({ ...person("joiner@sup.test"), password: "learner-pass-1", role: "employee", branch: "مركز العمليات – العليا" });
  assert.equal("role" in tampered, false);
  const outcome = await createInvitedLearnerAccount(tampered, token, "ar", NOW);
  assert.equal(outcome.kind, "created");
  if (outcome.kind !== "created") return;
  const learner = await learnerOf(outcome.accountId);
  assert.deepEqual({ role: learner.role, branch: learner.branch, group: learner.group_id }, { role: "courier", branch: MALQA, group });
  const [invite] = await testDb()<{ uses: number }[]>`SELECT uses FROM invites WHERE group_id = ${group}`;
  assert.equal(invite.uses, 1);
});

test("expired, used-up and unknown invites create no account", async () => {
  const sup = await supervisor("sup-b@sup.test");
  const group = await createGroup(sup, { name: "g", role: "courier", branch: MALQA });
  const token = await createLinkInvite(sup, group, { maxUses: 1, days: 1 }, NOW);
  const later = new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000);
  assert.equal((await findLinkInvite(token, later))?.status, "expired");
  assert.deepEqual(await createInvitedLearnerAccount(person("late@sup.test"), token, "ar", later), { kind: "invite_closed" });
  assert.equal((await createInvitedLearnerAccount(person("first@sup.test"), token, "ar", NOW)).kind, "created");
  assert.equal((await findLinkInvite(token, NOW))?.status, "used_up");
  assert.deepEqual(await createInvitedLearnerAccount(person("second@sup.test"), token, "ar", NOW), { kind: "invite_closed" });
  assert.deepEqual(await createInvitedLearnerAccount(person("guess@sup.test"), "not-a-real-token", "ar", NOW), { kind: "invite_closed" });
  assert.equal(await findLinkInvite("not-a-real-token", NOW), null);
  const [n] = await testDb()<{ n: number }[]>`SELECT count(*)::int AS n FROM accounts WHERE email IN ('late@sup.test', 'second@sup.test', 'guess@sup.test')`;
  assert.equal(n.n, 0);
});

test("two sign-ups at the same moment on a one-use invite: exactly one account is made", async () => {
  const sup = await supervisor("sup-c@sup.test");
  const group = await createGroup(sup, { name: "g", role: "courier", branch: MALQA });
  const token = await createLinkInvite(sup, group, { maxUses: 1, days: 7 }, NOW);
  const outcomes = await Promise.all([
    createInvitedLearnerAccount(person("race-1@sup.test"), token, "ar", NOW),
    createInvitedLearnerAccount(person("race-2@sup.test"), token, "ar", NOW),
  ]);
  assert.deepEqual(outcomes.map((o) => o.kind).sort(), ["created", "invite_closed"]);
  const [members] = await testDb()<{ n: number }[]>`SELECT count(*)::int AS n FROM group_members WHERE group_id = ${group}`;
  assert.equal(members.n, 1);
});

test("a supervisor sees and changes only their own groups", async () => {
  const a = await supervisor("sup-d@sup.test");
  const b = await supervisor("sup-e@sup.test");
  const groupA = await createGroup(a, { name: "A", role: "courier", branch: MALQA });
  await createLinkInvite(a, groupA, { maxUses: 2, days: 7 }, NOW);
  assert.deepEqual(await listGroups(b, NOW), []);
  await assert.rejects(createLinkInvite(b, groupA, { maxUses: 2, days: 7 }, NOW), GroupNotFoundError);
  await existingLearner("sup-learner-x", "courier");
  await assert.rejects(invitePersonally(b, groupA, "sup-learner-x@sup.test", NOW), GroupNotFoundError);
  const mine = await listGroups(a, NOW);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].invites.length, 1);
  const summary = (await listSupervisors()).find((s) => s.email === "sup-d@sup.test");
  assert.deepEqual(summary === undefined ? null : { groups: summary.groups, members: summary.members }, { groups: 1, members: 0 });
});

test("a personal invite reaches the learner's inbox, works only for them, needs the group's role, and moves them", async () => {
  const sup = await supervisor("sup-f@sup.test");
  const first = await createGroup(sup, { name: "First", role: "courier", branch: MALQA });
  const second = await createGroup(sup, { name: "Second", role: "courier", branch: MALQA });
  const learner = await existingLearner("sup-learner-y", "courier");
  const stranger = await existingLearner("sup-learner-z", "courier");
  await existingLearner("sup-employee", "employee");

  // An unknown email and a learner of another role or branch get the same answer: no account or role oracle.
  assert.equal(await invitePersonally(sup, first, "nobody@sup.test", NOW), "cannot_invite");
  assert.equal(await invitePersonally(sup, first, "sup-employee@sup.test", NOW), "cannot_invite");
  const elsewhere = await createGroup(sup, { name: "Elsewhere", role: "courier", branch: "فرع حي النرجس" });
  assert.equal(await invitePersonally(sup, elsewhere, "sup-learner-y@sup.test", NOW), "cannot_invite", "the branch must match too");
  assert.equal(await invitePersonally(sup, first, "sup-learner-y@sup.test", NOW), "sent");
  assert.equal(await invitePersonally(sup, first, "sup-learner-y@sup.test", NOW), "already_invited", "no second invite or message while one is open");

  const [account] = await testDb()<{ account_id: string }[]>`SELECT account_id FROM accounts WHERE learner_id = ${learner}`;
  const inbox = await listInbox(account.account_id);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].payload.kind, "group_invite");
  assert.equal(inbox[0].groupName, "First");
  if (inbox[0].payload.kind !== "group_invite") return;
  const inviteId = inbox[0].payload.inviteId;

  assert.equal(await findPersonalInvite(inviteId, stranger, NOW), null, "another learner cannot open it");
  assert.equal(await acceptPersonalInvite(inviteId, stranger, NOW), "not_found");
  assert.equal((await findPersonalInvite(inviteId, learner, NOW))?.isMember, false);
  assert.equal(await acceptPersonalInvite(inviteId, learner, NOW), "joined");
  assert.equal((await findPersonalInvite(inviteId, learner, NOW))?.isMember, true, "the page shows the learner joined, not a closed invite");
  assert.equal(await acceptPersonalInvite(inviteId, learner, NOW), "closed", "a personal invite is used once");
  assert.equal(await invitePersonally(sup, first, "sup-learner-y@sup.test", NOW), "already_member");

  assert.equal(await invitePersonally(sup, second, "sup-learner-y@sup.test", NOW), "sent");
  const again = (await listInbox(account.account_id)).find((m) => m.payload.kind === "group_invite" && m.groupName === "Second");
  if (again === undefined || again.payload.kind !== "group_invite") throw new Error("second invite missing from the inbox");
  assert.equal(await acceptPersonalInvite(again.payload.inviteId, learner, NOW), "joined");
  const [membership] = await testDb()<{ group_id: string }[]>`SELECT group_id FROM group_members WHERE learner_id = ${learner}`;
  assert.equal(membership.group_id, second, "one group per employee: the learner moved");
});

test("two personal invites sent at the same moment for one learner and team: one is sent, the other finds it", async () => {
  const sup = await supervisor("sup-h@sup.test");
  const group = await createGroup(sup, { name: "Race", role: "courier", branch: MALQA });
  await existingLearner("sup-learner-race", "courier");
  const outcomes = await Promise.all([
    invitePersonally(sup, group, "sup-learner-race@sup.test", NOW),
    invitePersonally(sup, group, "sup-learner-race@sup.test", NOW),
  ]);
  assert.deepEqual([...outcomes].sort(), ["already_invited", "sent"]);
});

test("supervisor accounts are their own kind with no learner profile", async () => {
  const id = await supervisor("sup-g@sup.test");
  const [row] = await testDb()<{ kind: string; learner_id: string | null }[]>`SELECT kind, learner_id FROM accounts WHERE account_id = ${id}`;
  assert.deepEqual({ ...row }, { kind: "supervisor", learner_id: null });
  assert.equal(await createSupervisorAccount({ nameEn: "Dup Licate", nameAr: null, email: "sup-g@sup.test", password: "sup-password-1" }), null);
});
