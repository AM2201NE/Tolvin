"use client";

import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { Card } from "../Card";
import { Loader } from "../Loader";
import TrajectoryEventCard from "./TrajectoryEventCard";
import TrajectoryFilterBar from "./TrajectoryFilterBar";
import TrajectorySummaryBar from "./TrajectorySummaryBar";
import type { 
  AiPersonality, 
  TrajectoryEvent, 
  TrajectoryEventType, 
  TrajectorySession,
  TrajectoryFilter 
} from "../../../types";

const PERSONALITY_META: Record<AiPersonality, { 
  label: string, 
  shimmerColor: string
}> = {
  aurepal: { label: "AurePal", shimmerColor: "#3b82f6" },
  muse: { label: "Muse", shimmerColor: "#a855f7" },
  socrates: { label: "Socrates", shimmerColor: "#f59e0b" },
  jarvis: { label: "J.A.R.V.I.S.", shimmerColor: "#06b6d4" },
  exampal: { label: "ExamPal", shimmerColor: "#10b981" },
  ocr: { label: "OCR Specialist", shimmerColor: "#64748b" },
  auremed: { label: "AureMed", shimmerColor: "#f43f5e" },
};

interface TrajectoryViewV2Props {
  personality?: AiPersonality;
  session?: TrajectorySession;
  isComplete?: boolean;
  isRecording?: boolean;
  onFilterChange?: (filter: TrajectoryFilter) => void;
  onExport?: (format: 'jsonl' | 'json' | 'html') => void;
}

