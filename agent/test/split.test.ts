import assert from "node:assert/strict";
import { test } from "node:test";
import { majorToCents, splitCents } from "../src/money.js";

test("20 dollars splits into 1600 helper cents and 400 scout cents", () => {
  const total = majorToCents(20);
  assert.equal(total, 2000);
  const split = splitCents(total);
  assert.deepEqual(split, { helper_cents: 1600, scout_cents: 400 });
  assert.equal(split.helper_cents + split.scout_cents, total);
});

test("split uses integer cents and gives leftover cents to the helper", () => {
  assert.deepEqual(splitCents(0), { helper_cents: 0, scout_cents: 0 });
  assert.deepEqual(splitCents(1), { helper_cents: 1, scout_cents: 0 });
  assert.deepEqual(splitCents(5), { helper_cents: 4, scout_cents: 1 });
  assert.equal(majorToCents(19.99), 1999);
  const odd = splitCents(1999);
  assert.equal(odd.helper_cents + odd.scout_cents, 1999);
});

test("split rejects values that are not non-negative integers", () => {
  assert.throws(() => splitCents(-1), /non-negative integer/);
  assert.throws(() => splitCents(1.5), /non-negative integer/);
  assert.throws(() => majorToCents(-20), /non-negative/);
  assert.throws(() => majorToCents(Number.NaN), /non-negative/);
});
