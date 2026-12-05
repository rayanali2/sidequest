// The public origin a QR may carry: `npm test` (node --test, no browser).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePublicOrigin } from "../lib/public-origin.ts";

test("an http(s) address becomes its origin", () => {
  assert.equal(parsePublicOrigin("https://abc-def.trycloudflare.com"), "https://abc-def.trycloudflare.com");
  assert.equal(parsePublicOrigin("  https://abc-def.trycloudflare.com/  "), "https://abc-def.trycloudflare.com");
  assert.equal(parsePublicOrigin("http://192.168.1.20:3000/helper?x=1"), "http://192.168.1.20:3000");
});

test("anything else counts as unset, so a typo never puts a dead address on a code", () => {
  for (const value of [undefined, null, "", "   ", "oneaway.example", "ftp://example.com", "javascript:alert(1)", "https://user:pw@example.com", 42]) {
    assert.equal(parsePublicOrigin(value), "", String(value));
  }
});
