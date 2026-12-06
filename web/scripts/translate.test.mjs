// Unit tests for the Django event translator: `npm test` (node --test, no browser, no backend).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranslator } from "../lib/django/translate.ts";

const facts = { requester: "Rayan", split: { total_cents: 2000, helper_cents: 1600, scout_cents: 400, currency: "CAD" } };
let nextId = 0;
const ev = (type, data = {}, more = {}) => ({ id: ++nextId, type, data, ...more });
const run = (events, translator = createTranslator(facts)) => ({ translator, frames: events.flatMap((event) => translator.push(event)) });
const stages = (frames) => frames.map((frame) => (frame.event === "end" ? `end:${frame.data.status}` : frame.data.stage));
const find = (frames, stage) => frames.find((frame) => frame.data.stage === stage);

const untilAccepted = () => [
  ev("scout_picked", { scout: { display_name: "Adarsh" } }),
  ev("route_vouched", { helper: { display_name: "Runbo Li", title: "CEO", company: "Magic Hour" }, helper_choice: "SUGGESTED" }),
  ev("invite_sent", { channel: "COPY" }),
  ev("route_accepted", { helper: { display_name: "Runbo Li" } }),
  ev("quest_accepted", {}),
  ev("quest_checked_in", { method: "QR" }),
];
const allocated = (extra = {}) => ev("reward_allocated", { cash: true, currency: "CAD", total_cents: 2000, helper_cents: 1600, scout_cents: 400, withheld: [], ...extra });

test("the Helper is named from the Scout's vouch on", () => {
  const { frames } = run(untilAccepted().slice(0, 2));
  assert.equal(find(frames, "helpers").data.evidence.chosen.name, "Runbo Li");
  assert.equal(find(frames, "helpers").data.evidence.chosen.role, "CEO");
  assert.equal(find(frames, "helpers").data.evidence.chosen.reason, "CEO at Magic Hour");
});

test("a scout reveal carries the real ranking and a photo file, not a ranking tally", () => {
  const { frames } = run([
    ev("scout_picked", {
      reason: "2 contact(s) match the ask.",
      scout: { display_name: "Adarsh", photo_url: "https://cdn.example/adarsh.jpg" },
      ranked: [
        { display_name: "Adarsh", reason: "2 contact(s) match the ask." },
        { display_name: "Jimmy", reason: "Knows the room.", photo_url: "https://demo.example/people/jimmy.jpg?size=2" },
      ],
    }),
  ]);
  const evidence = find(frames, "scouts").data.evidence;
  assert.equal(evidence.chosen.reason, "A friend who agreed to make introductions.");
  assert.equal(evidence.chosen.photo, undefined);
  assert.deepEqual(evidence.ranked, [{ name: "Jimmy", reason: "Knows the room.", photo: "jimmy.jpg" }]);
});

test("the Scout's words travel with the invite, and a stand-in is not marked as the Scout", () => {
  const human = run([ev("scout_picked", { scout: { display_name: "Adarsh" } }), ev("route_vouched", { helper: { display_name: "Runbo Li", title: "CEO" } }), ev("invite_sent", { channel: "COPY", vouch: "I know Runbo Li. I can make this intro." })]);
  assert.equal(find(human.frames, "invite").data.evidence.vouch, "I know Runbo Li. I can make this intro.");
  assert.equal(find(human.frames, "invite").data.evidence.vouch_by, "scout");
  const longLine = "a".repeat(280);
  const long = run([ev("invite_sent", { channel: "COPY", vouch: longLine })]);
  assert.equal(find(long.frames, "invite").data.evidence.vouch, longLine);
  const stand = run([ev("invite_sent", { channel: "COPY", stand_in: true, vouch: "Happy to introduce them." })]);
  assert.equal(find(stand.frames, "invite").data.evidence.vouch_by, undefined);
});

