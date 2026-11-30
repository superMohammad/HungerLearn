import type React from "react";
import { AbsoluteFill, Img, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import type { SceneSfx } from "../components/SoundTrack";
import { Tap } from "../components/Tap";
import { COLORS, FONTS, progress } from "../theme";
import { DEMO_CONFIDENT_WRONG, DEMO_READINESS, EVAL_DOCUMENTS, type EvalDocument, MEASURED, V2_CHANGE, type BranchReadiness } from "./stats";
import { BrowserShot, boxOf, Card, CountUp, focusOn, Glow, Headline, SourceNote, Stage, Subline, usePop } from "./ui";

const SHOT_W = 1600;
const SHOT_H = 720;
const SHOT_TOP = 190;
const VIEW_W = SHOT_W;

const shot = (name: string): string => `shots-v2/${name}.png`;

const Check: React.FC<{ readonly t: number; readonly size: number }> = ({ t, size }) => (
  <span
    style={{
      width: size,
      height: size,
      borderRadius: size / 2,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: t > 0.5 ? COLORS.yellow : "rgba(255,247,224,0.12)",
      color: COLORS.ink,
      fontSize: size * 0.6,
      fontWeight: 700,
      scale: `${0.6 + t * 0.4}`,
    }}
  >
    {t > 0.5 ? "✓" : ""}
  </span>
);

/* ---------- 03 Upload ---------- */

type FileCard = { readonly label: string; readonly ext: string; readonly x: number; readonly rot: number };
const FILES: readonly FileCard[] = [
  { label: "ملف Word", ext: "DOCX", x: -420, rot: -8 },
  { label: "ملف PDF", ext: "PDF", x: 0, rot: 3 },
  { label: "ورقة ممسوحة", ext: "SCAN", x: 420, rot: 9 },
];

export const UPLOAD_V2_SFX: readonly SceneSfx[] = [
  { at: 10, sound: "page-turn", volume: 0.5 },
  { at: 22, sound: "page-turn", volume: 0.4 },
  { at: 34, sound: "page-turn", volume: 0.4 },
  { at: 92, sound: "mouse-click", volume: 0.6 },
];

export const UploadV2: React.FC = () => {
  const frame = useCurrentFrame();
  const out = progress(frame, 62, 20);
  const upload = boxOf("admin-home", "upload");
  return (
    <Stage>
      <Headline text="ارفع دليل الإجراءات كما هو" highlight={["كما", "هو"]} at={4} />
      {frame < 86 ? (
        <AbsoluteFill style={{ opacity: 1 - out }}>
          {FILES.map((f: FileCard, i: number) => {
            const t = progress(frame, 8 + i * 12, 26);
            return (
              <Card
                key={f.ext}
                style={{
                  position: "absolute",
                  left: 960 - 160 + f.x,
                  top: 380,
                  width: 320,
                  height: 400,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 26,
                  opacity: t,
                  translate: `0px ${(1 - t) * 260 - out * 120}px`,
                  rotate: `${f.rot * t}deg`,
                  scale: `${1 - out * 0.3}`,
                }}
              >
                <span dir="ltr" style={{ fontFamily: FONTS.mono, fontSize: 64, color: COLORS.yellow }}>{f.ext}</span>
                <span style={{ fontSize: 42, fontWeight: 700 }}>{f.label}</span>
              </Card>
            );
          })}
        </AbsoluteFill>
      ) : null}
      {frame >= 70 ? (
        <Sequence from={70} layout="none">
          <BrowserShot
            src={shot("admin-home")}
            url="hungerlearn.app/admin"
            imageWidth={3200}
            imageHeight={2000}
            width={SHOT_W}
            height={SHOT_H}
            top={SHOT_TOP}
            keys={[{ frame: 0, cx: 1600, cy: 1000, scale: 0.5 }, focusOn(40, upload, VIEW_W, 0.62)]}
          >
            <Glow box={upload} from={34} to={200} pad={16} />
            <Tap x={upload.x + upload.w / 2} y={upload.y + upload.h - 70} atFrame={22} />
          </BrowserShot>
        </Sequence>
      ) : null}
      <Subline text="Word أو PDF أو صورة ممسوحة… بالعربي أو بالإنجليزي" highlight={["صورة", "ممسوحة…"]} at={96} />
    </Stage>
  );
};

/* ---------- 04 Reading ---------- */

export const READ_V2_SFX: readonly SceneSfx[] = [
  { at: 40, sound: "switch", volume: 0.4 },
  { at: 130, sound: "whip", volume: 0.35 },
  { at: 175, sound: "ding", volume: 0.25 },
];

export const ReadV2: React.FC = () => {
  const steps = boxOf("doc-v3", "steps");
  const proc = boxOf("doc-v3", "proc2");
  return (
    <Stage>
      <Headline text="يقرأ الدليل ويقسّمه إلى إجراءات وقواعد" highlight={["إجراءات", "وقواعد"]} at={4} />
      <BrowserShot
        src={shot("doc-v3")}
        url="hungerlearn.app/admin/documents"
        imageWidth={3200}
        imageHeight={4800}
        width={SHOT_W}
        height={SHOT_H}
        top={SHOT_TOP}
        keys={[
          { frame: 0, cx: 1600, cy: 700, scale: 0.5 },
          focusOn(34, steps, VIEW_W, 0.9),
          focusOn(110, steps, VIEW_W, 0.9),
          { frame: 150, cx: proc.x + proc.w / 2, cy: proc.y + 520, scale: (VIEW_W * 0.95) / proc.w },
        ]}
      >
        <Glow box={steps} from={40} to={112} pad={14} />
        <Glow box={{ x: proc.x, y: proc.y + 230, w: proc.w, h: 620 }} from={170} to={400} pad={10} />
      </BrowserShot>
      <Subline text="وكل قاعدة تبقى مربوطة بجملتها الأصلية من الدليل" highlight={["جملتها", "الأصلية"]} at={160} />
    </Stage>
  );
};

/* ---------- 05 Making the training ---------- */

const FORMATS: readonly string[] = ["اختيار من متعدد", "قرار في وقت محدد", "حدّد الخطأ", "رتّب الخطوات", "قائمة تحقق"];
const CHECKS: readonly string[] = ["الاقتباس مطابق للدليل حرفياً", "الأرقام مطابقة: الدقائق والمبالغ", "ذكاء اصطناعي ثانٍ يراجع كل سؤال", "الصياغة والتنسيق سليمة"];
const CHECK_AT = 92;
const CHECK_GAP = 22;

export const MAKE_V2_SFX: readonly SceneSfx[] = [
  ...FORMATS.map((_: string, i: number): SceneSfx => ({ at: 22 + i * 9, sound: "switch", volume: 0.3 })),
  ...CHECKS.map((_: string, i: number): SceneSfx => ({ at: CHECK_AT + i * CHECK_GAP + 6, sound: "mouse-click", volume: 0.45 })),
  { at: 188, sound: "ding", volume: 0.35 },
];

export const MakeV2: React.FC = () => {
  const frame = useCurrentFrame();
  const gate = usePop(184);
  return (
    <Stage>
      <Headline text="يكتب التدريب… ثم يفحص كل سؤال" highlight={["يفحص"]} at={4} />
      <div dir="rtl" style={{ position: "absolute", top: 250, right: 150, width: 620, display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ fontFamily: FONTS.arabic, fontSize: 34, color: COLORS.muted, opacity: usePop(14) }}>خمسة أنواع من الأسئلة</div>
        {FORMATS.map((f: string, i: number) => {
          const t = progress(frame, 20 + i * 9, 20);
          return (
            <Card key={f} style={{ padding: "22px 34px", fontSize: 40, fontWeight: 700, opacity: t, translate: `${(1 - t) * -80}px 0px` }}>
              {f}
            </Card>
          );
        })}
      </div>
      <Card style={{ position: "absolute", top: 250, left: 150, width: 860, padding: "40px 48px", display: "flex", flexDirection: "column", gap: 30, opacity: usePop(70) }}>
        <div style={{ fontSize: 34, color: COLORS.muted }}>قبل أن يصل لأي متدرب</div>
        {CHECKS.map((c: string, i: number) => {
          const t = progress(frame, CHECK_AT + i * CHECK_GAP, 14);
          return (
            <div key={c} style={{ display: "flex", alignItems: "center", gap: 24, fontSize: 40, fontWeight: 500, opacity: 0.35 + t * 0.65 }}>
              <Check t={t} size={52} />
              {c}
            </div>
          );
        })}
      </Card>
      <div
        dir="rtl"
        style={{
          position: "absolute",
          left: 150,
          width: 860,
          top: 760,
          padding: "26px 40px",
          borderRadius: 26,
          backgroundColor: COLORS.yellow,
          color: COLORS.ink,
          fontFamily: FONTS.arabic,
          fontSize: 40,
          fontWeight: 700,
          textAlign: "center",
          opacity: gate,
          scale: `${0.9 + gate * 0.1}`,
        }}
      >
        سؤال لم يجتز الفحص… لا يُنشر
      </div>
    </Stage>
  );
};

/* ---------- 06 Approve ---------- */

export const APPROVE_V2_SFX: readonly SceneSfx[] = [
  { at: 70, sound: "mouse-click", volume: 0.6 },
  { at: 78, sound: "shutter-modern", volume: 0.4 },
];

export const ApproveV2: React.FC = () => {
  const stamp = usePop(76);
  return (
    <Stage>
      <Headline text="المدرّب يراجع ويعتمد بضغطة" highlight={["يعتمد"]} at={4} />
      <BrowserShot
        src={shot("review")}
        url="hungerlearn.app/admin/review"
        imageWidth={3200}
        imageHeight={2000}
        width={SHOT_W}
        height={SHOT_H}
        top={SHOT_TOP}
        keys={[{ frame: 0, cx: 1600, cy: 1000, scale: 0.5 }, { frame: 50, cx: 1150, cy: 1050, scale: 0.68 }]}
      >
        <Tap x={1150} y={1580} atFrame={70} />
      </BrowserShot>
      <div
        dir="rtl"
        style={{
          position: "absolute",
          left: 960 - 330,
          top: 520,
          width: 660,
          padding: "28px 0",
          borderRadius: 30,
          backgroundColor: COLORS.yellow,
          color: COLORS.ink,
          fontFamily: FONTS.arabic,
          fontSize: 52,
          fontWeight: 700,
          textAlign: "center",
          boxShadow: "0 40px 100px rgba(0,0,0,0.5)",
          opacity: stamp,
          scale: `${1.4 - stamp * 0.4}`,
          rotate: `${-4 * stamp}deg`,
        }}
      >
        ✓ اعتُمد ونُشر للفريق
      </div>
    </Stage>
  );
};

/* ---------- 07 Learning on each device ---------- */

type Device = { readonly src: string; readonly role: string; readonly device: string; readonly w: number; readonly h: number; readonly radius: number; readonly at: number };
const DEVICES: readonly Device[] = [
  { src: "partner-q", role: "شريك (مطعم)", device: "تابلت", w: 380, h: 507, radius: 30, at: 40 },
  { src: "employee-q", role: "موظف عمليات", device: "لابتوب", w: 640, h: 400, radius: 12, at: 26 },
  { src: "courier-q", role: "مندوب توصيل", device: "جوال", w: 260, h: 563, radius: 36, at: 12 },
];

export const LEARN_V2_SFX: readonly SceneSfx[] = [
  ...DEVICES.map((d: Device): SceneSfx => ({ at: d.at, sound: "whip", volume: 0.3 })),
  { at: 176, sound: "mouse-click", volume: 0.6 },
];

export const LearnV2: React.FC = () => {
  const frame = useCurrentFrame();
  const sure = usePop(150);
  return (
    <Stage>
      <Headline text="كل متدرب يتعلّم على جهازه… بشكل يناسب عمله" highlight={["جهازه…"]} at={4} />
      <div dir="rtl" style={{ position: "absolute", top: 200, left: 80, right: 80, height: 680, display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 70 }}>
        {[...DEVICES].reverse().map((d: Device) => {
          const t = progress(frame, d.at, 26);
          return (
            <div key={d.src} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 22, opacity: t, translate: `0px ${(1 - t) * 120}px` }}>
              <div
                style={{
                  width: d.w + 24,
                  height: d.h + 24,
                  padding: 12,
                  borderRadius: d.radius + 12,
                  background: "linear-gradient(145deg, #2B1A12, #0F0704)",
                  boxShadow: "0 50px 110px rgba(0,0,0,0.6), inset 0 0 0 2px rgba(255,247,224,0.10)",
                }}
              >
                <div style={{ width: d.w, height: d.h, borderRadius: d.radius, overflow: "hidden", backgroundColor: COLORS.cream }}>
                  <Img src={staticFile(shot(d.src))} style={{ width: d.w, display: "block" }} />
                </div>
              </div>
              <div style={{ fontFamily: FONTS.arabic, fontSize: 36, fontWeight: 700, color: COLORS.cream }}>{d.role}</div>
              <div style={{ fontFamily: FONTS.arabic, fontSize: 28, color: COLORS.yellow, marginTop: -14 }}>{d.device}</div>
            </div>
          );
        })}
      </div>
      <div
        dir="rtl"
        style={{
          position: "absolute",
          bottom: 50,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: 24,
          fontFamily: FONTS.arabic,
          fontSize: 40,
          color: COLORS.cream,
          opacity: sure,
        }}
      >
        ويختار بعد كل إجابة:
        <span style={{ padding: "10px 30px", borderRadius: 20, backgroundColor: COLORS.yellow, color: COLORS.ink, fontWeight: 700, scale: frame >= 176 ? "1.08" : "1" }}>متأكد</span>
        <span style={{ padding: "10px 30px", borderRadius: 20, border: `2px solid ${COLORS.muted}` }}>غير متأكد</span>
      </div>
    </Stage>
  );
};

