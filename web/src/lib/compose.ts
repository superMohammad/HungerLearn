import { z } from "zod";
import type { ClauseChange } from "@/lib/carry-over";
import { shuffledSteps } from "@/lib/question-rules";
import { QUESTION_FORMATS, type Learner, type LessonPayload, type MasteryState, type QuestionFormat, type QuestionPayload, type Role } from "@/lib/types";

/**
 * Stage 4 role/device layouts. Each one only arranges approved content: courier on a phone sees the
 * lesson video with one question, employee on a laptop a scenario question, partner on a tablet a
 * checklist. Every other pair, or a question without the content a layout needs, is "standard".
 */
export const LAYOUTS = ["standard", "video_question", "scenario", "checklist"] as const;
export type Layout = (typeof LAYOUTS)[number];
export type Device = Learner["device"];

const VideoSchema = z.object({ url: z.string().min(1), orientation: z.enum(["portrait", "landscape"]) });
export type LayoutVideo = z.infer<typeof VideoSchema>;

/** What the client may see: never the answer key. */
export const ScreenSpecSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("lesson"),
    title: z.string().min(1),
    keyPoints: z.array(z.string().min(1)).min(1),
    videoUrl: z.string().min(1).nullable(),
    orientation: z.enum(["portrait", "landscape"]),
  }),
  z.object({
    kind: z.literal("question"),
    phase: z.enum(["practice", "exam"]),
    itemId: z.string().uuid(),
    format: z.enum(QUESTION_FORMATS),
    prompt: z.string().min(1),
    scene: z.string().nullable(),
    timeLimitSeconds: z.number().int().min(5).max(60).nullable(),
    options: z.array(z.string().min(1)),
    steps: z.array(z.string().min(1)),
    layout: z.enum(LAYOUTS),
    video: VideoSchema.nullable(),
  }),
  z.object({
    kind: z.literal("what_changed"),
    title: z.string().min(1),
    /** App upload ids (v1, v2, …): the version the learner learned and the current one. */
    fromVersionId: z.string().min(1),
    toVersionId: z.string().min(1),
    changes: z
      .array(
        z.object({
          stableId: z.string().min(1),
          change: z.enum(["changed", "added", "removed", "review"]),
          before: z.string().min(1).nullable(),
          after: z.string().min(1).nullable(),
          /** docproc change-reason codes, labelled in the UI language by reasonLabel. */
          reasons: z.array(z.string().min(1)),
        }),
      )
      .min(1),
  }),
]);
export type ScreenSpec = z.infer<typeof ScreenSpecSchema>;
export type QuestionScreen = Extract<ScreenSpec, { kind: "question" }>;
export type WhatChangedScreen = Extract<ScreenSpec, { kind: "what_changed" }>;

/** The "What changed" lesson (B7): only report quotes and reason codes. Null when nothing changed for the learner. */
export function whatChangedScreen(title: string, fromVersionId: string, toVersionId: string, changes: readonly ClauseChange[]): WhatChangedScreen | null {
  if (changes.length === 0) return null;
  return ScreenSpecSchema.parse({ kind: "what_changed", title, fromVersionId, toVersionId, changes }) as WhatChangedScreen;
}

export function lessonScreen(lesson: LessonPayload, videoUrl: string | null, portrait: boolean): ScreenSpec {
  return { kind: "lesson", title: lesson.title, keyPoints: lesson.key_points.map((k) => k.text), videoUrl, orientation: portrait ? "portrait" : "landscape" };
}

/**
 * The question screen for an approved question, or null when it cannot be shown and answered (an invalid
 * spec, an order question with fewer than two steps, or a choice question with fewer than two options).
 */
