import type React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import boxesJson from "../../public/shots-v2/boxes.json";
import { BrowserFrame, BROWSER_BAR_HEIGHT } from "../components/BrowserFrame";
import { Caption } from "../components/Caption";
import { type CameraKey, ShotCamera } from "../components/ShotCamera";
import { COLORS, FONTS, progress } from "../theme";

/** Box of a measured element in screenshot pixels (written by scripts/capture-v2.ts). */
export type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

const BOXES: Record<string, Record<string, Box>> = boxesJson;

/** Looks up a measured box; fails loudly when the capture did not record it. */
export const boxOf = (shot: string, key: string): Box => {
  const box: Box | undefined = BOXES[shot]?.[key];
  if (box === undefined) throw new Error(`No box "${key}" for shot "${shot}" in public/shots-v2/boxes.json; re-run scripts/capture-v2.ts`);
  return box;
};

/** Camera key centred on a box, scaled so the box fills `fill` of the viewport width. */
export const focusOn = (frame: number, box: Box, viewportWidth: number, fill: number): CameraKey => ({
  frame,
  cx: box.x + box.w / 2,
  cy: box.y + box.h / 2,
  scale: (viewportWidth * fill) / box.w,
});

/** Warm dark stage with a soft yellow glow, shared by every v2 scene. */
export const Stage: React.FC<{ readonly children: React.ReactNode }> = ({ children }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse 90% 75% at 50% 40%, #44200E 0%, ${COLORS.deep} 55%, ${COLORS.ink} 100%)` }}>
      <AbsoluteFill
        style={{
          background: "radial-gradient(circle at 50% 50%, rgba(255,215,0,0.10), transparent 60%)",
          translate: `${Math.sin(frame / 50) * 60}px ${Math.cos(frame / 60) * 30}px`,
        }}
      />
      {children}
    </AbsoluteFill>
  );
};

/** Scene title at the top: a short Arabic line, words rising in one by one. */
export const Headline: React.FC<{ readonly text: string; readonly highlight: readonly string[]; readonly at: number }> = ({ text, highlight, at }) => (
  <div style={{ position: "absolute", top: 70, left: 140, right: 140 }}>
    <Caption text={text} highlight={highlight} startFrame={at} fontSize={68} align="center" />
  </div>
);

/** Smaller supporting line at the bottom of the frame. */
export const Subline: React.FC<{ readonly text: string; readonly highlight: readonly string[]; readonly at: number }> = ({ text, highlight, at }) => {
  const frame = useCurrentFrame();
  if (frame < at) return null;
  return (
    <div style={{ position: "absolute", bottom: 60, left: 160, right: 160 }}>
      <Caption text={text} highlight={highlight} startFrame={at} fontSize={46} align="center" />
    </div>
  );
};

/** A real app screenshot in a browser window, entering with a soft tilt, with a moving camera. */
export const BrowserShot: React.FC<{
  readonly src: string;
  readonly url: string;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly keys: readonly CameraKey[];
  readonly children: React.ReactNode;
}> = ({ src, url, imageWidth, imageHeight, width, height, top, keys, children }) => {
  const frame = useCurrentFrame();
  const enter = progress(frame, 0, 30);
  return (
    <div
      style={{
        position: "absolute",
        left: (1920 - width) / 2,
        top,
        opacity: enter,
        transform: `perspective(2400px) rotateX(${(1 - enter) * 14}deg) translateY(${(1 - enter) * 90}px)`,
      }}
    >
      <BrowserFrame width={width} height={height} url={url}>
        <ShotCamera src={src} imageWidth={imageWidth} imageHeight={imageHeight} viewportWidth={width} viewportHeight={height - BROWSER_BAR_HEIGHT} keys={keys}>
          {children}
        </ShotCamera>
      </BrowserFrame>
    </div>
  );
};

/** Yellow glow ring around a box (screenshot pixels), visible between `from` and `to`. */
export const Glow: React.FC<{ readonly box: Box; readonly from: number; readonly to: number; readonly pad: number }> = ({ box, from, to, pad }) => {
  const frame = useCurrentFrame();
  const t: number = progress(frame, from, 14) * (1 - progress(frame, to, 12));
  return (
    <div
      style={{
        position: "absolute",
        left: box.x - pad,
        top: box.y - pad,
        width: box.w + pad * 2,
        height: box.h + pad * 2,
        borderRadius: 28,
        boxShadow: `0 0 0 8px ${COLORS.yellow}, 0 0 90px rgba(255,215,0,0.55)`,
        opacity: t,
        scale: `${1.04 - t * 0.04}`,
      }}
    />
  );
};

/** Rounded glass card used by the designed scenes. */
export const Card: React.FC<{ readonly style: React.CSSProperties; readonly children: React.ReactNode }> = ({ style, children }) => (
  <div
    dir="rtl"
    style={{
      borderRadius: 32,
      background: "linear-gradient(160deg, rgba(255,247,224,0.10), rgba(255,247,224,0.04))",
      border: `1px solid ${COLORS.line}`,
      boxShadow: "0 40px 90px rgba(0,0,0,0.35)",
      fontFamily: FONTS.arabic,
      color: COLORS.cream,
      ...style,
    }}
  >
    {children}
  </div>
);

/** Number that counts up from 0 to `value` between `from` and `from + duration`. */
export const CountUp: React.FC<{ readonly value: number; readonly from: number; readonly duration: number; readonly suffix: string; readonly size: number; readonly color: string }> = ({
  value,
  from,
  duration,
  suffix,
  size,
  color,
}) => {
  const frame = useCurrentFrame();
  const shown: number = Math.round(interpolate(progress(frame, from, duration), [0, 1], [0, value]));
  return (
    <span dir="ltr" style={{ fontFamily: FONTS.mono, fontWeight: 500, fontSize: size, color, lineHeight: 1 }}>
      {shown}
      {suffix}
    </span>
  );
};

/** Pop-in progress (0..1) of an element that appears at `at`. */
export const usePop = (at: number): number => {
  const frame = useCurrentFrame();
  return progress(frame, at, 18);
};

/** Small mono note naming where a number comes from. */
export const SourceNote: React.FC<{ readonly text: string; readonly at: number }> = ({ text, at }) => {
  const t: number = usePop(at);
  return (
    <div dir="ltr" style={{ position: "absolute", bottom: 26, left: 0, right: 0, textAlign: "center", fontFamily: FONTS.mono, fontSize: 20, color: COLORS.muted, opacity: t }}>
      {text}
    </div>
  );
};
