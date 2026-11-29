import { connection } from "next/server";
import { Suspense } from "react";
import { approvePostAction, hidePostAction, promoteAnswerAction, withdrawPromotionAction } from "@/app/knowledge-actions";
import { ensureAdmin } from "@/components/guard";
import { AnswerForm } from "@/components/knowledge-forms";
import { PendingButton } from "@/components/session-forms";
import { PageHeader, Pill, Skeleton } from "@/components/ui";
import { getDict } from "@/lib/i18n-server";
import { adminKnowledge, type AdminPost } from "@/lib/knowledge";
import type { Dict } from "@/lib/i18n";

const quiet = "min-h-11 cursor-pointer rounded-2xl border border-line px-4 text-sm font-medium hover:border-brand disabled:opacity-60";

function PostCard({ post, t }: { post: AdminPost; t: Dict }) {
  const k = t.knowledge;
  const a = k.admin;
  return (
    <li className="grid gap-3 rounded-3xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pill tone={post.kind === "tip" ? "accent" : "neutral"}>{k.kind[post.kind]}</Pill>
        <span className="text-ink-soft">{a.by(post.authorName)}</span>
        <span className="text-ink-soft">· {t.labels.roleShort[post.audienceRole]} · {post.audienceBranch === null ? a.audienceRole : a.audienceBranch(post.audienceBranch)}</span>
      </div>
      <p className="text-xs text-ink-soft"><bdi>{post.documentTitle}</bdi> · <bdi>{post.procedureTitle ?? post.procedureKey}</bdi></p>
      <p className="whitespace-pre-line text-lg" dir="auto">{post.body}</p>
      {post.answers.map((answer) => (
        <div key={answer.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border-s-4 border-brand bg-surface-2 p-3">
          <p className="whitespace-pre-line" dir="auto">{answer.body}</p>
          <div className="flex flex-wrap items-center gap-2">
            {answer.promoted ? (
              <>
                <Pill tone="brand">{a.promoted}</Pill>
                <form action={withdrawPromotionAction.bind(null, answer.id)}>
                  <PendingButton idle={a.withdraw} busy={a.promoting} className={quiet} />
                </form>
              </>
            ) : (
              <form action={promoteAnswerAction.bind(null, answer.id)}>
                <PendingButton idle={a.promote} busy={a.promoting} className={quiet} />
              </form>
            )}
            <form action={hidePostAction.bind(null, answer.id)}>
              <PendingButton idle={a.hideAnswer} busy={a.hiding} className={quiet} />
            </form>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {post.status === "pending" ? (
          <form action={approvePostAction.bind(null, post.id)}>
            <PendingButton idle={a.approve} busy={a.approving} className="min-h-11 cursor-pointer rounded-2xl bg-accent px-5 font-bold text-on-accent hover:bg-accent-strong disabled:opacity-60" />
          </form>
        ) : null}
        <form action={hidePostAction.bind(null, post.id)}>
          <PendingButton idle={a.hide} busy={a.hiding} className="min-h-11 cursor-pointer rounded-2xl border border-ember px-4 font-bold text-ember hover:bg-ember-bg disabled:opacity-60" />
        </form>
      </div>
      {post.status === "visible" && post.kind === "question" ? <AnswerForm questionId={post.id} /> : null}
    </li>
  );
}

async function KnowledgeContent() {
  await connection();
  await ensureAdmin();
  const [t, posts] = await Promise.all([getDict(), adminKnowledge()]);
  const a = t.knowledge.admin;
  if (posts.length === 0) return <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{a.empty}</p>;
  const pending = posts.filter((p) => p.status === "pending");
  const visible = posts.filter((p) => p.status === "visible");
  return (
    <div className="grid gap-8">
      {[{ title: a.pending, list: pending, id: "kb-pending" }, { title: a.published, list: visible, id: "kb-visible" }].map((group) => (
        <section key={group.id} aria-labelledby={group.id}>
          <h2 id={group.id} className="mb-3 text-lg font-bold">{group.title} <span className="num text-sm font-normal text-ink-soft">{group.list.length}</span></h2>
          {group.list.length === 0 ? <p className="text-sm text-ink-soft">{a.empty}</p> : (
            <ul className="grid gap-3">{group.list.map((p) => <PostCard key={p.id} post={p} t={t} />)}</ul>
          )}
        </section>
      ))}
    </div>
  );
}

export default async function KnowledgePage() {
  const t = await getDict();
  const a = t.knowledge.admin;
  return (
    <>
      <PageHeader eyebrow={a.eyebrow} title={a.title}>{a.intro}</PageHeader>
      <Suspense fallback={<Skeleton label={a.loading} />}>
        <KnowledgeContent />
      </Suspense>
    </>
  );
}
