import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ensureLearner } from "@/components/guard";
import { KnowledgeSection } from "@/components/knowledge-section";
import { Screen } from "@/components/screen";
import { PageHeader, Skeleton } from "@/components/ui";
import { passNeeded } from "@/lib/compose";
import { nextScreen } from "@/lib/learning";
import { TitleTranslation } from "@/components/title-translation";
import { getDict, getLang } from "@/lib/i18n-server";
import { learnerKnowledge } from "@/lib/knowledge";
import { findDocument, findProcedureByKey, getLearner } from "@/lib/repo";

async function ProcedureScreen({ params, searchParams }: { params: PageProps<"/[lang]/learn/[doc]/[proc]">["params"]; searchParams: PageProps<"/[lang]/learn/[doc]/[proc]">["searchParams"] }) {
  const [{ doc: documentId, proc }, query] = await Promise.all([params, searchParams]);
  await connection();
  const learnerId = await ensureLearner();
  const [learner, doc, t, lang] = await Promise.all([getLearner(learnerId), findDocument(documentId), getDict(), getLang()]);
  // A bad or foreign URL shows the not-found page, not an error: unknown document, other role, or no such procedure now.
  if (doc === null || doc.role !== learner.role || doc.currentVersionId === null) notFound();
  if (await findProcedureByKey(documentId, doc.currentVersionId, proc) === null) notFound();
  const mode = query.changes === "1" ? "changes" : query.lesson === "1" ? "lesson" : query.retake === "1" ? "retake" : query.start === "1" ? "questions" : "auto";
  const [screen, knowledge] = await Promise.all([nextScreen(learner, doc, proc, mode), learnerKnowledge(learner, documentId, proc)]);
  const key = screen.kind === "screen" ? (screen.spec.kind === "question" ? screen.spec.itemId : screen.spec.kind) : screen.kind;
  return (
    <>
      <PageHeader eyebrow={t.learn.flow} title={screen.title}>
        <TitleTranslation translation={screen.titleTranslation} documentLanguage={doc.language} uiLanguage={lang} className="mb-2 block text-lg text-ink" />
        <Link href="/learn" className="text-sm underline underline-offset-4">{t.learn.backToProcedures}</Link>
      </PageHeader>
      {(screen.kind === "screen" && screen.changesAvailable && screen.spec.kind !== "what_changed") || (screen.kind === "result" && screen.changesAvailable && !screen.passed) ? (
        <p className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-brand bg-surface p-4 text-sm text-ink">
          <span>{t.learn.changes.recheck}</span>
          <Link href={`/learn/${documentId}/${proc}?changes=1`} className="font-bold underline underline-offset-4">{t.learn.changes.review}</Link>
        </p>
      ) : null}
      {screen.kind === "screen" ? <Screen key={key} spec={screen.spec} /> : null}
      {screen.kind === "mastered" ? (
        <div className="grid gap-3">
          <p className="rounded-3xl bg-accent p-8 text-center text-xl font-bold text-on-accent">{t.learn.masteredBanner}</p>
          {screen.hasLesson ? <Link href={`/learn/${documentId}/${proc}?lesson=1`} className="text-center text-sm underline underline-offset-4">{t.learn.reviewLesson}</Link> : null}
        </div>
      ) : null}
      {screen.kind === "result" ? (
        <div className="grid gap-3" data-testid="exam-result">
          <div className={`rounded-3xl p-8 text-center ${screen.passed ? "bg-accent text-on-accent" : "border border-line bg-surface text-ink"}`}>
            <p className="text-3xl font-bold" data-testid="exam-score">{t.learn.result.score(screen.correct, screen.total)}</p>
            <p className="mt-3 text-lg">{screen.passed ? t.learn.result.passed : t.learn.result.notYet(passNeeded(screen.total))}</p>
          </div>
          {screen.passed ? null : (
            <Link href={`/learn/${documentId}/${proc}?retake=1`} className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-brand px-6 text-lg font-bold text-bg">
              {t.learn.result.retake}
            </Link>
          )}
          {screen.hasLesson ? <Link href={`/learn/${documentId}/${proc}?lesson=1`} className="text-center text-sm underline underline-offset-4">{t.learn.reviewLesson}</Link> : null}
        </div>
      ) : null}
      {screen.kind === "empty" ? <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{t.learn.empty}</p> : null}
      {screen.kind !== "empty" ? <KnowledgeSection knowledge={knowledge} documentId={documentId} procedureKey={proc} t={t} /> : null}
    </>
  );
}

export default async function LearnProcedurePage({ params, searchParams }: PageProps<"/[lang]/learn/[doc]/[proc]">) {
  const t = await getDict();
  return (
    <Suspense fallback={<Skeleton label={t.learn.loadingScreen} />}>
      <ProcedureScreen params={params} searchParams={searchParams} />
    </Suspense>
  );
}