/* ---------- 08 Score and badge ---------- */

export const SCORE_V2_SFX: readonly SceneSfx[] = [
  { at: 20, sound: "mouse-click", volume: 0.4 },
  { at: 32, sound: "mouse-click", volume: 0.4 },
  { at: 44, sound: "mouse-click", volume: 0.4 },
  { at: 72, sound: "ding", volume: 0.45 },
];

export const ScoreV2: React.FC = () => {
  const frame = useCurrentFrame();
  const badge = usePop(70);
  const results: readonly boolean[] = [true, false, true];
  return (
    <Stage>
      <Card style={{ position: "absolute", left: 960 - 560, top: 130, width: 1120, height: 520, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 36 }}>
        <div style={{ fontSize: 96, fontWeight: 700 }}>
          نتيجتك <span style={{ fontFamily: FONTS.mono, color: COLORS.yellow }}>{results.slice(0, Math.min(3, Math.floor(Math.max(0, frame - 14) / 12))).filter((r: boolean) => r).length}</span> من{" "}
          <span style={{ fontFamily: FONTS.mono }}>3</span>
        </div>
        <div style={{ display: "flex", gap: 30 }}>
          {results.map((ok: boolean, i: number) => {
            const t = progress(frame, 18 + i * 12, 10);
            return (
              <span
                key={i}
                style={{
                  width: 90,
                  height: 90,
                  borderRadius: 45,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 50,
                  fontWeight: 700,
                  backgroundColor: t < 0.5 ? "rgba(255,247,224,0.10)" : ok ? COLORS.yellow : "rgba(255,247,224,0.18)",
                  color: ok ? COLORS.ink : COLORS.cream,
                  scale: `${0.7 + t * 0.3}`,
                }}
              >
                {t < 0.5 ? "" : ok ? "✓" : "✗"}
              </span>
            );
          })}
        </div>
        <div style={{ fontSize: 34, color: COLORS.muted }}>النجاح من ثلثي الإجابات</div>
      </Card>
      <div
        dir="rtl"
        style={{
          position: "absolute",
          top: 600,
          left: 960 - 260,
          width: 520,
          padding: "22px 0",
          borderRadius: 999,
          backgroundColor: COLORS.yellow,
          color: COLORS.ink,
          fontFamily: FONTS.arabic,
          fontSize: 46,
          fontWeight: 700,
          textAlign: "center",
          boxShadow: "0 0 80px rgba(255,215,0,0.5)",
          opacity: badge,
          scale: `${1.5 - badge * 0.5}`,
        }}
      >
        ★ حصلت على الشارة
      </div>
      <Subline text="ومن لم ينجح… يعيد فقط القواعد التي أخطأ فيها" highlight={["فقط"]} at={92} />
    </Stage>
  );
};

