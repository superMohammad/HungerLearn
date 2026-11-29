import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { closeSessionAction } from "@/app/session-actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { ensureAdmin } from "@/components/guard";
import { PendingButton } from "@/components/session-forms";
import { CheckIcon, PageHeader, Pill, Skeleton, WarnIcon } from "@/components/ui";
import { getDict, getLang } from "@/lib/i18n-server";
import type { Board } from "@/lib/live-session-rules";
import { findTrainingSession, sessionBoard } from "@/lib/live-sessions";
import { nameFor } from "@/lib/names";
import { getDocument, listProcedures } from "@/lib/repo";

async function SessionDetail({ params }: { params: PageProps<"/[lang]/admin/sessions/[id]">["params"] }) {
  const { id } = await params;
  await connection();
  await ensureAdmin();
  const [t, lang, session] = await Promise.all([getDict(), getLang(), findTrainingSession(id)]);
  if (session === null) notFound();
  const s = t.sessions;
  const doc = await getDocument(session.documentId);
  const titles = new Map(
    doc.currentVersionId === null ? [] : (await listProcedures(doc.documentId, doc.currentVersionId)).map((p) => [p.procedureKey, p.title]),
  );
  const open = session.status === "open";
  // An open session shows the live board; a closed one shows the board frozen when it closed.
  const board: Board | null = open ? await sessionBoard(session) : session.snapshot;
  if (board === null) throw new Error(`Closed training session ${session.id} has no snapshot (the CHECK in migration 007 forbids this)`);
  const close = closeSessionAction.bind(null, session.id);
  return (
    <>
      <AutoRefresh active={open} intervalMs={5000} />
      <PageHeader eyebrow={`${s.status[session.status]} · ${doc.title}`} title={session.title}>
        <Link href="/admin/sessions" className="text-sm underline underline-offset-4">{s.back}</Link>
      </PageHeader>
      {open ? (
        <section className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-line border-t-4 border-t-accent bg-surface p-6">
          <div>
            <p className="text-sm text-ink-soft">{s.joinCode}</p>
            <p className="num text-5xl font-bold tracking-[0.25em] text-brand" dir="ltr">{session.joinCode}</p>
            <p className="mt-1 text-sm text-ink-soft">{s.shareCode}</p>
          </div>
          <form action={close}>
            <PendingButton idle={s.close} busy={s.closing} className="min-h-11 cursor-pointer rounded-2xl border border-ember px-5 font-bold text-ember hover:bg-ember-bg disabled:opacity-60" />
          </form>
        </section>
      ) : (
        <p className="mb-6 rounded-2xl bg-surface-2 p-4 text-sm">{s.closedNote}</p>
      )}
      <h2 className="mb-3 text-lg font-bold">
        {s.board} <span className="num text-sm font-normal text-ink-soft">{s.members(board.totals.members)} · {s.masteredOf(board.totals.mastered, board.totals.cells)}</span>
      </h2>
      {board.rows.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{s.noMembers}</p>
      ) : (
        <div className="overflow-x-auto rounded-3xl border border-line bg-surface">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-ink-soft">
                <th className="p-3 text-start font-medium">{s.learner}</th>
                {session.procedureKeys.map((k) => <th key={k} className="p-3 text-start font-medium"><span dir="auto">{titles.get(k) ?? s.removedProcedure}</span></th>)}
                <th className="p-3 text-start font-medium">{s.passed}</th>
              </tr>
            </thead>
            <tbody>
              {board.rows.map((r) => (
                <tr key={r.learnerId} className="border-b border-line last:border-0">
                  <td className="p-3 font-medium"><span dir="auto">{nameFor(r.name, lang)}</span></td>
                  {r.cells.map((c) => (
                    <td key={c.procedureKey} className="p-3">
                      <Pill tone={c.state === "mastered" ? "brand" : c.state === "needs_refresh" ? "warn" : "neutral"}>
                        {c.state === "mastered" ? <CheckIcon /> : null}
                        {t.labels.mastery[c.state]}
                      </Pill>
                      {c.confidentWrong > 0 ? (
                        <span className="mt-1 flex items-center gap-1 text-xs text-ember"><WarnIcon />{s.confidentWrong} <span className="num">{c.confidentWrong}</span></span>
                      ) : null}
                    </td>
                  ))}
                  <td className="num p-3">{r.mastered}/{r.cells.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default async function SessionPage({ params }: PageProps<"/[lang]/admin/sessions/[id]">) {
  const t = await getDict();
  return (
    <Suspense fallback={<Skeleton label={t.sessions.loading} />}>
      <SessionDetail params={params} />
    </Suspense>
  );
}
