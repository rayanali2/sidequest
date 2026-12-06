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
