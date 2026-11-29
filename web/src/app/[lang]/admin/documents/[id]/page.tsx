import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { generateAllAction, generateProcedureAction, publishAction } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { ConfirmForm } from "@/components/confirm-form";
import { ensureAdmin } from "@/components/guard";
import { Card, CheckIcon, NumText, PageHeader, Pill, Skeleton, WarnIcon } from "@/components/ui";
import { NewVersionForm } from "@/components/upload-forms";
import { getComparison, listClauses, listVersions } from "@/lib/docproc";
import { pipelineStage } from "@/lib/pipeline-stage";
import { reasonLabel } from "@/lib/reasons";
import { getDocument, latestPackages, listJobs, listProcedures, listVersionItems } from "@/lib/repo";
import type { Dict } from "@/lib/i18n";
import { TitleTranslation } from "@/components/title-translation";
import { getDict, getLang } from "@/lib/i18n-server";
import { promotedFeedback } from "@/lib/knowledge";
import type { ClauseStatus, TrainingItem, TrainingPackage } from "@/lib/types";
import { uploadNumber } from "@/lib/uploads";
import { flagLabel, isKnownFlag } from "@/lib/user-messages";

function stepLabel(step: string, labels: Dict["admin"]["doc"]["step"]): string {
  if (step.startsWith("generate:")) return labels.generate(step.slice("generate:".length));
  const fixed: Record<string, string> = { queued: labels.queued, understand: labels.understand, procedures: labels.procedures, update: labels.update, translate: labels.translate, "generate-all": labels.generateAll };
  return fixed[step] ?? step;
}

/** Four-step progress (Read → Procedures → Training → Review); every step carries a label and a state word, never colour alone. */
function StageStepper({ stage, d }: { stage: 0 | 1 | 2 | 3 | 4; d: Dict["admin"]["doc"] }) {
  const steps = [d.stage.read, d.stage.procedures, d.stage.training, d.stage.review];
  return (
    <ol className="mb-8 flex flex-wrap gap-2" aria-label={d.stepperAria}>
      {steps.map((label, i) => {
        const state = i < stage ? "done" : i === stage ? "current" : "upcoming";
        const stateWord = state === "done" ? d.stageState.done : state === "current" ? d.stageState.current : d.stageState.upcoming;
        const tone = state === "current" ? "border-accent bg-accent text-on-accent" : state === "done" ? "border-line bg-surface text-brand" : "border-line bg-surface text-ink-soft";
        return (
          <li key={label} className={`flex items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-semibold ${tone}`}>
            {state === "done" ? <CheckIcon /> : <span className="num">{i + 1}</span>}
            <span>{label}</span>
            <span className={`text-xs font-normal ${state === "current" ? "text-on-accent" : "text-ink-soft"}`}>{stateWord}</span>
          </li>
        );
      })}
    </ol>
  );
}

function ItemChip({ item, t }: { item: TrainingItem; t: Dict }) {
  const flagged = item.flags.length > 0 && (item.status === "draft" || item.status === "verified");
  return (
    <Link href={`/admin/review?item=${item.id}`} className="inline-flex">
      <Pill tone={flagged ? "warn" : item.status === "published" ? "brand" : "neutral"}>
        {flagged ? <WarnIcon /> : item.status === "published" ? <CheckIcon /> : null}
        {t.labels.kind[item.kind]} · {t.labels.status[item.status]}
      </Pill>
    </Link>
  );
}

