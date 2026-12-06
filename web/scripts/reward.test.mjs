// The reward a Requester picks on the run screen: `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanReward, rewardChip, rewardFromDollars, splitReward } from "../lib/reward.ts";

test("the split matches the backend's: the Scout gets 20% rounded down, the Helper the rest", () => {
  assert.deepEqual(splitReward(2000), { total: 2000, helper: 1600, scout: 400 });
  assert.deepEqual(splitReward(10000), { total: 10000, helper: 8000, scout: 2000 });
  assert.deepEqual(splitReward(2555), { total: 2555, helper: 2044, scout: 511 }); // the iOS app's $25.55 example
  assert.deepEqual(splitReward(101), { total: 101, helper: 81, scout: 20 });
});

test("typed dollars become cents, inside $1 to $1,000", () => {
  assert.equal(rewardFromDollars("75"), 7500);
  assert.equal(rewardFromDollars("$1,000.00"), 100000);
  assert.equal(rewardFromDollars("75.5"), 7550);
  assert.equal(rewardFromDollars("0.50"), null);
  assert.equal(rewardFromDollars("1000.01"), null);
  assert.equal(rewardFromDollars("ten"), null);
  assert.equal(rewardFromDollars("7.555"), null);
});

test("a request body's reward is taken only as whole cents in bounds", () => {
  assert.equal(cleanReward(5000), 5000);
  for (const bad of [0, 99, 100001, 50.5, "5000", null, undefined, true]) assert.equal(cleanReward(bad), null);
});

test("chips read like money", () => {
  assert.equal(rewardChip(2000), "$20");
  assert.equal(rewardChip(100000), "$1,000");
  assert.equal(rewardChip(7550), "$75.50");
});