/* ---------- 09 Team readiness (demo numbers) ---------- */

export const READY_V2_SFX: readonly SceneSfx[] = [
  { at: 30, sound: "switch", volume: 0.4 },
  { at: 128, sound: "mouse-click", volume: 0.5 },
  { at: 150, sound: "ding", volume: 0.3 },
];

export const ReadyV2: React.FC = () => {
  const frame = useCurrentFrame();
  const question = "من أجاب بثقة وكان مخطئاً؟";
  const typed = Math.round(interpolate(frame, [96, 124], [0, question.split(" ").length], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const answer = usePop(140);
  return (
    <Stage>
      <Headline text="المشرف يعرف جاهزية فريقه لحظة بلحظة" highlight={["جاهزية"]} at={4} />
      <Card style={{ position: "absolute", top: 240, right: 120, width: 860, padding: "40px 48px", display: "flex", flexDirection: "column", gap: 30, opacity: usePop(14) }}>
        <div style={{ fontSize: 36, fontWeight: 700 }}>نسبة الاجتياز لكل فرع</div>
        {DEMO_READINESS.map((b: BranchReadiness, i: number) => {
          const t = progress(frame, 28 + i * 10, 40);
          return (
            <div key={b.branch} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 32 }}>
                <span>{b.branch}</span>
                <span dir="ltr" style={{ fontFamily: FONTS.mono, color: COLORS.yellow }}>{Math.round(b.percent * t)}%</span>
              </div>
              <div style={{ height: 18, borderRadius: 9, backgroundColor: "rgba(255,247,224,0.10)" }}>
                <div style={{ height: 18, borderRadius: 9, width: `${b.percent * t}%`, backgroundColor: COLORS.yellow }} />
              </div>
            </div>
          );
        })}
      </Card>
      <Card style={{ position: "absolute", top: 240, left: 120, width: 780, padding: "40px 44px", display: "flex", flexDirection: "column", gap: 24, opacity: usePop(84) }}>
        <div style={{ fontSize: 30, color: COLORS.muted }}>اسأل بالعربي</div>
        <div style={{ padding: "18px 26px", borderRadius: 20, backgroundColor: COLORS.cream, color: COLORS.ink, fontSize: 38, minHeight: 50 }}>
          {question.split(" ").slice(0, typed).join(" ")}
          <span style={{ opacity: frame < 128 && Math.floor(frame / 8) % 2 === 0 ? 1 : 0 }}>|</span>
        </div>
        <div style={{ opacity: answer, display: "flex", flexDirection: "column", gap: 16, translate: `0px ${(1 - answer) * 30}px` }}>
          <div style={{ fontSize: 32, color: COLORS.yellow, fontWeight: 700 }}>واثقون… لكن أخطؤوا: {DEMO_CONFIDENT_WRONG.length}</div>
          {DEMO_CONFIDENT_WRONG.map((n: string) => (
            <div key={n} style={{ fontSize: 34, display: "flex", alignItems: "center", gap: 14 }}>
              <span style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: COLORS.yellow }} />
              {n}
            </div>
          ))}
          <div style={{ fontSize: 28, color: COLORS.muted }}>يُعاد تدريبهم قبل أن يخطئوا في الميدان</div>
        </div>
      </Card>
      <div dir="rtl" style={{ position: "absolute", bottom: 40, left: 0, right: 0, textAlign: "center", fontFamily: FONTS.arabic, fontSize: 22, color: COLORS.muted }}>
        أرقام توضيحية للعرض
      </div>
    </Stage>
  );
};

