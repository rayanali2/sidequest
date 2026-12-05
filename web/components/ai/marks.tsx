import type { Act } from "@/lib/quest";

const base = { viewBox: "0 0 16 16", width: 15, height: 15, fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const paths: Record<Act["id"], React.ReactNode> = {
  understand: <path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.6 1.6M10.4 10.4L12 12M12 4l-1.6 1.6M5.6 10.4L4 12" />,
  rank: <path d="M3 13V8M8 13V3M13 13V6" />,
  lookup: <path d="M7 12.2A5.2 5.2 0 1 1 7 1.8a5.2 5.2 0 0 1 0 10.4zM10.8 10.8L14 14" />,
  draft: <path d="M2.5 13.5l.7-3L11 2.7a1.4 1.4 0 0 1 2 2L5.5 12.5l-3 1zM9.6 4.2l2 2" />,
  channel: <path d="M14 2L7 9M14 2l-4.5 12-2.5-5L2 6.5 14 2z" />,
  summary: <path d="M3 8.5l3 3 7-7" />,
};

export function Glyph({ id }: { id: Act["id"] }) {
  return <svg {...base}>{paths[id]}</svg>;
}

const names: Record<Act["id"], string> = {
  understand: "Understood the ask",
  rank: "Ranked the people",
  lookup: "Looked them up on the web",
  draft: "Drafted the message",
  channel: "Chose the channel",
  summary: "Wrote the outcome",
};

const tools: Record<string, string> = { openrouter: "OpenRouter", grok: "Grok" };

export function actTitle(act: Act) {
  const tool = tools[act.tool] ?? act.tool;
  const how = act.live ? `${tool}${act.model ? ` · ${act.model}` : ""} · ${formatMs(act.ms)}` : `${tool || "Recorded"} · recorded answer`;
  return `${names[act.id]} — ${how}`;
}

export function formatMs(ms: number) {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}
