import Link from "next/link";
import { connection } from "next/server";
import { signOut } from "@/app/actions";
import { LangSwitch } from "@/components/lang-switch";
import { otherLanguage } from "@/lib/i18n";
import { nameFor } from "@/lib/names";
import { getDict, getLang } from "@/lib/i18n-server";
import { getLearner } from "@/lib/repo";
import { getSession } from "@/lib/session";

/**
 * Header account area, rendered inside Suspense. Signed in: the name, then the language switch and sign out
 * side by side, with sign out at the outer edge in both languages (the header row is mirrored in LTR, so this
 * row is mirrored too). Signed out: the language switch, sign in and sign up.
 */
export async function AccountMenu() {
  await connection();
  const [session, t, lang] = await Promise.all([getSession(), getDict(), getLang()]);
  const languageSwitch = <LangSwitch to={otherLanguage(lang)} label={t.common.switchLanguage.label} aria={t.common.switchLanguage.aria} />;
  if (session === null) {
    return (
      <div className="flex items-center gap-2">
        {languageSwitch}
        <Link href="/signin" className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold text-ink hover:bg-surface-2">
          {t.common.signIn}
        </Link>
        <Link href="/signup" className="hidden min-h-11 items-center rounded-full bg-accent px-5 text-sm font-bold text-on-accent hover:bg-accent-strong sm:inline-flex">
          {t.common.signUp}
        </Link>
      </div>
    );
  }
  const subtitle = session.kind === "admin" ? t.common.admin : t.labels.roleShort[(await getLearner(session.learnerId)).role];
  return (
    <div className={`flex items-center gap-4 ${lang === "ar" ? "" : "flex-row-reverse"}`}>
      <Link href={session.kind === "admin" ? "/admin" : "/learn"} className="hidden text-start leading-tight sm:block">
        <span className="block text-sm font-semibold" dir="auto">{nameFor(session.displayName, lang)}</span>
        <span className="block text-xs text-ink-soft">{subtitle}</span>
      </Link>
      <form action={signOut} className={`flex items-center gap-2 ${lang === "ar" ? "" : "flex-row-reverse"}`}>
        {languageSwitch}
        <button type="submit" className="min-h-11 cursor-pointer rounded-full border border-line px-4 text-sm hover:bg-surface-2">
          {t.common.signOut}
        </button>
      </form>
    </div>
  );
}