/* ---------- 10 New version ---------- */

export const V2_V2_SFX: readonly SceneSfx[] = [
  { at: 40, sound: "switch", volume: 0.4 },
  { at: 150, sound: "whip", volume: 0.35 },
  { at: 200, sound: "ding", volume: 0.35 },
];

export const NewVersionV2: React.FC = () => {
  const frame = useCurrentFrame();
  const changed = boxOf("doc-v2", "changed");
  const toChips = progress(frame, 140, 24);
  const counts = usePop(190);
  return (
    <Stage>
      <Headline text="صدرت نسخة جديدة من الدليل؟" highlight={["نسخة", "جديدة"]} at={4} />
      {frame < 160 ? (
        <AbsoluteFill style={{ opacity: 1 - toChips }}>
          <BrowserShot
            src={shot("doc-v2")}
            url="hungerlearn.app/admin/documents"
            imageWidth={3200}
            imageHeight={3800}
            width={SHOT_W}
            height={SHOT_H}
            top={SHOT_TOP}
            keys={[{ frame: 0, cx: 1600, cy: 700, scale: 0.5 }, focusOn(40, changed, VIEW_W, 0.92)]}
          >
            <Glow box={changed} from={46} to={400} pad={12} />
          </BrowserShot>
        </AbsoluteFill>
      ) : null}
      {frame >= 140 ? (
        <AbsoluteFill style={{ opacity: toChips }}>
          <div dir="rtl" style={{ position: "absolute", top: 330, left: 60, right: 60, display: "flex", flexWrap: "nowrap", justifyContent: "center", gap: 16 }}>
            {Array.from({ length: V2_CHANGE.total }, (_: unknown, i: number) => {
              const isChanged = i === 1;
              const t = progress(frame, 150 + i * 3, 16);
              return (
                <div
                  key={i}
                  style={{
                    width: 112,
                    height: 112,
                    borderRadius: 28,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: FONTS.mono,
                    fontSize: 48,
                    backgroundColor: isChanged ? COLORS.yellow : "rgba(255,247,224,0.10)",
                    color: isChanged ? COLORS.ink : COLORS.cream,
                    border: `1px solid ${COLORS.line}`,
                    opacity: t,
                    scale: isChanged ? `${1 + progress(frame, 196, 12) * 0.15}` : "1",
                  }}
                >
                  {i + 1}
                </div>
              );
            })}
          </div>
          <div dir="rtl" style={{ position: "absolute", top: 560, left: 360, right: 360, height: 34, borderRadius: 17, overflow: "hidden", display: "flex", backgroundColor: "rgba(255,247,224,0.08)" }}>
            <div style={{ width: `${(V2_CHANGE.kept / V2_CHANGE.total) * 100 * progress(frame, 176, 30)}%`, backgroundColor: "rgba(255,247,224,0.55)" }} />
            <div style={{ width: `${(V2_CHANGE.changed / V2_CHANGE.total) * 100 * progress(frame, 196, 14)}%`, backgroundColor: COLORS.yellow }} />
          </div>
          <div dir="rtl" style={{ position: "absolute", top: 630, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 120, fontFamily: FONTS.arabic, fontSize: 40, color: COLORS.cream, opacity: counts }}>
            <span>
              <CountUp value={V2_CHANGE.kept} from={180} duration={24} suffix="" size={64} color={COLORS.cream} /> بقيت كما هي
            </span>
            <span>
              <CountUp value={V2_CHANGE.changed} from={196} duration={10} suffix="" size={64} color={COLORS.yellow} /> تغيّرت فقط
            </span>
          </div>
        </AbsoluteFill>
      ) : null}
      <Subline text="يُعاد تدريب القاعدة التي تغيّرت فقط… والباقي يبقى معتمداً" highlight={["فقط…"]} at={200} />
    </Stage>
  );
};

