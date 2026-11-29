/**
 * Team knowledge base (W7 part 3, migration 009) against a fresh database: the threat-model rows of the design
 * note. Posts wait for review; learners see only their role's (and branch's) visible posts, plus their own
 * pending ones; only visible questions get answers; only answers are promoted; a learner's pending posts are capped.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { adminKnowledge, answerQuestion, approvePost, createLearnerPost, hidePost, learnerKnowledge, MAX_PENDING_PER_LEARNER, promoteAnswer, promotedFeedback } from "@/lib/knowledge";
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

async function postId(body: string): Promise<string> {
  const [row] = await testDb()<{ id: string }[]>`SELECT id FROM kb_posts WHERE body = ${body}`;
  return row.id;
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
  // "wait" and "seal" have published training; "draft" is in the version but has none yet.
  for (const [doc, role, key, published] of [["courier-doc", "courier", "wait", true], ["partner-doc", "partner", "seal", true], ["courier-doc", "courier", "draft", false]] as const) {
    const [proc] = await t<{ id: string }[]>`INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
            VALUES (${doc}, 'v1', ${key}, 0, ${key}, '[]'::jsonb, '[]'::jsonb) RETURNING id`;
    const [pkg] = await t<{ id: string }[]>`
      INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
      VALUES (${proc.id}, ${doc}, 'v1', ${key}, ${role}, 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
    await t`INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
            VALUES (${pkg.id}, ${doc}, 'v1', ${key}, ${role}, 'exam', 0, 'c1', 'q', '{}'::jsonb, ${published ? "published" : "approved"})`;
  }
  for (const [id, role, branch] of [["HL-1", "courier", "A"], ["HL-2", "courier", "A"], ["HL-3", "courier", "B"], ["HL-4", "partner", "A"], ["HL-5", "courier", "A"], ["HL-6", "courier", "A"]] as const) {
    await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES (${id}, ${`Learner ${id}`}, ${role}, ${branch}, 'ar', 'phone')`;
  }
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

test("a post waits for review: only its author sees it until an admin approves it", async () => {
  const hl1 = await getLearner("HL-1");
  assert.deepEqual(await createLearnerPost({ learner: hl1, documentId: "courier-doc", procedureKey: "wait", kind: "question", body: "What if the restaurant is closed?", branchOnly: false }), { ok: true });
  const id = await postId("What if the restaurant is closed?");
  assert.deepEqual((await learnerKnowledge(hl1, "courier-doc", "wait")).myPending.map((p) => p.id), [id]);
  assert.deepEqual((await learnerKnowledge(await getLearner("HL-2"), "courier-doc", "wait")).threads, [], "pending is hidden from others");
  assert.equal(await approvePost(id), true);
  assert.equal(await approvePost(id), false, "approving twice changes nothing");
  assert.deepEqual((await learnerKnowledge(await getLearner("HL-2"), "courier-doc", "wait")).threads.map((t) => t.id), [id]);
  assert.deepEqual((await learnerKnowledge(hl1, "courier-doc", "wait")).myPending, []);
});

test("reads filter by role and branch in SQL: another role sees nothing, another branch misses branch-only posts", async () => {
  const hl1 = await getLearner("HL-1");
  await createLearnerPost({ learner: hl1, documentId: "courier-doc", procedureKey: "wait", kind: "tip", body: "Branch A tip: use the back door", branchOnly: true });
  const tip = await postId("Branch A tip: use the back door");
  await approvePost(tip);
  const ids = async (learnerId: string): Promise<string[]> => (await learnerKnowledge(await getLearner(learnerId), "courier-doc", "wait")).threads.map((t) => t.id);
  assert.ok((await ids("HL-2")).includes(tip), "same branch sees it");
  assert.ok(!(await ids("HL-3")).includes(tip), "another branch of the same role does not");
  assert.deepEqual(await ids("HL-4"), [], "another role sees nothing, even asking for the courier document");
  assert.deepEqual(
    await createLearnerPost({ learner: await getLearner("HL-4"), documentId: "courier-doc", procedureKey: "wait", kind: "tip", body: "cross-role", branchOnly: false }),
    { ok: false, key: "procedure" },
    "a learner cannot post on another role's document",
  );
  assert.deepEqual(
    await createLearnerPost({ learner: hl1, documentId: "courier-doc", procedureKey: "nope", kind: "tip", body: "unknown procedure", branchOnly: false }),
    { ok: false, key: "procedure" },
  );
  assert.deepEqual(
    await createLearnerPost({ learner: hl1, documentId: "courier-doc", procedureKey: "draft", kind: "tip", body: "no published training yet", branchOnly: false }),
    { ok: false, key: "procedure" },
    "a procedure without published training takes no posts",
  );
});

test("answers go only to visible questions, reach the question's audience, and a hidden question hides them", async () => {
  const hl1 = await getLearner("HL-1");
  await createLearnerPost({ learner: hl1, documentId: "courier-doc", procedureKey: "wait", kind: "question", body: "<b>Can I</b> leave after 10 minutes?", branchOnly: false });
  const q = await postId("<b>Can I</b> leave after 10 minutes?");
  assert.equal(await answerQuestion({ questionId: q, body: "Not before support confirms.", actor: "admin:t" }), false, "pending question");
  await approvePost(q);
  assert.equal(await answerQuestion({ questionId: q, body: "Not before support confirms.", actor: "admin:t" }), true);
  await createLearnerPost({ learner: hl1, documentId: "courier-doc", procedureKey: "wait", kind: "tip", body: "A tip to try answering", branchOnly: false });
  const tip = await postId("A tip to try answering");
  await approvePost(tip);
  assert.equal(await answerQuestion({ questionId: tip, body: "tips are not answered", actor: "admin:t" }), false);
  const thread = (await learnerKnowledge(await getLearner("HL-3"), "courier-doc", "wait")).threads.find((t) => t.id === q);
  assert.equal(thread?.body, "<b>Can I</b> leave after 10 minutes?", "stored as typed; React renders it as text");
  assert.deepEqual(thread?.answers.map((a) => a.body), ["Not before support confirms."]);
  assert.equal(await hidePost(q), true);
  assert.equal((await learnerKnowledge(await getLearner("HL-3"), "courier-doc", "wait")).threads.find((t) => t.id === q), undefined);
  assert.equal((await adminKnowledge()).find((p) => p.id === q), undefined, "hidden posts leave the admin list too");
});

test("only answers can be promoted, and promoted answers are listed per document without touching training", async () => {
  await createLearnerPost({ learner: await getLearner("HL-2"), documentId: "courier-doc", procedureKey: "wait", kind: "question", body: "Who calls the customer?", branchOnly: false });
  const q = await postId("Who calls the customer?");
  await approvePost(q);
  await answerQuestion({ questionId: q, body: "Support calls; the courier waits.", actor: "admin:t" });
  const answer = await postId("Support calls; the courier waits.");
  assert.equal(await promoteAnswer(q), false, "a question cannot be promoted");
  const [items] = await testDb()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM training_items`;
  assert.equal(await promoteAnswer(answer), true);
  assert.deepEqual((await promotedFeedback("courier-doc")).map((f) => [f.question, f.answer]), [["Who calls the customer?", "Support calls; the courier waits."]]);
  assert.deepEqual(await promotedFeedback("partner-doc"), []);
  const [after] = await testDb()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM training_items`;
  assert.equal(after.n, items.n, "promotion writes no training item");
  const admin = (await adminKnowledge()).find((p) => p.id === q);
  assert.equal(admin?.authorName, "Learner HL-2");
  assert.deepEqual(admin?.answers.map((a) => a.promoted), [true]);
  // Hiding the question later hides its promoted answer from the document page too.
  await hidePost(q);
  assert.deepEqual(await promotedFeedback("courier-doc"), []);
});

test("a learner can have at most 5 posts waiting, and the database refuses empty or oversized bodies", async () => {
  const hl5 = await getLearner("HL-5");
  for (let i = 0; i < MAX_PENDING_PER_LEARNER; i += 1) {
    assert.deepEqual(await createLearnerPost({ learner: hl5, documentId: "courier-doc", procedureKey: "wait", kind: "tip", body: `tip number ${i}`, branchOnly: false }), { ok: true });
  }
  assert.deepEqual(await createLearnerPost({ learner: hl5, documentId: "courier-doc", procedureKey: "wait", kind: "tip", body: "one too many", branchOnly: false }), { ok: false, key: "tooManyPending" });
  const hl1 = await getLearner("HL-1");
  await assert.rejects(
    () => createLearnerPost({ learner: hl1, documentId: "courier-doc", procedureKey: "wait", kind: "tip", body: "x", branchOnly: false }),
    /kb_posts_body_check/,
  );
  await assert.rejects(
    () => testDb()`INSERT INTO kb_posts (document_id, procedure_key, author, author_kind, audience_role, kind, body) VALUES ('courier-doc', 'wait', 'HL-1', 'learner', 'courier', 'tip', ${"x".repeat(1001)})`,
    /kb_posts_body_check/,
  );
  await assert.rejects(
    () => testDb()`INSERT INTO kb_posts (document_id, procedure_key, author, author_kind, audience_role, kind, body, promoted) VALUES ('courier-doc', 'wait', 'HL-1', 'learner', 'courier', 'tip', 'promoted tip', true)`,
    /kb_posts_promoted_answer_only/,
  );
  await assert.rejects(
    () => testDb()`INSERT INTO kb_posts (document_id, procedure_key, author, author_kind, audience_role, kind, body) VALUES ('courier-doc', 'wait', 'admin:t', 'admin', 'courier', 'answer', 'orphan answer')`,
    /kb_posts_answer_has_parent/,
  );
});

// Eight posts at once still leave exactly 5 pending. The race did not reproduce locally without the lock
// (removing it still passed), so this checks the outcome, not the lock itself; the lock is reviewed in code.
test("eight posts sent at once still leave exactly 5 pending", async () => {
  const hl6 = await getLearner("HL-6");
  const outcomes = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    createLearnerPost({ learner: hl6, documentId: "courier-doc", procedureKey: "wait", kind: "tip", body: `race tip ${i}`, branchOnly: false })));
  assert.equal(outcomes.filter((o) => o.ok).length, MAX_PENDING_PER_LEARNER);
  assert.equal(outcomes.filter((o) => !o.ok && o.key === "tooManyPending").length, 8 - MAX_PENDING_PER_LEARNER);
  const [n] = await testDb()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM kb_posts WHERE author = 'HL-6' AND status = 'pending'`;
  assert.equal(n.n, MAX_PENDING_PER_LEARNER);
});
