import assert from "node:assert/strict";
import { test } from "node:test";
import { DICTIONARIES } from "./i18n";
import {
  ACCEPTED_EXTENSIONS,
  MAX_UPLOAD_BYTES,
  flagLabel,
  isKnownFlag,
  reviewErrorMessage,
  uploadErrorMessage,
  uploadFieldsError,
  uploadFileError,
  type ReviewErrorKey,
  type UploadErrorKey,
} from "./user-messages";

test("uploadFileError: accepted types pass case-insensitively, anything else is fileType", () => {
  for (const ext of ACCEPTED_EXTENSIONS) {
    assert.equal(uploadFileError(`sop${ext}`, 1024), null, ext);
    assert.equal(uploadFileError(`sop${ext.toUpperCase()}`, 1024), null, `${ext} uppercase`);
  }
  assert.equal(uploadFileError("sop.exe", 1024), "fileType");
  assert.equal(uploadFileError("sop", 1024), "fileType");
  // A leading dot is a dotfile, not an extension (same rule as path.extname).
  assert.equal(uploadFileError(".pdf", 1024), "fileType");
});

test("uploadFileError: empty and oversized files are fileSize, the boundary itself passes", () => {
  assert.equal(uploadFileError("sop.pdf", 0), "fileSize");
  assert.equal(uploadFileError("sop.pdf", MAX_UPLOAD_BYTES + 1), "fileSize");
  assert.equal(uploadFileError("sop.pdf", MAX_UPLOAD_BYTES), null);
  assert.equal(uploadFileError("sop.pdf", 1), null);
});

test("flagLabel: known flag codes get their label in each UI language", () => {
  const codes = ["quote_not_found", "unknown_clause_ref", "judge_unsupported", "needs_human", "no_video"];
  for (const code of codes) {
    for (const lang of ["ar", "en"] as const) {
      const t = DICTIONARIES[lang];
      assert.equal(flagLabel(t, code), t.admin.review.flag[code], `${lang} ${code}`);
      assert.notEqual(flagLabel(t, code), code, `${lang} ${code} must not stay raw`);
    }
  }
});

test("flagLabel: an unknown flag code gets the generic label, never the raw code", () => {
  for (const lang of ["ar", "en"] as const) {
    const t = DICTIONARIES[lang];
    assert.equal(flagLabel(t, "made_up_flag"), t.errors.unknownFlag);
    assert.notEqual(flagLabel(t, "made_up_flag"), "made_up_flag");
  }
});

test("isKnownFlag: codes with a dedicated label are known, anything else is not", () => {
  for (const lang of ["ar", "en"] as const) {
    const t = DICTIONARIES[lang];
    assert.ok(isKnownFlag(t, "quote_not_found"), `${lang} quote_not_found`);
    assert.ok(isKnownFlag(t, "needs_human"), `${lang} needs_human`);
    assert.ok(!isKnownFlag(t, "made_up_flag"), `${lang} made_up_flag`);
  }
});

test("uploadFieldsError: a bad documentId gets its own key, other field failures stay generic", () => {
  assert.equal(uploadFieldsError([{ path: ["documentId"] }]), "docIdFormat");
  assert.equal(uploadFieldsError([{ path: ["title"] }]), "fields");
  assert.equal(uploadFieldsError([{ path: ["title"] }, { path: ["documentId"] }]), "docIdFormat");
  assert.equal(uploadFieldsError([]), "fields");
});

test("every upload and review error key resolves to a message in both dictionaries", () => {
  // Record<Union, string> fails to compile if a key is missing from the dictionary.
  const uploadKeys: Record<UploadErrorKey, string> = { ...DICTIONARIES.ar.errors.upload, fields: DICTIONARIES.ar.errors.fields };
  const reviewKeys: Record<ReviewErrorKey, string> = { ...DICTIONARIES.ar.errors.review, fields: DICTIONARIES.ar.errors.fields };
  for (const lang of ["ar", "en"] as const) {
    const t = DICTIONARIES[lang];
    for (const key of Object.keys(uploadKeys) as UploadErrorKey[]) {
      assert.ok(uploadErrorMessage(t, key).length > 0, `${lang} upload.${key}`);
    }
    for (const key of Object.keys(reviewKeys) as ReviewErrorKey[]) {
      assert.ok(reviewErrorMessage(t, key).length > 0, `${lang} review.${key}`);
    }
  }
  assert.equal(uploadErrorMessage(DICTIONARIES.ar, "fileType"), DICTIONARIES.ar.errors.upload.fileType);
  assert.equal(uploadErrorMessage(DICTIONARIES.en, "fields"), DICTIONARIES.en.errors.fields);
  assert.equal(reviewErrorMessage(DICTIONARIES.ar, "flags"), DICTIONARIES.ar.errors.review.flags);
  assert.equal(reviewErrorMessage(DICTIONARIES.en, "fields"), DICTIONARIES.en.errors.fields);
});

test("the page-level error strings exist in both languages", () => {
  for (const lang of ["ar", "en"] as const) {
    const e = DICTIONARIES[lang].errors;
    for (const key of ["unexpected", "tryAgain", "backHome", "notFound", "technical", "answer", "ask", "askLength", "pipeline", "video"] as const) {
      assert.ok(e[key].length > 0, `${lang} errors.${key}`);
    }
    assert.ok(DICTIONARIES[lang].common.uploading.length > 0);
  }
});
