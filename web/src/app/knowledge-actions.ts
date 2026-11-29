"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { answerQuestion, approvePost, createLearnerPost, hidePost, promoteAnswer, withdrawPromotion } from "@/lib/knowledge";
import { getLearner } from "@/lib/repo";
import { requireAdmin, requireLearner } from "@/lib/session";

/** Expected failures of the knowledge forms, as keys of `knowledge.errors` in the UI dictionaries. */
export type KnowledgeErrorKey = "fields" | "procedure" | "tooManyPending" | "notVisible";
/** `done` is true right after a successful post or answer (the form shows a confirmation and clears). */
export type KnowledgeFormState = { error: KnowledgeErrorKey | null; done: boolean };

const BodySchema = z.string().trim().min(3).max(1000);
const PostIdSchema = z.string().uuid();
const LearnerPostSchema = z.object({
  documentId: z.string().min(1),
  procedureKey: z.string().min(1),
  kind: z.enum(["question", "tip"]),
  body: BodySchema,
  branchOnly: z.boolean(),
});

/** Learner: a question or tip on a procedure of their role; it waits for an admin before others see it. */
export async function postKnowledgeAction(_previous: KnowledgeFormState, formData: FormData): Promise<KnowledgeFormState> {
  const { learnerId } = await requireLearner();
  const parsed = LearnerPostSchema.safeParse({
    documentId: formData.get("documentId"),
    procedureKey: formData.get("procedureKey"),
    kind: formData.get("kind"),
    body: formData.get("body"),
    branchOnly: formData.get("branchOnly") === "on",
  });
  if (!parsed.success) return { error: "fields", done: false };
  const outcome = await createLearnerPost({ learner: await getLearner(learnerId), ...parsed.data });
  if (!outcome.ok) return { error: outcome.key, done: false };
  revalidatePath(`/learn/${parsed.data.documentId}/${parsed.data.procedureKey}`);
  return { error: null, done: true };
}

function postId(id: string): string {
  const parsed = PostIdSchema.safeParse(id);
  if (!parsed.success) throw new Error(`Malformed knowledge post id ${JSON.stringify(id)}`);
  return parsed.data;
}

/** Admin: makes a pending question or tip visible to its audience. */
export async function approvePostAction(id: string): Promise<void> {
  await requireAdmin();
  await approvePost(postId(id));
  revalidatePath("/admin/knowledge");
}

/** Admin: hides a question, tip or answer from learners. */
export async function hidePostAction(id: string): Promise<void> {
  await requireAdmin();
  await hidePost(postId(id));
  revalidatePath("/admin/knowledge");
}

/** Admin: marks an answer as feedback for the next document version (shown on the document page only). */
export async function promoteAnswerAction(id: string): Promise<void> {
  await requireAdmin();
  await promoteAnswer(postId(id));
  revalidatePath("/admin/knowledge");
}

/** Admin: takes back a promotion made by mistake. */
export async function withdrawPromotionAction(id: string): Promise<void> {
  await requireAdmin();
  await withdrawPromotion(postId(id));
  revalidatePath("/admin/knowledge");
}

/** Admin: answers a visible question; the answer is visible at once to the question's audience. */
export async function answerQuestionAction(_previous: KnowledgeFormState, formData: FormData): Promise<KnowledgeFormState> {
  const { actor } = await requireAdmin();
  const questionId = PostIdSchema.safeParse(formData.get("questionId"));
  const body = BodySchema.safeParse(formData.get("body"));
  if (!questionId.success || !body.success) return { error: "fields", done: false };
  if (!(await answerQuestion({ questionId: questionId.data, body: body.data, actor }))) return { error: "notVisible", done: false };
  revalidatePath("/admin/knowledge");
  return { error: null, done: true };
}
