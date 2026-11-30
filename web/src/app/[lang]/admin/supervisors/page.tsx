import { connection } from "next/server";
import { Suspense } from "react";
import { CreateSupervisorForm } from "@/components/group-forms";
import { ensureAdmin } from "@/components/guard";
import { Card, PageHeader, Skeleton } from "@/components/ui";
import { listSupervisors } from "@/lib/groups";
import { getDict, getLang } from "@/lib/i18n-server";
import { nameFor } from "@/lib/names";

async function Supervisors() {
  await connection();
  await ensureAdmin();
  const [supervisors, t, lang] = await Promise.all([listSupervisors(), getDict(), getLang()]);
  const s = t.admin.supervisors;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_380px]">
      {supervisors.length === 0 ? <p className="rounded-3xl border border-dashed border-line p-8 text-center text-ink-soft">{s.empty}</p> : (
        <div className="overflow-x-auto rounded-3xl border border-line bg-surface">
          <table className="w-full text-sm" data-testid="supervisors-table">
            <thead>
              <tr className="border-b border-line text-start text-ink-soft">
                <th className="p-3 text-start font-semibold">{s.columns.name}</th>
                <th className="p-3 text-start font-semibold">{s.columns.email}</th>
                <th className="p-3 text-start font-semibold">{s.columns.groups}</th>
                <th className="p-3 text-start font-semibold">{s.columns.members}</th>
              </tr>
            </thead>
            <tbody>
              {supervisors.map((x) => (
                <tr key={x.accountId} className="border-b border-line last:border-0">
                  <td className="p-3" dir="auto">{nameFor(x.name, lang)}</td>
                  <td className="p-3" dir="ltr">{x.email}</td>
                  <td className="num p-3">{x.groups}</td>
                  <td className="num p-3">{x.members}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Card className="">
        <h2 className="mb-4 text-lg font-bold">{s.createTitle}</h2>
        <CreateSupervisorForm />
      </Card>
    </div>
  );
}

export default async function SupervisorsPage() {
  const t = await getDict();
  return (
    <>
      <PageHeader eyebrow={t.admin.supervisors.eyebrow} title={t.admin.supervisors.title}>{t.admin.supervisors.intro}</PageHeader>
      <Suspense fallback={<Skeleton label={t.admin.supervisors.loading} />}>
        <Supervisors />
      </Suspense>
    </>
  );
}
