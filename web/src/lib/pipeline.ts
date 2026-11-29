import "server-only";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { carriesOver, changeLines, clauseStatuses } from "@/lib/carry-over";
import { settleAll } from "@/lib/concurrency";
import { getComparison, listClauses, listVersionIssues, runDocproc } from "@/lib/docproc";
import { zeroClausesError } from "@/lib/docproc-issues";
import { buildPackage, groupProcedures, nameProcedure, translateProcedureTitles, type GeneratedPackage } from "@/lib/generation";
import { flagAffectedLearners } from "@/lib/learning";
import { copyLessonVideo, queueLessonVideo } from "@/lib/media";
import { initialItemState } from "@/lib/publication-rules";
import { DICTIONARIES } from "@/lib/i18n";
import {
  getDocument,
  getProcedure,
  insertProcedure,
  setTitleTranslations,
  latestPackages,
  listPackageItems,
  listProcedures,
  listVersionItems,
  setCurrentVersion,
  updateProcedureSteps,
} from "@/lib/repo";
import type { ComparisonReport, HlDocument, LessonPayload, Procedure, TrainingItem, TrainingPackage } from "@/lib/types";

const SYSTEM_ACTOR = "ai:pipeline";

async function withJob<T>(documentId: string, versionId: string, step: string, work: () => Promise<T>): Promise<T> {
  const [job] = await sql()<{ id: number }[]>`
    INSERT INTO pipeline_jobs (document_id, version_id, step, status) VALUES (${documentId}, ${versionId}, ${step}, 'running') RETURNING id`;
  return runJob(job.id, work);
}

/** Runs the work of a started job and records its outcome (done, or failed with the error). */
async function runJob<T>(jobId: number, work: () => Promise<T>): Promise<T> {
  try {
    const result = await work();
    await sql()`UPDATE pipeline_jobs SET status = 'done', finished_at = now() WHERE id = ${jobId}`;
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await sql()`UPDATE pipeline_jobs SET status = 'failed', error = ${message.slice(0, 4000)}, finished_at = now() WHERE id = ${jobId}`;
    throw error;
  }
}

/** A generation job still "running" after this long was left behind by a stopped server and no longer blocks. */
const STALE_GENERATION_MINUTES = 60;

function generationStep(procedure: Procedure): string {
  return `generate:${procedure.title}`;
}

/**
 * Starts the generation job of one procedure, or returns null when one is already running for it (a
 * double-click on "Generate training", #39), so one click makes one package. The check and the insert hold
 * an advisory lock on the job's step (the document page also matches generation jobs by step), so two
 * simultaneous clicks cannot both pass the check. A job still running after STALE_GENERATION_MINUTES was
 * left by a stopped server: it is marked failed here, so the page shows the button again.
 */
