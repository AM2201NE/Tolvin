"use client";

import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { Card } from "./Card";
import { Loader } from "./Loader";
import type { 
  AiPersonality, 
  TrajectoryEvent, 
  TrajectoryEventType, 
  TrajectorySession,
  TrajectoryFilter 
} from "../../types";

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

const EVENT_TYPE_CONFIG: Record<TrajectoryEventType, { 
  icon: string; 
  label: string; 
  color: string; 
  bgColor: string;
}> = {
  tool_call: { icon: "⚙️", label: "Tool Call", color: "text-blue-400", bgColor: "bg-blue-500/10" },
  tool_result: { icon: "✅", label: "Tool Result", color: "text-green-400", bgColor: "bg-green-500/10" },
  file_read: { icon: "📖", label: "File Read", color: "text-cyan-400", bgColor: "bg-cyan-500/10" },
  file_write: { icon: "📝", label: "File Write", color: "text-orange-400", bgColor: "bg-orange-500/10" },
  code_exec: { icon: "💻", label: "Code Exec", color: "text-purple-400", bgColor: "bg-purple-500/10" },
  search: { icon: "🔍", label: "Search", color: "text-amber-400", bgColor: "bg-amber-500/10" },
  web_fetch: { icon: "🌐", label: "Web Fetch", color: "text-pink-400", bgColor: "bg-pink-500/10" },
  llm_call: { icon: "🧠", label: "LLM Call", color: "text-indigo-400", bgColor: "bg-indigo-500/10" },
  llm_response: { icon: "💬", label: "LLM Response", color: "text-teal-400", bgColor: "bg-teal-500/10" },
  evidence_found: { icon: "📚", label: "Evidence", color: "text-emerald-400", bgColor: "bg-emerald-500/10" },
  thinking: { icon: "💭", label: "Thinking", color: "text-gray-400", bgColor: "bg-gray-500/10" },
  error: { icon: "❌", label: "Error", color: "text-red-400", bgColor: "bg-red-500/10" },
  checkpoint: { icon: "📍", label: "Checkpoint", color: "text-yellow-400", bgColor: "bg-yellow-500/10" },
  llm_stream_start: { icon: "🧠", label: "LLM Stream Start", color: "text-indigo-400", bgColor: "bg-indigo-500/10" },
  llm_stream_chunk: { icon: "💬", label: "LLM Stream Chunk", color: "text-teal-400", bgColor: "bg-teal-500/10" },
  llm_stream_end: { icon: "✅", label: "LLM Stream End", color: "text-green-400", bgColor: "bg-green-500/10" },
  sandbox_start: { icon: "🚀", label: "Sandbox Start", color: "text-purple-400", bgColor: "bg-purple-500/10" },
  sandbox_end: { icon: "🏁", label: "Sandbox End", color: "text-green-400", bgColor: "bg-green-500/10" },
  citation_created: { icon: "📎", label: "Citation Created", color: "text-amber-400", bgColor: "bg-amber-500/10" },
  image_fetched: { icon: "🖼️", label: "Image Fetched", color: "text-pink-400", bgColor: "bg-pink-500/10" },
  notion_search: { icon: "🔍", label: "Notion Search", color: "text-indigo-400", bgColor: "bg-indigo-500/10" },
  notion_page_read: { icon: "📖", label: "Notion Page Read", color: "text-cyan-400", bgColor: "bg-cyan-500/10" },
  notion_tag_filter: { icon: "🏷️", label: "Notion Tag Filter", color: "text-amber-400", bgColor: "bg-amber-500/10" },
  osint_lookup: { icon: "🕵️", label: "OSINT Lookup", color: "text-red-400", bgColor: "bg-red-500/10" },
  sandbox_init: { icon: "🧰", label: "Sandbox Init", color: "text-purple-400", bgColor: "bg-purple-500/10" },
};

interface TrajectoryViewProps {
  personality?: AiPersonality;
  session?: TrajectorySession;
  isComplete?: boolean;
  isRecording?: boolean;
  onFilterChange?: (filter: TrajectoryFilter) => void;
}

