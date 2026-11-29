import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Logo, Skeleton } from "@/components/ui";
import { getDict, getLang } from "@/lib/i18n-server";
import { openSharedLesson } from "@/lib/share-links";

/**
 * A lesson shared by link (W7 part 2). Public: no account, no app navigation, no learner data. It renders the
 * lesson only (title, video, key points, the cited source text). An unknown, expired or revoked token, or a
 * lesson that is no longer published, shows the same not-found page. proxy.ts adds no-store, no-referrer and
 * noindex headers to every /s/ response.
 */
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

async function SharedLessonView({ params }: { params: PageProps<"/[lang]/s/[token]">["params"] }) {
  await connection();
  const { token } = await params;
  const [t, lang, lesson] = await Promise.all([getDict(), getLang(), openSharedLesson(token)]);
  if (lesson === null) notFound();
  const p = t.share.page;
  const date = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB", { dateStyle: "long" });
  const portrait = lesson.role === "courier";
  return (
    <article className="grid gap-5">
      <p className="text-xs font-semibold tracking-wide text-ink-soft">{p.eyebrow}</p>
      <section className="rounded-3xl border border-line border-t-4 border-t-accent bg-surface p-5" dir="auto" lang={lesson.documentLanguage}>
        <h1 className="text-2xl font-bold">{lesson.payload.title}</h1>
        <ul className="mt-4 grid gap-2">
          {lesson.payload.key_points.map((k, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="num mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-on-accent">{i + 1}</span>
              <span>{k.text}</span>
            </li>
          ))}
        </ul>
      </section>
      {lesson.hasVideo ? (
        <video
          controls
          playsInline
          preload="metadata"
          src={`/api/share/${token}/video`}
          aria-label={p.video}
          className={`w-full rounded-3xl border border-line bg-black ${portrait ? "mx-auto aspect-[9/16] max-h-[70vh] w-auto" : "aspect-video"}`}
        />
      ) : null}
      <figure className="rounded-3xl bg-surface-2 p-5">
        <figcaption className="mb-2 text-sm font-semibold text-ink-soft">{p.fromProcedure}</figcaption>
        <blockquote className="font-serif leading-loose" dir="auto" lang={lesson.documentLanguage}>{lesson.quote}</blockquote>
      </figure>
      <p className="text-sm text-ink-soft">{p.expires(date.format(lesson.expiresAt))}</p>
    </article>
  );
}

export default async function SharedLessonPage({ params }: PageProps<"/[lang]/s/[token]">) {
  const t = await getDict();
  return (
    <main className="mx-auto grid max-w-2xl gap-6 px-4 py-8">
      <Logo size="sm" />
      <Suspense fallback={<Skeleton label={t.share.loading} />}>
        <SharedLessonView params={params} />
      </Suspense>
    </main>
  );
}
