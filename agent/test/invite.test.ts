import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createQuest, mustGetQuest, openDatabase, patchQuest, transition } from "../src/db.js";
import { signInvite, verifyInvite } from "../src/invite.js";
import { acceptByToken } from "../src/stages/accept.js";

const secret = "test-invite-secret";

test("a signed invite verifies and a tampered token does not", () => {
  const exp = Date.now() + 60_000;
  const token = signInvite(secret, "q_123", exp);
  const ok = verifyInvite(secret, token, Date.now());
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.payload.qid, "q_123");
  const [body, sig] = token.split(".");
  const flipped = `${body}.${sig.slice(0, -1)}${sig.endsWith("a") ? "b" : "a"}`;
  const bad = verifyInvite(secret, flipped, Date.now());
  assert.equal(bad.ok, false);
  const otherKey = verifyInvite("different-secret", token, Date.now());
  assert.equal(otherKey.ok, false);
});

test("an expired invite moves NOMINATED to EXPIRED and does not accept", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-invite-"));
  const db = openDatabase(path.join(dir, "invite.sqlite"));
  const now = 1_700_000_000_000;
  const quest = createQuest(
    db,
    {
      text: "Need a camera",
      place: "Toronto",
      time: "Saturday",
      reward_cents: 2000,
      currency: "CAD",
      dry_run: false,
    },
    now,
  );
  transition(db, quest.id, "SCOUTING", now);
  const exp = now - 1_000;
  const token = signInvite(secret, quest.id, exp);
  patchQuest(db, quest.id, { invite_token: token, invite_expires_at: exp, pin: "111111" }, now);
  transition(db, quest.id, "NOMINATED", now);
  const result = acceptByToken(db, token, secret, now);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.http, 410);
  assert.equal(mustGetQuest(db, quest.id).status, "EXPIRED");
  const again = acceptByToken(db, token, secret, now);
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.http, 410);
  assert.equal(mustGetQuest(db, quest.id).status, "EXPIRED");
});