export async function claimGenerationJob(procedureId: string): Promise<number | null> {
  const procedure = await getProcedure(procedureId);
  const step = generationStep(procedure);
  return sql().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(9002, hashtext(${`${procedure.documentId}/${procedure.versionId}/${step}`}))`;
    await tx`
      UPDATE pipeline_jobs SET status = 'failed', finished_at = now(),
             error = ${`no progress for ${STALE_GENERATION_MINUTES} minutes (the server was probably stopped); generate again`}
      WHERE document_id = ${procedure.documentId} AND version_id = ${procedure.versionId} AND step = ${step} AND status = 'running'
        AND started_at <= now() - make_interval(mins => ${STALE_GENERATION_MINUTES})`;
    const running = await tx<{ id: number }[]>`
      SELECT id FROM pipeline_jobs
      WHERE document_id = ${procedure.documentId} AND version_id = ${procedure.versionId} AND step = ${step} AND status = 'running'`;
    if (running.length > 0) return null;
    const [job] = await tx<{ id: number }[]>`
      INSERT INTO pipeline_jobs (document_id, version_id, step, status)
      VALUES (${procedure.documentId}, ${procedure.versionId}, ${step}, 'running') RETURNING id`;
    return job.id;
  });
}

/** Recorded before the response is sent, so the document page polls from its first render. */
export async function recordQueued(documentId: string, versionId: string): Promise<number> {
  const [job] = await sql()<{ id: number }[]>`
    INSERT INTO pipeline_jobs (document_id, version_id, step, status) VALUES (${documentId}, ${versionId}, 'queued', 'running') RETURNING id`;
  return job.id;
}

/** Recorded before a generate-all batch returns, so the page polls and hides the generate buttons while it runs. */
export async function recordGenerateAll(documentId: string, versionId: string): Promise<number> {
  const [job] = await sql()<{ id: number }[]>`
    INSERT INTO pipeline_jobs (document_id, version_id, step, status) VALUES (${documentId}, ${versionId}, 'generate-all', 'running') RETURNING id`;
  return job.id;
}

/** Closes a job recorded ahead of the background work (recordQueued / recordGenerateAll). */
export async function completeJob(jobId: number, status: "done" | "failed", error: string): Promise<void> {
  await sql()`UPDATE pipeline_jobs SET status = ${status}, error = ${error}, finished_at = now() WHERE id = ${jobId}`;
}

// ---------------------------------------------------------------- stage 2: one package per procedure

/**
 * Writes a package, its items and their events in one transaction, so a failure halfway (e.g. an item that
 * violates a CHECK constraint) leaves no partial package. Returns the lesson items whose videos the caller
 * queues after the commit. No LLM here: the package is already built, so a DB test can exercise this alone.
 */
export async function storePackage(doc: HlDocument, procedure: Procedure, pkg: GeneratedPackage): Promise<{ id: string; payload: LessonPayload }[]> {
  return sql().begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, skip_reason,
                                     flags, resource_requests, ideas)
      VALUES (${procedure.id}, ${doc.documentId}, ${procedure.versionId}, ${procedure.procedureKey}, ${doc.role}, ${doc.language},
              ${pkg.status}, ${pkg.skipReason}, ${tx.json(pkg.flags)}, ${tx.json(pkg.resourceRequests)}, ${tx.json(pkg.ideas)})
      RETURNING id`;
    const lessons: { id: string; payload: LessonPayload }[] = [];
    for (const item of pkg.items) {
      const { flags, status } = initialItemState(pkg.status, item.flags);
      const [inserted] = await tx<{ id: string }[]>`
        INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote,
                                    payload, status, flags, judge_reason)
        VALUES (${row.id}, ${doc.documentId}, ${procedure.versionId}, ${procedure.procedureKey}, ${doc.role}, ${item.kind},
                ${item.ordinal}, ${item.stableId}, ${item.quote}, ${tx.json(item.payload)}, ${status}, ${tx.json(flags)},
                ${item.judgeReason})
        RETURNING id`;
      await tx`
        INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
        VALUES (${inserted.id}, 'ai:generator', 'generated', NULL, ${status}, ${procedure.versionId}, ${flags.join(",")})`;
      if (item.kind === "lesson") lessons.push({ id: inserted.id, payload: item.payload as LessonPayload });
    }
    return lessons;
  });
}

/**
 * Generates, verifies, and stores the training package of one procedure, then queues its lesson videos.
 * Every video is queued even if one fails; the first failure is then thrown with the count of failures.
 */
