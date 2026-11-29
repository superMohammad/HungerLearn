/**
 * Inbox (migration 011, plan docs/plans/2026-11-30-inbox.md): old notices are backfilled to the learner's account,
 * a v2 update reaches the account's inbox once, and an account reads and clears only its own messages.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { listInbox, markAllRead, unreadCount } from "@/lib/inbox";
import { flagAffectedLearners } from "@/lib/learning";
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

const DOC = "courier-pickup-wait";

/** A learner with an account; returns the account id. */
async function learnerAccount(learnerId: string): Promise<string> {
  const t = testDb();
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${learnerId}, ${learnerId}, 'courier', 'riyadh', 'ar', 'phone')`;
  const [a] = await t<{ account_id: string }[]>`
    INSERT INTO accounts (email, password_hash, display_name, kind, learner_id)
    VALUES (${`${learnerId}@inbox.test`}, 'x', ${learnerId}, 'learner', ${learnerId}) RETURNING account_id`;
  return a.account_id;
}

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  runMigrate();
  await testDb()`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES (${DOC}, 'انتظار الاستلام', 'courier', 'ar', 'v2')`;
  await testDb()`INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
                 VALUES (${DOC}, 'v2', 'delay', 0, 'تأخر تجهيز الطلب', '[]'::jsonb, '["CW-02"]'::jsonb)`;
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

test("a notice written before migration 011 is backfilled to the learner's account; re-running changes nothing", async () => {
  const accountId = await learnerAccount("inbox-old");
  const t = testDb();
  // The row as stage 6 wrote it before the inbox: learner, document, version and text only.
  await t`ALTER TABLE notifications ALTER COLUMN kind DROP NOT NULL`;
  await t`INSERT INTO notifications (learner_id, document_id, version_id, message) VALUES ('inbox-old', ${DOC}, 'v2', 'old text')`;
  // A learner without an account: the row keeps a null recipient, so no inbox shows it.
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES ('inbox-noaccount', 'n', 'courier', 'riyadh', 'ar', 'phone')`;
  await t`INSERT INTO notifications (learner_id, document_id, version_id, message) VALUES ('inbox-noaccount', ${DOC}, 'v2', 'old text')`;
  runMigrate();
  runMigrate();
  const messages = await listInbox(accountId);
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].payload, { kind: "procedure_updated", documentId: DOC, procedureKey: null, versionId: "v2" });
  assert.equal(messages[0].documentTitle, "انتظار الاستلام");
  assert.equal(messages[0].read, false);
  const [orphan] = await t<{ recipient_account_id: string | null; kind: string }[]>`
    SELECT recipient_account_id, kind FROM notifications WHERE learner_id = 'inbox-noaccount'`;
  assert.deepEqual({ ...orphan }, { recipient_account_id: null, kind: "procedure_updated" });
});

test("a v2 update reaches the learner's inbox once, with the procedure; only the owner reads and clears it", async () => {
  const mine = await learnerAccount("inbox-a");
  const other = await learnerAccount("inbox-b");
  const t = testDb();
  for (const learnerId of ["inbox-a", "inbox-b"]) {
    await t`INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state) VALUES (${learnerId}, ${DOC}, 'delay', 'v1', 'mastered')`;
  }
  await flagAffectedLearners(DOC, "delay", "v2", "تحدّث الإجراء");
  await flagAffectedLearners(DOC, "delay", "v2", "تحدّث الإجراء");

  const inbox = await listInbox(mine);
  assert.equal(inbox.length, 1, "re-running the same upload adds no second message");
  assert.deepEqual(inbox[0].payload, { kind: "procedure_updated", documentId: DOC, procedureKey: "delay", versionId: "v2" });
  assert.equal(inbox[0].procedureTitle, "تأخر تجهيز الطلب");
  assert.equal(await unreadCount(mine), 1);
  assert.equal(await unreadCount(other), 1);

  assert.equal(await markAllRead(mine), 1);
  assert.equal(await unreadCount(mine), 0);
  assert.equal(await unreadCount(other), 1, "another account's messages stay unread");
  assert.equal((await listInbox(mine))[0].read, true);
});

test("an admin account sees only messages addressed to it", async () => {
  const t = testDb();
  const [a] = await t<{ account_id: string }[]>`
    INSERT INTO accounts (email, password_hash, display_name, kind) VALUES ('boss@inbox.test', 'x', 'Boss', 'admin') RETURNING account_id`;
  assert.deepEqual(await listInbox(a.account_id), []);
  assert.equal(await markAllRead(a.account_id), 0);
});