function questionScreen(itemId: string, phase: "practice" | "exam", q: QuestionPayload): QuestionScreen | null {
  const candidate = {
    kind: "question",
    phase,
    itemId,
    format: q.format,
    prompt: q.prompt,
    scene: q.scene,
    timeLimitSeconds: q.format === "timed_decision" ? q.time_limit_seconds : null,
    options: q.format === "order_steps" ? [] : q.options.map((o) => o.text),
    steps: q.format === "order_steps" ? shuffledSteps(q.correct_order, itemId) : [],
    layout: "standard",
    video: null,
  };
  const parsed = ScreenSpecSchema.safeParse(candidate);
  if (!parsed.success || parsed.data.kind !== "question") return null;
  const s = parsed.data;
  if (s.format === "order_steps" && s.steps.length < 2) return null;
  if (s.format !== "order_steps" && s.options.length < 2) return null;
  return s;
}

/**
 * Whether a published question can be shown and answered. The learner flow skips the others (#38): a
 * learner never meets them, and mastery counts only answerable exam items, so one broken item can
 * neither trap a learner on the lesson nor block the badge.
 */
export function isAnswerable(itemId: string, q: QuestionPayload): boolean {
  return questionScreen(itemId, "practice", q) !== null;
}

/**
 * Rules turn an approved question into a screen spec. No new content is written: the spec only
 * arranges approved content. A question that cannot be answered (see isAnswerable) falls back to
 * the safe default, the lesson screen; the learner flow never picks one.
 */
export function composeQuestion(itemId: string, phase: "practice" | "exam", q: QuestionPayload, fallback: ScreenSpec): ScreenSpec {
  return questionScreen(itemId, phase, q) ?? fallback;
}

const PREFERRED: Partial<Record<`${Role}/${Device}`, Layout>> = {
  "courier/phone": "video_question",
  "employee/laptop": "scenario",
  "partner/tablet": "checklist",
};

export function preferredLayout(role: Role, device: Device): Layout {
  return PREFERRED[`${role}/${device}`] ?? "standard";
}

/** Whether an approved question (and the lesson video, if ready) has what the layout needs. */
export function fitsLayout(layout: Layout, q: Pick<QuestionPayload, "format" | "scene">, video: LayoutVideo | null): boolean {
  switch (layout) {
    case "video_question": return video !== null;
    case "scenario": return q.scene !== null && q.scene.trim() !== "";
    case "checklist": return q.format === "checklist";
    case "standard": return true;
  }
}

/**
 * Stable reorder within one phase: items that fit the learner's layout come first. Only the order of
 * presentation changes; which items are due and when the learner is mastered stay with nextStep.
 */
export function orderForLayout<T>(items: readonly T[], fits: (item: T) => boolean): T[] {
  return [...items.filter(fits), ...items.filter((i) => !fits(i))];
}

export type ComposeInput = {
  role: Role;
  device: Device;
  itemId: string;
  phase: "practice" | "exam";
  question: QuestionPayload;
  /** The procedure's ready lesson video, or null. */
  video: LayoutVideo | null;
  fallback: ScreenSpec;
};

/**
 * The learner's question screen: the layout preferred for their stored role and device when the
 * approved content supports it, else "standard". The whole spec is validated with Zod; an invalid one
 * falls back to the safe default (the lesson screen), exactly as composeQuestion does.
 */
export function composeScreen(input: ComposeInput): ScreenSpec {
  const base = composeQuestion(input.itemId, input.phase, input.question, input.fallback);
  if (base.kind !== "question") return input.fallback;
  const preferred = preferredLayout(input.role, input.device);
  const layout = fitsLayout(preferred, input.question, input.video) ? preferred : "standard";
  const parsed = ScreenSpecSchema.safeParse({ ...base, layout, video: layout === "video_question" ? input.video : null });
  return parsed.success ? parsed.data : input.fallback;
}

export type Level = "beginner" | "certified" | "expert";

/** Beginner → Certified (≥1 procedure mastered) → Expert (every procedure for the role mastered). */
export function levelFor(masteredCount: number, totalForRole: number): Level {
  if (masteredCount === 0) return "beginner";
  return masteredCount >= totalForRole && totalForRole >= 2 ? "expert" : "certified";
}

