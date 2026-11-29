"""Workflow 1 - understand a document version and store its clauses."""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import ValidationError
from rapidfuzz import fuzz

from docproc.concurrency import map_ordered
from docproc.loaders import detect_format
from docproc.loaders.docx import load_docx
from docproc.loaders.pdf import probe_pdf, render_page_png
from docproc.loaders.text import load_text
from docproc.loaders.text_blocks import text_to_blocks
from docproc.llm.base import ClauseExtractor, merge_single_paragraph
from docproc.matching import ID_NAMESPACE
from docproc.models import (
    Audience, Block, ClauseDraft, ClauseRecord, ExtractionIssue, Section, SourceLocation, VersionInfo,
)
from docproc.normalize import content_hash, normalize, normalize_with_map, strip_title_line
from docproc.ocr.base import OCRAdapter, OCRPageRequest
from docproc.storage.base import SqlRepository


class UnderstandState(TypedDict, total=False):
    document_id: str
    version_id: str
    file_path: str
    file_format: str
    page_count: int | None
    page_blocks: dict[int, list[Block]]      # PDF page / image index -> blocks (docx: key 0)
    pages_to_ocr: list[dict[str, Any]]       # {"page", "image_path", "image_name"}
    failed_pages: list[int]
    issues: list[ExtractionIssue]
    sections: list[Section]
    drafts: list[tuple[str, ClauseDraft]]    # (section_id, draft)
    records: list[ClauseRecord]


# file_format -> SourceLocation.kind
LOCATION_KIND: dict[str, str] = {"pdf": "pdf_page", "docx": "docx", "txt": "text", "image": "image"}

@dataclass
class UnderstandDeps:
    repo: SqlRepository
    extractor: ClauseExtractor
    ocr: OCRAdapter
    llm_concurrency: int  # sections extracted in parallel (1 = one at a time)
    ocr_concurrency: int  # pages OCR'd in parallel (1 = one at a time, which keeps GPU memory flat)
    work_dir: Path = Path("data/pages")
    min_page_chars: int = 40
    min_letter_ratio: float = 0.5


