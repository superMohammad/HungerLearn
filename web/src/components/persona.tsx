import Link from "next/link";
import { connection } from "next/server";
import { signOut } from "@/app/actions";
import { nameFor } from "@/lib/names";
import { getDict, getLang } from "@/lib/i18n-server";
import { unreadCount } from "@/lib/inbox";
import { getLearner } from "@/lib/repo";
import { homeFor } from "@/lib/home";
import { getSession } from "@/lib/session";

/**
 * Header account area, rendered inside TopBar's Suspense; TopBar puts the language switch right after it.
 * Signed in: the name, then sign out, so the name never sits between the two buttons. Signed out: sign in and
 * sign up. The header row is mirrored in LTR to keep the logo top right, so this row is mirrored too; DOM and
 * focus order is the same in both languages.
 */
export async function AccountMenu() {
  await connection();
  const [session, t, lang] = await Promise.all([getSession(), getDict(), getLang()]);
  if (session === null) {
    return (
      <div className={`flex items-center gap-2 ${lang === "ar" ? "" : "flex-row-reverse"}`}>
        <Link href="/signin" className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold text-ink hover:bg-surface-2">
          {t.common.signIn}
        </Link>
        <Link href="/signup" className="hidden min-h-11 items-center rounded-full bg-accent px-5 text-sm font-bold text-on-accent hover:bg-accent-strong sm:inline-flex">
          {t.common.signUp}
        </Link>
      </div>
    );
  }
  const [subtitle, unread] = await Promise.all([
    session.kind === "admin" ? Promise.resolve(t.common.admin)
      : session.kind === "supervisor" ? Promise.resolve(t.common.supervisor)
      : getLearner(session.learnerId).then((l) => t.labels.roleShort[l.role]),
    unreadCount(session.accountId),
  ]);
  return (
    <div className={`flex items-center gap-4 ${lang === "ar" ? "" : "flex-row-reverse"}`}>
      <Link href={homeFor(session.kind)} className={`hidden leading-tight sm:block ${lang === "ar" ? "text-start" : "text-end"}`}>
        <span className="block text-sm font-semibold" dir="auto">{nameFor(session.displayName, lang)}</span>
        <span className="block text-xs text-ink-soft">{subtitle}</span>
      </Link>
      <Link href="/inbox" aria-label={t.inbox.bellAria(unread)} className="relative inline-flex size-11 items-center justify-center rounded-full border border-line hover:bg-surface-2" data-testid="inbox-bell">
        <BellIcon />
        {unread > 0 ? (
          <span className="num absolute -top-1 -end-1 inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-bold text-on-accent" data-testid="inbox-unread">{unread}</span>
        ) : null}
      </Link>
      <form action={signOut}>
        <button type="submit" className="min-h-11 cursor-pointer rounded-full border border-line px-4 text-sm hover:bg-surface-2">
          {t.common.signOut}
        </button>
      </form>
    </div>
  );
}

function BellIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}