/**
 * The learner's badges: one per procedure whose mastery row is "mastered" (the row is the saved
 * badge). A procedure that needs a refresher has none until the revised exam is passed. /learn uses
 * this one list for both the badge count and the per-procedure markers, so they always agree.
 */
export function badgesFor<T extends { state: MasteryState }>(progress: readonly T[]): T[] {
  return progress.filter((p) => p.state === "mastered");
}

export type AttemptLite = { itemId: string; correct: boolean; at: number };
/** `rule` is the clause (stable id) an item teaches; a retake practises the rules of the missed exam questions. */
export type StepItem = { id: string; format: QuestionFormat; rule?: string };

/** Correct answers needed to pass an exam of `total` questions: at least two thirds (1/1, 2/2, 2/3, 3/4, 4/5 …). */
export function passNeeded(total: number): number {
  return Math.ceil((total * 2) / 3);
}

/** The pass mark: at least two thirds of the exam questions correct. */
export function passMark(correct: number, total: number): boolean {
  return total > 0 && correct >= passNeeded(total);
}

/** The exam as rounds, derived from the attempt timeline (oldest first). See examRounds. */
export type ExamRounds = {
  /** Completed rounds. 0 = the first round is still running. */
  rounds: number;
  /** The score when the last round ended: exam items whose latest answer was correct, out of all exam items. */
  correct: number;
  total: number;
  /** A round reached the pass mark. Final: later answers do not take the pass away. */
  passed: boolean;
  /** Exam items the current round still needs. */
  due: string[];
  /** Exam items that were wrong when the last round ended (what the retake is about); empty before the first. */
  missed: string[];
  /** Index in the ordered attempts of the answer that ended the last round (-1 before the first). */
  roundEndIndex: number;
};

/**
 * Splits a learner's exam answers into rounds. Round 1 needs every exam item; each later round needs the items
 * whose latest answer was wrong when the previous round ended. A round ends when all its items have an answer,
 * and its score is the number of exam items whose latest answer is correct. The first round at the pass mark
 * passes the procedure for good. `ordered` must be oldest first (ties in insert order, as listAttempts returns).
 */
export function examRounds(exam: readonly { id: string }[], ordered: readonly AttemptLite[]): ExamRounds {
  const ids = exam.map((i) => i.id);
  const isExam = new Set(ids);
  const latest = new Map<string, boolean>();
  let required = new Set(ids);
  let answered = new Set<string>();
  let rounds = 0, correct = 0, roundEndIndex = -1;
  let missed: string[] = [];
  for (const [index, a] of ordered.entries()) {
    if (!isExam.has(a.itemId)) continue;
    latest.set(a.itemId, a.correct);
    if (required.has(a.itemId)) answered.add(a.itemId);
    if (required.size > 0 && answered.size === required.size) {
      rounds += 1;
      roundEndIndex = index;
      correct = ids.filter((id) => latest.get(id) === true).length;
      if (passMark(correct, ids.length)) {
        return { rounds, correct, total: ids.length, passed: true, due: [], missed: [], roundEndIndex };
      }
      missed = ids.filter((id) => latest.get(id) !== true);
      required = new Set(missed);
      answered = new Set();
    }
  }
  return { rounds, correct, total: ids.length, passed: false, due: ids.filter((id) => required.has(id) && !answered.has(id)), missed, roundEndIndex };
}

/** The last answer completed an exam round (passed or not), so the learner's next screen is the result. */
export function roundJustEnded(exam: readonly { id: string }[], ordered: readonly AttemptLite[]): boolean {
  const r = examRounds(exam, ordered);
  return r.rounds > 0 && r.roundEndIndex === ordered.length - 1;
}