def build_understand_graph(deps: UnderstandDeps):
    # ------------------------------------------------------------------ nodes
    def load_input(state: UnderstandState) -> UnderstandState:
        path = Path(state["file_path"])
        if not path.is_file():
            raise FileNotFoundError(path)
        if not state.get("document_id") or not state.get("version_id"):
            raise ValueError("document_id and version_id are required")
        return {"file_format": detect_format(path), "issues": [], "failed_pages": [], "page_blocks": {}, "pages_to_ocr": []}

    def parse_native(state: UnderstandState) -> UnderstandState:
        fmt, path = state["file_format"], Path(state["file_path"])
        page_blocks: dict[int, list[Block]] = {}
        to_ocr: list[dict[str, Any]] = []
        page_count = None
        if fmt == "docx":
            blocks, _warnings = load_docx(path)
            page_blocks[0] = blocks
        elif fmt == "txt":
            page_blocks[0] = load_text(path)
        elif fmt == "pdf":
            pages = probe_pdf(path, deps.min_page_chars, deps.min_letter_ratio)
            page_count = len(pages)
            issues = list(state.get("issues", []))
            for p in pages:
                if p.order_repaired_lines:
                    issues.append(ExtractionIssue(
                        kind="reading_order_repaired", page=p.page, blocking=False,
                        detail=f"{p.order_repaired_lines} line(s) had Arabic in visual order; restored logical order",
                    ))
                if p.needs_ocr:
                    img = deps.work_dir / state["document_id"] / state["version_id"] / f"page_{p.page:04d}.png"
                    render_page_png(path, p.page, img)
                    to_ocr.append({"page": p.page, "image_path": str(img), "image_name": None, "reason": p.reason})
                else:
                    page_blocks[p.page] = text_to_blocks(p.text, 0, page=p.page)
        else:  # standalone image: index 1, keep the filename
            page_count = 1
            to_ocr.append({"page": 1, "image_path": str(path), "image_name": path.name, "reason": "image"})
        out: UnderstandState = {"page_blocks": page_blocks, "pages_to_ocr": to_ocr, "page_count": page_count}
        if fmt == "pdf":
            out["issues"] = issues
        return out

    def ocr_pages(state: UnderstandState) -> UnderstandState:
        page_blocks = dict(state["page_blocks"])
        failed = list(state.get("failed_pages", []))
        issues = list(state.get("issues", []))
        is_image = state["file_format"] == "image"
        requests = [
            OCRPageRequest(
                document_id=state["document_id"], version_id=state["version_id"], page=item["page"],
                source_file=Path(state["file_path"]), image_path=Path(item["image_path"]), image_name=item["image_name"],
            )
            for item in state["pages_to_ocr"]
        ]
        results = map_ordered(deps.ocr.ocr_page, requests, deps.ocr_concurrency)
        for item, res in zip(state["pages_to_ocr"], results):
            if res.ok:
                page_blocks[item["page"]] = text_to_blocks(
                    res.text, 0, page=None if is_image else item["page"],
                    image_name=item["image_name"], image_index=item["page"] if is_image else None, text_source="ocr",
                )
            else:
                failed.append(item["page"])
                issues.append(ExtractionIssue(kind="ocr_failed", page=item["page"], detail=f"{res.engine}: {res.error}"))
        return {"page_blocks": page_blocks, "failed_pages": sorted(failed), "issues": issues}

    def segment_sections(state: UnderstandState) -> UnderstandState:
        blocks: list[Block] = []
        for key in sorted(state["page_blocks"]):
            for b in state["page_blocks"][key]:
                blocks.append(b.model_copy(update={"index": len(blocks)}))
        sections: list[Section] = []
        stack: list[tuple[int, str]] = []
        current: list[Block] = []

        def flush():
            if current:
                path = [t for _, t in stack]
                sections.append(Section(section_id=f"s{len(sections) + 1}", heading_path=path,
                                        heading=path[-1] if path else None, blocks=list(current)))

        for b in blocks:
            if b.kind == "heading":
                flush()
                current = []
                level = b.level or 1
                while stack and stack[-1][0] >= level:
                    stack.pop()
                stack.append((level, b.text))
            else:
                current.append(b)
        flush()
        return {"sections": sections}

    def extract_section(sec: Section) -> list[ClauseDraft] | ExtractionIssue:
        try:
            return merge_single_paragraph(sec, deps.extractor.extract(sec))
        except (ValidationError, ValueError, RuntimeError) as e:
            return ExtractionIssue(kind="llm_error", section_id=sec.section_id,
                                   page=sec.blocks[0].page if sec.blocks else None, detail=str(e)[:500])

    def extract_clauses(state: UnderstandState) -> UnderstandState:
        drafts: list[tuple[str, ClauseDraft]] = []
        issues = list(state.get("issues", []))
        outcomes = map_ordered(extract_section, state["sections"], deps.llm_concurrency)
        for sec, outcome in zip(state["sections"], outcomes):  # input order, so results never depend on timing
            if isinstance(outcome, ExtractionIssue):
                issues.append(outcome)
            else:
                drafts.extend((sec.section_id, d) for d in outcome)
        return {"drafts": drafts, "issues": issues}

    def validate_clauses(state: UnderstandState) -> UnderstandState:
        sections = {s.section_id: s for s in state["sections"]}
        issues = list(state.get("issues", []))
        records: list[ClauseRecord] = []
        seen_spans: set[tuple[str, int, int]] = set()
        located_drafts = [(section_id, d, _locate_quote(sections[section_id], d.quote)) for section_id, d in state["drafts"]]
        covered: dict[str, list[tuple[int, int]]] = {}
        for section_id, _, loc in located_drafts:
            if loc is not None:
                covered.setdefault(section_id, []).append((loc[1], loc[2]))
        for section_id, d, located in located_drafts:
            sec = sections[section_id]
            if located is None:
                issues.append(ExtractionIssue(kind="quote_not_found", section_id=section_id,
                                              page=sec.blocks[0].page if sec.blocks else None,
                                              detail=f"quote not found in source text: {d.quote[:120]!r}"))
                continue
            quote, start, end, block, fuzzy = located
            titled = _with_numbered_title_line(sec.text, start, end, covered[section_id])
            if titled != start:
                quote, start, block = sec.text[titled:end], titled, _block_at(sec, titled)
            if fuzzy:
                issues.append(ExtractionIssue(kind="quote_fuzzy_matched", section_id=section_id, page=block.page, blocking=False,
                                              detail="LLM quote differed slightly; stored exact source span instead"))
            if (section_id, start, end) in seen_spans:
                continue
            seen_spans.add((section_id, start, end))

            audiences, source, evidence = list(d.audiences), d.audience_source, d.audience_evidence
            if source == "inherited":
                heading_hit = next((h for h in reversed(sec.heading_path) if evidence and normalize(evidence) in normalize(h)), None)
                if heading_hit is None:
                    from docproc.llm.fixture import detect_audiences
                    heading_hit = next((h for h in reversed(sec.heading_path) if set(detect_audiences(h)) & set(audiences)), None)
                if heading_hit is None:
                    issues.append(ExtractionIssue(kind="audience_evidence_missing", section_id=section_id, page=block.page,
                                                  blocking=False, detail=f"inherited audience without heading evidence: {quote[:80]!r}"))
                    audiences, source, evidence = [Audience.unspecified], "unspecified", None
                else:
                    evidence = heading_hit
            loc = SourceLocation(
                kind=LOCATION_KIND[state["file_format"]],
                page=block.page, image_name=block.image_name, image_index=block.image_index,
                block_index=block.index, heading_path=sec.heading_path, text_source=block.text_source,
            )
            h = content_hash(quote, [a.value for a in audiences], d.heading or sec.heading)
            ordinal = len(records)
            records.append(ClauseRecord(
                record_id=str(uuid.uuid5(ID_NAMESPACE, f"rec|{state['document_id']}|{state['version_id']}|{ordinal}|{h}")),
                document_id=state["document_id"], version_id=state["version_id"], ordinal=ordinal,
                quote=quote, statement=d.statement, steps=d.steps, audiences=audiences, audience_source=source,
                audience_evidence=evidence, clause_number=d.clause_number, heading=d.heading or sec.heading,
                location=loc, content_hash=h,
            ))
        dup = {}
        for r in records:
            dup.setdefault(r.content_hash, []).append(r.ordinal)
        for hsh, ords in dup.items():
            if len(ords) > 1:
                issues.append(ExtractionIssue(kind="duplicate_hash", blocking=False,
                                              detail=f"identical clause text appears {len(ords)} times (ordinals {ords})"))
        return {"records": records, "issues": issues}

    def hash_and_persist(state: UnderstandState) -> UnderstandState:
        info = VersionInfo(
            document_id=state["document_id"], version_id=state["version_id"], source_file=str(state["file_path"]),
            file_format=state["file_format"], page_count=state.get("page_count"),  # type: ignore[arg-type]
            failed_pages=state.get("failed_pages", []), issues=state.get("issues", []),
        )
        deps.repo.upsert_version(info, state["records"])
        return {}

    def route_after_parse(state: UnderstandState) -> str:
        return "ocr_pages" if state.get("pages_to_ocr") else "segment_sections"

    # ------------------------------------------------------------------ graph
    g = StateGraph(UnderstandState)
    g.add_node("load_input", load_input)
    g.add_node("parse_native", parse_native)
    g.add_node("ocr_pages", ocr_pages)
    g.add_node("segment_sections", segment_sections)
    g.add_node("extract_clauses", extract_clauses)
    g.add_node("validate_clauses", validate_clauses)
    g.add_node("hash_and_persist", hash_and_persist)
    g.add_edge(START, "load_input")
    g.add_edge("load_input", "parse_native")
    g.add_conditional_edges("parse_native", route_after_parse, ["ocr_pages", "segment_sections"])
    g.add_edge("ocr_pages", "segment_sections")
    g.add_edge("segment_sections", "extract_clauses")
    g.add_edge("extract_clauses", "validate_clauses")
    g.add_edge("validate_clauses", "hash_and_persist")
    g.add_edge("hash_and_persist", END)
    return g.compile()


