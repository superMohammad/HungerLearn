import assert from "node:assert/strict";
import { test } from "node:test";
import { DICTIONARIES } from "./i18n";
import { documentIdFromFileName, uploadNumber } from "./uploads";

test("uploadNumber reads the upload count from the app's version id", () => {
  assert.equal(uploadNumber("v1"), 1);
  assert.equal(uploadNumber("v3"), 3);
  assert.equal(uploadNumber("v12"), 12);
});

test("uploadNumber rejects ids the app never creates, naming the id", () => {
  for (const bad of ["", "v0", "v01", "1", "V2", "v2a", "version-2", "v-1"]) {
    assert.throws(() => uploadNumber(bad), (e: unknown) => e instanceof RangeError && e.message.includes(JSON.stringify(bad)));
  }
});

test("the learner's update notice names the upload, never the raw version id", () => {
  assert.equal(DICTIONARIES.ar.reasons.update("انتظار الاستلام", "v2"), "تحديث على «انتظار الاستلام» (الرفع رقم 2):");
  assert.equal(DICTIONARIES.en.reasons.update("Pickup wait", "v2"), 'Update to "Pickup wait" (Upload 2):');
});

const NOW = new Date("2026-11-29T14:30:00Z");
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,60}$/;

test("documentIdFromFileName slugs the base name: lowercase, dashes collapsed, extension dropped", () => {
  assert.equal(documentIdFromFileName("Courier Pickup Wait.pdf", [], NOW), "courier-pickup-wait");
  assert.equal(documentIdFromFileName("  Weird---Name__v2 .docx", [], NOW), "weird-name-v2");
  assert.equal(documentIdFromFileName("manual.v2.pdf", [], NOW), "manual-v2");
});

test("documentIdFromFileName trims the slug to 60 characters without a trailing dash", () => {
  assert.equal(documentIdFromFileName(`${"a".repeat(80)}.pdf`, [], NOW), "a".repeat(60));
  assert.equal(documentIdFromFileName(`${"a".repeat(59)}-b.pdf`, [], NOW), "a".repeat(59));
});

test("documentIdFromFileName falls back to a UTC timestamp when the name has no Latin letter or digit", () => {
  assert.equal(documentIdFromFileName("دليل الإجراءات.pdf", [], NOW), "manual-20261129-1430");
  assert.equal(documentIdFromFileName("٢٠٢٦.pdf", [], NOW), "manual-20261129-1430");
  assert.equal(documentIdFromFileName("", [], NOW), "manual-20261129-1430");
  assert.equal(documentIdFromFileName("دليل courier ٢.pdf", [], NOW), "courier");
});

test("documentIdFromFileName pads short slugs so the id keeps the required shape", () => {
  assert.equal(documentIdFromFileName("ab.pdf", [], NOW), "ab-manual");
  assert.equal(documentIdFromFileName("a.pdf", [], NOW), "a-manual");
});

test("documentIdFromFileName appends -2, -3, … until the id is unique", () => {
  assert.equal(documentIdFromFileName("Courier Pickup Wait.pdf", ["courier-pickup-wait"], NOW), "courier-pickup-wait-2");
  assert.equal(documentIdFromFileName("Courier Pickup Wait.pdf", ["courier-pickup-wait", "courier-pickup-wait-2"], NOW), "courier-pickup-wait-3");
  assert.equal(documentIdFromFileName("دليل.pdf", ["manual-20261129-1430"], NOW), "manual-20261129-1430-2");
});

test("documentIdFromFileName keeps a suffixed long slug inside the id shape", () => {
  const long = "a".repeat(60);
  const id = documentIdFromFileName(`${long}.pdf`, [long], NOW);
  assert.equal(id, `${"a".repeat(59)}-2`);
  assert.match(id, ID_PATTERN);
});

test("documentIdFromFileName always returns an id matching the server's pattern", () => {
  const names = ["Courier Pickup Wait.pdf", "دليل الإجراءات.pdf", "ab.pdf", "a.pdf", "", "  --- .txt", `${"a".repeat(80)}.pdf`, "manual.v2.pdf", "٢٠٢٦.pdf", "x9.docx"];
  for (const name of names) {
    const id = documentIdFromFileName(name, [], NOW);
    assert.match(id, ID_PATTERN, `id for ${JSON.stringify(name)}: ${id}`);
  }
});
