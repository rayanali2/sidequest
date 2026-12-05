"use client";

/**
 * Five cues the room can hear: tick, lock, resolve, yes, split. Oscillators and gain envelopes only, no files.
 *
 * Three of them carry the people in the route. Each person has one note (lib/chord.ts, C major pentatonic, so any
 * of them sound well together): `lock` plays that person's note over its low knock, `yes` plays the requester's,
 * the Scout's and the Helper's in route order and then all three together, `split` plays the Scout's then the
 * Helper's an octave up. Every note is panned toward the side of the screen its face is on. Without names, or where
 * the browser cannot pan, those cues play as the plain fixed ones.
 *
 * Nothing sounds before the first key press or tap. The AudioContext is made inside that gesture, so the browser
 * never warns about autoplay, and until then `play` does nothing. Every cue goes through one gain and a compressor,
 * so even all five at once stay under the clip point on laptop speakers.
 *
 * One mode covers both sound and voice (the toggle in the masthead):
 *   tones  the cues play and the agent stays quiet (the default, so it never talks over the presenter)
 *   voice  the cues play and the agent speaks too; a tone and a spoken line never overlap
 *   off    nothing at all
 */

import { yesRoute } from "@/lib/motion";
import { noteFor } from "./chord.ts";

export type SoundMode = "tones" | "voice" | "off";
export type Cue = "tick" | "lock" | "resolve" | "yes" | "split";

/** A person in a cue: whose note it is, and where their face is on the screen, from -1 (left) to 1 (right). */
export interface Person {
  name: string;
  pan?: number;
}

const storageKey = "oneaway.sound";
const legacyKey = "oneaway.muted";

export function readMode(): SoundMode {
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored === "tones" || stored === "voice" || stored === "off") return stored;
    // The old toggle only muted the voice; whoever muted it wants quiet.
    if (window.localStorage.getItem(legacyKey) === "1") return "off";
  } catch { /* private window: the default holds */ }
  return "tones";
}

export function writeMode(mode: SoundMode) {
  try {
    window.localStorage.setItem(storageKey, mode);
  } catch { /* the choice lasts for this page only */ }
}

export const nextMode: Record<SoundMode, SoundMode> = { tones: "voice", voice: "off", off: "tones" };

/** The farthest ahead of the last tick another may sound: at most six a second. */
const tickGap = 170;

let mode: SoundMode = "tones";
let context: AudioContext | null = null;
let master: GainNode | null = null;
let armed = false;
let lastTick = 0;
/** When the tone now sounding ends, in performance.now() time. */
let busyUntil = 0;
let speaking: () => boolean = () => false;

type Webkit = typeof globalThis & { webkitAudioContext?: typeof AudioContext };

function unlock() {
  if (context) {
    void context.resume().catch(() => undefined);
    return;
  }
  try {
    const Context = window.AudioContext ?? (window as Webkit).webkitAudioContext;
    if (!Context) return;
    context = new Context();
    // Headroom: the cues add up to well under 1 on their own, and the limiter below catches the rest.
    master = context.createGain();
    master.gain.value = 0.5;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 12;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;
    master.connect(limiter).connect(context.destination);
    void context.resume().catch(() => undefined);
  } catch {
    context = null;
    master = null;
  }
}

/** Listen for the first key press or tap, and make the audio context inside it. Returns the way to stop listening. */
export function armSound(): () => void {
  if (armed || typeof window === "undefined") return () => undefined;
  armed = true;
  const events = ["pointerdown", "keydown", "touchend"] as const;
  const stop = () => events.forEach((name) => window.removeEventListener(name, unlock, true));
  const once = () => { unlock(); if (context) stop(); };
  events.forEach((name) => window.addEventListener(name, once, true));
  return () => { stop(); armed = false; };
}

export function setSoundMode(next: SoundMode) {
  mode = next;
  writeMode(next);
}

export function soundMode(): SoundMode {
  return mode;
}

/** The voice tells the tones when a line is being spoken, so a cue never sounds over it. */
export function holdWhileSpeaking(isSpeaking: () => boolean) {
  speaking = isSpeaking;
}

/** Milliseconds until the tone now sounding has ended. The voice waits this long before it starts a line. */
export function quietIn(): number {
  return Math.max(0, busyUntil - performance.now());
}

function canPan() {
  return Boolean(context && typeof context.createStereoPanner === "function");
}

function tone(at: number, hz: number, length: number, peak: number, shape: OscillatorType = "sine", glideTo?: number, pan?: number) {
  if (!context || !master) return;
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  oscillator.type = shape;
  oscillator.frequency.setValueAtTime(hz, at);
  if (glideTo) oscillator.frequency.exponentialRampToValueAtTime(glideTo, at + length);
  // A short ramp up and an exponential fall: no click at either end.
  envelope.gain.setValueAtTime(0.0001, at);
  envelope.gain.exponentialRampToValueAtTime(peak, at + Math.min(0.012, length / 4));
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
  oscillator.connect(envelope);
  if (pan !== undefined && canPan()) {
    const panner = context.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    envelope.connect(panner).connect(master);
  } else envelope.connect(master);
  oscillator.start(at);
  oscillator.stop(at + length + 0.02);
}

