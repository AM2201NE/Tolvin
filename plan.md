## Plan: Complete Agent Log Overhaul with RLM Sandbox, Trajectory View, Citations & Images

### TL;DR
Complete overhaul of the agent logging system with: (1) SuperagenticAI/rlm-code RLM sandbox with local installation, (2) DeepSeek Harness-inspired real-time trajectory view, (3) Inline clickable citations and images in AI responses, (4) Fixed Notion tagged file integration, (5) Comprehensive test suite.

---

### Phase 1: RLM Sandbox Integration (SuperagenticAI/rlm-code)

#### 1.1 Replace RLM Implementation
- **Current**: `RLM/rlm_sandbox.py` uses `alexzhang13/rlm` (rlms package)
- **Target**: `SuperagenticAI/rlm-code` - more mature, CLI-native, Textual TUI, built-in benchmarks, trajectory persistence, MCP server, multiple sandbox runtimes (Docker, Modal, E2B, Daytona), PureRLMEnvironment paper-compliant
- **Files to modify**:
  - `RLM/rlm_sandbox.py` → Complete rewrite using SuperagenticAI/rlm-code
  - `RLM/rlmBridge.ts` → Update to communicate with new sandbox
  - `services/rlmService.ts` → Update API calls
  - `server.ts` → Update auto-download logic

#### 1.2 Local Installation Pattern (like Agent-Reach)
- Add `rlm-code` as git submodule or npm-style local install
- Create `scripts/install-rlm.sh` for automated setup
- Check for Python 3.10+, install dependencies via `pip install -e .`
- Verify sandbox readiness on app startup

#### 1.3 Sandbox Capabilities to Expose
- Python code execution (with REPL state persistence)
- JavaScript/TypeScript execution
- File operations (read, write, list, search)
- Web fetch (via Agent Reach Jina Reader)
- Shell command execution (restricted)
- LLM query tool (recursive)

---

### Phase 2: Trajectory View Redesign (DeepSeek Harness + OpenHands Patterns)

#### 2.1 Core Trajectory Data Model Enhancement
- **Current**: `lib/trajectoryRecorder.ts` - basic event recording
- **Enhance**: Add turn-aware ledger, timing overview, token usage, streaming support
- **Files**: `types.ts` (extend TrajectoryEvent), `lib/trajectoryRecorder.ts`

#### 2.2 TrajectoryView Component Overhaul
- **Current**: `components/ui/TrajectoryView.tsx` - basic terminal-style log
- **Target**: DeepSeek Harness patterns:
  - Turn-aware timeline with expandable steps
  - Tool call/result pairing with duration
  - Token usage per LLM call
  - Cost tracking
  - Search/filter by tool, type, time
  - JSON modal for raw event inspection
  - Real-time WebSocket streaming (already exists)
- **Files**: `components/ui/TrajectoryView.tsx` (complete rewrite)

#### 2.3 Real-Time Event Streaming
- **Current**: WebSocket at `/ws/trajectory` broadcasts events
- **Enhance**: Add event acknowledgment, replay from JSONL, session persistence
- **Files**: `server.ts`, `lib/trajectoryRecorder.ts`

---

### Phase 3: Inline Citations & Images in AI Responses

#### 3.1 Citation System
- **Current**: `types.ts` has `ClickableCitation`, `Evidence` with `formattedCitation`, `clickableUrl`
- **Missing**: Rendering in `AiChatBubble`/`MarkdownRenderer`
- **Implement**: 
  - Citation markers `[1]`, `[2]` in markdown → clickable links
  - Hover tooltip with full citation
  - Click → navigate to source (PubMed, ClinicalTrials, DOI, Notion, local)
- **Files**: `components/MarkdownRenderer.tsx`, `components/AiChatBubble.tsx` (new - currently just a button)

#### 3.2 Inline Image Rendering
- **Current**: `MediaRenderer` in `AiChatWindow.tsx` renders images in carousel
- **Missing**: Inline images within AI response text
- **Implement**:
  - Parse `![alt](url)` in markdown → render inline
  - Support base64 data URLs for generated images
  - Click to expand (reuse `ImageModal`)
- **Files**: `components/MarkdownRenderer.tsx`

#### 3.3 Evidence Panel Integration
- **Current**: `EvidencePanel` component exists
- **Enhance**: Connect to trajectory events showing evidence sources
- **Files**: `components/EvidencePanel.tsx`

---

### Phase 4: Notion Tagged File Fix

