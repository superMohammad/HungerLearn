import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AuthShell } from "@/components/auth-shell";
import { SignUpForm } from "@/components/auth-forms";
import { Skeleton } from "@/components/ui";
import { findLinkInvite } from "@/lib/groups";
import { homeFor } from "@/lib/home";
import { getDict, getLang } from "@/lib/i18n-server";
import { nameFor } from "@/lib/names";
import { getSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getDict()).meta.signUp };
}

/** `?invite=<token>`: an open invite fills role, branch and team; a closed or unknown one says so and offers the plain form. */
async function SignUp({ searchParams }: { searchParams: PageProps<"/[lang]/signup">["searchParams"] }) {
  await connection();
  const session = await getSession();
  if (session !== null) redirect(homeFor(session.kind));
  const token = (await searchParams).invite;
  if (typeof token !== "string" || token === "") return <SignUpForm invite={null} />;
  const [invite, t, lang] = await Promise.all([findLinkInvite(token, new Date()), getDict(), getLang()]);
  if (invite === null || invite.status !== "open") {
    return (
      <div role="alert" className="grid gap-3 rounded-2xl bg-ember-bg p-4 text-ember" data-testid="invite-closed">
        <p className="font-bold">{t.auth.inviteClosedTitle}</p>
        <p className="text-sm">{t.auth.errors.inviteClosed}</p>
        <Link href="/signup" className="text-sm font-bold underline underline-offset-4">{t.auth.plainSignUp}</Link>
      </div>
    );
  }
  return <SignUpForm invite={{ token, groupName: invite.groupName, supervisorName: nameFor(invite.supervisorName, lang), role: invite.role, branch: invite.branch }} />;
}

export default async function SignUpPage({ searchParams }: PageProps<"/[lang]/signup">) {
  const t = await getDict();
  return (
    <AuthShell title={t.auth.signUpTitle} subtitle={t.auth.signUpSubtitle}>
      <Suspense fallback={<Skeleton label={t.common.loading} />}>
        <SignUp searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}
