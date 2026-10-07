# 🧠 Aurenex × AureMed — AI-Powered Medical Knowledge Hub

> **A unified workspace** where clinical reasoning meets personal knowledge management.  
> Built for doctors, researchers, and students who demand **evidence-based answers**, **inline citations**, and **zero hallucination**.

---

## 🎯 At a Glance

| | |
|---|---|
| **App Name** | Aurenex (consumer) / AureMed (clinical) |
| **Version** | 0.0.0 (active development) |
| **Stack** | React 19 · TypeScript · Vite · Express · Tailwind CSS · Mermaid · KaTeX |
| **AI Engine** | Google Gemini (3.6 Flash → 1.5 Pro fallback chain) |
| **Local Embeddings** | Xenova/all-MiniLM-L6-v2 (384-dim) via Web Worker |
| **Sandbox** | RLM (SuperagenticAI/rlm-code) — Python/JS execution, file ops, web fetch |
| **Search** | 3-Tier Cascade: Local (Notion/Drive) → Agent Reach (Jina/DuckDuckGo) → Internal |
| **Mobile** | Capacitor (Android/iOS) |
| **Auth** | Google OAuth + Guest mode (local-first) |
| **Storage** | IndexedDB (idb-keyval) + localStorage — fully offline-capable |

---

## ✨ Core Capabilities

### 🤖 **7 AI Personalities** — One App, Many Minds
| Personality | Role | Specialty |
|---|---|---|
| **AurePal** | 🎓 Concise & Insightful | General medical education, clinical pearls |
| **ExamPal** | 📚 Study Partner | Board prep, Anki/CSV/APKG flashcards, diagrams |
| **AureMed** | 🏥 Medical Research Expert | Evidence chains, PubMed/ClinicalTrials, skill chaining |
| **Muse** | 🎨 Creative & Imaginative | Analogies, storytelling, patient education |
| **Socrates** | ❓ Questioning Guide | Socratic dialogue, differential reasoning |
| **J.A.R.V.I.S.** | ⚙️ Precise & Technical | Code, protocols, structured outputs |
| **OCR** | 📄 Document Reconstruction | PDF/DOCX/CSV → structured text + embeddings |

### 🔍 **3-Tier Auto Scope Cascade** (Zero-Config Intelligence)
```mermaid
flowchart TD
    A[User Query] --> B{Tier 1: Local Workspace}
    B -->|Notion Pages<br/>Google Drive Files<br/>Local Notes| C[Semantic Search<br/>Xenova Embeddings]
    C --> D{Relevant<br/>Evidence Found?}
    D -->|Yes| E[Answer with<br/>Inline Citations]
    D -->|No| F[Tier 2: Agent Reach]
    F --> G[Jina AI Search<br/>DuckDuckGo Fallback]
    G --> H{Online Evidence<br/>Found?}
    H -->|Yes| E
    H -->|No| I[Tier 3: Internal Knowledge]
    I --> J[Model Reasoning<br/>(Flagged as Internal)]
```

- **Tier 1** — Your Notion workspace, Google Drive, local files (semantic search, 384-dim embeddings)
- **Tier 2** — Agent Reach (Jina AI reader + DuckDuckGo scrape) for live web evidence
- **Tier 3** — Model internal knowledge (explicitly labeled, never presented as sourced)

### 📚 **603 Medical Skills** (Local, Offline-First)
```mermaid
pie title Medical Skills Registry (603 total)
    "Evidence Insight" : 141
    "Data Analysis" : 153
    "Academic Writing" : 123
    "Protocol Design" : 72
    "Other" : 114
```
- **Full skill definitions**: instructions, execution steps, reference modules, hard rules, maturity frameworks
- **Real API integration**: PubMed (PMID), ClinicalTrials.gov (NCT), Europe PMC
- **Skill chaining**: Up to 5-step pipelines (e.g., Diagnosis → Evidence → Protocol → Write-up)
- **Categories**: Evidence Insight, Data Analysis, Academic Writing, Protocol Design, Other

