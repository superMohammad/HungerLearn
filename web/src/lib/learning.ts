import "server-only";
import { netChanges } from "@/lib/carry-over";
import { composeScreen, examRounds, isAnswerable, roundJustEnded, lessonScreen, nextStepForLayout, preferredLayout, skipsLessonInAuto, whatChangedScreen, type AttemptLite, type LayoutVideo, type ScreenSpec, type WhatChangedScreen } from "@/lib/compose";
import { sql } from "@/lib/db";
import { examScores, scoreKey } from "@/lib/exam-results";
import { getComparison, getComparisonChain } from "@/lib/docproc";
import { gradeAgainstKey, type Answer } from "@/lib/question-rules";
import { joinOptionTexts, joinOrderedSteps, stripClauseIds } from "@/lib/text";
import { uploadNumber } from "@/lib/uploads";
import { getItem, getLessonVideo, getProcedureByKey, listPublishedItems } from "@/lib/repo";
import type { Confidence, HlDocument, Language, Learner, LessonItem, MasteryState, QuestionItem, QuestionPayload, TrainingItem } from "@/lib/types";

export type ProcedureProgress = { documentId: string; documentTitle: string; documentLanguage: Language; procedureKey: string; title: string; titleTranslation: string | null; state: MasteryState };

/** Procedures with published training for the learner's role, in the current version of each document. */
export async function learnerProgress(learner: Learner): Promise<ProcedureProgress[]> {
  const rows = await sql()<{ document_id: string; document_title: string; language: Language; procedure_key: string; title: string; title_translation: string | null; state: MasteryState | null }[]>`
    SELECT d.document_id, d.title AS document_title, d.language, p.procedure_key, p.title, p.title_translation, m.state
    FROM hl_documents d
    JOIN procedures p ON p.document_id = d.document_id AND p.version_id = d.current_version_id
    LEFT JOIN mastery m ON m.learner_id = ${learner.learnerId} AND m.document_id = d.document_id AND m.procedure_key = p.procedure_key
    WHERE d.role = ${learner.role}
      AND EXISTS (SELECT 1 FROM training_items i WHERE i.document_id = p.document_id AND i.version_id = p.version_id
                    AND i.procedure_key = p.procedure_key AND i.status = 'published')
    ORDER BY d.created_at, p.ordinal`;
  return rows.map((r) => ({
    documentId: r.document_id, documentTitle: r.document_title, documentLanguage: r.language, procedureKey: r.procedure_key,
    title: r.title, titleTranslation: r.title_translation, state: r.state ?? "not_started",
  }));
}

/**
 * A learner's attempts on one procedure version, oldest first. Ties on created_at are broken by id
 * (insert order), so the latest attempt is deterministic; nextStep's stable sort keeps this order.
 */
export async function listAttempts(learnerId: string, documentId: string, versionId: string, procedureKey: string): Promise<AttemptLite[]> {
  const rows = await sql()<{ item_id: string; correct: boolean; at: number }[]>`
    SELECT item_id, correct, (extract(epoch FROM created_at) * 1000)::bigint::float8 AS at FROM attempts
    WHERE learner_id = ${learnerId} AND document_id = ${documentId} AND version_id = ${versionId}
      AND procedure_key = ${procedureKey}
    ORDER BY created_at, id`;
  return rows.map((r) => ({ itemId: r.item_id, correct: r.correct, at: r.at }));
}

/** `changesAvailable`: the learner is being re-checked and has a "What changed" lesson (reachable with ?changes=1). */
export type LearnScreen =
  | { kind: "screen"; spec: ScreenSpec; title: string; titleTranslation: string | null; changesAvailable: boolean }
  /** `hasLesson`: the procedure has a published lesson, so "Review the lesson" leads somewhere. */
  | { kind: "mastered"; title: string; titleTranslation: string | null; hasLesson: boolean }
  /** The end of an exam round: the score, and whether it reached the pass mark (badge) or a retake is offered. */
  | { kind: "result"; correct: number; total: number; passed: boolean; title: string; titleTranslation: string | null; changesAvailable: boolean; hasLesson: boolean }
  | { kind: "empty"; title: string; titleTranslation: string | null };

