import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createQuest, listEvents, listLedger, openDatabase, patchQuest, transition } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { signInvite } from "../src/invite.js";
import { acceptByToken } from "../src/stages/accept.js";
import { checkIn } from "../src/stages/checkin.js";
import { createPayment, paymentFor, settleTransfers, type StripeFetch } from "../src/stripe.js";

const secret = "stripe-secret";
const KEY = "sk_test_unit_fake_key";

function setup(overrides: Record<string, unknown> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-stripe-"));
  const env = loadEnv({ demoLogPath: path.join(dir, "demo.log"), stripeSecretKey: KEY, ...overrides });
  const db = openDatabase(path.join(dir, "s.sqlite"));
  const now = 1_700_000_000_000;
  const quest = createQuest(db, { text: "t", place: "p", time: "t", reward_cents: 2000, currency: "CAD", dry_run: false }, now);
  return { db, env, questId: quest.id, now };
}

function complete(db: ReturnType<typeof openDatabase>, questId: string, now: number) {
  transition(db, questId, "SCOUTING", now);
  const token = signInvite(secret, questId, now + 60_000);
  patchQuest(db, questId, { invite_token: token, invite_expires_at: now + 60_000, pin: "424242" }, now);
  transition(db, questId, "NOMINATED", now);
  assert.equal(acceptByToken(db, token, secret, now).ok, true);
  assert.equal(checkIn(db, questId, "424242", now + 1).ok, true);
}

function mockStripe() {
  const calls: { url: string; body: URLSearchParams; headers: Record<string, string> }[] = [];
  const fetchFn: StripeFetch = async (url, init) => {
    const body = new URLSearchParams(String(init.body));
    calls.push({ url, body, headers: init.headers as Record<string, string> });
    const json = url.endsWith("/payment_intents")
      ? { id: "pi_test_123", status: "succeeded", latest_charge: "ch_test_9" }
      : url.endsWith("/accounts")
        ? { id: `acct_${body.get("metadata[oneaway_party]")}` }
        : { id: `tr_${body.get("destination")}` };
    return new Response(JSON.stringify(json), { status: 200 });
  };
  return { calls, fetchFn };
}

const readLog = (env: { demoLogPath: string }) => readFileSync(env.demoLogPath, "utf8");

test("test key: PaymentIntent is created and confirmed in CAD, the split lands on the ledger and completion event", async () => {
  const { db, env, questId, now } = setup();
  const { calls, fetchFn: base } = mockStripe();
  // Connect off for this one: only the charge happens and the split is a ledger row against it.
  const fetchFn: StripeFetch = async (url, init) =>
    url.endsWith("/accounts") ? new Response(JSON.stringify({ error: { message: "no connect" } }), { status: 403 }) : base(url, init);
  assert.equal(await createPayment(db, env, questId, fetchFn), "pi_test_123");
  const pis = () => calls.filter((c) => c.url.endsWith("/payment_intents")).length;
  assert.equal(pis(), 1);
  const pi = calls[0];
  assert.equal(pi.body.get("amount"), "2000");
  assert.equal(pi.body.get("currency"), "cad");
  assert.equal(pi.body.get("payment_method"), "pm_card_bypassPending");
  assert.equal(pi.body.get("confirm"), "true");
  assert.equal(pi.headers.Authorization, `Bearer ${KEY}`);
  // Idempotent: a second call does not hit Stripe again.
  assert.equal(await createPayment(db, env, questId, fetchFn), "pi_test_123");
  assert.equal(pis(), 1);

  complete(db, questId, now);
  await settleTransfers(db, env, questId, fetchFn); // no connected accounts: ledger only
  assert.equal(calls.filter((c) => c.url.endsWith("/transfers")).length, 0);
  const ledger = listLedger(db, questId);
  assert.deepEqual(ledger.map((r) => [r.party, r.amount_cents]), [["helper", 1600], ["scout", 400]]);
  for (const row of ledger) assert.deepEqual(row.stripe, { mode: "test", payment_intent: "pi_test_123" });
  const reward = listEvents(db, questId).find((e) => e.stage === "reward");
  assert.ok(reward);
  assert.deepEqual((reward.evidence as { stripe: unknown }).stripe, { mode: "test", payment_intent: "pi_test_123" });
  assert.ok(!readLog(env).includes(KEY));
});