### 🧪 **RLM Sandbox** — Code Execution in the Loop
```mermaid
sequenceDiagram
    participant User
    participant AI
    participant RLM_Bridge
    participant Python_Sandbox
    participant JS_Runtime
    User->>AI: "Plot survival curve from CSV"
    AI->>RLM_Bridge: execute_python({code, files})
    RLM_Bridge->>Python_Sandbox: stdin JSON
    Python_Sandbox-->>RLM_Bridge: stdout/stderr + artifacts
    RLM_Bridge-->>AI: Result + generated files
    AI->>User: Answer + interactive chart + download
```
- **Tools**: `execute_python`, `execute_javascript`, `search_files`, `read_file`, `write_file`, `list_files`, `web_fetch`, `run_command`, `execute_oversized_task`
- **OSINT** (disabled by default): `osint_lookup`, `maigret_search`, `ensure_osint_tools`
- **Runtimes**: Local (default), Docker, Modal, E2B, Daytona — auto-detected

### 📊 **Trajectory View V2** — DeepSeek Harness-Inspired
- Real-time WebSocket streaming (`/ws/trajectory`)
- Turn-aware timeline with expandable steps
- Tool call/result pairing with duration bars
- Token usage & cost tracking per LLM call
- Filter by event type, tool, error state, text search
- Export: JSONL, JSON, HTML report
- Virtualized list for 1000+ events

### 🔗 **Inline Citations & Evidence Panel**
- `[src_N]` markers → clickable pills with hover tooltips
- Source types: `aurenex_block`, `notion_block`, `drive_file`, `external_webpage`, `pubmed_article`, `clinical_trial`, `generated_diagram`
- Click → navigate to source (SPA routing for local, new tab for web)
- Evidence panel: confidence scores, snippets, deep links

### 🖼️ **Rich Media Rendering**
| Format | Inline | Carousel | Export |
|---|---|---|---|
| Images (PNG/JPG/SVG/WebP) | ✅ | ✅ | ✅ |
| Mermaid Diagrams | ✅ | ✅ | ✅ (SVG/PNG) |
| KaTeX Math | ✅ | — | ✅ |
| PDF | — | Viewer | ✅ |
| Audio (TTS) | 🔊 Play | — | ✅ |

### 📥 **Export Formats**
- **PDF** — Full chat with citations, diagrams, math
- **DOCX** — Structured document
- **Markdown** — Raw + citations
- **CSV** — Flashcards (Anki-ready, with embedded Mermaid as base64)
- **APKG** — Native Anki package (JSZip)
- **PPTX** — Slide decks from structured content
- **XLSX** — Tabular data

### 🎙️ **Voice & Multimodal**
- Speech-to-text (browser Web Speech API)
- Text-to-speech (Gemini TTS: Kore/Puck/Charon voices per personality)
- Image analysis (OCR, diagram extraction, clinical image reasoning)
- Video generation hooks (Veo/Imagen — scaffolded)

---

## 🏗️ Architecture Overview

```mermaid
graph TB
    subgraph Client["🌐 Client (React 19 + Vite)"]
        UI[AiChatWindow + Personalities]
        MD[MarkdownRenderer + Citations]
        TV[TrajectoryViewV2 + WebSocket]
        ED[PageEditor + Slash Commands]
        INT[Integrations: Notion/Drive/Google]
    end

    subgraph Server["🖥️ Server (Express + tsx)"]
        API_GEMINI[/api/gemini → Gemini Proxy/]
        API_NOTION[/api/notion → Notion Proxy/]
        API_RLM[/api/rlm → RLM Sandbox/]
        API_PROXY[/api/proxy-image/]
        WS[WebSocket /ws/trajectory]
        REPO[Auto-clone: Agent-Reach, RLM, Trajectory]
    end

    subgraph Services["⚙️ Core Services"]
        GS[geminiService.ts<br/>Orchestrator + Personalities]
        AS[autoEmbeddings.ts<br/>Sync + Dimension Guard]
        NS[notionService.ts<br/>Pages/Blocks/Tags]
        DS[dataService.ts<br/>IndexedDB + localStorage]
        RS[rlmService.ts<br/>Sandbox Bridge]
        QM[quotaAwareModelManager.ts<br/>429 Handling + Fallback]
        AQ[scopeOrchestrator.ts<br/>3-Tier Cascade]
        CS[citationCacheService.ts<br/>TTL + Compression]
    end

    subgraph Local["💾 Local-First Storage"]
        IDB[(IndexedDB<br/>Embeddings, Chats, Cache)]
        LS[(localStorage<br/>Sessions, Keys, UI State)]
    end

    subgraph External["☁️ External APIs"]
        GEM[Gemini API<br/>Models + Embeddings]
        NOTION[Notion API<br/>Pages, Blocks, Search]
        DRIVE[Google Drive API<br/>Files, Picker, Content]
        JINA[Jina AI Reader<br/>Web Content Extraction]
        PUBMED[PubMed/E-utilities<br/>Biomedical Literature]
        CT[ClinicalTrials.gov<br/>Trial Registry]
    end

    UI --> GS
    GS --> AQ
    AQ --> NS
    AQ --> DS
    AQ --> RS
    GS --> QM
    QM --> GEM
    NS --> NOTION
    DS --> IDB
    DS --> LS
    RS --> API_RLM
    API_RLM --> REPO
    TV --> WS
    INT --> DRIVE
    GS --> JINA
    GS --> PUBMED
    GS --> CT
```

