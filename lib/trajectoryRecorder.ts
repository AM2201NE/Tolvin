import { v4 as uuidv4 } from 'uuid';
import type { 
  AgentUpdate, 
  TrajectoryEvent, 
  TrajectoryEventType, 
  TrajectorySession,
  AiPersonality 
} from '../types';

/**
 * Helper: strip directory from a path for compact display
 */
function fileNameOf(fp: string): string {
  const parts = fp.split(/[\\/]/);
  return parts[parts.length - 1] || fp;
}

/**
 * Maps AgentUpdate event types to TrajectoryEventType
 */
function mapAgentUpdateToTrajectoryType(update: AgentUpdate): TrajectoryEventType {
  switch (update.type) {
    case 'tool_start':
      return 'tool_call';
    case 'tool_result':
      return update.payload.error ? 'error' : 'tool_result';
    case 'evidence_ready':
      return 'evidence_found';
    case 'grounding_results':
      return 'search';
    case 'text_chunk':
    case 'chunk':
      return 'llm_response';
    case 'response_complete':
      return 'checkpoint';
    case 'error':
      return 'error';
    case 'attachment_start':
    case 'attachment_complete':
    case 'attachment_error':
      return 'file_write';
    case 'page_created':
    case 'page_updated':
      return 'file_write';
    case 'timing':
      return 'thinking';
    default:
      return 'thinking';
  }
}

/**
 * Extracts tool name from AgentUpdate
 */
function extractToolName(update: AgentUpdate): string | undefined {
  if (update.type === 'tool_start') {
    return update.payload.toolName;
  }
  if (update.type === 'tool_result') {
    return update.payload.skillName;
  }
  if (update.type === 'timing') {
    return update.payload.skill || update.payload.stage;
  }
  return undefined;
}

/**
 * Extracts arguments from AgentUpdate
 */
function extractArgs(update: AgentUpdate): Record<string, any> | undefined {
  if (update.type === 'tool_start') {
    return update.payload.args;
  }
  if (update.type === 'tool_result') {
    return { chainStep: update.payload.chainStep, step: update.payload.step, totalSteps: update.payload.totalSteps };
  }
  if (update.type === 'grounding_results') {
    return { chunksCount: update.payload.chunks.length };
  }
  if (update.type === 'evidence_ready') {
    return { evidenceCount: update.payload.evidence.length };
  }
  return undefined;
}

/**
 * Extracts result from AgentUpdate
 */
function extractResult(update: AgentUpdate): any {
  if (update.type === 'tool_result') {
    return update.payload.result;
  }
  if (update.type === 'evidence_ready') {
    return { evidenceIds: update.payload.evidence.map(e => e.evidence_id) };
  }
  if (update.type === 'grounding_results') {
    return { chunks: update.payload.chunks };
  }
  if (update.type === 'text_chunk' || update.type === 'chunk') {
    return { textLength: update.payload.text.length };
  }
  if (update.type === 'response_complete') {
    return { 
      answerLength: update.payload.answer.length,
      evidenceCount: update.payload.evidence?.length || 0,
      ankiCardsCount: update.payload.ankiCards?.length || 0,
    };
  }
  if (update.type === 'error') {
    return { message: update.payload.message };
  }
  if (update.type === 'timing') {
    return { 
      durationMs: update.payload.durationMs,
      totalDurationMs: update.payload.totalDurationMs,
      model: update.payload.model,
      steps: update.payload.steps,
    };
  }
  return undefined;
}

/**
 * Converts an AgentUpdate to a TrajectoryEvent
 */
