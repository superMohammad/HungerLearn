"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { answerAction } from "@/app/actions";
import type { QuestionScreen, ScreenSpec } from "@/lib/compose";
import type { AnswerResult } from "@/lib/learning";
import { useDict, useUiDir } from "@/components/i18n-provider";
import { feedbackHasQuote } from "@/lib/text";
import { WhatChanged } from "@/components/what-changed";

/** Renders a validated screen spec. It only arranges approved content; grading happens on the server. */
export function Screen({ spec }: { spec: ScreenSpec }) {
  if (spec.kind === "what_changed") return <WhatChanged spec={spec} />;
  return spec.kind === "lesson" ? <Lesson spec={spec} /> : <Question spec={spec} />;
}

function Lesson({ spec }: { spec: Extract<ScreenSpec, { kind: "lesson" }> }) {
  const pathname = usePathname();
  const t = useDict();
  return (
    <article className="panel-enter grid gap-5">
      <p className="text-xs font-semibold tracking-wide text-ink-soft">{t.screen.lesson}</p>
      {spec.videoUrl !== null ? <LessonVideo url={spec.videoUrl} orientation={spec.orientation} maxHeight="max-h-[70vh]" /> : null}
      <section className="rounded-3xl border border-line bg-surface p-5" dir="auto">
        <h2 className="text-xl font-bold">{spec.title}</h2>
        <ul className="mt-3 grid gap-2">
          {spec.keyPoints.map((k, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="num mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-on-accent">{i + 1}</span>
              <span>{k}</span>
            </li>
          ))}
        </ul>
      </section>
      <Link href={`${pathname}?start=1`} className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-brand px-6 text-lg font-bold text-bg">
        {t.screen.startTraining}
      </Link>
    </article>
  );
}

function LessonVideo({ url, orientation, maxHeight, label }: { url: string; orientation: "portrait" | "landscape"; maxHeight: string; label?: string }) {
  return (
    <video
      controls
      playsInline
      preload="metadata"
      src={url}
      aria-label={label}
      className={`w-full rounded-3xl border border-line bg-black ${orientation === "portrait" ? `mx-auto aspect-[9/16] ${maxHeight} w-auto` : "aspect-video"}`}
    />
  );
}

type Draft = { choice: number | null; selected: ReadonlySet<number>; order: string[] };

