"use server";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { serverEnv } from "@/lib/env";
import { gradeAnswer, type AnswerResult } from "@/lib/learning";
import { completeJob, recordGenerateAll, recordQueued, runGeneration, runUploadPipeline } from "@/lib/pipeline";
import { AnswerSchema } from "@/lib/question-rules";
import { askReadiness, type AskResult } from "@/lib/readiness";
import { queueLessonVideo } from "@/lib/media";
import { getDocument, getItem, getLearner, getProcedure, hasRunningJob, insertDocument, latestPackages, listDocuments, listJobs, listProcedures, nextVersionId } from "@/lib/repo";
import { documentIdFromFileName } from "@/lib/uploads";
import { approveItem, approveItemWithOverride, approvePackage, editQuestion, publishApproved, rejectPackage, type PublishOutcome } from "@/lib/review";
import { authFieldErrors, checkCredentials, createInvitedLearnerAccount, createLearnerAccount, emailTaken, InviteSignUpSchema, SignInSchema, SignUpSchema, type AuthErrorKey } from "@/lib/accounts";
import { homeFor } from "@/lib/home";
import { endSession, getSession, requireAdmin, requireLearner, startSession } from "@/lib/session";
import { DEFAULT_LANGUAGE, isLanguage, LANG_COOKIE } from "@/lib/i18n";
import { LANGUAGES, ROLES, type Language } from "@/lib/types";
import { uploadFieldsError, uploadFileError, type ConfirmErrorKey, type ReviewErrorKey, type UploadErrorKey } from "@/lib/user-messages";

// ---------------------------------------------------------------- accounts

/** Form state for sign-in / sign-up: field errors are shown next to their inputs, `form` above the button. */
export type AuthState = { fieldErrors: Partial<Record<string, AuthErrorKey>>; form: AuthErrorKey | null; values: Record<string, string> };

function formValues(formData: FormData, keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k, String(formData.get(k) ?? "")]));
}


/** The language the visitor is using (the proxy's cookie; root params are not available in actions). */
async function uiLanguage(): Promise<Language> {
  const value = (await cookies()).get(LANG_COOKIE)?.value ?? DEFAULT_LANGUAGE;
  return isLanguage(value) ? value : DEFAULT_LANGUAGE;
}

async function homeAfterSignIn(): Promise<"/admin" | "/supervisor" | "/learn"> {
  const session = await getSession();
  if (session === null) throw new Error("Session missing right after sign-in");
  return homeFor(session.kind);
}

export async function signInAction(_previous: AuthState, formData: FormData): Promise<AuthState> {
  const values = formValues(formData, ["email"]);
  const parsed = SignInSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { fieldErrors: authFieldErrors(parsed.error), form: null, values };
  const accountId = await checkCredentials(parsed.data);
  if (accountId === null) return { fieldErrors: {}, form: "badCredentials", values };
  await startSession(accountId);
  redirect(await homeAfterSignIn());
}

/**
 * One sign-up form. With an invite token the role, branch and group come from the invite row (createInvitedLearnerAccount);
 * any role or branch in the form is ignored. Without one, the person picks role and branch.
 */
export async function signUpAction(_previous: AuthState, formData: FormData): Promise<AuthState> {
  const invite = formData.get("invite");
  if (typeof invite === "string" && invite !== "") return signUpWithInvite(invite, formData);
  const values = formValues(formData, ["nameEn", "nameAr", "email", "role", "branch"]);
  const parsed = SignUpSchema.safeParse(Object.fromEntries(["nameEn", "nameAr", "email", "password", "role", "branch"].map((k) => [k, formData.get(k)])));
  if (!parsed.success) return { fieldErrors: authFieldErrors(parsed.error), form: null, values };
  if (await emailTaken(parsed.data.email)) return { fieldErrors: { email: "emailTaken" }, form: null, values };
  const accountId = await createLearnerAccount(parsed.data, await uiLanguage());
  if (accountId === null) return { fieldErrors: { email: "emailTaken" }, form: null, values };
  await startSession(accountId);
  redirect("/learn");
}