export function agentUpdateToTrajectoryEvent(
  update: AgentUpdate, 
  parentId?: string,
  depth: number = 0
): TrajectoryEvent {
  const eventType = mapAgentUpdateToTrajectoryType(update);
  const toolName = extractToolName(update);
  const args = extractArgs(update);
  const result = extractResult(update);
  
  // Calculate duration from timing events
  let durationMs: number | undefined;
  if (update.type === 'timing' && update.payload.durationMs) {
    durationMs = update.payload.durationMs;
  }

  // Richer metadata: sizes and key summaries so the Trajectory view can show
  // detail chips (payload size, arg keys, model, stage...) without raw JSON dumps.
  const meta: Record<string, any> = {
    originalType: update.type,
    ...(update.type === 'timing' && {
      stage: update.payload.stage,
      model: update.payload.model,
      skill: update.payload.skill,
      steps: update.payload.steps,
      message: update.payload.message,
    }),
  };
  if (args && typeof args === 'object') {
    const keys = Object.keys(args);
    if (keys.length > 0) meta.argsKeys = keys.join(', ');
  }
  if (result !== undefined) {
    try {
      const size = typeof result === 'string' ? result.length : JSON.stringify(result)?.length || 0;
      if (size > 0) meta.resultSizeChars = size;
    } catch {}
  }
  if (update.type === 'response_complete') {
    meta.answerChars = update.payload.answer?.length || 0;
  }
  if (update.type === 'tool_result') {
    meta.chainStep = update.payload.chainStep;
    meta.step = update.payload.step;
    meta.totalSteps = update.payload.totalSteps;
  }

  return {
    id: uuidv4(),
    timestamp: Date.now(),
    eventType,
    toolName,
    args,
    result,
    durationMs,
    parentId,
    depth,
    metadata: meta,
  };
}

/**
 * TrajectoryRecorder class - manages recording of trajectory sessions
 */
export class TrajectoryRecorder {
  private currentSession: TrajectorySession | null = null;
  private eventBuffer: TrajectoryEvent[] = [];
  private isRecording = false;
  private lastPersonality: AiPersonality = 'aurepal';
  private startTime = 0;
  private parentStack: string[] = [];
  private static readonly MAX_BUFFER = 2000;

  /**
   * Start a new trajectory recording session
   */
  startSession(userMessage: string, personality: AiPersonality): TrajectorySession {
    this.currentSession = {
      id: uuidv4(),
      startedAt: Date.now(),
      userMessage,
      personality,
      events: [],
    };
    this.eventBuffer = [];
    this.isRecording = true;
    this.startTime = Date.now();
    this.parentStack = [];
    this.lastPersonality = personality;
    return this.currentSession;
  }

  /**
   * Record an AgentUpdate event
   */
  record(update: AgentUpdate): TrajectoryEvent {
    if (!this.isRecording || !this.currentSession) {
      // Auto-restart instead of throwing: a mid-stream response_complete (e.g. a
      // batch progress yield) ends the session while the generator keeps producing
      // events. Throwing here used to kill the whole send and drop every generated
      // flashcard. Silently start a fresh session so recording continues seamlessly.
      let seedText = '(continued session)';
      if (update.type === 'text_chunk' || update.type === 'chunk') {
        seedText = update.payload.text.slice(0, 200);
      } else if (update.type === 'response_complete') {
        seedText = update.payload.answer.slice(0, 200);
      }
      this.startSession(seedText, this.lastPersonality);
    }

    // Determine parent based on event type
    let parentId: string | undefined;
    let depth = 0;

    if (update.type === 'tool_start') {
      // Tool calls are top-level or nested under previous tool
      parentId = this.parentStack[this.parentStack.length - 1];
      depth = this.parentStack.length;
      this.parentStack.push(this.currentSession.events[this.currentSession.events.length - 1]?.id || '');
    } else if (update.type === 'tool_result') {
      // Tool results close the current tool
      if (this.parentStack.length > 0) {
        parentId = this.parentStack[this.parentStack.length - 1];
        depth = this.parentStack.length - 1;
        this.parentStack.pop();
      }
    } else if (update.type === 'text_chunk' || update.type === 'chunk') {
      // LLM responses are children of the LLM call
      parentId = this.parentStack[this.parentStack.length - 1];
      depth = this.parentStack.length;
    }

