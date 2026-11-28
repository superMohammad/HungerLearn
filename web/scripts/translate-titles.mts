/**
 * Backfills translated procedure titles (migration 006) for every document's CURRENT version only (older versions
 * keep none; their procedures are not shown to learners), one LLM call per
 * version, through the same function the upload pipeline uses. Run: pnpm titles:translate
 * Stops at the first failure and says which document failed; re-running skips titles already translated.
 */
import { sql } from "@/lib/db";
import { translateMissingTitles } from "@/lib/pipeline";
import { getDocument } from "@/lib/repo";

const ids = await sql()<{ document_id: string }[]>`SELECT document_id FROM hl_documents WHERE current_version_id IS NOT NULL ORDER BY created_at`;
for (const { document_id: documentId } of ids) {
  const doc = await getDocument(documentId);
  if (doc.currentVersionId === null) throw new Error(`Document ${documentId} lost its current version during the backfill`);
  const versionId = doc.currentVersionId;
  const started = Date.now();
  const translated = await translateMissingTitles(doc, versionId);
  console.log(JSON.stringify({ event: "titles.translated", documentId: doc.documentId, versionId, translated, ms: Date.now() - started }));
}
await sql().end();
