# W7 · Live training sessions, share a lesson by link, team knowledge base

**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "approved W7 design, start building it"; he asked the agent to write this line: "no you write it")

**Risk tier:** High-risk. New tables (migration), new permissions (a public read-only link, learners writing posts), and session/auth code paths. Three stacked PRs, one per feature, each with its own `/security-review`.

## Problem

Post-demo feedback (2026-11-28) asked for "sessions, ability to share knowledge". Mohammad chose all three:

- **Live training sessions:** a supervisor runs a group session and watches progress live.
- **Share a lesson by link:** send one approved lesson to someone without an account.
- **Team knowledge base:** questions and tips per procedure, shared inside a role or branch, moderated by an admin, whose best answers can feed the next document version.

The competitor research (W4) puts these in the frontline-training tools (EdApp/SafetyCulture, Axonify, Trainual), but none of them tie a tip back to a source clause. That is the differentiator kept here.

## Design

### Data (migrations `007_training_sessions.sql`, `008_share_links.sql`, `009_knowledge_base.sql`, one per PR)

Numbered from 007 because 004 is on `feat/api-provider-media`, and 005/006 are on `feat/english-names` (names and translated titles).

| Table | Columns | Notes |
|---|---|---|
| `training_sessions` | `id`, `title`, `document_id`, `procedure_keys TEXT[]`, `join_code` (6 chars, unique while open), `created_by` (admin actor), `status` (`open`, `closed`), `opened_at`, `closed_at`, `readiness_snapshot JSONB` | `join_code` is random and case-insensitive, without ambiguous characters. |
| `session_members` | `session_id`, `learner_id`, `joined_at` | PK `(session_id, learner_id)` |
| `share_links` | `token_hash` (SHA-256, PK), `item_id` (lesson only), `created_by`, `expires_at` (max 30 days), `revoked_at`, `view_count` | Only the hash is stored, like `sessions`. |
| `kb_posts` | `id`, `document_id`, `procedure_key`, `author` (learner id or admin actor), `author_kind`, `audience_role`, `audience_branch` (nullable = whole role), `kind` (`question`, `tip`, `answer`), `parent_id`, `body` (≤ 1,000 chars), `status` (`pending`, `visible`, `hidden`), `promoted` (bool), timestamps | |

No grants change for `hl_readonly`. `readiness_v` is not touched (W7b, the `confident_wrong` fix, is a separate PR).

### Behaviour

**1. Live sessions (PR 1)**
- An admin creates a session on `/admin/sessions` by picking a manual with published training and its procedures, and gets a join code.
- Learners join from `/learn` with the code. They must be signed in and their role must match the document's role.
- The admin's session board refreshes every 5 s with `AutoRefresh`: one row per member, one cell per procedure, mastery state and confident-wrong count.
- "Close" freezes the board into `readiness_snapshot`.

**2. Share a lesson by link (PR 2)**
- An admin creates a link for one **published lesson**. The URL `/s/<token>` shows only that lesson (title, key points, video, cited clause quote).
- The page shows no learner data, no other items and no navigation into the app.
- Links expire (default 7 days, max 30) and can be revoked.
- The share page sets `noindex`, `no-referrer` and `Cache-Control: private, no-store` (`proxy.ts` for `/s/…`, the video route itself). Under `next start` the page answers `private, no-store` as set; `next dev` answers plain `no-store`, which is stricter. The e2e asserts `no-store` on the page and the exact value on the video, and F10 passes against both servers.
- Admins create and revoke links on `/admin/share`, which lists every published lesson with its links (state, expiry, views, hash prefix). Lifetimes are 1, 7 (default) or 30 days.
- A refused token shows the same not-found page for every reason. The page streams, so its HTTP status is 200 with a `noindex` robots tag; nothing of the lesson is sent, and the video route answers 404.

**3. Team knowledge base (PR 3)**
- On a procedure's learner page, a learner can ask a question or post a tip.
- Posts start as `pending`. An admin approves (`visible`) or hides them. Learners see only `visible` posts in their own role (and branch when set).
- An admin answers, and can mark an answer **promoted**. Promoted answers appear on the document page as "feedback for the next version", under their procedure's title.
- As built:
  - Learners pick "question" or "tip" and can limit a post to their branch. Learners never see who wrote a post; the admin page shows the author.
  - An admin's answer is visible at once to the question's audience. Hiding a question hides its answers.
  - A learner can have at most 5 posts waiting for review (checked under a per-learner lock), so one account cannot flood the queue.
  - `stable_id` (a clause on the post) is left out: learners ask about a procedure, not a clause, and the column can be added later without a backfill.