function Question({ spec }: { spec: QuestionScreen }) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useDict();
  const uiDir = useUiDir();
  const [draft, setDraft] = useState<Draft>({ choice: null, selected: new Set(), order: spec.steps });
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(spec.timeLimitSeconds);
  // A timed question waits for the learner's tap, so the clock never runs while they read the scene or watch the video.
  const [started, setStarted] = useState(spec.timeLimitSeconds === null);
  const [timedOut, setTimedOut] = useState(false);

  // Once the clock reaches 0 every submit is a timed-out answer, also a retry after a failed send.
  const expired = secondsLeft === 0;

  function submit(confidence: "sure" | "unsure", outOfTimeNow: boolean): void {
    const outOfTime = outOfTimeNow || expired;
    setFailed(false);
    setTimedOut(outOfTime);
    startTransition(async () => {
      try {
        const answer =
          spec.format === "checklist"
            ? { format: spec.format, selected: [...draft.selected] }
            : spec.format === "order_steps"
              ? { format: spec.format, order: draft.order }
              : { format: spec.format, choice: outOfTime ? -1 : (draft.choice ?? -1) };
        const outcome = await answerAction({ itemId: spec.itemId, answer, confidence });
        if (outcome.ok) setResult(outcome.result);
        else setFailed(true);
      } catch (error) {
        // The action logs and returns a key for expected failures; this is a transport-level failure.
        console.error("answer submit failed", { itemId: spec.itemId, error });
        setFailed(true);
      }
    });
  }

  // timed_decision countdown: one tick per second; running out submits a timed-out (wrong) answer.
  useEffect(() => {
    if (!started || secondsLeft === null || secondsLeft <= 0 || result !== null || pending) return;
    const t = window.setTimeout(() => {
      if (secondsLeft === 1) submit("unsure", true);
      setSecondsLeft(secondsLeft - 1);
    }, 1000);
    return () => window.clearTimeout(t);
  });

  // After time ran out a failed send can be retried as the timed-out answer, with no choice needed.
  const ready = expired ||
    (spec.format === "checklist" ? draft.selected.size > 0
    : spec.format === "order_steps" ? true
    : draft.choice !== null);

  function move(i: number, delta: -1 | 1): void {
    const j = i + delta;
    if (j < 0 || j >= draft.order.length) return;
    const order = [...draft.order];
    [order[i], order[j]] = [order[j], order[i]];
    setDraft({ ...draft, order });
  }

  return (
    <article className="panel-enter grid gap-5" data-layout={spec.layout}>
      {spec.layout === "video_question" && spec.video !== null ? (
        <div className="grid gap-2">
          <LessonVideo url={spec.video.url} orientation={spec.video.orientation} maxHeight="max-h-[45vh]" label={t.screen.lessonVideo} />
          <Link href={`${pathname}?lesson=1`} className="text-center text-sm underline underline-offset-4">{t.learn.reviewLesson}</Link>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-wide text-ink-soft">
          {t.screen.phase[spec.phase]} · {t.labels.format[spec.format]}
        </p>
        {started && secondsLeft !== null && result === null ? (
          <p className="num rounded-full bg-accent px-4 py-1 text-lg font-bold text-on-accent" aria-live="polite">{t.common.seconds(secondsLeft)}</p>
        ) : null}
      </div>

      <section className="rounded-3xl border border-line bg-surface p-5">
        <div dir="auto" className={spec.layout === "scenario" && spec.scene !== null ? "lg:grid lg:grid-cols-[2fr_3fr] lg:items-start lg:gap-6" : undefined}>
        {spec.scene !== null && spec.layout === "scenario" ? (
          <section className="mb-5 rounded-2xl border-s-4 border-accent bg-surface-2 p-5 lg:mb-0">
            <p dir={uiDir} className="mb-2 text-xs font-semibold tracking-wide text-ink-soft">{t.screen.scenario}</p>
            <p className="text-lg leading-relaxed">{spec.scene}</p>
          </section>
        ) : spec.scene !== null ? <p className="mb-4 rounded-2xl bg-surface-2 p-4 text-lg">{spec.scene}</p> : null}
        {started ? (
        <fieldset disabled={result !== null || pending || expired}>
          <legend className="mb-3 text-lg font-bold">{spec.prompt}</legend>

          {spec.format === "mcq" || spec.format === "timed_decision" || spec.format === "spot_the_mistake" ? (
            <div className="grid gap-2">
              {spec.options.map((o, i) => (
                <label key={i} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border-2 p-3 ${draft.choice === i ? "border-brand bg-surface-2" : "border-line hover:border-brand"}`}>
                  <input type="radio" name="choice" className="size-5 accent-[var(--brand)]" checked={draft.choice === i} onChange={() => setDraft({ ...draft, choice: i })} />
                  <span>{o}</span>
                </label>
              ))}
            </div>
          ) : null}

          {spec.format === "checklist" ? (
            <div className={spec.layout === "checklist" ? "grid gap-3 sm:grid-cols-2" : "grid gap-2"}>
              {spec.layout === "checklist" ? <p dir={uiDir} className="text-sm text-ink-soft sm:col-span-2">{t.screen.checklistHint}</p> : null}
              {spec.options.map((o, i) => (
                <label key={i} className={`flex ${spec.layout === "checklist" ? "min-h-16 p-4" : "min-h-14 p-3"} cursor-pointer items-center gap-3 rounded-2xl border-2 ${draft.selected.has(i) ? "border-brand bg-surface-2" : "border-line hover:border-brand"}`}>
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--brand)]"
                    checked={draft.selected.has(i)}
                    onChange={() => {
                      const next = new Set(draft.selected);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      setDraft({ ...draft, selected: next });
                    }}
                  />
                  <span>{o}</span>
                </label>
              ))}
            </div>
          ) : null}

          {spec.format === "order_steps" ? (
            <ol className="grid gap-2">
              {draft.order.map((s, i) => (
                <li key={s} className="flex min-h-14 items-center gap-3 rounded-2xl border-2 border-line p-3">
                  <span className="num inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-accent font-bold text-on-accent">{i + 1}</span>
                  <span className="flex-1">{s}</span>
                  <button type="button" aria-label={t.screen.moveUp(s)} onClick={() => move(i, -1)} disabled={i === 0} className="min-h-11 min-w-11 cursor-pointer rounded-xl border border-line disabled:opacity-30">▲</button>
                  <button type="button" aria-label={t.screen.moveDown(s)} onClick={() => move(i, 1)} disabled={i === draft.order.length - 1} className="min-h-11 min-w-11 cursor-pointer rounded-xl border border-line disabled:opacity-30">▼</button>
                </li>
              ))}
            </ol>
          ) : null}

        </fieldset>
        ) : (
          <button type="button" onClick={() => setStarted(true)} className="min-h-12 w-full cursor-pointer rounded-2xl bg-accent px-6 text-lg font-bold text-on-accent hover:bg-accent-strong">
            {t.screen.startTimer}
          </button>
        )}
        </div>

        {started && result === null ? (
          <div className="mt-5">
            <p className="mb-2 text-sm font-semibold text-ink-soft">{t.screen.confidence}</p>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => submit("sure", false)} disabled={!ready || pending} aria-busy={pending} className="min-h-12 cursor-pointer rounded-2xl bg-accent text-lg font-bold text-on-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50">
                {pending ? t.screen.grading : t.screen.sure}
              </button>
              <button type="button" onClick={() => submit("unsure", false)} disabled={!ready || pending} className="min-h-12 cursor-pointer rounded-2xl border-2 border-brand text-lg font-bold text-brand disabled:cursor-not-allowed disabled:opacity-50">
                {t.screen.unsure}
              </button>
            </div>
          </div>
        ) : null}
        {failed ? <p role="alert" className="mt-3 rounded-2xl bg-ember-bg p-3 text-sm text-ember">{t.errors.answer}</p> : null}
      </section>

      {result !== null ? (
        <section aria-live="polite" className={`rounded-3xl border-2 p-5 ${result.correct ? "border-brand bg-surface-2" : "border-ember bg-ember-bg"}`}>
          <p className="text-xl font-bold">{result.correct ? t.screen.correct : timedOut ? t.screen.timeUp : t.screen.wrong}</p>
          {!result.correct ? <p className="mt-2">{t.screen.correctAnswer} <strong dir="auto">{result.correctAnswer}</strong></p> : null}
          <p className="mt-2" dir="auto">{result.feedback}</p>
          {feedbackHasQuote(result.feedback, result.quote) ? null : (
            <blockquote className="source-quote mt-3 border-s-4 border-accent ps-3" dir="auto">«{result.quote}»</blockquote>
          )}
          {result.state === "mastered" ? (
            <p className="mt-3 rounded-2xl bg-accent p-4 text-center text-lg font-bold text-on-accent">{t.screen.mastered}</p>
          ) : null}
          <div className="mt-4">
            {/* After the round's last answer the next screen is the result ("You got 2 of 3"), passed or not. */}
            <button type="button" onClick={() => { router.replace(`${pathname}?start=1`); router.refresh(); }} className="min-h-12 cursor-pointer rounded-2xl bg-brand px-6 font-bold text-bg">
              {result.roundOver ? t.screen.seeResult : t.screen.next}
            </button>
          </div>
        </section>
      ) : null}
    </article>
  );
}
