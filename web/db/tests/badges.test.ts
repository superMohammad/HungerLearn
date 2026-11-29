/**
 * B9: one saved badge per mastered procedure on /learn. The badge record is the existing mastery row
 * (one per learner × document × procedure); /learn shows badgesFor(learnerProgress(...)) both as the
 * count and as the per-procedure markers.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * Each run creates a fresh database on that server and drops it afterwards; the app database is never touched.
 * A run killed mid-way can leave an hl_test_* database behind; drop it by hand.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { badgesFor } from "@/lib/compose";
import { sql } from "@/lib/db";
import { flagAffectedLearners, gradeAnswer, learnerProgress } from "@/lib/learning";
import { getLearner } from "@/lib/repo";
import type { Learner } from "@/lib/types";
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

const PROC = "late-order";
const STAY = "pickup-wait";
/** Option 0 is the correct answer. */
const MCQ = {
  format: "mcq", prompt: "ماذا تفعل؟", scene: null, time_limit_seconds: null,
  options: [{ text: "أبلغ الدعم", correct: true, misconception: null }, { text: "أنتظر بصمت", correct: false, misconception: "انتظار" }],
  correct_order: [], feedback: "راجع البند", confidence_tap: true,
};
const PASS = { format: "mcq", choice: 0 } as const;
const FAIL = { format: "mcq", choice: 1 } as const;

