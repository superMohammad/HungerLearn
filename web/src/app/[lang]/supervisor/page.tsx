import { connection } from "next/server";
import { Suspense } from "react";
import { CreateGroupForm, LinkInviteForm, PersonalInviteForm } from "@/components/group-forms";
import { ensureSupervisor } from "@/components/guard";
import { Card, PageHeader, Pill, Skeleton } from "@/components/ui";
import { listGroups, type SupervisorGroup } from "@/lib/groups";
import { branchName, type Dict } from "@/lib/i18n";
import { getDict, getLang } from "@/lib/i18n-server";
import { nameFor } from "@/lib/names";
import type { Language } from "@/lib/types";

function GroupCard({ group, t, lang }: { group: SupervisorGroup; t: Dict; lang: Language }) {
  const s = t.supervisor;
  const date = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB", { dateStyle: "medium" });
  return (
    <Card className="grid gap-5">
      <div>
        <h2 className="text-xl font-bold" dir="auto">{group.name}</h2>
        <p className="mt-1 text-sm text-ink-soft">{t.labels.roleShort[group.role]} · {branchName(t, group.branch)}</p>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">{s.members} <span className="num text-ink-soft">({group.members.length})</span></h3>
        {group.members.length === 0 ? <p className="text-sm text-ink-soft">{s.noMembers}</p> : (
          <ul className="flex flex-wrap gap-2" data-testid="group-members">
            {group.members.map((m) => <li key={m.learnerId} className="rounded-full border border-line px-3 py-1 text-sm" dir="auto">{nameFor(m.name, lang)}</li>)}
          </ul>
        )}
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <section>
          <h3 className="mb-2 font-semibold">{s.linkTitle}</h3>
          <LinkInviteForm groupId={group.groupId} />
        </section>
        <section>
          <h3 className="mb-2 font-semibold">{s.personalTitle}</h3>
          <PersonalInviteForm groupId={group.groupId} />
        </section>
      </div>
      {group.invites.length === 0 ? null : (
        <div>
          <h3 className="mb-2 font-semibold">{s.invites}</h3>
          <ul className="grid gap-2 text-sm">
            {group.invites.map((i) => (
              <li key={i.inviteId} className="flex flex-wrap items-center gap-2">
                <Pill tone={i.status === "open" ? "brand" : "neutral"}>{s.inviteStatus[i.status]}</Pill>
                <span dir="auto">{i.personalFor === null ? s.linkUses(i.uses, i.maxUses) : s.personalFor(nameFor(i.personalFor, lang))}</span>
                <span className="text-ink-soft">{s.expires(date.format(i.expiresAt))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

async function Groups() {
  await connection();
  const supervisorAccountId = await ensureSupervisor();
  const [groups, t, lang] = await Promise.all([listGroups(supervisorAccountId, new Date()), getDict(), getLang()]);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_360px]">
      <div className="grid gap-6" data-testid="supervisor-groups">
        {groups.length === 0 ? <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{t.supervisor.noGroups}</p> : null}
        {groups.map((g) => <GroupCard key={g.groupId} group={g} t={t} lang={lang} />)}
      </div>
      <Card className="">
        <h2 className="mb-4 text-lg font-bold">{t.supervisor.newGroup}</h2>
        <CreateGroupForm />
      </Card>
    </div>
  );
}

export default async function SupervisorPage() {
  const t = await getDict();
  return (
    <>
      <PageHeader eyebrow={t.supervisor.eyebrow} title={t.supervisor.title}>{t.supervisor.intro}</PageHeader>
      <Suspense fallback={<Skeleton label={t.supervisor.loading} />}>
        <Groups />
      </Suspense>
    </>
  );
}
