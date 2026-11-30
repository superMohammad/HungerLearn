import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { AcceptInviteForm } from "@/components/group-forms";
import { ensureLearner } from "@/components/guard";
import { PageHeader, Skeleton } from "@/components/ui";
import { findPersonalInvite } from "@/lib/groups";
import { getDict, getLang } from "@/lib/i18n-server";
import { nameFor } from "@/lib/names";

/** A personal invite, opened from the inbox. Anyone but the invited learner gets the not-found page. */
async function Invite({ params }: { params: PageProps<"/[lang]/learn/invite/[invite]">["params"] }) {
  await connection();
  const learnerId = await ensureLearner();
  const id = z.uuid().safeParse((await params).invite);
  if (!id.success) notFound();
  const [invite, t, lang] = await Promise.all([findPersonalInvite(id.data, learnerId, new Date()), getDict(), getLang()]);
  if (invite === null) notFound();
  const a = t.supervisor.accept;
  return (
    <section className="grid gap-4 rounded-3xl border border-line bg-surface p-6" data-testid="group-invite">
      <p className="text-lg font-semibold" dir="auto">{a.body(nameFor(invite.supervisorName, lang), invite.groupName)}</p>
      {invite.isMember ? <p role="status" className="font-medium text-brand">{a.joined}</p>
        : invite.status === "open" ? <AcceptInviteForm inviteId={invite.inviteId} />
        : <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{a.closed}</p>}
      <Link href="/learn" className="text-sm underline underline-offset-4">{a.back}</Link>
    </section>
  );
}

export default async function InvitePage({ params }: PageProps<"/[lang]/learn/invite/[invite]">) {
  const t = await getDict();
  return (
    <>
      <PageHeader eyebrow={t.supervisor.accept.eyebrow} title={t.supervisor.accept.title}>{t.supervisor.accept.moveNote}</PageHeader>
      <Suspense fallback={<Skeleton label={t.common.loading} />}>
        <Invite params={params} />
      </Suspense>
    </>
  );
}
