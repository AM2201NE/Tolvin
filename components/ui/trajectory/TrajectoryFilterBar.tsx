"use client";

import { useMemo } from "react";
import type { TrajectoryEvent, TrajectoryEventType, TrajectoryFilter } from "../../../types";

const EVENT_TYPE_CONFIG: Record<TrajectoryEventType, { 
  icon: string; 
  label: string; 
}> = {
  tool_call: { icon: "⚙️", label: "Tool Call" },
  tool_result: { icon: "✅", label: "Tool Result" },
  file_read: { icon: "📖", label: "File Read" },
  file_write: { icon: "📝", label: "File Write" },
  code_exec: { icon: "💻", label: "Code Exec" },
  search: { icon: "🔍", label: "Search" },
  web_fetch: { icon: "🌐", label: "Web Fetch" },
  llm_call: { icon: "🧠", label: "LLM Call" },
  llm_response: { icon: "💬", label: "LLM Response" },
  evidence_found: { icon: "📚", label: "Evidence" },
  thinking: { icon: "💭", label: "Thinking" },
  error: { icon: "❌", label: "Error" },
  checkpoint: { icon: "📍", label: "Checkpoint" },
  llm_stream_start: { icon: "🧠", label: "LLM Stream Start" },
  llm_stream_chunk: { icon: "💬", label: "LLM Stream Chunk" },
  llm_stream_end: { icon: "✅", label: "LLM Stream End" },
  sandbox_start: { icon: "🚀", label: "Sandbox Start" },
  sandbox_end: { icon: "🏁", label: "Sandbox End" },
  citation_created: { icon: "📎", label: "Citation Created" },
  image_fetched: { icon: "🖼️", label: "Image Fetched" },
  notion_search: { icon: "📓", label: "Notion Search" },
  notion_page_read: { icon: "📄", label: "Notion Page Read" },
  notion_tag_filter: { icon: "🏷️", label: "Notion Tag Filter" },
  osint_lookup: { icon: "🕵️", label: "OSINT Lookup" },
  sandbox_init: { icon: "🧰", label: "Sandbox Init" },
};

interface TrajectoryFilterBarProps {
  filter: TrajectoryFilter;
  onFilterChange: (filter: TrajectoryFilter) => void;
  allEvents: TrajectoryEvent[];
  className?: string;
}

