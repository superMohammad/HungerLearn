import "server-only";
import { sql } from "@/lib/db";
import type { Learner, Role } from "@/lib/types";

/**
 * Team knowledge base (W7 part 3, migration 009). Learners post questions and tips on a procedure of their role;
 * posts wait for an admin (pending → visible or hidden). Admins answer visible questions (answers are visible at
 * once) and can promote an answer as feedback for the next document version, which only shows on the admin
 * document page: training changes only through a new version and the normal review flow. Every learner read
 * filters by role and branch in SQL. Learners never see who wrote a post.
 */

export type LearnerPostKind = "question" | "tip";
/** At most this many pending posts per learner, so one account cannot flood the review queue. */
export const MAX_PENDING_PER_LEARNER = 5;
/** First key of the two-key advisory lock that serialises one learner's posts (its own namespace, so no other lock collides). */
const KB_LOCK_NAMESPACE = 9001;
/** The admin page shows every pending post but only the newest visible ones. */
const ADMIN_VISIBLE_LIMIT = 100;

export type CreatePostOutcome = { ok: true } | { ok: false; key: "procedure" | "tooManyPending" };

/**
 * A learner's question or tip on one procedure of their role, pending review. Refused ("procedure") when the
 * document is for another role or the procedure has no published training on its current version; refused ("tooManyPending") when
 * the learner already has MAX_PENDING_PER_LEARNER posts waiting.
 */
export async function createLearnerPost(input: { learner: Learner; documentId: string; procedureKey: string; kind: LearnerPostKind; body: string; branchOnly: boolean }): Promise<CreatePostOutcome> {
  const { learner } = input;
  return sql().begin(async (tx) => {
    const procedures = await tx<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM hl_documents d JOIN procedures p ON p.document_id = d.document_id AND p.version_id = d.current_version_id
      WHERE d.document_id = ${input.documentId} AND d.role = ${learner.role} AND p.procedure_key = ${input.procedureKey}
        AND EXISTS (SELECT 1 FROM training_items i WHERE i.document_id = p.document_id AND i.version_id = p.version_id
                      AND i.procedure_key = p.procedure_key AND i.status = 'published')`;
    if (procedures[0].n === 0) return { ok: false, key: "procedure" } as const;
    // Serialise one learner's posts so two quick submits cannot both pass the pending limit.
    await tx`SELECT pg_advisory_xact_lock(${KB_LOCK_NAMESPACE}, hashtext(${learner.learnerId}))`;
    const pending = await tx<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM kb_posts WHERE author_kind = 'learner' AND author = ${learner.learnerId} AND status = 'pending'`;
    if (pending[0].n >= MAX_PENDING_PER_LEARNER) return { ok: false, key: "tooManyPending" } as const;
    await tx`
      INSERT INTO kb_posts (document_id, procedure_key, author, author_kind, audience_role, audience_branch, kind, body)
      VALUES (${input.documentId}, ${input.procedureKey}, ${learner.learnerId}, 'learner', ${learner.role},
              ${input.branchOnly ? learner.branch : null}, ${input.kind}, ${input.body})`;
    return { ok: true } as const;
  });
}

export type KbAnswer = { id: string; body: string; promoted: boolean; createdAt: Date };
export type KbThread = { id: string; kind: LearnerPostKind; body: string; branchOnly: boolean; createdAt: Date; answers: KbAnswer[] };
export type LearnerKnowledge = { threads: KbThread[]; myPending: { id: string; kind: LearnerPostKind; body: string }[] };

type ThreadRow = { id: string; kind: LearnerPostKind; body: string; audience_branch: string | null; created_at: Date };
type AnswerRow = { id: string; parent_id: string; body: string; promoted: boolean; created_at: Date };

function threadsWithAnswers(threads: ThreadRow[], answers: AnswerRow[]): KbThread[] {
  return threads.map((t) => ({
    id: t.id,
    kind: t.kind,
    body: t.body,
    branchOnly: t.audience_branch !== null,
    createdAt: t.created_at,
    answers: answers.filter((a) => a.parent_id === t.id).map((a) => ({ id: a.id, body: a.body, promoted: a.promoted, createdAt: a.created_at })),
  }));
}

