import type { DatabaseSync } from "node:sqlite";
import { appendEvent, getQuest, mustGetQuest, withTx } from "../db.js";
import { pinsMatch } from "../invite.js";
import { splitCents, type Split } from "../money.js";
import { paymentFor } from "../stripe.js";
import type { QuestRow } from "../types.js";

export type CheckinResult =
  | { ok: true; quest: QuestRow; split: Split }
  | { ok: false; http: number; error: string; quest?: QuestRow };

export function checkIn(db: DatabaseSync, questId: string, pin: string, now: number): CheckinResult {
  const existing = getQuest(db, questId);
  if (!existing) return { ok: false, http: 404, error: "quest not found" };
  const moved = withTx(db, () => {
    const quest = mustGetQuest(db, questId);
    if (quest.status === "CHECKED_IN" || quest.status === "COMPLETED") {
      return { ok: false as const, http: 409, error: `quest is ${quest.status}`, quest };
    }
    if (quest.status !== "ACCEPTED") {
      return { ok: false as const, http: 409, error: `quest is ${quest.status}`, quest };
    }
    if (!quest.pin || !pinsMatch(quest.pin, pin.trim())) {
      return { ok: false as const, http: 401, error: "wrong pin", quest };
    }
    const info = db
      .prepare(
        `UPDATE quests
         SET status = 'CHECKED_IN', checked_in_at = ?, updated_at = ?
         WHERE id = ? AND status = 'ACCEPTED'`,
      )
      .run(now, now, quest.id);
    if (info.changes !== 1) {
      return { ok: false as const, http: 409, error: "quest was not accepted", quest: mustGetQuest(db, quest.id) };
    }
    return { ok: true as const, quest: mustGetQuest(db, quest.id) };
  });
  if (!moved.ok) return moved;
  appendEvent(db, moved.quest, "checkin", "Checked in with PIN. Posting the simulated split.", { quest_id: questId }, now);
  const split = postReward(db, questId, now + 1);
  return { ok: true, quest: mustGetQuest(db, questId), split };
}

/** Idempotent. A second call after COMPLETED returns the same split and does not insert rows. */
export function postReward(db: DatabaseSync, questId: string, now: number): Split {
  const quest = mustGetQuest(db, questId);
  const split = splitCents(quest.reward_cents);
  if (quest.status === "COMPLETED") return split;
  const stripe = paymentFor(db, questId);
  withTx(db, () => {
    const current = mustGetQuest(db, questId);
    if (current.status === "COMPLETED") return;
    if (current.status !== "CHECKED_IN") {
      throw new Error(`illegal transition ${current.status} -> COMPLETED`);
    }
    db.prepare(
      `INSERT INTO ledger (quest_id, party, amount_cents, currency, simulated, created_at, stripe_payment_intent)
       VALUES (?, 'helper', ?, ?, 1, ?, ?)`,
    ).run(questId, split.helper_cents, current.currency, now, stripe?.payment_intent ?? "");
    db.prepare(
      `INSERT INTO ledger (quest_id, party, amount_cents, currency, simulated, created_at, stripe_payment_intent)
       VALUES (?, 'scout', ?, ?, 1, ?, ?)`,
    ).run(questId, split.scout_cents, current.currency, now, stripe?.payment_intent ?? "");
    const info = db
      .prepare(
        `UPDATE quests
         SET status = 'COMPLETED', completed_at = ?, updated_at = ?, step = 'completed'
         WHERE id = ? AND status = 'CHECKED_IN'`,
      )
      .run(now, now, questId);
    if (info.changes !== 1) {
      throw new Error(`conflict completing ${questId}`);
    }
  });
  const done = mustGetQuest(db, questId);
  appendEvent(
    db,
    done,
    "reward",
    `${stripe ? "Stripe test-mode split posted" : "Simulated split posted"}. Helper ${split.helper_cents} cents, Scout ${split.scout_cents} cents.`,
    {
      simulated: true,
      currency: done.currency,
      helper_cents: split.helper_cents,
      scout_cents: split.scout_cents,
      total_cents: done.reward_cents,
      ...(stripe ? { stripe: { mode: "test", payment_intent: stripe.payment_intent } } : {}),
    },
    now,
  );
  return split;
}
