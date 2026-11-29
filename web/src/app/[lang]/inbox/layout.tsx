import { AccountMenu } from "@/components/persona";
import { TopBar } from "@/components/ui";

/** Every account kind reads its inbox here; the page itself links back to that account's home. */
export default async function InboxLayout({ children }: LayoutProps<"/[lang]/inbox">) {
  return (
    <>
      <TopBar links={[]} persona={<AccountMenu />} />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">{children}</main>
    </>
  );
}
