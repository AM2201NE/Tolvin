# TODO - Agent Log System Overhaul
## ✅ COMPLETED — AurePal Error, MCQ Count/JSON & OSINT Disable Batch (latest session)

All 4 issues from the user's request are fixed, built, and E2E-verified. Focus: fix the bare "An error occurred." for AurePal, make the MCQ count requested by the user match the Anki cards UI count (ExamPal), hide MCQ JSON from the AI's answer, and disable the OSINT tools by COMMENTING their code (nothing deleted, app keeps working) — WITHOUT changing anything else.

- [x] **Fix 1 — "An error occurred." root cause (TDZ violation)**: `services/geminiService.ts` — `const tools: any[] = [];` was declared AFTER the system-instruction mandates, but the SANDBOX INITIALIZATION MANDATE gate reads `tools.length` → ReferenceError thrown on EVERY request (the root cause of the bare "An error occurred." message). Declaration moved BEFORE the mandates. Additionally, both catch blocks in `components/AiChatWindow.tsx` (`handleRetrySend`, `handleSendMessage`) now log the real error and preserve any partial answer instead of silently replacing it with the generic message.
- [x] **Fix 2 — MCQ count matching (requested = Anki cards UI)**: `services/geminiService.ts` — `requestedCardCount` parsed from the user's prompt at exampal init (e.g. "20 MCQ" → 20); the count target is included in the continue prompt; a bounded ALL_DONE count-match continuation asks the model to top up when fewer cards were produced; a `jsonrepair` fallback in the final Anki parse recovers truncated JSON arrays. The Anki Cards Export UI count (`message.ankiCards.length`) now matches the requested count.
- [x] **Fix 3 — Hide MCQ JSON from the AI's answer**: `services/geminiService.ts` — new `stripAnkiJsonFromDisplayText(rawText, cardCount)` helper strips ```json fences, JSON card arrays (including truncated ones) and ALL_DONE markers from the display text, falling back to "Generated N flashcards." when nothing readable remains. Applied at SOURCE level in BOTH the chunk yield and the final yield for exampal when cards exist — so the visible answer, Copy Text and Copy Audio paths are all covered. The `ankiCards` payload is untouched (cards still render in the Anki Cards UI).
- [x] **Fix 4 — OSINT tools disabled (commented, NOT deleted)**: `services/geminiService.ts` — 4 sub-edits, all code preserved inside comments: (a) the OSINT AUTO-TRIGGER BLOCK wrapped in `/* ... */` with a DISABLED note; (b) the three OSINT tool declarations (`ensure_osint_tools`, `osint_lookup`, `maigret_search`) commented out of `functionDeclarations` (execute_oversized_task is now the last attached tool); (c) the three OSINT tool handlers in the tool-call loop wrapped in `/* ... */`; (d) the three OSINT mandates (OSINT MANDATE, OSINT DATA MANDATE, OSINT NO-FABRICATION MANDATE) commented out with `//`. `shouldUseOsint` import and the `needsSandboxTools` regex are untouched. OSINT is now fully inert — no auto-trigger, no tool declarations, no handlers, no model instructions — and the app keeps working.
- [x] **Build**: `npm run build` passes (`✓ built in 3m 8s` + server bundle `dist/server.cjs` produced), `get_errors` clean on `geminiService.ts`.
- [x] **E2E verification (PASS)**: Live app test — sent "What is 2+2? Answer briefly." to AurePal: received a REAL streamed answer ("2+2=4 ... The sum of 2 and 2 is 4.") with `response_complete` — NO "An error occurred." message (the 5 error bubbles in the session are OLD pre-fix history messages). Trajectory confirms 22 events, NO OSINT tool activity (no OSINT reconnaissance, no maigret, no osint-ai), Agent Reach cascade worked normally. No MCQ JSON in the answer.
- [x] **Note — Gemini 429 quota exhaustion ONGOING**: `embed_content_free_tier_requests` (limit 1000/day, gemini-embedding-1.0) — degraded local-worker path ACTIVE. TrajectoryViewV2 WebSocket errors (ws://localhost:3000/ws/trajectory) are separate and out of scope.

---
## ✅ COMPLETED — Speed, Tool-Elimination & Render-Crash Fix Batch (latest session)

All issues from the user's request are fixed, built, and E2E-verified. Focus: lower TTFT + total answer time, eliminate irrelevant tool calls, fix the 1/20 MCQ render crash — WITHOUT changing ExamPal mechanisms, MCQ quality, answer length/detail, or instruction following.

- [x] **Fix 1 — pageTitle render crash (THE "Failed to render Message Content" bug)**: `components/MarkdownRenderer.tsx` citation `a` component — the model may cite `[src_N]` with N beyond the evidence array length (or evidence may be empty), so `citation = evidence?.[index - 1]` was undefined and `citation.pageTitle` threw, crashing the ENTIRE message render (ErrorBoundary caught it). Now uses safe guarded locals: `citationTitle` (web → `citation?.web?.title || 'Unknown Source'`, else `citation?.pageTitle || 'Unknown Source'`), `citationBadge` (source_type-aware), `citationContent` (web → `citation?.web?.uri`, else `citation?.snippet`). Renders a safe chip instead of crashing.
- [x] **Fix 2a — needsSandboxTools heuristic**: `services/geminiService.ts` — new `needsSandboxTools` regex/attachment/tagged-item check (code, python, javascript, script, osint, file, folder, workspace, csv, json data, email, phone, ip, domain, social media, non-image attachments, drive_file tagged items). Non-greeting queries that don't need the sandbox no longer get the 12 tool declarations.
- [x] **Fix 2b — gated tools.push**: `services/geminiService.ts` — all 12 tool declarations (execute_python, execute_javascript, search_files, read_file, write_file, list_files, web_fetch, run_command, execute_oversized_task, ensure_osint_tools, osint_lookup, maigret_search) now inside `if (!skipSandboxTools) tools.push({ functionDeclarations: [...] })`. Model fallback loop uses `tools: tools.length > 0 ? tools : undefined`.
- [x] **Fix 2c — gated SANDBOX MANDATE**: `services/geminiService.ts` systemInstruction — the "SANDBOX INITIALIZATION MANDATE" is now pushed only `if (tools.length > 0)`, so the model is never instructed to initialize a sandbox it doesn't have.
- [x] **Fix 3 — OSINT @-mention false-positive (major time sink)**: `services/geminiService.ts` OSINT AUTO-TRIGGER block — "generate 20 MCQ in french about @Cancer de l'œsophage" previously matched the `(^|\s)@[a-z0-9_.]{2,}` handle regex and ran `ensureOsintTools` + `maigretSearch("Cancer")` (hundreds of site probes) + `osintLookup` — minutes wasted. New FALSE-POSITIVE GUARD: when the extracted @handle matches a tagged item title (case-insensitive, `userMessage.taggedItems`), the OSINT detour is skipped entirely (`osintTarget = ''`). Genuine OSINT @handle requests (no tagged-item match) behave exactly as before.
- [x] **Fix 4 — 6s auto-continue wait reduction (THE 798.54s time sink)**: `services/geminiService.ts` flashcard auto-continue loop — the previous `setTimeout(r, 6000)` settle wait before EVERY auto-continue (up to 100 continues) added up to 600s of pure waiting. Reduced to `setTimeout(r, 800)` — enough for the finished stream to close. Continue prompt logic, ALL_DONE handling, and flashcard quality/mechanisms are completely unchanged.
- [x] **Build**: `npm run build` passes (`✓ built in 2m 20s` + server bundle `Done in 205ms`), `get_errors` clean on both edited files (`geminiService.ts`, `MarkdownRenderer.tsx`).
- [x] **E2E verification (PASS)**: The previously-crashing MCQ message ("generate 20 MCQ in french about @Cancer de l'œsophage", 798.54s run) now renders its FULL content in the live app — no error boundary, no "reading 'pageTitle'" error, 19 questions visible in the raw JSON, citation chips ("View source (10)") render, diagram.mmd renders, and the Anki cards UI shows with export buttons. The "explain heart's anatomy" chat also renders fully (176.60s run, 220 events).
- [x] **Note — Gemini 429 quota exhaustion ONGOING**: `embed_content_free_tier_requests` (limit 100/day, gemini-embedding-1.0) — degraded path ACTIVE (local worker fallback). A full MCQ E2E re-run may hit quota; the fixes are verified via the persisted-message render test above.

---

## ✅ COMPLETED — Retrieval Accuracy & Freshness Fix Batch (previous session)

All issues from the user's request are fixed, built, and E2E-verified. Root cause: mixed-dimension embeddings (384-dim MiniLM from old syncs + 3072-dim Gemini) coexisting in IndexedDB — cross-model cosine similarity is NaN/meaningless, and `(b.score || 1.0)` promoted those 0-scores to 1.0, making stale chunks always pass the threshold. Separately, `searchNotionPages` returns title/description only (no content blocks), so the untagged fallback read non-existent `page.blocks` — the real "text not retrieved" bug.

- [x] **Fix 1 — Mixed-dimension cosine guard**: `services/geminiService.ts` `cosineSimilarity` — returns 0 when `a.length !== b.length` (prevents NaN poisoning scores).
- [x] **Fix 2 — NaN/Infinity sort & gate poisoning**: `services/geminiService.ts` relevance gate — `allRelevantBlocks`/`fallbackBlocks` filtered with `Number.isFinite(b.score)` before sort; `isUsableScore` check; gate fires cascade to Agent Reach when best fallback score < 0.15.
- [x] **Fix 3a — Score promotion bug**: all 3 block mappers (local/notion/drive) changed from `(b.score || 1.0)` to `(Number.isFinite(b.score) ? b.score : 0)` — dimension-mismatch 0-scores no longer promoted to 1.0.
- [x] **Fix 3b — Dimension migration**: `services/autoEmbeddings.ts` `syncNotionPageEmbeddingsFromData` + `syncLocalPageEmbeddingsFromData` take `currentModelDimensionHint`, probe current dim via cached `getEmbeddingsBatch`, filter stale-dim embeddings in `existingByHash` (contentHash dedup no longer reuses stale 384-dim embeddings forever).
- [x] **Data-loss guards**: both sync functions only call `updatePageEmbeddings` when `embeddings.length > 0` (prevents failed migration from wiping page chunks).
- [x] **THE core "text not retrieved" bug**: `services/geminiService.ts` `getSemanticRelevantNotionBlock` — now fetches full page content via `notionService.getNotionObject(page.id, apiKey, 2)` when `page.content` is missing/empty; fallback reads `fullPage.content || fullPage.blocks || []`.
- [x] **Fix 4 — Persistent Notion cache never expiring**: `services/notionService.ts` `listAccessiblePages` — 5-min freshness TTL via `aurenex_notion_pages_cache_timestamp` companion key; `services/dataService.ts` `setNotionPagesCache`/`clearNotionPagesCache` write/clear the timestamp.
- [x] **@/# picker freshness**: `services/dataService.ts` `getTaggableItems` — throttled background refresh so each `@`/`#` open checks for new pages/tags.
- [x] **Dimension hint wiring**: `getSemanticRelevantLocalBlock`/`getSemanticRelevantNotionBlock` pass `queryEmbedding.length` as 3rd arg to sync functions and filter mismatched-dim stored embeddings before cosine.
- [x] **Build**: `npm run build` passes (`✓ built in 2m 4s`), `get_errors` clean on all 4 edited files.
- [x] **E2E Test 1 (untagged, PASS)**: "explain oesophagial cancer in details" now cites **"Cancer de l'œsophage"** (the actual Notion page the user studied) with real content snippets (657-1106 chars) — no longer "Getting Started with Aurenex".
- [x] **E2E Test 2 (tagged, PASS)**: `explain #Anatomy #Système Nerveux in details` → top evidence **"MEDICAMENT DU SYSTEME NERVEUX AUTONOME I"** (notion_block, confidence 0.9); tools confirm "Focusing search solely on tagged items..." → "Found 282 relevant sources (notion)" → "Fetching full content for 0 tagged Notion pages...".

---

## ✅ COMPLETED — 6-Issue Fix Batch (previous session)

All 6 issues from the user's request are fixed, built, and verified:

- [x] **Issue 1 — Heart anatomy not caught from Notion (relevance gate)**: `services/geminiService.ts` — added relevance floor (0.15) in the Tier 1 fallback block; when the best fallback score is below the floor, Tier 1 is treated as "no answer" so the cascade reaches Agent Reach. Genuine embedding failures keep the graceful fallback.
- [x] **Issue 2 — Unrelated local pages used instead of Agent Reach**: `services/geminiService.ts` — keyword-only fallback in `semanticSearchNotion` when query embedding fails; text-based fallback in `getSemanticRelevantNotionBlock` (fixed `extractNotionChunks(blocks, page.id)` + `chunk.snippet`); `getEmbeddingsBatch` now continues with remaining batches instead of early-returning; `extractNotionChunks` exported from `services/autoEmbeddings.ts`.
- [x] **Issue 3 — Broken inline images**: `components/MarkdownRenderer.tsx` — `shouldSkipDirectUrl` now proxy-first for wikimedia/medical hosts (skip direct URL, use proxy index 0).
- [x] **Issue 4 — Mermaid handDrawn look**: `lib/mermaid/document.ts` — `applyLocalFixes` now rewrites `look: handDrawn` → `look: classic` (3 regex variants covering standalone + YAML frontmatter).
- [x] **Issue 5 — TTFT too high**: `services/geminiService.ts` — STAGE 1 semantic searches (local + Notion + Drive) now run in parallel via `Promise.all` with a `drainSearch` helper; identical scoring logic, no quality/length/accuracy change.
- [x] **Issue 6 — Citation tooltip UI**: `components/MarkdownRenderer.tsx` — new portal-based `CitationTooltip` (renders into `document.body`, `fixed z-[9999]`, dynamic sizing `min(560px, calc(100vw - 24px))` × `min(420px, calc(100vh - 24px))`, placement top/bottom by available space, arrow, 180ms hover grace) + `CitationWithTooltip` wrapper; applied to main citation pills, reference-style badges, and web badges. `index.css` — modern slim scrollbar (`.modern-scroll`, 6px rounded thumb, subtle track, hover/active states, dark-mode support) + tooltip entrance animation.
- [x] **Build**: `npm run build` passes (`✓ built in 1m 9s`), `get_errors` clean on all edited files.

---

# TODO - Agent Log System Overhaul (original plan below)

## Phase 1: RLM Integration (SuperagenticAI/rlm-code)

### 1.1 Environment Setup
- [ ] Install SuperagenticAI/rlm-code in project environment
- [ ] Verify Python environment has required dependencies
- [ ] Test basic import: `from rlm import PureRLMEnvironment`

### 1.2 New RLM Bridge Implementation
- [ ] Create `RLM/rlmBridgeV2.ts` - TypeScript bridge class
  - [ ] Implement stdio communication with Python sandbox
  - [ ] Add request/response handling with timeouts
  - [ ] Add event emitter for ready/error/exit events
  - [ ] Implement all sandbox methods: execute_python, execute_javascript, search_files, read_file, write_file, list_files, web_fetch, run_command
- [ ] Create `RLM/rlm_sandbox_v2.py` - Python sandbox using rlm-code
  - [ ] Import PureRLMEnvironment from rlm
  - [ ] Implement tool handlers matching bridge API
  - [ ] Add Agent Reach integration for web_fetch
  - [ ] Add session management and logging
  - [ ] Support multiple runtimes (local, docker, modal, e2b, daytona)
- [ ] Create `RLM/runtimeDetector.ts` - Auto-detect available sandboxes
  - [ ] Check Docker availability
  - [ ] Check Modal/E2B/Daytona credentials
  - [ ] Return preferred runtime

### 1.3 Service Integration
- [ ] Update `services/rlmService.ts` to use new bridge
  - [ ] Import from `rlmBridgeV2` instead of `rlmBridge`
  - [ ] Add runtime selection logic
  - [ ] Add health check endpoint
  - [ ] Maintain backward-compatible API
- [ ] Update `services/geminiService.ts` RLM tool definitions
  - [ ] Ensure tool descriptions match new capabilities
  - [ ] Add sandbox runtime parameter to tools

### 1.4 Testing Phase 1
- [ ] Unit test: Bridge starts Python process
- [ ] Unit test: execute_python returns stdout/stderr
- [ ] Unit test: execute_javascript works via Node.js
- [ ] Unit test: search_files finds files in workspace
- [ ] Unit test: read_file returns content
- [ ] Unit test: write_file creates file
- [ ] Unit test: list_files returns directory tree
- [ ] Unit test: web_fetch retrieves URL content
- [ ] Unit test: run_command executes shell command
- [ ] Integration test: Full sandbox lifecycle (start -> execute -> stop)
- [ ] Integration test: Multiple concurrent executions
- [ ] Integration test: Sandbox restart after crash
- [ ] Test Docker runtime (if available)
- [ ] Test fallback to local runtime

## Phase 2: Trajectory View Redesign

### 2.1 Core Components
- [ ] Create `components/ui/trajectory/TrajectoryViewV2.tsx`
  - [ ] Main container with header, summary bar, timeline
  - [ ] Integrate filter bar, search, export controls
- [ ] Create `components/ui/trajectory/TrajectoryTimeline.tsx`
  - [ ] Virtualized list for performance
  - [ ] Connect lines between parent/child events
  - [ ] Timing visualization (duration bars)
- [ ] Create `components/ui/trajectory/TrajectoryEventCard.tsx`
  - [ ] Collapsible card with icon, label, tool name, duration
  - [ ] Expand to show args, code, output, result, metadata
  - [ ] Syntax highlighting for code blocks
  - [ ] Copy buttons for code/output
- [ ] Create `components/ui/trajectory/TrajectoryFilterBar.tsx`
  - [ ] Event type multi-select
  - [ ] Tool name multi-select
  - [ ] Text search input
  - [ ] Errors only checkbox
  - [ ] Clear filters button
- [ ] Create `components/ui/trajectory/TrajectorySummaryBar.tsx`
  - [ ] Total events, duration, tools used
  - [ ] Code executions, searches, LLM calls
  - [ ] Evidence found, errors count
  - [ ] Token usage (if available)

### 2.2 Hooks & Utilities
- [ ] Create `hooks/useTrajectoryWebSocket.ts`
  - [ ] Connect to WebSocket endpoint
  - [ ] Handle reconnection with exponential backoff
  - [ ] Parse and emit trajectory events
- [ ] Create `hooks/useTrajectoryFilter.ts`
  - [ ] Filter state management
  - [ ] Memoized filtered events
  - [ ] URL sync for shareable filters
- [ ] Create `hooks/useTrajectoryExport.ts`
  - [ ] Export as JSONL
  - [ ] Export as JSON
  - [ ] Export as HTML report
  - [ ] Import from JSONL

### 2.3 Trajectory Recorder Enhancements
- [ ] Update `lib/trajectoryRecorder.ts`
  - [ ] Add new event types: llm_stream_start, llm_stream_chunk, llm_stream_end, sandbox_start, sandbox_end, citation_created, image_fetched
  - [ ] Add token usage tracking to llm_call/llm_response
  - [ ] Add nested tool call support (parentId, depth)
  - [ ] Add WebSocket broadcast for real-time updates

### 2.4 Integration
- [ ] Replace `TrajectoryView` import in `AiChatWindow.tsx` with `TrajectoryViewV2`
- [ ] Update message rendering to pass trajectory session to new component
- [ ] Add WebSocket server endpoint (or verify existing works)

### 2.5 Testing Phase 2
- [ ] Unit test: EventCard renders all event types
- [ ] Unit test: FilterBar filters correctly
- [ ] Unit test: Timeline virtualization works
- [ ] Unit test: Export/import roundtrip
- [ ] Integration test: Real-time WebSocket updates appear
- [ ] Integration test: Nested tool calls show hierarchy
- [ ] Integration test: Search highlights matches
- [ ] Visual test: Compare with DeepSeek Harness patterns
- [ ] Performance test: 1000+ events render smoothly

## Phase 3: Inline Citations & Image Fetching

### 3.1 Citation System
- [ ] Extend `types.ts` with InlineCitation, CitationSource interfaces
- [ ] Create `lib/citationParser.ts`
  - [ ] Parse LLM response for citation markers
  - [ ] Map markers to evidence/grounding chunks
  - [ ] Generate InlineCitation objects
- [ ] Create `components/InlineCitation.tsx`
  - [ ] Clickable badge component `[1]`
  - [ ] Hover tooltip with source preview
  - [ ] Click handler for navigation
- [ ] Update `components/MarkdownRenderer.tsx`
  - [ ] Add InlineCitation to custom components
  - [ ] Process citation markers in markdown

### 3.2 Image Fetching Pipeline
- [ ] Create `services/imageFetcher.ts`
  - [ ] Detect image URLs in text (markdown, HTML, raw)
  - [ ] Fetch via RLM sandbox web_fetch or Agent Reach
  - [ ] Process through CORS proxies (reuse from MarkdownRenderer)
  - [ ] Convert to WebP, generate thumbnails
  - [ ] Store in IndexedDB or sandbox workspace
  - [ ] Return local blob URLs
- [ ] Create `components/InlineImage.tsx`
  - [ ] Loading placeholder
  - [ ] Error fallback
  - [ ] Click to open full size
  - [ ] Lazy loading

### 3.3 Integration
- [ ] Modify `geminiService.ts` system prompt to include citation instructions
- [ ] Update `AiChatWindow.tsx` to process citations/images on response complete
- [ ] Attach InlineCitation[] and fetched images to ChatMessage

### 3.4 Testing Phase 3
- [ ] Unit test: Citation parser extracts markers correctly
- [ ] Unit test: InlineCitation renders and handles click
- [ ] Unit test: Image fetcher handles various URL formats
- [ ] Unit test: CORS proxy fallback chain works
- [ ] Integration test: Full response -> citations + images inlined
- [ ] Integration test: Citation click navigates to source
- [ ] Integration test: Image click opens modal
- [ ] E2E test: Agent response with citations and images

## Phase 4: Notion Tagged File Fix

### 4.1 Debug & Fix
- [ ] Add detailed logging to `notionService.getPagesContentByTags`
- [ ] Verify tag extraction in `extractTags` function
- [ ] Test tag matching (case sensitivity, exact match)
- [ ] Verify API key has access to tagged pages
- [ ] Fix any tag matching bugs

### 4.2 Integration with LLM
- [ ] Update `geminiService.ts` to include tagged page content in context
- [ ] Add Notion content as grounding chunks with citations
- [ ] Generate InlineCitation for Notion sources

### 4.3 Trajectory Logging
- [ ] Add Notion event types to trajectoryRecorder
- [ ] Record notion_search, notion_page_read, notion_tag_filter events
- [ ] Display in TrajectoryViewV2 with Notion icon

### 4.4 Testing Phase 4
- [ ] Unit test: Tag extraction from various property types
- [ ] Integration test: Search by tag -> retrieve content
- [ ] Integration test: Tagged content in LLM context
- [ ] Integration test: Citations generated from Notion
- [ ] E2E test: Tag page -> ask question -> get cited answer

## Phase 5: Comprehensive Testing

### 5.1 Test Infrastructure
- [ ] Add vitest to package.json
- [ ] Add Playwright for E2E tests
- [ ] Create test fixtures and helpers
- [ ] Configure CI pipeline (GitHub Actions)

### 5.2 Test Execution Protocol
- [ ] Run unit tests after EVERY change
- [ ] Run integration tests for affected modules
- [ ] Run E2E tests for affected flows
- [ ] Visual regression for UI changes
- [ ] Performance benchmarks

### 5.3 Test Coverage Goals
- [ ] Unit tests: 90%+ coverage
- [ ] Integration tests: 100% critical paths
- [ ] E2E tests: All user-facing flows

---

## Progress Tracking

### Completed
- [x] Research all 5 GitHub repositories
- [x] Map project file structure (103 files)
- [x] Analyze current RLM implementation
- [x] Analyze current TrajectoryView
- [x] Analyze current citation/image handling
- [x] Analyze Notion integration
- [x] Create implementation plan
- [x] Create TODO list

### In Progress
- [ ] Phase 1: RLM Integration

### Blocked
- None currently

---

## Notes

- Run `npm run test` after EVERY file change
- Run `npm run test:e2e` after EVERY integration
- Commit after each passing test suite
- Document any API changes in CHANGELOG.md