---

## 🗺️ Roadmap

### ✅ **Completed (v0.1 — Foundation)**
- [x] React 19 + Vite + Express + TypeScript scaffold
- [x] 7 AI personalities with distinct system prompts
- [x] Notion integration (OAuth, sync, block-level search)
- [x] Google Drive integration (Picker, file content, embeddings)
- [x] Local embeddings (Xenova/all-MiniLM-L6-v2, Web Worker)
- [x] 3-Tier Auto Scope cascade (Local → Agent Reach → Internal)
- [x] RLM sandbox (Python/JS execution, file ops, web fetch)
- [x] Trajectory View V2 (real-time, filtering, export)
- [x] Inline citations + Evidence Panel
- [x] Mermaid + KaTeX rendering (with auto-fix heuristics)
- [x] 603 medical skills registry (local JSON, full definitions)
- [x] Skill chain executor (up to 5 steps)
- [x] AureMed service (PubMed, ClinicalTrials, evidence synthesis)
- [x] Quota-aware model manager (429 parsing, fallback chain)
- [x] Citation cache (TTL, compression, per-chat isolation)
- [x] Clinical validator (guideline cross-check, contraindications)
- [x] Translation pipeline (multi-language medical output)
- [x] Export: PDF, DOCX, MD, CSV, APKG, PPTX, XLSX
- [x] Voice I/O (STT/TTS) + Image analysis
- [x] Capacitor Android build
- [x] Google OAuth + Guest mode
- [x] **Google Drive config fix** (`.env` + Vite define shadowing fix)
- [x] **Oversized attachment handling** (120K char limit, middle-trim)

### 🚧 **In Progress (v0.2 — Polish & Scale)**
- [ ] **RLM v2 stabilization** — Docker runtime, session persistence, health checks
- [ ] **Trajectory V2 enhancements** — Nested tool calls, cost dashboard, session replay
- [ ] **Notion tagged-file fix** — Tag extraction, block mapping, zero-delay mentions
- [ ] **Inline image fetching** — CORS proxy, WebP conversion, lazy loading
- [ ] **OSINT pipeline hardening** — Windows maigret fixes, timeout tuning
- [ ] **Test infrastructure** — Vitest + Playwright + CI pipeline
- [ ] **Performance** — Bundle splitting, lazy routes, embedding worker pooling

### 🔮 **Planned (v0.3 — Clinical Grade)**
- [ ] **FHIR integration** — Patient records, clinical decision support
- [ ] **DICOM viewer** — Radiology images in chat
- [ ] **Guideline engine** — Live ESC/AHA/ACC/NICE protocol matching
- [ ] **Multi-user workspaces** — Shared notebooks, real-time collab
- [ ] **Plugin system** — Custom skills, tools, personalities
- [ ] **Offline-first PWA** — Service worker, background sync
- [ ] **iOS Capacitor build** — TestFlight distribution

