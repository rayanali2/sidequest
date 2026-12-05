import type { DatabaseSync } from "node:sqlite";
import { getQuest } from "./db.js";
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
        payment_method: "pm_card_visa",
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
    if (!env.stripeHelperAccount || !env.stripeScoutAccount) {
      logServer(env, questId, `stripe test mode: split recorded in the ledger against ${payment.payment_intent} (no connected accounts set)`);
      return;
    }
    const quest = getQuest(db, questId);
    if (!quest || quest.status !== "COMPLETED") return;
    const split = splitCents(quest.reward_cents);
    const legs = [
      { party: "helper", cents: split.helper_cents, account: env.stripeHelperAccount },
      { party: "scout", cents: split.scout_cents, account: env.stripeScoutAccount },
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
  } catch (err) {
    logServer(env, questId, `stripe fallback: ${reason(err)}`);
  }
}