async function signUpWithInvite(token: string, formData: FormData): Promise<AuthState> {
  const values = formValues(formData, ["nameEn", "nameAr", "email"]);
  const parsed = InviteSignUpSchema.safeParse(Object.fromEntries(["nameEn", "nameAr", "email", "password"].map((k) => [k, formData.get(k)])));
  if (!parsed.success) return { fieldErrors: authFieldErrors(parsed.error), form: null, values };
  if (await emailTaken(parsed.data.email)) return { fieldErrors: { email: "emailTaken" }, form: null, values };
  const outcome = await createInvitedLearnerAccount(parsed.data, token, await uiLanguage(), new Date());
  if (outcome.kind === "email_taken") return { fieldErrors: { email: "emailTaken" }, form: null, values };
  if (outcome.kind === "invite_closed") return { fieldErrors: {}, form: "inviteClosed", values };
  await startSession(outcome.accountId);
  redirect("/learn");
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect("/");
}

// ---------------------------------------------------------------- stage 1 / 6: upload

/** Writes an already-validated file (uploadFile checks type and size before any DB write). */
async function saveUpload(file: File, documentId: string, versionId: string): Promise<string> {
  const ext = path.extname(file.name).toLowerCase();
  const dir = path.join(serverEnv().uploadDir, documentId);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, `${versionId}${ext}`);
  await writeFile(target, Buffer.from(await file.arrayBuffer()));
  return target;
}

const NewDocumentSchema = z.object({
  documentId: z.string().regex(/^[a-z0-9][a-z0-9-]{2,60}$/),
  title: z.string().min(3).max(200),
  role: z.enum(ROLES),
  language: z.enum(LANGUAGES),
  partnerType: z.enum(["restaurant", "cafe"]).nullable(),
});

async function startPipeline(documentId: string, versionId: string, filePath: string): Promise<void> {
  const queuedJobId = await recordQueued(documentId, versionId);
  after(async () => {
    try {
      await runUploadPipeline(documentId, versionId, filePath, queuedJobId);
    } catch (error) {
      console.error("upload pipeline failed", { documentId, versionId, error: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined });
    }
  });
}

/** Form state for the upload forms: the expected failure is shown inline, next to the form. */
export type UploadState = { error: UploadErrorKey | null };

/** The uploaded file, or the expected failure key (missing, wrong type, empty or too large). */
function uploadFile(formData: FormData): { ok: true; file: File } | { ok: false; key: UploadErrorKey } {
  const file = formData.get("file");
  if (!(file instanceof File) || file.name === "") return { ok: false, key: "fileMissing" };
  const key = uploadFileError(file.name, file.size);
  return key === null ? { ok: true, file } : { ok: false, key };
}

export async function uploadNewDocument(_previous: UploadState, formData: FormData): Promise<UploadState> {
  await requireAdmin();
  const file = uploadFile(formData);
  if (!file.ok) return { error: file.key };
  // The ID field is optional (advanced): when empty, derive a unique one from the file name.
  const typedId = String(formData.get("documentId") ?? "").trim();
  const derived = typedId === "";
  const meta = {
    title: formData.get("title"),
    role: formData.get("role"),
    language: formData.get("language"),
    partnerType: formData.get("role") === "partner" ? formData.get("partnerType") : null,
  };
  const now = new Date();
  const tried = (await listDocuments()).map((d) => d.documentId);
  let documentId = derived ? documentIdFromFileName(file.file.name, tried, now) : typedId;
  // A new document must never merge into an existing one: insert with DO NOTHING and, for a derived
  // id, retry with the next suffix if a concurrent upload took it (a typed id reports docIdTaken).
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const fields = NewDocumentSchema.safeParse({ documentId, ...meta });
    if (!fields.success) return { error: uploadFieldsError(fields.error.issues) };
    if (await insertDocument(fields.data)) {
      const versionId = await nextVersionId(fields.data.documentId);
      const filePath = await saveUpload(file.file, fields.data.documentId, versionId);
      await startPipeline(fields.data.documentId, versionId, filePath);
      redirect(`/admin/documents/${fields.data.documentId}`);
    }
    if (!derived) return { error: "docIdTaken" };
    tried.push(documentId);
    documentId = documentIdFromFileName(file.file.name, tried, now);
  }
  throw new Error(`Could not derive a unique document id from file ${JSON.stringify(file.file.name)} after 5 attempts`);
}

