import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTitleTranslations, translationTarget } from "./title-translation";

test("titles are translated into the other UI language", () => {
  assert.equal(translationTarget("ar"), "en");
  assert.equal(translationTarget("en"), "ar");
});

test("every procedure gets one translation in the target script, trimmed", () => {
  const out = checkTitleTranslations(["p1", "p2"], "en", [
    { procedure_id: "p2", title: " Closed pickup point " },
    { procedure_id: "p1", title: "Waiting at the branch" },
  ]);
  assert.deepEqual([...out.entries()], [["p1", "Waiting at the branch"], ["p2", "Closed pickup point"]]);
  const ar = checkTitleTranslations(["p1"], "ar", [{ procedure_id: "p1", title: "تأخر تجهيز الطلب" }]);
  assert.equal(ar.get("p1"), "تأخر تجهيز الطلب");
});

test("a missing, extra, empty, untranslated or id-leaking title is refused with the reason", () => {
  assert.throws(() => checkTitleTranslations(["p1", "p2"], "en", [{ procedure_id: "p1", title: "Waiting" }]), /no translation for p2/);
  assert.throws(() => checkTitleTranslations(["p1"], "en", [{ procedure_id: "p1", title: "Waiting" }, { procedure_id: "p9", title: "Extra" }]), /unknown procedure p9/);
  assert.throws(() => checkTitleTranslations(["p1"], "en", [{ procedure_id: "p1", title: "  " }]), /empty/);
  assert.throws(() => checkTitleTranslations(["p1"], "en", [{ procedure_id: "p1", title: "تأخر الطلب" }]), /not in English/);
  assert.throws(() => checkTitleTranslations(["p1"], "ar", [{ procedure_id: "p1", title: "Order delay" }]), /not in Arabic/);
  assert.throws(() => checkTitleTranslations(["p1"], "en", [{ procedure_id: "p1", title: "Step C3 handling" }]), /id/);
  assert.throws(() => checkTitleTranslations(["p1"], "en", [{ procedure_id: "p1", title: "A" }]), /2-120 characters/);
  assert.throws(() => checkTitleTranslations(["p1"], "en", [{ procedure_id: "p1", title: "a".repeat(121) }]), /2-120 characters/);
  assert.throws(() => checkTitleTranslations(["p1"], "en", [{ procedure_id: "p1", title: "Waiting" }, { procedure_id: "p1", title: "Other" }]), /duplicate translation for p1/);
});

test("Arabic titles may keep Latin tokens that operations Arabic uses, as long as Arabic dominates", () => {
  assert.equal(checkTitleTranslations(["p1"], "ar", [{ procedure_id: "p1", title: "مسح رمز QR" }]).get("p1"), "مسح رمز QR");
  assert.equal(checkTitleTranslations(["p1"], "ar", [{ procedure_id: "p1", title: "الدفع عبر جهاز POS" }]).get("p1"), "الدفع عبر جهاز POS");
  assert.throws(() => checkTitleTranslations(["p1"], "ar", [{ procedure_id: "p1", title: "Scan QR في" }]), /not in Arabic/);
});