export type NextStep = { kind: "practice" | "exam"; itemId: string } | { kind: "result"; correct: number; total: number; passed: boolean };

/**
 * Which item comes next. Practice items each need one answer, then the exam round asks every exam item once:
 * a wrong answer no longer interrupts it. When the round ends the learner sees the result ("2 of 3"). At the
 * pass mark that is the end. Below it, the result screen waits until the learner chooses to retake (`retake`),
 * or has already answered something since the round ended. The retake first asks the practice items of the
 * missed rules (all practice when none matches), then only the exam items still wrong (see examRounds).
 * B5: right after a wrong exam answer the next due item is in a different format, when one is due.
 */
export function nextStep(practice: readonly StepItem[], exam: readonly StepItem[], attempts: readonly AttemptLite[], retake: boolean): NextStep {
  const known = new Set([...practice, ...exam].map((i) => i.id));
  const ordered = attempts.filter((a) => known.has(a.itemId)).sort((x, y) => x.at - y.at);
  const r = examRounds(exam, ordered);
  const result = { kind: "result" as const, correct: r.correct, total: r.total, passed: r.passed };
  if (r.passed) return result;
  const sinceRoundEnd = ordered.slice(r.roundEndIndex + 1);
  if (r.rounds > 0 && sinceRoundEnd.length === 0 && !retake) return result;
  let practiceDue: StepItem[];
  if (r.rounds === 0) {
    const answered = new Set(ordered.map((a) => a.itemId));
    practiceDue = practice.filter((i) => !answered.has(i.id));
  } else {
    // Fixed for the whole retake: the rules missed when the round ended, not the ones still unanswered.
    const missed = new Set(r.missed);
    const missedRules = new Set(exam.filter((i) => missed.has(i.id) && i.rule !== undefined).map((i) => i.rule));
    const targeted = practice.filter((i) => i.rule !== undefined && missedRules.has(i.rule));
    const answeredSince = new Set(sinceRoundEnd.map((a) => a.itemId));
    practiceDue = (targeted.length > 0 ? targeted : practice).filter((i) => !answeredSince.has(i.id));
  }
  const dueExam = new Set(r.due);
  const due = [
    ...practiceDue.map((i) => ({ kind: "practice" as const, item: i })),
    ...exam.filter((i) => dueExam.has(i.id)).map((i) => ({ kind: "exam" as const, item: i })),
  ];
  if (due.length === 0) return result;
  const last = ordered.at(-1);
  const justFailed = last !== undefined && !last.correct ? exam.find((i) => i.id === last.itemId) : undefined;
  const pick = (justFailed === undefined ? undefined : due.find((d) => d.item.format !== justFailed.format)) ?? due[0];
  return { kind: pick.kind, itemId: pick.item.id };
}

export type LayoutStepItem = StepItem & { scene: string | null };

/**
 * The next item for a learner's layout. Within each phase, items that fit the layout come first; then
 * nextStep decides. So B5's retry rule takes priority: after "Not yet" the next item is still due and in
 * a different format, and the layout preference only breaks ties among those. If the picked item does
 * not fit the layout, composeScreen shows it in the standard layout.
 */
export function nextStepForLayout(
  layout: Layout, video: LayoutVideo | null,
  practice: readonly LayoutStepItem[], exam: readonly LayoutStepItem[], attempts: readonly AttemptLite[], retake: boolean,
): NextStep {
  const fits = (i: LayoutStepItem) => fitsLayout(layout, i, video);
  return nextStep(orderForLayout(practice, fits), orderForLayout(exam, fits), attempts, retake);
}

/**
 * In "auto" mode the separate lesson screen comes first, except for the courier-on-a-phone layout when
 * the lesson video is ready and there are questions: the video is then on every question screen.
 */
export function skipsLessonInAuto(layout: Layout, video: LayoutVideo | null, questionCount: number): boolean {
  return layout === "video_question" && video !== null && questionCount > 0;
}
