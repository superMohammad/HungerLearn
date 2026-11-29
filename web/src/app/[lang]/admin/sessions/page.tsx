import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ensureAdmin } from "@/components/guard";
import { CreateSessionForm } from "@/components/session-forms";
import { Card, PageHeader, Pill, Skeleton } from "@/components/ui";
import { getDict } from "@/lib/i18n-server";
import { listTrainingSessions, sessionDocuments } from "@/lib/live-sessions";

async function SessionsContent() {
  await connection();
  await ensureAdmin();
  const [t, sessions, documents] = await Promise.all([getDict(), listTrainingSessions(), sessionDocuments()]);
  const s = t.sessions;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_380px]">
      {sessions.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{s.empty}</p>
      ) : (
        <ul className="grid gap-3">
          {sessions.map((x) => (
            <li key={x.id}>
              <Link href={`/admin/sessions/${x.id}`} className="block rounded-3xl border border-line bg-surface p-5 hover:border-brand">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-lg font-bold" dir="auto">{x.title}</span>
                  <Pill tone={x.status === "open" ? "accent" : "neutral"}>{s.status[x.status]}</Pill>
                  {x.status === "open" ? <span className="num text-sm text-ink-soft" dir="ltr">{x.joinCode}</span> : null}
                </span>
                <span className="mt-1 block text-sm text-ink-soft"><span dir="auto">{x.documentTitle}</span> · {s.members(x.members)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Card className="">
        <h2 className="mb-4 text-lg font-bold">{s.createTitle}</h2>
        <CreateSessionForm documents={documents} />
      </Card>
    </div>
  );
}

export default async function SessionsPage() {
  const t = await getDict();
  return (
    <>
      <PageHeader eyebrow={t.sessions.eyebrow} title={t.sessions.title}>{t.sessions.intro}</PageHeader>
      <Suspense fallback={<Skeleton label={t.sessions.loading} />}>
        <SessionsContent />
      </Suspense>
    </>
  );
}
