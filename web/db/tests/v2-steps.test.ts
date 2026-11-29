/**
 * A changed procedure gets fresh steps on a v2 upload (plan docs/plans/2026-11-28-v2-stale-steps.md).
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 * The real `runUploadPipeline` runs the v2 update against a fresh database. The LLM is a local fake server.
 * docproc's output (its tables) is written by the test, and DOCPROC_BIN points at a no-op script, so the
 * Python docproc is not needed.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { recordQueued, runUploadPipeline } from "@/lib/pipeline";
import type { ClauseStatus, ComparisonReport } from "@/lib/types";
import { appEnv, REPO, runScript, startFakeLlm, testAdminUrl, withDatabase } from "./helpers";

const adminUrl = testAdminUrl();
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = withDatabase(adminUrl, dbName);
// The v2 update never opens the read-only (text-to-SQL) connection; the app's env only requires the setting.
const readonlyUrl = testUrl;

const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
let db: postgres.Sql | undefined;
let llm: Server | undefined;
let fakeDocprocDir: string | undefined;
let appEnvSet = false;

/** What the fake LLM was asked: the clause texts of each naming call, and each package generator input. */
const namingInputs: string[][] = [];
const generatorInputs: string[] = [];

/** A clause text containing this makes the fake LLM fail every naming call for it (HTTP 500). */
const NAMING_FAILS = "تعذر التسمية";
/** A clause text containing this makes the fake LLM answer with a clause id in the steps, which the app rejects. */
const LEAKS_ID = "معرّف مسرّب";

/** A clause text containing this makes the fake LLM fail every package generation that cites it (HTTP 500). */
const GENERATION_FAILS = "تعذر التوليد";

/** A procedure title containing this makes the fake LLM fail every title-translation call for it (HTTP 500). */
const TRANSLATION_FAILS = "ترجمة تفشل";
/** The fake translation of every procedure title. */
const FAKE_TRANSLATION = "Translated title";

/** The fake naming answer: one step per clause, quoting the clause, so a step shows which text it came from. */
const freshSteps = (quotes: readonly string[]): string[] => quotes.map((q) => `الخطوة: ${q}`);

const FAKE_PACKAGE = {
  procedure_id: "any",
  role: "courier",
  language: "ar",
  status: "ok",
  skip_reason: null,
  lesson: null,
  video: null,
  practice: [
    {
      id: "q1",
      format: "mcq",
      prompt: "ماذا تفعل؟",
      scene: null,
      time_limit_seconds: null,
      options: [
        { text: "أبلّغ", correct: true, misconception: null },
        { text: "أغادر", correct: false, misconception: "يغادر قبل الإبلاغ" },
      ],
      correct_order: [],
      feedback: "تبلّغ.",
      clause_id: "C1",
      quote: "بلّغ",
      confidence_tap: true,
    },
  ],
  exam: [],
  flags: [],
  resource_requests: [],
  ideas: [],
};

function fakeAnswer(system: string, user: string): unknown {
  if (user.includes('"clip_library"')) {
    generatorInputs.push(user);
    if (user.includes(GENERATION_FAILS)) throw new Error("fake generation failure");
    return FAKE_PACKAGE;
  }
  if (system.includes("procedure of a work document")) {
    const input = JSON.parse(user) as { procedures: { procedure_id: string; clauses: string[] }[] };
    for (const p of input.procedures) namingInputs.push(p.clauses);
    if (input.procedures.some((p) => p.clauses.some((q) => q.includes(NAMING_FAILS)))) throw new Error("fake naming failure");
    return {
      procedures: input.procedures.map((p) => ({
        procedure_id: p.procedure_id,
        title: "عنوان جديد",
        steps: p.clauses.some((q) => q.includes(LEAKS_ID)) ? ["راجع C3 ثم بلّغ"] : freshSteps(p.clauses),
      })),
    };
  }
  if (system.includes("Translate each procedure title")) {
    const input = JSON.parse(user) as { procedures: { procedure_id: string; title: string }[] };
    if (input.procedures.some((p) => p.title.includes(TRANSLATION_FAILS))) throw new Error("fake translation failure");
    return { translations: input.procedures.map((p) => ({ procedure_id: p.procedure_id, title: FAKE_TRANSLATION })) };
  }
  if (system.includes("strict fact checker")) return { supported: true, reason: "مدعوم بالنص" };
  throw new Error(`unexpected prompt: ${system.slice(0, 80)}`);
}

function testDb(): postgres.Sql {
  if (db === undefined) throw new Error("test database not created (see the before hook)");
  return db;
}

