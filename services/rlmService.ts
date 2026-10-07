/**
 * RLM Service - Integrates RLM sandbox with the agent system
 * Provides code execution, file operations, search, and web fetch capabilities
 */

import { trajectoryRecorder, TrajectoryRecorder } from '../lib/trajectoryRecorder';
import type { TrajectoryEventType, AgentUpdate } from '../types';
import { quotaAwareModelManager } from '../lib/quotaAwareModelManager';

// Dynamic import for Node.js environment (RLM bridge v2)
let rlmBridge: any = null;
let isNodeEnvironment = false;

// Check if we're in a Node.js environment (for server-side)
try {
  if (typeof process !== 'undefined' && process.versions?.node) {
    isNodeEnvironment = true;
  }
} catch (e) {
  isNodeEnvironment = false;
}

// Browser mode: the sandbox lives in the Node server (server.ts owns the RLM
// bridge and exposes POST /api/rlm). Every sandbox call made from the browser
// is transported over HTTP so it reaches the REAL sandbox instead of silently
// failing — the previous silent failure made the model fabricate OSINT answers.
const isBrowserMode = !isNodeEnvironment;

/**
 * Transport a sandbox call to the Node server's /api/rlm endpoint.
 * Resolves with the server's `result` object, or `{ error }` on failure.
 * NEVER throws — callers get explicit errors they can surface to the model.
 */