/**
 * Composes the learner's next screen for one procedure. Mode "lesson" shows the lesson; "questions"
 * goes straight to practice/exam; "auto" starts with the lesson until the learner has answered once.
 * Mode "changes" shows the "What changed" lesson while the learner's badge is being re-checked.
 * For a learner in needs_refresh, "auto" starts with "What changed" until their first answer on the
 * current version (B7): every in-app path to the new exam goes through it. Only once the upload that
 * started the refresh is current: during the update (revised training not yet published) the old flow stays.
 * A learner whose badge was earned on an earlier upload sees "passed", not the carried copy of the same
 * training, when every later upload carried the procedure over unchanged (see carriedSince).
 * With nothing to show, "changes" behaves like "auto".
 * Mode "retake" starts a retake after a round below the pass mark (the result screen's button).
 */
export type ScreenMode = "auto" | "lesson" | "questions" | "changes" | "retake";

async function storedMastery(learnerId: string, documentId: string, procedureKey: string): Promise<{ state: MasteryState; versionId: string } | null> {
  const rows = await sql()<{ state: MasteryState; version_id: string }[]>`
    SELECT state, version_id FROM mastery WHERE learner_id = ${learnerId} AND document_id = ${documentId} AND procedure_key = ${procedureKey}`;
  return rows.length === 0 ? null : { state: rows[0].state, versionId: rows[0].version_id };
}

/**
 * The "What changed" lesson for a learner whose refresh started at `refreshVersionId` (the upload that
 * changed the procedure; mastery.version_id keeps it until they pass). It covers every upload since the
 * version they learned, so a learner who skipped an upload sees the net change. Null when nothing is left
 * to re-learn (e.g. a later upload undid the change).
 */
async function whatChanged(doc: HlDocument, procedureKey: string, title: string, refreshVersionId: string, currentVersionId: string): Promise<WhatChangedScreen | null> {
  const start = await getComparison(doc.documentId, refreshVersionId);
  if (start === null) throw new Error(`docproc stored no comparison for ${doc.documentId} ${refreshVersionId}`);
  if (start.old_version_id === null) throw new Error(`the comparison for ${doc.documentId} ${refreshVersionId} has no previous version`);
  const learned = start.old_version_id;
  const chain = await getComparisonChain(doc.documentId, learned, currentVersionId);
  // The procedure's clauses in the version the learner learned and in the current one, current order first.
  const rows = await sql()<{ version_id: string; stable_ids: string[] }[]>`
    SELECT version_id, stable_ids FROM procedures
    WHERE document_id = ${doc.documentId} AND procedure_key = ${procedureKey} AND version_id IN ${sql()([learned, currentVersionId])}`;
  const ids = [currentVersionId, learned].flatMap((v) => rows.find((r) => r.version_id === v)?.stable_ids ?? []);
  return whatChangedScreen(title, learned, currentVersionId, netChanges(chain, [...new Set(ids)]));
}

/**
 * True when every upload after `fromVersionId`, up to and including `toVersionId`, took this procedure's
 * training over unchanged (carryPackage's carried_over events) and none generated it anew. Positive evidence,
 * not the absence of a needs_refresh flag: a learner can pass the old training while an update is still running.
 */
async function carriedSince(documentId: string, procedureKey: string, fromVersionId: string, toVersionId: string): Promise<boolean> {
  const from = uploadNumber(fromVersionId), to = uploadNumber(toVersionId);
  if (to <= from) return false;
  const rows = await sql()<{ version_id: string; carried: boolean; generated: boolean }[]>`
    SELECT i.version_id, bool_or(e.action = 'carried_over') AS carried, bool_or(e.action = 'generated') AS generated
    FROM training_items i JOIN item_events e ON e.item_id = i.id
    WHERE i.document_id = ${documentId} AND i.procedure_key = ${procedureKey}
      AND substring(i.version_id FROM 2)::int > ${from} AND substring(i.version_id FROM 2)::int <= ${to}
    GROUP BY i.version_id`;
  const byVersion = new Map(rows.map((r) => [uploadNumber(r.version_id), r]));
  for (let v = from + 1; v <= to; v += 1) {
    const r = byVersion.get(v);
    if (r === undefined || !r.carried || r.generated) return false;
  }
  return true;
}

