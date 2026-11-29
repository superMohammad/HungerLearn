/**
 * #39 item 1: two packages of one procedure (a double-click on "Generate training") must never both reach
 * learners. Publishing keeps only the newest approved package per procedure, and a second generation of a
 * procedure is refused while the first is still running.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * Each run creates a fresh database on that server and drops it afterwards; the app database is never touched.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { claimGenerationJob } from "@/lib/pipeline";
import { publishApproved } from "@/lib/review";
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
  format: "mcq", prompt: "متى ترسل بلاغ التأخر؟", scene: null, time_limit_seconds: null, feedback: "f", confidence_tap: true, correct_order: [],
  options: [{ text: "بعد 10 دقائق", correct: true, misconception: null }, { text: "بعد ساعة", correct: false, misconception: null }],
};

async function procedure(procedureKey: string): Promise<string> {
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id)
          VALUES (${DOC}, 'انتظار الاستلام', 'courier', 'ar', ${VERSION}) ON CONFLICT DO NOTHING`;
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${DOC}, ${VERSION}, ${procedureKey}, 1, ${`عنوان ${procedureKey}`}, '[]'::jsonb, '["CW-02"]'::jsonb) RETURNING id`;
  return proc.id;
}

/** A package of one exam item in the given status, created `minutesAgo` minutes ago. */
async function pkg(procedureId: string, procedureKey: string, minutesAgo: number, status: string): Promise<string> {
  const t = testDb();
  const [row] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas, created_at)
    VALUES (${procedureId}, ${DOC}, ${VERSION}, ${procedureKey}, 'courier', 'ar', 'ok', '[]', '[]', '[]', now() - make_interval(mins => ${minutesAgo}))
    RETURNING id`;
  const [item] = await t<{ id: string }[]>`
    INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
    VALUES (${row.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'courier', 'exam', 1, 'CW-02', 'q', ${t.json(MCQ as never)}, ${status}) RETURNING id`;
  return item.id;
}

async function statusOf(itemId: string): Promise<string> {
  const [row] = await testDb()<{ status: string }[]>`SELECT status FROM training_items WHERE id = ${itemId}`;
  return row.status;
}

test("two approved packages of one procedure: only the newest is published, the older one is retired", async () => {
  const procId = await procedure("double");
  const older = await pkg(procId, "double", 10, "approved");
  const newer = await pkg(procId, "double", 1, "approved");
  const outcome = await publishApproved(DOC, VERSION, "admin:test");
  assert.equal(await statusOf(newer), "published");
  assert.equal(await statusOf(older), "outdated");
  assert.equal(outcome.published, 1);
  const [event] = await testDb()<{ action: string; from_status: string; to_status: string }[]>`
    SELECT action, from_status, to_status FROM item_events WHERE item_id = ${older}`;
  assert.deepEqual({ ...event }, { action: "retire", from_status: "approved", to_status: "outdated" });
});

test("an approved package replaces the published one of its procedure; other procedures are untouched", async () => {
  const procA = await procedure("replace-a"), procB = await procedure("replace-b");
  const live = await pkg(procA, "replace-a", 30, "published");
  const next = await pkg(procA, "replace-a", 2, "approved");
  const other = await pkg(procB, "replace-b", 30, "published");
  await publishApproved(DOC, VERSION, "admin:test");
  assert.equal(await statusOf(next), "published");
  assert.equal(await statusOf(live), "outdated");
  assert.equal(await statusOf(other), "published");
});

test("an older package approved after the newer one went live never replaces it (review order does not matter)", async () => {
  const procId = await procedure("late-old");
  const older = await pkg(procId, "late-old", 10, "verified");
  const newer = await pkg(procId, "late-old", 1, "approved");
  await publishApproved(DOC, VERSION, "admin:test");
  assert.equal(await statusOf(newer), "published");
  await testDb()`UPDATE training_items SET status = 'approved' WHERE id = ${older}`;
  await publishApproved(DOC, VERSION, "admin:test");
  assert.equal(await statusOf(newer), "published", "the newer live package stays live");
  assert.equal(await statusOf(older), "outdated");
});

test("an older package's approval held back by the gate is retired too, so an override cannot revive it", async () => {
  const procId = await procedure("held-old");
  const older = await pkg(procId, "held-old", 10, "approved");
  await testDb()`UPDATE training_items SET flags = '["quote_not_found"]'::jsonb WHERE id = ${older}`;
  const newer = await pkg(procId, "held-old", 1, "approved");
  await publishApproved(DOC, VERSION, "admin:test");
  assert.equal(await statusOf(newer), "published");
  assert.equal(await statusOf(older), "outdated");
});

test("publishing a package in two rounds keeps its first round live", async () => {
  const procId = await procedure("rounds");
  const first = await pkg(procId, "rounds", 5, "approved");
  await publishApproved(DOC, VERSION, "admin:test");
  const [{ package_id }] = await testDb()<{ package_id: string }[]>`SELECT package_id FROM training_items WHERE id = ${first}`;
  const [second] = await testDb()<{ id: string }[]>`
    INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
    VALUES (${package_id}, ${DOC}, ${VERSION}, 'rounds', 'courier', 'exam', 2, 'CW-02', 'q', ${testDb().json(MCQ as never)}, 'approved') RETURNING id`;
  await publishApproved(DOC, VERSION, "admin:test");
  assert.equal(await statusOf(first), "published");
  assert.equal(await statusOf(second.id), "published");
});

test("a second generation of a procedure is refused while the first is running", async () => {
  const procId = await procedure("claim");
  const [first, second] = await Promise.all([claimGenerationJob(procId), claimGenerationJob(procId)]);
  assert.equal([first, second].filter((j) => j !== null).length, 1, "exactly one of two simultaneous clicks starts a job");
  const started = (first ?? second) as number;
  await testDb()`UPDATE pipeline_jobs SET status = 'done', finished_at = now() WHERE id = ${started}`;
  assert.notEqual(await claimGenerationJob(procId), null, "after it finishes, the procedure can be generated again");
});

test("a generation job left running by a crashed server stops blocking after an hour", async () => {
  const procId = await procedure("stale");
  const job = await claimGenerationJob(procId);
  assert.notEqual(job, null);
  assert.equal(await claimGenerationJob(procId), null);
  await testDb()`UPDATE pipeline_jobs SET started_at = now() - interval '61 minutes' WHERE id = ${job as number}`;
  assert.notEqual(await claimGenerationJob(procId), null);
  const [old] = await testDb()<{ status: string }[]>`SELECT status FROM pipeline_jobs WHERE id = ${job as number}`;
  assert.equal(old.status, "failed", "the stale job is closed, so the document page offers the button again");
});