### 🌟 **Vision (v1.0 — "The Doctor's Copilot")**
- [ ] **Real-time clinical reasoning** — Live differential updates as data arrives
- [ ] **Audit trail** — Full provenance for every clinical suggestion
- [ ] **Regulatory readiness** — HIPAA/GDPR compliance, audit logs
- [ ] **EHR integration** — Epic, Cerner, FHIR sandbox
- [ ] **Peer review mode** — Collaborative case discussion with citations

---

## ✅ What We've Done So Far — Verified Checklist

### 🎯 **Major Fix Batches (Chronological)**

#### **Batch 1 — Retrieval Accuracy & Freshness** (2026-09-06)
- [x] Mixed-dimension cosine guard (384 vs 3072 dim → return 0, not NaN)
- [x] NaN/Infinity sort & gate poisoning fix
- [x] Score promotion bug: `(b.score \|\| 1.0)` → `(Number.isFinite(b.score) ? b.score : 0)`
- [x] Dimension migration: `syncNotionPageEmbeddingsFromData` + `syncLocalPageEmbeddingsFromData` with `currentModelDimensionHint`
- [x] Data-loss guards: only `updatePageEmbeddings` when `embeddings.length > 0`
- [x] **Core "text not retrieved" bug**: `getSemanticRelevantNotionBlock` now fetches full page via `notionService.getNotionObject` when `page.content` missing
- [x] Persistent Notion cache TTL (5 min) + `@/#` picker background refresh
- [x] **E2E verified**: Untagged query cites correct Notion page; Tagged query filters to tagged items only

#### **Batch 2 — Speed, Tool Elimination & Render Crash** (2026-09-06)
- [x] `pageTitle` render crash fix: safe guarded locals for citation chips
- [x] `needsSandboxTools` heuristic (regex + attachment + tagged-item check)
- [x] Gated `tools.push` — 12 tool declarations only when sandbox needed
- [x] Gated SANDBOX MANDATE — model never instructed to init unused sandbox
- [x] OSINT @-mention false-positive guard (tagged-item title match → skip)
- [x] 6s → 800ms auto-continue wait reduction (eliminated 600s+ time sink)
- [x] **E2E verified**: Previously crashing 20 MCQ French query now renders fully (19 questions, citations, diagrams, Anki UI)

#### **Batch 3 — AurePal Error, MCQ Count/JSON & OSINT Disable** (2026-09-06)
- [x] TDZ violation fix: `const tools: any[] = []` moved BEFORE system mandates
- [x] Catch blocks now log real error + preserve partial answer
- [x] MCQ count matching: `requestedCardCount` parsed, bounded ALL_DONE continuation, `jsonrepair` fallback
- [x] MCQ JSON hidden from display: `stripAnkiJsonFromDisplayText` at source (chunk + final yield)
- [x] OSINT tools disabled (commented, NOT deleted): auto-trigger, 3 tool declarations, 3 handlers, 3 mandates
- [x] **Build passes** (3m 8s), **E2E verified**: Real streamed answer, no "An error occurred.", no OSINT activity

#### **Batch 4 — Google Drive Config + OAuth Origin Fix** (2026-10-06)
- [x] Created `.env` with `VITE_GOOGLE_APP_ID`, `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY`
- [x] Fixed Vite define shadowing: `VITE_GOOGLE_API_KEY` now wins over `GEMINI_API_KEY`
- [x] Code-only test `test_google_env.cjs` — 13/13 checks pass
- [x] **Origin mismatch fix documented**: Add `http://localhost:3000` + Cloud Run URL to Google Cloud Console → Credentials → Authorized JavaScript Origins

---

## 📁 Project Structure (Key Files)

