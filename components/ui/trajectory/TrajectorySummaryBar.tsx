"use client";

import { useMemo } from "react";
import type { TrajectoryEvent, TrajectorySession } from "../../../types";

interface TrajectorySummaryBarProps {
  session: TrajectorySession | null;
  allEvents: TrajectoryEvent[];
  className?: string;
  /**
   * Live elapsed time (ms) from the parent's shared timer. When provided, the
   * Duration shown here is exactly this value, so the summary bar always matches
   * the "is working..." header timer and keeps ticking while the AI works.
   */
  elapsedMsOverride?: number;
}

export default function TrajectorySummaryBar({ 
  session, 
  allEvents,
  className = "",
  elapsedMsOverride,
}: TrajectorySummaryBarProps) {
  const summary = useMemo(() => {
    if (!session && !allEvents.length) return null;
    
    const events = session?.events || allEvents;
    if (!events.length) return null;
    
    const totalEvents = events.length;
    const totalDurationMs = events.length > 1 
      ? events[events.length - 1].timestamp - events[0].timestamp
      : 0;
    
    const toolsUsed = new Set<string>();
    events.forEach((e: TrajectoryEvent) => e.toolName && toolsUsed.add(e.toolName));
    
    const filesAccessed = events.flatMap((e: TrajectoryEvent) => e.filePaths || []).filter(Boolean);
    const uniqueFiles = new Set(filesAccessed);
    
    const codeExecutions = events.filter((e: TrajectoryEvent) => e.eventType === 'code_exec').length;
    const searchesPerformed = events.filter((e: TrajectoryEvent) => e.eventType === 'search').length;
    const llmCalls = events.filter((e: TrajectoryEvent) => e.eventType === 'llm_call' || e.eventType === 'llm_response' || e.eventType === 'llm_stream_start' || e.eventType === 'llm_stream_chunk' || e.eventType === 'llm_stream_end').length;
    const errors = events.filter((e: TrajectoryEvent) => e.eventType === 'error').length;
    const evidenceFound = events.filter((e: TrajectoryEvent) => e.eventType === 'evidence_found').length;
    const fileReads = events.filter((e: TrajectoryEvent) => e.eventType === 'file_read').length;
    const fileWrites = events.filter((e: TrajectoryEvent) => e.eventType === 'file_write').length;
    const webFetches = events.filter((e: TrajectoryEvent) => e.eventType === 'web_fetch').length;
    const sandboxOps = events.filter((e: TrajectoryEvent) => e.eventType === 'sandbox_start' || e.eventType === 'sandbox_end').length;
    const citationsCreated = events.filter((e: TrajectoryEvent) => e.eventType === 'citation_created').length;
    const imagesFetched = events.filter((e: TrajectoryEvent) => e.eventType === 'image_fetched').length;
    const notionOps = events.filter((e: TrajectoryEvent) => e.eventType === 'notion_search' || e.eventType === 'notion_page_read' || e.eventType === 'notion_tag_filter').length;
    const thinkingSteps = events.filter((e: TrajectoryEvent) => e.eventType === 'thinking').length;
    const checkpoints = events.filter((e: TrajectoryEvent) => e.eventType === 'checkpoint').length;
    const timed = events.filter((e: TrajectoryEvent) => e.durationMs);
    const avgEventMs = timed.length ? Math.round(timed.reduce((s, e) => s + (e.durationMs || 0), 0) / timed.length) : 0;
    const payloadChars = events.reduce((s, e) => s + (typeof e.metadata?.resultSizeChars === 'number' ? e.metadata.resultSizeChars : 0), 0);
    
    return {
      totalEvents,
      totalDurationMs,
      toolsUsed: Array.from(toolsUsed),
      filesAccessed: Array.from(uniqueFiles),
      codeExecutions,
      searchesPerformed,
      llmCalls,
      errors,
      evidenceFound,
      fileReads,
      fileWrites,
      webFetches,
      sandboxOps,
      citationsCreated,
      imagesFetched,
      notionOps,
      thinkingSteps,
      checkpoints,
      avgEventMs,
      payloadChars,
    };
  }, [session, allEvents]);

  if (!summary) return null;

  const liveDurationMs = elapsedMsOverride ?? summary.totalDurationMs;
  const eventsPerSec = liveDurationMs > 0 ? (summary.totalEvents / (liveDurationMs / 1000)) : 0;

  return (
    <div className={`flex flex-wrap gap-2 px-3 py-1.5 bg-white/5 border-b border-white/5 text-[10px] font-mono ${className}`}>
      <span className="text-white/50">Events:</span>
      <span className="text-green-400">{summary.totalEvents}</span>
      <span className="text-white/50">|</span>
      <span className="text-white/50">Duration:</span>
      <span className="text-cyan-400">{(liveDurationMs / 1000).toFixed(2)}s</span>
      <span className="text-white/50">|</span>
      <span className="text-white/50">Rate:</span>
      <span className="text-lime-400">{eventsPerSec.toFixed(1)}/s</span>
      {summary.avgEventMs > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">⌀ event:</span>
          <span className="text-violet-400">{summary.avgEventMs}ms</span>
        </>
      )}
      {summary.payloadChars > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">Payload:</span>
          <span className="text-yellow-400">{summary.payloadChars >= 1000 ? (summary.payloadChars / 1000).toFixed(1) + 'k' : summary.payloadChars} chars</span>
        </>
      )}
      <span className="text-white/50">|</span>
      <span className="text-white/50">Tools:</span>
      <span className="text-blue-400">{summary.toolsUsed.length}</span>
      <span className="text-white/50">|</span>
      <span className="text-white/50">Files:</span>
      <span className="text-cyan-400">{summary.filesAccessed.length}</span>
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
      <span className="text-white/50">|</span>
      <span className="text-white/50">Reads:</span>
      <span className="text-cyan-400">{summary.fileReads}</span>
      <span className="text-white/50">|</span>
      <span className="text-white/50">Writes:</span>
      <span className="text-orange-400">{summary.fileWrites}</span>
      <span className="text-white/50">|</span>
      <span className="text-white/50">Web:</span>
      <span className="text-pink-400">{summary.webFetches}</span>
      <span className="text-white/50">|</span>
      <span className="text-white/50">Sandbox:</span>
      <span className="text-purple-400">{summary.sandboxOps}</span>
      {summary.citationsCreated > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">Citations:</span>
          <span className="text-amber-400">{summary.citationsCreated}</span>
        </>
      )}
      {summary.imagesFetched > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">Images:</span>
          <span className="text-pink-400">{summary.imagesFetched}</span>
        </>
      )}
      {summary.notionOps > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">Notion:</span>
          <span className="text-purple-400">{summary.notionOps}</span>
        </>
      )}
      {summary.thinkingSteps > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">Thinking:</span>
          <span className="text-gray-400">{summary.thinkingSteps}</span>
        </>
      )}
      {summary.checkpoints > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">Checkpoints:</span>
          <span className="text-yellow-400">{summary.checkpoints}</span>
        </>
      )}
      {summary.errors > 0 && (
        <>
          <span className="text-white/50">|</span>
          <span className="text-white/50">Errors:</span>
          <span className="text-red-400">{summary.errors}</span>
        </>
      )}
    </div>
  );
}