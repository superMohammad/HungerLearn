import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { approveAction, rejectPackageAction, rerenderVideoAction } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { ConfirmForm } from "@/components/confirm-form";
import { ensureAdmin } from "@/components/guard";
import { ApprovePackageForm, EditQuestionForm, OverrideApproveForm, RejectForm, ReviewForm } from "@/components/review-forms";
import { CheckIcon, NumText, PageHeader, Pill, Skeleton, WarnIcon } from "@/components/ui";
import { citedClauses } from "@/lib/carry-over";
import { listClauses } from "@/lib/docproc";
import { canPublishWithFlags } from "@/lib/publication-rules";
import { getItem, getLessonVideo, getPackage, listDocuments, listItemEvents, listReviewQueue } from "@/lib/repo";
import { filterReviewQueue, isReviewFilter, type ReviewFilter } from "@/lib/review-queue";
import { actorLabel, type Dict } from "@/lib/i18n";
import { getDict, getLang } from "@/lib/i18n-server";
import type { Clause, HlDocument, LessonItem, LessonVideo, QuestionItem, Shot, TrainingItem } from "@/lib/types";
import { uploadNumber } from "@/lib/uploads";
import { flagLabel, isKnownFlag } from "@/lib/user-messages";

const PAGE_SIZE = 30;

function itemTitle(item: TrainingItem): string {
  return item.kind === "lesson" ? item.payload.title : item.payload.prompt;
}

/** A review URL that keeps the current tab, document and selected item; `limit` null resets pagination. */
function reviewHref(filter: ReviewFilter, doc: string | null, selected: string | null, limit: number | null): string {
  const params = new URLSearchParams();
  params.set("filter", filter);
  if (doc !== null) params.set("doc", doc);
  if (selected !== null) params.set("item", selected);
  if (limit !== null) params.set("limit", String(limit));
  return `/admin/review?${params.toString()}`;
}

