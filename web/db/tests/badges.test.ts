/**
 * B9: one saved badge per mastered procedure on /learn. The badge record is the existing mastery row
 * (one per learner × document × procedure); /learn shows badgesFor(learnerProgress(...)) both as the
 * count and as the per-procedure markers.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * Each run creates a fresh database on that server and drops it afterwards; the app database is never touched.
 * A run killed mid-way can leave an hl_test_* database behind; drop it by hand.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { badgesFor } from "@/lib/compose";
import { sql } from "@/lib/db";
import { gradeAnswer, learnerProgress } from "@/lib/learning";
import { getLearner } from "@/lib/repo";
import type { Learner } from "@/lib/types";

const WEB = path.resolve(import.meta.dirname, "..", "..");
const REPO = path.resolve(WEB, "..");

const adminUrl = process.env.TEST_DATABASE_URL;
if (adminUrl === undefined || adminUrl === "") {
  throw new Error("Set TEST_DATABASE_URL to a Postgres superuser URL (a fresh database is created and dropped on that server)");
}
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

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
  const migrate = spawnSync(process.execPath, [path.join(WEB, "node_modules", "tsx", "dist", "cli.mjs"), "scripts/migrate.mts"], {
    cwd: WEB,
    env: { ...process.env, DATABASE_URL: testUrl },
    encoding: "utf8",
  });
  assert.equal(migrate.status, 0, `pnpm db:migrate failed:\n${migrate.stdout}\n${migrate.stderr}`);
  Object.assign(process.env, {
    DATABASE_URL: testUrl,
    READONLY_DATABASE_URL: "postgresql://unused@127.0.0.1:1/unused",
    LLM_BASE_URL: "http://127.0.0.1:1/v1",
    LLM_MODEL: "unused-model",
    LLM_API_KEY: "unused",
    LLM_REASONING_EFFORT: "none",
    LLM_PRICES_USD_PER_MTOK: JSON.stringify({ "unused-model": { input: 0, output: 0 } }),
    DOCPROC_DIR: "unused",
    DOCPROC_BIN: "unused",
    MEDIA_DIR: path.join(REPO, "media"),
    MEDIA_BIN: "unused",
    MEDIA_OUT_DIR: "unused",
    UPLOAD_DIR: "unused",
    TRAINING_PROMPT_PATH: path.join(REPO, "hunger-learn-training-generator-prompt.md"),
    OLLAMA_URL: "unused",
    DEMO_PASSWORD: "test-password",
  });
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
/** Option 0 is the correct answer. */
const MCQ = {
  format: "mcq", prompt: "ماذا تفعل؟", scene: null, time_limit_seconds: null,
  options: [{ text: "أبلغ الدعم", correct: true, misconception: null }, { text: "أنتظر بصمت", correct: false, misconception: "انتظار" }],
  correct_order: [], feedback: "راجع البند", confidence_tap: true,
};
const PASS = { format: "mcq", choice: 0 } as const;

