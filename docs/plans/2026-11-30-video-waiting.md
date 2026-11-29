# Lesson video "not made yet" instead of "failed"

**Risk tier:** Enhanced (migration `012_video_waiting.sql`; media pipeline behaviour).
**Author:** Mohammad (plan step 1.2 of the 29 Nov end-to-end plan; written by Claude Code).
**Approved:** pending (@superMohammad)

## Problem

A lesson whose library clip is not filmed yet is stored as `failed` with an Arabic error text, and the review page
shows «فشل» in red. A lesson made only of slides renders as text on a blank cream background. Neither is an error:
both wait for a clip or for a setting (`HLMEDIA_VISUALS`).

## Decision

- `lesson_videos.status` gains `waiting`, with `wait_reason` (`clips_missing` | `no_visuals`) and `missing_clips`.
  A check ties `wait_reason` to `waiting`. `failed` stays for real render errors only.
- `videoWait` (pure, `web/src/lib/video-waiting.ts`), only while `HLMEDIA_VISUALS=off`:
  - a shot's library clip is not filmed → `clips_missing`, with the clip files;
  - every shot is a plain slide → `no_visuals` (assumption to confirm: a lesson that mixes filmed clips and slides
    still renders; only an all-slides lesson waits);
  - with stand-in visuals on, hlmedia fills both, so nothing waits.
- Silent narration (`HLMEDIA_TTS=none`) is a setting, never a reason to wait: the lesson plays with on-screen text.
- Review page: a neutral «لم يُصنع بعد» / "Not made yet" pill and what the video waits for (the clip files, or the
  setting); "make the video again" is offered as for a failed render.
- Admins: one inbox message (`videos_waiting`) per document version, sent to every admin account the first time a
  video of that version waits; the inbox counts the lessons still waiting when it is read and links to the review
  queue of that document.
- Learners: unchanged; only a `ready` video is shown, so a waiting lesson is read without a player.
- 012 also turns old rows that "failed" only with the old "waiting for clips" text into `waiting`.

## Files

`web/db/migrations/012_video_waiting.sql`, `web/src/lib/video-waiting.ts`, `web/src/lib/media.ts`,
`web/src/lib/inbox.ts` + `inbox-links.ts` + `/inbox` page, `web/src/lib/repo.ts`, `web/src/lib/types.ts`, the admin
review page, `i18n/{ar,en}.ts`, `docs/feature-map.md` (F04).

## Verification

- Unit: `videoWait` for each case (logic.test.ts).
- DB (`lesson-video.test.ts`, real `renderNow` with a stub hlmedia): a missing clip and an all-slides lesson both
  wait with their reason; one admin message for the version with a count of 2; 012 converts an old failure.
- `node scripts/check.mjs`; `node scripts/verify-app.mjs` (all rows) in AR and EN on a disposable database.

## Risks and rollback

Additive columns. To revert the app, first move waiting rows back
(`UPDATE lesson_videos SET status = 'failed', error = 'waiting: ' || array_to_string(missing_clips, ', ') WHERE status = 'waiting'`),
because the old code's status type has no `waiting`; then revert the PR. The widened checks accept the old values.