test("suggested Helpers light up beside the one who was picked, with no contact details", () => {
  const { frames } = run([
    ev("scout_picked", { scout: { display_name: "Adarsh" } }),
    ev("route_vouched", {
      helper: { display_name: "Runbo Li", title: "CEO", company: "Magic Hour" },
      ranked: [
        { display_name: "Runbo Li", title: "CEO", company: "Magic Hour" },
        { display_name: "Nitya", title: "Videographer" },
        { display_name: "hidden", email: "secret@example.com" },
      ],
    }),
  ]);
  const ranked = find(frames, "helpers").data.evidence.ranked;
  assert.deepEqual(ranked, [{ name: "Nitya", role: "Videographer" }, { name: "hidden" }]);
  assert.equal(JSON.stringify(ranked).includes("secret@example.com"), false);
});

test("a log from before names were sent still reads as 'Helper'", () => {
  const { frames } = run([ev("scout_picked", { scout: { display_name: "Adarsh" } }), ev("route_vouched", { helper: { title: "CEO" } })]);
  assert.equal(find(frames, "helpers").data.evidence.chosen.name, "Helper");
});

test("a changed pick renames the Helper without stepping the screen back", () => {
  const events = untilAccepted().slice(0, 2);
  events.push(ev("route_vouched", { helper: { display_name: "Priya Shah", title: "Founder" }, changed: true }));
  events.push(ev("quest_completed"), allocated(), ev("outcome_summary", {}, { summary: "Done." }));
  const { frames } = run(events);
  assert.equal(stages(frames).filter((stage) => stage === "helpers").length, 1);
  assert.equal(find(frames, "reward").data.evidence.helper_name, "Priya Shah");
});

test("a completed run carries the real split, the closing sentence, then ends", () => {
  const { frames, translator } = run([...untilAccepted(), ev("quest_completed"), allocated(), ev("outcome_summary", {}, { summary: "Rayan asked and both confirmed." })]);
  assert.deepEqual(stages(frames), ["scouts", "helpers", "invite", "accept", "checkin", "reward", "summary", "end:COMPLETED"]);
  const reward = find(frames, "reward").data.evidence;
  assert.deepEqual([reward.total_cents, reward.helper_cents, reward.scout_cents, reward.simulated], [2000, 1600, 400, true]);
  assert.equal(find(frames, "summary").data.summary, "Rayan asked and both confirmed.");
  assert.equal(translator.finished, true);
  assert.deepEqual(frames.map((frame) => frame.id), frames.map((_, index) => index + 1)); // stable, gapless frame numbers
});

test("a share an AI stand-in answered for is shown as not given", () => {
  const { frames } = run([...untilAccepted(), ev("quest_completed"), allocated({ withheld: ["SCOUT"], charged_cents: 1600 })]);
  const reward = find(frames, "reward").data.evidence;
  assert.deepEqual([reward.total_cents, reward.helper_cents, reward.scout_cents], [1600, 1600, 0]);
  assert.deepEqual(reward.withheld, ["SCOUT"]);
});

test("a free quest splits nothing", () => {
  const free = createTranslator({ requester: "Rayan", split: { total_cents: 0, helper_cents: 0, scout_cents: 0, currency: "CAD" } });
  const { frames } = run([...untilAccepted(), ev("quest_completed"), ev("reward_allocated", { cash: false }), ev("outcome_summary", {}, { summary: "Done." })], free);
  assert.equal(find(frames, "reward").data.evidence.total_cents, 0);
  assert.equal(stages(frames).at(-1), "end:COMPLETED");
});

test("with a card hold the run waits for Stripe and then shows the test ids", () => {
  const events = [ev("payment_authorized", { intent: "pi_test_123" }), ...untilAccepted(), ev("quest_completed"), allocated(), ev("outcome_summary", {}, { summary: "Done." })];
  const { frames, translator } = run(events);
  assert.equal(translator.finished, false); // the charge and Transfers are still to come
  const late = [ev("payment_captured", { intent: "pi_test_123" }), ev("reward_transferred", { role: "HELPER", transfer: "tr_test_1" }), ev("reward_transferred", { role: "SCOUT", transfer: "tr_test_2" })];
  const more = late.flatMap((event) => translator.push(event)).concat(translator.end());
  assert.deepEqual(stages(more), ["payment", "end:COMPLETED"]);
  assert.deepEqual(more[0].data.evidence, { mode: "test", payment_intent: "pi_test_123", helper_transfer: "tr_test_1", scout_transfer: "tr_test_2" });
  assert.deepEqual(stages(frames).slice(-2), ["reward", "summary"]);
});

