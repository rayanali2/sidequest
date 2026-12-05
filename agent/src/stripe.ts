import type { DatabaseSync } from "node:sqlite";
import { appendEvent, getQuest, listEvents } from "./db.js";
import type { Env } from "./env.js";
import { logServer } from "./log.js";
import { splitCents } from "./money.js";

/**
 * Stripe test mode, over plain fetch. Every call is best effort: no key, a live key, an error or the
 * 5 second budget all fall back to the simulated ledger and log one line. The key is never logged.
 */

export type StripeFetch = (url: string, init: RequestInit) => Promise<Response>;

const API = "https://api.stripe.com/v1";

export function stripeEnabled(env: Env): boolean {
  return env.stripeSecretKey.startsWith("sk_test_");
}

function usable(env: Env, questId: string): boolean {
  if (!env.stripeSecretKey) return false;
  if (!stripeEnabled(env)) {
    logServer(env, questId, "stripe fallback: STRIPE_SECRET_KEY is not an sk_test_ key, refusing it; simulated ledger kept");
    return false;
  }
  return true;
}

async function call(
  env: Env,
  doFetch: StripeFetch,
  path: string,
  params: Record<string, string>,
  idempotencyKey: string,
): Promise<Record<string, unknown>> {
  const res = await doFetch(`${API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.stripeSecretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": idempotencyKey,
    },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(env.stripeTimeoutMs),
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const err = body.error as { message?: string; code?: string } | undefined;
    throw new Error(`stripe ${res.status} ${err?.code ?? ""} ${err?.message ?? ""}`.trim());
  }
  return body;
}

function reason(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replaceAll(/sk_(test|live)_\w+/g, "[key]");
}

/** Quest creation: create and confirm a PaymentIntent for the reward. Idempotent per quest. Never throws. */
export async function createPayment(
  db: DatabaseSync,
  env: Env,
  questId: string,
  doFetch: StripeFetch = fetch,
): Promise<string | null> {
  try {
    const quest = getQuest(db, questId);
    if (!quest) return null;
    const existing = paymentFor(db, questId);
    if (existing) return existing.payment_intent;
    if (!usable(env, questId)) return null;
    if (quest.reward_cents < 1) return null;
    const intent = await call(
      env,
      doFetch,
      "/payment_intents",
      {
        amount: String(quest.reward_cents),
        currency: quest.currency.toLowerCase(),
        // Test card whose funds are available at once, so a Transfer never waits on a pending balance.
        payment_method: "pm_card_bypassPending",
        confirm: "true",
        "automatic_payment_methods[enabled]": "true",
        "automatic_payment_methods[allow_redirects]": "never",
        description: `OneAway quest ${questId} (test mode)`,
        transfer_group: questId,
        "metadata[quest_id]": questId,
      },
      `oneaway-pi-${questId}`,
    );
    const id = String(intent.id ?? "");
    if (!id.startsWith("pi_") || intent.status !== "succeeded") {
      throw new Error(`payment intent ${id || "?"} ended ${String(intent.status)}`);
    }
    db.prepare(
      `INSERT OR IGNORE INTO stripe_payments (quest_id, payment_intent, charge, amount_cents, currency, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(questId, id, String(intent.latest_charge ?? ""), quest.reward_cents, quest.currency, Date.now());
    logServer(env, questId, `stripe test mode: PaymentIntent ${id} confirmed for ${quest.reward_cents} ${quest.currency}`);
    // Warm the two connected accounts now (first quest only), so the Transfers at check-in are one call each.
    await connectedAccounts(db, env, questId, doFetch);
    return id;
  } catch (err) {
    logServer(env, questId, `stripe fallback: ${reason(err)}; simulated ledger kept`);
    return null;
  }
}

export function paymentFor(db: DatabaseSync, questId: string): { payment_intent: string; charge: string } | null {
  const row = db.prepare("SELECT payment_intent, charge FROM stripe_payments WHERE quest_id = ?").get(questId) as
    | { payment_intent: string; charge: string }
    | undefined;
  return row ?? null;
}

export interface Accounts {
  helper: string;
  scout: string;
}

// Test-mode people for the two connected accounts. Names only; every other field is Stripe's documented test data.
const people = [
  { party: "scout", first: "Rythm", last: "Panchal" },
  { party: "helper", first: "Runbo", last: "Li" },
] as const;

// A db whose Connect provisioning already failed this process: do not pay the round trip again for every quest.
const connectFailed = new WeakSet<DatabaseSync>();

function cachedAccount(db: DatabaseSync, party: string): string {
  const row = db.prepare("SELECT account_id FROM stripe_accounts WHERE party = ?").get(party) as { account_id: string } | undefined;
  return row?.account_id ?? "";
}

/**
 * The Helper and Scout connected accounts. STRIPE_HELPER_ACCOUNT / STRIPE_SCOUT_ACCOUNT win. Otherwise, in test mode,
 * two test accounts are created once and their ids kept in SQLite. Null when Connect is unavailable (logged once):
 * the split then stays a ledger row. Never throws.
 */
export async function connectedAccounts(
  db: DatabaseSync,
  env: Env,
  questId: string,
  doFetch: StripeFetch = fetch,
): Promise<Accounts | null> {
  try {
    if (!stripeEnabled(env)) return null;
    if (env.stripeHelperAccount && env.stripeScoutAccount) return { helper: env.stripeHelperAccount, scout: env.stripeScoutAccount };
    const have = { helper: cachedAccount(db, "helper"), scout: cachedAccount(db, "scout") };
    if (have.helper && have.scout) return have;
    if (connectFailed.has(db)) return null;
    for (const person of people) {
      if (have[person.party]) continue;
      const account = await call(
        env,
        doFetch,
        "/accounts",
        {
          type: "custom",
          country: "CA",
          "capabilities[transfers][requested]": "true",
          business_type: "individual",
          email: `${person.first.toLowerCase()}.${person.party}@example.com`,
          "individual[first_name]": person.first,
          "individual[last_name]": person.last,
          "individual[email]": `${person.first.toLowerCase()}.${person.party}@example.com`,
          "individual[phone]": "000 000 0000",
          "individual[dob][day]": "1",
          "individual[dob][month]": "1",
          "individual[dob][year]": "1901",
          "individual[id_number]": "000000000",
          "individual[address][line1]": "address_full_match",
          "individual[address][city]": "Toronto",
          "individual[address][state]": "ON",
          "individual[address][postal_code]": "M5V 2T6",
          "individual[address][country]": "CA",
          "business_profile[url]": "https://accountonboarding.com",
          "business_profile[mcc]": "5734",
          // Without these two the account stays `transfers: inactive` and every Transfer fails (insufficient_capabilities_for_transfer).
          "business_profile[product_description]": "Helps people with small local tasks through OneAway (test data).",
          "individual[relationship][title]": "Owner",
          "external_account[object]": "bank_account",
          "external_account[country]": "CA",
          "external_account[currency]": "cad",
          "external_account[routing_number]": "11000-000",
          "external_account[account_number]": "000123456789",
          "tos_acceptance[date]": String(Math.floor(Date.now() / 1000)),
          "tos_acceptance[ip]": "127.0.0.1",
          "metadata[oneaway_party]": person.party,
        },
        `oneaway-acct-${person.party}-${Date.now().toString(36)}`,
      );
      const id = String(account.id ?? "");
      if (!id.startsWith("acct_")) throw new Error("account returned no id");
      db.prepare("INSERT OR REPLACE INTO stripe_accounts (party, account_id, created_at) VALUES (?, ?, ?)").run(person.party, id, Date.now());
      have[person.party] = id;
      logServer(env, questId, `stripe test mode: connected account ${id} created for the ${person.party}`);
    }
    return have;
  } catch (err) {
    connectFailed.add(db);
    logServer(env, questId, `stripe connect unavailable: ${reason(err)}; Transfers skipped, split kept in the ledger`);
    return null;
  }
}

/**
 * After completion: with both connected accounts set, create the Helper and Scout Transfers and stamp their ids
 * on the ledger rows. Otherwise the ledger already records the split beside the PaymentIntent id. Never throws.
 */
export async function settleTransfers(
  db: DatabaseSync,
  env: Env,
  questId: string,
  doFetch: StripeFetch = fetch,
): Promise<void> {
  try {
    const payment = paymentFor(db, questId);
    if (!payment || !stripeEnabled(env)) return;
    const quest = getQuest(db, questId);
    if (!quest || quest.status !== "COMPLETED") return;
    const accounts = await connectedAccounts(db, env, questId, doFetch);
    if (!accounts) {
      logServer(env, questId, `stripe test mode: split recorded in the ledger against ${payment.payment_intent} (no connected accounts)`);
      recordPayment(db, questId, payment.payment_intent);
      return;
    }
    const split = splitCents(quest.reward_cents);
    const legs = [
      { party: "helper", cents: split.helper_cents, account: accounts.helper },
      { party: "scout", cents: split.scout_cents, account: accounts.scout },
    ] as const;
    const made: string[] = [];
    for (const leg of legs) {
      if (leg.cents < 1) continue;
      const row = db.prepare("SELECT stripe_transfer FROM ledger WHERE quest_id = ? AND party = ?").get(questId, leg.party) as
        | { stripe_transfer: string }
        | undefined;
      if (!row || row.stripe_transfer) continue;
      try {
        const params: Record<string, string> = {
          amount: String(leg.cents),
          currency: quest.currency.toLowerCase(),
          destination: leg.account,
          transfer_group: questId,
          description: `OneAway ${leg.party} share (test mode)`,
          "metadata[quest_id]": questId,
        };
        if (payment.charge) params.source_transaction = payment.charge;
        const transfer = await call(env, doFetch, "/transfers", params, `oneaway-tr-${questId}-${leg.party}`);
        const id = String(transfer.id ?? "");
        if (!id.startsWith("tr_")) throw new Error("transfer returned no id");
        db.prepare("UPDATE ledger SET stripe_transfer = ? WHERE quest_id = ? AND party = ?").run(id, questId, leg.party);
        made.push(`${leg.party}=${id}`);
      } catch (err) {
        logServer(env, questId, `stripe fallback: ${leg.party} transfer failed (${reason(err)}); split kept in the ledger`);
      }
    }
    if (made.length > 0) logServer(env, questId, `stripe test mode: transfers ${made.join(" ")}`);
    recordPayment(db, questId, payment.payment_intent);
  } catch (err) {
    logServer(env, questId, `stripe fallback: ${reason(err)}`);
  }
}

/** One "payment" event per quest, after the Transfers: the receipt reads the test-mode ids from it. */
function recordPayment(db: DatabaseSync, questId: string, paymentIntent: string): void {
  const quest = getQuest(db, questId);
  if (!quest || listEvents(db, questId).some((e) => e.stage === "payment")) return;
  const transfer = (party: string) =>
    (db.prepare("SELECT stripe_transfer FROM ledger WHERE quest_id = ? AND party = ?").get(questId, party) as { stripe_transfer?: string } | undefined)?.stripe_transfer ?? "";
  const helperTransfer = transfer("helper");
  const scoutTransfer = transfer("scout");
  appendEvent(
    db,
    quest,
    "payment",
    helperTransfer && scoutTransfer ? "Stripe test mode: charge and both Transfers made." : "Stripe test mode: charge confirmed, split kept in the ledger.",
    { mode: "test", payment_intent: paymentIntent, helper_transfer: helperTransfer, scout_transfer: scoutTransfer },
    Date.now(),
  );
}
