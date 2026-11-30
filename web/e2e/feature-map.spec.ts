import { mkdir, rm, writeFile } from "node:fs/promises";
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
const SUPERVISOR_EMAIL = "supervisor@hungerlearn.test";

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
 * Signs up a fresh learner of this role. The join rate limit (5 tries a minute per account) lives in the
 * server's memory, so a seeded account would carry tries over from an earlier run within the same minute.
 */
async function signUpFresh(page: Page, role: "courier" | "employee", label: string): Promise<void> {
  await page.goto("/signup");
  await page.locator(`label:has(input[name="role"][value="${role}"])`).click();
  await page.locator('input[name="nameEn"]').fill(`Verify ${role}`);
  await page.locator('select[name="branch"]').selectOption({ index: 1 });
  await page.locator('input[name="email"]').fill(`verify-${label}-${Date.now()}@verify.hungerlearn.test`);
  await page.locator('input[name="password"]').fill("a-long-enough-password");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/learn$/);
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

    row(`supervisor signs in, reaches /supervisor and cannot open /admin or /learn (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, SUPERVISOR_EMAIL);
      await expect(page).toHaveURL(/\/supervisor$/);
      // A signed-in account sent to sign-in is sent on to its own home page.
      await page.goto("/learn");
      await expect(page).toHaveURL(/\/supervisor$/);
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/signin$/);
    });

    row(`learner signs in, reaches /learn and cannot open /supervisor or /admin (${lang})`, async (page) => {
      await useLanguage(page, lang);
      await signIn(page, LEARNER_EMAIL);
      await expect(page).toHaveURL(/\/learn$/);
      await page.goto("/supervisor");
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
    for (const path of ["/admin", "/admin/review", "/admin/readiness", "/admin/scoreboard", "/admin/supervisors", "/supervisor", "/learn"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/signin$/);
    }
  });
});

test.describe("F13 supervisor teams: invite link sets role, branch and team; personal invite from the inbox", () => {
  for (const { lang } of LANGS) {
    row(`a supervisor makes a team, a one-use link signs one person up into it, and invites an existing learner (${lang})`, async (page) => {
      const browser = page.context().browser();
      if (browser === null) throw new Error("F13 needs a browser to open a second, signed-out context");
      const stamp = Date.now();
      const team = `Verify team ${lang} ${stamp}`;
      await useLanguage(page, lang);
      await signIn(page, SUPERVISOR_EMAIL);
      await expect(page).toHaveURL(/\/supervisor$/);
      await page.locator('input[name="name"]').fill(team);
      await page.locator('select[name="role"]').selectOption("courier");
      await page.locator('select[name="branch"]').selectOption({ index: 1 });
      await page.getByRole("button", { name: DICTIONARIES[lang].supervisor.createGroup }).click();
      const card = page.locator("section", { has: page.getByRole("heading", { name: team }) });
      await expect(card).toBeVisible();
      await card.locator('input[name="maxUses"]').fill("1");
      await card.getByRole("button", { name: DICTIONARIES[lang].supervisor.createLink }).click();
      const link = await card.getByTestId("invite-link").locator("input").inputValue();
      expect(link).toContain("/signup?invite=");

      // A new person opens the link: no role or branch fields; the invite decides them.
      const visitor = await browser.newContext({ baseURL: new URL(link).origin });
      const joiner = await visitor.newPage();
      await useLanguage(joiner, lang);
      await joiner.goto(link);
      await expect(joiner.getByTestId("signup-invite")).toContainText(team);
      await expect(joiner.locator('input[name="role"]')).toHaveCount(0);
      await expect(joiner.locator('select[name="branch"]')).toHaveCount(0);
      await joiner.locator('input[name="nameEn"]').fill("Verify Invited");
      await joiner.locator('input[name="email"]').fill(`verify-invited-${lang}-${stamp}@verify.hungerlearn.test`);
      await joiner.locator('input[name="password"]').fill("a-long-enough-password");
      await joiner.locator('form button[type="submit"]').click();
      await expect(joiner).toHaveURL(/\/learn$/);
      await joiner.locator('form button[type="submit"]', { hasText: DICTIONARIES[lang].common.signOut }).click();
      // The link was for one person: it is closed now.
      await joiner.goto(link);
      await expect(joiner.getByTestId("invite-closed")).toBeVisible();

      // Someone who already has an account gets a personal invite in their inbox and accepts it there.
      const existingEmail = `verify-existing-${lang}-${stamp}@verify.hungerlearn.test`;
      await joiner.goto("/signup");
      await joiner.locator('label:has(input[name="role"][value="courier"])').click();
      await joiner.locator('input[name="nameEn"]').fill("Verify Existing");
      await joiner.locator('select[name="branch"]').selectOption({ index: 1 });
      await joiner.locator('input[name="email"]').fill(existingEmail);
      await joiner.locator('input[name="password"]').fill("a-long-enough-password");
      await joiner.locator('form button[type="submit"]').click();
      await expect(joiner).toHaveURL(/\/learn$/);

      await page.reload();
      const cardAgain = page.locator("section", { has: page.getByRole("heading", { name: team }) });
      await cardAgain.locator('input[name="email"]').fill(existingEmail);
      await cardAgain.getByRole("button", { name: DICTIONARIES[lang].supervisor.send }).click();
      await expect(cardAgain.getByText(DICTIONARIES[lang].supervisor.outcomes.sent)).toBeVisible();

      await joiner.goto("/inbox");
      await joiner.getByTestId("inbox-list").getByRole("link").first().click();
      await expect(joiner.getByTestId("group-invite")).toContainText(team);
      await joiner.getByRole("button", { name: DICTIONARIES[lang].supervisor.accept.submit }).click();
      await expect(joiner.getByText(DICTIONARIES[lang].supervisor.accept.joined)).toBeVisible();
      await visitor.close();

      await page.reload();
      const members = page.locator("section", { has: page.getByRole("heading", { name: team }) }).getByTestId("group-members");
      await expect(members).toContainText("Verify Invited");
      await expect(members).toContainText("Verify Existing");
    });
  }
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
      // "Needs training" shows at most 20 rows; "Show all (N)" opens the rest with the same filters (?all=1).
      const r = DICTIONARIES[lang].admin.readiness;
      const card = page.locator("section").filter({ has: page.getByRole("heading", { name: r.needsTraining }) });
      const total = Number((await card.getByRole("heading").innerText()).match(/\((\d+)\)/)?.[1]);
      expect(Number.isInteger(total)).toBe(true);
      await expect(card.locator("tbody tr")).toHaveCount(Math.min(total, 20));
      const showAll = card.getByRole("link", { name: r.showAll(total) });
      if (total > 20) {
        await showAll.click();
        await expect(page).toHaveURL(/[?&]all=1/);
        await expect(card.locator("tbody tr")).toHaveCount(total);
      } else {
        await expect(showAll).toHaveCount(0);
      }
      const dirOut = process.env.VERIFY_DIR;
      if (dirOut !== undefined) await page.screenshot({ path: path.join(dirOut, `F06-readiness-${lang}.png`), fullPage: true });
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
    ar: { whatChanged: "ما الذي تغيّر؟", from: "الرفع رقم 1", to: "الرفع رقم 2", toSkipped: "الرفع رقم 3", continue: "تابع إلى الدرس", start: "ابدأ التدريب", sure: "متأكد", next: "التالي", refresh: "يحتاج إعادة تدريب", review: "راجع ما تغيّر", retake: "تمرّن وأعد الاختبار", seeResult: "اعرض نتيجتك", failed: "نتيجتك 0 من 1", passed: "نتيجتك 1 من 1" },
    en: { whatChanged: "What changed?", from: "Upload 1", to: "Upload 2", toSkipped: "Upload 3", continue: "Continue to the lesson", start: "Start training", sure: "I'm sure", next: "Next", refresh: "Needs a refresher", review: "Review what changed", retake: "Practise and retake", seeResult: "See your result", failed: "You got 0 of 1", passed: "You got 1 of 1" },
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

      await page.goto(s.path); // the round ended below the pass mark: the result waits for a retake
      await expect(page.getByTestId("exam-score")).toHaveText(ui.failed);
      await expect(page.getByRole("link", { name: ui.review })).toBeVisible(); // What changed stays one click away
      await page.getByRole("link", { name: ui.retake }).click();
      await answerMcq(page, r.spec.right, ui.sure); // practice of the missed rule
      await page.getByRole("button", { name: ui.next, exact: true }).click();
      await answerMcq(page, r.spec.right, ui.sure); // exam, right
      await page.getByRole("button", { name: ui.seeResult }).click();
      await expect(page.getByTestId("exam-score")).toHaveText(ui.passed);
      await page.goto("/learn");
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

      // F12 inbox: the update reaches the learner's inbox; the message opens "What changed"; mark all as read clears the bell.
      await expect(page.getByTestId("inbox-unread").filter({ visible: true })).toBeVisible();
      await page.getByTestId("inbox-bell").filter({ visible: true }).click();
      await expect(page).toHaveURL(/\/inbox$/);
      const message = page.getByTestId("inbox-list").locator(`a[href$="/${s.changed}?changes=1"]`);
      await expect(message).toHaveCount(1);
      const inboxShots = process.env.VERIFY_DIR;
      if (inboxShots !== undefined) await page.screenshot({ path: path.join(inboxShots, `F12-inbox-${c.lang}.png`), fullPage: true });
      await page.getByRole("button", { name: t.inbox.markAllRead }).click();
      // Next keeps the previous page (and its header) hidden in the DOM for back/forward: count the visible bell only.
      await expect(page.getByTestId("inbox-unread").filter({ visible: true })).toHaveCount(0);
      await message.click();
      await page.getByRole("link", { name: t.learn.changes.continueToLesson }).click();
      await page.getByRole("link", { name: t.screen.startTraining }).click();
      await answerMcq(page, c.spec.right, t.screen.sure); // practice
      await page.getByRole("button", { name: t.screen.next, exact: true }).click();
      await answerMcq(page, c.spec.right, t.screen.sure); // revised exam
      await page.getByRole("button", { name: t.screen.seeResult }).click();
      await expect(page.getByTestId("exam-score")).toHaveText(t.learn.result.score(1, 1));
      await page.goto("/learn");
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
          // The partner lesson's video waits for a clip (F04): the lesson is read without a player.
          if (c.role === "partner") await expect(page.locator("video")).toHaveCount(0);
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

test.describe("F05 learner flow: timer on a tap, feedback without clause ids, result after the round, not-found", () => {
  test.describe.configure({ mode: "serial" });
  let fixtures: Fixtures | undefined;
  test.beforeAll(async () => { fixtures = await createFixtures(); });
  test.afterAll(async () => { await removeFixtures(fixtures); });

  for (const { lang } of LANGS) {
    row(`a courier practises, lets the timed exam run out and sees the result; a bad URL is not found (${lang})`, async (page) => {
      test.setTimeout(90_000);
      if (fixtures === undefined) throw new Error("F05 fixtures were not created");
      const t = DICTIONARIES[lang];
      const { documentId, procedureKey } = fixtures.byRole.courier;
      await page.setViewportSize({ width: 390, height: 844 });
      await useLanguage(page, lang);
      await signUpFresh(page, "courier", `f05-timer-${lang}`);
      await page.goto(`/learn/${documentId}/${procedureKey}`);
      const screen = page.locator("article[data-layout]");

      // Practice (mcq): the feedback reaches the learner without the clause id the generator wrote.
      await screen.getByText("أبلغ الدعم فورًا").click();
      await screen.getByRole("button", { name: t.screen.sure, exact: true }).click();
      await expect(screen.getByText("راجع البند المذكور في الدليل.")).toBeVisible();
      await expect(screen.getByText("(C1)", { exact: false })).toHaveCount(0);
      await screen.getByRole("button", { name: t.screen.next }).click();

      // Timed exam: the scene waits for the tap; no options and no countdown before it.
      const start = page.getByRole("button", { name: t.screen.startTimer });
      await expect(start).toBeVisible();
      await expect(page.locator("article[data-layout] fieldset")).toHaveCount(0);
      await expect(page.getByText(t.common.seconds(20))).toHaveCount(0);
      await start.click();
      await expect(page.locator("article[data-layout] fieldset")).toBeVisible();
      await expect(page.getByText(t.common.seconds(20))).toBeVisible();
      // Running out is "Time's up", and the round's last answer leads to the result.
      await expect(page.getByText(t.screen.timeUp)).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: t.screen.seeResult }).click();
      await expect(page.getByTestId("exam-score")).toHaveText(t.learn.result.score(0, 1));
      await expect(page.getByRole("link", { name: t.learn.reviewLesson })).toBeVisible();
      const dirOut = process.env.VERIFY_DIR;
      if (dirOut !== undefined) await page.screenshot({ path: path.join(dirOut, `F05-timer-result-${lang}.png`), fullPage: true });

      await page.goto(`/learn/${documentId}/no-such-procedure`);
      await expect(page.getByText(t.errors.notFound)).toBeVisible();
      await page.goto(`/learn/no-such-document/${procedureKey}`);
      await expect(page.getByText(t.errors.notFound)).toBeVisible();
      if (dirOut !== undefined) await page.screenshot({ path: path.join(dirOut, `F05-not-found-${lang}.png`), fullPage: true });
    });
  }
});

test.describe("F04 a lesson video that waits for a clip is \"Not made yet\", never \"Failed\"", () => {
  let fixtures: Fixtures | undefined;
  test.beforeAll(async () => { fixtures = await createFixtures(); });
  test.afterAll(async () => { await removeFixtures(fixtures); });

  for (const { lang } of LANGS) {
    row(`the review page shows the waiting video with the clip it needs (${lang})`, async (page) => {
      if (fixtures === undefined) throw new Error("F04 fixtures were not created");
      const t = DICTIONARIES[lang];
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      await page.goto(`/admin/review?item=${fixtures.byRole.partner.lessonItemId}`);
      const waiting = page.getByTestId("video-waiting");
      await expect(page.getByText(`${t.admin.review.video} · ${t.labels.video.waiting}`)).toBeVisible();
      await expect(waiting).toContainText("packing-seal.mp4");
      await expect(page.getByText(t.labels.video.failed, { exact: true })).toHaveCount(0);
      const dirOut = process.env.VERIFY_DIR;
      if (dirOut !== undefined) await page.screenshot({ path: path.join(dirOut, `F04-video-waiting-${lang}.png`), fullPage: true });
    });
  }
});

test.describe("F09 live training session: open, join with the code, live board, close", () => {
  test.describe.configure({ mode: "serial" });
  let fixtures: Fixtures | undefined;
  test.beforeAll(async () => { fixtures = await createFixtures(); });
  test.afterAll(async () => { await removeFixtures(fixtures); });

  for (const { lang } of LANGS) {
    row(`an admin opens a session, a courier joins with the code, another role is refused and rate-limited, a learner can't open the board, closing ends it (${lang})`, async (page) => {
      if (fixtures === undefined) throw new Error("F09 fixtures were not created");
      const t = DICTIONARIES[lang];
      const courierDoc = fixtures.byRole.courier.documentId;
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      await page.goto("/admin/sessions");
      await page.locator('input[name="title"]').fill(`F09 ${lang}`);
      await page.locator('select[name="documentId"]').selectOption(courierDoc);
      await expect(page.locator('input[name="procedureKey"]').first()).toBeChecked();
      await page.locator("form").filter({ has: page.locator('select[name="documentId"]') }).locator('button[type="submit"]').click();
      await expect(page).toHaveURL(/\/admin\/sessions\/[0-9a-f-]{36}$/);
      const sessionUrl = page.url();
      const code = (await page.locator("p.num").first().innerText()).trim();
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
      await expect(page.getByText(t.sessions.noMembers)).toBeVisible();

      const learner = await page.context().browser()?.newContext({ baseURL: new URL(sessionUrl).origin, locale: "ar-SA" });
      if (learner === undefined) throw new Error("no browser for the learner context");
      const lp = await learner.newPage();
      await useLanguage(lp, lang);
      await signUpFresh(lp, "courier", `f09-courier-${lang}`);
      // Live sessions are off the menus (meeting links replace them, plan 1.8); the join page stays reachable by URL.
      await lp.goto("/learn/join");
      await lp.locator('input[name="code"]').fill(code.toLowerCase());
      await lp.locator("form").filter({ has: lp.locator('input[name="code"]') }).locator('button[type="submit"]').click();
      await expect(lp.getByText(t.sessions.join.joined)).toBeVisible();
      await expect(lp.getByText(`F09 ${lang}`)).toBeVisible();

      const partner = await page.context().browser()?.newContext({ baseURL: new URL(sessionUrl).origin, locale: "ar-SA" });
      if (partner === undefined) throw new Error("no browser for the partner context");
      const pp = await partner.newPage();
      await useLanguage(pp, lang);
      await signUpFresh(pp, "employee", `f09-employee-${lang}`);
      await pp.goto("/learn/join");
      await pp.locator('input[name="code"]').fill(code);
      await pp.locator("form").filter({ has: pp.locator('input[name="code"]') }).locator('button[type="submit"]').click();
      const partnerJoin = pp.locator("form").filter({ has: pp.locator('input[name="code"]') });
      await expect(partnerJoin.getByRole("alert")).toHaveText(t.sessions.errors.role);
      // Tries 2-5 with a wrong code are answered; the 6th inside a minute is refused by the rate limit.
      for (let attempt = 2; attempt <= 6; attempt += 1) {
        await pp.locator('input[name="code"]').fill(attempt === 6 ? code : "ZZZZZZ");
        // Wait for the server action's answer: the alert text repeats, so it alone cannot tell tries apart.
        await Promise.all([
          pp.waitForResponse((r) => r.request().method() === "POST"),
          partnerJoin.locator('button[type="submit"]').click(),
        ]);
        await expect(partnerJoin.getByRole("alert"), `join try ${attempt}`).toHaveText(attempt === 6 ? t.sessions.errors.tooMany : t.sessions.errors.code);
      }

      // The board is admin-only: a signed-in learner who opens its URL is sent away and never sees it.
      for (const adminPath of [new URL(sessionUrl).pathname, "/admin/sessions"]) {
        // The guard runs inside the page's Suspense boundary, so the redirect arrives in the stream and replaces
        // the navigation; wait for the commit only, then for where the learner lands.
        await lp.goto(adminPath, { waitUntil: "commit" });
        await expect(lp).toHaveURL(/\/learn$/);
        await expect(lp.getByText(code)).toHaveCount(0);
      }

      // The admin's board polls every 5 s; the courier appears without a manual reload.
      await expect(page.locator("table tbody tr")).toHaveCount(1, { timeout: 15_000 });
      await page.getByRole("button", { name: t.sessions.close }).click();
      await expect(page.getByText(t.sessions.closedNote)).toBeVisible();
      await page.goto("/admin/sessions/not-a-session-id");
      await expect(page.getByText(t.errors.notFound)).toBeVisible();

      await lp.goto("/learn/join");
      await lp.locator('input[name="code"]').fill(code);
      await lp.locator("form").filter({ has: lp.locator('input[name="code"]') }).locator('button[type="submit"]').click();
      await expect(lp.locator("form").filter({ has: lp.locator('input[name="code"]') }).getByRole("alert")).toHaveText(t.sessions.errors.code);
      await learner.close();
      await partner.close();
    });
  }
});