/** One published exam item for PROC in this document version; returns the item id. */
async function publishVersion(documentId: string, versionId: string): Promise<string> {
  const t = testDb();
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${documentId}, ${versionId}, ${PROC}, 1, 'تأخر الطلب', '[]'::jsonb, '["CW-02"]'::jsonb) RETURNING id`;
  const [pkg] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
    VALUES (${proc.id}, ${documentId}, ${versionId}, ${PROC}, 'courier', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
  const [item] = await t<{ id: string }[]>`
    INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
    VALUES (${pkg.id}, ${documentId}, ${versionId}, ${PROC}, 'courier', 'exam', 1, 'CW-02', 'q', ${t.json(MCQ)}, 'published') RETURNING id`;
  return item.id;
}

/** A fresh document with v1 published and a fresh courier learner. */
async function fixture(name: string): Promise<{ documentId: string; learner: Learner; v1Item: string }> {
  const t = testDb();
  const documentId = `badges-${name}`;
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES (${documentId}, 'تأخر الطلب', 'courier', 'ar', 'v1')`;
  const v1Item = await publishVersion(documentId, "v1");
  const learnerId = `badges-${name}`;
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${learnerId}, ${learnerId}, 'courier', 'riyadh', 'ar', 'phone')`;
  return { documentId, learner: await getLearner(learnerId), v1Item };
}

/** What /learn shows: the badge count and the procedures carrying a "Badge earned" marker. */
async function badges(learner: Learner): Promise<string[]> {
  return badgesFor(await learnerProgress(learner)).map((p) => `${p.documentId}/${p.procedureKey}`);
}

async function masteryRows(learner: Learner, documentId: string): Promise<{ state: string; version_id: string }[]> {
  const rows = await testDb()<{ state: string; version_id: string }[]>`
    SELECT state, version_id FROM mastery WHERE learner_id = ${learner.learnerId} AND document_id = ${documentId}`;
  return [...rows];
}

/**
 * v2 changes PROC: the new version becomes current with its own published exam, the old items are
 * retired, and mastery is flagged exactly as the carry-over step does (src/lib/pipeline.ts, the
 * `UPDATE mastery SET state = 'needs_refresh'` statement). The full v2 browser flow needs the LLM;
 * it is verified separately once B7 lands.
 */
async function reviseProcedure(documentId: string): Promise<string> {
  const t = testDb();
  const v2Item = await publishVersion(documentId, "v2");
  await t`UPDATE training_items SET status = 'outdated' WHERE document_id = ${documentId} AND version_id = 'v1'`;
  await t`UPDATE hl_documents SET current_version_id = 'v2' WHERE document_id = ${documentId}`;
  await t`UPDATE mastery SET state = 'needs_refresh', version_id = 'v2', updated_at = now()
          WHERE document_id = ${documentId} AND procedure_key = ${PROC} AND state IN ('mastered', 'in_progress')`;
  return v2Item;
}

test("passing the exam earns one badge, saved as the mastery row", async () => {
  const { documentId, learner, v1Item } = await fixture("earn");
  assert.deepEqual(await badges(learner), []);
  const result = await gradeAnswer(learner, v1Item, PASS, "sure");
  assert.equal(result.state, "mastered");
  assert.deepEqual(await badges(learner), [`${documentId}/${PROC}`]);
  assert.deepEqual(await masteryRows(learner, documentId), [{ state: "mastered", version_id: "v1" }]);
});

test("passing the same exam again keeps exactly one badge", async () => {
  const { documentId, learner, v1Item } = await fixture("repeat");
  await gradeAnswer(learner, v1Item, PASS, "sure");
  await gradeAnswer(learner, v1Item, PASS, "unsure");
  await gradeAnswer(learner, v1Item, PASS, "sure");
  assert.deepEqual(await badges(learner), [`${documentId}/${PROC}`]);
  assert.equal((await masteryRows(learner, documentId)).length, 1);
});

test("a procedure that needs a refresher shows no badge", async () => {
  const { documentId, learner, v1Item } = await fixture("refresh");
  await gradeAnswer(learner, v1Item, PASS, "sure");
  await reviseProcedure(documentId);
  const progress = await learnerProgress(learner);
  // Other tests' documents are also published for couriers; only this one has an attempt by this learner.
  assert.deepEqual(progress.filter((p) => p.documentId === documentId).map((p) => p.state), ["needs_refresh"]);
  assert.deepEqual(await badges(learner), []);
});

test("passing the revised exam restores the badge on the new version", async () => {
  const { documentId, learner, v1Item } = await fixture("restore");
  await gradeAnswer(learner, v1Item, PASS, "sure");
  const v2Item = await reviseProcedure(documentId);
  const result = await gradeAnswer(learner, v2Item, PASS, "sure");
  assert.equal(result.state, "mastered");
  assert.deepEqual(await badges(learner), [`${documentId}/${PROC}`]);
  assert.deepEqual(await masteryRows(learner, documentId), [{ state: "mastered", version_id: "v2" }]);
});