function QueueControls({ filter, doc, selected, documents, t }: { filter: ReviewFilter; doc: string | null; selected: string | null; documents: HlDocument[]; t: Dict }) {
  const r = t.admin.review;
  const tabs: { value: ReviewFilter; label: string }[] = [
    { value: "attention", label: r.needsAttention },
    { value: "ready", label: r.readyToApprove },
    { value: "all", label: t.common.all },
  ];
  return (
    <div className="grid gap-3">
      <nav className="flex flex-wrap gap-2" aria-label={r.filterAria}>
        {tabs.map((tab) => (
          <Link
            key={tab.value}
            href={reviewHref(tab.value, doc, selected, null)}
            aria-current={filter === tab.value ? "page" : undefined}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${filter === tab.value ? "bg-accent text-on-accent" : "border border-line bg-surface text-ink-soft hover:border-brand"}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <form className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="filter" value={filter} />
        {selected !== null ? <input type="hidden" name="item" value={selected} /> : null}
        <label className="text-sm font-medium">
          {r.docFilter}
          <select name="doc" defaultValue={doc ?? ""} className="mt-1 min-h-11 rounded-xl border border-line bg-bg px-3">
            <option value="">{t.common.all}</option>
            {documents.map((d) => <option key={d.documentId} value={d.documentId} dir="auto">{d.title}</option>)}
          </select>
        </label>
        <button type="submit" className="min-h-11 cursor-pointer rounded-xl border border-brand px-4 font-bold text-brand hover:bg-surface-2">{r.applyFilter}</button>
      </form>
    </div>
  );
}

function Queue({ items, selected, filter, doc, limit, t }: { items: TrainingItem[]; selected: string | null; filter: ReviewFilter; doc: string | null; limit: number; t: Dict }) {
  if (items.length === 0) {
    const r = t.admin.review;
    const emptyText = filter === "attention" ? r.emptyAttention : filter === "ready" ? r.emptyReady : r.empty;
    return <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{emptyText}</p>;
  }
  return (
    <ul className="grid gap-2" aria-label={t.admin.review.queueAria}>
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={reviewHref(filter, doc, item.id, limit)}
            aria-current={item.id === selected ? "true" : undefined}
            className={`block rounded-2xl border p-4 transition-colors ${item.id === selected ? "border-brand bg-surface-2" : "border-line bg-surface hover:border-brand"}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {item.flags.length > 0 ? <Pill tone="warn"><WarnIcon />{t.admin.review.needsAttention}</Pill> : null}
              <Pill tone={item.status === "approved" ? "brand" : "neutral"}>{t.labels.status[item.status]}</Pill>
              <span className="text-xs text-ink-soft">
                {t.labels.kind[item.kind]}
                {item.kind !== "lesson" ? ` · ${t.labels.format[item.payload.format]}` : ""}
              </span>
            </div>
            <p className="mt-2 line-clamp-2 font-medium" dir="auto">{itemTitle(item)}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function QueueFooter({ shown, total, filter, doc, selected, limit, t }: { shown: number; total: number; filter: ReviewFilter; doc: string | null; selected: string | null; limit: number; t: Dict }) {
  const r = t.admin.review;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-soft">
      <span><NumText text={r.showingCount(shown, total)} /></span>
      {shown < total ? <Link href={reviewHref(filter, doc, selected, limit + PAGE_SIZE)} className="font-semibold text-brand hover:underline">{r.showMore}</Link> : null}
    </div>
  );
}

function QuestionBody({ item, t }: { item: QuestionItem; t: Dict }) {
  const q = item.payload;
  const r = t.admin.review;
  return (
    <div className="grid gap-3">
      <p className="text-sm text-ink-soft">{t.labels.format[q.format]}{q.time_limit_seconds !== null ? ` · ${t.common.seconds(q.time_limit_seconds)}` : ""}</p>
      <div className="grid gap-3">
      {q.scene !== null ? <p className="rounded-2xl bg-surface-2 p-4" dir="auto">{q.scene}</p> : null}
      <p className="font-semibold" dir="auto">{q.prompt}</p>
      {q.options.length > 0 ? (
        <ol className="grid gap-2">
          {q.options.map((o, i) => (
            <li key={i} className={`rounded-xl border p-3 ${o.correct ? "border-brand bg-surface-2 font-medium" : "border-line"}`}>
              <span className="flex items-start gap-2">{o.correct ? <span className="mt-1 text-brand"><CheckIcon /></span> : null}<span dir="auto">{o.text}</span></span>
              {o.misconception !== null ? <span className="mt-1 block text-xs text-ink-soft">{r.misconception}<span dir="auto">{o.misconception}</span></span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      {q.correct_order.length > 0 ? <ol className="grid list-decimal gap-1 ps-5" dir="auto">{q.correct_order.map((s, i) => <li key={i}>{s}</li>)}</ol> : null}
      </div>
      <p className="text-sm text-ink-soft">{r.feedback}<span dir="auto">{q.feedback}</span></p>
    </div>
  );
}

/** The video shot specs, shown inside the panel's collapsed Details. */
function ShotList({ shots, generatedShots, t }: { shots: Shot[]; generatedShots: readonly number[]; t: Dict }) {
  const r = t.admin.review;
  return (
    <ol className="grid gap-2">
      {shots.map((s, i) => (
        <li key={i} className="rounded-2xl bg-surface-2 p-3 text-sm">
          <p className="font-bold">{r.shot} <span className="num">{i + 1}</span> · <span className="num">{t.common.seconds(s.seconds)}</span> · {s.clip_id ?? r.slide}
            {generatedShots.includes(i) ? <> <Pill tone="warn">{r.generatedShot}</Pill></> : null}</p>
          <p className="mt-1">{r.onScreen}<span dir="auto">{s.on_screen_text}</span></p>
          {s.narration !== null ? <p className="mt-1 text-ink-soft">{r.narration}<span dir="auto">{s.narration}</span></p> : null}
          <p className="mt-1 text-xs text-ink-soft">{r.mustShow}<span dir="auto">{s.must_show.join(r.listSep) || "—"}</span> · {r.mustNotShow}<span dir="auto">{s.must_not_show.join(r.listSep) || "—"}</span></p>
        </li>
      ))}
    </ol>
  );
}

function LessonBody({ item, video, t }: { item: LessonItem; video: LessonVideo | null; t: Dict }) {
  const r = t.admin.review;
  const busy = video !== null && (video.status === "queued" || video.status === "rendering");
  // Renders run in an in-process queue; one idle for an hour was lost (e.g. a server restart).
  const stale = busy && video !== null && video.secondsSinceUpdate > 60 * 60;
  return (
    <div className="grid gap-3">
      <AutoRefresh active={busy} intervalMs={5000} />
      <h4 className="text-xl font-bold" dir="auto">{item.payload.title}</h4>
      <ol className="grid list-decimal gap-1 ps-5" dir="auto">{item.payload.key_points.map((k, i) => <li key={i}>{k.text}</li>)}</ol>
      <h5 className="mt-2 text-sm font-semibold text-ink-soft">{r.video} · {video !== null ? t.labels.video[video.status] : r.noVideo}</h5>
      {video !== null && video.status === "ready" ? <video controls preload="metadata" className="max-h-[70vh] w-full rounded-2xl border border-line bg-black" src={`/api/media/${video.itemId}`} /> : null}
      {video !== null && video.status === "ready" && video.generatedShots.length > 0 ? (
        <p className="flex items-start gap-2 rounded-2xl bg-ember-bg p-3 text-sm text-ember"><WarnIcon />{r.generatedNote}</p>
      ) : null}
      {video !== null && video.status === "failed" ? (
        <div className="rounded-xl bg-ember-bg p-3 text-sm text-ember">
          <p>{t.errors.video}</p>
          <details className="mt-1">
            <summary className="cursor-pointer text-xs">{t.errors.technical}</summary>
            <code className="mt-1 block overflow-x-auto whitespace-pre-wrap text-xs" dir="ltr">{video.error.slice(0, 800)}</code>
          </details>
        </div>
      ) : null}
      {video !== null && video.status === "waiting" && video.waitReason !== null ? (
        <div className="rounded-2xl bg-surface-2 p-3 text-sm" data-testid="video-waiting">
          <Pill tone="neutral">{t.labels.video.waiting}</Pill>
          <p className="mt-2">{video.waitReason === "clips_missing" ? r.waitingClips(video.missingClips.join(r.listSep)) : r.waitingVisuals}</p>
        </div>
      ) : null}
      {busy ? <p className="animate-pulse rounded-2xl bg-surface-2 p-4 text-center text-ink-soft">{r.rendering}</p> : null}
      {video !== null && (video.status === "failed" || video.status === "waiting" || stale) ? (
        <ConfirmForm
          action={rerenderVideoAction.bind(null, item.id)}
          className=""
          buttonClassName="min-h-11 cursor-pointer rounded-2xl border border-brand px-5 font-bold text-brand hover:bg-surface-2 disabled:cursor-wait disabled:opacity-70"
          label={r.rerender}
          pendingLabel={r.rerendering}
          confirmation={r.videoQueued}
          disabled={false}
        />
      ) : null}
    </div>
  );
}

function SourceClauses({ item, clauses, t }: { item: TrainingItem; clauses: Clause[]; t: Dict }) {
  const cited = citedClauses(item, clauses);
  return (
    <div className="grid gap-3">
      {cited.map((c) => (
        <figure key={c.recordId} className="rounded-2xl border border-line bg-bg p-4">
          <figcaption className="mb-1 flex flex-wrap gap-2 text-xs text-ink-soft">
            {c.page !== null ? <span className="num">{t.common.page(c.page)}</span> : null}
          </figcaption>
          <blockquote className="source-quote" dir="auto">{c.quote}</blockquote>
        </figure>
      ))}
      {cited.length === 0 ? <p className="text-sm text-ember">{t.admin.review.clauseMissing}</p> : null}
    </div>
  );
}

async function Panel({ itemId, t }: { itemId: string; t: Dict }) {
  const r = t.admin.review;
  const lang = await getLang();
  // Audit times in the UI locale and the app's time zone; Gregorian with Latin digits, like the rest of the UI.
  const timeFormat = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en", {
    timeZone: "Asia/Riyadh", calendar: "gregory", numberingSystem: "latn", dateStyle: "medium", timeStyle: "medium",
  });
  const item = await getItem(itemId);
  const [clauses, events, pkg] = await Promise.all([listClauses(item.documentId, item.versionId), listItemEvents(item.id), getPackage(item.packageId)]);
  const reviewable = item.status === "draft" || item.status === "verified" || item.status === "approved";
  const blocked = !canPublishWithFlags(item.flags);
  const approve = approveAction.bind(null, item.id);
  const reject = rejectPackageAction.bind(null, item.packageId);
  const shots = item.kind === "lesson" ? (item.payload.video?.shots ?? []) : [];
  const video = item.kind === "lesson" ? await getLessonVideo(item.id) : null;
  const generatedShots = video !== null && video.status === "ready" ? video.generatedShots : [];

  return (
    <article className="panel-enter rounded-3xl border border-line bg-surface p-6" aria-label={r.panelAria}>
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="neutral">{t.labels.kind[item.kind]}</Pill>
        <Pill tone={item.status === "published" ? "brand" : "neutral"}>{t.labels.status[item.status]}</Pill>
        {item.flags.map((f) => (
          <Pill key={f} tone="warn">
            <WarnIcon />
            <span title={f}>{flagLabel(t, f)}</span>
            {isKnownFlag(t, f) ? null : <code dir="ltr" className="font-normal opacity-75">{f}</code>}
          </Pill>
        ))}
      </div>
      {pkg.flags.map((f, i) => (
        <p key={i} className="mt-2 flex items-start gap-2 rounded-xl bg-ember-bg p-2 text-sm text-ember">
          <span className="font-semibold" title={f.type}>{flagLabel(t, f.type)}</span>
          {isKnownFlag(t, f.type) ? null : <code dir="ltr" className="text-xs font-normal text-ink-soft">{f.type}</code>}
          <span dir="auto">{f.note}</span>
        </p>
      ))}

      <div className="mt-5 grid gap-6 xl:grid-cols-2">
        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink-soft">{r.generated}</h3>
          {item.kind === "lesson" ? <LessonBody item={item} video={video} t={t} /> : <QuestionBody item={item} t={t} />}
          <p className="mt-3 text-xs text-ink-soft">{r.citedQuote}<q className="source-quote" dir="auto">{item.quote}</q></p>
        </section>
        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink-soft">{r.source}</h3>
          <SourceClauses item={item} clauses={clauses} t={t} />
        </section>
      </div>

      {reviewable ? (
        <section className="mt-6 grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {item.status !== "approved" ? (
              blocked ? (
                <div className="grid gap-2">
                  <p className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{r.blocked}</p>
                  <OverrideApproveForm itemId={item.id} />
                </div>
              ) : (
                <ReviewForm action={approve} className=""><button type="submit" className="min-h-12 w-full cursor-pointer rounded-2xl bg-accent text-lg font-bold text-on-accent hover:bg-accent-strong">{r.approve}</button></ReviewForm>
              )
            ) : <p className="rounded-2xl bg-surface-2 p-3 text-center text-sm">{r.approvedNote}</p>}
            <ApprovePackageForm packageId={item.packageId} />
          </div>
          {item.kind !== "lesson" ? <EditQuestionForm item={item} /> : null}
          <RejectForm action={reject} />
        </section>
      ) : null}

      <details className="mt-6 rounded-2xl border border-line p-4">
        <summary className="cursor-pointer font-semibold">{r.details}</summary>
        <div className="mt-3 grid gap-4">
          {item.judgeReason !== "" ? <p className="text-sm text-ink-soft">{r.judgeNote}<span dir="auto">{item.judgeReason}</span></p> : null}
          {shots.length > 0 ? <ShotList shots={shots} generatedShots={generatedShots} t={t} /> : null}
          <section>
            <h3 className="mb-2 text-sm font-semibold text-ink-soft">{r.audit}</h3>
            <ol className="grid gap-1 text-sm">
              {events.map((e, i) => (
                <li key={i} className="flex flex-wrap gap-x-3 text-ink-soft">
                  <span><NumText text={timeFormat.format(e.createdAt)} /></span>
                  <span className="text-ink"><bdi>{actorLabel(e.actor, r.actor)}</bdi></span>
                  <span>{r.action[e.action]}</span>
                  <span>{e.fromStatus === null ? r.noStatus : t.labels.status[e.fromStatus]} {t.reasons.arrow} {t.labels.status[e.toStatus]}</span>
                  <span><NumText text={t.common.upload(uploadNumber(e.versionId))} /></span>
                  {e.note !== "" ? <span dir="auto">{e.note}</span> : null}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </details>
    </article>
  );
}

async function ReviewContent({ searchParams }: { searchParams: PageProps<"/[lang]/admin/review">["searchParams"] }) {
  await connection();
  await ensureAdmin();
  const t = await getDict();
  const params = await searchParams;
  const selected = typeof params.item === "string" ? params.item : null;
  const filterParam = typeof params.filter === "string" ? params.filter : "";
  const filter: ReviewFilter = isReviewFilter(filterParam) ? filterParam : "attention";
  const doc = typeof params.doc === "string" && params.doc !== "" ? params.doc : null;
  const limitParam = typeof params.limit === "string" ? Number.parseInt(params.limit, 10) : Number.NaN;
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? limitParam : PAGE_SIZE;
  const [allItems, documents] = await Promise.all([listReviewQueue(), listDocuments()]);
  const filtered = filterReviewQueue(allItems, filter, doc);
  const visible = filtered.slice(0, limit);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(280px,380px)_1fr]">
      <div className="grid content-start gap-3">
        <QueueControls filter={filter} doc={doc} selected={selected} documents={documents} t={t} />
        <Queue items={visible} selected={selected} filter={filter} doc={doc} limit={limit} t={t} />
        <QueueFooter shown={visible.length} total={filtered.length} filter={filter} doc={doc} selected={selected} limit={limit} t={t} />
      </div>
      {selected !== null ? <Panel key={selected} itemId={selected} t={t} /> : (
        <p className="hidden rounded-3xl border border-dashed border-line p-10 text-center text-ink-soft lg:block">{t.admin.review.pick}</p>
      )}
    </div>
  );
}

export default async function ReviewPage({ searchParams }: PageProps<"/[lang]/admin/review">) {
  const t = await getDict();
  const r = t.admin.review;
  return (
    <>
      <PageHeader eyebrow={r.eyebrow} title={r.title}>
        {r.intro}
      </PageHeader>
      <Suspense fallback={<Skeleton label={r.loading} />}>
        <ReviewContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}