export async function nextScreen(learner: Learner, doc: HlDocument, procedureKey: string, mode: ScreenMode): Promise<LearnScreen> {
  if (doc.currentVersionId === null) throw new Error(`Document ${doc.documentId} has no current version`);
  const versionId = doc.currentVersionId;
  const [procedure, items, attempts, stored] = await Promise.all([
    getProcedureByKey(doc.documentId, versionId, procedureKey),
    listPublishedItems(doc.documentId, versionId, procedureKey),
    listAttempts(learner.learnerId, doc.documentId, versionId, procedureKey),
    storedMastery(learner.learnerId, doc.documentId, procedureKey),
  ]);
  const lesson = items.find((i): i is LessonItem => i.kind === "lesson");
  const questions = answerableQuestions(items, doc.documentId, versionId, procedureKey);
  if (lesson === undefined && questions.length === 0) return { kind: "empty", title: procedure.title, titleTranslation: procedure.titleTranslation };
  const refreshing = stored !== null && stored.state === "needs_refresh" && uploadNumber(versionId) >= uploadNumber(stored.versionId);
  const changes = refreshing ? await whatChanged(doc, procedureKey, procedure.title, stored.versionId, versionId) : null;
  const changesAvailable = changes !== null;
  if (changes !== null && (mode === "changes" || (mode === "auto" && attempts.length === 0))) {
    return { kind: "screen", spec: changes, title: procedure.title, titleTranslation: procedure.titleTranslation, changesAvailable };
  }
  if (mode === "changes") mode = "auto";
  // A badge earned on an earlier upload stands for a procedure carried over unchanged (#39, B8 follow-up):
  // carried items get new ids, so the learner has no answers here yet.
  if (stored !== null && stored.state === "mastered" && attempts.length === 0 && mode !== "lesson"
      && await carriedSince(doc.documentId, procedureKey, stored.versionId, versionId)) {
    return { kind: "mastered", title: procedure.title, titleTranslation: procedure.titleTranslation, hasLesson: lesson !== undefined };
  }
  const video = lesson === undefined ? null : await getLessonVideo(lesson.id);
  const portrait = doc.role === "courier";
  const ready: LayoutVideo | null = video !== null && video.status === "ready" ? { url: `/api/media/${video.itemId}`, orientation: portrait ? "portrait" : "landscape" } : null;
  const lessonSpec = lesson === undefined ? null : lessonScreen(lesson.payload, ready?.url ?? null, portrait);
  // Courier on a phone sees the lesson video on every question screen, so "auto" skips the separate lesson.
  const layout = preferredLayout(learner.role, learner.device);
  if (lessonSpec !== null && (mode === "lesson" || (mode === "auto" && attempts.length === 0 && !skipsLessonInAuto(layout, ready, questions.length)))) {
    return { kind: "screen", spec: lessonSpec, title: procedure.title, titleTranslation: procedure.titleTranslation, changesAvailable };
  }

  // Without an exam the learner can answer, the procedure cannot be passed: not ready rather than a loop (#38).
  if (!questions.some((q) => q.kind === "exam")) return { kind: "empty", title: procedure.title, titleTranslation: procedure.titleTranslation };
  // B5's different-format retry wins; the layout only orders the due items (see nextStepForLayout).
  const asStep = (q: QuestionItem) => ({ id: q.id, format: q.payload.format, scene: q.payload.scene, rule: q.stableId });
  const step = nextStepForLayout(
    layout, ready,
    questions.filter((q) => q.kind === "practice").map(asStep),
    questions.filter((q) => q.kind === "exam").map(asStep),
    attempts,
    mode === "retake",
  );
  if (step.kind === "result") {
    // Answers given before the two-thirds rule can already pass a round; the stored badge catches up here, since a
    // passed round asks nothing more (so no answer would ever update it). Same needs_refresh rule as an answer.
    if (step.passed && stored?.state !== "mastered") {
      await storeMastery(learner.learnerId, doc.documentId, procedureKey, versionId, "mastered");
    }
    return { kind: "result", correct: step.correct, total: step.total, passed: step.passed, title: procedure.title, titleTranslation: procedure.titleTranslation, changesAvailable, hasLesson: lesson !== undefined };
  }
  const q = questions.find((x) => x.id === step.itemId) as QuestionItem;
  const fallback = lessonSpec ?? { kind: "lesson" as const, title: procedure.title, keyPoints: procedure.steps.length > 0 ? procedure.steps : [procedure.title], videoUrl: null, orientation: "landscape" as const };
  const spec = composeScreen({ role: learner.role, device: learner.device, itemId: q.id, phase: step.kind, question: q.payload, video: ready, fallback });
  return { kind: "screen", spec, title: procedure.title, titleTranslation: procedure.titleTranslation, changesAvailable };
}

/**
 * The published questions a learner can be shown and answer (see isAnswerable). The others are left out of
 * the flow and of mastery, and logged so a reviewer can fix or retire them (#38).
 */