test("no account ids set: two test accounts are provisioned once, cached, and the Transfers go to them", async () => {
  const { db, env, questId, now } = setup();
  const { calls, fetchFn } = mockStripe();
  await createPayment(db, env, questId, fetchFn);
  const accounts = calls.filter((c) => c.url.endsWith("/accounts"));
  assert.equal(accounts.length, 2);
  assert.deepEqual(accounts.map((c) => [c.body.get("individual[first_name]"), c.body.get("type"), c.body.get("country")]), [
    ["Adarsh", "custom", "CA"],
    ["Runbo", "custom", "CA"],
  ]);
  // Stripe keeps `transfers` inactive until these are given, which made every Transfer fail on the live sandbox.
  for (const account of accounts) {
    assert.equal(account.body.get("capabilities[transfers][requested]"), "true");
    assert.ok(account.body.get("business_profile[product_description]"));
    assert.ok(account.body.get("individual[relationship][title]"));
  }
  assert.equal(calls[0].body.get("payment_method"), "pm_card_bypassPending");
  complete(db, questId, now);
  await settleTransfers(db, env, questId, fetchFn);
  assert.equal(calls.filter((c) => c.url.endsWith("/accounts")).length, 2); // cached, not created again
  const transfers = calls.filter((c) => c.url.endsWith("/transfers"));
  assert.deepEqual(transfers.map((c) => [c.body.get("destination"), c.body.get("amount")]), [["acct_helper", "1600"], ["acct_scout", "400"]]);
  const ledger = listLedger(db, questId);
  assert.deepEqual(ledger.map((r) => r.stripe), [
    { mode: "test", payment_intent: "pi_test_123", transfer: "tr_acct_helper" },
    { mode: "test", payment_intent: "pi_test_123", transfer: "tr_acct_scout" },
  ]);
  const payment = listEvents(db, questId).filter((e) => e.stage === "payment");
  assert.equal(payment.length, 1);
  assert.deepEqual(payment[0].evidence, { mode: "test", payment_intent: "pi_test_123", helper_transfer: "tr_acct_helper", scout_transfer: "tr_acct_scout" });
  // A second quest on the same database reuses the cached accounts.
  const second = createQuest(db, { text: "t", place: "p", time: "t", reward_cents: 2000, currency: "CAD", dry_run: false }, now);
  await createPayment(db, env, second.id, fetchFn);
  assert.equal(calls.filter((c) => c.url.endsWith("/accounts")).length, 2);
  assert.ok(!readLog(env).includes(KEY));
});

test("Connect disabled on the sandbox account: logged clearly, ledger split kept, no Transfers", async () => {
  const { db, env, questId, now } = setup();
  const calls: string[] = [];
  const noConnect: StripeFetch = async (url) => {
    calls.push(url);
    if (url.endsWith("/payment_intents")) return new Response(JSON.stringify({ id: "pi_test_123", status: "succeeded", latest_charge: "ch_test_9" }), { status: 200 });
    return new Response(JSON.stringify({ error: { message: `You can only create new accounts if you've signed up for Connect (${KEY})` } }), { status: 403 });
  };
  assert.equal(await createPayment(db, env, questId, noConnect), "pi_test_123");
  complete(db, questId, now);
  await settleTransfers(db, env, questId, noConnect);
  assert.equal(calls.filter((u) => u.endsWith("/accounts")).length, 1); // one try per process, not per quest
  assert.equal(calls.filter((u) => u.endsWith("/transfers")).length, 0);
  assert.ok(listLedger(db, questId).every((r) => r.stripe?.payment_intent === "pi_test_123" && r.stripe.transfer === undefined));
  const log = readLog(env);
  assert.match(log, /stripe connect unavailable: stripe 403/);
  assert.ok(!log.includes(KEY));
  const payment = listEvents(db, questId).find((e) => e.stage === "payment");
  assert.equal((payment?.evidence as { helper_transfer: string }).helper_transfer, "");
});

