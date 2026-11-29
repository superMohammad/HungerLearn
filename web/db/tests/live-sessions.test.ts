/**
 * Live training sessions (W7 part 1, migration 007) against a fresh database: the join rules from the design
 * note's threat model (role, open code only, idempotent join), the frozen board on close, the code-reuse rule,
 * and the CHECK constraints.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { closeTrainingSession, createTrainingSession, getTrainingSession, joinTrainingSession, learnerOpenSessions, sessionBoard } from "@/lib/live-sessions";
import { getLearner } from "@/lib/repo";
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

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  const migrate = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(migrate.status, 0, `pnpm db:migrate failed:\n${migrate.stdout}\n${migrate.stderr}`);
  Object.assign(process.env, appEnv(testUrl, "postgresql://unused@127.0.0.1:1/unused", 1));
  appEnvSet = true;
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES ('courier-doc', 'انتظار الاستلام', 'courier', 'ar', 'v1')`;
  await t`INSERT INTO hl_documents (document_id, title, role, partner_type, language, current_version_id) VALUES ('partner-doc', 'تعبئة الطلبات', 'partner', 'restaurant', 'ar', 'v1')`;
  for (const [doc, key] of [["courier-doc", "wait"], ["courier-doc", "leave"], ["partner-doc", "seal"]] as const) {
    await t`INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
            VALUES (${doc}, 'v1', ${key}, 0, ${key}, '[]'::jsonb, '[]'::jsonb)`;
  }
  for (const [id, role] of [["HL-1", "courier"], ["HL-2", "courier"], ["HL-3", "partner"]] as const) {
    await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${id}, ${`Learner ${id}`}, ${role}, 'b', 'ar', 'phone')`;
  }
  await t`INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state) VALUES ('HL-1', 'courier-doc', 'wait', 'v1', 'mastered')`;
});

/** Always drops the test database, even when setup failed halfway. */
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

test("a learner of the document's role joins with the code (any case, with spaces); joining twice is harmless", async () => {
  const session = await createTrainingSession({ title: "Morning team", documentId: "courier-doc", procedureKeys: ["wait", "leave"], createdBy: "admin:t" });
  assert.match(session.joinCode, /^[A-HJKMNP-Z2-9]{6}$/);
  const typed = ` ${session.joinCode.slice(0, 3).toLowerCase()} ${session.joinCode.slice(3)} `;
  assert.deepEqual(await joinTrainingSession(await getLearner("HL-1"), typed), { ok: true, sessionId: session.id });
  assert.deepEqual(await joinTrainingSession(await getLearner("HL-1"), session.joinCode), { ok: true, sessionId: session.id });
  const [members] = await testDb()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM session_members WHERE session_id = ${session.id}`;
  assert.equal(members.n, 1);
  assert.deepEqual((await learnerOpenSessions("HL-1")).map((s) => s.id), [session.id]);
  assert.deepEqual(await learnerOpenSessions("HL-2"), [], "a learner sees only the sessions they joined");
});

test("a learner of another role, a malformed code and an unknown code are refused without joining", async () => {
  const session = await createTrainingSession({ title: "Couriers only", documentId: "courier-doc", procedureKeys: ["wait"], createdBy: "admin:t" });
  assert.deepEqual(await joinTrainingSession(await getLearner("HL-3"), session.joinCode), { ok: false, key: "role" });
  assert.deepEqual(await joinTrainingSession(await getLearner("HL-2"), "12"), { ok: false, key: "code" });
  const unknown = session.joinCode === "AAAAAA" ? "BBBBBB" : "AAAAAA";
  assert.deepEqual(await joinTrainingSession(await getLearner("HL-2"), unknown), { ok: false, key: "code" });
  const [members] = await testDb()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM session_members WHERE session_id = ${session.id}`;
  assert.equal(members.n, 0);
});

test("closing freezes the board; a closed session's code no longer works and can be reused by a new session", async () => {
  const session = await createTrainingSession({ title: "Closing", documentId: "courier-doc", procedureKeys: ["wait", "leave"], createdBy: "admin:t" });
  await joinTrainingSession(await getLearner("HL-1"), session.joinCode);
  await joinTrainingSession(await getLearner("HL-2"), session.joinCode);
  const live = await sessionBoard(session);
  assert.deepEqual(live.totals, { members: 2, cells: 4, mastered: 1, confidentWrong: 0 });

  assert.equal(await closeTrainingSession(session.id), true);
  assert.equal(await closeTrainingSession(session.id), false, "closing twice changes nothing");
  const closed = await getTrainingSession(session.id);
  assert.equal(closed.status, "closed");
  assert.deepEqual(closed.snapshot, live, "the snapshot is the board at close time");
  assert.deepEqual(await joinTrainingSession(await getLearner("HL-1"), session.joinCode), { ok: false, key: "code" });

  // Progress after closing does not change the frozen board.
  await testDb()`UPDATE mastery SET state = 'in_progress' WHERE learner_id = 'HL-1'`;
  assert.deepEqual((await getTrainingSession(session.id)).snapshot, live);
  await testDb()`UPDATE mastery SET state = 'mastered' WHERE learner_id = 'HL-1'`;

  // The partial unique index covers open sessions only, so the same code can be reused once closed.
  await testDb()`INSERT INTO training_sessions (title, document_id, procedure_keys, join_code, created_by)
                 VALUES ('Reuse', 'courier-doc', ARRAY['wait'], ${session.joinCode}, 'admin:t')`;
});

test("two open sessions can't share a code, and procedures outside the document are refused", async () => {
  const session = await createTrainingSession({ title: "First", documentId: "courier-doc", procedureKeys: ["wait"], createdBy: "admin:t" });
  await assert.rejects(
    testDb()`INSERT INTO training_sessions (title, document_id, procedure_keys, join_code, created_by)
             VALUES ('Second', 'courier-doc', ARRAY['wait'], ${session.joinCode}, 'admin:t')`,
    /ux_training_sessions_open_code/,
  );
  await assert.rejects(createTrainingSession({ title: "Wrong", documentId: "courier-doc", procedureKeys: ["seal"], createdBy: "admin:t" }), /seal/);
});

test("the table refuses a look-alike code and a closed session without its snapshot", async () => {
  await assert.rejects(
    testDb()`INSERT INTO training_sessions (title, document_id, procedure_keys, join_code, created_by)
             VALUES ('Bad code', 'courier-doc', ARRAY['wait'], 'ABCD0O', 'admin:t')`,
    /training_sessions_join_code_check/,
  );
  await assert.rejects(
    testDb()`INSERT INTO training_sessions (title, document_id, procedure_keys, join_code, created_by, status, closed_at)
             VALUES ('No snapshot', 'courier-doc', ARRAY['wait'], 'ZZZZZZ', 'admin:t', 'closed', now())`,
    /check/,
  );
});