/** `v2Number` gives a moved clause its new place; otherwise v2 keeps v1's clause number. */
type ClauseSpec = { stableId: string; v1: string; v2: string; status: ClauseStatus; heading: string; number: string; v2Number?: string };
type ProcedureSpec = { key: string; title: string; steps: string[]; stableIds: string[]; withPackage: boolean };

/**
 * Writes what docproc would leave after processing v1 and v2 (clauses and the comparison), and what the app
 * has for v1 (the document, its procedures, and a package for some of them). The document still points at v1.
 */
async function seedDocument(documentId: string, clauses: readonly ClauseSpec[], procedures: readonly ProcedureSpec[]): Promise<void> {
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES (${documentId}, 'انتظار الاستلام', 'courier', 'ar', 'v1')`;
  await t`INSERT INTO documents (document_id) VALUES (${documentId})`;
  for (const [seq, versionId] of ["v1", "v2"].entries()) {
    await t`INSERT INTO document_versions (document_id, version_id, seq, source_file, issues) VALUES (${documentId}, ${versionId}, ${seq + 1}, ${`${versionId}.txt`}, '[]'::jsonb)`;
  }
  for (const [ordinal, c] of clauses.entries()) {
    await t`INSERT INTO clauses (stable_id, document_id, first_version_id, last_version_id) VALUES (${c.stableId}, ${documentId}, 'v1', 'v2')`;
    for (const versionId of ["v1", "v2"] as const) {
      await t`INSERT INTO clause_versions (record_id, document_id, version_id, ordinal, stable_id, quote, statement, clause_number, heading, location, content_hash)
              VALUES (${`${documentId}-${versionId}-${c.stableId}`}, ${documentId}, ${versionId}, ${ordinal}, ${c.stableId}, ${c[versionId]}, '',
                      ${versionId === "v2" ? (c.v2Number ?? c.number) : c.number}, ${c.heading}, ${t.json({ page: 1 })}, ${`${c.stableId}-${c[versionId]}`})`;
    }
  }
  const report: ComparisonReport = {
    old_version_id: "v1",
    new_version_id: "v2",
    complete: true,
    summary: { unchanged: 0, moved: 0, changed: 0, added: 0, removed: 0, needs_review: 0 },
    clauses: clauses.map((c) => ({
      status: c.status,
      stable_id: c.stableId,
      old: { quote: c.v1, heading: c.heading },
      new: { quote: c.v2, heading: c.heading },
      change_reasons: c.status === "changed" ? ["number changed"] : c.status === "moved" ? ["location changed"] : [],
    })),
  };
  await t`INSERT INTO comparisons (document_id, new_version_id, old_version_id, complete, report) VALUES (${documentId}, 'v2', 'v1', true, ${t.json(report)})`;
  for (const [ordinal, p] of procedures.entries()) {
    const [row] = await t<{ id: string }[]>`
      INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
      VALUES (${documentId}, 'v1', ${p.key}, ${ordinal}, ${p.title}, ${t.json(p.steps)}, ${t.json(p.stableIds)}) RETURNING id`;
    if (!p.withPackage) continue;
    const [pkg] = await t<{ id: string }[]>`
      INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
      VALUES (${row.id}, ${documentId}, 'v1', ${p.key}, 'courier', 'ar', 'ok', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb) RETURNING id`;
    await t`INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
            VALUES (${pkg.id}, ${documentId}, 'v1', ${p.key}, 'courier', 'practice', 0, ${p.stableIds[0]}, 'بلّغ', ${t.json(FAKE_PACKAGE.practice[0])}, 'published')`;
  }
}

async function runV2Update(documentId: string): Promise<void> {
  await runUploadPipeline(documentId, "v2", "v2.txt", await recordQueued(documentId, "v2"));
}

async function v2Procedure(documentId: string, key: string): Promise<{ title: string; steps: string[] }> {
  const rows = await testDb()<{ title: string; steps: string[] }[]>`
    SELECT title, steps FROM procedures WHERE document_id = ${documentId} AND version_id = 'v2' AND procedure_key = ${key}`;
  assert.equal(rows.length, 1, `no v2 procedure ${key}`);
  return { title: rows[0].title, steps: rows[0].steps };
}

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  const migrated = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(migrated.status, 0, `pnpm db:migrate failed:\n${migrated.stdout}\n${migrated.stderr}`);
  // docproc's own tables, from its real schema file, so the test follows schema changes.
  const schema = await readFile(path.join(REPO, "-", "docproc", "src", "docproc", "storage", "schema_postgres.sql"), "utf8");
  await testDb().unsafe(schema.replaceAll("{embedding_dim}", "768"));
  // runDocproc runs `<DOCPROC_BIN> process <file> …` in DOCPROC_DIR: with node as the binary, that runs this no-op file.
  fakeDocprocDir = await mkdtemp(path.join(tmpdir(), "hl-fake-docproc-"));
  await writeFile(path.join(fakeDocprocDir, "process"), "// fake docproc: the test already wrote its tables\n");
  llm = await startFakeLlm(fakeAnswer);
  Object.assign(process.env, appEnv(testUrl, readonlyUrl, (llm.address() as AddressInfo).port), {
    DOCPROC_BIN: process.execPath,
    DOCPROC_DIR: fakeDocprocDir,
  });
  appEnvSet = true;
});

/** Always drops the test database, even when setup failed halfway. */
after(async () => {
  const closing = await Promise.allSettled([
    appEnvSet ? sql().end() : Promise.resolve(),
    db?.end() ?? Promise.resolve(),
    new Promise<void>((resolve) => (llm === undefined ? resolve() : llm.close(() => resolve()))),
    fakeDocprocDir === undefined ? Promise.resolve() : rm(fakeDocprocDir, { recursive: true, force: true }),
  ]);
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
  const failed = closing.find((r) => r.status === "rejected");
  if (failed !== undefined) throw failed.reason;
});

const UNIFORM: ClauseSpec = { stableId: "CW-01", v1: "ارتدِ الزي الرسمي قبل دخول الفرع.", v2: "ارتدِ الزي الرسمي قبل دخول الفرع.", status: "unchanged", heading: "١. الزي", number: "1.1" };
const DELAY: ClauseSpec = {
  stableId: "CW-02",
  v1: "إذا بقي الطلب قيد التجهيز بعد ١٥ دقيقة، بلّغ مسؤول التوزيع.",
  v2: "إذا بقي الطلب قيد التجهيز بعد 10 دقائق، بلّغ مسؤول التوزيع.",
  status: "changed",
  heading: "٢. تأخر التجهيز",
  number: "2.1",
};
const HANDOVER: ClauseSpec = { stableId: "CW-03", v1: "سلّم الطلب خلال ٣٠ دقيقة.", v2: "سلّم الطلب خلال 25 دقيقة.", status: "changed", heading: "٣. التسليم", number: "3.1" };
const SEALED: ClauseSpec = { stableId: "CW-04", v1: "لا تفتح الكيس المختوم.", v2: "لا تفتح الكيس المختوم.", status: "moved", heading: "٤. الأكياس", number: "4.1", v2Number: "4.3" };

test("a v2 upload refreshes the steps of changed procedures and leaves unchanged ones alone", { timeout: 120_000 }, async () => {
  const doc = "courier-pickup-wait";
  await seedDocument(doc, [UNIFORM, DELAY, HANDOVER, SEALED], [
    { key: "uniform", title: "الزي الرسمي", steps: ["ارتدِ الزي الرسمي"], stableIds: ["CW-01"], withPackage: true },
    { key: "sealed", title: "الأكياس المختومة", steps: ["لا تفتح الكيس"], stableIds: ["CW-04"], withPackage: true },
    { key: "delay", title: "تأخر تجهيز الطلب", steps: ["انتظر ١٥ دقيقة ثم بلّغ"], stableIds: ["CW-02"], withPackage: true },
    // Changed, but never generated: nothing regenerates it, so only the steps refresh can fix it.
    { key: "handover", title: "تسليم الطلب", steps: ["سلّم خلال ٣٠ دقيقة"], stableIds: ["CW-03"], withPackage: false },
  ]);

  await runV2Update(doc);

  // Changed procedure with a package: new steps from the v2 clause; the title is kept (plan, decision 1).
  assert.deepEqual(await v2Procedure(doc, "delay"), { title: "تأخر تجهيز الطلب", steps: freshSteps([DELAY.v2]) });
  // Its regenerated package was written from the new steps, never the old "15 minutes" ones.
  const delayInputs = generatorInputs.filter((u) => u.includes(DELAY.v2));
  assert.equal(delayInputs.length, 1, "the changed procedure is regenerated once");
  assert.ok(delayInputs[0].includes(freshSteps([DELAY.v2])[0]), "the generator sees the new steps");
  assert.ok(!delayInputs[0].includes("انتظر ١٥ دقيقة ثم بلّغ"), "the generator never sees the old steps");

  // Changed procedure without a package: its steps are refreshed too.
  assert.deepEqual(await v2Procedure(doc, "handover"), { title: "تسليم الطلب", steps: freshSteps([HANDOVER.v2]) });

  // Unchanged and moved procedures (decision 2): copied exactly, and no naming call was made for them.
  assert.deepEqual(await v2Procedure(doc, "uniform"), { title: "الزي الرسمي", steps: ["ارتدِ الزي الرسمي"] });
  assert.deepEqual(await v2Procedure(doc, "sealed"), { title: "الأكياس المختومة", steps: ["لا تفتح الكيس"] });
  // Exactly one naming call each for the two changed procedures, and none for this document's other clauses.
  const thisDoc = new Set([UNIFORM, DELAY, HANDOVER, SEALED].map((c) => c.v2));
  assert.deepEqual(namingInputs.filter((quotes) => quotes.some((q) => thisDoc.has(q))), [[DELAY.v2], [HANDOVER.v2]]);
  // Logged against the new version, so A2c counts the refresh in v2's cost.
  const [logged] = await testDb()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ai_calls WHERE document_id = ${doc} AND version_id = 'v2' AND purpose = 'understand.name_procedures'`;
  assert.equal(logged.n, 2);
});