    const event = agentUpdateToTrajectoryEvent(update, parentId, depth);
    // Immutable update: rebuild the session with a fresh events array so React
    // consumers (useMemo/memo comparators) detect new events in real time.
    this.currentSession = {
      ...this.currentSession,
      events: [...this.currentSession.events, event],
    };
    this.pushToBuffer(event);
    this.broadcast(event);
    return event;
  }

  private pushToBuffer(event: TrajectoryEvent) {
    this.eventBuffer.push(event);
    if (this.eventBuffer.length > TrajectoryRecorder.MAX_BUFFER) {
      this.eventBuffer.splice(0, this.eventBuffer.length - TrajectoryRecorder.MAX_BUFFER);
    }
    if (this.currentSession && this.currentSession.events.length > TrajectoryRecorder.MAX_BUFFER) {
      this.currentSession = {
        ...this.currentSession,
        events: this.currentSession.events.slice(this.currentSession.events.length - TrajectoryRecorder.MAX_BUFFER),
      };
    }
  }

  private broadcast(event: TrajectoryEvent) {
    try {
      const fn = (global as any).broadcastTrajectoryEvent;
      if (fn) fn(event);
    } catch {}
  }

  /**
   * Record a custom trajectory event (for RLM sandbox, file ops, etc.)
   * Returns null if no active recording session (instead of throwing)
   */
  recordCustom(event: Omit<TrajectoryEvent, 'id' | 'timestamp'>): TrajectoryEvent | null {
    if (!this.isRecording || !this.currentSession) {
      return null; // Silently skip if no active session
    }
    const fullEvent: TrajectoryEvent = { ...event, id: uuidv4(), timestamp: Date.now() };
    // Immutable update so React consumers see the new event immediately.
    this.currentSession = {
      ...this.currentSession,
      events: [...this.currentSession.events, fullEvent],
    };
    this.pushToBuffer(fullEvent);
    this.broadcast(fullEvent);
    return fullEvent;
  }

