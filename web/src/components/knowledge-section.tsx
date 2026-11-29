import { KnowledgePostForm } from "@/components/knowledge-forms";
import { Pill } from "@/components/ui";
import type { Dict } from "@/lib/i18n";
import type { LearnerKnowledge } from "@/lib/knowledge";

/**
 * The learner's team questions and tips on one procedure. Bodies are plain React text with dir="auto": no HTML
 * or Markdown is ever rendered, and learners never see who wrote a post.
 */
export function KnowledgeSection({ knowledge, documentId, procedureKey, t }: { knowledge: LearnerKnowledge; documentId: string; procedureKey: string; t: Dict }) {
  const k = t.knowledge;
  return (
    <section className="mt-10 grid gap-4 rounded-3xl border border-line bg-surface p-5" aria-labelledby="team-knowledge">
      <div>
        <h2 id="team-knowledge" className="text-lg font-bold">{k.title}</h2>
        <p className="text-sm text-ink-soft">{k.intro}</p>
      </div>
      {knowledge.threads.length === 0 ? <p className="text-sm text-ink-soft">{k.empty}</p> : (
        <ul className="grid gap-3">
          {knowledge.threads.map((thread) => (
            <li key={thread.id} className="rounded-2xl border border-line bg-bg p-4">
              <span className="flex flex-wrap items-center gap-2">
                <Pill tone={thread.kind === "tip" ? "accent" : "neutral"}>{k.kind[thread.kind]}</Pill>
                {thread.branchOnly ? <Pill tone="neutral">{k.branchBadge}</Pill> : null}
              </span>
              <p className="mt-2 whitespace-pre-line" dir="auto">{thread.body}</p>
              {thread.answers.map((a) => (
                <div key={a.id} className="mt-3 rounded-xl border-s-4 border-brand bg-surface-2 p-3">
                  <p className="text-xs font-semibold text-ink-soft">{k.trainerAnswer}</p>
                  <p className="whitespace-pre-line" dir="auto">{a.body}</p>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      {knowledge.myPending.length > 0 ? (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-ink-soft">{k.pendingTitle}</h3>
          <ul className="grid gap-2">
            {knowledge.myPending.map((p) => (
              <li key={p.id} className="rounded-2xl border border-dashed border-line p-3 text-sm">
                <Pill tone="neutral">{k.kind[p.kind]}</Pill> <span className="whitespace-pre-line" dir="auto">{p.body}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <KnowledgePostForm documentId={documentId} procedureKey={procedureKey} />
    </section>
  );
}