/** One published exam item for a procedure in this document version; returns the item id. */
async function publishItem(documentId: string, versionId: string, procedureKey: string, ordinal: number): Promise<string> {
  const t = testDb();
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${documentId}, ${versionId}, ${procedureKey}, ${ordinal}, ${procedureKey}, '[]'::jsonb, '["CW-02"]'::jsonb) RETURNING id`;
  const [pkg] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
    VALUES (${proc.id}, ${documentId}, ${versionId}, ${procedureKey}, 'courier', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
  const [item] = await t<{ id: string }[]>`
    INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
    VALUES (${pkg.id}, ${documentId}, ${versionId}, ${procedureKey}, 'courier', 'exam', 1, 'CW-02', 'q', ${t.json(MCQ)}, 'published') RETURNING id`;
  return item.id;
}

type Items = { changed: string; unchanged: string };
type Fixture = { documentId: string; learner: Learner; v1: Items };

/** A fresh document whose v1 publishes PROC (changed on v2) and STAY (unchanged on v2), and a fresh courier learner. */
async function fixture(name: string): Promise<Fixture> {
  const t = testDb();
  const documentId = `badges-${name}`;
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES (${documentId}, 'تأخر الطلب', 'courier', 'ar', 'v1')`;
  const changed = await publishItem(documentId, "v1", PROC, 1);
  const unchanged = await publishItem(documentId, "v1", STAY, 2);
  const learnerId = `badges-${name}`;
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${learnerId}, ${learnerId}, 'courier', 'riyadh', 'ar', 'phone')`;
  return { documentId, learner: await getLearner(learnerId), v1: { changed, unchanged } };
}

/** What /learn shows: the procedures carrying a "Badge earned" marker (their count is the Badges number). */
async function badges(learner: Learner): Promise<string[]> {
  return badgesFor(await learnerProgress(learner)).map((p) => `${p.documentId}/${p.procedureKey}`);
}

async function masteryRows(learner: Learner, documentId: string): Promise<Record<string, { state: string; version: string }>> {
  const rows = await testDb()<{ procedure_key: string; state: string; version_id: string }[]>`
    SELECT procedure_key, state, version_id FROM mastery WHERE learner_id = ${learner.learnerId} AND document_id = ${documentId}`;
  return Object.fromEntries(rows.map((r) => [r.procedure_key, { state: r.state, version: r.version_id }]));
}

/**
 * Upload 2 changes PROC and leaves STAY alone: v2 becomes current with published training for both
 * (STAY's carried over, PROC's regenerated), v1's items are retired, and PROC's learners are flagged by
 * the same function the carry-over step calls (src/lib/pipeline.ts → flagAffectedLearners).
 * The real upload through docproc and the LLM is verified in the browser (F05/F07).
 */
async function uploadV2(documentId: string): Promise<Items> {
  const t = testDb();
  const changed = await publishItem(documentId, "v2", PROC, 1);
  const unchanged = await publishItem(documentId, "v2", STAY, 2);
  await t`UPDATE training_items SET status = 'outdated' WHERE document_id = ${documentId} AND version_id = 'v1'`;
  await t`UPDATE hl_documents SET current_version_id = 'v2' WHERE document_id = ${documentId}`;
  await flagAffectedLearners(documentId, PROC, "v2", "تحديث");
  return { changed, unchanged };
}

const badge = (f: Fixture, key: string): string => `${f.documentId}/${key}`;

test("passing an exam earns one badge, saved as the mastery row", async () => {
  const f = await fixture("earn");
  assert.deepEqual(await badges(f.learner), []);
  const result = await gradeAnswer(f.learner, f.v1.changed, PASS, "sure");
  assert.equal(result.state, "mastered");
  assert.deepEqual(await badges(f.learner), [badge(f, PROC)]);
  assert.deepEqual(await masteryRows(f.learner, f.documentId), { [PROC]: { state: "mastered", version: "v1" } });
});

test("passing the same exam again keeps exactly one badge", async () => {
  const f = await fixture("repeat");
  await gradeAnswer(f.learner, f.v1.changed, PASS, "sure");
  await gradeAnswer(f.learner, f.v1.changed, PASS, "unsure");
  await gradeAnswer(f.learner, f.v1.changed, PASS, "sure");
  assert.deepEqual(await badges(f.learner), [badge(f, PROC)]);
  assert.equal(Object.keys(await masteryRows(f.learner, f.documentId)).length, 1);
});

test("two mastered procedures: two badges, one each", async () => {
  const f = await fixture("two");
  await gradeAnswer(f.learner, f.v1.changed, PASS, "sure");
  await gradeAnswer(f.learner, f.v1.unchanged, PASS, "sure");
  assert.deepEqual(await badges(f.learner), [badge(f, PROC), badge(f, STAY)]);
});

test("after an upload the unchanged procedure keeps its badge and the changed one loses it", async () => {
  const f = await fixture("refresh");
  await gradeAnswer(f.learner, f.v1.changed, PASS, "sure");
  await gradeAnswer(f.learner, f.v1.unchanged, PASS, "sure");
  const v2 = await uploadV2(f.documentId);
  const states = (await learnerProgress(f.learner)).filter((p) => p.documentId === f.documentId).map((p) => [p.procedureKey, p.state]);
  assert.deepEqual(states, [[PROC, "needs_refresh"], [STAY, "mastered"]]);
  assert.deepEqual(await badges(f.learner), [badge(f, STAY)]);
  // A wrong answer on the revised exam does not bring the badge back.
  const wrong = await gradeAnswer(f.learner, v2.changed, FAIL, "sure");
  assert.equal(wrong.state, "needs_refresh");
  assert.deepEqual(await badges(f.learner), [badge(f, STAY)]);
});

test("passing the revised exam restores the badge on the new version", async () => {
  const f = await fixture("restore");
  await gradeAnswer(f.learner, f.v1.changed, PASS, "sure");
  await gradeAnswer(f.learner, f.v1.unchanged, PASS, "sure");
  const v2 = await uploadV2(f.documentId);
  const result = await gradeAnswer(f.learner, v2.changed, PASS, "sure");
  assert.equal(result.state, "mastered");
  assert.deepEqual(await badges(f.learner), [badge(f, PROC), badge(f, STAY)]);
  assert.deepEqual(await masteryRows(f.learner, f.documentId), {
    [PROC]: { state: "mastered", version: "v2" },
    [STAY]: { state: "mastered", version: "v1" },
  });
});