```
├── components/           # 36 React components
│   ├── ui/trajectory/    # TrajectoryViewV2 + FilterBar + SummaryBar + EventCard
│   ├── AiChatWindow.tsx  # Main chat orchestrator (3300+ lines)
│   ├── MarkdownRenderer.tsx  # Citations, Mermaid, KaTeX, images
│   ├── Integrations.tsx  # Notion/Drive/Google OAuth + Embeddings UI
│   ├── PageEditor.tsx    # Notion-style block editor + Slash commands
│   └── ...
├── services/             # 19 core services
│   ├── geminiService.ts  # 5000+ lines — personalities, tools, streaming, citations
│   ├── autoEmbeddings.ts # Sync, dimension guard, migration
│   ├── notionService.ts  # Pages, blocks, tags, search
│   ├── rlmService.ts     # Sandbox bridge (Python/JS/OSINT)
│   ├── scopeOrchestrator.ts  # 3-tier cascade
│   ├── quotaAwareModelManager.ts  # 429 handling, fallback chain
│   ├── auremedService.ts # Medical skills, PubMed, ClinicalTrials
│   └── ...
├── lib/                  # 36 utility modules
│   ├── trajectoryRecorder.ts  # Event logging + WebSocket broadcast
│   ├── mermaid/          # 17 modules — parser, validator, healer, renderer
│   ├── medicalSkillsRegistry.ts  # 603 skills, chain executor
│   ├── quotaAwareModelManager.ts
│   └── ...
├── RLM/                  # Sandbox (SuperagenticAI/rlm-code)
│   ├── rlmBridgeV2.ts    # TypeScript bridge (stdio + events)
│   ├── rlm_sandbox_v2.py # Python sandbox (PureRLMEnvironment)
│   └── runtimeDetector.ts
├── server.ts             # Express + Vite middleware + WebSocket + Proxies
├── types.ts              # 800+ lines — all shared interfaces
└── test_*.cjs/ts         # 17 code-only test scripts
```

---

## 🛠️ Quick Start

```bash
# 1. Install deps
npm install

# 2. Configure environment (copy .env.example → .env and fill values)
cp .env.example .env
# Required: VITE_GEMINI_API_KEY, VITE_GOOGLE_CLIENT_ID, VITE_GOOGLE_API_KEY, VITE_GOOGLE_APP_ID

# 3. Start dev server (Express + Vite on :3000)
npm run dev

# 4. Open http://localhost:3000
# 5. Connect Notion + Google Drive in Integrations
# 6. Select personality → Start chatting
```

### 🔑 Required Environment Variables
| Variable | Description | Source |
|---|---|---|
| `VITE_GEMINI_API_KEY` | Gemini API key (or use backend proxy) | [Google AI Studio](https://aistudio.google.com/apikey) |
| `VITE_GOOGLE_CLIENT_ID` | OAuth 2.0 Client ID | [Google Cloud Console](https://console.cloud.google.com/apis/credentials) |
| `VITE_GOOGLE_API_KEY` | Google API Key (for Picker) | [Google Cloud Console](https://console.cloud.google.com/apis/credentials) |
| `VITE_GOOGLE_APP_ID` | Google App ID (for Picker) | Same as Client ID numeric prefix |

> ⚠️ **OAuth Origin Mismatch Fix**: In Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID → **Authorized JavaScript Origins**, add both:
> - `http://localhost:3000`
> - Your production origin (e.g., `https://your-app.run.app`)

---

## 🧪 Testing (Code-Only, No Manual UI)

```bash
# Google Drive env config verification
node test_google_env.cjs

# Embedding worker + dimension guard
node test_env_pass.cjs

# RLM sandbox tools (requires GEMINI_API_KEY)
node test_rlm_all_tools.cjs

# OSINT pipeline (requires server running)
node test_osint_api.cjs

# TypeScript compile check
npm run lint

# Production build
npm run build
```

---

## 📜 License & Credits

- **Aurenex/AureMed** — Proprietary (contact for licensing)
- **SuperagenticAI/rlm-code** — MIT (sandbox engine)
- **Agent-Reach** — MIT (web search provider)
- **Trajectory Visualizer** — Apache-2.0 (Datadog)
- **Xenova/transformers** — Apache-2.0 (local embeddings)
- **Mermaid.js** — MIT (diagrams)
- **KaTeX** — MIT (math rendering)

---

## 🤝 Contributing

This is an active research prototype. For collaboration inquiries, open an issue or reach out directly.

---

<div align="center">

**Built with ❤️ for clinicians who code.**

*Last updated: 2026-10-07*

</div>