/* ---------- 11 The results (measured) ---------- */

export const RESULTS_V2_SFX: readonly SceneSfx[] = [
  { at: 20, sound: "switch", volume: 0.35 },
  { at: 110, sound: "ding", volume: 0.3 },
  { at: 150, sound: "ding", volume: 0.3 },
  { at: 190, sound: "ding", volume: 0.3 },
];

const Tile: React.FC<{ readonly value: number; readonly total: number | null; readonly label: string; readonly at: number }> = ({ value, total, label, at }) => {
  const t = usePop(at);
  return (
    <Card style={{ flex: 1, padding: "34px 30px", display: "flex", flexDirection: "column", alignItems: "center", gap: 18, opacity: t, translate: `0px ${(1 - t) * 40}px` }}>
      <div dir="ltr">
        <CountUp value={value} from={at} duration={30} suffix="" size={104} color={COLORS.yellow} />
        {total !== null ? <span style={{ fontFamily: FONTS.mono, fontSize: 52, color: COLORS.muted }}> / {total}</span> : null}
      </div>
      <div style={{ fontSize: 36, fontWeight: 700, textAlign: "center" }}>{label}</div>
    </Card>
  );
};

export const ResultsV2: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Stage>
      <Headline text="جرّبناه على 12 دليلاً… هذه النتيجة" highlight={["النتيجة"]} at={4} />
      <div style={{ position: "absolute", top: 230, left: 160, right: 160, height: 260, display: "flex", alignItems: "flex-end", gap: 22 }}>
        {EVAL_DOCUMENTS.map((d: EvalDocument, i: number) => {
          const t = progress(frame, 20 + i * 5, 34);
          return (
            <div key={d.id} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
              <div style={{ width: "100%", height: 200, borderRadius: 14, backgroundColor: "rgba(255,247,224,0.08)", display: "flex", alignItems: "flex-end", overflow: "hidden" }}>
                <div style={{ width: "100%", height: `${(d.found / d.gold) * 100 * t}%`, backgroundColor: d.scan ? COLORS.cream : COLORS.yellow }} />
              </div>
              <div style={{ fontFamily: FONTS.arabic, fontSize: 20, color: COLORS.muted, height: 28 }}>{d.scan ? "ممسوح" : ""}</div>
            </div>
          );
        })}
      </div>
      <div dir="rtl" style={{ position: "absolute", top: 500, left: 0, right: 0, textAlign: "center", fontFamily: FONTS.arabic, fontSize: 32, color: COLORS.muted, opacity: usePop(70) }}>
        كل عمود دليل: نسبة القواعد التي وجدها
      </div>
      <div dir="rtl" style={{ position: "absolute", top: 590, left: 160, right: 160, display: "flex", gap: 36 }}>
        <Tile value={MEASURED.rulesFound} total={MEASURED.rulesGold} label={`قاعدة وجدها من أصل ${MEASURED.rulesGold}`} at={100} />
        <Tile value={MEASURED.rulesInvented} total={null} label="قاعدة اخترعها من عنده" at={140} />
        <Tile value={MEASURED.diffCorrect} total={MEASURED.diffTotal} label="قاعدة صنّفها صح بين النسختين" at={180} />
      </div>
      <SourceNote text={`measured · ${MEASURED.documents} documents (${MEASURED.scans} scans) · ${MEASURED.source}`} at={110} />
    </Stage>
  );
};

