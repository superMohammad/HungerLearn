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
 * published exam items). Read-only, through the app connection: readiness_v and hl_readonly are not involved.
 */
export async function examScores(filter: { learnerId?: string; role?: Role } = {}): Promise<Map<string, ExamScore>> {
  const db = sql();
  const exams = await db<{ id: string; document_id: string; procedure_key: string; payload: unknown }[]>`
    SELECT i.id, i.document_id, i.procedure_key, i.payload
    FROM training_items i JOIN hl_documents d ON d.document_id = i.document_id AND d.current_version_id = i.version_id
    WHERE i.kind = 'exam' AND i.status = 'published' ${filter.role === undefined ? db`` : db`AND d.role = ${filter.role}`}
    ORDER BY i.ordinal`;
  const answerable = exams.filter((e) => isAnswerable(e.id, QuestionPayloadSchema.parse(e.payload)));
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
    examsByProcedure.set(key, [...(examsByProcedure.get(key) ?? []), { id: e.id }]);
    procedureOf.set(e.id, key);
  }
  const timelines = new Map<string, AttemptLite[]>();
  for (const a of attempts) {
    const key = `${a.learner_id}|${procedureOf.get(a.item_id)}`;
    timelines.set(key, [...(timelines.get(key) ?? []), { itemId: a.item_id, correct: a.correct, at: a.at }]);
  }
  const scores = new Map<string, ExamScore>();
  for (const [key, timeline] of timelines) {
    const procedure = key.slice(key.indexOf("|") + 1);
    const r = examRounds(examsByProcedure.get(procedure) ?? [], timeline);
    if (r.rounds > 0) scores.set(key, { correct: r.correct, total: r.total, passed: r.passed });
  }
  return scores;
}