export async function generatePackageFor(procedureId: string, reviewerFeedback: string): Promise<void> {
  const procedure = await getProcedure(procedureId);
  const doc = await getDocument(procedure.documentId);
  const clauses = await listClauses(doc.documentId, procedure.versionId);
  const pkg = await buildPackage(doc, procedure, clauses, reviewerFeedback);
  const lessons = await storePackage(doc, procedure, pkg);
  const errors: unknown[] = [];
  for (const lesson of lessons) {
    try {
      await queueLessonVideo(lesson.id, doc, lesson.payload);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw new Error(`${errors.length} of ${lessons.length} lesson videos failed to queue`, { cause: errors[0] });
}

/**
 * Background wrapper used by the admin's per-procedure "generate" button and by reject-and-regenerate. A
 * request while that procedure's generation is still running starts nothing (logged) and returns false, so a
 * double-click cannot make two packages.
 */
export async function runGeneration(procedureId: string, reviewerFeedback: string): Promise<boolean> {
  const jobId = await claimGenerationJob(procedureId);
  if (jobId === null) {
    console.warn("generation already running for this procedure; the click is ignored", { procedureId });
    return false;
  }
  await runJob(jobId, () => generatePackageFor(procedureId, reviewerFeedback));
  return true;
}

// ---------------------------------------------------------------- stage 6: carry over or regenerate per procedure

async function carryPackage(pkg: TrainingPackage, newProcedure: Procedure): Promise<void> {
  const [row] = await sql()<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, skip_reason,
                                   flags, resource_requests, ideas)
    SELECT ${newProcedure.id}, document_id, ${newProcedure.versionId}, procedure_key, role, language, status, skip_reason,
           flags, resource_requests, ideas
    FROM training_packages WHERE id = ${pkg.id}
    RETURNING id`;
  for (const item of await listPackageItems(pkg.id)) {
    if (item.status === "rejected" || item.status === "outdated") continue;
    const [copy] = await sql()<{ id: string }[]>`
      INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote,
                                  payload, status, flags, judge_reason)
      SELECT ${row.id}, document_id, ${newProcedure.versionId}, procedure_key, role, kind, ordinal, stable_id, quote,
             payload, status, flags, judge_reason
      FROM training_items WHERE id = ${item.id}
      RETURNING id`;
    await sql()`
      INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
      VALUES (${copy.id}, ${SYSTEM_ACTOR}, 'carried_over', ${item.status}, ${item.status}, ${newProcedure.versionId},
              ${`procedure clauses unchanged or moved since ${item.versionId}: kept, zero AI cost`})`;
    if (item.kind === "lesson") await copyLessonVideo(item.id, copy.id);
  }
}

async function markOutdated(items: TrainingItem[], newVersionId: string): Promise<void> {
  for (const item of items) {
    if (item.status === "outdated" || item.status === "rejected") continue;
    await sql()`UPDATE training_items SET status = 'outdated', updated_at = now() WHERE id = ${item.id}`;
    await sql()`
      INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
      VALUES (${item.id}, ${SYSTEM_ACTOR}, 'superseded', ${item.status}, 'outdated', ${item.versionId}, ${`superseded by ${newVersionId}`})`;
  }
}

/**
 * Translates the titles of a version's procedures that have none yet (new procedures; carried-over ones keep
 * theirs), in one LLM call. Used by the upload pipeline and by scripts/translate-titles.mts for older versions.
 */
export async function translateMissingTitles(doc: HlDocument, versionId: string): Promise<number> {
  const missing = (await listProcedures(doc.documentId, versionId)).filter((p) => p.titleTranslation === null);
  if (missing.length === 0) return 0;
  await setTitleTranslations(await translateProcedureTitles(doc, versionId, missing));
  return missing.length;
}

/** Procedures of the new version: old procedures keep their key; clauses nobody owns are grouped anew. */
async function carryProcedures(doc: HlDocument, oldVersionId: string, newVersionId: string): Promise<void> {
  const [oldProcedures, newClauses] = await Promise.all([listProcedures(doc.documentId, oldVersionId), listClauses(doc.documentId, newVersionId)]);
  const present = new Set(newClauses.map((c) => c.stableId));
  const owned = new Set<string>();
  let ordinal = 0;
  for (const p of oldProcedures) {
    const stableIds = p.stableIds.filter((s) => present.has(s));
    if (stableIds.length === 0) continue;
    stableIds.forEach((s) => owned.add(s));
    await insertProcedure({ documentId: doc.documentId, versionId: newVersionId, procedureKey: p.procedureKey, ordinal, title: p.title, titleTranslation: p.titleTranslation, steps: p.steps, stableIds });
    ordinal += 1;
  }
  const orphans = newClauses.filter((c) => !owned.has(c.stableId));
  if (orphans.length === 0) return;
  for (const draft of await groupProcedures(doc, newVersionId, orphans)) {
    await insertProcedure({ documentId: doc.documentId, versionId: newVersionId, procedureKey: randomUUID(), ordinal, ...draft, titleTranslation: null });
    ordinal += 1;
  }
}

/**
 * carryProcedures copied every old procedure's steps. A procedure that does not carry over gets fresh steps from
 * its new clauses (its title stays, so learners and notices keep naming the same procedure). All of them are
 * refreshed before any package is generated, so a naming failure stops the update before it writes training.
 */
async function refreshChangedSteps(doc: HlDocument, newVersionId: string, changed: readonly { old: Procedure; next: Procedure }[]): Promise<void> {
  if (changed.length === 0) return;
  const clauses = await listClauses(doc.documentId, newVersionId);
  for (const { old, next } of changed) {
    const own = new Set(next.stableIds);
    try {
      const { steps } = await nameProcedure(doc, newVersionId, clauses.filter((c) => own.has(c.stableId)));
      await updateProcedureSteps(next.id, steps);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
      throw new Error(`Could not refresh the steps of procedure "${old.title}" (${old.procedureKey}) for ${newVersionId}: ${message}${cause}`, { cause: error });
    }
  }
}

async function applyNewVersion(doc: HlDocument, oldVersionId: string, newVersionId: string, report: ComparisonReport): Promise<void> {
  await carryProcedures(doc, oldVersionId, newVersionId);
  const status = clauseStatuses(report);
  const [oldProcedures, newProcedures, oldPackages] = await Promise.all([
    listProcedures(doc.documentId, oldVersionId),
    listProcedures(doc.documentId, newVersionId),
    latestPackages(doc.documentId, oldVersionId),
  ]);
  const newByKey = new Map(newProcedures.map((p) => [p.procedureKey, p]));
  // Decided once, so the steps refresh and the regeneration below always agree on which procedures changed.
  const changed = new Set(oldProcedures.filter((old) => {
    const next = newByKey.get(old.procedureKey);
    return next !== undefined && !carriesOver(old, next, status);
  }).map((old) => old.procedureKey));
  await refreshChangedSteps(doc, newVersionId, oldProcedures.flatMap((old) => {
    const next = newByKey.get(old.procedureKey);
    return next !== undefined && changed.has(old.procedureKey) ? [{ old, next }] : [];
  }));
  const pairs = oldProcedures.flatMap((old) => {
    const pkg = oldPackages.get(old.id);
    const next = newByKey.get(old.procedureKey);
    return pkg === undefined || next === undefined ? [] : [{ old, next, pkg }];
  });
  // Procedures are independent: all start at once and LLM_CONCURRENCY (ai.ts) caps the model calls.
  // Every procedure finishes before a failure is raised (naming each failed one), and learners are
  // told about changes only once every procedure has its training, so a failed update sends no notices.
  await settleAll(
    pairs.map(async ({ old, next, pkg }) => {
      if (changed.has(old.procedureKey)) await generatePackageFor(next.id, "");
      else await carryPackage(pkg, next);
    }),
    pairs.map(({ old }) => `"${old.title}" (${old.procedureKey})`),
    `update to ${newVersionId}`,
  );
  for (const { old, next } of pairs) {
    if (!changed.has(old.procedureKey)) continue;
    // Kept as the record of what changed for these learners, in the document's language. The learner page does not
    // show this text: it builds its notice from the needs_refresh mastery rows, in the UI language.
    const labels = DICTIONARIES[doc.language].reasons;
    const lines = changeLines(report, new Set([...old.stableIds, ...next.stableIds]), labels);
    const message = `${labels.update(old.title, newVersionId)}\n${lines.join("\n")}`;
    await flagAffectedLearners(doc.documentId, old.procedureKey, newVersionId, message);
  }
  await markOutdated(await listVersionItems(doc.documentId, oldVersionId), newVersionId);
}

// ---------------------------------------------------------------- upload

/**
 * Background run after an upload: docproc (stage 1, plus the v1→v2 comparison), procedure grouping,
 * and for a new version the per-procedure carry-over or regeneration (stage 6). First versions wait
 * for the admin to generate training per procedure.
 */
export async function runUploadPipeline(documentId: string, versionId: string, filePath: string, queuedJobId: number): Promise<void> {
  await sql()`UPDATE pipeline_jobs SET status = 'done', finished_at = now() WHERE id = ${queuedJobId}`;
  const doc = await getDocument(documentId);
  const previousVersionId = doc.currentVersionId;
  await withJob(documentId, versionId, "understand", () => runDocproc(filePath, documentId, versionId));
  const clauses = await listClauses(documentId, versionId);
  if (clauses.length === 0) {
    await withJob(documentId, versionId, "understand", async () => {
      throw new Error(zeroClausesError(await listVersionIssues(documentId, versionId)));
    });
    return;
  }
  if (previousVersionId === null) {
    await withJob(documentId, versionId, "procedures", async () => {
      const drafts = await groupProcedures(doc, versionId, clauses);
      for (const [ordinal, d] of drafts.entries()) {
        await insertProcedure({ documentId, versionId, procedureKey: randomUUID(), ordinal, ...d, titleTranslation: null });
      }
    });
  } else {
    const report = await getComparison(documentId, versionId);
    if (report === null) throw new Error(`docproc stored no comparison for ${documentId} ${versionId}`);
    await withJob(documentId, versionId, "update", () => applyNewVersion(doc, previousVersionId, versionId, report));
  }
  // The version becomes current first: translated titles only add a subtitle, so a failed translation must never
  // keep learners on the old version (its items are already outdated). The failure stays visible as a failed job.
  await setCurrentVersion(documentId, versionId);
  await withJob(documentId, versionId, "translate", () => translateMissingTitles(doc, versionId));
}