test.describe("F10 share a lesson by link: create, open without an account, revoke", () => {
  test.describe.configure({ mode: "serial" });
  let fixtures: Fixtures | undefined;
  test.beforeAll(async () => { fixtures = await createFixtures(); });
  test.afterAll(async () => { await removeFixtures(fixtures); });

  for (const { lang } of LANGS) {
    row(`an admin shares a published lesson; a visitor without an account sees only that lesson; revoking ends it (${lang})`, async (page) => {
      if (fixtures === undefined) throw new Error("F10 fixtures were not created");
      const t = DICTIONARIES[lang];
      // The courier lesson is the first fixture item (f05-fixtures creates the lesson before the questions).
      const lessonId = fixtures.itemIds[0];
      await useLanguage(page, lang);
      await signIn(page, ADMIN_EMAIL);
      await expect(page).toHaveURL(/\/admin$/);
      await page.goto("/admin/share");
      const card = page.locator("li").filter({ has: page.locator(`input[name="itemId"][value="${lessonId}"]`) });
      await card.locator('select[name="days"]').selectOption("1");
      await card.locator('button[type="submit"]').click();
      const urlBox = card.locator("input[data-share-url]");
      await expect(urlBox).toBeVisible();
      const shareUrl = await urlBox.inputValue();
      expect(shareUrl).toMatch(/\/s\/[A-Za-z0-9_-]{43}$/);

      const visitorContext = await page.context().browser()?.newContext({ baseURL: new URL(shareUrl).origin, locale: "ar-SA" });
      if (visitorContext === undefined) throw new Error("no browser for the visitor context");
      const visitor = await visitorContext.newPage();
      await useLanguage(visitor, lang);
      const response = await visitor.goto(shareUrl);
      const headers = response?.headers() ?? {};
      // proxy.ts asks for "private, no-store"; Next answers a dynamic page with "no-store" alone, which is stricter.
      expect(headers["cache-control"]).toContain("no-store");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-robots-tag"]).toContain("noindex");
      await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("التعامل مع تأخر الطلب");
      await expect(visitor.getByText(t.share.page.fromProcedure)).toBeVisible();
      await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      // Nothing leads into the app: no link at all, and no learner data.
      await expect(visitor.locator("a")).toHaveCount(0);
      await expect(visitor.locator("video")).toHaveAttribute("src", /\/api\/share\/[A-Za-z0-9_-]{43}\/video$/);
      // The live video route: a small stand-in file at the fixture's video path (no MP4 is rendered off the GPU
      // machine), fetched by range like a player does, carries the share headers.
      const videoPath = new URL(shareUrl).pathname.replace("/s/", "/api/share/") + "/video";
      const standIn = path.join(process.env.MEDIA_OUT_DIR ?? "", `${fixtures.byRole.courier.documentId}.mp4`);
      // The media folder exists only once a render ran; on a fresh CI runner it has to be created first.
      await mkdir(path.dirname(standIn), { recursive: true });
      await writeFile(standIn, Buffer.from("e2e stand-in video"));
      try {
        const live = await visitor.request.get(videoPath, { headers: { range: "bytes=0-1" } });
        expect(live.status()).toBe(206);
        expect(live.headers()["cache-control"]).toBe("private, no-store");
        expect(live.headers()["referrer-policy"]).toBe("no-referrer");
        expect(live.headers()["x-robots-tag"]).toContain("noindex");
      } finally {
        await rm(standIn, { force: true });
      }
      await visitor.screenshot({ path: test.info().outputPath(`shared-lesson-${lang}.png`), fullPage: true });

      await page.reload();
      // The card also lists links from earlier runs (revoked); this run's link is the only active one.
      const active = card.locator("ul li").filter({ hasText: t.share.state.active });
      await expect(active).toHaveCount(1);
      await expect(active.getByText(t.share.views(1))).toBeVisible();
      await active.getByRole("button", { name: t.share.revoke }).click();
      await expect(card.locator("ul li").filter({ hasText: t.share.state.active })).toHaveCount(0);

      await visitor.goto(shareUrl);
      await expect(visitor.getByText(t.errors.notFound)).toBeVisible();
      await expect(visitor.getByRole("heading", { level: 1 })).toHaveCount(0);
      const video = await visitor.request.get(videoPath);
      expect(video.status()).toBe(404);
      const garbage = await visitor.request.get("/api/share/not-a-token/video");
      expect(garbage.status()).toBe(404);
      await visitorContext.close();
    });
  }
});

