/**
 * Captures the screenshots of the 90 s v2 demo from the running app (http://localhost:3000) into
 * public/shots-v2/, plus public/shots-v2/boxes.json: the box of each highlighted element in screenshot
 * pixels, so the video's highlights follow the real layout.
 * Usage: npx tsx --env-file=../web/.env.local scripts/capture-v2.ts   (reads DEMO_PASSWORD from there)
 * ONLY=name1,name2 limits the run to those shot names.
 */
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

type Viewport = { readonly width: number; readonly height: number; readonly scale: number };
type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
type ShotBoxes = Record<string, Box>;
/** One screenshot: how to reach it, what to prepare, which elements to measure. */
type Shot = {
  readonly name: string;
  readonly path: string;
  readonly fullPage: boolean;
  /** Height cap in CSS px for full-page shots (long pages are cut). */
  readonly maxHeight: number;
  readonly prepare: (page: Page) => Promise<void>;
  readonly boxes: (page: Page) => Record<string, Locator>;
};

const BASE: string = "http://localhost:3000";
const OUT: string = "public/shots-v2";
const BOXES_FILE: string = `${OUT}/boxes.json`;
const DESKTOP: Viewport = { width: 1600, height: 1000, scale: 2 };
const LAPTOP: Viewport = { width: 1440, height: 900, scale: 2 };
const PHONE: Viewport = { width: 390, height: 844, scale: 3 };
const TABLET: Viewport = { width: 1024, height: 1366, scale: 2 };

// courier-pickup-wait-v3 "التعامل مع تأخر تجهيز الطلب"; employee "اكتمال الخصمين للطلب نفسه"; partner "تغليف المشروبات للتوصيل"
const COURIER_PROC: string = "/learn/courier-pickup-wait-v3/317f67f5-f8b5-4aff-bc11-f86adb5c72e3";
const EMPLOYEE_PROC: string = "/learn/employee-duplicate-charg/ee3f9446-c940-4c57-9352-134ada0bf629";
const PARTNER_PROC: string = "/learn/partner-packing-sealing/01eb0b3d-c59d-4ead-8bac-c8f5f2a8ccb7";
/** Document cards whose title marks a test upload; hidden in the admin home shot (nothing is deleted). */
const TEST_TITLE: RegExp = /تحقق|B7|PDF v3|بدون قارئ|scanned copy|نسخة ممسوحة|verify/i;

const requireEnv = (key: string): string => {
  const value: string | undefined = process.env[key];
  if (value === undefined || value === "") throw new Error(`Missing env var ${key}`);
  return value;
};

const ONLY: readonly string[] = (process.env.ONLY ?? "").split(",").filter((n: string) => n !== "");
const wanted = (name: string): boolean => ONLY.length === 0 || ONLY.includes(name);

const noPrepare = async (): Promise<void> => {};
const noBoxes = (): Record<string, Locator> => ({});

const newContext = async (browser: Browser, viewport: Viewport, lang: "ar" | "en"): Promise<BrowserContext> => {
  const context: BrowserContext = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.scale,
    colorScheme: "light",
    locale: lang === "ar" ? "ar-SA" : "en-US",
  });
  await context.addCookies([{ name: "hl_lang", value: lang, url: BASE }]);
  return context;
};

const signIn = async (page: Page, email: string, password: string): Promise<void> => {
  await page.goto(`${BASE}/ar/signin`);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await Promise.all([
    page.waitForURL((u: URL) => !u.pathname.includes("signin"), { timeout: 30000 }),
    page.click('button[type="submit"]'),
  ]);
};

/** Box of an element in screenshot pixels (document coordinates times the device scale). */
const measure = async (locator: Locator, scale: number): Promise<Box> => {
  const box = await locator.first().evaluate((el: Element) => {
    const r: DOMRect = el.getBoundingClientRect();
    return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
  });
  return { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale };
};

const shoot = async (page: Page, viewport: Viewport, shot: Shot): Promise<ShotBoxes> => {
  await page.goto(`${BASE}${shot.path}`, { waitUntil: "networkidle" });
  // Hide the Next.js dev-tools badge so it never appears in footage.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; } video { opacity: 1 !important; }" });
  await shot.prepare(page);
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.scrollTo(0, 0));
  const height: number = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.screenshot({
    path: `${OUT}/${shot.name}.png`,
    fullPage: shot.fullPage,
    clip: shot.fullPage ? { x: 0, y: 0, width: viewport.width, height: Math.min(height, shot.maxHeight) } : undefined,
  });
  const entries: [string, Box][] = await Promise.all(
    Object.entries(shot.boxes(page)).map(async ([key, loc]: [string, Locator]): Promise<[string, Box]> => [key, await measure(loc, viewport.scale)]),
  );
  console.log(JSON.stringify({ event: "shot", name: shot.name, path: shot.path, boxes: entries.length }));
  return Object.fromEntries(entries);
};

/** Captures shots as one account (or signed out when email is null); returns their boxes by shot name. */
const captureAs = async (
  browser: Browser,
  viewport: Viewport,
  lang: "ar" | "en",
  email: string | null,
  password: string,
  allShots: readonly Shot[],
): Promise<Record<string, ShotBoxes>> => {
  const shots: readonly Shot[] = allShots.filter((s: Shot) => wanted(s.name));
  if (shots.length === 0) return {};
  const context: BrowserContext = await newContext(browser, viewport, lang);
  const page: Page = await context.newPage();
  if (email !== null) await signIn(page, email, password);
  const result: Record<string, ShotBoxes> = {};
  for (const shot of shots) result[shot.name] = await shoot(page, viewport, shot);
  await context.close();
  return result;
};