test("with a card hold, shares waiting for Stripe to be connected don't keep the run open", () => {
  const events = [ev("payment_authorized", { intent: "pi_test_123" }), ...untilAccepted(), ev("quest_completed"), allocated(), ev("outcome_summary", {}, { summary: "Done." })];
  const { translator } = run(events);
  const late = [ev("payment_captured", { intent: "pi_test_123" }), ev("reward_unclaimed", { role: "HELPER" })];
  assert.deepEqual(stages(late.flatMap((event) => translator.push(event))), []); // the Scout's share is still open
  const last = translator.push(ev("reward_transferred", { role: "SCOUT", transfer: "tr_test_2" }));
  assert.deepEqual(stages(last), ["payment", "end:COMPLETED"]);
  assert.deepEqual(last[0].data.evidence, { mode: "test", payment_intent: "pi_test_123", helper_transfer: "", scout_transfer: "tr_test_2" });
});

test("with a card hold that is released (no share earned), the run ends without a payment frame", () => {
  const events = [ev("payment_authorized", { intent: "pi_test_123" }), ...untilAccepted(), ev("quest_completed"), allocated({ withheld: ["HELPER", "SCOUT"] }), ev("outcome_summary", {}, { summary: "Done." })];
  const { translator } = run(events);
  assert.equal(translator.finished, false);
  assert.deepEqual(stages(translator.push(ev("payment_released"))), ["end:COMPLETED"]);
});

test("a second Scout after a decline is named from then on and the screen is told", () => {
  const picked = (name) => ev("scout_picked", { scout: { display_name: name } });
  const { frames, translator } = run([ev("quest_created"), ev("quest_scouting"), picked("Adarsh")]);
  assert.deepEqual(stages(frames), ["scouts"]);
  const next = [ev("route_declined"), picked("Jimmy"), picked("Jimmy")].flatMap((event) => translator.push(event));
  assert.deepEqual(stages(next), ["reroute"]); // once, and no second "scouts" step
  assert.deepEqual(next[0].data.evidence, { scout: "Jimmy" });
  const rest = [...untilAccepted().slice(1), ev("quest_completed"), allocated(), ev("outcome_summary", {}, { summary: "Done." })].flatMap((event) => translator.push(event));
  assert.equal(find(rest, "reward").data.evidence.scout_name, "Jimmy");
});

test("Django's end closes a completed run even if the split or the summary never came", () => {
  const { frames, translator } = run([...untilAccepted(), ev("quest_completed")]);
  assert.equal(stages(frames).includes("reward"), false);
  assert.deepEqual(stages(translator.end()), ["reward", "end:COMPLETED"]);
  assert.deepEqual(translator.end(), []); // once
});

test("a stand-in's yes waits for its words and carries the AI mark", () => {
  const events = untilAccepted().slice(0, 3);
  events.push(ev("quest_accepted", { stand_in: true }), ev("stand_in_reply", { action: "accept" }, { summary: "AI stand-in for the Helper: AI stand-in: happy to help." }));
  const { frames } = run(events);
  const accept = find(frames, "accept");
  assert.equal(accept.data.evidence.actor, "model");
  assert.equal(accept.data.summary, "Happy to help.");
});

test("cancel and expiry stop the run", () => {
  assert.deepEqual(stages(run([ev("scout_picked", {}), ev("quest_cancelled")]).frames).slice(-2), ["cancel", "end:CANCELLED"]);
  assert.deepEqual(stages(run([ev("scout_picked", {}), ev("quest_expired")]).frames).slice(-2), ["expire", "end:EXPIRED"]);
});