test("when naming a changed procedure keeps failing, the update job fails and names the procedure", { timeout: 120_000 }, async () => {
  const doc = "courier-naming-fails";
  const broken: ClauseSpec = { ...DELAY, stableId: "NF-02", v2: `${DELAY.v2} ${NAMING_FAILS}` };
  await seedDocument(doc, [broken], [{ key: "delay", title: "تأخر تجهيز الطلب", steps: ["انتظر ١٥ دقيقة ثم بلّغ"], stableIds: ["NF-02"], withPackage: true }]);

  await assert.rejects(runV2Update(doc));

  const jobs = await testDb()<{ status: string; error: string }[]>`
    SELECT status, error FROM pipeline_jobs WHERE document_id = ${doc} AND version_id = 'v2' AND step = 'update'`;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].status, "failed");
  assert.match(jobs[0].error, /تأخر تجهيز الطلب/, "the error names the procedure");
  assert.match(jobs[0].error, /fake naming failure/, "the error says why naming failed");
  assert.equal(namingInputs.filter((q) => q.includes(broken.v2)).length, 3, "the failing AI call was retried 3 times");
  // Nothing was regenerated from the old steps, and the document still points at v1.
  assert.ok(!generatorInputs.some((u) => u.includes(NAMING_FAILS)), "no package generated without fresh steps");
  const [d] = await testDb()<{ current_version_id: string }[]>`SELECT current_version_id FROM hl_documents WHERE document_id = ${doc}`;
  assert.equal(d.current_version_id, "v1");
});

