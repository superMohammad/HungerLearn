<div align="center">

<img src="web/public/brand/hungerlearn-logo.png" alt="Hunger Learn" width="150">

# Hunger Learn · هنقر ليرن

**Turn any procedure document into role-specific training, approved by a human and proven by every learner.**

![Next.js](https://img.shields.io/badge/Next.js-16-000?style=flat-square&logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=fff)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=fff)
![Vercel AI SDK](https://img.shields.io/badge/Vercel_AI_SDK-7-000?style=flat-square&logo=vercel)
![LangGraph](https://img.shields.io/badge/LangGraph-docproc-1c3c3c?style=flat-square&logo=langchain)
![Postgres](https://img.shields.io/badge/Postgres_17-pgvector-336791?style=flat-square&logo=postgresql&logoColor=fff)
![Gemma](https://img.shields.io/badge/Gemma_4-Ollama-4285f4?style=flat-square&logo=google&logoColor=fff)

`Arabic-first (RTL)` · `English` · `PDF · Word · text · scans`

</div>

---

Every delivery company runs on procedures: what a courier does when an order is
late, how a restaurant seals a bag, how support handles a duplicate charge. Those
rules live in long documents that nobody reads, and they change every few months.

**Hunger Learn reads the document for you.** It finds every rule and the exact
place it is written, writes short lessons and exams for each role, and waits for
a trainer to approve them. Learners then prove what they know on their own
device, and supervisors see who is ready. When a new version of the document
arrives, only the procedures that changed go back through the loop.

<div align="center">

<a href="docs/media/hungerlearn-demo.mp4"><img src="docs/media/hungerlearn-demo.gif" alt="Hunger Learn in 90 seconds" width="100%"></a>

**[▶ Watch the 90-second walkthrough](docs/media/hungerlearn-demo.mp4)**: built from screens of the running app, in Arabic

</div>

<br>

| | Result |
|---|:---:|
| **Rules found** in 12 documents (3 of them scans) | **126 / 126** |
| **Rules invented** that are not in the document | **0** |
| **v1 → v2 changes sorted correctly** (kept, changed, added, removed) | **33 / 33** |
| **Training kept** in an example update where one rule of 11 changed | **10 / 11 procedures** |

<sub>Measured with <code>docproc eval --real</code> on the dev split of the synthetic SOP corpus (Gemma 4, 26 Nov 2026). The update example is the courier pickup procedure, upload 2.</sub>

---

## How it works

<p align="center"><img src="docs/diagrams/architecture.jpg" alt="How Hunger Learn works: six stages from document to readiness" width="100%"></p>

1. **Understand the document.** Upload a PDF, Word file, text or scan in Arabic or English. Rules are extracted per section, and every quote is checked against the source.
2. **Generate training.** For each procedure and each role: a lesson, practice and an exam. Every item cites the clause it came from, passes an exact-quote check and an LLM judge, and is flagged ⚠ if it fails.
3. **Human approval.** A trainer sees each item next to its source clause, flagged items first, and approves, edits or rejects it. Nothing reaches a learner without this step.
4. **Learn and prove mastery.** Lesson and video, then practice, then an exam with a *"How sure are you?"* tap on every answer. Pass and you earn the badge.
5. **Monitor readiness.** Pass rates per procedure, branch and learner. It also flags who was *confident and wrong*. Supervisors can ask a question in plain Arabic and get the answer from a read-only view.
6. **New version (v2).** Unchanged clauses keep their training at zero AI cost. Only the changed procedures are regenerated, and learners who had passed them get a short *"What changed?"* lesson.

---

## Have a look

**One upload, many procedures.** Upload a procedure document with its role and
language. Each one becomes a list of named procedures with their published and
pending items.

![Procedure documents](docs/images/admin-documents.jpg)

**Review next to the source.** Every generated item sits beside the clause it
came from. Items the checks could not confirm are flagged and shown first.

![Content review](docs/images/review.jpg)

**One layout per role and device.** The same approved content is laid out for each role and device.

<table>
<tr>
<td width="30%" align="center"><img src="docs/images/courier-phone.jpg" alt="Courier on a phone"></td>
<td width="70%" align="center">
<img src="docs/images/employee-laptop.jpg" alt="Operations employee on a laptop"><br><br>
<img src="docs/images/partner-tablet.jpg" alt="Partner on a tablet" width="70%">
</td>
</tr>
<tr>
<td align="center"><b>Courier · phone</b><br>short video + one timed decision</td>
<td align="center"><b>Operations · laptop</b>: spot the mistake in a scenario<br><b>Partner · tablet</b>: practice, then the checklist</td>
</tr>
</table>

**Only what changed.** When v2 arrives, the app compares it clause by clause.
Here 10 rules stayed the same and 1 changed, so only one procedure needs new
training.

![What changed in this version](docs/images/what-changed.jpg)

**Arabic and English, one click apart.** Every page works in both languages, right-to-left included.

![The landing page](docs/images/landing-en.jpg)

---

## Who does what

<p align="center"><img src="docs/diagrams/user-journey.png" alt="User journey: admin, AI agents, learners and supervisors" width="100%"></p>

## The agents

Each agent has one job, and every output is checked before a person sees it.

<p align="center"><img src="docs/diagrams/agents-workflow.png" alt="Agents workflow: reader, organizer, trainer, checker, human gate, video maker, analyst" width="100%"></p>

## How it's built

<p align="center"><img src="docs/diagrams/architecture-technologies.png" alt="Architecture and technologies" width="100%"></p>

| Piece | What it does |
|---|---|
| **Next.js 16 + React 19** | The web app: upload, review, learner flow, readiness, scoreboard, Arabic and English |
| **Vercel AI SDK** | Every LLM call in the app, against any OpenAI-compatible endpoint |
| **Gemma 4 via Ollama** | Writes the training and judges it, locally by default |
| **docproc** (Python + LangGraph) | Reads documents and scans, extracts rules with citations, compares v1 and v2 |
| **EmbeddingGemma + pgvector** | Matches clauses by meaning, so moved rules keep their training |
| **hlmedia** (Python + ffmpeg) | Builds the short lesson videos with the logo and on-screen text |
| **Postgres 17** | One database for clauses, training, attempts, audit log and readiness |

---

## Run it

**Prerequisites:** Docker · Node 22+ and pnpm · Python 3.11–3.13 and [uv](https://docs.astral.sh/uv/) · an OpenAI-compatible LLM ([Ollama](https://ollama.com) with `gemma4` by default)

```bash
# 1. Database: Postgres 17 + pgvector on 127.0.0.1:5442
docker compose up -d

# 2. Document processing
cd ./-/docproc
uv venv .venv-linux && VIRTUAL_ENV=.venv-linux uv pip install -e ".[dev,pg,gemma]"
cp .env.example .env          # backend, LLM, embeddings and OCR settings
cd ../..

# 3. Lesson videos
cd media && uv venv .venv && VIRTUAL_ENV=.venv uv pip install -e ".[dev]" && cd ..

# 4. Web app → http://localhost:3000
cd web
pnpm install
cp .env.example .env.local    # fill in the absolute paths and DEMO_PASSWORD
pnpm db:migrate && pnpm db:seed
pnpm dev
```

On a laptop without a GPU, one command sets everything up against any hosted LLM:

```bash
LLM_BASE_URL=<…/v1> LLM_MODEL=<model> LLM_API_KEY=<key> LLM_CONCURRENCY=8 \
DEMO_PASSWORD=<min 8 chars> LLM_PRICES_USD_PER_MTOK='{"<model>":{"input":0,"output":0}}' \
node scripts/setup-teammate.mjs
```

Check everything (lint, types, tests and `next build`) with `node scripts/check.mjs`.

---

## Repository

| Folder | Contents |
|---|---|
| [`web/`](web) | The Next.js app, its migrations and end-to-end tests |
| [`-/docproc/`](-/docproc) | Document understanding and v1 → v2 comparison ([details](-/docproc/README.md)) |
| [`media/`](media) | `hlmedia`, the lesson video builder |
| [`data/synthetic_sops/`](data/synthetic_sops) | Synthetic SOPs (Arabic and English, PDF, Word, text, scans, plus long v3 versions) with gold labels ([details](data/synthetic_sops/README.md)) |
| [`docs/`](docs) | Design identity, feature map, plans, and the images in this README |
| [`scripts/`](scripts) | Checks, git hooks and team setup, plain Node with no dependencies |
| [`hunger-learn-training-generator-prompt.md`](hunger-learn-training-generator-prompt.md) | The system prompt that writes the training |
| [`hunger-learn-mvp-architecture.md`](hunger-learn-mvp-architecture.md) | The full architecture, stage by stage |

---

<div align="center">

**Team Hunger Learn**

Mohammad Almalke · Mohammad Albalawi · Yasser Altayari

</div>
