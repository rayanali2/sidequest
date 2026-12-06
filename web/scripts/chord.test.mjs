// A person's note: `npm test` (node --test, no browser).
import assert from "node:assert/strict";
import { test } from "node:test";
import { noteFor, scale } from "../lib/chord.ts";

const names = ["Rayan", "Rythm Panchal", "Runbo Li", "Jack", "Jay", "Nitya", "Wajeeh", "", "A", "Ünïcode Nàme"];

test("a name always maps to the same note", () => {
  for (const name of names) assert.equal(noteFor(name), noteFor(name), name);
  // Pinned, so a change to the hash or the scale is a visible decision, not a silent one.
  assert.deepEqual(names.slice(0, 3).map(noteFor), [scale[2], scale[0], scale[4]]);
});

test("only notes of C major pentatonic are used, in two octaves", () => {
  const pentatonic = [0, 2, 4, 7, 9];
  assert.equal(scale.length, 10);
  scale.forEach((hz, index) => {
    const semitones = Math.round(12 * Math.log2(hz / 261.63));
    assert.ok(pentatonic.includes(semitones % 12), `${hz} Hz is semitone ${semitones}`);
    assert.equal(Math.floor(semitones / 12), Math.floor(index / 5), `${hz} Hz is in the wrong octave`);
  });
  for (let i = 0; i < 2000; i++) assert.ok(scale.includes(noteFor(`person ${i}`)));
});

test("no two notes of the set are a semitone or a tritone apart, so no chord of them is dissonant", () => {
  for (const a of scale) for (const b of scale) {
    const interval = Math.round(12 * Math.log2(Math.max(a, b) / Math.min(a, b))) % 12;
    assert.ok(interval !== 1 && interval !== 6 && interval !== 11, `${a} and ${b}`);
  }
});

test("names spread over the whole scale", () => {
  const seen = new Set();
  for (let i = 0; i < 400; i++) seen.add(noteFor(`person ${i}`));
  assert.equal(seen.size, scale.length);
});