export default function TrajectoryFilterBar({ 
  filter, 
  onFilterChange, 
  allEvents,
  className = ""
}: TrajectoryFilterBarProps) {
  const uniqueToolNames = useMemo(() => {
    if (!allEvents.length) return [];
    const tools = new Set<string>();
    allEvents.forEach(e => e.toolName && tools.add(e.toolName));
    return Array.from(tools).sort();
  }, [allEvents]);

  const uniqueEventTypes = useMemo(() => {
    if (!allEvents.length) return [];
    const types = new Set<TrajectoryEventType>();
    allEvents.forEach(e => types.add(e.eventType));
    return Array.from(types).sort();
  }, [allEvents]);

  const handleSearchChange = (value: string) => {
    onFilterChange({ ...filter, searchQuery: value || undefined });
  };

  const handleEventTypesChange = (value: string) => {
    const types = value ? value.split(',') as TrajectoryEventType[] : undefined;
    onFilterChange({ ...filter, eventTypes: types });
  };

  const handleToolNamesChange = (value: string) => {
    const tools = value ? value.split(',') : undefined;
    onFilterChange({ ...filter, toolNames: tools });
  };

  const handleErrorsOnlyChange = (checked: boolean) => {
    onFilterChange({ ...filter, showOnlyErrors: checked });
  };

  const handleShowErrorsChange = (checked: boolean) => {
    onFilterChange({ ...filter, showErrors: checked });
  };

  const handleClearFilters = () => {
    onFilterChange({});
  };

  const hasActiveFilters = filter.searchQuery || 
    (filter.eventTypes && filter.eventTypes.length > 0) || 
    (filter.toolNames && filter.toolNames.length > 0) ||
    filter.showOnlyErrors ||
    filter.showErrors === false;

  return (
    <div className={`flex flex-wrap items-center gap-2 px-3 py-1.5 bg-white/5 border-b border-white/5 text-[10px] font-mono ${className}`}>
      {/* Search */}
      <div className="relative flex-1 min-w-[150px]">
        <input
          type="text"
          placeholder="Filter events... (search in tool, args, result, code, output)"
          value={filter.searchQuery || ''}
          onChange={(e) => handleSearchChange(e.target.value)}
          className="w-full bg-black/50 border border-white/10 text-white/80 text-[10px] px-2 py-1 rounded placeholder-white/30 focus:outline-none focus:border-blue-500/50"
        />
      </div>

      {/* Event Type Filter */}
      <div className="relative min-w-[140px]">
        <select
          value={filter.eventTypes?.join(',') || ''}
          onChange={(e) => handleEventTypesChange(e.target.value)}
          className="w-full bg-black/50 border border-white/10 text-white/80 text-[10px] px-2 py-1 rounded placeholder-white/30 focus:outline-none focus:border-blue-500/50 appearance-none"
        >
          <option value="">All Types</option>
          {uniqueEventTypes.map(key => {
            const cfg = EVENT_TYPE_CONFIG[key];
            return (
              <option key={key} value={key}>
                {cfg.icon} {cfg.label}
              </option>
            );
          })}
        </select>
      </div>

      {/* Tool Name Filter */}
      <div className="relative min-w-[140px]">
        <select
          value={filter.toolNames?.join(',') || ''}
          onChange={(e) => handleToolNamesChange(e.target.value)}
          className="w-full bg-black/50 border border-white/10 text-white/80 text-[10px] px-2 py-1 rounded placeholder-white/30 focus:outline-none focus:border-blue-500/50 appearance-none"
        >
          <option value="">All Tools</option>
          {uniqueToolNames.map(t => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>

      {/* Errors Only Checkbox */}
      <label className="flex items-center gap-1 text-[10px] text-white/50 cursor-pointer">
        <input
          type="checkbox"
          checked={filter.showOnlyErrors || false}
          onChange={(e) => handleErrorsOnlyChange(e.target.checked)}
          className="w-3 h-3 accent-blue-500"
        />
        Errors Only
      </label>

      {/* Show Errors Checkbox */}
      <label className="flex items-center gap-1 text-[10px] text-white/50 cursor-pointer">
        <input
          type="checkbox"
          checked={filter.showErrors !== false}
          onChange={(e) => handleShowErrorsChange(e.target.checked)}
          className="w-3 h-3 accent-blue-500"
        />
        Show Errors
      </label>

      {/* Clear Filters */}
      {hasActiveFilters && (
        <button
          onClick={handleClearFilters}
          className="text-[10px] text-white/50 hover:text-white/70 px-2 py-1 rounded bg-white/5 border border-white/10 transition-colors"
        >
          Clear Filters
        </button>
      )}

      {/* Active Filter Indicators */}
      {hasActiveFilters && (
        <div className="flex items-center gap-1 ml-auto">
          <span className="text-white/40">Active:</span>
          {filter.searchQuery && (
            <span className="bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded text-[9px]">
              🔍 "{filter.searchQuery}"
            </span>
          )}
          {filter.eventTypes && filter.eventTypes.length > 0 && (
            <span className="bg-purple-500/20 text-purple-400 px-1.5 py-0.5 rounded text-[9px]">
              {filter.eventTypes.length} type(s)
            </span>
          )}
          {filter.toolNames && filter.toolNames.length > 0 && (
            <span className="bg-cyan-500/20 text-cyan-400 px-1.5 py-0.5 rounded text-[9px]">
              {filter.toolNames.length} tool(s)
            </span>
          )}
          {filter.showOnlyErrors && (
            <span className="bg-red-500/20 text-red-400 px-1.5 py-0.5 rounded text-[9px]">
              Errors Only
            </span>
          )}
          {filter.showErrors === false && (
            <span className="bg-gray-500/20 text-gray-400 px-1.5 py-0.5 rounded text-[9px]">
              Hide Errors
            </span>
          )}
        </div>
      )}
    </div>
  );
}