function answerableQuestions(items: readonly TrainingItem[], documentId: string, versionId: string, procedureKey: string): QuestionItem[] {
  const questions = items.filter((i): i is QuestionItem => i.kind !== "lesson");
  const answerable = questions.filter((q) => isAnswerable(q.id, q.payload));
  if (answerable.length < questions.length) {
    const skipped = questions.filter((q) => !answerable.includes(q)).map((q) => q.id);
    console.warn("published questions that cannot be answered are skipped", { documentId, versionId, procedureKey, skipped });
  }
  return answerable;
}

/** `roundOver`: this answer completed an exam round, so the next screen is the result ("You got 2 of 3"). */
export type AnswerResult = { correct: boolean; feedback: string; quote: string; correctAnswer: string; state: MasteryState; roundOver: boolean };

function correctAnswerText(q: QuestionPayload): string {
  if (q.format === "order_steps") return joinOrderedSteps(q.correct_order);
  return joinOptionTexts(q.options.filter((o) => o.correct).map((o) => o.text));
}

async function loadQuestion(learner: Learner, itemId: string): Promise<QuestionItem> {
  const rows = await sql()<{ status: string; role: string; kind: string }[]>`SELECT status, role, kind FROM training_items WHERE id = ${itemId}`;
  if (rows.length === 0) throw new Error(`Unknown training item id=${itemId}`);
  if (rows[0].kind === "lesson") throw new Error(`Item ${itemId} is a lesson, not a question`);
  if (rows[0].status !== "published") throw new Error(`Question ${itemId} is not published (status=${rows[0].status})`);
  if (rows[0].role !== learner.role) throw new Error(`Question ${itemId} is for role ${rows[0].role}, learner is ${learner.role}`);
  return (await getItem(itemId)) as QuestionItem;
}

/**
 * Mastered once an exam round reaches the pass mark (examRounds, the same rule as the learner's screen), over the
 * answerable published exam items: an item the learner can never be shown does not count (#38). The attempts come
 * from listAttempts, oldest first with ties by id, so the stored state matches the next screen.
 */
export async function masteryState(learnerId: string, documentId: string, versionId: string, procedureKey: string): Promise<MasteryState> {
  return (await examProgress(learnerId, documentId, versionId, procedureKey)).state;
}

/** masteryState, plus whether the latest answer completed an exam round (roundJustEnded). */
async function examProgress(learnerId: string, documentId: string, versionId: string, procedureKey: string): Promise<{ state: MasteryState; roundOver: boolean }> {
  const [items, attempts] = await Promise.all([
    listPublishedItems(documentId, versionId, procedureKey),
    listAttempts(learnerId, documentId, versionId, procedureKey),
  ]);
  const exams = answerableQuestions(items, documentId, versionId, procedureKey).filter((q) => q.kind === "exam");
  if (exams.length === 0) return { state: "in_progress", roundOver: false };
  return { state: examRounds(exams, attempts).passed ? "mastered" : "in_progress", roundOver: roundJustEnded(exams, attempts) };
}

/**
 * Stores the attempt and updates mastery: mastered once an exam round reaches the pass mark (masteryState).
 */
async function record(learner: Learner, q: QuestionItem, answer: unknown, confidence: Confidence, correct: boolean): Promise<{ state: MasteryState; roundOver: boolean }> {
  await sql()`
    INSERT INTO attempts (learner_id, item_id, document_id, version_id, procedure_key, kind, format, answer, confidence, correct)
    VALUES (${learner.learnerId}, ${q.id}, ${q.documentId}, ${q.versionId}, ${q.procedureKey}, ${q.kind}, ${q.payload.format},
            ${sql().json(answer as never)}, ${confidence}, ${correct})`;
  const progress = await examProgress(learner.learnerId, q.documentId, q.versionId, q.procedureKey);
  return { state: await storeMastery(learner.learnerId, q.documentId, q.procedureKey, q.versionId, progress.state), roundOver: progress.roundOver };
}

/**
 * One-off catch-up after the two-thirds rule (pnpm mastery:recompute): every learner × procedure whose answers on the
 * current version already pass a round, but whose stored state is not mastered, gets the badge (storeMastery, so a
 * needs_refresh started on a later upload stays). Re-running it changes nothing. Returns how many rows it updated.
 */
