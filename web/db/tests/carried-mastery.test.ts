/**
 * #39 (B8 follow-up): a procedure carried over unchanged to a new upload keeps the learner's badge. Carried
 * items get new ids, so the learner has no answers on the new upload; a stored "mastered" means no change
 * flagged them (a change sets needs_refresh), so they are not asked again.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * Each run creates a fresh database on that server and drops it afterwards; the app database is never touched.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { nextScreen } from "@/lib/learning";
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

const DOC = "courier-pickup-wait";

const MCQ: QuestionPayload = {
  format: "mcq", prompt: "متى ترسل بلاغ التأخر؟", scene: null, time_limit_seconds: null, feedback: "f", confidence_tap: true, correct_order: [],
  options: [{ text: "بعد 10 دقائق", correct: true, misconception: null }, { text: "بعد ساعة", correct: false, misconception: null }],
};

/**
 * Upload v2 is current; the procedure's training (lesson + exam) is published on v2, carried over from v1
 * (carried_over events) or generated anew on v2 ("generated" events); the learner's mastery row is as given.
 */
async function fixture(procedureKey: string, learnerId: string, mastery: { state: string; versionId: string } | null, how: "carried_over" | "generated"): Promise<void> {
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id)
          VALUES (${DOC}, 'انتظار الاستلام', 'courier', 'ar', 'v2') ON CONFLICT DO NOTHING`;
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${DOC}, 'v2', ${procedureKey}, 1, 'تأخر التجهيز', '["أرسل البلاغ"]'::jsonb, '["CW-02"]'::jsonb) RETURNING id`;
  const [pkg] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
    VALUES (${proc.id}, ${DOC}, 'v2', ${procedureKey}, 'courier', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
  const lesson = { title: "تأخر التجهيز", key_points: [{ text: "أرسل بلاغ التأخر بعد 10 دقائق", stable_id: "CW-02", quote: "بعد 10 دقائق" }], video: null };
  const items = await t<{ id: string }[]>`
    INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
    VALUES (${pkg.id}, ${DOC}, 'v2', ${procedureKey}, 'courier', 'lesson', 0, 'CW-02', 'بعد 10 دقائق', ${t.json(lesson as never)}, 'published'),
           (${pkg.id}, ${DOC}, 'v2', ${procedureKey}, 'courier', 'exam', 1, 'CW-02', 'بعد 10 دقائق', ${t.json(MCQ as never)}, 'published')
    RETURNING id`;
  for (const item of items) {
    await t`INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
            VALUES (${item.id}, 'ai:pipeline', ${how}, NULL, 'published', 'v2', '')`;
  }
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${learnerId}, 'Fahad', 'courier', 'riyadh', 'ar', 'laptop')`;
  if (mastery !== null) {
    await t`INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state) VALUES (${learnerId}, ${DOC}, ${procedureKey}, ${mastery.versionId}, ${mastery.state})`;
  }
}

async function screenKind(learnerId: string, procedureKey: string, mode: "auto" | "lesson" | "questions"): Promise<string> {
  const s = await nextScreen(await getLearner(learnerId), await getDocument(DOC), procedureKey, mode);
  return s.kind === "screen" ? s.spec.kind : s.kind;
}

test("a learner who passed v1 keeps the badge on a procedure carried over to v2: not asked again", async () => {
  await fixture("carried", "verify-carried", { state: "mastered", versionId: "v1" }, "carried_over");
  assert.equal(await screenKind("verify-carried", "carried", "auto"), "mastered");
  assert.equal(await screenKind("verify-carried", "carried", "questions"), "mastered");
  assert.equal(await screenKind("verify-carried", "carried", "lesson"), "lesson", "the lesson stays reachable to review");
});

test("a learner still in training, or new to the procedure, takes the v2 training as usual", async () => {
  await fixture("carried-progress", "verify-carried-progress", { state: "in_progress", versionId: "v1" }, "carried_over");
  assert.equal(await screenKind("verify-carried-progress", "carried-progress", "questions"), "question");
  await fixture("carried-new", "verify-carried-new", null, "carried_over");
  assert.equal(await screenKind("verify-carried-new", "carried-new", "auto"), "lesson");
});

test("a badge from v1 does not stand for a procedure generated anew on v2, even without a needs_refresh flag", async () => {
  // E.g. the learner passed v1 while the update was still regenerating this changed procedure.
  await fixture("regenerated", "verify-regenerated", { state: "mastered", versionId: "v1" }, "generated");
  assert.equal(await screenKind("verify-regenerated", "regenerated", "questions"), "question");
});
