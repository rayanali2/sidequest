const base = { viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export function ArrowUpRight() {
  return <svg {...base}><path d="M4.5 11.5l7-7M5.5 4.5h6v6" /></svg>;
}

export function Redo() {
  return <svg {...base}><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" /></svg>;
}