/* ---------- 12 Working together ---------- */

export const TOGETHER_V2_SFX: readonly SceneSfx[] = [
  { at: 16, sound: "whip", volume: 0.3 },
  { at: 40, sound: "whip", volume: 0.3 },
  { at: 64, sound: "whip", volume: 0.3 },
  { at: 130, sound: "ding", volume: 0.3 },
];

export const TogetherV2: React.FC = () => {
  const frame = useCurrentFrame();
  const reply = usePop(110);
  const joined = Math.min(6, Math.max(0, Math.floor((frame - 50) / 12)));
  const cards: readonly { readonly title: string; readonly body: string; readonly at: number; readonly visual: React.ReactNode }[] = [
    {
      title: "جلسة تدريب مباشرة",
      body: "يدخل الفريق برمز من ٦ حروف",
      at: 12,
      visual: (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 18 }}>
          <span dir="ltr" style={{ fontFamily: FONTS.mono, fontSize: 64, letterSpacing: 10, color: COLORS.yellow }}>K7M4QP</span>
          <span style={{ fontSize: 30, color: COLORS.cream }}>
            انضم <span style={{ fontFamily: FONTS.mono, color: COLORS.yellow }}>{joined}</span> متدربين
          </span>
        </div>
      ),
    },
    {
      title: "شارك درساً برابط",
      body: "لمن ليس عنده حساب… ويُلغى متى شئت",
      at: 36,
      visual: (
        <span dir="ltr" style={{ fontFamily: FONTS.mono, fontSize: 30, padding: "16px 24px", borderRadius: 16, backgroundColor: COLORS.cream, color: COLORS.ink }}>
          hungerlearn.app/s/Qx8…
        </span>
      ),
    },
    {
      title: "أسئلة الفريق",
      body: "يسأل المتدرب… ويجيب المدرّب",
      at: 60,
      visual: (
        <div style={{ display: "flex", flexDirection: "column", gap: 14, width: "100%" }}>
          <span style={{ alignSelf: "flex-start", fontSize: 28, padding: "12px 20px", borderRadius: 18, backgroundColor: "rgba(255,247,224,0.14)" }}>هل أنتظر إذا أُغلقت نقطة الاستلام؟</span>
          <span style={{ alignSelf: "flex-end", fontSize: 28, padding: "12px 20px", borderRadius: 18, backgroundColor: COLORS.yellow, color: COLORS.ink, opacity: reply }}>
            إجابة المدرّب: لا، اتصل بمسؤول التوزيع فوراً
          </span>
        </div>
      ),
    },
  ];
  return (
    <Stage>
      <Headline text="والفريق يتعلّم مع بعض" highlight={["مع", "بعض"]} at={4} />
      <div dir="rtl" style={{ position: "absolute", top: 250, left: 110, right: 110, display: "flex", gap: 40 }}>
        {cards.map((c) => {
          const t = progress(frame, c.at, 24);
          return (
            <Card key={c.title} style={{ flex: 1, height: 560, padding: "44px 36px", display: "flex", flexDirection: "column", gap: 20, opacity: t, translate: `0px ${(1 - t) * 80}px` }}>
              <div style={{ fontSize: 44, fontWeight: 700 }}>{c.title}</div>
              <div style={{ fontSize: 30, color: COLORS.muted }}>{c.body}</div>
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>{c.visual}</div>
            </Card>
          );
        })}
      </div>
      <Subline text="وأفضل الإجابات تصير ملاحظات للنسخة القادمة من الدليل" highlight={["النسخة", "القادمة"]} at={140} />
    </Stage>
  );
};