export default function TrajectoryViewV2({ 
  personality = 'aurepal', 
  session,
  isComplete = false,
  isRecording = false,
  onFilterChange,
  onExport
}: TrajectoryViewV2Props) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const [isExpanded, setIsExpanded] = useState(!isComplete);
  const [filter, setFilter] = useState<TrajectoryFilter>({});
  const [wsEvents, setWsEvents] = useState<TrajectoryEvent[]>([]);
  const [showExportModal, setShowExportModal] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const hasAutoCollapsedRef = useRef(false);

  const meta = PERSONALITY_META[personality] || PERSONALITY_META.aurepal;

  // WebSocket connection for real-time trajectory updates
  const reconnectDelayRef = useRef(1000);
  const connectWebSocket = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/trajectory`;
      wsRef.current = new WebSocket(wsUrl);
      wsRef.current.onopen = () => {
        reconnectDelayRef.current = 1000;
        console.log('[TrajectoryViewV2] WebSocket connected');
      };
      wsRef.current.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'trajectory_event' && data.event) {
            setWsEvents(prev => [...prev, data.event]);
          } else if (data.type === 'trajectory_batch' && Array.isArray(data.events)) {
            setWsEvents(prev => [...prev, ...data.events]);
          }
        } catch (e) {
          console.error('[TrajectoryViewV2] Failed to parse WebSocket message:', e);
        }
      };
      wsRef.current.onclose = () => {
        const delay = reconnectDelayRef.current;
        reconnectDelayRef.current = Math.min(delay * 2, 30000);
        console.log(`[TrajectoryViewV2] WebSocket disconnected, reconnecting in ${delay}ms...`);
        setTimeout(connectWebSocket, delay);
      };
      wsRef.current.onerror = (error) => {
        console.error('[TrajectoryViewV2] WebSocket error:', error);
      };
    } catch (e) {
      console.error('[TrajectoryViewV2] Failed to create WebSocket:', e);
    }
  }, []);

  // Connect WebSocket when recording
  useEffect(() => {
    if (isRecording) {
      connectWebSocket();
    }
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [isRecording, connectWebSocket]);

  // Auto-collapse when complete
  useEffect(() => {
    if (isComplete && !hasAutoCollapsedRef.current) {
      setIsExpanded(false);
      hasAutoCollapsedRef.current = true;
    }
  }, [isComplete]);

  // Single shared elapsed-time source: tick wall-clock while the AI is working so
  // the header timer never stops and always matches the summary bar's Duration
  // (both derive from the same session start / last event timestamps).
  useEffect(() => {
    if (isComplete) return;
    const tick = window.setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(tick);
  }, [isComplete]);

  // Auto-scroll to bottom
  useEffect(() => {
    if (contentRef.current && isExpanded && session?.events.length) {
      const scrollHeight = contentRef.current.scrollHeight;
      const clientHeight = contentRef.current.clientHeight;
      const maxScroll = scrollHeight - clientHeight;
      if (maxScroll > 0) {
        contentRef.current.scrollTo({ top: maxScroll, behavior: 'smooth' });
      }
    }
  }, [session?.events, isExpanded]);

  // Notify parent of filter changes
  useEffect(() => {
    onFilterChange?.(filter);
  }, [filter, onFilterChange]);

  // Combine session events with WebSocket events for real-time display
  const allEvents = useMemo(() => {
    const sessionEvents = session?.events || [];
    // Merge and deduplicate by ID
    const eventMap = new Map<string, TrajectoryEvent>();
    [...sessionEvents, ...wsEvents].forEach(e => eventMap.set(e.id, e));
    return Array.from(eventMap.values()).sort((a, b) => a.timestamp - b.timestamp);
  }, [session?.events, wsEvents]);

  // Elapsed time shared with the summary bar's "Duration": both are measured from
  // the first trajectory event. While the AI works this keeps ticking (never
  // stops); when complete it equals exactly lastEvent - firstEvent, which is the
  // same value TrajectorySummaryBar renders as totalDurationMs.
  const timingEvents = session?.events?.length ? session.events : allEvents;
  const trajectoryStartMs = timingEvents[0]?.timestamp ?? session?.startedAt ?? null;
  const trajectoryEndMs = isComplete
    ? (timingEvents[timingEvents.length - 1]?.timestamp ?? session?.endedAt ?? now)
    : now;
  const elapsedMs = trajectoryStartMs === null ? 0 : Math.max(0, trajectoryEndMs - trajectoryStartMs);

  const filteredEvents = useMemo(() => {
    if (!allEvents.length) return [];
    return allEvents.filter(event => {
      if (filter.eventTypes && filter.eventTypes.length > 0 && !filter.eventTypes.includes(event.eventType)) {
        return false;
      }
      if (filter.toolNames && filter.toolNames.length > 0 && event.toolName && !filter.toolNames.includes(event.toolName)) {
        return false;
      }
      if (filter.searchQuery) {
        const searchLower = filter.searchQuery.toLowerCase();
        const matchesTool = event.toolName?.toLowerCase().includes(searchLower);
        const matchesArgs = JSON.stringify(event.args || {}).toLowerCase().includes(searchLower);
        const matchesResult = JSON.stringify(event.result || {}).toLowerCase().includes(searchLower);
        const matchesCode = event.code?.toLowerCase().includes(searchLower);
        const matchesOutput = event.output?.toLowerCase().includes(searchLower);
        if (!matchesTool && !matchesArgs && !matchesResult && !matchesCode && !matchesOutput) {
          return false;
        }
      }
      if (filter.showOnlyErrors && event.eventType !== 'error') {
        return false;
      }
      if (filter.showErrors === false && event.eventType === 'error') {
        return false;
      }
      return true;
    });
  }, [allEvents, filter]);

  const shimmerGradient = `linear-gradient(110deg, #404040, 35%, ${meta.shimmerColor}, 50%, #404040, 75%, #404040)`;

  // Session-level details for the metadata panel
  const sessionStats = useMemo(() => {
    const evs = allEvents;
    const toolCounts = new Map<string, number>();
    let errors = 0;
    let withDuration = 0;
    let durationSum = 0;
    let payloadChars = 0;
    let llmCalls = 0;
    let files = new Set<string>();
    for (const e of evs) {
      if (e.toolName) toolCounts.set(e.toolName, (toolCounts.get(e.toolName) || 0) + 1);
      if (e.eventType === 'error') errors++;
      if (e.eventType === 'llm_call' || e.eventType === 'llm_stream_start') llmCalls++;
      if (e.durationMs) { withDuration++; durationSum += e.durationMs; }
      if (typeof e.metadata?.resultSizeChars === 'number') payloadChars += e.metadata.resultSizeChars;
      e.filePaths?.forEach(fp => files.add(fp));
    }
    const topTools = [...toolCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const spanSec = elapsedMs > 0 ? elapsedMs / 1000 : 0;
    return {
      id: session?.id,
      startedAt: session?.startedAt ?? evs[0]?.timestamp,
      endedAt: isComplete ? (evs[evs.length - 1]?.timestamp ?? session?.endedAt) : undefined,
      userMessage: session?.userMessage,
      events: evs.length,
      errors,
      llmCalls,
      files: files.size,
      avgEventMs: withDuration ? Math.round(durationSum / withDuration) : undefined,
      payloadChars,
      eventsPerSec: spanSec > 0 ? evs.length / spanSec : undefined,
      topTools,
    };
  }, [allEvents, session, elapsedMs, isComplete]);

  const formatTimestamp = (ts: number) => {
    const date = new Date(ts);
    return date.toISOString().split('T')[1].substring(0, 12);
  };

  const formatDuration = (ms?: number) => {
    if (!ms) return '';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  };

  const handleExport = (format: 'jsonl' | 'json' | 'html') => {
    if (onExport) {
      onExport(format);
    } else {
      // Default export behavior
      const events = session?.events || allEvents;
      let content: string;
      let mimeType: string;
      let filename: string;
      
      switch (format) {
        case 'jsonl':
          content = events.map((e: TrajectoryEvent) => JSON.stringify(e)).join('\n');
          mimeType = 'application/jsonl';
          filename = `trajectory-${Date.now()}.jsonl`;
          break;
        case 'json':
          content = JSON.stringify({ session: session?.id, events }, null, 2);
          mimeType = 'application/json';
          filename = `trajectory-${Date.now()}.json`;
          break;
        case 'html':
          content = generateHtmlReport(events, session);
          mimeType = 'text/html';
          filename = `trajectory-${Date.now()}.html`;
          break;
      }
      
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    }
    setShowExportModal(false);
  };

  return (
    <div className="flex flex-col p-3 max-w-xl animate-fade-in-up w-full">
      <style>{`
        @keyframes shimmer {
          0% { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }
        .hide-scrollbar::-webkit-scrollbar { display: none; }
        .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
      
      <div 
        className="flex items-center justify-start gap-3 mb-3 cursor-pointer hover:bg-secondary/50 p-2 rounded-lg transition-colors"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        {isComplete ? (
          <div className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center text-[10px] font-bold">
            ✓
          </div>
        ) : isRecording ? (
          <Loader size={"sm"} />
        ) : (
          <div className="w-4 h-4 rounded-full bg-gray-500/20 text-gray-500 flex items-center justify-center text-[10px] font-bold">
            ⏸
          </div>
        )}
        <p
          className={isComplete
            ? "text-sm font-semibold text-muted-foreground"
            : "bg-[length:200%_100%] bg-clip-text text-sm font-semibold text-transparent animate-[shimmer_5s_linear_infinite]"
          }
          style={isComplete ? {} : {
            backgroundImage: shimmerGradient,
            animation: "shimmer 5s linear infinite",
          }}
        >
          {isComplete 
            ? `Completed in ${(elapsedMs / 1000).toFixed(2)}s • ${session?.events.length || allEvents.length} events`
            : isRecording
              ? `${meta.label} is working...`
              : `${meta.label} ready`}
        </p>
        <span className="text-xs text-muted-foreground ml-auto font-mono flex items-center gap-2">
          {(elapsedMs / 1000).toFixed(2)}s
          <svg 
            xmlns="http://www.w3.org/2000/svg" 
            width="16" 
            height="16" 
            viewBox="0 0 24 24" 
            fill="none" 
            stroke="currentColor" 
            strokeWidth="2" 
            strokeLinecap="round" 
            strokeLinejoin="round" 
            className={`transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
          >
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </span>
      </div>

      {isExpanded && (
        <Card className="relative h-[500px] overflow-hidden bg-black/90 dark:bg-black/95 p-0 rounded-xl border border-border/50 shadow-inner animate-in slide-in-from-top-2 flex flex-col">
          {/* Terminal Header */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white/10 border-b border-white/10">
            <div className="flex items-center gap-2">
              <div className="flex gap-1.5">
                <div className="w-2.5 h-2.5 rounded-full bg-red-500/80"></div>
                <div className="w-2.5 h-2.5 rounded-full bg-yellow-500/80"></div>
                <div className="w-2.5 h-2.5 rounded-full bg-green-500/80"></div>
              </div>
              <span className="text-[10px] text-white/50 font-mono uppercase tracking-wider ml-2">
                Agent Trajectory Log & RLM Sandbox
              </span>
            </div>
            <div className="flex items-center gap-2">
              {/* Export Button */}
              <button
                onClick={() => setShowExportModal(true)}
                className="text-[10px] text-white/50 hover:text-white/70 px-2 py-1 rounded bg-white/5 border border-white/10 transition-colors"
              >
                Export ▼
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <TrajectoryFilterBar
            filter={filter}
            onFilterChange={setFilter}
            allEvents={allEvents}
          />

          {/* Summary Bar */}
          <TrajectorySummaryBar
            session={session ?? null}
            allEvents={allEvents}
            elapsedMsOverride={elapsedMs}
          />

          {/* Top fade overlay */}
          <div className="absolute top-[95px] left-0 right-0 bg-gradient-to-b from-black/90 to-transparent z-10 pointer-events-none h-[20px]" />

          {/* Scrolling content */}
          <div
            ref={contentRef}
            className="flex-1 overflow-y-auto p-4 text-green-400 hide-scrollbar"
          >
            <div className="text-xs leading-relaxed whitespace-pre-wrap break-words font-mono opacity-90 flex flex-col gap-1">
              {/* Session details */}
              {allEvents.length > 0 && (
                <div className="mb-2 p-2 rounded bg-white/5 border border-white/10 text-[10px] leading-relaxed text-white/60">
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {sessionStats.id && (
                      <span>🆔 <span className="text-white/80">{sessionStats.id.substring(0, 8)}</span></span>
                    )}
                    <span>🎭 <span className="text-white/80">{meta.label}</span></span>
                    {sessionStats.startedAt && (
                      <span>▶ started <span className="text-white/80">{new Date(sessionStats.startedAt).toLocaleTimeString()}</span></span>
                    )}
                    {sessionStats.endedAt && (
                      <span>⏹ ended <span className="text-white/80">{new Date(sessionStats.endedAt).toLocaleTimeString()}</span></span>
                    )}
                    {sessionStats.eventsPerSec !== undefined && (
                      <span>⚡ <span className="text-white/80">{sessionStats.eventsPerSec.toFixed(1)}</span> ev/s</span>
                    )}
                    {sessionStats.avgEventMs !== undefined && (
                      <span>⌀ event <span className="text-white/80">{sessionStats.avgEventMs}ms</span></span>
                    )}
                    <span>🧠 <span className="text-white/80">{sessionStats.llmCalls}</span> LLM</span>
                    <span>📁 <span className="text-white/80">{sessionStats.files}</span> files</span>
                    {sessionStats.payloadChars > 0 && (
                      <span>📦 <span className="text-white/80">{(sessionStats.payloadChars / 1000).toFixed(1)}k</span> chars</span>
                    )}
                    {sessionStats.errors > 0 && (
                      <span className="text-red-400/80">❌ <span className="text-red-300">{sessionStats.errors}</span> errors</span>
                    )}
                  </div>
                  {sessionStats.topTools.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {sessionStats.topTools.map(([tool, count]) => (
                        <span key={tool} className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-white/70">
                          {tool} ×{count}
                        </span>
                      ))}
                    </div>
                  )}
                  {sessionStats.userMessage && (
                    <div className="mt-1 text-white/40 truncate" title={sessionStats.userMessage}>
                      💬 {sessionStats.userMessage.length > 120 ? sessionStats.userMessage.substring(0, 118) + '…' : sessionStats.userMessage}
                    </div>
                  )}
                </div>
              )}
              {filteredEvents.length > 0 ? (
                filteredEvents.map((event, i) => (
                  <TrajectoryEventCard
                    key={event.id}
                    event={event}
                    index={i}
                    isLast={i === filteredEvents.length - 1}
                    sessionStartMs={trajectoryStartMs ?? undefined}
                    totalEvents={filteredEvents.length}
                  />
                ))
              ) : (
                <div className="flex gap-2 text-white/40">
                  <span className="text-white/30 select-none">[{new Date().toISOString().split('T')[1].substring(0, 8)}]</span>
                  <span>{isRecording ? 'Waiting for events...' : 'No trajectory data yet'}</span>
                </div>
              )}
              {isRecording && (
                <div className="flex gap-2 mt-1">
                  <span className="text-white/30 select-none">[{new Date().toISOString().split('T')[1].substring(0, 8)}]</span>
                  <span className="inline-block w-2 h-3 bg-green-400 animate-pulse align-middle" />
                </div>
              )}
            </div>
          </div>

          {/* Export Modal */}
          {showExportModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80" onClick={() => setShowExportModal(false)}>
              <div className="bg-gray-900 border border-white/10 rounded-xl p-4 max-w-md w-full mx-4" onClick={e => e.stopPropagation()}>
                <h3 className="text-white font-mono text-sm mb-4">Export Trajectory</h3>
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => handleExport('jsonl')}
                    className="text-left text-white/80 hover:text-white px-3 py-2 rounded bg-white/5 border border-white/10 transition-colors"
                  >
                    <span className="font-mono">JSONL</span> - One event per line, streaming-friendly
                  </button>
                  <button
                    onClick={() => handleExport('json')}
                    className="text-left text-white/80 hover:text-white px-3 py-2 rounded bg-white/5 border border-white/10 transition-colors"
                  >
                    <span className="font-mono">JSON</span> - Full session with metadata
                  </button>
                  <button
                    onClick={() => handleExport('html')}
                    className="text-left text-white/80 hover:text-white px-3 py-2 rounded bg-white/5 border border-white/10 transition-colors"
                  >
                    <span className="font-mono">HTML</span> - Visual report with timeline
                  </button>
                </div>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function generateHtmlReport(events: TrajectoryEvent[], session?: TrajectorySession): string {
  const startTime = session?.startedAt || events[0]?.timestamp || Date.now();
  const endTime = session?.endedAt || events[events.length - 1]?.timestamp || Date.now();
  const duration = (endTime - startTime) / 1000;
  const errors = events.filter(e => e.eventType === 'error').length;
  const llmCalls = events.filter(e => e.eventType === 'llm_call' || e.eventType === 'llm_stream_start').length;
  const toolCounts = new Map<string, number>();
  events.forEach(e => { if (e.toolName) toolCounts.set(e.toolName, (toolCounts.get(e.toolName) || 0) + 1); });
  const topTools = [...toolCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const files = new Set<string>();
  events.forEach(e => e.filePaths?.forEach(fp => files.add(fp)));
  const typeCounts = new Map<string, number>();
  events.forEach(e => typeCounts.set(e.eventType, (typeCounts.get(e.eventType) || 0) + 1));
  const durationEvents = events.filter(e => e.durationMs);
  const avgEventMs = durationEvents.length ? Math.round(durationEvents.reduce((s, e) => s + (e.durationMs || 0), 0) / durationEvents.length) : 0;
  
  return `<!DOCTYPE html>
<html>
<head>
  <title>Trajectory Report</title>
  <style>
    body { font-family: monospace; background: #1a1a1a; color: #e0e0e0; padding: 20px; }
    .header { border-bottom: 1px solid #333; padding-bottom: 20px; margin-bottom: 20px; }
    .event { border-left: 2px solid #333; padding-left: 16px; margin: 16px 0; }
    .event:last-child { border-left-color: #4ade80; }
    .timestamp { color: #666; font-size: 11px; }
    .tool { color: #60a5fa; font-weight: bold; }
    .duration { color: #888; font-size: 11px; }
    pre { background: #0d0d0d; padding: 10px; border-radius: 4px; overflow: auto; font-size: 11px; }
    .error { border-left-color: #f87171; }
    .error pre { color: #fca5a5; }
  </style>
</head>
<body>
  <div class="header">
    <h1>Agent Trajectory Report</h1>
    <p>Session: ${session?.id || 'unknown'} | Personality: ${session?.personality || 'unknown'}</p>
    <p>Started: ${new Date(startTime).toLocaleString()}${session?.endedAt ? ' &nbsp;|&nbsp; Ended: ' + new Date(endTime).toLocaleString() : ''}</p>
    <p>Duration: ${duration.toFixed(2)}s | Events: ${events.length} | ${events.length / Math.max(duration, 0.001) > 0 ? (events.length / Math.max(duration, 0.001)).toFixed(1) : '0'} events/sec</p>
    <p>LLM calls: ${llmCalls} | Files accessed: ${files.size} | Errors: ${errors} | Avg event: ${avgEventMs}ms</p>
    <p style="color:#888">Event mix: ${[...typeCounts.entries()].sort((a,b)=>b[1]-a[1]).map(([t,c]) => t + '×' + c).join(', ')}</p>
    <p style="color:#888">Top tools: ${topTools.map(([t,c]) => t + '×' + c).join(', ') || 'none'}</p>
    <p>User Message: ${session?.userMessage || 'N/A'}</p>
  </div>
  ${events.map(e => `
    <div class="event ${e.eventType === 'error' ? 'error' : ''}">
      <div class="timestamp">[${new Date(e.timestamp).toISOString().split('T')[1].substring(0, 12)}] +${((e.timestamp - startTime) / 1000).toFixed(2)}s</div>
      <div class="tool">${e.eventType}${e.toolName ? ' - ' + e.toolName : ''}${e.depth ? ' (depth ' + e.depth + ')' : ''}</div>
      <div class="duration">${e.durationMs ? (e.durationMs < 1000 ? e.durationMs + 'ms' : (e.durationMs/1000).toFixed(2) + 's') : ''}</div>
      ${e.metadata && Object.keys(e.metadata).length ? `<pre>Metadata: ${JSON.stringify(e.metadata, null, 2)}</pre>` : ''}
      ${e.filePaths && e.filePaths.length ? `<pre>Files: ${e.filePaths.join('\\n')}</pre>` : ''}
      ${e.args ? `<pre>Args: ${JSON.stringify(e.args, null, 2)}</pre>` : ''}
      ${e.code ? `<pre>Code: ${e.code}</pre>` : ''}
      ${e.output ? `<pre>Output: ${e.output}</pre>` : ''}
      ${e.result ? `<pre>Result: ${typeof e.result === 'string' ? e.result : JSON.stringify(e.result, null, 2)}</pre>` : ''}
    </div>
  `).join('')}
</body>
</html>`;
}