  /**
   * Record code execution in RLM sandbox
   */
  recordCodeExecution(
    code: string, 
    output: string, 
    durationMs: number,
    toolName: string = 'RLM Sandbox'
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'code_exec',
      toolName,
      args: { code },
      result: { output },
      output,
      durationMs,
      filePaths: [],
      metadata: { sandbox: 'rlm', codeChars: code.length, outputChars: output.length },
    });
  }

  /**
   * Record file read operation
   */
  recordFileRead(filePath: string, content: string, durationMs: number): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'file_read',
      toolName: 'File Read',
      args: { path: filePath },
      result: { size: content.length },
      output: content.substring(0, 500) + (content.length > 500 ? '...[truncated]' : ''),
      durationMs,
      filePaths: [filePath],
      metadata: { filePath: fileNameOf(filePath), contentChars: content.length },
    });
  }

  /**
   * Record file write operation
   */
  recordFileWrite(filePath: string, content: string, durationMs: number): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'file_write',
      toolName: 'File Write',
      args: { path: filePath },
      result: { size: content.length },
      output: `Written ${content.length} bytes`,
      durationMs,
      filePaths: [filePath],
      metadata: { filePath: fileNameOf(filePath), bytesWritten: content.length },
    });
  }

  /**
   * Record search operation
   */
  recordSearch(
    query: string, 
    resultsCount: number, 
    durationMs: number,
    toolName: string = 'Search'
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'search',
      toolName,
      args: { query },
      result: { resultsCount },
      durationMs,
      metadata: { query },
    });
  }

  /**
   * Record web fetch operation
   */
  recordWebFetch(
    url: string, 
    status: number, 
    durationMs: number,
    toolName: string = 'Web Fetch'
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'web_fetch',
      toolName,
      args: { url },
      result: { status },
      durationMs,
      metadata: { url },
    });
  }

  /**
   * Record an OSINT tool lookup (osint-ai or maigret), including all gathered data.
   */
  recordOsintLookup(
    toolId: string,
    target: string,
    result: any,
    durationMs: number
  ): TrajectoryEvent | null {
    const matchCount =
      result?.match_count ??
      result?.matches?.length ??
      (Array.isArray(result?.results) ? result.results.length : undefined);
    const sources = result?.sources ?? result?.urls ?? [];
    return this.recordCustom({
      eventType: 'osint_lookup',
      toolName: `OSINT (${toolId})`,
      args: { target, tool: toolId },
      result,
      durationMs,
      metadata: {
        toolId,
        target,
        matchCount,
        sources,
        osint: true,
      },
    });
  }

  /**
   * Record RLM sandbox initialization (auto-init).
   */
  recordSandboxInit(
    success: boolean,
    durationMs: number,
    metadata?: Record<string, any>
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'sandbox_init',
      toolName: 'RLM Sandbox Init',
      args: { success },
      result: { success },
      durationMs,
      metadata: { success, ...(metadata || {}) },
    });
  }

  /**
   * Record LLM call
   */
  recordLlmCall(
    model: string,
    promptLength: number,
    durationMs: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'llm_call',
      toolName: `LLM Call (${model})`,
      args: { model, promptLength },
      durationMs,
      metadata: { model },
    });
  }

  /**
   * Record LLM response
   */
  recordLlmResponse(
    model: string,
    responseLength: number,
    durationMs: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'llm_response',
      toolName: `LLM Response (${model})`,
      args: { model },
      result: { responseLength },
      durationMs,
      metadata: { model },
    });
  }

  /**
   * Record LLM stream start
   */
  recordLlmStreamStart(
    model: string,
    promptLength: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'llm_stream_start',
      toolName: `LLM Stream (${model})`,
      args: { model, promptLength },
      metadata: { model },
    });
  }

  /**
   * Record LLM stream chunk
   */
  recordLlmStreamChunk(
    model: string,
    chunkLength: number,
    chunkIndex: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'llm_stream_chunk',
      toolName: `LLM Stream (${model})`,
      args: { model, chunkLength, chunkIndex },
      metadata: { model },
    });
  }

  /**
   * Record LLM stream end
   */
  recordLlmStreamEnd(
    model: string,
    totalLength: number,
    durationMs: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'llm_stream_end',
      toolName: `LLM Stream (${model})`,
      args: { model, totalLength },
      result: { totalLength },
      durationMs,
      metadata: { model },
    });
  }

  /**
   * Record sandbox start
   */
  recordSandboxStart(
    environment: string,
    model: string
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'sandbox_start',
      toolName: 'RLM Sandbox',
      args: { environment, model },
      metadata: { environment, model },
    });
  }

  /**
   * Record sandbox end
   */
  recordSandboxEnd(
    environment: string,
    executionCount: number,
    durationMs: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'sandbox_end',
      toolName: 'RLM Sandbox',
      args: { environment, executionCount },
      result: { executionCount },
      durationMs,
      metadata: { environment },
    });
  }

  /**
   * Record citation created
   */
  recordCitationCreated(
    citationId: string,
    sourceType: string,
    sourceUrl: string
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'citation_created',
      toolName: 'Citation',
      args: { citationId, sourceType, sourceUrl },
      result: { citationId },
      metadata: { sourceType, sourceUrl },
    });
  }

  /**
   * Record image fetched
   */
  recordImageFetched(
    imageUrl: string,
    localUrl: string,
    width?: number,
    height?: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'image_fetched',
      toolName: 'Image Fetch',
      args: { imageUrl, localUrl, width, height },
      result: { localUrl },
      metadata: { imageUrl, width, height },
    });
  }

  /**
   * Record Notion search
   */
  recordNotionSearch(
    query: string,
    tagFilter?: string[],
    resultsCount: number = 0,
    durationMs?: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'notion_search',
      toolName: 'Notion Search',
      args: { query, tagFilter },
      result: { resultsCount },
      durationMs,
      metadata: { query, tagFilter },
    });
  }

  /**
   * Record Notion page read
   */
  recordNotionPageRead(
    pageId: string,
    pageTitle: string,
    durationMs?: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'notion_page_read',
      toolName: 'Notion Page Read',
      args: { pageId, pageTitle },
      result: { pageId },
      durationMs,
      metadata: { pageId, pageTitle },
    });
  }

  /**
   * Record Notion tag filter
   */
  recordNotionTagFilter(
    tags: string[],
    resultsCount: number,
    durationMs?: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'notion_tag_filter',
      toolName: 'Notion Tag Filter',
      args: { tags },
      result: { resultsCount },
      durationMs,
      metadata: { tags },
    });
  }

  /**
   * Record evidence found
   */
  recordEvidenceFound(
    evidenceCount: number,
    sourceTypes: string[],
    durationMs: number
  ): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'evidence_found',
      toolName: 'Evidence Retrieval',
      args: { sourceTypes },
      result: { evidenceCount },
      durationMs,
      metadata: { sourceTypes },
    });
  }

  /**
   * Record thinking/reasoning step
   */
  recordThinking(step: string, durationMs?: number): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'thinking',
      toolName: 'Reasoning',
      args: { step },
      durationMs,
      metadata: { step },
    });
  }

  /**
   * Record error
   */
  recordError(error: Error | string, context?: string): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'error',
      toolName: 'Error',
      args: { context },
      result: { message: error instanceof Error ? error.message : error },
      metadata: { context },
    });
  }

  /**
   * Record checkpoint
   */
  recordCheckpoint(label: string, metadata?: Record<string, any>): TrajectoryEvent | null {
    return this.recordCustom({
      eventType: 'checkpoint',
      toolName: 'Checkpoint',
      args: { label },
      result: metadata,
      metadata,
    });
  }

  /**
   * End the current recording session
   */
  endSession(): TrajectorySession | null {
    if (!this.currentSession) return null;

    this.currentSession.endedAt = Date.now();
    this.isRecording = false;
    
    const completedSession = this.currentSession;
    this.currentSession = null;
    // Keep eventBuffer for getRecentEvents() to work after session ends
    // this.eventBuffer = [];  // Don't clear - keep for API access
    this.parentStack = [];

    return completedSession;
  }

  /**
   * Get current session (without ending)
   */
  getCurrentSession(): TrajectorySession | null {
    return this.currentSession;
  }

  /**
   * Check if currently recording
   */
  getIsRecording(): boolean {
    return this.isRecording;
  }

  /**
   * Get recent events (for real-time display)
   */
  getRecentEvents(count: number = 50): TrajectoryEvent[] {
    return this.eventBuffer.slice(-count);
  }

  /**
   * Export session as JSONL (for persistence/replay)
   */
  exportSessionAsJsonl(session: TrajectorySession): string {
    return session.events.map(event => JSON.stringify(event)).join('\n');
  }

  /**
   * Import session from JSONL
   */
  static importSessionFromJsonl(jsonl: string): TrajectorySession {
    const events: TrajectoryEvent[] = jsonl
      .split('\n')
      .filter(line => line.trim())
      .map(line => JSON.parse(line));
    
    if (events.length === 0) {
      throw new Error('No events in JSONL');
    }

    return {
      id: uuidv4(),
      startedAt: events[0].timestamp,
      endedAt: events[events.length - 1].timestamp,
      userMessage: '',
      personality: 'aurepal',
      events,
    };
  }
}

// Singleton instance for global use
export const trajectoryRecorder = new TrajectoryRecorder();

/**
 * Hook for using trajectory recorder in React components
 */
export function useTrajectoryRecorder() {
  return trajectoryRecorder;
}