/** What a learner sees on a procedure: visible posts for their role (and branch), with answers, and their own pending posts. */
export async function learnerKnowledge(learner: Learner, documentId: string, procedureKey: string): Promise<LearnerKnowledge> {
  const [threads, answers, mine] = await Promise.all([
    sql()<ThreadRow[]>`
      SELECT id, kind, body, audience_branch, created_at FROM kb_posts
      WHERE document_id = ${documentId} AND procedure_key = ${procedureKey} AND kind IN ('question', 'tip') AND status = 'visible'
        AND audience_role = ${learner.role} AND (audience_branch IS NULL OR audience_branch = ${learner.branch})
      ORDER BY created_at DESC`,
    sql()<AnswerRow[]>`
      SELECT a.id, a.parent_id, a.body, a.promoted, a.created_at FROM kb_posts a JOIN kb_posts q ON q.id = a.parent_id
      WHERE q.document_id = ${documentId} AND q.procedure_key = ${procedureKey} AND q.status = 'visible' AND a.status = 'visible'
        AND q.audience_role = ${learner.role} AND (q.audience_branch IS NULL OR q.audience_branch = ${learner.branch})
      ORDER BY a.created_at`,
    sql()<{ id: string; kind: LearnerPostKind; body: string }[]>`
      SELECT id, kind, body FROM kb_posts
      WHERE document_id = ${documentId} AND procedure_key = ${procedureKey} AND author_kind = 'learner' AND author = ${learner.learnerId} AND status = 'pending'
      ORDER BY created_at DESC`,
  ]);
  return { threads: threadsWithAnswers(threads, answers), myPending: mine.map((m) => ({ id: m.id, kind: m.kind, body: m.body })) };
}

export type AdminPost = {
  id: string;
  kind: LearnerPostKind;
  body: string;
  status: "pending" | "visible";
  authorName: string;
  audienceRole: Role;
  audienceBranch: string | null;
  documentId: string;
  documentTitle: string;
  procedureKey: string;
  procedureTitle: string | null;
  createdAt: Date;
  answers: KbAnswer[];
};

type AdminRow = ThreadRow & { status: "pending" | "visible"; author_name: string; audience_role: Role; document_id: string; doc_title: string; procedure_key: string; procedure_title: string | null };

/** Every pending question and tip, then the newest visible ones, with author, audience and answers (admin page). */
export async function adminKnowledge(): Promise<AdminPost[]> {
  const posts = await sql()<AdminRow[]>`
    SELECT * FROM (
      (SELECT k.id, k.kind, k.body, k.status, k.audience_role, k.audience_branch, k.document_id, d.title AS doc_title, k.procedure_key, k.created_at,
              COALESCE(l.name, k.author) AS author_name, p.title AS procedure_title
       FROM kb_posts k JOIN hl_documents d ON d.document_id = k.document_id
       LEFT JOIN learners l ON k.author_kind = 'learner' AND l.learner_id = k.author
       LEFT JOIN procedures p ON p.document_id = k.document_id AND p.version_id = d.current_version_id AND p.procedure_key = k.procedure_key
       WHERE k.kind IN ('question', 'tip') AND k.status = 'pending')
      UNION ALL
      (SELECT k.id, k.kind, k.body, k.status, k.audience_role, k.audience_branch, k.document_id, d.title AS doc_title, k.procedure_key, k.created_at,
              COALESCE(l.name, k.author) AS author_name, p.title AS procedure_title
       FROM kb_posts k JOIN hl_documents d ON d.document_id = k.document_id
       LEFT JOIN learners l ON k.author_kind = 'learner' AND l.learner_id = k.author
       LEFT JOIN procedures p ON p.document_id = k.document_id AND p.version_id = d.current_version_id AND p.procedure_key = k.procedure_key
       WHERE k.kind IN ('question', 'tip') AND k.status = 'visible'
       ORDER BY k.created_at DESC LIMIT ${ADMIN_VISIBLE_LIMIT})
    ) AS posts
    ORDER BY (status = 'pending') DESC, created_at DESC`;
  const ids = posts.map((p) => p.id);
  const answers = ids.length === 0 ? [] : await sql()<AnswerRow[]>`
    SELECT id, parent_id, body, promoted, created_at FROM kb_posts
    WHERE kind = 'answer' AND status = 'visible' AND parent_id = ANY(${ids}::uuid[]) ORDER BY created_at`;
  const byParent = new Map<string, KbAnswer[]>();
  for (const a of answers) {
    byParent.set(a.parent_id, [...(byParent.get(a.parent_id) ?? []), { id: a.id, body: a.body, promoted: a.promoted, createdAt: a.created_at }]);
  }
  return posts.map((p) => ({
    id: p.id,
    kind: p.kind,
    body: p.body,
    status: p.status,
    authorName: p.author_name,
    audienceRole: p.audience_role,
    audienceBranch: p.audience_branch,
    documentId: p.document_id,
    documentTitle: p.doc_title,
    procedureKey: p.procedure_key,
    procedureTitle: p.procedure_title,
    createdAt: p.created_at,
    answers: byParent.get(p.id) ?? [],
  }));
}