/* ---------- 13 Arabic and English, anywhere ---------- */

export const ANYWHERE_V2_SFX: readonly SceneSfx[] = [
  { at: 50, sound: "switch", volume: 0.5 },
  { at: 100, sound: "ding", volume: 0.3 },
];

export const AnywhereV2: React.FC = () => {
  const frame = useCurrentFrame();
  const flip = progress(frame, 44, 24);
  const showEn = flip > 0.5;
  const enter = usePop(0);
  return (
    <Stage>
      <Headline text="عربي أولاً… وإنجليزي بضغطة" highlight={["عربي", "وإنجليزي"]} at={4} />
      <div
        style={{
          position: "absolute",
          left: 960 - 640,
          top: 210,
          width: 1280,
          height: 800 * 0.8,
          borderRadius: 24,
          overflow: "hidden",
          boxShadow: "0 60px 120px rgba(0,0,0,0.55)",
          opacity: enter,
          transform: `perspective(2400px) rotateY(${showEn ? (1 - flip) * -180 : flip * 180}deg)`,
        }}
      >
        <Img src={staticFile(shot(showEn ? "landing-en" : "landing-ar"))} style={{ width: 1280, display: "block" }} />
      </div>
      <Subline text="يعمل على جهازك… أو عبر أي خدمة ذكاء اصطناعي تختارها" highlight={["جهازك…", "أي"]} at={84} />
    </Stage>
  );
};
