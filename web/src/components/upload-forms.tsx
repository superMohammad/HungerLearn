"use client";

import { startTransition, useActionState, useState } from "react";
import { uploadNewDocument, uploadNewVersion, type UploadState } from "@/app/actions";
import { useDict } from "@/components/i18n-provider";
import { LANGUAGES, ROLES, type Role } from "@/lib/types";
import { uploadErrorMessage, uploadFileError, type UploadErrorKey } from "@/lib/user-messages";

const IDLE: UploadState = { error: null };

const field = "mt-1 w-full min-h-11 rounded-xl border border-line bg-bg px-3 py-2";

function UploadError({ error }: { error: UploadState["error"] }) {
  const t = useDict();
  return error === null ? null : (
    <p role="alert" className="rounded-2xl bg-ember-bg p-3 text-sm font-medium text-ember">{uploadErrorMessage(t, error)}</p>
  );
}

/**
 * Submits through startTransition (not the form action) so React 19 does not reset the uncontrolled fields
 * when the action returns an expected error. A wrong or oversized file is refused here, before its bytes are
 * sent: a file over the server's body limit would otherwise fail before the action could return its key.
 */
function submitKeepingInput(form: HTMLFormElement, action: (data: FormData) => void, refuse: (key: UploadErrorKey | null) => void): void {
  const data = new FormData(form);
  const file = data.get("file");
  const key = file instanceof File && file.name !== "" ? uploadFileError(file.name, file.size) : null;
  refuse(key);
  if (key === null) startTransition(() => action(data));
}

const ACCEPT = ".pdf,.docx,.txt,.png,.jpg,.jpeg";

/**
 * File input with translated text: the native input is visually hidden but stays in the form, focusable and
 * required; the visible button and the chosen file's name come from the dictionary, so the Arabic UI never
 * shows the browser's English "Choose File / No file chosen".
 */
function FilePicker({ label }: { label: string }) {
  const t = useDict();
  const d = t.admin.docs;
  const [fileName, setFileName] = useState<string | null>(null);
  return (
    <label className="block text-sm font-medium">
      {label}
      <input name="file" type="file" required accept={ACCEPT} className="peer sr-only" onChange={(e) => setFileName(e.currentTarget.files?.[0]?.name ?? null)} />
      <span className="mt-1 flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border border-line bg-bg px-3 py-2 peer-focus-visible:outline-3 peer-focus-visible:outline-focus">
        <span className="shrink-0 rounded-lg bg-surface-2 px-3 py-1 font-semibold">{d.chooseFile}</span>
        <span className="min-w-0 truncate text-ink-soft" dir="auto">{fileName ?? d.noFile}</span>
      </span>
    </label>
  );
}

/** Upload a new manual: expected failures (fields, file) show inline and the button shows progress. */
export function NewDocumentForm() {
  const t = useDict();
  const d = t.admin.docs;
  const [state, action, pending] = useActionState(uploadNewDocument, IDLE);
  const [refused, setRefused] = useState<UploadErrorKey | null>(null);
  const [role, setRole] = useState<Role>("courier");
  return (
    <form
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        submitKeepingInput(e.currentTarget, action, setRefused);
      }}
      className="mt-4 grid gap-4"
    >
      <label className="block text-sm font-medium">
        {d.docTitle}
        <input name="title" required minLength={3} dir="auto" className={field} placeholder={d.docTitlePlaceholder} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-medium">
          {d.role}
          <select name="role" className={field} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{t.labels.role[r]}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">
          {d.language}
          <select name="language" className={field} defaultValue="ar">
            {LANGUAGES.map((lang) => <option key={lang} value={lang}>{t.labels.language[lang]}</option>)}
          </select>
        </label>
      </div>
      {role === "partner" ? (
        <label className="block text-sm font-medium">
          {d.partnerType}
          <select name="partnerType" className={field} defaultValue="restaurant">
            <option value="restaurant">{t.labels.partnerType.restaurant}</option>
            <option value="cafe">{t.labels.partnerType.cafe}</option>
          </select>
        </label>
      ) : null}
      <div>
        <FilePicker label={d.file} />
        <span className="mt-1 block text-xs text-ink-soft">{d.fileHint}</span>
      </div>
      <details className="rounded-2xl border border-line p-4">
        <summary className="cursor-pointer text-sm font-semibold">{d.advanced}</summary>
        <label className="mt-3 block text-sm font-medium">
          {d.docId}
          <input name="documentId" pattern="[a-z0-9][a-z0-9\-]{2,60}" dir="ltr" className={`${field} num`} placeholder={d.docIdPlaceholder} />
          <span className="mt-1 block text-xs text-ink-soft">{d.docIdHint}</span>
        </label>
      </details>
      <UploadError error={refused ?? state.error} />
      <button type="submit" disabled={pending} aria-busy={pending} className="min-h-12 cursor-pointer rounded-2xl bg-accent font-bold text-on-accent hover:bg-accent-strong disabled:cursor-wait disabled:opacity-70">
        {pending ? t.common.uploading : d.submit}
      </button>
    </form>
  );
}

/** Upload the next version of an existing manual from its page. The page keys it by upload count, so it starts empty after a successful upload. */
export function NewVersionForm({ documentId, running, nextUploadNumber }: { documentId: string; running: boolean; nextUploadNumber: number }) {
  const t = useDict();
  const d = t.admin.doc;
  const [state, action, pending] = useActionState(uploadNewVersion.bind(null, documentId), IDLE);
  const [refused, setRefused] = useState<UploadErrorKey | null>(null);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        submitKeepingInput(e.currentTarget, action, setRefused);
      }}
      className="mt-5 border-t border-line pt-4"
    >
      <FilePicker label={d.newVersion(nextUploadNumber)} />
      <div className="mt-3 grid gap-3">
        <UploadError error={refused ?? state.error} />
        <button type="submit" disabled={running || pending} aria-busy={pending} className="min-h-11 w-full cursor-pointer rounded-2xl border border-brand font-bold text-brand hover:bg-surface-2 disabled:opacity-50">
          {pending ? t.common.uploading : d.compare}
        </button>
      </div>
    </form>
  );
}