test("an answer that writes a clause id into the steps is rejected 3 times, then the update fails with the reason", { timeout: 120_000 }, async () => {
  const doc = "courier-leaked-id";
  const leaky: ClauseSpec = { ...DELAY, stableId: "LI-02", v2: `${DELAY.v2} ${LEAKS_ID}` };
  await seedDocument(doc, [leaky], [{ key: "delay", title: "تأخر تجهيز الطلب", steps: ["انتظر ١٥ دقيقة ثم بلّغ"], stableIds: ["LI-02"], withPackage: true }]);

  await assert.rejects(runV2Update(doc));

  // The AI call itself succeeds each time; it is nameProcedure's own check that rejects and retries the answer.
  assert.equal(namingInputs.filter((q) => q.includes(leaky.v2)).length, 3, "naming was attempted 3 times");
  const [job] = await testDb()<{ status: string; error: string }[]>`
    SELECT status, error FROM pipeline_jobs WHERE document_id = ${doc} AND version_id = 'v2' AND step = 'update'`;
  assert.equal(job.status, "failed");
  assert.match(job.error, /تأخر تجهيز الطلب/, "the error names the procedure");
  assert.match(job.error, /id written into learner text/, "the error says why the answers were rejected");
  const [p] = await testDb()<{ steps: string[] }[]>`SELECT steps FROM procedures WHERE document_id = ${doc} AND version_id = 'v2'`;
  assert.ok(!p.steps.some((s) => s.includes("C3")), "a rejected answer is never stored");
});