#### 4.1 Diagnose Current Issue
- **Current**: `services/notionService.ts` - search returns pages but tagged file navigation broken
- **User report**: "agent log shows it did but tagged file not working"
- **Likely causes**: 
  - Block ID mapping incorrect
  - `navigateToNotionPage` not receiving correct blockId
  - Tag extraction not working for multi-select properties

#### 4.2 Fix Implementation
- Verify `searchNotionPages` returns correct block IDs
- Fix `navigateToNotionPage` in `App.tsx` → `AiChatWindow.tsx`
- Ensure tag filtering works in `NotionLibrary`/`NotionPageViewer`
- **Files**: `services/notionService.ts`, `components/NotionLibrary.tsx`, `components/NotionPageViewer.tsx`, `App.tsx`

---

### Phase 5: Testing Strategy

#### 5.1 Unit Tests
- `lib/trajectoryRecorder.test.ts` - event recording, session management
- `services/rlmService.test.ts` - sandbox operations (mocked)
- `services/notionService.test.ts` - search, block retrieval, tag extraction
- `components/ui/TrajectoryView.test.tsx` - filtering, rendering

#### 5.2 Integration Tests
- `tests/integration/rlm-sandbox.test.ts` - full Python/JS execution flow
- `tests/integration/trajectory-realtime.test.ts` - WebSocket event streaming
- `tests/integration/citations.test.ts` - citation rendering and navigation

#### 5.3 E2E Tests (Playwright)
- `tests/e2e/agent-log-flow.test.ts` - complete user query → trajectory → citations
- `tests/e2e/notion-tagged-files.test.ts` - search → click tag → navigate
- `tests/e2e/rlm-code-execution.test.ts` - ask AI to run code → see in trajectory

#### 5.4 Test Execution Order
1. Run existing tests (baseline)
2. After Phase 1: RLM sandbox tests
3. After Phase 2: Trajectory view tests
4. After Phase 3: Citation/image tests
5. After Phase 4: Notion integration tests
6. Full regression suite

---

### Critical Files to Modify

| File | Purpose | Changes |
|------|---------|---------|
| `RLM/rlm_sandbox.py` | Python sandbox service | Complete rewrite for SuperagenticAI/rlm-code |
| `RLM/rlmBridge.ts` | Node-Python bridge | Update protocol for new sandbox |
| `services/rlmService.ts` | RLM service layer | New API methods |
| `lib/trajectoryRecorder.ts` | Event recording | Enhanced event types, turn tracking |
| `components/ui/TrajectoryView.tsx` | Trajectory UI | DeepSeek Harness-inspired redesign |
| `components/MarkdownRenderer.tsx` | Markdown rendering | Inline citations + images |
| `components/AiChatBubble.tsx` | Chat message bubble | New component for message rendering |
| `services/notionService.ts` | Notion API | Fix tag/block ID handling |
| `server.ts` | Express + WS server | RLM auto-install, trajectory API |
| `types.ts` | Type definitions | Extended trajectory, citation types |

---

### Verification Steps

1. **RLM Sandbox**: `npm run dev` → ask AI "run python code to calculate fibonacci(10)" → see code execution in trajectory
2. **Trajectory View**: Open chat → send message → see real-time events with tool calls, durations, token usage
3. **Citations**: Ask medical question → verify `[1]` links clickable → click opens PubMed/ClinicalTrials
4. **Images**: Ask for diagram → verify mermaid renders inline → click expands
5. **Notion Tags**: Search Notion → click tag → navigates to correct page/block
6. **Tests**: `npm test` → all pass

---

### Decisions & Assumptions

- **RLM Choice**: SuperagenticAI/rlm-code over alexzhang13/rlm - more production-ready, better sandbox isolation, benchmarks, MCP server
- **Trajectory Visualizer**: OpenHands/trajectory-visualizer patterns (React/TS native) + DeepSeek Harness UX (turn-aware, token tracking)
- **Local Install**: Git clone + `pip install -e .` like Agent-Reach, not npm package
- **Citations**: Use existing `ClickableCitation` type, render in MarkdownRenderer
- **Images**: Reuse existing `ImageModal` for expansion, render inline in markdown
- **Scope**: Not modifying medical skills registry (500 skills) - out of scope

---

### Further Considerations

1. **RLM Sandbox Runtime**: Start with local (exec) runtime; Docker/Modal/E2B as future enhancement
2. **Trajectory Persistence**: Add JSONL export/import for session replay (already in trajectoryRecorder)
3. **Performance**: Virtualize trajectory event list for long sessions (>1000 events)
4. **Mobile**: Ensure TrajectoryView works in split-screen chat mode on mobile