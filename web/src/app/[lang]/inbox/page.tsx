import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { markAllReadAction } from "@/app/inbox-actions";
import { TitleTranslation } from "@/components/title-translation";
import { PageHeader, Pill, Skeleton } from "@/components/ui";
import type { Dict } from "@/lib/i18n";
import { getDict, getLang } from "@/lib/i18n-server";
import { listInbox, type InboxMessage } from "@/lib/inbox";
import { inboxLink } from "@/lib/inbox-links";
import { homeFor } from "@/lib/home";
import { getSession } from "@/lib/session";

function messageText(m: InboxMessage, t: Dict): string {
  if (m.payload.kind === "group_invite") {
    if (m.groupName === null) throw new Error(`Inbox message ${m.id} invites into a group that has no name`);
    return t.inbox.groupInvite(m.groupName);
  }
  if (m.payload.kind === "videos_waiting") return t.inbox.videosWaiting(m.documentTitle ?? m.payload.documentId, m.waitingVideos);
  if (m.procedureTitle !== null) return t.inbox.procedureUpdated(m.procedureTitle);
  return t.inbox.documentUpdated(m.documentTitle ?? m.payload.documentId);
}

async function InboxList() {
  await connection();
  const session = await getSession();
  if (session === null) redirect("/signin");
  const [messages, t, lang] = await Promise.all([listInbox(session.accountId), getDict(), getLang()]);
  const when = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  const home = { href: homeFor(session.kind), label: session.kind === "admin" ? t.admin.nav.documents : session.kind === "supervisor" ? t.supervisor.nav.groups : t.learn.backToProcedures };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link href={home.href} className="text-sm underline underline-offset-4">{home.label}</Link>
        {messages.some((m) => !m.read) ? (
          <form action={markAllReadAction}>
            <button type="submit" className="min-h-11 cursor-pointer rounded-2xl border border-line px-4 text-sm font-semibold hover:bg-surface-2">{t.inbox.markAllRead}</button>
          </form>
        ) : null}
      </div>
      {messages.length === 0 ? <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{t.inbox.empty}</p> : null}
      <ul className="grid gap-3" data-testid="inbox-list">
        {messages.map((m) => (
          <li key={m.id} className={`rounded-3xl border p-4 ${m.read ? "border-line bg-surface" : "border-brand bg-surface-2"}`}>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
              {m.read ? null : <Pill tone="brand">{t.inbox.unread}</Pill>}
              <time className="num" dateTime={m.createdAt.toISOString()}>{when.format(m.createdAt)}</time>
            </div>
            <p className="mt-2" dir="auto">{messageText(m, t)}</p>
            {m.documentLanguage !== null ? (
              <TitleTranslation translation={m.procedureTitleTranslation} documentLanguage={m.documentLanguage} uiLanguage={lang} className="mt-1 block text-sm text-ink-soft" />
            ) : null}
            <Link href={inboxLink(m.payload, m.firstWaitingItemId)} className="mt-2 inline-flex min-h-11 items-center text-sm font-bold underline underline-offset-4">{t.inbox.open}</Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export default async function InboxPage() {
  const t = await getDict();
  return (
    <>
      <PageHeader eyebrow={t.inbox.eyebrow} title={t.inbox.title}>{t.inbox.intro}</PageHeader>
      <Suspense fallback={<Skeleton label={t.inbox.loading} />}>
        <InboxList />
      </Suspense>
    </>
  );
}