async function DocumentDetail({ params }: { params: PageProps<"/[lang]/admin/documents/[id]">["params"] }) {
  const { id: documentId } = await params;
  await connection();
  await ensureAdmin();
  const [doc, t, lang] = await Promise.all([getDocument(documentId), getDict(), getLang()]);
  const d = t.admin.doc;
  const [versions, jobs, feedback] = await Promise.all([listVersions(documentId), listJobs(documentId), promotedFeedback(documentId)]);
  const running = jobs.some((j) => j.status === "running");
  const versionId = doc.currentVersionId ?? versions.at(-1)?.versionId ?? null;
  const [clauses, procedures, packages, items, report] =
    versionId === null
      ? [[], [], new Map<string, TrainingPackage>(), [], null]
      : await Promise.all([
          listClauses(documentId, versionId),
          listProcedures(documentId, versionId),
          latestPackages(documentId, versionId),
          listVersionItems(documentId, versionId),
          getComparison(documentId, versionId),
        ]);
  const clauseById = new Map(clauses.map((c) => [c.stableId, c]));
  const statusOf = new Map((report?.clauses ?? []).filter((c) => c.stable_id !== null).map((c) => [c.stable_id as string, c]));
  const generatingTitles = new Set(jobs.filter((j) => j.status === "running" && j.step.startsWith("generate:")).map((j) => j.step.slice(9)));
  const approved = items.filter((i) => i.status === "approved").length;
  const awaitingReview = items.filter((i) => i.status === "draft" || i.status === "verified").length;
  const stage = pipelineStage(jobs, versionId, procedures.length, packages.size, awaitingReview);
  const missingPackage = procedures.filter((p) => !packages.has(p.id)).length;
  const showGenerateAll = versionId !== null && missingPackage > 0 && !running;
  const publish = versionId === null ? null : publishAction.bind(null, documentId, versionId);
  const isV2 = report !== null && report.old_version_id !== null;

  return (
    <>
      <AutoRefresh active={running} intervalMs={4000} />
      <PageHeader eyebrow={`${t.labels.role[doc.role]} · ${t.labels.language[doc.language]}`} title={doc.title}>
        <bdi className="num">{documentId}</bdi> · {versionId === null ? "…" : <NumText text={d.uploads(uploadNumber(versionId), versions.length)} />}
      </PageHeader>

      <StageStepper stage={stage} d={d} />

      {/* Raw pipeline steps stay one click away; they open by themselves only when the latest step failed (jobs are newest first). */}
      <section className="mb-6" aria-label={d.pipeline}>
      {jobs.length === 0 ? <p className="mt-2 text-ink-soft">{d.notStarted}</p> : (
        <details open={jobs[0]?.status === "failed"}>
          <summary className="cursor-pointer text-sm font-semibold text-ink-soft">{d.details}</summary>
          <ol className="mt-3 grid gap-2">
            {jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-ink-soft"><NumText text={t.common.upload(uploadNumber(j.versionId))} /></span>
                <span className="font-medium"><bdi>{stepLabel(j.step, d.step)}</bdi></span>
                <Pill tone={j.status === "failed" ? "warn" : j.status === "running" ? "accent" : "neutral"}>
                  {j.status === "failed" ? <WarnIcon /> : j.status === "done" ? <CheckIcon /> : null}
                  {t.labels.job[j.status]}
                </Pill>
                {j.error !== "" ? (
                  <div className="w-full rounded-xl bg-ember-bg p-2 text-sm text-ember">
                    <p>{t.errors.pipeline}</p>
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs">{t.errors.technical}</summary>
                      <code className="mt-1 block overflow-x-auto whitespace-pre-wrap text-xs" dir="ltr">{j.error.slice(0, 600)}</code>
                    </details>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </details>
      )}
      </section>

      <div className="mb-8 grid max-w-xl gap-6">
        <Card className="">
          <h2 className="text-lg font-bold">{d.publishTitle}</h2>
          <p className="mt-1 text-sm text-ink-soft">
            {d.approvedWaiting}<span className="num text-ink">{approved}</span>{d.onlyPublished}
          </p>
          {publish !== null ? (
            <ConfirmForm
              action={publish}
              className="mt-3"
              buttonClassName="min-h-11 w-full cursor-pointer rounded-2xl bg-accent font-bold text-on-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
              label={d.publish(approved)}
              pendingLabel={d.publishing}
              confirmation={d.published}
              disabled={approved === 0}
            />
          ) : null}
          <NewVersionForm key={versions.length} documentId={documentId} running={running} nextUploadNumber={versions.length + 1} />
        </Card>
      </div>

      {isV2 && report !== null ? (
        <Card className="mb-8">
          <h2 className="text-lg font-bold">{d.changesTitle}</h2>
          <p className="mt-1 text-sm text-ink-soft">{d.changesBody}</p>
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              { k: d.stable, v: report.summary.unchanged + report.summary.moved },
              { k: d.changedOrNew, v: report.summary.changed + report.summary.added + report.summary.needs_review },
              { k: d.removed, v: report.summary.removed },
              { k: d.procedures, v: procedures.length },
            ].map((x) => (
              <div key={x.k} className="rounded-2xl bg-surface-2 p-4">
                <dt className="text-sm text-ink-soft">{x.k}</dt>
                <dd className="num mt-1 text-3xl font-medium">{x.v}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}

      <h2 className="mb-3 text-lg font-bold">
        {d.procedures} <span className="num text-ink-soft">({procedures.length})</span>
        <span className="ms-3 text-sm font-normal text-ink-soft">{d.clauses}<span className="num">{clauses.length}</span></span>
      </h2>
      {showGenerateAll ? (
        <ConfirmForm
          action={generateAllAction.bind(null, documentId)}
          className="mb-4"
          buttonClassName="min-h-11 cursor-pointer rounded-2xl bg-accent px-5 font-bold text-on-accent hover:bg-accent-strong disabled:cursor-wait disabled:opacity-70"
          label={d.generateAll}
          pendingLabel={d.generatingAll}
          confirmation={d.generateAllQueued}
          disabled={false}
        />
      ) : null}
      <ol className="grid gap-4">
        {procedures.map((p) => {
          const pkg = packages.get(p.id);
          const pkgItems = pkg === undefined ? [] : items.filter((i) => i.packageId === pkg.id);
          const busy = generatingTitles.has(p.title) || running;
          const clauseCount = p.stableIds.filter((sid) => clauseById.has(sid)).length;
          return (
            <li key={p.id} className="rounded-3xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="num text-ink-soft">#{p.ordinal + 1}</span>
                <h3 className="text-lg font-bold">
                  <span dir="auto">{p.title}</span>
                  <TitleTranslation translation={p.titleTranslation} documentLanguage={doc.language} uiLanguage={lang} className="ms-2 text-sm font-normal text-ink-soft" />
                </h3>
                {pkg !== undefined ? (
                  <Pill tone={pkg.status === "ok" ? "brand" : pkg.status === "needs_human" ? "warn" : "neutral"}>
                    {pkg.status === "needs_human" ? <WarnIcon /> : null}
                    {t.labels.packageStatus[pkg.status]}
                  </Pill>
                ) : null}
                {busy ? <Pill tone="accent">{d.generating}</Pill> : null}
                {!busy ? (
                  <ConfirmForm
                    action={generateProcedureAction.bind(null, p.id)}
                    className="ms-auto"
                    buttonClassName={pkg === undefined
                      ? "min-h-11 cursor-pointer rounded-2xl bg-accent px-5 font-bold text-on-accent hover:bg-accent-strong disabled:cursor-wait disabled:opacity-70"
                      : "min-h-11 cursor-pointer rounded-2xl border border-line px-4 text-sm font-semibold text-ink-soft hover:bg-surface-2 hover:text-ink disabled:cursor-wait disabled:opacity-70"}
                    label={pkg === undefined ? d.generate : d.regenerate}
                    pendingLabel={d.generating}
                    confirmation={d.generateQueued}
                    disabled={false}
                  />
                ) : null}
              </div>
              {p.steps.length > 0 ? (
                <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-soft" dir="auto">
                  {p.steps.map((s, i) => <li key={i}><span className="num">{i + 1}.</span> {s}</li>)}
                </ol>
              ) : null}
              {clauseCount > 0 ? (
                <details className="mt-3 rounded-2xl border border-line p-3">
                  <summary className="cursor-pointer text-sm font-semibold text-ink-soft">{d.sourceClauses(clauseCount)}</summary>
                  <div className="mt-2 grid gap-2">
                    {p.stableIds.map((sid) => {
                      const c = clauseById.get(sid);
                      const change = statusOf.get(sid);
                      if (c === undefined) return null;
                      const reasons = (change?.change_reasons ?? []).filter((r) => r !== "location changed");
                      return (
                        <blockquote key={sid} className="rounded-2xl bg-bg p-3">
                          <span className="mb-1 flex flex-wrap gap-2 text-xs text-ink-soft">
                            {c.page !== null ? <span className="num">{t.common.page(c.page)}</span> : null}
                            {isV2 && change !== undefined ? (
                              <Pill tone={change.status === "changed" || change.status === "added" ? "warn" : "neutral"}>{t.labels.clauseStatus[change.status as ClauseStatus]}</Pill>
                            ) : null}
                          </span>
                          <span className="source-quote block" dir="auto">{c.quote}</span>
                          {reasons.length > 0 ? <span className="mt-1 block text-sm text-ember">{reasons.map((r) => reasonLabel(r, t.reasons)).join(" · ")}</span> : null}
                        </blockquote>
                      );
                    })}
                  </div>
                </details>
              ) : null}
              {pkg !== undefined ? (
                <div className="mt-3 grid gap-2">
                  {pkg.skipReason !== null ? <p className="text-sm text-ink-soft" dir="auto">{pkg.skipReason}</p> : null}
                  <div className="flex flex-wrap gap-2">{pkgItems.map((i) => <ItemChip key={i.id} item={i} t={t} />)}</div>
                  {pkg.flags.map((f, i) => (
                    <p key={i} className="flex items-start gap-2 rounded-xl bg-ember-bg p-2 text-sm text-ember">
                      <WarnIcon />
                      <span className="font-semibold" title={f.type}>{flagLabel(t, f.type)}</span>
                      {isKnownFlag(t, f.type) ? null : <code dir="ltr" className="text-xs font-normal text-ink-soft">{f.type}</code>}
                      <span dir="auto">{f.note}</span>
                    </p>
                  ))}
                  {pkg.resourceRequests.map((r, i) => (
                    <p key={i} className="rounded-xl bg-surface-2 p-2 text-sm">
                      <strong>{d.resourceRequest(r.priority)}</strong> <span dir="auto">{r.need}</span> · <span className="text-ink-soft">{d.fallbackUsed}<span dir="auto">{r.fallback_used}</span></span>
                    </p>
                  ))}
                  {pkg.ideas.map((idea, i) => <p key={i} className="text-sm text-ink-soft">{d.idea}<span dir="auto">{idea}</span></p>)}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {feedback.length > 0 ? (
        <section className="mt-8 rounded-3xl border border-line border-t-4 border-t-accent bg-surface p-5" aria-labelledby="next-version-feedback">
          <h2 id="next-version-feedback" className="text-lg font-bold">{t.knowledge.feedback.title}</h2>
          <p className="mb-3 text-sm text-ink-soft">{t.knowledge.feedback.intro}</p>
          <ul className="grid gap-3">
            {feedback.map((f) => (
              <li key={f.answerId} className="rounded-2xl bg-surface-2 p-4">
                <p className="text-xs font-semibold text-ink-soft"><bdi>{procedures.find((p) => p.procedureKey === f.procedureKey)?.title ?? f.procedureKey}</bdi></p>
                <p className="mt-1"><span className="font-semibold">{t.knowledge.feedback.question}: </span><span dir="auto">{f.question}</span></p>
                <p className="mt-1"><span className="font-semibold">{t.knowledge.feedback.answer}: </span><span dir="auto">{f.answer}</span></p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export default async function DocumentPage({ params }: PageProps<"/[lang]/admin/documents/[id]">) {
  const t = await getDict();
  return (
    <Suspense fallback={<Skeleton label={t.admin.doc.loading} />}>
      <DocumentDetail params={params} />
    </Suspense>
  );
}