test("translated titles: carried procedures keep theirs, the rest are translated once, logged against v2", { timeout: 120_000 }, async () => {
  const doc = "courier-titles";
  const uniform: ClauseSpec = { ...UNIFORM, stableId: "TT-01" };
  const delay: ClauseSpec = { ...DELAY, stableId: "TT-02" };
  await seedDocument(doc, [uniform, delay], [
    { key: "uniform", title: "الزي الرسمي", steps: ["ارتدِ الزي الرسمي"], stableIds: ["TT-01"], withPackage: true },
    { key: "delay", title: "تأخر تجهيز الطلب", steps: ["انتظر ١٥ دقيقة ثم بلّغ"], stableIds: ["TT-02"], withPackage: true },
  ]);
  await testDb()`UPDATE procedures SET title_translation = 'Uniform' WHERE document_id = ${doc} AND procedure_key = 'uniform'`;

  await runV2Update(doc);

  const rows = await testDb()<{ procedure_key: string; title_translation: string | null }[]>`
    SELECT procedure_key, title_translation FROM procedures WHERE document_id = ${doc} AND version_id = 'v2' ORDER BY procedure_key`;
  assert.deepEqual(rows.map((r) => [r.procedure_key, r.title_translation]), [["delay", FAKE_TRANSLATION], ["uniform", "Uniform"]]);
  const [logged] = await testDb()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ai_calls WHERE document_id = ${doc} AND version_id = 'v2' AND purpose = 'understand.translate_titles'`;
  assert.equal(logged.n, 1, "one translation call, for the procedure that had none");
});

test("a failed title translation fails its own job but v2 still becomes the current version", { timeout: 120_000 }, async () => {
  const doc = "courier-translation-fails";
  const uniform: ClauseSpec = { ...UNIFORM, stableId: "TF-01" };
  await seedDocument(doc, [uniform], [
    { key: "uniform", title: `الزي الرسمي ${TRANSLATION_FAILS}`, steps: ["ارتدِ الزي الرسمي"], stableIds: ["TF-01"], withPackage: true },
  ]);

  await assert.rejects(runV2Update(doc));

  const [current] = await testDb()<{ current_version_id: string }[]>`SELECT current_version_id FROM hl_documents WHERE document_id = ${doc}`;
  assert.equal(current.current_version_id, "v2", "learners move to v2 even though the subtitle could not be translated");
  const jobs = await testDb()<{ status: string; error: string }[]>`
    SELECT status, error FROM pipeline_jobs WHERE document_id = ${doc} AND version_id = 'v2' AND step = 'translate'`;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].status, "failed");
  assert.match(jobs[0].error, /understand\.translate_titles/, "the error names the failed AI step");
});

test("procedures update in parallel; when one fails, every one finishes, no learner is flagged and the job names it", { timeout: 120_000 }, async () => {
  const doc = "courier-parallel-fails";
  const fine: ClauseSpec = { ...DELAY, stableId: "PF-02" };
  const broken: ClauseSpec = { ...HANDOVER, stableId: "PF-03", v2: `${HANDOVER.v2} ${GENERATION_FAILS}` };
  await seedDocument(doc, [fine, broken], [
    { key: "delay", title: "تأخر تجهيز الطلب", steps: ["انتظر ١٥ دقيقة ثم بلّغ"], stableIds: ["PF-02"], withPackage: true },
    { key: "handover", title: "تسليم الطلب", steps: ["سلّم خلال ٣٠ دقيقة"], stableIds: ["PF-03"], withPackage: true },
  ]);
  const t = testDb();
  await t`INSERT INTO learners (learner_id, name, role, branch, language, device) VALUES ('pf-learner', 'pf-learner', 'courier', 'riyadh', 'ar', 'phone')`;
  for (const key of ["delay", "handover"]) {
    await t`INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state) VALUES ('pf-learner', ${doc}, ${key}, 'v1', 'mastered')`;
  }
  const previous = process.env.LLM_CONCURRENCY;
  process.env.LLM_CONCURRENCY = "4";
  try {
    await assert.rejects(runV2Update(doc));
  } finally {
    process.env.LLM_CONCURRENCY = previous;
  }

  const [job] = await t<{ status: string; error: string }[]>`
    SELECT status, error FROM pipeline_jobs WHERE document_id = ${doc} AND version_id = 'v2' AND step = 'update'`;
  assert.equal(job.status, "failed");
  assert.match(job.error, /failed for 1 of 2/, "every procedure finished before the failure was raised");
  assert.match(job.error, /تسليم الطلب/, "the error names the failed procedure");
  assert.ok(generatorInputs.some((u) => u.includes(fine.v2)), "the other procedure was still generated");
  const flagged = await t<{ state: string }[]>`SELECT state FROM mastery WHERE learner_id = 'pf-learner' AND state = 'needs_refresh'`;
  assert.equal(flagged.length, 0, "a failed update flags no learner");
  const notices = await t<{ n: number }[]>`SELECT count(*)::int AS n FROM notifications WHERE learner_id = 'pf-learner'`;
  assert.equal(notices[0].n, 0, "and sends no notice");
  const [d] = await t<{ current_version_id: string }[]>`SELECT current_version_id FROM hl_documents WHERE document_id = ${doc}`;
  assert.equal(d.current_version_id, "v1");
});