def _snap_to_words(text: str, start: int, end: int) -> tuple[int, int]:
    """Shrinks a fuzzy span so it never starts or ends inside a word (e.g. the tail of a heading)."""
    while start < end and start > 0 and text[start - 1].isalnum() and text[start].isalnum():
        start += 1
    while start < end and text[start].isspace():
        start += 1
    while end > start and end < len(text) and text[end - 1].isalnum() and text[end].isalnum():
        end -= 1
    while end > start and text[end - 1].isspace():
        end -= 1
    return start, end


def _block_at(sec: Section, pos: int) -> Block:
    """The block of `sec.text` (blocks joined by newlines) that holds character `pos`. Pure."""
    off = 0
    found = sec.blocks[0]
    for b in sec.blocks:
        if off > pos:
            break
        found = b
        off += len(b.text) + 1
    return found


def _with_numbered_title_line(text: str, start: int, end: int, covered: list[tuple[int, int]]) -> int:
    """Start of the span `text[start:end]` widened over a numbered title line right above it. Pure.

    Whether the model copies a procedure's title line ("1. Open the delay case") into the quote varies
    from run to run. `matching.same_but_title` needs it in the quote as evidence when the other version
    (a PDF text layer) has it inline. The line is taken only if `strip_title_line` strips it, so the content
    hash cannot change, and only if no other draft's span in the section covers it (a short numbered rule
    such as "3. Wear gloves" is then its own clause, not this one's title).
    """
    if strip_title_line(text[start:end]) != text[start:end]:
        return start  # it already starts with its own title line; a second one would enter the hash
    line_end = text.rfind("\n", 0, start)
    if line_end < 0 or text[line_end + 1:start].strip():
        return start
    line_start = text.rfind("\n", 0, line_end) + 1
    if any(s < line_end and e > line_start for s, e in covered):
        return start
    if strip_title_line(text[line_start:end]).strip() != text[start:end].strip():
        return start
    return line_start + (len(text[line_start:line_end]) - len(text[line_start:line_end].lstrip()))


def _locate_quote(sec: Section, quote: str) -> tuple[str, int, int, Block, bool] | None:
    """Find the quote in the section text; return the exact *source* span and its block."""
    text = sec.text
    norm_text, idx = normalize_with_map(text)
    norm_quote = normalize_with_map(quote)[0]
    if not norm_quote:
        return None
    fuzzy = False
    i = norm_text.find(norm_quote)
    if i >= 0:
        j = i + len(norm_quote)
    else:
        al = fuzz.partial_ratio_alignment(norm_quote, norm_text)
        if al is None or al.score < 95 or (al.dest_end - al.dest_start) < 0.9 * len(norm_quote):
            return None
        i, j, fuzzy = al.dest_start, al.dest_end, True
    start, end = idx[i], idx[j - 1] + 1
    if fuzzy:
        start, end = _snap_to_words(text, start, end)
    return text[start:end], start, end, _block_at(sec, start), fuzzy
