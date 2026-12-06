import { test } from "node:test";
import { strict as assert } from "node:assert";
import { liveHelperLink } from "../../scripts/live-helper-link.mjs";

test("the stage accepts only Helper links from its web origin", () => {
  const origin = "https://demo.example";
  assert.equal(liveHelperLink("https://demo.example/h/abc_DEF-123", origin), "https://demo.example/h/abc_DEF-123");
  for (const text of ["", "https://other.example/h/abc", "https://demo.example/s/abc", "https://demo.example/h/abc?x=y", "javascript:alert(1)"]) {
    assert.equal(liveHelperLink(text, origin), null);
  }
});

test("the judge demo accepts only Scout links from its web origin", async () => {
  const { liveScoutLink } = await import("../../scripts/live-helper-link.mjs");
  const origin = "https://demo.example";
  assert.equal(liveScoutLink("  https://demo.example/s/abc_DEF-123\n", origin), "https://demo.example/s/abc_DEF-123");
  for (const text of ["", "https://other.example/s/abc", "https://demo.example/h/abc", "https://demo.example/s/abc#x", "Send Adarsh their link"]) {
    assert.equal(liveScoutLink(text, origin), null);
  }
});