interface CueSpec {
  length: number;
  play(at: number): void;
  /** The same cue, sung by the people in the route. Used only when every name is given and the browser can pan. */
  sing?(at: number, people: Person[]): void;
  /** How many people `sing` needs. */
  needs?: number;
}

const cues: Record<Cue, CueSpec> = {
  // A fingertip on glass.
  tick: { length: 0.04, play: (at) => tone(at, 2100, 0.03, 0.05) },
  // The route catching: a low knock and a bright note on top. With a name, the note is that person's.
  lock: {
    length: 0.34,
    play(at) {
      tone(at, 150, 0.2, 0.3, "sine", 70);
      tone(at, 659, 0.3, 0.12, "triangle");
      tone(at + 0.07, 988, 0.24, 0.07, "sine");
    },
    needs: 1,
    sing(at, [who]) {
      const hz = noteFor(who.name);
      tone(at, 150, 0.2, 0.3, "sine", 70);
      tone(at, hz, 0.3, 0.12, "triangle", undefined, who.pan);
      tone(at + 0.07, hz * 2, 0.24, 0.07, "sine", undefined, who.pan);
    },
  },
  // The field settles on a short list: two notes rising.
  resolve: {
    length: 0.34,
    play(at) {
      tone(at, 440, 0.2, 0.1, "triangle");
      tone(at + 0.09, 587, 0.26, 0.1, "triangle");
    },
  },
  // The yes: a major chord opening upward, one note for each place it passes: the Helper, the Scout, the requester, the headline.
  yes: {
    length: yesRoute.travel + yesRoute.headline + 0.5,
    play(at) {
      const when = [0, yesRoute.travel * yesRoute.scout, yesRoute.travel, yesRoute.travel + yesRoute.headline];
      [523.25, 659.25, 783.99, 1046.5].forEach((hz, index) => {
        tone(at + when[index], hz, 0.62 - index * 0.04, 0.13, "triangle");
        tone(at + when[index], hz * 2, 0.4, 0.03, "sine");
      });
    },
    // The yes goes back down the route, so Helper, Scout and requester sound in the order it passes them, each from their own side,
    // and then all three sound as one with the headline. `people` is the requester, the Scout, the Helper.
    needs: 3,
    sing(at, people) {
      const [you, scout, helper] = people;
      const when = [yesRoute.travel, yesRoute.travel * yesRoute.scout, 0];
      [you, scout, helper].forEach((who, index) => {
        const hz = noteFor(who.name);
        tone(at + when[index], hz, 0.45, 0.13, "triangle", undefined, who.pan);
        tone(at + when[index], hz * 2, 0.3, 0.03, "sine", undefined, who.pan);
      });
      people.forEach((who) => {
        const hz = noteFor(who.name);
        tone(at + yesRoute.travel + yesRoute.headline, hz, 0.62, 0.068, "triangle", undefined, who.pan);
        tone(at + yesRoute.travel + yesRoute.headline, hz * 2, 0.4, 0.015, "sine", undefined, who.pan);
      });
    },
  },
  // Two coins landing.
  split: {
    length: 0.5,
    play(at) {
      tone(at, 1318.5, 0.22, 0.1, "sine");
      tone(at + 0.11, 1760, 0.32, 0.09, "sine");
      tone(at + 0.11, 880, 0.2, 0.04, "triangle");
    },
    // The Scout's coin, then the Helper's an octave up.
    needs: 2,
    sing(at, [scout, helper]) {
      const hz = noteFor(helper.name);
      tone(at, noteFor(scout.name), 0.22, 0.1, "sine", undefined, scout.pan);
      tone(at + 0.11, hz * 2, 0.32, 0.09, "sine", undefined, helper.pan);
      tone(at + 0.11, hz, 0.2, 0.04, "triangle", undefined, helper.pan);
    },
  },
};

export function play(cue: Cue, people?: Person[]) {
  if (mode === "off" || !context || !master || context.state !== "running") return;
  // A spoken line wins: the cue is dropped, never queued behind it.
  if (speaking()) return;
  const now = performance.now();
  if (cue === "tick") {
    if (now - lastTick < tickGap || now < busyUntil) return;
    lastTick = now;
  }
  const spec = cues[cue];
  const at = context.currentTime + 0.01;
  // A cue sings only with every name it needs and a browser that can pan; otherwise it is the fixed cue.
  const names = spec.sing && people && spec.needs !== undefined && people.length >= spec.needs && people.slice(0, spec.needs).every((who) => who.name) && canPan();
  if (names && spec.sing && people) spec.sing(at, people.slice(0, spec.needs));
  else spec.play(at);
  if (cue !== "tick") busyUntil = Math.max(busyUntil, now + spec.length * 1000);
}
