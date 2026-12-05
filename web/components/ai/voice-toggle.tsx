"use client";

import { nextMode, type SoundMode } from "@/lib/sound";

const labels: Record<SoundMode, string> = {
  tones: "Sound on. Tap to let the agent speak too.",
  voice: "Sound and voice on. Tap to mute everything.",
  off: "Muted. Tap to turn sound on.",
};

/** One quiet button, three states: tones, tones and the agent’s voice, nothing. */
export function VoiceToggle({ mode, onChange }: { mode: SoundMode; onChange(mode: SoundMode): void }) {
  return (
    <button className="voice-toggle" type="button" data-mode={mode} aria-pressed={mode !== "off"} aria-label={labels[mode]} title={labels[mode]} onClick={() => onChange(nextMode[mode])}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" />
        {mode === "off" && <path d="M16 9.5l5 5M21 9.5l-5 5" />}
        {mode === "tones" && <path d="M15.5 9a4 4 0 0 1 0 6" />}
        {mode === "voice" && <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
      </svg>
    </button>
  );
}
