import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { assertDisposable, ensureComparisons, type Spec } from "./b7-fixtures";

/**
 * B9 browser fixtures: a learner who passed two procedures of one document on upload 1 (two badges, saved
 * as mastery rows), then upload 2 changes one procedure (`spec.hops[0]`) and leaves the other alone.
 * `upload()` stores upload 2 the way the pipeline leaves it: v2 current with published training for both
 * procedures (the unchanged one carried over), v1 retired, and the changed procedure's learners flagged
 * like flagAffectedLearners (src/lib/learning.ts) does. Same disposable-database guard as e2e/b7-fixtures.ts.
 */
export type BadgeSeed = { documentId: string; changed: string; unchanged: string; changedPath: string };

function mcq(right: string, wrong: string, prompt: string) {
  return {
    format: "mcq", prompt, scene: null, time_limit_seconds: null, feedback: "—", confidence_tap: true, correct_order: [],
    options: [{ text: right, correct: true, misconception: null }, { text: wrong, correct: false, misconception: "the old rule" }],
  };
}

export class B9Fixtures {
  private readonly db: postgres.Sql;
  private readonly run = randomUUID().slice(0, 8);
  private readonly documents: string[] = [];

  constructor() {
    this.db = postgres(assertDisposable(), { max: 1, onnotice: () => undefined });
  }

  private async publish(spec: Spec, documentId: string, versionId: string, procedureKey: string, title: string, ordinal: number): Promise<void> {
    const db = this.db;
    const [p] = await db<{ id: string }[]>`
      INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
      VALUES (${documentId}, ${versionId}, ${procedureKey}, ${ordinal}, ${title}, ${db.json([title])}, ${db.json(spec.stableIds)}) RETURNING id`;
    const [pkg] = await db<{ id: string }[]>`
      INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
      VALUES (${p.id}, ${documentId}, ${versionId}, ${procedureKey}, ${spec.role}, ${spec.language}, 'ok', '[]', '[]', '[]') RETURNING id`;
    const items: [string, number, unknown][] = [
      ["lesson", 0, { title, key_points: [{ text: spec.right, stable_id: spec.cites, quote: spec.cited }], video: null }],
      ["practice", 1, mcq(spec.right, spec.wrong, `${title} (1)`)],
      ["exam", 2, mcq(spec.right, spec.wrong, `${title} (2)`)],
    ];
    for (const [kind, i, payload] of items) {
      await db`INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
               VALUES (${pkg.id}, ${documentId}, ${versionId}, ${procedureKey}, ${spec.role}, ${kind}, ${i}, ${spec.cites}, ${spec.cited},
                       ${db.json(payload as never)}, 'published')`;
    }
  }

  /** Upload 1 current, both procedures published, and `learnerId` mastered both on v1. */
  async seed(spec: Spec, unchangedTitle: string, learnerId: string): Promise<BadgeSeed> {
    const db = this.db;
    const documentId = `b9-${this.run}-${spec.suffix}`;
    const changed = `${documentId}-changed`;
    const unchanged = `${documentId}-unchanged`;
    this.documents.push(documentId);
    await ensureComparisons(db);
    await db`INSERT INTO hl_documents (document_id, title, role, language, current_version_id)
             VALUES (${documentId}, ${spec.title}, ${spec.role}, ${spec.language}, 'v1')`;
    await this.publish(spec, documentId, "v1", changed, spec.procedureTitle, 0);
    await this.publish(spec, documentId, "v1", unchanged, unchangedTitle, 1);
    for (const key of [changed, unchanged]) {
      await db`INSERT INTO mastery (learner_id, document_id, procedure_key, version_id, state)
               VALUES (${learnerId}, ${documentId}, ${key}, 'v1', 'mastered')`;
    }
    return { documentId, changed, unchanged, changedPath: `/learn/${documentId}/${changed}` };
  }

  /** Upload 2 changes `changed` (spec.hops[0]) and leaves `unchanged` alone. */
  async upload(spec: Spec, unchangedTitle: string, s: BadgeSeed): Promise<void> {
    const db = this.db;
    const report = {
      old_version_id: "v1", new_version_id: "v2", complete: true,
      summary: { unchanged: 0, moved: 0, changed: 0, added: 0, removed: 0, needs_review: 0 },
      clauses: spec.hops[0].map((c) => ({
        status: c.status, stable_id: c.stable_id, change_reasons: c.reasons,
        old: c.old === null ? null : { quote: c.old, heading: null }, new: c.new === null ? null : { quote: c.new, heading: null },
      })),
    };
    await db`INSERT INTO comparisons (document_id, new_version_id, old_version_id, complete, report)
             VALUES (${s.documentId}, 'v2', 'v1', true, ${db.json(report)})`;
    await this.publish(spec, s.documentId, "v2", s.changed, spec.procedureTitle, 0);
    await this.publish(spec, s.documentId, "v2", s.unchanged, unchangedTitle, 1);
    await db.begin(async (tx) => {
      await tx`UPDATE training_items SET status = 'outdated' WHERE document_id = ${s.documentId} AND version_id = 'v1'`;
      await tx`UPDATE hl_documents SET current_version_id = 'v2' WHERE document_id = ${s.documentId}`;
      // Same statements as flagAffectedLearners (src/lib/learning.ts), which e2e cannot import (server-only).
      const flagged = await tx<{ learner_id: string }[]>`
        UPDATE mastery SET version_id = CASE WHEN state = 'needs_refresh' THEN version_id ELSE 'v2' END,
                 state = 'needs_refresh', updated_at = now()
        WHERE document_id = ${s.documentId} AND procedure_key = ${s.changed} AND state IN ('mastered', 'in_progress', 'needs_refresh')
        RETURNING learner_id`;
      for (const { learner_id: learnerId } of flagged) {
        await tx`INSERT INTO notifications (learner_id, document_id, version_id, message, recipient_account_id, kind, payload)
                 VALUES (${learnerId}, ${s.documentId}, 'v2', ${spec.procedureTitle},
                         (SELECT account_id FROM accounts WHERE learner_id = ${learnerId}), 'procedure_updated',
                         ${tx.json({ document_id: s.documentId, version_id: "v2", procedure_key: s.changed })})`;
      }
    });
  }

  /** Deletes exactly this run's rows, in one transaction. Nothing cascades. */
  async cleanup(): Promise<void> {
    const docs = this.documents;
    if (docs.length > 0) {
      await this.db.begin(async (tx) => {
        await tx`DELETE FROM attempts WHERE document_id IN ${tx(docs)}`;
        await tx`DELETE FROM mastery WHERE document_id IN ${tx(docs)}`;
        await tx`DELETE FROM notifications WHERE document_id IN ${tx(docs)}`;
        await tx`DELETE FROM training_items WHERE document_id IN ${tx(docs)}`;
        await tx`DELETE FROM training_packages WHERE document_id IN ${tx(docs)}`;
        await tx`DELETE FROM procedures WHERE document_id IN ${tx(docs)}`;
        await tx`DELETE FROM comparisons WHERE document_id IN ${tx(docs)}`;
        await tx`DELETE FROM hl_documents WHERE document_id IN ${tx(docs)}`;
      });
    }
    await this.db.end();
  }
}
