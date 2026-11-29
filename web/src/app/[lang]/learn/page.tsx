import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ensureLearner } from "@/components/guard";
import { BadgeIcon, PageHeader, Pill, Skeleton, WarnIcon } from "@/components/ui";
import { badgesFor, levelFor } from "@/lib/compose";
import { examScores, scoreKey, type ExamScore } from "@/lib/exam-results";
import type { Dict } from "@/lib/i18n";
import { branchName } from "@/lib/i18n";
import { getDict, getLang } from "@/lib/i18n-server";
import { learnerProgress } from "@/lib/learning";
import { learnerOpenSessions } from "@/lib/live-sessions";
import { nameFor } from "@/lib/names";
import { JoinSessionForm } from "@/components/session-forms";
import { TitleTranslation } from "@/components/title-translation";
import { getLearner } from "@/lib/repo";

/** "Exam 2/3 · Passed" under a procedure, once the learner finished an exam round on its current version. */
function ExamScoreLine({ score, t }: { score: ExamScore | undefined; t: Dict }) {
  if (score === undefined) return null;
  return (
    <span className="text-sm text-ink-soft" data-testid="exam-score-line">
      {t.learn.examLabel} <span className="num" dir="ltr">{score.correct}/{score.total}</span>
      {t.learn.noteSeparator}{score.passed ? t.learn.examPassed : t.learn.examNotYet}
    </span>
  );
}

async function LearnerHome() {
  await connection();
  const learnerId = await ensureLearner();
  const [learner, t, lang] = await Promise.all([getLearner(learnerId), getDict(), getLang()]);
  const [progress, sessions, scores] = await Promise.all([
    learnerProgress(learner), learnerOpenSessions(learnerId), examScores({ learnerId, role: learner.role }),
  ]);
  // Built from the learner's procedures at render time, so the notice follows the UI language.
  const updated = progress.filter((p) => p.state === "needs_refresh");
  // One list for the count and the markers: a badge is a procedure whose mastery row is "mastered".
  const badges = badgesFor(progress);
  const earned = new Set(badges.map((b) => `${b.documentId}/${b.procedureKey}`));
  const level = levelFor(badges.length, progress.length);

  return (
    <>
      <PageHeader eyebrow={`${t.labels.role[learner.role]} · ${branchName(t, learner.branch)}`} title={t.learn.greeting(nameFor({ en: learner.name, ar: learner.nameAr }, lang))}>
        {t.learn.intro}
      </PageHeader>

      <section className="mb-6 grid grid-cols-2 gap-4">
        <div className="rounded-3xl bg-accent p-5 text-on-accent">
          <p className="text-sm">{t.learn.level}</p>
          <p className="mt-1 text-3xl font-bold">{t.labels.level[level]}</p>
        </div>
        <div className="rounded-3xl border border-line bg-surface p-5">
          <p className="text-sm text-ink-soft">{t.learn.badges}</p>
          <p className="num mt-1 text-3xl font-medium" dir="ltr" data-testid="badge-count">{badges.length}<span className="text-base text-ink-soft">/{progress.length}</span></p>
        </div>
      </section>

      {updated.length > 0 ? (
        <section className="mb-6 grid gap-3" aria-label={t.learn.updatesAria}>
          {updated.map((p) => (
            <div key={`${p.documentId}/${p.procedureKey}`} className="rounded-3xl border border-ember bg-ember-bg p-5 text-ink">
              <p className="flex items-center gap-2 font-bold text-ember"><WarnIcon />{t.learn.whatChanged}</p>
              <p className="mt-2"><bdi className="font-semibold" dir="auto">{p.title}</bdi>{t.learn.noteSeparator}{t.learn.updatedNote}</p>
              <Link href={`/learn/${p.documentId}/${p.procedureKey}?changes=1`} className="mt-3 inline-flex min-h-11 items-center rounded-2xl border border-ember px-4 text-sm font-bold text-ember hover:bg-surface">
                {t.learn.seeChanges}
              </Link>
            </div>
          ))}
        </section>
      ) : null}

      <section className="mb-6 rounded-3xl border border-line bg-surface p-5" aria-labelledby="live-sessions">
        <h2 id="live-sessions" className="mb-3 text-lg font-bold">{sessions.length > 0 ? t.sessions.yourSessions : t.sessions.join.title}</h2>
        {sessions.map((session) => {
          const included = progress.filter((p) => p.documentId === session.documentId && session.procedureKeys.includes(p.procedureKey));
          return (
            <div key={session.id} className="mb-4">
              <p className="font-semibold" dir="auto">{session.title}</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {included.map((p) => (
                  <li key={p.procedureKey}>
                    <Link href={`/learn/${p.documentId}/${p.procedureKey}`} className="inline-flex min-h-11 items-center gap-2 rounded-2xl border border-line px-3 text-sm hover:border-brand">
                      <span dir="auto">{p.title}</span>
                      <span className="text-xs text-ink-soft">{t.labels.mastery[p.state]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <JoinSessionForm />
      </section>

      <h2 className="mb-3 text-lg font-bold">{t.learn.yourProcedures}</h2>
      {progress.length === 0 ? <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{t.learn.nothingPublished}</p> : null}
      <ul className="grid gap-3">
        {progress.map((p) => (
          <li key={`${p.documentId}/${p.procedureKey}`}>
            <Link href={`/learn/${p.documentId}/${p.procedureKey}`} className="flex min-h-16 items-center justify-between gap-4 rounded-3xl border border-line bg-surface p-5 hover:border-brand">
              <span>
                <span className="block text-lg font-bold" dir="auto">{p.title}</span>
                <TitleTranslation translation={p.titleTranslation} documentLanguage={p.documentLanguage} uiLanguage={lang} className="block text-sm text-ink" />
                <span className="text-sm text-ink-soft" dir="auto">{p.documentTitle}</span>
              </span>
              <span className="flex flex-col items-end gap-2">
                {earned.has(`${p.documentId}/${p.procedureKey}`) ? (
                  <span data-testid="badge-earned"><Pill tone="brand"><BadgeIcon />{t.learn.badgeEarned}</Pill></span>
                ) : (
                  <Pill tone={p.state === "needs_refresh" ? "warn" : "neutral"}>
                    {p.state === "needs_refresh" ? <WarnIcon /> : null}
                    {t.labels.mastery[p.state]}
                  </Pill>
                )}
                <ExamScoreLine score={scores.get(scoreKey(learnerId, p.documentId, p.procedureKey))} t={t} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export default async function LearnPage() {
  const t = await getDict();
  return (
    <Suspense fallback={<Skeleton label={t.learn.loadingHome} />}>
      <LearnerHome />
    </Suspense>
  );
}
