import type React from "react";
import { type Slot, Timeline, totalFrames } from "./components/Timeline";
import { LogoIntro, LOGO_INTRO_SFX } from "./scenes/LogoIntro";
import { Outro, OUTRO_SFX } from "./scenes/Outro";
import { type Line, Problem, problemSfx } from "./scenes/Problem";
import {
  ANYWHERE_V2_SFX,
  AnywhereV2,
  APPROVE_V2_SFX,
  ApproveV2,
  LEARN_V2_SFX,
  LearnV2,
  MAKE_V2_SFX,
  MakeV2,
  NewVersionV2,
  READ_V2_SFX,
  READY_V2_SFX,
  ReadV2,
  ReadyV2,
  RESULTS_V2_SFX,
  ResultsV2,
  SCORE_V2_SFX,
  ScoreV2,
  TOGETHER_V2_SFX,
  TogetherV2,
  UPLOAD_V2_SFX,
  UploadV2,
  V2_V2_SFX,
} from "./v2/scenes";

/** Props of the 90 s v2 cut: only the intro, problem and outro text is configurable. */
export type DemoVideo90v2Props = {
  readonly tagline: string;
  readonly problemLines: readonly Line[];
  readonly team: readonly string[];
};

/** Scene lengths of the 90 s v2 cut (30 fps); total = 2686 frames (89.5 s). */
const D = {
  intro: 150,
  problem: 150,
  upload: 150,
  read: 270,
  make: 240,
  approve: 120,
  learn: 270,
  score: 150,
  ready: 240,
  newVersion: 270,
  results: 270,
  together: 210,
  anywhere: 150,
  outro: 150,
} as const;

export const TOTAL_FRAMES_90_V2: number = totalFrames(Object.values(D));

/** The 90-second v2 demo: every stage, the newest features and the measured results. */
export const DemoVideo90v2: React.FC<DemoVideo90v2Props> = (p) => {
  const slots: readonly Slot[] = [
    { name: "Logo intro", duration: D.intro, sfx: LOGO_INTRO_SFX, content: <LogoIntro footage="footage/CL-C03-do.mp4" tagline={p.tagline} /> },
    { name: "Problem", duration: D.problem, sfx: problemSfx(p.problemLines), content: <Problem lines={p.problemLines} /> },
    { name: "Upload", duration: D.upload, sfx: UPLOAD_V2_SFX, content: <UploadV2 /> },
    { name: "Read", duration: D.read, sfx: READ_V2_SFX, content: <ReadV2 /> },
    { name: "Make training", duration: D.make, sfx: MAKE_V2_SFX, content: <MakeV2 /> },
    { name: "Approve", duration: D.approve, sfx: APPROVE_V2_SFX, content: <ApproveV2 /> },
    { name: "Learn", duration: D.learn, sfx: LEARN_V2_SFX, content: <LearnV2 /> },
    { name: "Score", duration: D.score, sfx: SCORE_V2_SFX, content: <ScoreV2 /> },
    { name: "Readiness", duration: D.ready, sfx: READY_V2_SFX, content: <ReadyV2 /> },
    { name: "New version", duration: D.newVersion, sfx: V2_V2_SFX, content: <NewVersionV2 /> },
    { name: "Results", duration: D.results, sfx: RESULTS_V2_SFX, content: <ResultsV2 /> },
    { name: "Together", duration: D.together, sfx: TOGETHER_V2_SFX, content: <TogetherV2 /> },
    { name: "Anywhere", duration: D.anywhere, sfx: ANYWHERE_V2_SFX, content: <AnywhereV2 /> },
    { name: "Outro", duration: D.outro, sfx: OUTRO_SFX, content: <Outro footage="footage/CL-P01-do.mp4" tagline={p.tagline} team={p.team} /> },
  ];
  return <Timeline slots={slots} />;
};
