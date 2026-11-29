/**
 * W7b: readiness_v.confident_wrong (and the live session board) count, on the current version, the items whose
 * learner's first answer was "sure" and wrong. Older uploads and repeated tries no longer count; hl_readonly
 * still sees only readiness_v.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * Each run creates a fresh database on that server and drops it afterwards; the app database is never touched.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { createTrainingSession, joinTrainingSession, sessionBoard } from "@/lib/live-sessions";
import { getLearner } from "@/lib/repo";
import { appEnv, runScript, testAdminUrl, withDatabase } from "./helpers";

const adminUrl = testAdminUrl();
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = withDatabase(adminUrl, dbName);
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
let db: postgres.Sql | undefined;
let appEnvSet = false;
let items: { v1: string; v2a: string; v2b: string; v2practice: string };

function testDb(): postgres.Sql {
  if (db === undefined) throw new Error("test database not created (see the before hook)");
  return db;
}

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  const migrate = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(migrate.status, 0, `pnpm db:migrate failed:\n${migrate.stdout}\n${migrate.stderr}`);
  // db:migrate re-runs every file, 001 included: the second run must leave 010's view live and the grant in place.
  const again = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(again.status, 0, `the second pnpm db:migrate failed:\n${again.stdout}\n${again.stderr}`);
  Object.assign(process.env, appEnv(testUrl, "postgresql://unused@127.0.0.1:1/unused", 1));
  appEnvSet = true;
  items = await documentWithTwoUploads();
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

const DOC = "courier-pickup-wait", KEY = "pickup-wait";
const MCQ = {
  format: "mcq", prompt: "متى ترسل بلاغ التأخر؟", scene: null, time_limit_seconds: null, feedback: "f", confidence_tap: true, correct_order: [],
  options: [{ text: "بعد 10 دقائق", correct: true, misconception: null }, { text: "بعد ساعة", correct: false, misconception: null }],
};

/** Upload v1 (one exam item, now outdated) and the current upload v2 (two exam items), all on one procedure key. */
async function documentWithTwoUploads(): Promise<{ v1: string; v2a: string; v2b: string; v2practice: string }> {
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES (${DOC}, 'انتظار الاستلام', 'courier', 'ar', 'v2')`;
  const item = async (version: string, ordinal: number, status: string, kind: "practice" | "exam"): Promise<string> => {
    const [proc] = await t<{ id: string }[]>`
      INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
      VALUES (${DOC}, ${version}, ${KEY}, 1, 'تأخر التجهيز', '[]'::jsonb, '["CW-02"]'::jsonb)
      ON CONFLICT (document_id, version_id, procedure_key) DO UPDATE SET title = EXCLUDED.title RETURNING id`;
    const [pkg] = await t<{ id: string }[]>`
      INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
      VALUES (${proc.id}, ${DOC}, ${version}, ${KEY}, 'courier', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
    const [row] = await t<{ id: string }[]>`
      INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
      VALUES (${pkg.id}, ${DOC}, ${version}, ${KEY}, 'courier', ${kind}, ${ordinal}, 'CW-02', 'q', ${t.json(MCQ as never)}, ${status}) RETURNING id`;
    return row.id;
  };
  return {
    v1: await item("v1", 1, "outdated", "exam"), v2a: await item("v2", 1, "published", "exam"), v2b: await item("v2", 2, "published", "exam"),
    v2practice: await item("v2", 3, "published", "practice"),
  };
}

async function learner(id: string): Promise<void> {
  await testDb()`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${id}, ${id}, 'courier', 'riyadh', 'ar', 'phone')`;
}

/** Stores an answer `secondsAgo` seconds in the past (attempt order is by created_at, then id). */
async function answer(learnerId: string, itemId: string, version: string, confidence: "sure" | "unsure", correct: boolean, secondsAgo: number): Promise<void> {
  await testDb()`
    INSERT INTO attempts (learner_id, item_id, document_id, version_id, procedure_key, kind, format, answer, confidence, correct, created_at)
    VALUES (${learnerId}, ${itemId}, ${DOC}, ${version}, ${KEY}, 'exam', 'mcq', '{}'::jsonb, ${confidence}, ${correct}, now() - make_interval(secs => ${secondsAgo}))`;
}

async function viewCount(learnerId: string): Promise<number> {
  const [row] = await testDb()<{ confident_wrong: number }[]>`
    SELECT confident_wrong FROM readiness_v WHERE learner_id = ${learnerId} AND document_id = ${DOC} AND procedure_key = ${KEY}`;
  return row.confident_wrong;
}

test("only the current version's first answers count: an old upload and repeated tries do not", async () => {
  await learner("HL-cw");
  await answer("HL-cw", items.v1, "v1", "sure", false, 600); // an older upload: not counted
  await answer("HL-cw", items.v2a, "v2", "sure", false, 300); // first answer, sure and wrong: counted once
  await answer("HL-cw", items.v2a, "v2", "sure", false, 200); // a retry of the same item: not counted again
  await answer("HL-cw", items.v2a, "v2", "sure", true, 100);
  await answer("HL-cw", items.v2b, "v2", "unsure", false, 90); // first answer unsure: not counted
  await answer("HL-cw", items.v2b, "v2", "sure", false, 80);
  assert.equal(await viewCount("HL-cw"), 1);
  await answer("HL-cw", items.v2practice, "v2", "sure", false, 70); // practice answers count too, as before
  assert.equal(await viewCount("HL-cw"), 2);
});

test("a learner whose first answers were right, or who has not answered, counts 0", async () => {
  await learner("HL-ok");
  await answer("HL-ok", items.v2a, "v2", "sure", true, 50);
  await answer("HL-ok", items.v2a, "v2", "sure", false, 40);
  await learner("HL-none");
  assert.equal(await viewCount("HL-ok"), 0);
  assert.equal(await viewCount("HL-none"), 0);
});

test("the live session board counts like readiness_v", async () => {
  const session = await createTrainingSession({ title: "W7b", documentId: DOC, procedureKeys: [KEY], createdBy: "admin:t" });
  for (const id of ["HL-cw", "HL-ok", "HL-none"]) await joinTrainingSession(await getLearner(id), session.joinCode);
  const board = await sessionBoard(session);
  const [sum] = await testDb()<{ n: number }[]>`
    SELECT SUM(confident_wrong)::int AS n FROM readiness_v WHERE learner_id IN ('HL-cw', 'HL-ok', 'HL-none') AND procedure_key = ${KEY}`;
  assert.equal(board.totals.confidentWrong, 2);
  assert.equal(board.totals.confidentWrong, sum.n);
});

test("after migrating twice, 010's definition is the live view", async () => {
  const [row] = await testDb()<{ def: string }[]>`SELECT pg_get_viewdef('readiness_v') AS def`;
  assert.match(row.def, /DISTINCT ON/);
});

test("hl_readonly still reads readiness_v only", async () => {
  const [row] = await testDb()<{ view: boolean; attempts: boolean; learners: boolean; accounts: boolean }[]>`
    SELECT has_table_privilege('hl_readonly', 'readiness_v', 'SELECT') AS view,
           has_table_privilege('hl_readonly', 'attempts', 'SELECT') AS attempts,
           has_table_privilege('hl_readonly', 'learners', 'SELECT') AS learners,
           has_table_privilege('hl_readonly', 'accounts', 'SELECT') AS accounts`;
  assert.deepEqual({ ...row }, { view: true, attempts: false, learners: false, accounts: false });
});
