"use client";

/** One quiet button: the agent speaks at each hop, and this mutes it. */
export function VoiceToggle({ muted, onChange }: { muted: boolean; onChange(muted: boolean): void }) {
  return (
    <button className="voice-toggle" type="button" aria-pressed={!muted} aria-label={muted ? "Turn the agent’s voice on" : "Mute the agent’s voice"} onClick={() => onChange(!muted)}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" />
        {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
      </svg>
    </button>
  );
}
