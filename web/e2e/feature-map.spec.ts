import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { B7Fixtures, COURIER, COURIER_SKIPPED, CW01, CW02_V1, CW02_V2, CW04, CW04_V3, ED01, ED02_V1, ED02_V2, ED04, EMPLOYEE, type Seeded } from "./b7-fixtures";
import { EMAILS } from "../src/lib/demo-personas";
import { DICTIONARIES } from "../src/lib/i18n";
import type { Role } from "../src/lib/types";
import { B9Fixtures } from "./b9-fixtures";
import { createFixtures, removeFixtures, type Fixtures } from "./f05-fixtures";

/**
 * One describe block per docs/feature-map.md row that runs without an LLM or video.
 * Each row is walked in both UI languages. Select rows with: scripts/verify-app F01 F02
 */
const LANGS = [
  { lang: "ar", dir: "rtl" },
  { lang: "en", dir: "ltr" },
] as const;
const ADMIN_EMAIL = "admin@hungerlearn.test";
const LEARNER_EMAIL = "fahad@hungerlearn.test";

function demoPassword(): string {
  const value = process.env.DEMO_PASSWORD;
  if (value === undefined || value === "") throw new Error("DEMO_PASSWORD is not set (web/.env.local or the environment).");
  return value;
}

async function useLanguage(page: Page, lang: string): Promise<void> {
  await page.goto(`/${lang}`);
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/signin");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(demoPassword());
  await page.locator('button[type="submit"]').first().click();
}

/**
 * A feature-map test: the body, then a wait until no loading state is visible. Playwright takes the evidence
 * screenshot as soon as the test body returns (before afterEach hooks), so the wait must be part of the body.
 * Every Suspense fallback is the shared Skeleton, which carries aria-busy="true" (src/lib/loading.test.ts keeps it so).
 */
function row(title: string, body: (page: Page) => Promise<void>): void {
  test(title, async ({ page }) => {
    await body(page);
    await expect(page.locator('[aria-busy="true"]').filter({ visible: true }), "a loading state is still visible when the test ends").toHaveCount(0);
  });
}

test.describe("F01 landing page and language toggle", () => {
  for (const { lang, dir } of LANGS) {
    row(`renders in ${lang} with the right direction`, async (page) => {
      await useLanguage(page, lang);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);
      await expect(page.locator('img[alt*="HungerLearn" i], [aria-label*="HungerLearn" i]').first()).toBeVisible();
    });
  }

  row("the header toggle switches the language and keeps the page", async (page) => {
    await useLanguage(page, "ar");
    await page.locator('a[hreflang="en"]').first().click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.locator('a[hreflang="ar"]').first().click();
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  });
});

test.describe("F02 sign-in, guards and sign-out", () => {
  for (const { lang } of LANGS) {
    row(`admin signs in and reaches /admin (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
    });

    row(`learner signs in, reaches /learn and cannot open /admin (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, LEARNER_EMAIL);
      await expect(page).toHaveURL(/\/learn$/);
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/signin$/);
    });
  }

  row("a wrong password is refused", async (page) => {
    await useLanguage(page, "en");
    await page.goto("/signin");
    await page.locator('input[name="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[name="password"]').fill("definitely-not-the-password");
    await page.locator('button[type="submit"]').first().click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page).toHaveURL(/\/signin$/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/signin$/);
  });

  for (const { lang } of LANGS) {
  row(`the sign-in page lists no ready-made accounts and never sends the demo password (${lang})`, async (page) => {
    await useLanguage(page, lang);
    const response = await page.goto("/signin");
    const html = (await response?.text()) ?? "";
    expect(html).not.toContain(demoPassword());
    expect(html).not.toContain("@hungerlearn.test");
    await expect(page.locator('input[name="email"]')).toBeVisible();
  });

  row(`sign-up needs the name in English; an Arabic-only name is refused and the form keeps it (${lang})`, async (page) => {
    await useLanguage(page, lang);
    await page.goto("/signup");
    await page.locator('label:has(input[name="role"][value="courier"])').click();
    await page.locator('input[name="nameEn"]').fill("فهد العتيبي");
    await page.locator('select[name="branch"]').selectOption({ index: 1 });
    await page.locator('input[name="email"]').fill(`verify-${Date.now()}@verify.hungerlearn.test`);
    await page.locator('input[name="password"]').fill("a-long-enough-password");
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator("#name-en-error")).toHaveText(DICTIONARIES[lang].auth.errors.nameEnglish);
    await expect(page.locator('input[name="nameEn"]')).toHaveValue("فهد العتيبي");
    await expect(page).toHaveURL(/\/signup$/);
  });
  }

  row("a learner signs up with an English and an Arabic name; each UI language shows its name", async (page) => {
    await useLanguage(page, "en");
    await page.goto("/signup");
    await page.locator('label:has(input[name="role"][value="courier"])').click();
    await page.locator('input[name="nameEn"]').fill("Verify Learner");
    await page.locator('input[name="nameAr"]').fill("متعلم التحقق");
    await page.locator('select[name="branch"]').selectOption({ index: 1 });
    await page.locator('input[name="email"]').fill(`verify-${Date.now()}@verify.hungerlearn.test`);
    await page.locator('input[name="password"]').fill("a-long-enough-password");
    await page.locator('form button[type="submit"]').click();
    await expect(page).toHaveURL(/\/learn$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Verify Learner");
    await useLanguage(page, "ar");
    await page.goto("/learn");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("متعلم التحقق");
  });

  row("anonymous visitors are sent to sign-in", async (page) => {
    for (const path of ["/admin", "/admin/review", "/admin/readiness", "/admin/scoreboard", "/learn"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/signin$/);
    }
  });
});

