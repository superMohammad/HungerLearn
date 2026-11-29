"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { allowJoinAttempt } from "@/lib/live-session-rules";
import { closeTrainingSession, createTrainingSession, isSessionId, joinTrainingSession } from "@/lib/live-sessions";
import { getLearner } from "@/lib/repo";
import { requireAdmin, requireLearner } from "@/lib/session";

/** Expected failures of the session forms, as keys of `sessions.errors` in the UI dictionaries. */
export type SessionErrorKey = "fields" | "code" | "role" | "tooMany";
/** `joined` is true only right after a successful join (the learner form shows a confirmation). */
export type SessionFormState = { error: SessionErrorKey | null; joined: boolean };

const CreateSessionSchema = z.object({
  title: z.string().trim().min(3).max(120),
  documentId: z.string().min(1),
  // A crafted form could repeat a key; duplicates are dropped so the board has one column per procedure.
  procedureKeys: z.array(z.string().min(1)).transform((keys) => [...new Set(keys)]).pipe(z.array(z.string()).min(1).max(50)),
});

/** Admin: opens a session on the chosen procedures of one document, then shows its board. */
export async function createSessionAction(_previous: SessionFormState, formData: FormData): Promise<SessionFormState> {
  const { actor } = await requireAdmin();
  const parsed = CreateSessionSchema.safeParse({
    title: formData.get("title"),
    documentId: formData.get("documentId"),
    procedureKeys: formData.getAll("procedureKey"),
  });
  if (!parsed.success) return { error: "fields", joined: false };
  const session = await createTrainingSession({ ...parsed.data, createdBy: actor });
  redirect(`/admin/sessions/${session.id}`);
}

/** Admin: closes an open session and freezes its board. Closing twice changes nothing. */
export async function closeSessionAction(sessionId: string): Promise<void> {
  await requireAdmin();
  if (!isSessionId(sessionId)) throw new Error(`closeSessionAction: malformed session id ${JSON.stringify(sessionId)}`);
  await closeTrainingSession(sessionId);
  revalidatePath(`/admin/sessions/${sessionId}`);
  revalidatePath("/admin/sessions");
}

/** Join attempts per learner account in this server process (5 per minute; a restart resets it). */
const globalForJoins = globalThis as unknown as { hlJoinAttempts: Map<string, number[]> | undefined };
function joinAttempts(): Map<string, number[]> {
  if (globalForJoins.hlJoinAttempts === undefined) globalForJoins.hlJoinAttempts = new Map();
  return globalForJoins.hlJoinAttempts;
}

/** Learner: joins an open session of their role with its code. Rate-limited per account. */
export async function joinSessionAction(_previous: SessionFormState, formData: FormData): Promise<SessionFormState> {
  const { learnerId } = await requireLearner();
  const attempt = allowJoinAttempt(joinAttempts().get(learnerId) ?? [], Date.now());
  joinAttempts().set(learnerId, attempt.history);
  if (!attempt.allowed) return { error: "tooMany", joined: false };
  const code = formData.get("code");
  if (typeof code !== "string") return { error: "code", joined: false };
  const outcome = await joinTrainingSession(await getLearner(learnerId), code);
  if (!outcome.ok) return { error: outcome.key, joined: false };
  revalidatePath("/learn/join");
  return { error: null, joined: true };
}
