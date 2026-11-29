/**
 * Atomic package storage (W6 PR1): a package whose item insert fails leaves no training_packages row.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * storePackage is the transactional write extracted from generatePackageFor, so it runs without the LLM.
 * The failing item carries a kind the training_items CHECK constraint rejects; the whole transaction must
 * roll back, including the package row and any item written before the failure.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import type { GeneratedPackage, ResolvedItem } from "@/lib/generation";
import { storePackage } from "@/lib/pipeline";
import type { HlDocument, Procedure, QuestionPayload } from "@/lib/types";
import { appEnv, runScript, testAdminUrl, withDatabase } from "./helpers";

const adminUrl = testAdminUrl();
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = withDatabase(adminUrl, dbName);
// storePackage never opens the read-only (text-to-SQL) connection; the app's env only requires the setting.
const readonlyUrl = testUrl;

const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
let db: postgres.Sql | undefined;
let appEnvSet = false;

function testDb(): postgres.Sql {
  if (db === undefined) throw new Error("test database not created (see the before hook)");
  return db;
}

const QUESTION: QuestionPayload = {
  format: "mcq",
  prompt: "ماذا تفعل؟",
  scene: null,
  time_limit_seconds: null,
  options: [{ text: "أبلّغ", correct: true, misconception: null }],
  correct_order: [],
  feedback: "تبلّغ.",
  confidence_tap: true,
};

/**
 * `kind` is a free string so the test can pass a value the CHECK constraint rejects ("bogus"); the assertion
 * only narrows the factory's output to ResolvedItem. Valid kinds ("practice", "exam") store normally.
 */
function item(kind: string, ordinal: number): ResolvedItem {
  return { kind, ordinal, stableId: "CW-01", quote: "بلّغ مسؤول التوزيع", payload: QUESTION, flags: [], judgeReason: "" } as ResolvedItem;
}

function pkg(items: ResolvedItem[]): GeneratedPackage {
  return { status: "ok", skipReason: null, flags: [], resourceRequests: [], ideas: [], items };
}

/** A fresh document and one procedure, so each test counts only its own rows. */
async function seed(suffix: string): Promise<{ doc: HlDocument; procedure: Procedure }> {
  const t = testDb();
  const documentId = `tx-${suffix}`;
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES (${documentId}, 'اختبار', 'courier', 'ar', 'v1')`;
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${documentId}, 'v1', 'P1', 0, 'إجراء', ${t.json(["بلّغ"])}, ${t.json(["CW-01"])}) RETURNING id`;
  return {
    doc: { documentId, title: "اختبار", role: "courier", partnerType: null, language: "ar", currentVersionId: "v1" },
    procedure: { id: proc.id, documentId, versionId: "v1", procedureKey: "P1", ordinal: 0, title: "إجراء", steps: ["بلّغ"], stableIds: ["CW-01"], titleTranslation: null },
  };
}

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  const migrated = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(migrated.status, 0, `pnpm db:migrate failed:\n${migrated.stdout}\n${migrated.stderr}`);
  // storePackage makes no LLM call; the port is a placeholder so the app env validates.
  Object.assign(process.env, appEnv(testUrl, readonlyUrl, 9));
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

test("a package whose item insert fails leaves no training_packages row, and rolls back the item written before it", async () => {
  const { doc, procedure } = await seed("rollback");
  // The first item stores; the second has a kind the CHECK constraint rejects, failing the whole transaction.
  await assert.rejects(storePackage(doc, procedure, pkg([item("practice", 0), item("bogus", 1)])));
  const [p] = await testDb()<{ n: number }[]>`SELECT count(*)::int AS n FROM training_packages WHERE procedure_id = ${procedure.id}`;
  assert.equal(p.n, 0, "the failed item insert rolled back the package row");
  const [i] = await testDb()<{ n: number }[]>`SELECT count(*)::int AS n FROM training_items WHERE document_id = ${doc.documentId}`;
  assert.equal(i.n, 0, "the item written before the failure was rolled back too");
  const [e] = await testDb()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM item_events ev JOIN training_items i ON i.id = ev.item_id WHERE i.document_id = ${doc.documentId}`;
  assert.equal(e.n, 0, "no audit event survives the rollback");
});

test("a valid package stores its package, items and generated events", async () => {
  const { doc, procedure } = await seed("ok");
  const lessons = await storePackage(doc, procedure, pkg([item("practice", 0), item("exam", 1)]));
  assert.deepEqual(lessons, [], "no lesson items, so no videos to queue");
  const [p] = await testDb()<{ n: number }[]>`SELECT count(*)::int AS n FROM training_packages WHERE procedure_id = ${procedure.id}`;
  assert.equal(p.n, 1);
  const [i] = await testDb()<{ n: number }[]>`SELECT count(*)::int AS n FROM training_items WHERE document_id = ${doc.documentId}`;
  assert.equal(i.n, 2);
  const [e] = await testDb()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM item_events ev JOIN training_items i ON i.id = ev.item_id WHERE i.document_id = ${doc.documentId}`;
  assert.equal(e.n, 2, "one generated event per item");
});