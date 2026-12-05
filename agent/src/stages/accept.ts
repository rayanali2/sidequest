import type { DatabaseSync } from "node:sqlite";
import { getQuest, mustGetQuest, withTx } from "../db.js";
import { readInvitePayload, tokensMatch, verifyInvite } from "../invite.js";
import type { QuestRow } from "../types.js";

export type AcceptResult =
  | { ok: true; quest: QuestRow }
  | { ok: false; http: number; error: string; quest?: QuestRow };

/**
 * One transaction locks the quest.
 * The UPDATE matches status NOMINATED, so a second caller cannot also accept.
 */
export function acceptByToken(db: DatabaseSync, token: string, secret: string, now: number): AcceptResult {
  const signature = verifyInvite(secret, token, now);
  const payload = signature.ok ? signature.payload : readInvitePayload(token);
  if (!payload) {
    return { ok: false, http: 403, error: signature.ok ? "malformed token" : signature.error };
  }
  if (!signature.ok && signature.error !== "expired") {
    return { ok: false, http: 403, error: signature.error };
  }
  return withTx(db, () => {
    const quest = getQuest(db, payload.qid);
    if (!quest || !quest.invite_token || !tokensMatch(quest.invite_token, token)) {
      return { ok: false, http: 403, error: "invite not recognized" };
    }
    const expiresAt = quest.invite_expires_at ?? payload.exp;
    if (now >= expiresAt || !signature.ok) {
      if (quest.status === "NOMINATED") {
        db.prepare("UPDATE quests SET status = 'EXPIRED', updated_at = ? WHERE id = ? AND status = 'NOMINATED'").run(
          now,
          quest.id,
        );
      }
      return { ok: false, http: 410, error: "invite expired", quest: mustGetQuest(db, quest.id) };
    }
    if (quest.status === "ACCEPTED" || quest.status === "CHECKED_IN" || quest.status === "COMPLETED") {
      return { ok: false, http: 409, error: "quest already accepted", quest };
    }
    if (quest.status !== "NOMINATED") {
      return { ok: false, http: 409, error: `quest is ${quest.status}`, quest };
    }
    const info = db
      .prepare(
        `UPDATE quests
         SET status = 'ACCEPTED', accepted_at = ?, updated_at = ?
         WHERE id = ? AND status = 'NOMINATED'`,
      )
      .run(now, now, quest.id);
    if (info.changes !== 1) {
      return { ok: false, http: 409, error: "quest already accepted", quest: mustGetQuest(db, quest.id) };
    }
    return { ok: true, quest: mustGetQuest(db, quest.id) };
  });
}