export async function reconcilePassedMastery(): Promise<number> {
  const [scores, docs, stored] = await Promise.all([
    examScores({}),
    sql()<{ document_id: string; current_version_id: string }[]>`SELECT document_id, current_version_id FROM hl_documents WHERE current_version_id IS NOT NULL`,
    sql()<{ learner_id: string; document_id: string; procedure_key: string; state: MasteryState }[]>`SELECT learner_id, document_id, procedure_key, state FROM mastery`,
  ]);
  const current = new Map(docs.map((d) => [d.document_id, d.current_version_id]));
  const state = new Map(stored.map((m) => [scoreKey(m.learner_id, m.document_id, m.procedure_key), m.state]));
  let updated = 0;
  for (const [key, score] of scores) {
    if (!score.passed || state.get(key) === "mastered") continue;
    const [learnerId, documentId, procedureKey] = key.split("|");
    const versionId = current.get(documentId);
    if (versionId === undefined) continue;
    await storeMastery(learnerId, documentId, procedureKey, versionId, "mastered");
    updated += 1;
  }
  return updated;
}

/**
 * Writes a learner's mastery state for a procedure version and returns what is stored. A badge being re-checked
 * (needs_refresh) stays so, at the version where the refresh started, until the learner passes the exam of that
 * upload or a later one (B7). Upload ids are v1, v2, … (repo.ts nextVersionId), so an answer on older training
 * (still published while the update runs) can never clear it.
 */
async function storeMastery(learnerId: string, documentId: string, procedureKey: string, versionId: string, state: MasteryState): Promise<MasteryState> {
  const [stored] = await sql()<{ state: MasteryState }[]>`
    INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state)
    VALUES (${learnerId}, ${documentId}, ${procedureKey}, ${versionId}, ${state})
    ON CONFLICT (learner_id, document_id, procedure_key) DO UPDATE
      -- Keep needs_refresh unless this answer passed the upload that started the refresh or a later one.
      SET version_id = CASE WHEN mastery.state = 'needs_refresh' AND (EXCLUDED.state <> 'mastered'
                     OR substring(EXCLUDED.version_id FROM 2)::int < substring(mastery.version_id FROM 2)::int) THEN mastery.version_id ELSE EXCLUDED.version_id END,
          state = CASE WHEN mastery.state = 'needs_refresh' AND (EXCLUDED.state <> 'mastered'
                     OR substring(EXCLUDED.version_id FROM 2)::int < substring(mastery.version_id FROM 2)::int) THEN 'needs_refresh' ELSE EXCLUDED.state END,
          updated_at = now()
    RETURNING state`;
  return stored.state;
}

/** Mastery check: graded against the approved answer key, never by an LLM. */
export async function gradeAnswer(learner: Learner, itemId: string, answer: Answer, confidence: Confidence): Promise<AnswerResult> {
  const q = await loadQuestion(learner, itemId);
  const correct = gradeAgainstKey(q.payload, answer);
  const { state, roundOver } = await record(learner, q, answer, confidence, correct);
  return { correct, feedback: stripClauseIds(q.payload.feedback), quote: q.quote, correctAnswer: correctAnswerText(q.payload), state, roundOver };
}

/**
 * Stage 6, a procedure changed on `newVersionId`: learners who had started or mastered it must re-learn the
 * change (needs_refresh, at this version) and are notified. Learners already in needs_refresh keep the
 * version where their refresh started, so their "What changed" lesson covers every upload they missed,
 * and are notified again. One statement in one transaction; re-running it for the same upload adds no
 * notification. Returns the affected learner ids.
 */
export async function flagAffectedLearners(documentId: string, procedureKey: string, newVersionId: string, message: string): Promise<string[]> {
  return sql().begin(async (tx) => {
    // web/e2e/b9-fixtures.ts (upload) repeats this UPDATE and the notification insert: keep the two in sync.
    const rows = await tx<{ learner_id: string }[]>`
      UPDATE mastery
      SET version_id = CASE WHEN state = 'needs_refresh' THEN version_id ELSE ${newVersionId} END,
          state = 'needs_refresh', updated_at = now()
      WHERE document_id = ${documentId} AND procedure_key = ${procedureKey} AND state IN ('mastered', 'in_progress', 'needs_refresh')
      RETURNING learner_id`;
    for (const { learner_id: learnerId } of rows) {
      await tx`
        INSERT INTO notifications (learner_id, document_id, version_id, message, recipient_account_id, kind, payload)
        SELECT ${learnerId}, ${documentId}, ${newVersionId}, ${message},
               (SELECT account_id FROM accounts WHERE learner_id = ${learnerId}), 'procedure_updated',
               ${tx.json({ document_id: documentId, version_id: newVersionId, procedure_key: procedureKey })}
        WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE learner_id = ${learnerId} AND document_id = ${documentId}
                            AND version_id = ${newVersionId} AND message = ${message})`;
    }
    return rows.map((r) => r.learner_id);
  });
}