async function callServerRlm(type: string, payload: Record<string, any> = {}, timeoutMs?: number): Promise<any> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: any = null;
  if (controller && timeoutMs) {
    timer = setTimeout(() => { try { controller.abort(); } catch { /* noop */ } }, timeoutMs);
  }
  try {
    const res = await fetch('/api/rlm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, payload }),
      signal: controller ? controller.signal : undefined
    });
    const json: any = await res.json();
    if (!res.ok || json?.success !== true) {
      return { error: json?.error || `RLM server request failed (HTTP ${res.status})` };
    }
    return json.result;
  } catch (e: any) {
    const aborted = e?.name === 'AbortError';
    return {
      error: aborted
        ? `RLM server request timed out after ${Math.round((timeoutMs || 0) / 1000)}s`
        : `RLM server unreachable at /api/rlm: ${e instanceof Error ? e.message : String(e)}`
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Only import RLM bridge in Node.js environment
let getRLMBridge: any = null;
if (isNodeEnvironment) {
  // This will be dynamically imported at runtime
  getRLMBridge = async () => {
    const module = await import('../RLM/rlmBridgeV2');
    return module.getRLMBridge;
  };
}

export interface RLMExecutionResult {
  success: boolean;
  result?: any;
  error?: string;
  stdout?: string;
  stderr?: string;
  durationMs: number;
}

export interface RLMSearchResult {
  results: Array<{ path: string; full_path: string; size: number; modified: number }>;
  count: number;
}

export interface RLMFileContent {
  content: string;
  size: number;
  path: string;
  binary?: boolean;
}

export interface RLMWebFetchResult {
  status: number;
  headers: Record<string, string>;
  content: string;
  url: string;
}

export interface RLMCommandResult {
  stdout: string;
  stderr: string;
  returncode: number;
  command: string;
}

// =============================================================================
// Oversized Task Orchestration Types
// =============================================================================

export interface ChunkedTaskConfig {
  /** Maximum characters per chunk (default: 180,000 ~ 45K tokens) */
  chunkSize?: number;
  /** Maximum number of chunks to process (default: 40) */
  maxChunks?: number;
  /** Custom extraction prompt for map phase */
  extractionPrompt?: string;
  /** Custom synthesis prompt for reduce phase */
  synthesisPrompt?: string;
  /** Progress callback for streaming updates */
  onProgress?: (progress: ChunkedTaskProgress) => void;
}

export interface ChunkedTaskProgress {
  phase: 'map' | 'reduce' | 'complete' | 'error';
  currentChunk: number;
  totalChunks: number;
  chunkPreview?: string;
  notesSoFar?: string;
  error?: string;
}

export interface ChunkedTaskResult {
  success: boolean;
  answer?: string;
  notes?: string;
  chunksProcessed: number;
  error?: string;
  durationMs: number;
}

export interface OversizedTaskPayload {
  /** The large content to process */
  content: string;
  /** The user's question/request */
  question: string;
  /** Optional configuration */
  config?: ChunkedTaskConfig;
  /** Optional context/history for the task */
  context?: string;
}

class RLMService {
  private recorder: TrajectoryRecorder;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  /** Browser mode: whether the Node server's sandbox answered our last ping. */
  private serverOnline = false;
  /** Browser mode: cached session info from the last server ping. */
  private sessionInfo: any = null;

  constructor() {
    this.recorder = trajectoryRecorder;
  }

  /**
   * Initialize the RLM sandbox (Node.js only)
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this._initialize();
    return this.initPromise;
  }

  private async _initialize(): Promise<void> {
    if (!isNodeEnvironment) {
      // Browser: the REAL sandbox runs in the Node server. Ping it so we can
      // report genuine reachability (and cache session info) instead of
      // silently reporting "unavailable" for every call.
      console.log('[RLM Service] Browser mode — sandbox lives in the Node server, pinging /api/rlm...');
      try {
        const info = await callServerRlm('get_session_info', {}, 20000);
        this.serverOnline = !info?.error;
        this.sessionInfo = info?.error ? null : info;
        console.log('[RLM Service] Server sandbox reachable:', this.serverOnline, info?.error || '');
      } catch (e) {
        this.serverOnline = false;
      }
      this.initialized = true;
      return;
    }

    try {
      const modelSelection = quotaAwareModelManager.selectModel();
      console.log('[RLM Service] Selected model:', modelSelection.model, modelSelection.isFallback ? '(fallback)' : '', modelSelection.fallbackReason || '');

      // Detect best runtime (async, non-blocking) — respects Docker/Modal/E2B/Daytona if configured
      let environment: 'local' | 'docker' | 'modal' | 'e2b' | 'daytona' = 'local';
      try {
        const { detectRuntimes, getRecommendedEnvironment } = await import('../RLM/runtimeDetector');
        const runtimes = await detectRuntimes();
        environment = getRecommendedEnvironment(runtimes);
        console.log('[RLM Service] Detected environment:', environment);
      } catch (e) {
        console.warn('[RLM Service] Runtime detection failed, using local:', e);
      }

      console.log('[RLM Service] Importing RLM bridge v2...');
      const getRLMBridgeFn = await getRLMBridge();
      console.log('[RLM Service] Starting RLM bridge v2 with model:', modelSelection.model, 'environment:', environment);
      // Pass API key from server env so the RLM completion loop (execute_python) works
      const rlmApiKey = process.env.GEMINI_API_KEY || process.env.API_KEY || process.env.GOOGLE_API_KEY || '';

      // Provide the sandbox with the local OSINT tool locations so the in-sandbox
      // osint-ai / maigret tools can resolve their installs.
      let extraEnv: Record<string, string> = {};
      try {
        const { osintToolManager } = await import('../lib/osintToolManager');
        extraEnv = osintToolManager.getSandboxEnv();
      } catch (e) {
        console.warn('[RLM Service] OSINT env resolution failed:', e);
      }

      rlmBridge = await getRLMBridgeFn({ model: modelSelection.model, environment, apiKey: rlmApiKey, extraEnv });
      this.initialized = true;
      console.log('[RLM Service] RLM sandbox v2 initialized successfully, isReady:', rlmBridge?.isSandboxReady());

      // Kick off background OSINT tool installation (non-blocking). The AI can
      // trigger a blocking install via ensureOsintTools() when actually needed.
      try {
        const { osintToolManager } = await import('../lib/osintToolManager');
        osintToolManager.ensure(['osint-ai', 'maigret'], { block: false }).catch(() => {});
      } catch (e) {
        // ignore
      }
    } catch (error) {
      console.error('[RLM Service] Failed to initialize RLM sandbox v2:', error);
      this.initialized = true; // Don't block the app, just disable RLM features
    }
  }

  /**
   * Check if RLM sandbox is available
   */
  isAvailable(): boolean {
    if (isBrowserMode) {
      // Browser: the real sandbox runs in the Node server. Once initialized,
      // tool calls are attempted over HTTP and surface explicit errors on
      // failure — never silently skipped.
      return this.initialized;
    }
    return this.initialized && isNodeEnvironment && rlmBridge?.isSandboxReady() === true;
  }

  /**
   * Ensure the sandbox is booted. If it is not yet available, this triggers
   * initialization (or a fresh start if the process died) and resolves once the
   * sandbox is ready or the attempt fails. Safe to call repeatedly — concurrent
   * callers share the same init promise.
   */
  async ensureInitialized(): Promise<boolean> {
    if (isBrowserMode) {
      // Re-ping when we have never reached the server (e.g. it was still
      // booting on the first attempt) so a transient miss isn't permanent.
      if (!this.initialized || !this.serverOnline) {
        this.initialized = false;
        this.initPromise = null;
        await this.initialize();
      }
      return this.isAvailable();
    }
    if (!isNodeEnvironment) return false;
    if (this.isAvailable()) return true;

    // Reset internal state so a dead bridge can be restarted.
    this.initialized = false;
    this.initPromise = null;
    await this.initialize();

    // One retry: if the process exists but is not ready, try starting it.
    if (!this.isAvailable() && rlmBridge && typeof rlmBridge.isSandboxReady === 'function' && !rlmBridge.isSandboxReady()) {
      try {
        await rlmBridge.start();
      } catch (e) {
        console.warn('[RLM Service] ensureInitialized restart failed:', e);
      }
    }
    return this.isAvailable();
  }

  /**
   * Ensure the OSINT tools (osint-ai + maigret) are installed locally.
   * Returns per-tool install status. Non-blocking by default.
   */
  async ensureOsintTools(tools: string[] = ['osint-ai', 'maigret'], opts: { block?: boolean } = {}): Promise<any> {
    if (isBrowserMode) {
      // Browser: the Node server owns the local app-data installs — ask it.
      const res = await callServerRlm('ensure_osint_tools', { tools }, 600000);
      if (res?.error) {
        console.warn('[RLM Service] ensureOsintTools (via server) failed:', res.error);
        return { ready: false, tools: [], installing: [], error: res.error };
      }
      return res;
    }
    try {
      // Prefer the Node-side manager (owns the local app data directory).
      const { osintToolManager } = await import('../lib/osintToolManager');
      const res = await osintToolManager.ensure(tools as any, { block: opts.block !== false });
      // Mirror status into the sandbox so in-sandbox code also sees the installs.
      if (this.isAvailable()) {
        try { await rlmBridge.ensureOsintTools(tools); } catch (e) { /* sandbox install is best-effort */ }
      }
      return res;
    } catch (e) {
      console.warn('[RLM Service] ensureOsintTools failed:', e);
      return { ready: false, tools: [], installing: [], error: String(e) };
    }
  }

  /**
   * Run osint-ai against a target. Ensures the sandbox is booted first.
   */
  async osintLookup(target: string, targetType: string = 'auto', extraArgs: string[] = [], timeout: number = 180): Promise<any> {
    const startTime = Date.now();
    if (isBrowserMode) {
      await this.ensureInitialized();
      // Real sandbox runs server-side; transport over HTTP with a generous
      // timeout (OSINT lookups legitimately take minutes).
      return await callServerRlm(
        'osint_lookup',
        { target, targetType, extraArgs, timeout },
        Math.max(120000, timeout * 1000 + 60000)
      );
    }
    await this.ensureInitialized();
    if (!this.isAvailable()) {
      return { error: 'RLM sandbox unavailable', target };
    }
    try {
      const result = await rlmBridge.osintLookup(target, targetType, extraArgs, timeout);
      try {
        this.recorder.recordOsintLookup?.('osint-ai', target, result, Date.now() - startTime);
      } catch (e) { /* no active session */ }
      return result;
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), target };
    }
  }

  /**
   * Run maigret username search. Ensures the sandbox is booted first.
   */
  async maigretSearch(username: string, extraArgs: string[] = [], timeout: number = 300, topSites?: number): Promise<any> {
    const startTime = Date.now();
    if (isBrowserMode) {
      await this.ensureInitialized();
      return await callServerRlm(
        'maigret_search',
        { username, extraArgs, timeout, topSites },
        Math.max(180000, timeout * 1000 + 60000)
      );
    }
    await this.ensureInitialized();
    if (!this.isAvailable()) {
      return { error: 'RLM sandbox unavailable', username };
    }
    try {
      const result = await rlmBridge.maigretSearch(username, extraArgs, timeout, topSites);
      try {
        this.recorder.recordOsintLookup?.('maigret', username, result, Date.now() - startTime);
      } catch (e) { /* no active session */ }
      return result;
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), username };
    }
  }

  /**
   * Execute Python code in RLM sandbox
   */
  async executePython(code: string, timeout: number = 30): Promise<RLMExecutionResult> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const result = await callServerRlm('execute_python', { code, timeout }, Math.max(60000, (timeout || 30) * 1000 + 30000));
      return {
        success: !result?.error,
        result,
        error: result?.error,
        stdout: result?.stdout,
        stderr: result?.stderr,
        durationMs: Date.now() - startTime
      };
    }

    if (!this.isAvailable()) {
      return {
        success: false,
        error: 'RLM sandbox not available (running in browser or not initialized)',
        durationMs: Date.now() - startTime
      };
    }

    try {
      const result = await rlmBridge.executePython(code, timeout);
      
      // Record in trajectory (only if recording session is active)
      try {
        this.recorder.recordCodeExecution(code, result?.stdout || result?.error || '', Date.now() - startTime);
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      
      return {
        success: result?.error ? false : true,
        result: result,
        error: result?.error,
        stdout: result?.stdout,
        stderr: result?.stderr,
        durationMs: Date.now() - startTime
      };
    } catch (error) {
      const durationMs = Date.now() - startTime;
      try {
        this.recorder.recordError(error as Error, 'executePython');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        durationMs
      };
    }
  }

  /**
   * Execute JavaScript code in RLM sandbox
   */
  async executeJavaScript(code: string, timeout: number = 30): Promise<RLMExecutionResult> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const result = await callServerRlm('execute_javascript', { code, timeout }, Math.max(60000, (timeout || 30) * 1000 + 30000));
      return {
        success: !result?.error,
        result,
        error: result?.error,
        stdout: result?.stdout,
        stderr: result?.stderr,
        durationMs: Date.now() - startTime
      };
    }

    if (!this.isAvailable()) {
      return {
        success: false,
        error: 'RLM sandbox not available',
        durationMs: Date.now() - startTime
      };
    }

    try {
      const result = await rlmBridge.executeJavaScript(code, timeout);
      
      try {
        this.recorder.recordCodeExecution(code, result?.stdout || result?.error || '', Date.now() - startTime, 'JavaScript');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      
      return {
        success: result?.error ? false : true,
        result: result,
        error: result?.error,
        stdout: result?.stdout,
        stderr: result?.stderr,
        durationMs: Date.now() - startTime
      };
    } catch (error) {
      const durationMs = Date.now() - startTime;
      try {
        this.recorder.recordError(error as Error, 'executeJavaScript');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        durationMs
      };
    }
  }

  /**
   * Search files in workspace
   */
  async searchFiles(query: string, path?: string, maxResults: number = 20): Promise<RLMSearchResult> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const result = await callServerRlm('search_files', { query, path, maxResults }, 60000);
      if (result?.error) return { results: [], count: 0, error: result.error } as any;
      return { results: result?.results || [], count: result?.count || 0 };
    }

    if (!this.isAvailable()) {
      return { results: [], count: 0 };
    }

    try {
      const result = await rlmBridge.searchFiles(query, path, maxResults);
      
      try {
        this.recorder.recordSearch(query, result?.count || 0, Date.now() - startTime, 'File Search');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      
      return {
        results: result?.results || [],
        count: result?.count || 0
      };
    } catch (error) {
      try {
        this.recorder.recordError(error as Error, 'searchFiles');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return { results: [], count: 0 };
    }
  }

  /**
   * Read a file
   */
  async readFile(filePath: string, maxSize: number = 1024 * 1024): Promise<RLMFileContent | null> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const result = await callServerRlm('read_file', { path: filePath, maxSize }, 60000);
      return result?.error ? null : (result ?? null);
    }

    if (!this.isAvailable()) {
      return null;
    }

    try {
      const result = await rlmBridge.readFile(filePath, maxSize);
      
      if (result && result.content !== undefined) {
        try {
          this.recorder.recordFileRead(filePath, result.content, Date.now() - startTime);
        } catch (e) {
          // No active recording session, skip trajectory recording
        }
        return result;
      }
      
      return null;
    } catch (error) {
      try {
        this.recorder.recordError(error as Error, 'readFile');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return null;
    }
  }

  /**
   * Write a file
   */
  async writeFile(filePath: string, content: string, mode: 'w' | 'a' = 'w'): Promise<boolean> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const result = await callServerRlm('write_file', { path: filePath, content, mode }, 120000);
      return result === true;
    }

    if (!this.isAvailable()) {
      return false;
    }

    try {
      const result = await rlmBridge.writeFile(filePath, content, mode);
      
      if (result && result.success === true) {
        try {
          this.recorder.recordFileWrite(filePath, content, Date.now() - startTime);
        } catch (e) {
          // No active recording session, skip trajectory recording
        }
        return true;
      }
      
      return false;
    } catch (error) {
      try {
        this.recorder.recordError(error as Error, 'writeFile');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return false;
    }
  }

  /**
   * List files in workspace
   */
  async listFiles(path?: string, recursive: boolean = true): Promise<Array<{ path: string; size: number; modified: number; is_dir: boolean }>> {
    if (isBrowserMode) {
      const result = await callServerRlm('list_files', { path, recursive }, 60000);
      return Array.isArray(result) ? result : [];
    }

    if (!this.isAvailable()) {
      return [];
    }

    try {
      const result = await rlmBridge.listFiles(path, recursive);
      return result?.results || [];
    } catch (error) {
      try {
        this.recorder.recordError(error as Error, 'listFiles');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return [];
    }
  }

  /**
   * Fetch a web URL using Agent Reach
   */
  async webFetch(url: string, options?: { method?: string; headers?: Record<string, string>; data?: string; timeout?: number }): Promise<RLMWebFetchResult | null> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const result = await callServerRlm('web_fetch', { url, options }, Math.max(60000, ((options?.timeout || 60) * 1000) + 30000));
      return result && !result.error ? result : null;
    }

    if (!this.isAvailable()) {
      return null;
    }

    try {
      const result = await rlmBridge.webFetch(url, options);
      
      try {
        // Record as "Agent Reach Web Search" to show actual tool used
        this.recorder.recordWebFetch(url, result?.status || 0, Date.now() - startTime, 'Agent Reach Web Search');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      
      if (result && !result.error) {
        return result;
      }
      
      return null;
    } catch (error) {
      try {
        this.recorder.recordError(error as Error, 'webFetch');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return null;
    }
  }

  /**
   * Run a shell command
   */
  async runCommand(command: string, args: string[] = [], options?: { timeout?: number; cwd?: string }): Promise<RLMCommandResult | null> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const result = await callServerRlm('run_command', { command, args, options }, Math.max(60000, ((options?.timeout || 60) * 1000) + 30000));
      return result && !result.error ? result : null;
    }

    if (!this.isAvailable()) {
      return null;
    }

    try {
      const result = await rlmBridge.runCommand(command, args, options);
      
      try {
        this.recorder.recordCustom({
          eventType: 'tool_call',
          toolName: `Command: ${command}`,
          args: { command, args },
          result: result,
          durationMs: Date.now() - startTime,
          metadata: { type: 'shell_command' }
        });
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      
      if (result && !result.error) {
        return result;
      }
      
      return null;
    } catch (error) {
      try {
        this.recorder.recordError(error as Error, 'runCommand');
      } catch (e) {
        // No active recording session, skip trajectory recording
      }
      return null;
    }
  }

  /**
   * Get the trajectory recorder for direct access
   */
  getRecorder(): TrajectoryRecorder {
    return this.recorder;
  }

  /**
   * Get session info
   */
  getSessionInfo() {
    if (isBrowserMode) {
      // Sync HTTP is impossible in the browser — return the info cached from
      // the last server ping (see _initialize / ensureInitialized).
      return this.sessionInfo;
    }
    if (!this.isAvailable()) return null;
    return rlmBridge.getSessionInfo();
  }

  /**
   * Execute an oversized task using chunked map-reduce workflow
   * This splits large content into chunks, processes each with RLM, then synthesizes results
   */
  async executeOversizedTask(payload: OversizedTaskPayload): Promise<ChunkedTaskResult> {
    const startTime = Date.now();

    if (isBrowserMode) {
      const { content, question, context = '', config = {} } = payload;
      // Only serializable config keys can cross the HTTP boundary.
      const { chunkSize, maxChunks, extractionPrompt, synthesisPrompt } = config as any;
      const result = await callServerRlm(
        'execute_oversized_task',
        { content, question, context, config: { chunkSize, maxChunks, extractionPrompt, synthesisPrompt } },
        3600000
      );
      return {
        success: !result?.error && (result?.success ?? false),
        answer: result?.answer,
        notes: result?.notes,
        chunksProcessed: result?.chunksProcessed || 0,
        error: result?.error,
        durationMs: Date.now() - startTime
      };
    }

    if (!this.isAvailable()) {
      return {
        success: false,
        error: 'RLM sandbox not available',
        chunksProcessed: 0,
        durationMs: Date.now() - startTime
      };
    }

    const {
      content,
      question,
      config = {},
      context = ''
    } = payload;

    const {
      chunkSize = 180_000,
      maxChunks = 40,
      extractionPrompt,
      synthesisPrompt,
      onProgress
    } = config;

    try {
      const result = await rlmBridge.executeOversizedTask({
        content,
        question,
        chunkSize,
        maxChunks,
        extractionPrompt,
        synthesisPrompt,
        onProgress
      });

      return {
        success: result.success,
        answer: result.answer,
        notes: result.notes,
        chunksProcessed: result.chunks_processed || 0,
        error: result.error,
        durationMs: Date.now() - startTime
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        error: errorMsg,
        chunksProcessed: 0,
        durationMs: Date.now() - startTime
      };
    }
  }

  /**
   * Execute a chunked task with streaming progress updates
   * Returns an async generator that yields AgentUpdate progress updates
   */
  async *executeOversizedTaskStreaming(payload: OversizedTaskPayload): AsyncGenerator<AgentUpdate, ChunkedTaskResult, unknown> {
    const progressUpdates: any[] = [];
    
    const result = await this.executeOversizedTask({
      ...payload,
      config: {
        ...payload.config,
        onProgress: (progress) => {
          progressUpdates.push(progress);
          // Yield progress as AgentUpdate
        }
      }
    });

    // Yield all progress updates as AgentUpdate
    for (const progress of progressUpdates) {
      yield {
        type: 'oversized_task_progress',
        payload: progress
      };
    }

    return result;
  }
}

// Export singleton instance
export const rlmService = new RLMService();

// Helper function to initialize RLM (call from server or Node.js context)
export async function initializeRLM(): Promise<void> {
  await rlmService.initialize();
}