export async function uploadNewVersion(documentId: string, _previous: UploadState, formData: FormData): Promise<UploadState> {
  await requireAdmin();
  const doc = await getDocument(documentId);
  if (await hasRunningJob(doc.documentId)) return { error: "processing" };
  const file = uploadFile(formData);
  if (!file.ok) return { error: file.key };
  const versionId = await nextVersionId(doc.documentId);
  const filePath = await saveUpload(file.file, doc.documentId, versionId);
  await startPipeline(doc.documentId, versionId, filePath);
  revalidatePath(`/admin/documents/${documentId}`);
  return { error: null };
}

// ---------------------------------------------------------------- stage 3: review

/** Form state for the review forms: an expected failure (status, flags, …) is shown inline. */
export type ReviewState = { error: ReviewErrorKey | null };
/** Package approval also reports how many items it approved and how many blocked ones it skipped. */
export type PackageReviewState = { error: ReviewErrorKey | null; approved: number; skipped: number };

/** Form state for the document actions (publish, generate): a one-line confirmation after success, or a busy error. */
export type ConfirmState = { confirmed: boolean; error: ConfirmErrorKey | null };
const CONFIRMED: ConfirmState = { confirmed: true, error: null };
const GENERATING_BUSY: ConfirmState = { confirmed: false, error: "generating" };
const NO_CONFIRM: ConfirmState = { confirmed: false, error: null };

/** Form state for rejecting a package: an expected failure inline, or a one-line confirmation after success. */
export type RejectState = { error: ReviewErrorKey | null; confirmed: boolean };

export async function approveAction(itemId: string): Promise<ReviewState> {
  const { actor } = await requireAdmin();
  const outcome = await approveItem(itemId, actor);
  revalidatePath("/admin/review");
  return { error: outcome.ok ? null : outcome.key };
}

export async function approveOverrideAction(itemId: string, _previous: ReviewState, formData: FormData): Promise<ReviewState> {
  const { actor } = await requireAdmin();
  const reason = z.string().max(500).safeParse(formData.get("reason") ?? "");
  if (!reason.success) return { error: "fields" };
  const outcome = await approveItemWithOverride(itemId, actor, reason.data);
  revalidatePath("/admin/review");
  return { error: outcome.ok ? null : outcome.key };
}

export async function approvePackageAction(packageId: string): Promise<PackageReviewState> {
  const { actor } = await requireAdmin();
  const outcome = await approvePackage(packageId, actor);
  revalidatePath("/admin/review");
  return outcome.ok ? { error: null, approved: outcome.approved, skipped: outcome.skipped } : { error: outcome.key, approved: 0, skipped: 0 };
}

export async function rejectPackageAction(packageId: string, _previous: RejectState, formData: FormData): Promise<RejectState> {
  const { actor } = await requireAdmin();
  const reason = z.string().max(500).safeParse(formData.get("reason") ?? "");
  if (!reason.success) return { error: "fields", confirmed: false };
  after(async () => {
    try {
      await rejectPackage(packageId, actor, reason.data);
    } catch (error) {
      console.error("package regeneration failed", { packageId, error: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined });
    }
  });
  revalidatePath("/admin/review");
  return { error: null, confirmed: true };
}

const EditSchema = z.object({
  prompt: z.string().min(1),
  feedback: z.string().min(1),
  optionTexts: z.array(z.string().min(1)),
});

export async function editQuestionAction(itemId: string, _previous: ReviewState, formData: FormData): Promise<ReviewState> {
  const { actor } = await requireAdmin();
  const edit = EditSchema.safeParse({
    prompt: formData.get("prompt"),
    feedback: formData.get("feedback"),
    optionTexts: formData.getAll("option"),
  });
  if (!edit.success) return { error: "fields" };
  const outcome = await editQuestion(itemId, actor, edit.data);
  revalidatePath("/admin/review");
  return { error: outcome.ok ? null : outcome.key };
}

export async function generateProcedureAction(procedureId: string): Promise<ConfirmState> {
  await requireAdmin();
  const procedure = await getProcedure(procedureId);
  if (await hasRunningJob(procedure.documentId)) return GENERATING_BUSY;
  after(async () => {
    try {
      await runGeneration(procedureId, "");
    } catch (error) {
      console.error("package generation failed", { procedureId, error: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined });
    }
  });
  revalidatePath(`/admin/documents/${procedure.documentId}`);
  return CONFIRMED;
}