test("connected accounts: two Transfers (1600 helper, 400 scout) tied to the charge", async () => {
  const { db, env, questId, now } = setup({ stripeHelperAccount: "acct_helper", stripeScoutAccount: "acct_scout" });
  const { calls, fetchFn } = mockStripe();
  await createPayment(db, env, questId, fetchFn);
  complete(db, questId, now);
  await settleTransfers(db, env, questId, fetchFn);
  await settleTransfers(db, env, questId, fetchFn); // idempotent
  const transfers = calls.filter((c) => c.url.endsWith("/transfers"));
  assert.equal(transfers.length, 2);
  assert.deepEqual(transfers.map((c) => [c.body.get("destination"), c.body.get("amount"), c.body.get("source_transaction")]), [
    ["acct_helper", "1600", "ch_test_9"],
    ["acct_scout", "400", "ch_test_9"],
  ]);
  const ledger = listLedger(db, questId);
  assert.deepEqual(ledger.map((r) => r.stripe?.transfer), ["tr_acct_helper", "tr_acct_scout"]);
});

test("no key: nothing is called, ledger stays simulated", async () => {
  const { db, env, questId, now } = setup({ stripeSecretKey: "" });
  const { calls, fetchFn } = mockStripe();
  assert.equal(await createPayment(db, env, questId, fetchFn), null);
  complete(db, questId, now);
  await settleTransfers(db, env, questId, fetchFn);
  assert.equal(calls.length, 0);
  const ledger = listLedger(db, questId);
  assert.equal(ledger.length, 2);
  assert.ok(ledger.every((r) => r.simulated && r.stripe === undefined));
  const reward = listEvents(db, questId).find((e) => e.stage === "reward");
  assert.equal((reward?.evidence as { stripe?: unknown }).stripe, undefined);
});

test("live key is refused", async () => {
  const { db, env, questId } = setup({ stripeSecretKey: "sk_live_should_never_be_used" });
  const { calls, fetchFn } = mockStripe();
  assert.equal(await createPayment(db, env, questId, fetchFn), null);
  assert.equal(calls.length, 0);
  const log = readLog(env);
  assert.match(log, /stripe fallback/);
  assert.ok(!log.includes("sk_live_should"));
});

test("Stripe error falls back and logs a line", async () => {
  const { db, env, questId, now } = setup();
  const failing: StripeFetch = async () =>
    new Response(JSON.stringify({ error: { code: "card_declined", message: `bad ${KEY}` } }), { status: 402 });
  assert.equal(await createPayment(db, env, questId, failing), null);
  assert.equal(paymentFor(db, questId), null);
  complete(db, questId, now);
  assert.ok(listLedger(db, questId).every((r) => r.simulated && r.stripe === undefined));
  const log = readLog(env);
  assert.match(log, /stripe fallback: stripe 402 card_declined/);
  assert.ok(!log.includes(KEY));
});

test("hung Stripe is cut off by the timeout budget", async () => {
  const { db, env, questId } = setup({ stripeTimeoutMs: 50 });
  const hung: StripeFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
  const started = Date.now();
  // AbortSignal.timeout() is unref'd; on Node 22 nothing else keeps the loop alive while the mock hangs.
  const keepAlive = setTimeout(() => {}, 5000);
  try {
    assert.equal(await createPayment(db, env, questId, hung), null);
  } finally {
    clearTimeout(keepAlive);
  }
  assert.ok(Date.now() - started < 2000);
  assert.match(readLog(env), /stripe fallback/);
});

test("a transfer failure keeps the split in the ledger", async () => {
  const { db, env, questId, now } = setup({ stripeHelperAccount: "acct_h", stripeScoutAccount: "acct_s" });
  const { fetchFn } = mockStripe();
  await createPayment(db, env, questId, fetchFn);
  complete(db, questId, now);
  const failing: StripeFetch = async () => new Response(JSON.stringify({ error: { message: "nope" } }), { status: 400 });
  await settleTransfers(db, env, questId, failing);
  const ledger = listLedger(db, questId);
  assert.equal(ledger.length, 2);
  assert.ok(ledger.every((r) => r.stripe?.payment_intent === "pi_test_123" && r.stripe.transfer === undefined));
});
