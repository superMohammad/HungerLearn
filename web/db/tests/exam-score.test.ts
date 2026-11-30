/**
 * Exam score and pass mark (plan 2026-11-29-exam-score.md): the learner answers every exam question once, sees
 * "You got 2 of 3", and passes at two thirds. Below that a retake practises the missed rules and re-asks only the
 * wrong questions. The screen, the stored mastery and the scores on My training / readiness all agree.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * Each run creates a fresh database on that server and drops it afterwards; the app database is never touched.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { examScores, scoreKey } from "@/lib/exam-results";
import { gradeAnswer, nextScreen, reconcilePassedMastery, type ScreenMode } from "@/lib/learning";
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

const DOC = "courier-pickup-wait", VERSION = "v1";
const MCQ: QuestionPayload = {
  format: "mcq", prompt: "مرّت ٩ دقائق والطلب قيد التجهيز. ماذا تفعل؟", scene: null, time_limit_seconds: null, feedback: "f",
  confidence_tap: true, correct_order: [],
  options: [
    { text: "أبلّغ مسؤول التوزيع", correct: true, misconception: null },
    { text: "أنتظر دون إبلاغ", correct: false, misconception: "يظن أن الانتظار يكفي" },
  ],
};
const RIGHT = { format: "mcq" as const, choice: 0 };
const WRONG = { format: "mcq" as const, choice: 1 };

/** A courier procedure with three rules (CW-01..03): one practice and one exam question each, all published. */
async function fixture(procedureKey: string, learnerIds: string[]): Promise<{ practice: string[]; exams: string[] }> {
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id)
          VALUES (${DOC}, 'انتظار الاستلام', 'courier', 'ar', ${VERSION}) ON CONFLICT DO NOTHING`;
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${DOC}, ${VERSION}, ${procedureKey}, 1, 'تأخر التجهيز', '[]'::jsonb, '["CW-01","CW-02","CW-03"]'::jsonb) RETURNING id`;
  const [pkg] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
    VALUES (${proc.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'courier', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
  const insert = async (kind: "practice" | "exam", ordinal: number, rule: string): Promise<string> => {
    const [row] = await t<{ id: string }[]>`
      INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
      VALUES (${pkg.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'courier', ${kind}, ${ordinal}, ${rule}, 'أبلّغ مسؤول التوزيع', ${t.json(MCQ as never)}, 'published')
      RETURNING id`;
    return row.id;
  };
  const practice = [await insert("practice", 1, "CW-01"), await insert("practice", 2, "CW-02"), await insert("practice", 3, "CW-03")];
  const exams = [await insert("exam", 10, "CW-01"), await insert("exam", 11, "CW-02"), await insert("exam", 12, "CW-03")];
  for (const id of learnerIds) {
    await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${id}, ${id}, 'courier', 'riyadh', 'ar', 'laptop')`;
  }
  return { practice, exams };
}

/** The next screen, reduced to what the tests compare. */
async function screen(learnerId: string, procedureKey: string, mode: ScreenMode): Promise<unknown> {
  const s = await nextScreen(await getLearner(learnerId), await getDocument(DOC), procedureKey, mode);
  if (s.kind === "result") return { kind: "result", correct: s.correct, total: s.total, passed: s.passed };
  if (s.kind === "screen") return s.spec.kind === "question" ? { kind: "question", itemId: s.spec.itemId } : { kind: s.spec.kind };
  return { kind: s.kind };
}

test("2 of 3: a wrong answer does not interrupt the round; the learner passes, earns the badge, and the score shows", async () => {
  const f = await fixture("two-of-three", ["score-2of3"]);
  const l = await getLearner("score-2of3");
  for (const p of f.practice) await gradeAnswer(l, p, RIGHT, "sure");
  const wrong = await gradeAnswer(l, f.exams[0], WRONG, "sure");
  assert.equal(wrong.state, "in_progress");
  assert.deepEqual(await screen("score-2of3", "two-of-three", "questions"), { kind: "question", itemId: f.exams[1] }, "no detour to practice");
  await gradeAnswer(l, f.exams[1], RIGHT, "sure");
  const passed = await gradeAnswer(l, f.exams[2], RIGHT, "sure");
  assert.equal(passed.state, "mastered", "2 of 3 reaches the pass mark: the badge is saved");
  assert.deepEqual(await screen("score-2of3", "two-of-three", "auto"), { kind: "result", correct: 2, total: 3, passed: true });
  const scores = await examScores({ learnerId: "score-2of3" });
  assert.deepEqual(scores.get(scoreKey("score-2of3", DOC, "two-of-three")), { correct: 2, total: 3, passed: true });
});

test("answers given before the two-thirds rule: opening the procedure shows the pass and saves the badge", async () => {
  const f = await fixture("legacy", ["score-legacy"]);
  const t = testDb();
  // Under the old rule (every answer right) 2 of 3 left this learner in training; the new rule passes them.
  for (const [i, [id, correct]] of ([[f.exams[0], true], [f.exams[1], true], [f.exams[2], false]] as const).entries()) {
    await t`INSERT INTO attempts (learner_id, item_id, document_id, version_id, procedure_key, kind, format, answer, confidence, correct, created_at)
            VALUES ('score-legacy', ${id}, ${DOC}, ${VERSION}, 'legacy', 'exam', 'mcq', '{}'::jsonb, 'sure', ${correct}, now() + make_interval(secs => ${i}))`;
  }
  await t`INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state) VALUES ('score-legacy', ${DOC}, 'legacy', ${VERSION}, 'in_progress')`;
  assert.deepEqual(await screen("score-legacy", "legacy", "auto"), { kind: "result", correct: 2, total: 3, passed: true });
  const [row] = await t<{ state: string }[]>`SELECT state FROM mastery WHERE learner_id = 'score-legacy' AND procedure_key = 'legacy'`;
  assert.equal(row.state, "mastered", "the stored badge caught up with the result the learner sees");
});

test("mastery:recompute gives the badge to every learner whose answers already pass, without opening the screen; re-running changes nothing", async () => {
  const f = await fixture("backfill", ["score-backfill", "score-backfill-fail"]);
  const t = testDb();
  const answers = { "score-backfill": [true, true, false], "score-backfill-fail": [true, false, false] } as const;
  for (const [learnerId, results] of Object.entries(answers)) {
    for (const [i, correct] of results.entries()) {
      await t`INSERT INTO attempts (learner_id, item_id, document_id, version_id, procedure_key, kind, format, answer, confidence, correct, created_at)
              VALUES (${learnerId}, ${f.exams[i]}, ${DOC}, ${VERSION}, 'backfill', 'exam', 'mcq', '{}'::jsonb, 'sure', ${correct}, now() + make_interval(secs => ${i}))`;
    }
    await t`INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state) VALUES (${learnerId}, ${DOC}, 'backfill', ${VERSION}, 'in_progress')`;
  }
  assert.ok(await reconcilePassedMastery() >= 1);
  const rows = await t<{ learner_id: string; state: string }[]>`SELECT learner_id, state FROM mastery WHERE procedure_key = 'backfill' ORDER BY learner_id`;
  assert.deepEqual(rows.map((r) => [r.learner_id, r.state]), [["score-backfill", "mastered"], ["score-backfill-fail", "in_progress"]]);
  assert.equal(await reconcilePassedMastery(), 0, "nothing left to update");
});

test("1 of 3: the result waits; a retake practises the missed rules, re-asks only the wrong questions, then passes", async () => {
  const f = await fixture("one-of-three", ["score-1of3", "score-none"]);
  const l = await getLearner("score-1of3");
  for (const p of f.practice) await gradeAnswer(l, p, RIGHT, "sure");
  await gradeAnswer(l, f.exams[0], RIGHT, "sure");
  await gradeAnswer(l, f.exams[1], WRONG, "sure");
  const failed = await gradeAnswer(l, f.exams[2], WRONG, "unsure");
  assert.equal(failed.state, "in_progress");
  const result = { kind: "result", correct: 1, total: 3, passed: false };
  assert.deepEqual(await screen("score-1of3", "one-of-three", "auto"), result);
  assert.deepEqual(await screen("score-1of3", "one-of-three", "questions"), result, "only the retake button starts a retake");
  assert.deepEqual(await screen("score-1of3", "one-of-three", "retake"), { kind: "question", itemId: f.practice[1] }, "practice of a missed rule (CW-02)");
  await gradeAnswer(l, f.practice[1], RIGHT, "sure");
  assert.deepEqual(await screen("score-1of3", "one-of-three", "auto"), { kind: "question", itemId: f.practice[2] }, "a started retake goes on");
  await gradeAnswer(l, f.practice[2], RIGHT, "sure");
  assert.deepEqual(await screen("score-1of3", "one-of-three", "auto"), { kind: "question", itemId: f.exams[1] }, "CW-01's exam was right: not asked again");
  await gradeAnswer(l, f.exams[1], RIGHT, "sure");
  const passed = await gradeAnswer(l, f.exams[2], WRONG, "sure");
  assert.equal(passed.state, "mastered", "2 of 3 after the retake");
  assert.deepEqual(await screen("score-1of3", "one-of-three", "auto"), { kind: "result", correct: 2, total: 3, passed: true });
  // Readiness reads every learner: only those with a finished round have a score.
  const scores = await examScores({});
  assert.deepEqual(scores.get(scoreKey("score-1of3", DOC, "one-of-three")), { correct: 2, total: 3, passed: true });
  assert.equal(scores.get(scoreKey("score-none", DOC, "one-of-three")), undefined);
});