test.describe("F03 upload: expected failures are one short translated sentence", () => {
  for (const { lang, dir } of LANGS) {
    row(`a wrong file type is refused inline, before anything is saved (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      // Scoped to the upload form: the header has its own submit (sign-out) and Next adds a route-announcer alert.
      const form = page.locator("form").filter({ has: page.locator('input[name="documentId"]') });
      await form.locator('input[name="title"]').fill("Verify upload message");
      await form.locator("details summary").click(); // the ID field lives under "Advanced options"
      await form.locator('input[name="documentId"]').fill(`verify-upload-message-${lang}`);
      await form.locator('input[name="file"]').setInputFiles({ name: "notes.exe", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
      await form.locator('button[type="submit"]').click();
      await expect(form.getByRole("alert")).toHaveText(DICTIONARIES[lang].errors.upload.fileType);
      await expect(page).toHaveURL(/\/admin$/);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);
      // An expected error keeps the admin's input: no React 19 form-action reset.
      await expect(form.locator('input[name="title"]')).toHaveValue("Verify upload message");
      await expect(form.locator('input[name="documentId"]')).toHaveValue(`verify-upload-message-${lang}`);
      // Nothing was saved: a fresh /admin does not list the rejected document.
      await page.goto("/admin");
      await expect(page.getByText(`verify-upload-message-${lang}`)).toHaveCount(0);
    });

    row(`a 5 MB file reaches the upload action and gets the form's own answer (${lang})`, async (page) => {
      // Over Next's default 1 MB server-action body limit; a title over 200 characters makes the action answer
      // with its "fields" key instead of saving, so nothing is uploaded or processed.
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      const form = page.locator("form").filter({ has: page.locator('input[name="documentId"]') });
      await form.locator('input[name="title"]').fill("x".repeat(201));
      await form.locator("details summary").click(); // the ID field lives under "Advanced options"
      await form.locator('input[name="documentId"]').fill(`verify-upload-size-${lang}`);
      await form.locator('input[name="file"]').setInputFiles({ name: "manual.txt", mimeType: "text/plain", buffer: Buffer.alloc(5 * 1024 * 1024, "a") });
      await form.locator('button[type="submit"]').click();
      await expect(form.getByRole("alert")).toHaveText(DICTIONARIES[lang].errors.fields, { timeout: 30_000 });
    });

    row(`a file over 20 MB is refused before it is sent (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      const form = page.locator("form").filter({ has: page.locator('input[name="documentId"]') });
      await form.locator('input[name="title"]').fill("Verify upload size");
      await form.locator("details summary").click(); // the ID field lives under "Advanced options"
      await form.locator('input[name="documentId"]').fill(`verify-upload-size-${lang}`);
      await form.locator('input[name="file"]').setInputFiles({ name: "manual.txt", mimeType: "text/plain", buffer: Buffer.alloc(25 * 1024 * 1024, "a") });
      await form.locator('button[type="submit"]').click();
      await expect(form.getByRole("alert")).toHaveText(DICTIONARIES[lang].errors.upload.fileSize);
    });

    row(`an unknown page shows the translated not-found message (${lang})`, async (page) => {
      await useLanguage(page, lang);
      const response = await page.goto(`/${lang}/no-such-page`);
      expect(response?.status()).toBe(404);
      await expect(page.getByText(DICTIONARIES[lang].errors.notFound)).toBeVisible();
    });
  }
});

test.describe("F08 scoreboard page", () => {
  for (const { lang, dir } of LANGS) {
    row(`shows the six metric cards for the admin (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      const response = await page.goto("/admin/scoreboard");
      expect(response?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);
      // Each card shows its number ("ok") or, without its result file (as in CI), the command that produces it.
      // "invalid" means a result file no longer matches what the page expects, so it fails the row.
      await expect(page.locator("[data-metric]")).toHaveCount(6);
      for (const id of ["extraction", "citation", "silent", "cost", "time", "saving"]) {
        const card = page.locator(`[data-metric="${id}"]`);
        await expect(card, id).toBeVisible();
        const state = await card.getAttribute("data-state");
        expect(["ok", "missing"], `${id} is ${state}`).toContain(state);
        if (state === "missing") await expect(card.locator("code"), `${id} shows its command`).toBeVisible();
        else await expect(card.locator(".num").first(), `${id} shows a number`).toBeVisible();
      }
    });
  }

  row("a learner cannot open the scoreboard", async (page) => {
    await useLanguage(page, "en");
    await signIn(page, LEARNER_EMAIL);
    await expect(page).toHaveURL(/\/learn$/);
    await page.goto("/admin/scoreboard");
    await expect(page).toHaveURL(/\/signin$/);
  });
});

