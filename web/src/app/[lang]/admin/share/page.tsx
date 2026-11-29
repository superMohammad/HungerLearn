import { connection } from "next/server";
import { Suspense } from "react";
import { revokeShareLinkAction } from "@/app/share-actions";
import { ensureAdmin } from "@/components/guard";
import { PendingButton } from "@/components/session-forms";
import { CreateShareLinkForm } from "@/components/share-forms";
import { PageHeader, Pill, Skeleton } from "@/components/ui";
import { getDict, getLang } from "@/lib/i18n-server";
import { hashPrefix } from "@/lib/share-link-rules";
import { listShareableLessons } from "@/lib/share-links";

async function ShareContent() {
  await connection();
  await ensureAdmin();
  const [t, lang, lessons] = await Promise.all([getDict(), getLang(), listShareableLessons()]);
  const s = t.share;
  const date = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  if (lessons.length === 0) return <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{s.empty}</p>;
  return (
    <ul className="grid gap-4">
      {lessons.map((lesson) => (
        <li key={lesson.itemId} className="grid gap-4 rounded-3xl border border-line bg-surface p-5 lg:grid-cols-[1fr_1fr]">
          <div className="grid content-start gap-3">
            <div>
              <p className="text-xs font-semibold text-ink-soft">{t.labels.roleShort[lesson.role]} · <bdi>{lesson.documentTitle}</bdi></p>
              <h2 className="text-lg font-bold" dir="auto">{lesson.title}</h2>
            </div>
            <CreateShareLinkForm itemId={lesson.itemId} />
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink-soft">{s.links}</h3>
            {lesson.links.length === 0 ? (
              <p className="text-sm text-ink-soft">{s.noLinks}</p>
            ) : (
              <ul className="grid gap-2">
                {lesson.links.map((link) => (
                  <li key={link.tokenHash} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-line p-3 text-sm">
                    <Pill tone={link.state === "active" ? "accent" : "neutral"}>{s.state[link.state]}</Pill>
                    <span className="num text-ink-soft" dir="ltr">{hashPrefix(link.tokenHash)}…</span>
                    <span className="text-ink-soft">{s.expires} <bdi className="num">{date.format(link.expiresAt)}</bdi></span>
                    <span className="num text-ink-soft">{s.views(link.views)}</span>
                    {link.state === "active" ? (
                      <form action={revokeShareLinkAction.bind(null, link.tokenHash)} className="ms-auto">
                        <PendingButton idle={s.revoke} busy={s.revoking} className="min-h-11 cursor-pointer rounded-2xl border border-ember px-4 font-bold text-ember hover:bg-ember-bg disabled:opacity-60" />
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function SharePage() {
  const t = await getDict();
  return (
    <>
      <PageHeader eyebrow={t.share.eyebrow} title={t.share.title}>{t.share.intro}</PageHeader>
      <Suspense fallback={<Skeleton label={t.share.loading} />}>
        <ShareContent />
      </Suspense>
    </>
  );
}