export default function TrajectoryView({ 
  personality = 'aurepal', 
  session,
  isComplete = false,
  isRecording = false,
  onFilterChange
}: TrajectoryViewProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [timer, setTimer] = useState(0);
  const [isExpanded, setIsExpanded] = useState(!isComplete);
  const [filter, setFilter] = useState<TrajectoryFilter>({});
  const [wsEvents, setWsEvents] = useState<TrajectoryEvent[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const finalTimeRef = useRef<number | null>(null);
  const hasAutoCollapsedRef = useRef(false);

  const meta = PERSONALITY_META[personality] || PERSONALITY_META.aurepal;

  // WebSocket connection for real-time trajectory updates
  const connectWebSocket = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    
    try {
      const wsUrl = `ws://${window.location.host}/ws/trajectory`;
      wsRef.current = new WebSocket(wsUrl);
      
      wsRef.current.onopen = () => {
        console.log('[TrajectoryView] WebSocket connected');
      };
      
      wsRef.current.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'trajectory_event' && data.event) {
            setWsEvents(prev => [...prev, data.event]);
          }
        } catch (e) {
          console.error('[TrajectoryView] Failed to parse WebSocket message:', e);
        }
      };
      
      wsRef.current.onclose = () => {
        console.log('[TrajectoryView] WebSocket disconnected, reconnecting...');
        setTimeout(connectWebSocket, 2000);
      };
      
      wsRef.current.onerror = (error) => {
        console.error('[TrajectoryView] WebSocket error:', error);
      };
    } catch (e) {
      console.error('[TrajectoryView] Failed to create WebSocket:', e);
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
    if (isComplete) {
      if (!hasAutoCollapsedRef.current) {
        setIsExpanded(false);
        hasAutoCollapsedRef.current = true;
      }
      if (finalTimeRef.current === null) {
        finalTimeRef.current = timer;
      }
      return;
    }
    
    const timerInterval = window.setInterval(() => {
      setTimer((prev) => prev + 1);
    }, 100);

    return () => clearInterval(timerInterval);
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

  const displayTime = isComplete && finalTimeRef.current !== null 
    ? finalTimeRef.current 
    : timer;

  // Combine session events with WebSocket events for real-time display
  const allEvents = useMemo(() => {
    const sessionEvents = session?.events || [];
    // Merge and deduplicate by ID
    const eventMap = new Map<string, TrajectoryEvent>();
    [...sessionEvents, ...wsEvents].forEach(e => eventMap.set(e.id, e));
    return Array.from(eventMap.values()).sort((a, b) => a.timestamp - b.timestamp);
  }, [session?.events, wsEvents]);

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
      if (!filter.showErrors && event.eventType === 'error') {
        return false;
      }
      return true;
    });
  }, [session?.events, filter]);

  const uniqueToolNames = useMemo(() => {
    if (!allEvents.length) return [];
    const tools = new Set<string>();
    allEvents.forEach(e => e.toolName && tools.add(e.toolName));
    return Array.from(tools).sort();
  }, [allEvents]);

  const shimmerGradient = `linear-gradient(110deg, #404040, 35%, ${meta.shimmerColor}, 50%, #404040, 75%, #404040)`;

  const formatTimestamp = (ts: number) => {
    const date = new Date(ts);
    return date.toISOString().split('T')[1].substring(0, 12); // HH:MM:SS.mmm
  };

  const formatDuration = (ms?: number) => {
    if (!ms) return '';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  };

  const renderEvent = (event: TrajectoryEvent, index: number) => {
    const config = EVENT_TYPE_CONFIG[event.eventType];
    const timeStr = formatTimestamp(event.timestamp);
    const durationStr = formatDuration(event.durationMs);
    const isLast = index === filteredEvents.length - 1;

    return (
      <div 
        key={event.id} 
        className={`flex gap-2 ${isLast ? 'border-l-2 border-green-400/50 pl-2' : 'border-l-2 border-transparent pl-2'}`}
        style={{ animationDelay: `${index * 10}ms` }}
      >
        <span className="text-white/30 select-none whitespace-nowrap shrink-0 font-mono text-[10px]">
          [{timeStr}]
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className={config.color}>{config.icon}</span>
            <span className={`text-xs font-medium ${config.color}`}>{config.label}</span>
            {event.toolName && (
              <span className="text-xs text-white/50 font-mono px-1.5 py-0.5 rounded bg-white/5">
                {event.toolName}
              </span>
            )}
            {durationStr && (
              <span className="text-[10px] text-white/40 font-mono ml-auto">
                {durationStr}
              </span>
            )}
          </div>

          {/* Args */}
          {event.args && Object.keys(event.args).length > 0 && (
            <details className="ml-6 mt-1">
              <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-1">
                <span>▸</span> Arguments
              </summary>
              <pre className="mt-1 text-[10px] text-green-300/80 bg-black/50 p-2 rounded overflow-x-auto max-h-40 overflow-y-auto">
                {JSON.stringify(event.args, null, 2)}
              </pre>
            </details>
          )}

          {/* File paths */}
          {event.filePaths && event.filePaths.length > 0 && (
            <div className="ml-6 mt-1 flex flex-wrap gap-1">
              {event.filePaths.map((fp, i) => (
                <span key={i} className="text-[10px] text-cyan-300/80 bg-cyan-500/10 px-1.5 py-0.5 rounded font-mono">
                  📄 {fp}
                </span>
              ))}
            </div>
          )}

          {/* Code executed */}
          {event.code && (
            <details className="ml-6 mt-1">
              <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-1">
                <span>▸</span> Code Executed
              </summary>
              <pre className="mt-1 text-[10px] text-purple-300 bg-black/50 p-2 rounded overflow-x-auto max-h-60 overflow-y-auto">
                {event.code}
              </pre>
            </details>
          )}

          {/* Output */}
          {event.output && (
            <details className="ml-6 mt-1" open>
              <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-1">
                <span>▸</span> Output
              </summary>
              <pre className="mt-1 text-[10px] text-gray-300 bg-black/50 p-2 rounded overflow-x-auto max-h-60 overflow-y-auto">
                {event.output}
              </pre>
            </details>
          )}

          {/* Result summary */}
          {event.result && event.eventType === 'tool_result' && (
            <details className="ml-6 mt-1">
              <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-1">
                <span>▸</span> Result
              </summary>
              <pre className="mt-1 text-[10px] text-green-300/80 bg-black/50 p-2 rounded overflow-x-auto max-h-40 overflow-y-auto">
                {typeof event.result === 'string' ? event.result : JSON.stringify(event.result, null, 2)}
              </pre>
            </details>
          )}

          {/* Error details */}
          {event.eventType === 'error' && event.result && (
            <div className="ml-6 mt-1 p-2 bg-red-500/10 border border-red-500/30 rounded text-red-300 text-[10px]">
              {typeof event.result === 'string' ? event.result : JSON.stringify(event.result, null, 2)}
            </div>
          )}

          {/* Metadata */}
          {event.metadata && Object.keys(event.metadata).length > 0 && (
            <details className="ml-6 mt-1">
              <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-1">
                <span>▸</span> Metadata
              </summary>
              <pre className="mt-1 text-[10px] text-gray-400 bg-black/50 p-2 rounded overflow-x-auto max-h-30 overflow-y-auto">
                {JSON.stringify(event.metadata, null, 2)}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  };

  const summary = session ? {
    totalEvents: session.events.length,
    totalDurationMs: session.events.length > 1 
      ? session.events[session.events.length - 1].timestamp - session.events[0].timestamp
      : 0,
    toolsUsed: uniqueToolNames,
    filesAccessed: session.events.flatMap(e => e.filePaths || []).filter(Boolean),
    codeExecutions: session.events.filter(e => e.eventType === 'code_exec').length,
    searchesPerformed: session.events.filter(e => e.eventType === 'search').length,
    llmCalls: session.events.filter(e => e.eventType === 'llm_call' || e.eventType === 'llm_response').length,
    errors: session.events.filter(e => e.eventType === 'error').length,
    evidenceFound: session.events.filter(e => e.eventType === 'evidence_found').length,
  } : null;

  return (
    <div className="flex flex-col p-3 max-w-xl animate-fade-in-up w-full">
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
            ? `Completed in ${(displayTime / 10).toFixed(1)}s • ${summary?.totalEvents || 0} events`
            : isRecording
              ? `${meta.label} is working...`
              : `${meta.label} ready`}
        </p>
        <span className="text-xs text-muted-foreground ml-auto font-mono flex items-center gap-2">
          {(displayTime / 10).toFixed(1)}s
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
        <style>{`
          @keyframes shimmer {
            0% { background-position: 200% 0; }
            100% { background-position: -200% 0; }
          }
        `}</style>
      </div>

      {isExpanded && (
        <Card className="relative h-[400px] overflow-hidden bg-black/90 dark:bg-black/95 p-0 rounded-xl border border-border/50 shadow-inner animate-in slide-in-from-top-2 flex flex-col">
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
              {/* Filter Controls */}
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  placeholder="Filter events..."
                  value={filter.searchQuery || ''}
                  onChange={(e) => setFilter(prev => ({ ...prev, searchQuery: e.target.value }))}
                  className="bg-black/50 border border-white/10 text-white/80 text-[10px] px-2 py-1 rounded w-40 placeholder-white/30 focus:outline-none focus:border-blue-500/50"
                />
                <select
                  value={filter.eventTypes?.join(',') || ''}
                  onChange={(e) => setFilter(prev => ({ 
                    ...prev, 
                    eventTypes: e.target.value ? e.target.value.split(',') as TrajectoryEventType[] : undefined 
                  }))}
                  className="bg-black/50 border border-white/10 text-white/80 text-[10px] px-2 py-1 rounded placeholder-white/30 focus:outline-none focus:border-blue-500/50"
                >
                  <option value="">All Types</option>
                  {Object.entries(EVENT_TYPE_CONFIG).map(([key, cfg]) => (
                    <option key={key} value={key}>{cfg.icon} {cfg.label}</option>
                  ))}
                </select>
                <select
                  value={filter.toolNames?.join(',') || ''}
                  onChange={(e) => setFilter(prev => ({ 
                    ...prev, 
                    toolNames: e.target.value ? e.target.value.split(',') : undefined 
                  }))}
                  className="bg-black/50 border border-white/10 text-white/80 text-[10px] px-2 py-1 rounded placeholder-white/30 focus:outline-none focus:border-blue-500/50"
                >
                  <option value="">All Tools</option>
                  {uniqueToolNames.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <label className="flex items-center gap-1 text-[10px] text-white/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filter.showOnlyErrors || false}
                    onChange={(e) => setFilter(prev => ({ ...prev, showOnlyErrors: e.target.checked }))}
                    className="w-3 h-3 accent-blue-500"
                  />
                  Errors Only
                </label>
              </div>
            </div>
          </div>

          {/* Summary Bar */}
          {summary && (
            <div className="flex flex-wrap gap-2 px-3 py-1.5 bg-white/5 border-b border-white/5 text-[10px] font-mono">
              <span className="text-white/50">Events:</span>
              <span className="text-green-400">{summary.totalEvents}</span>
              <span className="text-white/50">|</span>
              <span className="text-white/50">Duration:</span>
              <span className="text-cyan-400">{(summary.totalDurationMs / 1000).toFixed(2)}s</span>
              <span className="text-white/50">|</span>
              <span className="text-white/50">Tools:</span>
              <span className="text-blue-400">{summary.toolsUsed.length}</span>
              <span className="text-white/50">|</span>
              <span className="text-white/50">Code:</span>
              <span className="text-purple-400">{summary.codeExecutions}</span>
              <span className="text-white/50">|</span>
              <span className="text-white/50">Search:</span>
              <span className="text-amber-400">{summary.searchesPerformed}</span>
              <span className="text-white/50">|</span>
              <span className="text-white/50">LLM:</span>
              <span className="text-indigo-400">{summary.llmCalls}</span>
              <span className="text-white/50">|</span>
              <span className="text-white/50">Evidence:</span>
              <span className="text-emerald-400">{summary.evidenceFound}</span>
              {summary.errors > 0 && (
                <>
                  <span className="text-white/50">|</span>
                  <span className="text-white/50">Errors:</span>
                  <span className="text-red-400">{summary.errors}</span>
                </>
              )}
            </div>
          )}

          {/* Top fade overlay */}
          <div className="absolute top-[70px] left-0 right-0 bg-gradient-to-b from-black/90 to-transparent z-10 pointer-events-none h-[20px]" />

          {/* Scrolling content */}
          <div
            ref={contentRef}
            className="flex-1 overflow-y-auto p-4 text-green-400 hide-scrollbar"
          >
            <div className="text-xs leading-relaxed whitespace-pre-wrap break-words font-mono opacity-90 flex flex-col gap-1">
              {filteredEvents.length > 0 ? (
                filteredEvents.map((event, i) => renderEvent(event, i))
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
        </Card>
      )}
    </div>
  );
}