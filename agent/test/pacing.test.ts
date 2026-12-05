import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

// The pacing module lives with the web app (pure, no imports); load it by path so the agent's tsc rootDir is untouched.
interface Pacing {
  holdMs(input: { kind: string; sinceShown: number; phoneYes: boolean }): number;
  isPhoneYes(event: { kind: string; by?: string }): boolean;
  prefetch<T>(source: AsyncIterable<T>, isYes: (event: T) => boolean): AsyncIterable<T> & { readonly yes: Promise<void>; readonly yesArrived: boolean };
  minDraft: number; minGap: number; minSearch: number; yesGap: number;
}
const pacing = (await import(pathToFileURL(new URL("../../web/lib/pacing.ts", import.meta.url).pathname).href)) as Pacing;
const { holdMs, isPhoneYes, minDraft, minGap, minSearch, prefetch, yesGap } = pacing;

test("simulated pacing keeps the full holds", () => {
  assert.equal(holdMs({ kind: "scouts_ranked", sinceShown: 0, phoneYes: false }), minSearch);
  assert.equal(holdMs({ kind: "helper_accepted", sinceShown: 1000, phoneYes: false }), minDraft - 1000);
  assert.equal(holdMs({ kind: "ask_sent", sinceShown: 100, phoneYes: false }), minGap - 100);
  assert.equal(holdMs({ kind: "reward_split", sinceShown: 9999, phoneYes: false }), 0);
});

test("a real yes shrinks every hold to the short gap, so the PIN lands in about 3 s", () => {
  for (const kind of ["scouts_ranked", "helpers_ranked", "ask_sent", "helper_accepted"]) {
    assert.equal(holdMs({ kind, sinceShown: 0, phoneYes: true }), yesGap);
  }
  // Worst case from a quick run: two ranked reveals and the invite still queued, plus one cut-short reveal.
  const worst = 3 * yesGap + 1000;
  assert.ok(worst <= 3000);
});

test("only a phone's acceptance counts as a real yes", () => {
  assert.equal(isPhoneYes({ kind: "helper_accepted", by: "phone" }), true);
  assert.equal(isPhoneYes({ kind: "helper_accepted", by: "demo" }), false);
  assert.equal(isPhoneYes({ kind: "ask_sent" }), false);
});

test("prefetch notices the yes while the screen is still busy, and keeps order", async () => {
  async function* source() {
    yield { kind: "ask_sent" };
    await new Promise((r) => setTimeout(r, 5));
    yield { kind: "helper_accepted", by: "phone" };
    yield { kind: "check_in_confirmed" };
  }
  const feed = prefetch(source(), isPhoneYes);
  assert.equal(feed.yesArrived, false);
  await Promise.race([feed.yes, new Promise((_r, rej) => setTimeout(() => rej(new Error("yes never noticed")), 1000))]);
  assert.equal(feed.yesArrived, true); // noticed before anything was consumed
  const seen: string[] = [];
  for await (const event of feed) seen.push(event.kind);
  assert.deepEqual(seen, ["ask_sent", "helper_accepted", "check_in_confirmed"]);
});

test("prefetch passes a source failure on after the events before it", async () => {
  async function* source() {
    yield { kind: "ask_sent" };
    throw new Error("stream dropped");
  }
  const seen: string[] = [];
  await assert.rejects(async () => { for await (const e of prefetch(source(), isPhoneYes)) seen.push(e.kind); }, /stream dropped/);
  assert.deepEqual(seen, ["ask_sent"]);
});
