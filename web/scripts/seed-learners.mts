/**
 * Seeds demo learners from the synthetic corpus (data/synthetic_sops/dev/gold/learners.json), one sign-in
 * account per learner, the platform admin account, and a demo supervisor with one courier team. All demo accounts share DEMO_PASSWORD (web/.env.local). The
 * sign-in page does not list them: they serve verify-app, the e2e tests and the admin's own sign-in.
 * Run: pnpm db:seed
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import { ADMIN, BRANCH_AR, EMAILS, GoldLearnersSchema, NAMES, SUPERVISOR } from "../src/lib/demo-personas";
import { hashPassword } from "../src/lib/password";

const DEVICE_FOR_ROLE = { courier: "phone", employee: "laptop", partner: "tablet" } as const;

function required<T>(map: Record<string, T>, key: string, what: string): T {
  const value = map[key];
  if (value === undefined) throw new Error(`No ${what} for "${key}"; add it to web/src/lib/demo-personas.ts`);
  return value;
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === "") throw new Error("DATABASE_URL is not set (see web/.env.example)");
  const file = path.join(import.meta.dirname, "..", "..", "data", "synthetic_sops", "dev", "gold", "learners.json");
  const gold = GoldLearnersSchema.parse(JSON.parse(await readFile(file, "utf8")));
  const password = process.env.DEMO_PASSWORD;
  if (password === undefined || password.length < 8) throw new Error("DEMO_PASSWORD (min 8 chars) is not set (see web/.env.example)");
  const db = postgres(url, { max: 1 });
  try {
    for (const l of gold.learners) {
      const name = required(NAMES, l.learner_id, "display name");
      const branch = required(BRANCH_AR, l.branch, "Arabic branch name");
      await db`
        INSERT INTO learners (learner_id, name, name_ar, role, branch, language, device)
        VALUES (${l.learner_id}, ${name.en}, ${name.ar}, ${l.role}, ${branch}, ${l.language}, ${DEVICE_FOR_ROLE[l.role]})
        ON CONFLICT (learner_id) DO UPDATE SET name = EXCLUDED.name, name_ar = EXCLUDED.name_ar, branch = EXCLUDED.branch`;
      await db`
        INSERT INTO accounts (email, password_hash, display_name, display_name_ar, kind, learner_id)
        VALUES (${required(EMAILS, l.learner_id, "email")}, ${await hashPassword(password)}, ${name.en}, ${name.ar}, 'learner', ${l.learner_id})
        ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, display_name = EXCLUDED.display_name, display_name_ar = EXCLUDED.display_name_ar`;
    }
    await db`
      INSERT INTO accounts (email, password_hash, display_name, display_name_ar, kind, learner_id)
      VALUES (${ADMIN.email}, ${await hashPassword(password)}, ${ADMIN.name.en}, ${ADMIN.name.ar}, 'admin', NULL)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, display_name = EXCLUDED.display_name, display_name_ar = EXCLUDED.display_name_ar`;
    const [supervisor] = await db<{ account_id: string }[]>`
      INSERT INTO accounts (email, password_hash, display_name, display_name_ar, kind, learner_id)
      VALUES (${SUPERVISOR.email}, ${await hashPassword(password)}, ${SUPERVISOR.name.en}, ${SUPERVISOR.name.ar}, 'supervisor', NULL)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, display_name = EXCLUDED.display_name, display_name_ar = EXCLUDED.display_name_ar
      RETURNING account_id`;
    const g = SUPERVISOR.group;
    await db`
      INSERT INTO supervisor_groups (supervisor_account_id, name, role, branch)
      SELECT ${supervisor.account_id}, ${g.name}, ${g.role}, ${g.branch}
      WHERE NOT EXISTS (SELECT 1 FROM supervisor_groups WHERE supervisor_account_id = ${supervisor.account_id} AND name = ${g.name})`;
    const members = gold.learners.filter((l) => l.role === g.role && l.branch === g.goldBranch).map((l) => l.learner_id);
    // A learner who has since joined another team stays there (one team per employee).
    await db`
      INSERT INTO group_members (group_id, learner_id)
      SELECT sg.group_id, m.learner_id FROM supervisor_groups sg CROSS JOIN unnest(${members}::text[]) AS m(learner_id)
      WHERE sg.supervisor_account_id = ${supervisor.account_id} AND sg.name = ${g.name}
      ON CONFLICT (learner_id) DO NOTHING`;
    console.log("seeded learners and accounts", { learners: gold.learners.length, admin: ADMIN.email, supervisor: SUPERVISOR.email, teamMembers: members.length });
  } finally {
    await db.end();
  }
}

await main();
