"use client";

import { useState, useMemo } from "react";
import type { TrajectoryEvent, TrajectoryEventType } from "../../../types";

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
  notion_search: { icon: "📓", label: "Notion Search", color: "text-purple-400", bgColor: "bg-purple-500/10" },
  notion_page_read: { icon: "📄", label: "Notion Page Read", color: "text-cyan-400", bgColor: "bg-cyan-500/10" },
  notion_tag_filter: { icon: "🏷️", label: "Notion Tag Filter", color: "text-amber-400", bgColor: "bg-amber-500/10" },
  osint_lookup: { icon: "🕵️", label: "OSINT Lookup", color: "text-red-400", bgColor: "bg-red-500/10" },
  sandbox_init: { icon: "🧰", label: "Sandbox Init", color: "text-purple-400", bgColor: "bg-purple-500/10" },
};

interface TrajectoryEventCardProps {
  event: TrajectoryEvent;
  index: number;
  isLast: boolean;
  sessionStartMs?: number;   // for +X.XXs relative timestamps
  totalEvents?: number;      // for "N/T" event counter
  onCopyCode?: (code: string) => void;
  onCopyOutput?: (output: string) => void;
  onViewJson?: (data: any) => void;
}

/** Compact, human-friendly chips rendered from event metadata. */
function buildMetaChips(event: TrajectoryEvent): { icon: string; text: string }[] {
  const chips: { icon: string; text: string }[] = [];
  const m = event.metadata || {};
  const push = (icon: string, value: unknown, prefix = '') => {
    if (value === undefined || value === null || value === '') return;
    const s = typeof value === 'number' ? String(value) : String(value);
    chips.push({ icon, text: prefix + (s.length > 42 ? s.substring(0, 40) + '…' : s) });
  };
  push('🧩', m.stage);
  push('🤖', m.model);
  push('🎯', m.skill);
  if (m.steps !== undefined && m.steps !== null) push('🪜', m.steps, 'steps: ');
  push('🔗', m.chainStep !== undefined ? `chain ${m.chainStep}` : undefined);
  if (m.step !== undefined && m.totalSteps !== undefined) push('📊', `${m.step}/${m.totalSteps}`);
  push('🌐', m.url);
  push('🔍', m.query);
  push('🏷️', m.tagFilter);
  push('📄', m.pageTitle);
  push('🔎', m.tags);
  push('🧪', m.environment);
  push('🖼️', m.imageUrl ? m.imageUrl.split('/').pop() : undefined);
  if (m.width && m.height) push('📐', `${m.width}×${m.height}`);
  const fmtSize = (n: unknown) => {
    if (typeof n !== 'number' || n <= 0) return undefined;
    return n >= 10000 ? `${(n / 1000).toFixed(1)}k chars` : `${n} chars`;
  };
  push('📦', fmtSize(m.resultSizeChars));
  push('📝', fmtSize(m.codeChars));
  push('🧾', fmtSize(m.answerChars));
  if (event.filePaths?.length) push('📁', `${event.filePaths.length} file${event.filePaths.length > 1 ? 's' : ''}`);
  return chips.slice(0, 8);
}

