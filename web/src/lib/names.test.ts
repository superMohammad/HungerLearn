import assert from "node:assert/strict";
import { test } from "node:test";
import { ArabicNameSchema, EnglishNameSchema, nameFor } from "./names";

test("the English name is required and must be written in Latin letters", () => {
  assert.equal(EnglishNameSchema.parse("  Fahad Alotaibi "), "Fahad Alotaibi");
  assert.equal(EnglishNameSchema.parse("Abdullah Al-Mutairi"), "Abdullah Al-Mutairi");
  assert.equal(EnglishNameSchema.parse("Mary O'Neil"), "Mary O'Neil");
  assert.equal(EnglishNameSchema.parse("Fahad    Alotaibi"), "Fahad Alotaibi");
  for (const bad of ["", "  ", "F", "فهد العتيبي", "Fahad فهد", "Fahad1", "x".repeat(81)]) {
    assert.equal(EnglishNameSchema.safeParse(bad).success, false, `accepted ${JSON.stringify(bad)}`);
  }
});

test("the English name error is a dictionary key", () => {
  const result = EnglishNameSchema.safeParse("فهد");
  assert.equal(result.success, false);
  assert.equal(result.error?.issues[0].message, "nameEnglish");
});

test("the Arabic name is optional: empty means none, otherwise Arabic letters only", () => {
  assert.equal(ArabicNameSchema.parse(""), null);
  assert.equal(ArabicNameSchema.parse("   "), null);
  assert.equal(ArabicNameSchema.parse(null), null);
  assert.equal(ArabicNameSchema.parse(" فهد   العتيبي "), "فهد العتيبي");
  assert.equal(ArabicNameSchema.parse("مُحَمَّد"), "مُحَمَّد");
  for (const bad of ["Fahad", "فهد1", "٣فهد", "فهد٣", "ــ", "ف", "ف".repeat(81)]) {
    assert.equal(ArabicNameSchema.safeParse(bad).success, false, `accepted ${JSON.stringify(bad)}`);
  }
  assert.equal(ArabicNameSchema.safeParse("Fahad").error?.issues[0].message, "nameArabic");
});

test("English is the primary name; the Arabic UI shows the Arabic name only when it was given", () => {
  assert.equal(nameFor({ en: "Fahad Alotaibi", ar: "فهد العتيبي" }, "en"), "Fahad Alotaibi");
  assert.equal(nameFor({ en: "Fahad Alotaibi", ar: "فهد العتيبي" }, "ar"), "فهد العتيبي");
  assert.equal(nameFor({ en: "Fahad Alotaibi", ar: null }, "ar"), "Fahad Alotaibi");
});
