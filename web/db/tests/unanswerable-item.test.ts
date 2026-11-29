/**
 * #38: a published question that cannot be answered (an order question with no steps) must not trap the
 * learner on the lesson, and must not block the badge. The flow skips it; mastery counts only answerable exams.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * Each run creates a fresh database on that server and drops it afterwards; the app database is never touched.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { gradeAnswer, nextScreen } from "@/lib/learning";
import { getDocument, getLearner } from "@/lib/repo";
import type { QuestionPayload } from "@/lib/types";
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

const DOC = "partner-packing-sealing", VERSION = "v1";

const MCQ: QuestionPayload = {
  format: "mcq", prompt: "ماذا تفعل إذا كان الملصق لا يطابق الطلب؟", scene: null, time_limit_seconds: null, feedback: "f",
  confidence_tap: true, correct_order: [],
  options: [
    { text: "أوقف التغليف واطلب ملصقًا صحيحًا", correct: true, misconception: null },
    { text: "أكمل التغليف", correct: false, misconception: "يظن أن الملصق لا يهم" },
  ],
};
/** What the generator produced in #38: an order question with no steps, published despite its flag. */
const EMPTY_ORDER: QuestionPayload = { ...MCQ, format: "order_steps", prompt: "رتّب الخطوات", options: [], correct_order: [] };
const RIGHT = { format: "mcq" as const, choice: 0 };

/** A partner procedure with a lesson, the given practice and exam questions (all published), and a fresh learner. */
async function fixture(procedureKey: string, learnerId: string, practice: QuestionPayload[], exams: QuestionPayload[]): Promise<{ practice: string[]; exams: string[] }> {
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, partner_type, language, current_version_id)
          VALUES (${DOC}, 'تغليف الطلبات وإغلاقها', 'partner', 'restaurant', 'ar', ${VERSION}) ON CONFLICT DO NOTHING`;
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${DOC}, ${VERSION}, ${procedureKey}, 1, 'مطابقة ملصق الكيس', '["طابق الملصق"]'::jsonb, '["PS-01"]'::jsonb) RETURNING id`;
  const [pkg] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
    VALUES (${proc.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'partner', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
  const lesson = { title: "مطابقة ملصق الكيس", key_points: [{ text: "طابق الملصق مع الطلب قبل الإغلاق", stable_id: "PS-01", quote: "طابق الملصق" }], video: null };
  await t`
    INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
    VALUES (${pkg.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'partner', 'lesson', 0, 'PS-01', 'طابق الملصق', ${t.json(lesson as never)}, 'published')`;
  const insert = async (kind: "practice" | "exam", ordinal: number, payload: QuestionPayload): Promise<string> => {
    const [row] = await t<{ id: string }[]>`
      INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
      VALUES (${pkg.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'partner', ${kind}, ${ordinal}, 'PS-01', 'طابق الملصق', ${t.json(payload as never)}, 'published')
      RETURNING id`;
    return row.id;
  };
  const practiceIds: string[] = [];
  for (const [i, p] of practice.entries()) practiceIds.push(await insert("practice", 1 + i, p));
  const examIds: string[] = [];
  for (const [i, e] of exams.entries()) examIds.push(await insert("exam", 10 + i, e));
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${learnerId}, 'Laymouna', 'partner', 'riyadh', 'ar', 'tablet')`;
  return { practice: practiceIds, exams: examIds };
}

async function screen(learnerId: string, procedureKey: string, mode: "auto" | "questions"): Promise<{ kind: string; itemId: string | null }> {
  const s = await nextScreen(await getLearner(learnerId), await getDocument(DOC), procedureKey, mode);
  if (s.kind !== "screen") return { kind: s.kind, itemId: null };
  return { kind: s.spec.kind, itemId: s.spec.kind === "question" ? s.spec.itemId : null };
}

test("an unanswerable practice question is skipped: Start training shows a question, never the lesson again", async () => {
  const f = await fixture("empty-practice", "verify-empty-practice", [EMPTY_ORDER, MCQ], [MCQ]);
  assert.equal((await screen("verify-empty-practice", "empty-practice", "auto")).kind, "lesson");
  assert.deepEqual(await screen("verify-empty-practice", "empty-practice", "questions"), { kind: "question", itemId: f.practice[1] });
  await gradeAnswer(await getLearner("verify-empty-practice"), f.practice[1], RIGHT, "sure");
  assert.deepEqual(await screen("verify-empty-practice", "empty-practice", "questions"), { kind: "question", itemId: f.exams[0] });
  const passed = await gradeAnswer(await getLearner("verify-empty-practice"), f.exams[0], RIGHT, "sure");
  assert.equal(passed.state, "mastered");
  assert.equal((await screen("verify-empty-practice", "empty-practice", "questions")).kind, "result", "the passed result screen (1 of 1)");
});

test("an unanswerable exam question neither traps the learner nor blocks the badge", async () => {
  const f = await fixture("empty-exam", "verify-empty-exam", [MCQ], [EMPTY_ORDER, MCQ]);
  await gradeAnswer(await getLearner("verify-empty-exam"), f.practice[0], RIGHT, "sure");
  assert.deepEqual(await screen("verify-empty-exam", "empty-exam", "questions"), { kind: "question", itemId: f.exams[1] });
  const passed = await gradeAnswer(await getLearner("verify-empty-exam"), f.exams[1], RIGHT, "sure");
  assert.equal(passed.state, "mastered");
  assert.equal((await screen("verify-empty-exam", "empty-exam", "questions")).kind, "result", "the passed result screen (1 of 1)");
});

test("with no answerable exam question the procedure is not ready: no loop and no badge", async () => {
  await fixture("only-empty-exam", "verify-only-empty-exam", [], [EMPTY_ORDER]);
  assert.equal((await screen("verify-only-empty-exam", "only-empty-exam", "auto")).kind, "lesson");
  assert.equal((await screen("verify-only-empty-exam", "only-empty-exam", "questions")).kind, "empty");
});
