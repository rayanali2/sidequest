import { hash } from "./people.ts";

/**
 * Every person has a note. The ten notes are C major pentatonic over two octaves (C D E G A, C4 up to A5),
 * so any three of them, in any order or all at once, are consonant: there is no minor second or tritone in the set.
 */
export const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0] as const;

/** The same name always gives the same note. */
export function noteFor(name: string): number {
  return scale[hash(name) % scale.length];
}
