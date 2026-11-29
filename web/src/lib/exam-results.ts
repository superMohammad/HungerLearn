import "server-only";
import { examRounds, isAnswerable, type AttemptLite } from "@/lib/compose";
import { sql } from "@/lib/db";
import { QuestionPayloadSchema, type Role } from "@/lib/types";

/** A learner's exam result on one procedure: the score when their last round ended, and whether it passed. */
export type ExamScore = { correct: number; total: number; passed: boolean };

export function scoreKey(learnerId: string, documentId: string, procedureKey: string): string {
  return `${learnerId}|${documentId}|${procedureKey}`;
}

/**
 * Exam results on the current version of every document, by scoreKey: only learner × procedure pairs with at
 * least one finished round. The same rule as the learner's screen and mastery (examRounds over the answerable
 * published exam items). Read-only, through the app connection: the text-to-SQL view and its role are not involved.
 */
export async function examScores(filter: { learnerId?: string; role?: Role } = {}): Promise<Map<string, ExamScore>> {
  const db = sql();
  const exams = await db<{ id: string; document_id: string; procedure_key: string; payload: unknown }[]>`
    SELECT i.id, i.document_id, i.procedure_key, i.payload
    FROM training_items i JOIN hl_documents d ON d.document_id = i.document_id AND d.current_version_id = i.version_id
    WHERE i.kind = 'exam' AND i.status = 'published' ${filter.role === undefined ? db`` : db`AND d.role = ${filter.role}`}
    ORDER BY i.ordinal`;
  // A malformed payload skips that item (logged), like answerableQuestions, instead of failing every page that shows scores.
  const answerable = exams.filter((e) => {
    const parsed = QuestionPayloadSchema.safeParse(e.payload);
    if (!parsed.success) console.warn("exam item with a malformed payload is left out of the scores", { itemId: e.id });
    return parsed.success && isAnswerable(e.id, parsed.data);
  });
  if (answerable.length === 0) return new Map();
  const ids = answerable.map((e) => e.id);
  const attempts = await db<{ learner_id: string; item_id: string; correct: boolean; at: number }[]>`
    SELECT learner_id, item_id, correct, (extract(epoch FROM created_at) * 1000)::bigint::float8 AS at FROM attempts
    WHERE item_id = ANY(${ids}::uuid[]) ${filter.learnerId === undefined ? db`` : db`AND learner_id = ${filter.learnerId}`}
    ORDER BY created_at, id`;
  const examsByProcedure = new Map<string, { id: string }[]>();
  const procedureOf = new Map<string, string>();
  for (const e of answerable) {
    const key = `${e.document_id}|${e.procedure_key}`;
    const list = examsByProcedure.get(key) ?? [];
    if (list.length === 0) examsByProcedure.set(key, list);
    list.push({ id: e.id });
    procedureOf.set(e.id, key);
  }
  const timelines = new Map<string, AttemptLite[]>();
  for (const a of attempts) {
    const key = `${a.learner_id}|${procedureOf.get(a.item_id)}`;
    const timeline = timelines.get(key) ?? [];
    if (timeline.length === 0) timelines.set(key, timeline);
    timeline.push({ itemId: a.item_id, correct: a.correct, at: a.at });
  }
  const scores = new Map<string, ExamScore>();
  for (const [key, timeline] of timelines) {
    const procedure = key.slice(key.indexOf("|") + 1);
    const r = examRounds(examsByProcedure.get(procedure) ?? [], timeline);
    if (r.rounds > 0) scores.set(key, { correct: r.correct, total: r.total, passed: r.passed });
  }
  return scores;
}