const hideTestDocuments = async (page: Page): Promise<void> => {
  await page.evaluate((source: string) => {
    const pattern: RegExp = new RegExp(source, "i");
    document.querySelectorAll("a[href*='/admin/documents/']").forEach((a: Element) => {
      const card: HTMLElement | null = a.closest("li") ?? (a as HTMLElement);
      if (pattern.test(card.textContent ?? "")) card.style.display = "none";
    });
  }, TEST_TITLE.source);
};

/** Opens the first `count` "البنود المصدر" (source clauses) toggles on a document page. */
const openSources = (count: number) => async (page: Page): Promise<void> => {
  const summaries: Locator = page.locator("details > summary").filter({ hasText: /البنود المصدر|Source clauses/ });
  const n: number = Math.min(count, await summaries.count());
  for (let i = 0; i < n; i++) await summaries.nth(i).click();
};

const openFirstReviewItem = async (page: Page): Promise<void> => {
  await page.locator("main a[href*='item='], main button").filter({ hasText: /\S{6,}/ }).nth(3).click();
  await page.waitForLoadState("networkidle");
};

const main = async (): Promise<void> => {
  const password: string = requireEnv("DEMO_PASSWORD");
  mkdirSync(OUT, { recursive: true });
  const boxes: Record<string, ShotBoxes> = existsSync(BOXES_FILE) ? (JSON.parse(readFileSync(BOXES_FILE, "utf8")) as Record<string, ShotBoxes>) : {};
  const browser: Browser = await chromium.launch({ channel: "chrome" });
  const admin: string = "admin@hungerlearn.test";
  const all: Record<string, ShotBoxes>[] = [
    await captureAs(browser, DESKTOP, "ar", admin, password, [
      {
        name: "admin-home", path: "/admin", fullPage: false, maxHeight: 0, prepare: hideTestDocuments,
        boxes: (p: Page) => ({ upload: p.locator("form").filter({ has: p.locator('input[type="file"]') }), firstDoc: p.locator("a[href*='/admin/documents/']") }),
      },
      {
        name: "doc-v3", path: "/admin/documents/courier-pickup-wait-v3", fullPage: true, maxHeight: 2400, prepare: openSources(2),
        boxes: (p: Page) => ({
          steps: p.getByText("قراءة المستند").locator("xpath=ancestor::ol[1] | ancestor::ul[1]"),
          title: p.locator("h1"),
          proc2: p.getByText("إجراءات التعامل مع الطلبات في الفرع").locator("xpath=ancestor::article[1] | ancestor::li[1]"),
        }),
      },
      {
        name: "doc-v2", path: "/admin/documents/courier-pickup-wait", fullPage: true, maxHeight: 1900, prepare: noPrepare,
        boxes: (p: Page) => ({
          changed: p.getByText("ما الذي تغيّر في هذه النسخة؟").locator("xpath=ancestor::section[1]"),
          uploadCount: p.getByText(/الرفع رقم 2 من 2/),
          flag: p.getByText("contradiction").locator("xpath=.."),
        }),
      },
      {
        name: "review", path: "/admin/review", fullPage: false, maxHeight: 0, prepare: openFirstReviewItem,
        boxes: noBoxes,
      },
      { name: "scoreboard", path: "/admin/scoreboard", fullPage: false, maxHeight: 0, prepare: noPrepare, boxes: noBoxes },
    ]),
    await captureAs(browser, DESKTOP, "ar", null, password, [
      { name: "landing-ar", path: "/ar", fullPage: false, maxHeight: 0, prepare: noPrepare, boxes: noBoxes },
    ]),
    await captureAs(browser, DESKTOP, "en", null, password, [
      { name: "landing-en", path: "/en", fullPage: false, maxHeight: 0, prepare: noPrepare, boxes: noBoxes },
    ]),
    await captureAs(browser, PHONE, "ar", "haya@hungerlearn.test", password, [
      {
        name: "courier-q", path: `${COURIER_PROC}?start=1`, fullPage: true, maxHeight: 1200, prepare: noPrepare,
        boxes: (p: Page) => ({ video: p.locator("video"), confidence: p.getByText("ما مدى ثقتك بإجابتك؟").locator("xpath=.."), options: p.locator("fieldset, [role=radiogroup]") }),
      },
      { name: "courier-home", path: "/learn", fullPage: true, maxHeight: 1400, prepare: noPrepare, boxes: noBoxes },
    ]),
    await captureAs(browser, LAPTOP, "ar", "munira@hungerlearn.test", password, [
      {
        name: "employee-q", path: `${EMPLOYEE_PROC}?start=1`, fullPage: false, maxHeight: 0, prepare: noPrepare,
        boxes: (p: Page) => ({ scene: p.getByText("الموقف").locator("xpath=.."), confidence: p.getByText("ما مدى ثقتك بإجابتك؟").locator("xpath=..") }),
      },
    ]),
    await captureAs(browser, TABLET, "ar", "alsunbula@hungerlearn.test", password, [
      { name: "partner-q", path: `${PARTNER_PROC}?start=1`, fullPage: false, maxHeight: 0, prepare: noPrepare, boxes: noBoxes },
    ]),
  ];
  // admin-home-en needs the English UI: capture it in its own English context.
  const en: Record<string, ShotBoxes> = await captureAs(browser, DESKTOP, "en", admin, password, [
    { name: "admin-home-en", path: "/admin", fullPage: false, maxHeight: 0, prepare: hideTestDocuments, boxes: noBoxes },
  ]);
  await browser.close();
  const merged: Record<string, ShotBoxes> = Object.assign(boxes, ...all, en);
  writeFileSync(BOXES_FILE, `${JSON.stringify(merged, null, 2)}\n`);
};

main().catch((error: Error) => {
  console.error(error);
  process.exit(1);
});