### Threat model

| Threat | Mitigation | Test |
|---|---|---|
| A share token is guessed or brute-forced | 32 random bytes (base64url). Only the SHA-256 is stored. Lookup is by hash. Expiry and revocation are checked in SQL. | Unit and DB tests: expired, revoked, malformed or unknown token → the same not-found page and a 404 for the video. |
| A share link leaks more than the lesson (learner data, drafts, other items) | The share page runs one query by `item_id`, with `status = 'published'` and `kind = 'lesson'`. It renders a dedicated component, not the learner screen. A link to an item that is retired later stops working. | DB test: a link to an item that became `outdated` → 404. e2e: the page has no links into `/learn` or `/admin`. |
| A share link is cached or indexed | `robots noindex`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`. App logs carry only the hash prefix, never the token. The token is in the URL path, so web-server and proxy access logs and browser history do hold it: treat those logs as secret, or scrub `/s/*` and `/api/share/*` when deploying. The `/en/s/…` and `/ar/s/…` redirects carry the same headers. The admin list counts page opens (reloads and link previews included), not distinct people. | Header assertions in e2e (page and live video), checked against `next start` as well as `next dev`. |
| A learner joins a session of another role, or for a document they cannot see | Joining checks the learner's role against the session document's role. The join code is only valid while the session is `open`. Attempts are rate-limited per account (5 per minute, in memory, per process). Sign-up is open, so an attacker can multiply accounts; that is accepted because the code space is 31⁶ ≈ 8.9 × 10⁸ and a guessed code only adds the attacker to a board of procedures their role can already see. The «different role» answer does confirm that a code is open; F09 needs that message, and it reveals nothing else. | Unit and DB tests; e2e F09 (another role refused, the 6th try in a minute refused). |
| A learner reads another learner's progress through a session | The board pages call `ensureAdmin` before any read, and the create and close actions call `requireAdmin` first. Learners see only their own sessions. Closing reads the board, then closes with `WHERE status = 'open'`; a join landing in between can be missing from the snapshot, which is accepted (it is still on the live data). | e2e F09: a signed-in learner who opens the board URL or `/admin/sessions` is sent to `/learn` and never sees the code. |
| A KB post leaks across roles or branches | Every read filters by the learner's role and branch in SQL, never in the UI only. | DB test with two roles. |
| Stored XSS or offensive content in posts | React escapes text: no `dangerouslySetInnerHTML`, no Markdown rendering. Bodies are ≤ 1,000 chars, rendered with `dir="auto"`. Posts are `pending` until an admin approves them. | Unit test: HTML in a body renders as text. |
| A promoted answer silently changes training | Promotion only shows feedback on the document page. Training changes only through a new document version and the normal review and publish flow. | Review of the code path. No write to `training_items`. |
| Join-code collision | Unique partial index on `join_code` where `status = 'open'`, with a retry on conflict (3 times, then raise). | DB test. |
| The migration breaks existing data | Additive only: `CREATE TABLE IF NOT EXISTS`, no change to existing tables. Run once, by the orchestrator, not in parallel. | `pnpm db:migrate` twice in a disposable DB in CI (`test:db`). |

### Rollback

- **Code:** revert the PRs. The share route and KB UI disappear, and existing tables stay unused.
- **Data:** each PR's description carries its down statements (`DROP TABLE IF EXISTS …`), which are not run automatically. Nothing else references the new tables.
- **Emergency:** `UPDATE share_links SET revoked_at = now()` kills every link at once.

## Verification

- Unit and DB tests for each row of the threat model.
- `node scripts/check.mjs web` passes.
- `verify-app` with new feature-map rows F09 (session), F10 (share link) and F11 (knowledge base), in AR and EN, with screenshots.
- `/security-review` for each PR, and a fresh `reviewer` pass.
- Mohammad approves this note before any code is written.
