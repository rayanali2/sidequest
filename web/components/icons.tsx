const base = { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export function ArrowUpRight() {
  return <svg {...base}><path d="M4.5 11.5l7-7M5.5 4.5h6v6" /></svg>;
}

export function ArrowRight() {
  return <svg {...base}><path d="M2.5 8h11M9.5 4l4 4-4 4" /></svg>;
}

export function ArrowLeft() {
  return <svg {...base}><path d="M13.5 8h-11M6.5 4l-4 4 4 4" /></svg>;
}

export function Check() {
  return <svg {...base}><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>;
}

export function Copy() {
  return <svg {...base}><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" /><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" /></svg>;
}

export function Redo() {
  return <svg {...base}><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" /></svg>;
}

/** The big screen at the back of the room. */
export function Screen() {
  return <svg {...base}><rect x="1.75" y="2.75" width="12.5" height="8" rx="1.4" /><path d="M5.5 13.5h5M8 10.75v2.75" /></svg>;
}

/** The Helper's phone. */
export function Phone() {
  return <svg {...base}><rect x="4.25" y="1.75" width="7.5" height="12.5" rx="1.8" /><path d="M7.25 11.9h1.5" /></svg>;
}

export function Mic() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </svg>
  );
}

export function Go() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

/** One hop: a point, an arc, a ring. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg className="brand-mark" viewBox="0 0 26 26" width={size} height={size} fill="none" aria-hidden="true">
      <path d="M6.2 19.8C6.2 11.4 11.4 6.2 17.2 6.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="6.2" cy="19.8" r="2.6" fill="currentColor" />
      <circle cx="19.8" cy="6.2" r="3.1" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}
