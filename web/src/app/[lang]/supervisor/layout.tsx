import { AccountMenu } from "@/components/persona";
import { TopBar } from "@/components/ui";
import { getDict } from "@/lib/i18n-server";

export default async function SupervisorLayout({ children }: LayoutProps<"/[lang]/supervisor">) {
  const t = await getDict();
  return (
    <>
      <TopBar links={[{ href: "/supervisor", label: t.supervisor.nav.groups }]} persona={<AccountMenu />} />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-8">{children}</main>
    </>
  );
}
