# Supervisor accounts, groups, invites and one sign-up form

**Risk tier:** High-risk (`web/src/lib/session.ts`, `web/src/lib/accounts.ts`, migration `013_supervisors.sql`, sign-up).
**Author:** Mohammad (plan step 1.4 of the 29 Nov end-to-end plan; written by Claude Code).
**Approved:** pending (@superMohammad)

## Problem

Accounts are either the platform admin or a learner. Nobody between them owns a team: the admin sees every
learner by name, and every learner picks their own role and branch at sign-up. Request 1 and 6 (29 Nov): one
sign-up form where the role comes from the supervisor's invite, or the person picks it when there is no invite;
supervisors own groups and invite their people.

## Decision

- **Account kind `supervisor`.** Only the admin creates supervisor accounts (`/admin/supervisors`: names, email,
  first password). Supervisors sign in on the same `/signin` page and land on `/supervisor`. Their name lives on the
  account, like the admin's.
- **Groups.** `supervisor_groups(group_id, supervisor_account_id, name, role, branch)`; a supervisor has any number.
  `group_members(group_id, learner_id UNIQUE)`: one group per employee; joining another group moves them.
- **Invites.** `invites(invite_id, token_hash UNIQUE, group_id, role, branch, max_uses, uses, expires_at,
  for_learner_id)`. Role and branch are copied from the group when the invite is made.
  - **Link invite:** the supervisor sets how many people may use it (1–200) and for how many days (1–30). The raw token
    (32 random bytes, base64url) is shown once as `/signup?invite=<token>`; only its SHA-256 is stored.
  - **Personal invite (existing learner):** the supervisor enters the learner's email. The learner must already have
    the group's role and branch; an unknown email and a mismatch get the same answer («لا يمكن دعوة هذا البريد…»), so
    the form is no account or role lookup. While an open personal invite for that learner and group exists, a second
    send makes nothing ("already invited"). It is an invite with `max_uses = 1` and `for_learner_id` set, and an inbox
    message (`group_invite`) that opens `/learn/invite/<invite_id>`, where the learner accepts. Only that learner can
    accept it; the page shows nothing to anyone else.
- **One `/signup`.**
  - With `?invite=` and a valid invite: the form shows the group, role and branch and has no role or branch fields.
    The server reads role, branch and group from the invite row, never from the form. In one transaction it locks the
    invite (`FOR UPDATE`), checks it is unexpired and not used up, creates the learner and account, adds the member and
    counts the use.
  - Expired, used up or unknown invite: the page says so and offers the plain form.
  - Without an invite: the same form with the role and branch fields; the learner has no group until invited.
- **Guards.** `requireSupervisor()` (server actions) and `ensureSupervisor()` (pages) next to the admin and learner
  ones. Every group, member and invite query filters by the session's supervisor account id on the server.
- **Out of scope (step 1.5):** the supervisor dashboard with progress and scores; this step's `/supervisor` lists
  groups, members and invites only.

## Files

- `web/db/migrations/013_supervisors.sql`: widens the `accounts.kind` check, adds the three tables, widens the
  notifications kind check with `group_invite`.
- `web/src/lib/groups.ts`: groups, members, invites (server); `web/src/lib/invite-rules.ts`: pure invite rules
  (`inviteStatus`, limits) for unit tests.
- `web/src/lib/accounts.ts`: `InviteSignUpSchema`, `createInvitedLearnerAccount`, `createSupervisorAccount`.
- `web/src/lib/session.ts`: the `supervisor` session, `requireSupervisor()`; `web/src/components/guard.tsx`:
  `ensureSupervisor()`; `web/src/lib/home.ts`: each kind's home page.
- `web/src/app/actions.ts` (sign-up with invite), `web/src/app/group-actions.ts` (admin: supervisor accounts;
  supervisor: teams and invites; learner: accept).
- `web/src/proxy.ts` + `web/src/lib/share-headers.ts` (`carriesToken`): `/signup?invite=` gets the share links'
  no-store, no-referrer and noindex headers.
- `web/src/app/api/media/[itemId]/route.ts` (`mayStreamItem` in `home.ts`): only the admin streams lessons before
  publication; supervisors and learners stream published lessons.
- Pages: `/admin/supervisors`, `/supervisor` (layout + page), `/learn/invite/[invite]`, `/signup` (invite mode).
- `web/src/lib/inbox.ts` + `inbox-links.ts`: the `group_invite` message.
- `web/scripts/seed-learners.mts` + `web/src/lib/demo-personas.ts`: a demo supervisor with a courier group.
- `web/src/lib/security.test.ts`: `requireSupervisor` is an accepted guard.
- i18n `supervisor` block, `auth.invite*`, `admin.supervisors`, `inbox.groupInvite`; `docs/feature-map.md` F02 and new F13;
  `web/AGENTS.md` accounts section.

## Threat model

- **Guessing or leaking an invite token:** 256 random bits; only the SHA-256 is stored, so a database read does not
  give working links; invites expire (at most 30 days); the sign-up page with a token is served no-store, no-referrer
  and noindex. A personal invite has no token at all and is bound to one learner.
- **A new account kind treated as an admin:** code that tested `kind === "learner"` to restrict would let a supervisor
  through; the media route now names the admin (`mayStreamItem`, unit-tested), and every page and action names the
  kind it allows.
- **Account lookup and inbox flooding through personal invites:** one answer for unknown, wrong-role and
  wrong-branch emails; one open personal invite per learner and group (advisory lock in the transaction).
- **Tampering with the role field:** on the invite path the server never reads `role`, `branch` or a group from the
  form; the test posts a different role and checks the learner gets the invite's.
- **Reusing an invite beyond its uses:** the row is locked `FOR UPDATE` in the sign-up transaction and `uses <=
  max_uses` is also a CHECK constraint; the test runs two sign-ups at once on a one-use invite and exactly one wins.
- **A supervisor reading or changing another group:** every function takes the session's supervisor account id and
  filters on it; making an invite for someone else's group fails. Test: supervisor B sees none of A's groups,
  members or invites and cannot invite into A's group.
- **Accepting someone else's personal invite:** the accept action reads the learner from the session and the invite
  must name that learner. Test: another learner's accept is refused.
- **Privilege escalation through sign-up:** sign-up only ever creates `learner` accounts; supervisor accounts are made
  only by `requireAdmin()` actions.
- **Read-only SQL role:** no grant changes; `hl_readonly` cannot read the new tables.

## Verification

- `web/db/tests/supervisors.test.ts`: role from invite (form role ignored); expired and used-up invites refused;
  concurrent one-use invite; supervisor isolation; personal invite only for its learner, only with the group's role
  and branch, the same answer for unknown and mismatched emails, no second open invite; joining a second group moves
  the member.
- `logic.test.ts`: `inviteStatus`, `homeFor`, `mayStreamItem`, `carriesToken`.
- `node scripts/check.mjs`; `pnpm test:db`; `node scripts/verify-app.mjs F02 F12 F13` in Arabic and English on a
  disposable database.

## Risks and rollback

Additive: new tables and wider checks. Rollback, in this order, before reverting the PR:

```sql
DELETE FROM notifications WHERE kind = 'group_invite';   -- the old inbox code throws on this kind, and the old 012 re-adds a narrower check
DELETE FROM accounts WHERE kind = 'supervisor';           -- cascades their sessions, groups, members and invites
```

Then revert the PR (it also reverts the re-run guard added to 012's kind widening). The wider `accounts` check stays;
the old 012 narrows the notifications check again, which works because the `group_invite` rows are gone.