test.describe("F06 readiness page", () => {
  for (const { lang } of LANGS) {
    row(`renders for the admin (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      const response = await page.goto("/admin/readiness");
      expect(response?.status()).toBe(200);
      await expect(page.locator("main")).toBeVisible();
    });
  }
});

/** Chooses an option and submits it with a confidence tap, until the answer is accepted. */
async function answerMcq(page: Page, option: string, sure: string): Promise<void> {
  // "Next" does router.replace + router.refresh, so the question can re-render after the choice is made
  // and lose it (the confidence buttons stay disabled). Choose and submit together until it is accepted.
  const radio = page.getByRole("radio", { name: option });
  const submit = page.getByRole("button", { name: sure, exact: true });
  await expect(async () => {
    await radio.check({ timeout: 2000 });
    await submit.click({ timeout: 2000 });
  }).toPass();
  await expect(page.locator('section[aria-live="polite"]')).toBeVisible();
}

/**
 * F05 after a new upload (B7): a learner whose badge is being re-checked sees "What changed" (old and new
 * text of changed, added and removed clauses only) before the lesson and the new exam; needs_refresh stays
 * until the new exam is passed. Seeds a disposable database only (see e2e/b7-fixtures.ts).
 */
test.describe("F05 what changed before the new exam (B7)", () => {
  const UI = {
    ar: { whatChanged: "ما الذي تغيّر؟", from: "الرفع رقم 1", to: "الرفع رقم 2", toSkipped: "الرفع رقم 3", continue: "تابع إلى الدرس", start: "ابدأ التدريب", sure: "متأكد", next: "التالي", refresh: "يحتاج إعادة تدريب", back: "العودة لإجراءاتي", review: "راجع ما تغيّر" },
    en: { whatChanged: "What changed?", from: "Upload 1", to: "Upload 2", toSkipped: "Upload 3", continue: "Continue to the lesson", start: "Start training", sure: "I'm sure", next: "Next", refresh: "Needs a refresher", back: "Back to my procedures", review: "Review what changed" },
  } as const;
  const CASES = [
    { doc: "Arabic courier document", spec: COURIER, shown: [CW02_V1, CW02_V2], hidden: [CW01, CW04], learners: { ar: "khalid@hungerlearn.test", en: "haya@hungerlearn.test" } },
    { doc: "English employee document", spec: EMPLOYEE, shown: [ED02_V1, ED02_V2, ED04], hidden: [ED01], learners: { ar: "abdullah@hungerlearn.test", en: "munira@hungerlearn.test" } },
  ] as const;
  const RECHECK = [
    { lang: "ar", spec: COURIER, email: "majed@hungerlearn.test", learnerId: "HL-106" },
    { lang: "en", spec: EMPLOYEE, email: "lama@hungerlearn.test", learnerId: "HL-204" },
  ] as const;

  let fixtures: B7Fixtures | undefined;
  const seeded = new Map<string, Seeded>();

  test.beforeAll(async () => {
    fixtures = new B7Fixtures();
    seeded.set("courier", await fixtures.seed(COURIER, ["HL-104", "HL-105", "HL-106"]));
    seeded.set("employee", await fixtures.seed(EMPLOYEE, ["HL-202", "HL-203", "HL-204"]));
    seeded.set("courier-skip", await fixtures.seed(COURIER_SKIPPED, ["HL-107", "HL-102"]));
  });
  test.afterAll(async () => {
    await fixtures?.cleanup();
  });

  function seededFor(spec: { suffix: string }): Seeded {
    const s = seeded.get(spec.suffix);
    if (s === undefined) throw new Error(`fixture ${spec.suffix} was not seeded`);
    return s;
  }

  for (const c of CASES) {
    for (const { lang, dir } of LANGS) {
      row(`${c.doc}: What changed shows only the changed clauses, before the lesson (${lang} UI)`, async (page) => {
        const ui = UI[lang];
        const s = seededFor(c.spec);
        await useLanguage(page, lang);
        await signIn(page, c.learners[lang]);
        await expect(page).toHaveURL(/\/learn$/);
        const card = page.locator(`li a[href*="${s.procedureKey}"]`);
        await expect(card).toContainText(ui.refresh);
        await card.click();
        await expect(page.locator("html")).toHaveAttribute("dir", dir);
        await expect(page.getByRole("heading", { name: ui.whatChanged })).toBeVisible();
        const lesson = page.locator('article[aria-labelledby="what-changed-title"]');
        await expect(lesson).toContainText(ui.from);
        await expect(lesson).toContainText(ui.to);
        const quotes = lesson.locator("blockquote.source-quote");
        await expect(quotes).toHaveText([...c.shown]);
        for (const q of await quotes.all()) await expect(q).toHaveAttribute("dir", "auto");
        for (const hidden of c.hidden) await expect(page.locator("body")).not.toContainText(hidden);
        await expect(page.getByRole("link", { name: ui.continue })).toBeVisible();
      });
    }
  }

  const SKIPPED = { ar: "rayan@hungerlearn.test", en: "sara@hungerlearn.test" } as const;
  for (const { lang, dir } of LANGS) {
    row(`skipped upload: a learner flagged at upload 2 who returns at upload 3 sees every change since upload 1 (${lang} UI)`, async (page) => {
      const ui = UI[lang];
      const s = seededFor(COURIER_SKIPPED);
      await useLanguage(page, lang);
      await signIn(page, SKIPPED[lang]);
      await expect(page).toHaveURL(/\/learn$/);
      await page.locator(`li a[href*="${s.procedureKey}"]`).click();
      await expect(page.locator("html")).toHaveAttribute("dir", dir);
      const lesson = page.locator('article[aria-labelledby="what-changed-title"]');
      await expect(lesson).toContainText(ui.from);
      await expect(lesson).toContainText(ui.toSkipped);
      await expect(lesson.locator("blockquote.source-quote")).toHaveText([CW02_V1, CW02_V2, CW04, CW04_V3]);
      await expect(page.locator("body")).not.toContainText(CW01);
      await expect(page.getByRole("link", { name: ui.continue })).toBeVisible();
    });
  }

  for (const r of RECHECK) {
    row(`badge recheck: needs refresh survives a wrong exam answer and passing restores the badge (${r.lang} UI, ${r.spec.language} document)`, async (page) => {
      test.slow(); // eleven page loads and four graded answers
      const ui = UI[r.lang];
      const s = seededFor(r.spec);
      await useLanguage(page, r.lang);
      await signIn(page, r.email);
      await expect(page).toHaveURL(/\/learn$/);
      await page.goto(s.path);
      await page.getByRole("link", { name: ui.continue }).click();
      await page.getByRole("link", { name: ui.start }).click();

      await answerMcq(page, r.spec.right, ui.sure); // practice
      await page.getByRole("button", { name: ui.next, exact: true }).click();
      await answerMcq(page, r.spec.wrong, ui.sure); // exam, wrong
      await page.goto("/learn");
      await expect(page.locator(`li a[href*="${s.procedureKey}"]`)).toContainText(ui.refresh);

      await page.goto(s.path); // first answer given: the flow continues, What changed stays one click away
      await expect(page.getByRole("link", { name: ui.review })).toBeVisible();
      await answerMcq(page, r.spec.right, ui.sure); // practice again after the failed exam
      await page.getByRole("button", { name: ui.next, exact: true }).click();
      await answerMcq(page, r.spec.right, ui.sure); // exam, right
      await page.getByRole("link", { name: ui.back }).click();
      await expect(page).toHaveURL(/\/learn$/);
      const card = page.locator(`li a[href*="${s.procedureKey}"]`);
      await expect(card.getByTestId("badge-earned")).toHaveCount(1);
      await expect(card).toContainText(DICTIONARIES[r.lang].learn.badgeEarned);
    });
  }
});

/**
 * F05 badges (B9): one "Badge earned" marker per mastered procedure on /learn, and the Badges count equals
 * the number of markers. After upload 2 changes one of two passed procedures, the unchanged one keeps its
 * badge, the changed one shows "Needs a refresher" without a badge, and passing the revised exam brings it
 * back. Seeds a disposable database only (see e2e/b9-fixtures.ts).
 */
test.describe("F05 badges: one per mastered procedure, rechecked after an update (B9)", () => {
  const BADGE_CASES = [
    { lang: "ar", spec: COURIER, keepTitle: "بدء حساب الانتظار عند الوصول للفرع", email: EMAILS["HL-103"], learnerId: "HL-103" },
    { lang: "en", spec: EMPLOYEE, keepTitle: "Opening a delay case", email: EMAILS["HL-205"], learnerId: "HL-205" },
  ] as const;
  let fixtures: B9Fixtures | undefined;
  test.beforeAll(() => { fixtures = new B9Fixtures(); });
  test.afterAll(async () => { await fixtures?.cleanup(); });

  /** The Badges number on /learn equals the markers shown (both re-read until they agree); returns that number. */
  async function badgeTotal(page: Page): Promise<number> {
    let markers = -1;
    await expect(async () => {
      markers = await page.getByTestId("badge-earned").count();
      await expect(page.getByTestId("badge-count")).toHaveText(new RegExp(`^${markers}/\\d+$`), { timeout: 1000 });
    }).toPass();
    return markers;
  }

  async function shot(page: Page, name: string): Promise<void> {
    const dirOut = process.env.VERIFY_DIR;
    await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
    if (dirOut !== undefined) await page.screenshot({ path: path.join(dirOut, `F05-badges-${name}.png`), fullPage: true });
  }

  for (const c of BADGE_CASES) {
    row(`badges: one per mastered procedure; the unchanged one stays, the changed one comes back after the revised exam (${c.lang} UI, ${c.spec.language} document)`, async (page) => {
      test.slow(); // three /learn visits and a full re-check
      if (fixtures === undefined) throw new Error("B9 fixtures were not created");
      const t = DICTIONARIES[c.lang];
      const s = await fixtures.seed(c.spec, c.keepTitle, c.learnerId);
      const changed = page.locator(`li a[href$="/${s.changed}"]`);
      const unchanged = page.locator(`li a[href$="/${s.unchanged}"]`);

      await useLanguage(page, c.lang);
      await signIn(page, c.email);
      await expect(page).toHaveURL(/\/learn$/);
      for (const card of [changed, unchanged]) {
        await expect(card.getByTestId("badge-earned")).toHaveCount(1);
        await expect(card).toContainText(t.learn.badgeEarned);
      }
      const before = await badgeTotal(page);
      expect(before).toBeGreaterThanOrEqual(2);
      await shot(page, `1-both-passed-${c.lang}`);

      await fixtures.upload(c.spec, c.keepTitle, s);
      await page.reload();
      await expect(unchanged.getByTestId("badge-earned")).toHaveCount(1);
      await expect(changed.getByTestId("badge-earned")).toHaveCount(0);
      await expect(changed).toContainText(t.labels.mastery.needs_refresh);
      expect(await badgeTotal(page)).toBe(before - 1);
      await shot(page, `2-after-update-${c.lang}`);

      await page.goto(s.changedPath);
      await page.getByRole("link", { name: t.learn.changes.continueToLesson }).click();
      await page.getByRole("link", { name: t.screen.startTraining }).click();
      await answerMcq(page, c.spec.right, t.screen.sure); // practice
      await page.getByRole("button", { name: t.screen.next, exact: true }).click();
      await answerMcq(page, c.spec.right, t.screen.sure); // revised exam
      await page.getByRole("link", { name: t.screen.backToProcedures }).click();
      await expect(page).toHaveURL(/\/learn$/);
      for (const card of [changed, unchanged]) await expect(card.getByTestId("badge-earned")).toHaveCount(1);
      expect(await badgeTotal(page)).toBe(before);
      await shot(page, `3-revised-exam-passed-${c.lang}`);
    });
  }
});

/**
 * F05 role/device layouts on isolated synthetic published training (e2e/f05-fixtures.ts). Each seeded
 * learner's stored device matches their role (courier phone, employee laptop, partner tablet). The row only
 * looks at screens; it never submits an answer, so no attempts or mastery are written.
 */
const LAYOUT_CASES: { role: Role; email: string; layout: string; viewport: { width: number; height: number }; skipsLesson: boolean }[] = [
  { role: "courier", email: "fahad@hungerlearn.test", layout: "video_question", viewport: { width: 390, height: 844 }, skipsLesson: true },
  { role: "employee", email: "noura@hungerlearn.test", layout: "scenario", viewport: { width: 1440, height: 900 }, skipsLesson: false },
  { role: "partner", email: "laymouna@hungerlearn.test", layout: "checklist", viewport: { width: 820, height: 1180 }, skipsLesson: false },
];

test.describe("F05 learner flow: role and device layouts", () => {
  test.describe.configure({ mode: "serial" });
  let fixtures: Fixtures | undefined;
  test.beforeAll(async () => { fixtures = await createFixtures(); });
  test.afterAll(async () => { await removeFixtures(fixtures); });

  for (const { lang, dir } of LANGS) {
    for (const c of LAYOUT_CASES) {
      row(`${c.role} sees the ${c.layout} layout (${lang})`, async (page) => {
        await page.setViewportSize(c.viewport);
        await useLanguage(page, lang);
        await signIn(page, c.email);
        await expect(page).toHaveURL(/\/learn$/);
        if (fixtures === undefined) throw new Error("F05 fixtures were not created");
        const { documentId, procedureKey } = fixtures.byRole[c.role];
        await page.goto(`/learn/${documentId}/${procedureKey}`);
        await expect(page.locator("html")).toHaveAttribute("dir", dir);
        if (!c.skipsLesson) {
          // The first visit shows the lesson; the learner starts the questions from it.
          await expect(page.locator("article[data-layout]")).toHaveCount(0);
          await page.locator('a[href$="?start=1"]').click();
        }
        const screen = page.locator("article[data-layout]");
        await expect(screen).toHaveAttribute("data-layout", c.layout);
        const t = DICTIONARIES[lang];
        // The training content is Arabic, so it reads right to left in both UI languages.
        await expect(screen.locator("fieldset")).toHaveCSS("direction", "rtl");
        if (c.layout === "video_question") {
          await expect(screen.locator("video")).toHaveAttribute("src", /^\/api\/media\//);
          await expect(screen.locator("video")).toHaveAttribute("aria-label", t.screen.lessonVideo);
          await expect(screen.getByRole("link", { name: t.learn.reviewLesson })).toHaveAttribute("href", /\?lesson=1$/);
          await expect(screen.locator("legend")).toHaveCount(1);
        }
        if (c.layout === "scenario") {
          await expect(screen.getByText(t.screen.scenario, { exact: true })).toBeVisible();
          await expect(screen.getByText("اتصل عميل غاضب", { exact: false })).toBeVisible();
          await expect(screen.getByText("اتصل عميل غاضب", { exact: false })).toHaveCSS("direction", "rtl");
        }
        if (c.layout === "checklist") {
          await expect(screen.getByText(t.screen.checklistHint, { exact: true })).toBeVisible();
          await expect(screen.locator('input[type="checkbox"]')).toHaveCount(4);
        }
        const dirOut = process.env.VERIFY_DIR;
        // The named evidence is taken inside the body, so wait for loading states here too (row() checks again).
        await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
        if (dirOut !== undefined) await page.screenshot({ path: path.join(dirOut, `F05-${c.role}-${c.layout}-${lang}.png`), fullPage: true });
      });
    }
  }
});
