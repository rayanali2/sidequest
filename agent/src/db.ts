import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { QuestEvent, QuestRow, RunInput, Status } from "./types.js";
import { STATUSES } from "./types.js";

const NEXT: Record<Status, readonly Status[]> = {
  CREATED: ["SCOUTING", "CANCELLED"],
  SCOUTING: ["NOMINATED", "CANCELLED"],
  NOMINATED: ["ACCEPTED", "EXPIRED", "CANCELLED"],
  ACCEPTED: ["CHECKED_IN", "EXPIRED", "CANCELLED"],
  CHECKED_IN: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
};

export function canTransition(from: Status, to: Status): boolean {
  return NEXT[from].includes(to);
}

export function assertCanTransition(from: Status, to: Status): void {
  if (!canTransition(from, to)) {
    throw new Error(`illegal transition ${from} -> ${to}`);
  }
}

export function openDatabase(filePath: string): DatabaseSync {
  if (filePath !== ":memory:") {
    mkdirSync(path.dirname(filePath), { recursive: true });
  }
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA busy_timeout = 3000");
  if (filePath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quests (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      text TEXT NOT NULL,
      place TEXT NOT NULL,
      time_window TEXT NOT NULL,
      reward_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      dry_run INTEGER NOT NULL DEFAULT 0,
      step TEXT NOT NULL,
      structured_json TEXT,
      scout_json TEXT,
      helper_json TEXT,
      candidates_json TEXT,
      invite_token TEXT,
      invite_expires_at INTEGER,
      pin TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      accepted_at INTEGER,
      checked_in_at INTEGER,
      completed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quest_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      summary TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      replay INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_quest_idx ON events (quest_id, id);
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quest_id TEXT NOT NULL,
      party TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      simulated INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      stripe_payment_intent TEXT NOT NULL DEFAULT '',
      stripe_transfer TEXT NOT NULL DEFAULT '',
      UNIQUE (quest_id, party)
    );
    CREATE TABLE IF NOT EXISTS stripe_payments (
      quest_id TEXT PRIMARY KEY,
      payment_intent TEXT NOT NULL,
      charge TEXT NOT NULL DEFAULT '',
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stripe_accounts (
      party TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      linkedin_url TEXT NOT NULL DEFAULT '',
      x_handle TEXT NOT NULL DEFAULT '',
      onboarded INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      company TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      linkedin_url TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      profile_url TEXT NOT NULL DEFAULT '',
      x_handle TEXT NOT NULL DEFAULT '',
      linked_user_id TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS contacts_owner_idx ON contacts (owner_id);
    CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quest_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      ms INTEGER NOT NULL,
      ok INTEGER NOT NULL,
      live INTEGER NOT NULL,
      error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS calls_quest_idx ON calls (quest_id, id);
  `);
  for (const column of ['stripe_payment_intent', 'stripe_transfer']) {
    const have = db.prepare('PRAGMA table_info(ledger)').all() as { name: string }[];
    if (!have.some((c) => c.name === column)) db.exec(`ALTER TABLE ledger ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  }
  const contactColumns = db.prepare("PRAGMA table_info(contacts)").all() as { name: string }[];
  if (!contactColumns.some((c) => c.name === "vouch")) db.exec("ALTER TABLE contacts ADD COLUMN vouch TEXT NOT NULL DEFAULT ''");
  seedDemoGraph(db);
  return db;
}

function seedDemoGraph(db: DatabaseSync): void {
  // The preset cast: Rayan, his friends Adarsh and Jimmy Chung (onboarded Scouts), and the people in their address books, with Runbo Li, CEO of Magic Hour, among Adarsh's.
  // Older databases carried a different cast. Those seeded rows are replaced; anything else is left alone.
  db.exec(
    `DELETE FROM contacts WHERE id IN ('c_rayan_nitya', 'c_nitya_alicia');
     DELETE FROM users WHERE id = 'user_nitya';
     DELETE FROM contacts WHERE owner_id = 'user_rythm' OR id = 'c_rayan_rythm';
     DELETE FROM users WHERE id = 'user_rythm';`,
  );
  const now = Date.now();
  const insertUser = db.prepare(
    `INSERT OR REPLACE INTO users (id, name, email, phone, linkedin_url, x_handle, onboarded, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
  );
  insertUser.run("user_rayan", "Rayan", "rayan@example.test", "", "", "", now);
  insertUser.run("user_adarsh", "Adarsh", "adarsh@example.test", "", "", "adarsh", now);
  const insertContact = db.prepare(
    `INSERT OR REPLACE INTO contacts (
      id, owner_id, name, role, company, notes, email, phone, linkedin_url, tags, profile_url, x_handle, linked_user_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insertContact.run(
    "c_rayan_adarsh",
    "user_rayan",
    "Adarsh",
    "software engineer",
    "Magic Hour",
    "Rayan knows Adarsh personally. Onboarded. Adarsh is a software engineer at Magic Hour, where Runbo Li is the CEO.",
    "adarsh@example.test",
    "",
    "",
    JSON.stringify(["friend", "scout"]),
    "",
    "adarsh",
    "user_adarsh",
    now,
  );
  // Rythm is an ordinary friend of Rayan's: not onboarded, so never a Scout, and nobody in his circle is claimed.
  insertContact.run(
    "c_rayan_rythm",
    "user_rayan",
    "Rythm Panchal",
    "",
    "",
    "Rayan knows Rythm personally.",
    "rythm@example.test",
    "",
    "",
    JSON.stringify(["friend"]),
    "",
    "",
    "",
    now,
  );
  insertContact.run(
    "c_rayan_samir",
    "user_rayan",
    "Samir Adeyemi",
    "engineer",
    "Campus Robotics",
    "Not an OneAway user.",
    "samir@example.test",
    "",
    "",
    JSON.stringify(["friend"]),
    "",
    "",
    "",
    now,
  );
  insertContact.run(
    "c_adarsh_runbo",
    "user_adarsh",
    "Runbo Li",
    "CEO",
    "Magic Hour",
    "Rayan knows Runbo personally. Runbo Li is the CEO of Magic Hour, where Adarsh works.",
    "runbo@example.test",
    "",
    "",
    JSON.stringify(["ceo"]),
    "",
    "runboli",
    "",
    now,
  );
  // Jimmy Chung is the second onboarded Scout. His circle is design and engineering, Adarsh's is the Magic Hour side: video and money.
  // Different asks therefore route through different Scouts and Helpers. First names only, nothing else claimed.
  insertUser.run("user_jimmy", "Jimmy Chung", "jimmy@example.test", "", "", "", now);
  insertContact.run(
    "c_rayan_jimmy",
    "user_rayan",
    "Jimmy Chung",
    "",
    "",
    "Rayan knows Jimmy personally. Onboarded.",
    "jimmy@example.test",
    "",
    "",
    JSON.stringify(["friend", "scout"]),
    "",
    "",
    "user_jimmy",
    now,
  );
  // id, owner, name, role, note
  const circle: [string, string, string, string, string][] = [
    ["c_adarsh_nitya", "user_adarsh", "Nitya", "videographer", "Shoots and edits short videos as a camera operator."],
    ["c_adarsh_jay", "user_adarsh", "Jay", "angel investor", "Invests early in startups and backs founders."],
    ["c_jimmy_sammy", "user_jimmy", "Sammy", "product designer", "Designs product interfaces, landing pages and brands."],
    ["c_jimmy_jack", "user_jimmy", "Jack", "software engineer", "Builds backends and web apps, reviews code."],
  ];
  for (const [id, owner, name, role, note] of circle) {
    const knower = owner === "user_jimmy" ? "Jimmy" : "Adarsh";
    insertContact.run(id, owner, name, role, "", `Rayan knows ${name} personally. ${knower} knows ${name} too. ${note}`, `${name.toLowerCase()}@example.test`, "", "", JSON.stringify(["friend"]), "", "", "", now);
  }
  db.exec(`DELETE FROM contacts WHERE id IN ('c_adarsh_jack', 'c_adarsh_sammy')`);
  db.exec(`DELETE FROM contacts WHERE id IN ('c_adarsh_marcus', 'c_adarsh_priya')`);
}

export function withTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* the transaction may already be closed */
    }
    throw err;
  }
}

function asStatus(value: string): Status {
  if ((STATUSES as readonly string[]).includes(value)) return value as Status;
  throw new Error(`unknown status ${value}`);
}

export function rowToQuest(row: Record<string, unknown>): QuestRow {
  return {
    id: String(row.id),
    status: asStatus(String(row.status)),
    text: String(row.text),
    place: String(row.place),
    time_window: String(row.time_window),
    reward_cents: Number(row.reward_cents),
    currency: String(row.currency),
    dry_run: Number(row.dry_run),
    step: String(row.step),
    structured_json: row.structured_json == null ? null : String(row.structured_json),
    scout_json: row.scout_json == null ? null : String(row.scout_json),
    helper_json: row.helper_json == null ? null : String(row.helper_json),
    candidates_json: row.candidates_json == null ? null : String(row.candidates_json),
    invite_token: row.invite_token == null ? null : String(row.invite_token),
    invite_expires_at: row.invite_expires_at == null ? null : Number(row.invite_expires_at),
    pin: row.pin == null ? null : String(row.pin),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    accepted_at: row.accepted_at == null ? null : Number(row.accepted_at),
    checked_in_at: row.checked_in_at == null ? null : Number(row.checked_in_at),
    completed_at: row.completed_at == null ? null : Number(row.completed_at),
  };
}

export function createQuest(db: DatabaseSync, input: RunInput, now: number): QuestRow {
  const id = `q_${randomBytes(8).toString("hex")}`;
  db.prepare(
    `INSERT INTO quests (
      id, status, text, place, time_window, reward_cents, currency, dry_run, step, created_at, updated_at
    ) VALUES (?, 'CREATED', ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
  ).run(id, input.text, input.place, input.time, input.reward_cents, input.currency, input.dry_run ? 1 : 0, now, now);
  return mustGetQuest(db, id);
}

export function listQuests(db: DatabaseSync): QuestRow[] {
  const rows = db.prepare("SELECT * FROM quests ORDER BY created_at ASC").all() as Record<string, unknown>[];
  return rows.map((row) => rowToQuest(row));
}

export function getQuest(db: DatabaseSync, id: string): QuestRow | null {
  const row = db.prepare("SELECT * FROM quests WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? rowToQuest(row) : null;
}

export function mustGetQuest(db: DatabaseSync, id: string): QuestRow {
  const quest = getQuest(db, id);
  if (!quest) throw new Error(`quest not found: ${id}`);
  return quest;
}

export function getQuestByToken(db: DatabaseSync, token: string): QuestRow | null {
  const row = db.prepare("SELECT * FROM quests WHERE invite_token = ?").get(token) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToQuest(row) : null;
}

export function transition(db: DatabaseSync, id: string, to: Status, now: number): QuestRow {
  return withTx(db, () => {
    const quest = mustGetQuest(db, id);
    assertCanTransition(quest.status, to);
    const info = db
      .prepare("UPDATE quests SET status = ?, updated_at = ? WHERE id = ? AND status = ?")
      .run(to, now, id, quest.status);
    if (info.changes !== 1) {
      throw new Error(`conflict moving ${id} to ${to}`);
    }
    return mustGetQuest(db, id);
  });
}

export function patchQuest(db: DatabaseSync, id: string, fields: Record<string, string | number | null>, now: number): void {
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  const sets = keys.map((key) => `${key} = ?`).join(", ");
  const values = keys.map((key) => fields[key]);
  db.prepare(`UPDATE quests SET ${sets}, updated_at = ? WHERE id = ?`).run(...values, now, id);
}

function boundEvidence(evidence: unknown): unknown {
  const json = JSON.stringify(evidence ?? {});
  if (json.length <= 8_000) return evidence ?? {};
  return { truncated: true, preview: json.slice(0, 8_000) };
}

export function appendEvent(
  db: DatabaseSync,
  quest: QuestRow,
  stage: string,
  summary: string,
  evidence: unknown,
  now: number,
): QuestEvent {
  const replay = quest.dry_run === 1;
  const text = replay && !summary.startsWith("Replay.") ? `Replay. ${summary}` : summary;
  const stored = boundEvidence(evidence);
  const info = db
    .prepare(
      `INSERT INTO events (quest_id, stage, summary, evidence_json, replay, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(quest.id, stage, text, JSON.stringify(stored), replay ? 1 : 0, now);
  return {
    id: Number(info.lastInsertRowid),
    quest_id: quest.id,
    stage,
    summary: text,
    evidence: stored,
    replay,
    at: new Date(now).toISOString(),
  };
}

export function listEvents(db: DatabaseSync, questId: string, afterId = 0): QuestEvent[] {
  const rows = db
    .prepare("SELECT * FROM events WHERE quest_id = ? AND id > ? ORDER BY id ASC")
    .all(questId, afterId) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: Number(row.id),
    quest_id: String(row.quest_id),
    stage: String(row.stage),
    summary: String(row.summary),
    evidence: JSON.parse(String(row.evidence_json)) as unknown,
    replay: Number(row.replay) === 1,
    at: new Date(Number(row.created_at)).toISOString(),
  }));
}