/** Approves a pending question or tip; false when it was not pending. */
export async function approvePost(postId: string): Promise<boolean> {
  const rows = await sql()`UPDATE kb_posts SET status = 'visible', updated_at = now() WHERE id = ${postId} AND kind IN ('question', 'tip') AND status = 'pending' RETURNING id`;
  return rows.length > 0;
}

/** Hides a question, tip or answer (pending or visible); its answers stay stored but are no longer shown. */
export async function hidePost(postId: string): Promise<boolean> {
  const rows = await sql()`UPDATE kb_posts SET status = 'hidden', updated_at = now() WHERE id = ${postId} AND status <> 'hidden' RETURNING id`;
  return rows.length > 0;
}

/** An admin's answer to a visible question, visible at once to the question's audience; false when the question is not visible. */
export async function answerQuestion(input: { questionId: string; body: string; actor: string }): Promise<boolean> {
  const rows = await sql()`
    INSERT INTO kb_posts (document_id, procedure_key, author, author_kind, audience_role, audience_branch, kind, parent_id, body, status)
    SELECT q.document_id, q.procedure_key, ${input.actor}, 'admin', q.audience_role, q.audience_branch, 'answer', q.id, ${input.body}, 'visible'
    FROM kb_posts q WHERE q.id = ${input.questionId} AND q.kind = 'question' AND q.status = 'visible'
    RETURNING id`;
  return rows.length > 0;
}

/** Marks a visible answer as feedback for the next document version; false when it is not a visible answer. */
export async function promoteAnswer(answerId: string): Promise<boolean> {
  const rows = await sql()`UPDATE kb_posts SET promoted = true, updated_at = now() WHERE id = ${answerId} AND kind = 'answer' AND status = 'visible' RETURNING id`;
  return rows.length > 0;
}

/** Takes a promotion back (a mistaken click); false when the answer was not promoted. */
export async function withdrawPromotion(answerId: string): Promise<boolean> {
  const rows = await sql()`UPDATE kb_posts SET promoted = false, updated_at = now() WHERE id = ${answerId} AND kind = 'answer' AND promoted RETURNING id`;
  return rows.length > 0;
}

export type PromotedFeedback = { answerId: string; procedureKey: string; question: string; answer: string; promotedAt: Date };

/** Promoted answers on a document, with their question, newest first (shown on the admin document page). */
export async function promotedFeedback(documentId: string): Promise<PromotedFeedback[]> {
  const rows = await sql()<{ id: string; procedure_key: string; question: string; answer: string; updated_at: Date }[]>`
    SELECT a.id, a.procedure_key, q.body AS question, a.body AS answer, a.updated_at
    FROM kb_posts a JOIN kb_posts q ON q.id = a.parent_id
    WHERE a.document_id = ${documentId} AND a.kind = 'answer' AND a.promoted AND a.status = 'visible' AND q.status = 'visible'
    ORDER BY a.updated_at DESC`;
  return rows.map((r) => ({ answerId: r.id, procedureKey: r.procedure_key, question: r.question, answer: r.answer, promotedAt: r.updated_at }));
}
