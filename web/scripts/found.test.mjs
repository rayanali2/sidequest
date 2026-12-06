// What a live lookup may show the room: `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { foundFact } from "../lib/found.ts";

const live = [{ id: "lookup", live: true }];
const ok = { summary: "Sofia Reyes is the co-founder and CEO of Northwind Labs. She previously worked at Meta.", source_url: "https://www.northwindlabs.example/about" };

test("a live lookup gives its first sentence and the real host", () => {
  assert.deepEqual(foundFact(ok, live), { text: "Sofia Reyes is the co-founder and CEO of Northwind Labs.", host: "northwindlabs.example" });
});

test("a recorded or failed lookup shows nothing", () => {
  assert.equal(foundFact(ok, [{ id: "lookup", live: false }]), null);
  assert.equal(foundFact(ok, []), null);
  assert.equal(foundFact({ summary: "", source_url: "" }, live), null);
});

test("no real source, no line", () => {
  assert.equal(foundFact({ ...ok, source_url: "" }, live), null);
  assert.equal(foundFact({ ...ok, source_url: "javascript:alert(1)" }, live), null);
  assert.equal(foundFact({ ...ok, source_url: "https://localhost/x" }, live), null);
});

test("a long sentence is cut to 90 characters or fewer", () => {
  const long = { ...ok, summary: "Sofia Reyes leads a company that builds video tools for creators across many different platforms and markets worldwide." };
  const found = foundFact(long, live);
  assert.ok(found && found.text.length <= 90 && found.text.endsWith("…"), found?.text);
});

test("never an email address, a phone number or a link", () => {
  for (const summary of ["Reach him at sofia@northwindlabs.example for details.", "Call +1 (415) 555-0134 to reach the office.", "See https://northwindlabs.example/about for more."]) {
    assert.equal(foundFact({ ...ok, summary }, live), null, summary);
  }
});
