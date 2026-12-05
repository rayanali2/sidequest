"use client";

import { useEffect } from "react";
import { Glyph } from "@/components/ai/marks";
import { formatMs } from "@/components/ai/marks";
import { type LoopCell, loopCells, loopTotals } from "@/lib/loop";
import type { Act, QuestEvent } from "@/lib/quest";

const glyphFor: Record<string, Act["id"]> = {
  understand: "understand",
  "rank-scout": "rank",
  "pick-scout": "summary",
  "rank-helper": "rank",
  lookup: "lookup",
  draft: "draft",
  channel: "channel",
  send: "channel",
  accept: "summary",
  checkin: "summary",
  split: "rank",
  summary: "understand",
};

/** Three arcs: plan, act, observe. A finished cell has all three; the one working holds on act. */
function Ring({ state }: { state: LoopCell["state"] }) {
  const arc = (from: number) => {
    const a = (from - 90) * (Math.PI / 180);
    const b = (from + 100 - 90) * (Math.PI / 180);
    const r = 15;
    return `M${20 + r * Math.cos(a)} ${20 + r * Math.sin(a)}A${r} ${r} 0 0 1 ${20 + r * Math.cos(b)} ${20 + r * Math.sin(b)}`;
  };
  const lit = state === "done" ? [true, true, true] : state === "active" ? [true, false, false] : [false, false, false];
  return (
    <svg className="loop-ring" viewBox="0 0 40 40" aria-hidden="true">
      {[0, 120, 240].map((from, index) => (
        <path key={from} d={arc(from)} data-lit={lit[index]} data-act={state === "active" && index === 1} />
      ))}
    </svg>
  );
}

function Cell({ cell, index }: { cell: LoopCell; index: number }) {
  const model = cell.tool === "model" || cell.tool === "web";
  return (
    <li className="loop-cell" data-state={cell.state} data-tool={cell.tool} data-parallel={cell.parallel ? "true" : undefined}>
      <span className="loop-index">{String(index + 1).padStart(2, "0")}</span>
      <span className="loop-glyph">
        <Ring state={cell.state} />
        <Glyph id={glyphFor[cell.key] ?? "rank"} />
      </span>
      <span className="loop-label">{cell.label}</span>
      <span className="loop-by">{cell.by}{cell.model && cell.model.toLowerCase() !== cell.by.toLowerCase() && <> · {cell.model}</>}</span>
      <span className="loop-meter">
        {cell.state === "done" && model && cell.live && cell.ms !== null && <b>{formatMs(cell.ms)}</b>}
        {cell.state === "done" && model && cell.live !== null && <i data-live={cell.live}>{cell.live ? "live" : "recorded"}</i>}
        {cell.state === "active" && <i data-live="wait">working</i>}
        {cell.state === "done" && !model && cell.result && <em>{cell.result}</em>}
      </span>
    </li>
  );
}

/** The agent's loop as a diagram that lights up with the run. No log text: a label, who did it, how long, live or recorded. */
export function LoopDiagram({ events }: { events: QuestEvent[] }) {
  const cells = loopCells(events);
  const totals = loopTotals(events);
  return (
    <div className="loop">
      <header className="loop-head">
        <p className="loop-title">Under the hood</p>
        <p className="loop-legend" aria-hidden="true"><span>plan</span><span>act</span><span>observe</span></p>
        <dl className="loop-totals">
          <div><dd>{totals.calls}</dd><dt>AI calls</dt></div>
          <div><dd>{totals.thinkingMs ? formatMs(totals.thinkingMs) : "0s"}</dd><dt>live thinking</dt></div>
          <div><dd>{totals.recorded}</dd><dt>recorded</dt></div>
        </dl>
      </header>
      <ol className="loop-grid" aria-label="The agent's loop">
        {cells.map((cell, index) => <Cell key={cell.key} cell={cell} index={index} />)}
      </ol>
    </div>
  );
}

/** Press L anywhere that is not a text box to open or close the view. */
export function useLoopKey(toggle: () => void) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.toLowerCase() !== "l") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      toggle();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);
}

export function LoopToggle({ open, onClick }: { open: boolean; onClick(): void }) {
  return (
    <button className="loop-toggle" type="button" aria-pressed={open} aria-label={open ? "Close the agent loop view" : "Show the agent loop"} title="The agent loop (L)" onClick={onClick}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 12a8 8 0 0 1-13.7 5.6M4 12A8 8 0 0 1 17.7 6.4M17.7 3v3.4h-3.4M6.3 21v-3.4h3.4" />
      </svg>
    </button>
  );
}

/** The diagram laid over a screen. Escape or the same key closes it. */
export function LoopOverlay({ events, open, onClose }: { events: QuestEvent[]; open: boolean; onClose(): void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="loop-overlay" role="dialog" aria-label="The agent loop" onClick={onClose}>
      <div onClick={(event) => event.stopPropagation()}><LoopDiagram events={events} /></div>
    </div>
  );
}
