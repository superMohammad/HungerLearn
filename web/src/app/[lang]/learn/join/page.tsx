import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ensureLearner } from "@/components/guard";
import { JoinSessionForm } from "@/components/session-forms";
import { Skeleton } from "@/components/ui";
import { getDict } from "@/lib/i18n-server";
import { learnerProgress } from "@/lib/learning";
import { learnerOpenSessions } from "@/lib/live-sessions";
import { getLearner } from "@/lib/repo";

/**
 * Live sessions for a learner: join with a code and see the sessions joined. Not linked from any menu while
 * meeting links replace live sessions (plan 1.8); kept reachable by URL until that change removes it.
 */
async function LiveSessions() {
  await connection();
  const learnerId = await ensureLearner();
  const [learner, t] = await Promise.all([getLearner(learnerId), getDict()]);
  const [progress, sessions] = await Promise.all([learnerProgress(learner), learnerOpenSessions(learnerId)]);
  return (
    <>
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
      <Link href="/learn" className="text-sm underline underline-offset-4">{t.learn.backToProcedures}</Link>
    </>
  );
}

export default async function LearnJoinPage() {
  const t = await getDict();
  return (
    <Suspense fallback={<Skeleton label={t.learn.loadingScreen} />}>
      <LiveSessions />
    </Suspense>
  );
}