/**
 * Generates the procedures that still have no package (skipping any with a running generate job),
 * one after another in a single background task. Records a running `generate-all` job before
 * returning, so the page polls and hides the generate buttons until the batch ends. Per-procedure
 * buttons each run in their own after(); LLM_CONCURRENCY caps concurrent LLM calls.
 */
export async function generateAllAction(documentId: string): Promise<ConfirmState> {
  await requireAdmin();
  const doc = await getDocument(documentId);
  const versionId = doc.currentVersionId;
  if (versionId === null) return NO_CONFIRM;
  if (await hasRunningJob(documentId)) return GENERATING_BUSY;
  const [procedures, packages, jobs] = await Promise.all([listProcedures(documentId, versionId), latestPackages(documentId, versionId), listJobs(documentId)]);
  const generatingTitles = new Set(jobs.filter((j) => j.status === "running" && j.step.startsWith("generate:")).map((j) => j.step.slice(9)));
  const waiting = procedures.filter((p) => !packages.has(p.id) && !generatingTitles.has(p.title));
  if (waiting.length === 0) return NO_CONFIRM;
  const jobId = await recordGenerateAll(documentId, versionId);
  after(async () => {
    let failure: string | null = null;
    for (const procedure of waiting) {
      try {
        await runGeneration(procedure.id, "");
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        console.error("package generation failed", { procedureId: procedure.id, error: failure, stack: error instanceof Error ? error.stack : undefined });
      }
    }
    await completeJob(jobId, failure === null ? "done" : "failed", failure ?? "");
  });
  revalidatePath(`/admin/documents/${documentId}`);
  return CONFIRMED;
}

export async function rerenderVideoAction(itemId: string): Promise<ConfirmState> {
  await requireAdmin();
  const item = await getItem(itemId);
  if (item.kind !== "lesson") throw new Error(`Item ${itemId} is a ${item.kind}; only lessons have videos`);
  await queueLessonVideo(item.id, await getDocument(item.documentId), item.payload);
  revalidatePath("/admin/review");
  return CONFIRMED;
}

/** Publish confirmation: how many items went live and how many blocked approvals were held back. */
export type PublishState = PublishOutcome;

export async function publishAction(documentId: string, versionId: string): Promise<PublishState> {
  const { actor } = await requireAdmin();
  const outcome = await publishApproved(documentId, versionId, actor);
  revalidatePath(`/admin/documents/${documentId}`);
  revalidatePath("/admin/review");
  return outcome;
}

// ---------------------------------------------------------------- stage 4: learn

const ConfidenceSchema = z.enum(["sure", "unsure"]);
const AnswerInputSchema = z.object({ itemId: z.string().uuid(), answer: AnswerSchema, confidence: ConfidenceSchema });

/** A saved answer, or the generic translated failure; the original error is logged server-side. */
export type AnswerOutcome = { ok: true; result: AnswerResult } | { ok: false; key: "answer" };

export async function answerAction(input: { itemId: string; answer: unknown; confidence: string }): Promise<AnswerOutcome> {
  const { learnerId } = await requireLearner();
  const parsed = AnswerInputSchema.safeParse(input);
  if (!parsed.success) {
    console.error("answer validation failed", { learnerId, itemId: input.itemId, issues: parsed.error.issues });
    return { ok: false, key: "answer" };
  }
  try {
    const learner = await getLearner(learnerId);
    return { ok: true, result: await gradeAnswer(learner, parsed.data.itemId, parsed.data.answer, parsed.data.confidence) };
  } catch (error) {
    console.error("grading failed", { learnerId, itemId: parsed.data.itemId, error: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined });
    return { ok: false, key: "answer" };
  }
}

// ---------------------------------------------------------------- stage 5: ask

/** `detail` keeps the raw error (and any rejected SQL) for the collapsed technical toggle only. */
export type AskState = { kind: "idle" } | { kind: "ok"; result: AskResult } | { kind: "error"; key: "ask" | "askLength"; detail: string };

export async function askAction(_previous: AskState, formData: FormData): Promise<AskState> {
  await requireAdmin();
  const question = z.string().min(3).max(300).safeParse(formData.get("question"));
  if (!question.success) return { kind: "error", key: "askLength", detail: "" };
  try {
    return { kind: "ok", result: await askReadiness(question.data) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("readiness ask failed", { question: question.data, error: detail, stack: error instanceof Error ? error.stack : undefined });
    return { kind: "error", key: "ask", detail };
  }
}
