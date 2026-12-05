"use client";

/**
 * The agent speaks one short line at each hop. The line goes to the server, which holds the ElevenLabs key
 * and answers with audio, or with 204 when there is no key, and then the browser's own voice says the same line.
 * Speaking never blocks the run: every call here returns at once and any failure is silent.
 */

import { quietIn } from "@/lib/sound";

export interface Voice {
  say(line: string, quest?: string): void;
  stop(): void;
  /** True while a line is being fetched or spoken (or waiting for a tone to finish). */
  readonly speaking: boolean;
  /** Muted here means the agent does not speak. Whether tones play is the sound mode's call. */
  setMuted(muted: boolean): void;
  readonly muted: boolean;
}

export function createVoice(initiallyMuted: boolean): Voice {
  let muted = initiallyMuted;
  let turn = 0;
  let speaking = false;
  let pending: { line: string; quest?: string } | null = null;
  let audio: HTMLAudioElement | null = null;
  let url = "";
  let guard: ReturnType<typeof setTimeout> | undefined;
  // After the server answers 204 once, stop asking it for the rest of the page's life.
  let serverVoice = true;

  function release() {
    clearTimeout(guard);
    audio = null;
    if (url) URL.revokeObjectURL(url);
    url = "";
  }

  function silence() {
    turn += 1;
    speaking = false;
    pending = null;
    audio?.pause();
    release();
    try { window.speechSynthesis?.cancel(); } catch { /* no synthesis here */ }
  }

  // A line is never cut off by the next hop. At most one newer line waits, and it replaces any older one waiting.
  function next(mine: number) {
    if (mine !== turn) return;
    speaking = false;
    release();
    const waiting = pending;
    pending = null;
    if (waiting && !muted) start(waiting.line, waiting.quest);
  }

  function browserSay(line: string, mine: number) {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return next(mine);
      const utterance = new SpeechSynthesisUtterance(line);
      utterance.rate = 1.02;
      utterance.onend = () => next(mine);
      utterance.onerror = () => next(mine);
      synth.speak(utterance);
    } catch {
      next(mine);
    }
  }

  async function serverSay(line: string, quest: string | undefined, mine: number): Promise<boolean> {
    try {
      const response = await fetch("/api/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: line, quest }),
        signal: AbortSignal.timeout(9000),
      });
      if (response.status !== 200) {
        serverVoice = false;
        return false;
      }
      const blob = await response.blob();
      if (mine !== turn || muted) return true;
      url = URL.createObjectURL(blob);
      const element = new Audio(url);
      audio = element;
      element.onended = () => next(mine);
      element.onerror = () => next(mine);
      await element.play();
      return true;
    } catch {
      return false;
    }
  }

  function start(line: string, quest?: string) {
    // Automated browsers (tests, screenshots) stay silent: macOS speech synthesis ignores --mute-audio.
    if (typeof navigator !== "undefined" && navigator.webdriver) return;
    const mine = turn;
    speaking = true;
    // Whatever happens to the voice, the next line is not held more than this long.
    guard = setTimeout(() => next(mine), 12000);
    const go = () => {
      if (mine !== turn || muted) return;
      if (!serverVoice) return browserSay(line, mine);
      void serverSay(line, quest, mine).then((spoke) => {
        if (!spoke && mine === turn && !muted) browserSay(line, mine);
      });
    };
    // A tone still ringing finishes first: the line and the cue never overlap.
    const wait = quietIn();
    if (wait > 0) setTimeout(go, wait + 30);
    else go();
  }

  return {
    get muted() { return muted; },
    get speaking() { return speaking; },
    setMuted(value) {
      muted = value;
      if (value) silence();
    },
    stop: silence,
    say(line, quest) {
      // Automated browsers stay silent: speechSynthesis on macOS ignores --mute-audio and would read the run aloud.
      if (typeof navigator !== "undefined" && navigator.webdriver) return;
      if (muted || !line) return;
      if (speaking) pending = { line, quest };
      else start(line, quest);
    },
  };
}

const first = (name: string) => name.split(/\s+/)[0] ?? name;

/** The lines. One short sentence per hop, built only from what the run has already found. */
export const lines = {
  noMatch: () => "Nobody one away yet.",
  understood: () => "Got it. Looking through your network.",
  scout: (scout: string) => `${first(scout)} is your way in.`,
  helper: (helper: string, scout: string) => `${first(helper)} is in ${first(scout)}’s network.`,
  invited: (helper: string) => `Asking ${first(helper)} now.`,
  accepted: (helper: string) => `${first(helper)} said yes.`,
  done: () => "Done. The reward is split.",
};