test.describe("F11 team knowledge base: ask, review, answer, promote", () => {
  test.describe.configure({ mode: "serial" });
  let fixtures: Fixtures | undefined;
  test.beforeAll(async () => { fixtures = await createFixtures(); });
  test.afterAll(async () => { await removeFixtures(fixtures); });

  for (const { lang } of LANGS) {
    row(`a courier asks a question; it shows only after review; the trainer's answer reaches the team and can be promoted (${lang})`, async (page) => {
      if (fixtures === undefined) throw new Error("F11 fixtures were not created");
      const t = DICTIONARIES[lang];
      const k = t.knowledge;
      const { documentId, procedureKey } = fixtures.byRole.courier;
      // Markup in a post must show as text, never as HTML.
      const question = `<b>F11 ${lang}</b> what if the restaurant is closed? ${Date.now()}`;
      const answer = `Call support and wait for their decision (${lang}).`;

      await useLanguage(page, lang);
      await signUpFresh(page, "courier", `f11-${lang}`);
      await page.goto(`/learn/${documentId}/${procedureKey}`);
      const section = page.locator("section[aria-labelledby='team-knowledge']");
      await section.locator('textarea[name="body"]').fill(question);
      await section.locator('button[type="submit"]').click();
      await expect(section.getByText(k.sent)).toBeVisible();
      await expect(section.getByText(question)).toBeVisible();
      await expect(section.getByText(k.pendingTitle)).toBeVisible();
      const learnerUrl = page.url();

      // The admin reviews it in a separate browser context.
      const adminContext = await page.context().browser()?.newContext({ baseURL: new URL(learnerUrl).origin, locale: "ar-SA" });
      if (adminContext === undefined) throw new Error("no browser for the admin context");
      const admin = await adminContext.newPage();
      await useLanguage(admin, lang);
      await signIn(admin, ADMIN_EMAIL);
      await expect(admin).toHaveURL(/\/admin$/);
      await admin.goto("/admin/knowledge");
      const card = admin.locator("li").filter({ hasText: question });
      await card.getByRole("button", { name: k.admin.approve }).click();
      await expect(card.getByRole("button", { name: k.admin.approve })).toHaveCount(0);
      await card.locator('textarea[name="body"]').fill(answer);
      await card.getByRole("button", { name: k.admin.sendAnswer }).click();
      await expect(card.getByText(answer)).toBeVisible();
      await card.getByRole("button", { name: k.admin.promote }).click();
      await expect(card.getByText(k.admin.promoted)).toBeVisible();
      // The document page's "feedback for the next version" needs docproc's tables, which the disposable e2e
      // database lacks; db/tests/knowledge.test.ts covers promotedFeedback, and the PR shows it on the dev database.
      await adminContext.close();

      await page.reload();
      await expect(section.getByText(question)).toBeVisible();
      await expect(section.getByText(answer)).toBeVisible();
      await expect(section.locator("b")).toHaveCount(0);
      // Learners never see who wrote a post (the admin page does).
      await expect(section.getByText("Verify courier")).toHaveCount(0);
      await expect(section.getByText(k.pendingTitle)).toHaveCount(0);
      await section.screenshot({ path: test.info().outputPath(`learner-knowledge-${lang}.png`) });
    });
  }
});
