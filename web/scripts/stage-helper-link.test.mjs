import { test } from "node:test";
import { strict as assert } from "node:assert";
import { stageHelperPath } from "../lib/stage-helper-link.ts";

const token = "a".repeat(32);
const origins = ["https://demo.example", "http://localhost:3000"];

test("the Scout's Helper link is the URL the stage QR encodes", () => {
  assert.equal(stageHelperPath(`https://demo.example/h/${token}`, origins), `https://demo.example/h/${token}`);
  assert.equal(stageHelperPath("https://demo.example/h/abc_DEF-123", origins), "https://demo.example/h/abc_DEF-123");
});

test("stage rejects unrelated origins, routes, and modified links", () => {
  for (const url of [`https://other.example/h/${token}`, `https://demo.example/s/${token}`, `https://demo.example/h/${token}?x=1`, `https://demo.example/h/${token}#x`, "not a URL"]) {
    assert.equal(stageHelperPath(url, origins), "");
  }
});