export interface LedgerEntry {
  party: "helper" | "scout";
  amount_cents: number;
  currency: string;
  simulated: boolean;
  /** Present only when the row was backed by a Stripe test-mode PaymentIntent. */
  stripe?: { mode: "test"; payment_intent: string; transfer?: string };
}

export function listLedger(db: DatabaseSync, questId: string): LedgerEntry[] {
  const rows = db
    .prepare("SELECT party, amount_cents, currency, simulated, stripe_payment_intent, stripe_transfer FROM ledger WHERE quest_id = ? ORDER BY id ASC")
    .all(questId) as Record<string, unknown>[];
  return rows.map((row) => ({
    party: String(row.party) as "helper" | "scout",
    amount_cents: Number(row.amount_cents),
    currency: String(row.currency),
    simulated: Number(row.simulated) === 1,
    ...(row.stripe_payment_intent
      ? {
          stripe: {
            mode: "test" as const,
            payment_intent: String(row.stripe_payment_intent),
            ...(row.stripe_transfer ? { transfer: String(row.stripe_transfer) } : {}),
          },
        }
      : {}),
  }));
}

export function inviteSecret(db: DatabaseSync, configured: string): string {
  if (configured) return configured;
  const existing = db.prepare("SELECT value FROM meta WHERE key = 'invite_secret'").get() as
    | { value: string }
    | undefined;
  if (existing?.value) return existing.value;
  const created = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO meta (key, value) VALUES ('invite_secret', ?)").run(created);
  return created;
}

export function listResumable(db: DatabaseSync): QuestRow[] {
  const rows = db
    .prepare(
      `SELECT * FROM quests
       WHERE (
         status IN ('CREATED', 'SCOUTING')
         AND step NOT IN ('stalled', 'error', 'nominated')
       ) OR status = 'CHECKED_IN'
       ORDER BY created_at ASC`,
    )
    .all() as Record<string, unknown>[];
  return rows.map(rowToQuest);
}
