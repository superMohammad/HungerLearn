import Link from "next/link";
import { getDict } from "@/lib/i18n-server";

/** 404 inside the [lang] segment: one translated sentence and a way back home. */
export default async function NotFound() {
  const t = await getDict();
  return (
    <div className="grid justify-items-start gap-4 rounded-3xl border border-line bg-surface p-8">
      <p className="text-lg font-medium">{t.errors.notFound}</p>
      <Link href="/" className="inline-flex min-h-12 items-center rounded-2xl bg-accent px-6 font-bold text-on-accent hover:bg-accent-strong">
        {t.errors.backHome}
      </Link>
    </div>
  );
}
