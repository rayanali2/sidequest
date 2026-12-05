import type { DatabaseSync } from "node:sqlite";
import { listLedger } from "./db.js";
import { splitCents } from "./money.js";
import type { Person, QuestRow, Status } from "./types.js";

export function waitingFor(quest: QuestRow): string | null {
  if (quest.status === "NOMINATED") return "accept";
  if (quest.status === "ACCEPTED") return "checkin";
  if (quest.status === "CREATED" || (quest.status === "SCOUTING" && quest.step !== "stalled" && quest.step !== "error")) {
    return "run";
  }
  if (quest.status === "CHECKED_IN") return "reward";
  return null;
}

function personJson(json: string | null): Person | null {
  if (!json) return null;
  return JSON.parse(json) as Person;
}

export function questResource(db: DatabaseSync, quest: QuestRow, baseUrl: string): Record<string, unknown> {
  const split = splitCents(quest.reward_cents);
  const scout = personJson(quest.scout_json);
  const helper = personJson(quest.helper_json);
  return {
    id: quest.id,
    status: quest.status as Status,
    waiting: waitingFor(quest),
    replay: quest.dry_run === 1,
    ask: {
      text: quest.text,
      summary: quest.structured_json
        ? (JSON.parse(quest.structured_json) as { summary?: string }).summary ?? quest.text
        : quest.text,
      place: quest.place,
      time: quest.time_window,
    },
    reward: {
      total_cents: quest.reward_cents,
      currency: quest.currency,
      helper_cents: split.helper_cents,
      scout_cents: split.scout_cents,
      simulated: true,
    },
    scout,
    helper,
    invite_url: quest.invite_token ? `${baseUrl}/invite/${quest.invite_token}` : null,
    pin: quest.pin,
    expires_at: quest.invite_expires_at ? new Date(quest.invite_expires_at).toISOString() : null,
    ledger: listLedger(db, quest.id),
    events_url: `/quests/${quest.id}/events`,
  };
}
