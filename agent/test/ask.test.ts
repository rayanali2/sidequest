import assert from "node:assert/strict";
import { test } from "node:test";
import { maxRewardCents, parseAsk, wordsToNumber } from "../src/ask.js";

test("a plain typed ask passes through untouched, with nothing invented", () => {
  const parsed = parseAsk("I want an intro to a CEO");
  assert.equal(parsed.text, "I want an intro to a CEO");
  assert.equal(parsed.reward_cents, null);
  assert.equal(parsed.time, null);
  assert.equal(parsed.place, null);
  assert.equal(parsed.spoken, false);
});

test("filler, openers and a trailing please are dropped from a spoken ask", () => {
  const parsed = parseAsk("um, so like, I need an intro to a CEO, please");
  assert.equal(parsed.text, "I need an intro to a CEO");
  assert.equal(parsed.spoken, true);
});

test("a stumble written twice is read once", () => {
  assert.equal(parseAsk("I I want an an intro to a CEO").text, "I want an intro to a CEO");
});

test("polite lead-ins are dropped but the request stays", () => {
  assert.equal(parseAsk("Hey, could you find me someone who does 3D printing").text, "Find me someone who does 3D printing");
  assert.equal(parseAsk("okay so I'm looking for a camera operator thanks").text, "I'm looking for a camera operator");
});

test("a dollar sign reward is read and removed from the ask", () => {
  const parsed = parseAsk("I need an intro to a CEO, I'll pay $30");
  assert.equal(parsed.reward_cents, 3000);
  assert.equal(parsed.text, "I need an intro to a CEO");
});

test("rewards in numbers with a unit, with cents, and in spoken words", () => {
  assert.equal(parseAsk("intro to a CEO for 25 bucks").reward_cents, 2500);
  assert.equal(parseAsk("intro to a CEO, reward $12.50").reward_cents, 1250);
  assert.equal(parseAsk("intro to a CEO for twenty five dollars").reward_cents, 2500);
  assert.equal(parseAsk("I'll pay a hundred and fifty bucks for an intro to a CEO").reward_cents, 15000);
  assert.equal(parseAsk("intro to a CEO, pay them fifty").reward_cents, 5000);
  assert.equal(parseAsk("intro to a CEO for 40 CAD").reward_cents, 4000);
});

test("no reward stated is null, so the caller applies its default and says so", () => {
  assert.equal(parseAsk("need a camera operator on Saturday").reward_cents, null);
});

test("a number that is not money is not a reward", () => {
  assert.equal(parseAsk("I need a 3D printer for 2 hours").reward_cents, null);
  assert.equal(parseAsk("a team of 5 people at 7pm").reward_cents, null);
});

test("an absurd reward is treated as a mishearing", () => {
  assert.equal(parseAsk("intro to a CEO for $9999").reward_cents, null);
  assert.equal(parseAsk("intro to a CEO for $1000").reward_cents, maxRewardCents);
});

test("time phrases", () => {
  assert.equal(parseAsk("I need a camera operator tomorrow evening").time, "tomorrow evening");
  assert.equal(parseAsk("intro to a CEO this week").time, "this week");
  assert.equal(parseAsk("a photographer on Saturday at 2pm").time, "saturday at 2pm");
  assert.equal(parseAsk("need a plumber tonight").time, "tonight");
  assert.equal(parseAsk("someone who can help in two hours").time, "in two hours");
  assert.equal(parseAsk("I need this done by Friday").time, "by friday");
  assert.equal(parseAsk("need help ASAP").time, "asap");
  assert.equal(parseAsk("meet next week about robotics").time, "next week");
  assert.equal(parseAsk("intro to a CEO").time, null);
});

test("a place is read only when it is capitalised, and a day after it is not part of it", () => {
  assert.equal(parseAsk("a camera operator in Toronto").place, "Toronto");
  assert.equal(parseAsk("need a plumber near King West Saturday").place, "King West");
  assert.equal(parseAsk("a camera operator in toronto").place, null);
  assert.equal(parseAsk("I'm in a hurry").place, null);
});

test("a full dictated sentence comes out as the fields a quest needs", () => {
  const parsed = parseAsk("Um, so I need, like, an intro to a CEO in Toronto tomorrow afternoon, I'll pay thirty dollars, thanks");
  assert.equal(parsed.text, "I need an intro to a CEO in Toronto tomorrow afternoon");
  assert.equal(parsed.reward_cents, 3000);
  assert.equal(parsed.time, "tomorrow afternoon");
  assert.equal(parsed.place, "Toronto");
  assert.equal(parsed.spoken, true);
});

test("an ask that is only filler falls back to the raw words instead of nothing", () => {
  const parsed = parseAsk("um uh");
  assert.ok(parsed.text.length > 0);
});

test("word numbers", () => {
  assert.equal(wordsToNumber("twenty five"), 25);
  assert.equal(wordsToNumber("a hundred"), 100);
  assert.equal(wordsToNumber("two hundred and ten"), 210);
  assert.equal(wordsToNumber("forty-two"), 42);
  assert.equal(wordsToNumber("banana"), null);
});