export default function TrajectoryEventCard({ 
  event, 
  index, 
  isLast,
  sessionStartMs,
  totalEvents,
  onCopyCode,
  onCopyOutput,
  onViewJson
}: TrajectoryEventCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showJsonModal, setShowJsonModal] = useState<{ title: string; data: any } | null>(null);
  
  const config = EVENT_TYPE_CONFIG[event.eventType] || { 
    icon: "❓", 
    label: event.eventType, 
    color: "text-white/50", 
    bgColor: "bg-white/5" 
  };
  
  const timeStr = useMemo(() => {
    const date = new Date(event.timestamp);
    return date.toISOString().split('T')[1].substring(0, 12);
  }, [event.timestamp]);
  
  const durationStr = useMemo(() => {
    if (!event.durationMs) return '';
    if (event.durationMs < 1000) return `${event.durationMs}ms`;
    return `${(event.durationMs / 1000).toFixed(2)}s`;
  }, [event.durationMs]);

  // Session-relative time (+0.53s) — much easier to correlate with the timeline
  const relativeStr = useMemo(() => {
    if (sessionStartMs === undefined) return '';
    return `+${((event.timestamp - sessionStartMs) / 1000).toFixed(2)}s`;
  }, [sessionStartMs, event.timestamp]);

  const metaChips = useMemo(() => buildMetaChips(event), [event]);

  const handleCopyCode = () => {
    if (event.code && onCopyCode) {
      onCopyCode(event.code);
    }
  };

  const handleCopyOutput = () => {
    if (event.output && onCopyOutput) {
      onCopyOutput(event.output);
    }
  };

  const handleViewJson = (title: string, data: any) => {
    if (onViewJson) {
      onViewJson({ title, data });
    } else {
      setShowJsonModal({ title, data });
    }
  };

  const renderJsonContent = (data: any, label: string) => (
    <details className="ml-6 mt-1">
      <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-2">
        <span>▸</span> {label}
        <button
          onClick={() => handleViewJson(label, data)}
          className="ml-2 text-[10px] text-white/40 hover:text-white/60 px-1.5 py-0.5 rounded bg-white/5 border border-white/10"
        >
          View JSON
        </button>
        {(typeof data === 'string' ? data : JSON.stringify(data)).length > 100 && (
          <button
            onClick={() => data instanceof Object ? onCopyOutput?.(JSON.stringify(data, null, 2)) : onCopyOutput?.(data)}
            className="text-[10px] text-white/40 hover:text-white/60 px-1.5 py-0.5 rounded bg-white/5 border border-white/10"
          >
            Copy
          </button>
        )}
      </summary>
      <pre className="mt-1 text-[10px] text-green-300/80 bg-black/50 p-2 rounded overflow-x-auto max-h-40 overflow-y-auto">
        {typeof data === 'string' ? data : JSON.stringify(data, null, 2)}
      </pre>
    </details>
  );

  const renderCodeBlock = (code: string, label: string, color: string) => (
    <details className="ml-6 mt-1">
      <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-2">
        <span>▸</span> {label}
        <button
          onClick={handleCopyCode}
          className="ml-2 text-[10px] text-white/40 hover:text-white/60 px-1.5 py-0.5 rounded bg-white/5 border border-white/10"
        >
          Copy
        </button>
      </summary>
      <pre className="mt-1 text-[10px] text-purple-300 bg-black/50 p-2 rounded overflow-x-auto max-h-60 overflow-y-auto">
        {code}
      </pre>
    </details>
  );

  const renderOutputBlock = (output: string) => (
    <details className="ml-6 mt-1" open>
      <summary className="text-xs text-white/40 cursor-pointer hover:text-white/60 flex items-center gap-2">
        <span>▸</span> Output
        <button
          onClick={handleCopyOutput}
          className="ml-2 text-[10px] text-white/40 hover:text-white/60 px-1.5 py-0.5 rounded bg-white/5 border border-white/10"
        >
          Copy
        </button>
      </summary>
      <pre className="mt-1 text-[10px] text-gray-300 bg-black/50 p-2 rounded overflow-x-auto max-h-60 overflow-y-auto">
        {output}
      </pre>
    </details>
  );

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
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className={config.color}>{config.icon}</span>
          <span className={`text-xs font-medium ${config.color}`}>{config.label}</span>
          {event.toolName && (
            <span className="text-xs text-white/50 font-mono px-1.5 py-0.5 rounded bg-white/5">
              {event.toolName}
            </span>
          )}
          {relativeStr && (
            <span className="text-[10px] text-white/35 font-mono" title="Time since first event">
              {relativeStr}
            </span>
          )}
          {totalEvents !== undefined && (
            <span className="text-[10px] text-white/30 font-mono" title="Event number">
              #{index + 1}/{totalEvents}
            </span>
          )}
          {durationStr && (
            <span className="text-[10px] text-amber-300/70 font-mono" title="Duration">
              ⏱ {durationStr}
            </span>
          )}
          {event.depth !== undefined && event.depth > 0 && (
            <span className="text-[10px] text-white/30 font-mono">
              {'└'.repeat(event.depth)}
            </span>
          )}
        </div>

        {/* Metadata chips — quick-glance details without opening raw JSON */}
        {metaChips.length > 0 && (
          <div className="ml-6 mb-1 flex flex-wrap gap-1">
            {metaChips.map((chip, i) => (
              <span
                key={i}
                className="text-[10px] text-white/60 bg-white/5 border border-white/10 px-1.5 py-0.5 rounded font-mono"
                title={chip.text}
              >
                {chip.icon} {chip.text}
              </span>
            ))}
          </div>
        )}

        {/* Args */}
        {event.args && Object.keys(event.args).length > 0 && (
          renderJsonContent(event.args, 'Arguments')
        )}

        {/* File paths */}
        {event.filePaths && event.filePaths.length > 0 && (
          <div className="ml-6 mt-1 flex flex-wrap gap-1">
            {event.filePaths.map((fp: string, i: number) => (
              <span key={i} className="text-[10px] text-cyan-300/80 bg-cyan-500/10 px-1.5 py-0.5 rounded font-mono">
                📄 {fp}
              </span>
            ))}
          </div>
        )}

        {/* Code executed */}
        {event.code && (
          renderCodeBlock(event.code, 'Code Executed', 'text-purple-300')
        )}

        {/* Output */}
        {event.output && (
          renderOutputBlock(event.output)
        )}

        {/* Result summary */}
        {event.result && event.eventType === 'tool_result' && (
          renderJsonContent(event.result, 'Result')
        )}

        {/* Error details */}
        {event.eventType === 'error' && event.result && (
          <div className="ml-6 mt-1 p-2 bg-red-500/10 border border-red-500/30 rounded text-red-300 text-[10px]">
            {typeof event.result === 'string' ? event.result : JSON.stringify(event.result, null, 2)}
          </div>
        )}

        {/* Metadata */}
        {event.metadata && Object.keys(event.metadata).length > 0 && (
          renderJsonContent(event.metadata, 'Metadata')
        )}

        {/* JSON Modal */}
        {showJsonModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80" onClick={() => setShowJsonModal(null)}>
            <div className="bg-gray-900 border border-white/10 rounded-xl p-4 max-w-2xl max-h-[80vh] w-full mx-4 overflow-auto" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-white font-mono text-sm">{showJsonModal.title}</h3>
                <button onClick={() => setShowJsonModal(null)} className="text-white/50 hover:text-white text-xl">×</button>
              </div>
              <pre className="text-[11px] text-green-300 overflow-auto">
                {JSON.stringify(showJsonModal.data, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}