import { readFileSync } from "node:fs";
import type { Person } from "./types.js";

export interface ScenarioAsk {
  text: string;
  place: string;
  time: string;
  reward: number;
  currency: string;
}

export interface ScenarioScript {
  vouch: string;
  accept: string;
  /** The note the agent sends the Helper. Written by the model; a template stands in when it is not. */
  message?: string;
}

export interface Scenario {
  requester: { name: string; photo?: string };
  ask: ScenarioAsk;
  scout_x_handle: string;
  contacts: Person[];
  helper: Person;
  /** Other people in the Scout's contacts. The model ranks them beside the Helper, so the pick is a visible choice. */
  network: Person[];
  script: ScenarioScript;
}

function handle(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} is required`);
  }
  const cleaned = value.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{1,30}$/.test(cleaned)) {
    throw new Error(`${label} must be an X handle`);
  }
  return cleaned;
}

function personFrom(item: Record<string, unknown>, label: string, source: Person["source"]): Person {
  const name = requiredString(item, "name", `${label}.name`);
  const xHandle = typeof item.x_handle === "string" && item.x_handle.trim() ? handle(item.x_handle, `${label}.x_handle`) : "";
  const profile = typeof item.profile_url === "string" ? item.profile_url.trim() : "";
  return {
    name,
    role: typeof item.role === "string" ? item.role.trim() : "",
    company: typeof item.company === "string" ? item.company.trim() : "",
    notes: typeof item.notes === "string" ? item.notes.trim() : "",
    profile_url: profile,
    channel: typeof item.channel === "string" ? item.channel.trim() : "",
    source,
    source_url: profile,
    x_handle: xHandle,
    x_user_id: typeof item.x_user_id === "string" ? item.x_user_id.trim() : "",
    photo: typeof item.photo === "string" ? item.photo.trim() : "",
  };
}

function requiredString(record: Record<string, unknown>, key: string, label: string): string {
  const value = record[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

export function loadScenario(filePath: string): Scenario {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`scenario ${filePath} is not readable JSON: ${message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("scenario must be a JSON object");
  }
  const root = parsed as Record<string, unknown>;
  const requester = root.requester;
  if (!requester || typeof requester !== "object") throw new Error("scenario.requester is required");
  const askRaw = root.ask;
  if (!askRaw || typeof askRaw !== "object") throw new Error("scenario.ask is required");
  const ask = askRaw as Record<string, unknown>;
  const reward = typeof ask.reward === "number" ? ask.reward : Number(ask.reward);
  if (!Number.isFinite(reward) || reward < 0) throw new Error("scenario.ask.reward must be a non-negative number");
  if (!Array.isArray(root.contacts) || root.contacts.length === 0) {
    throw new Error("scenario.contacts must be a non-empty array");
  }
  const contacts = root.contacts.map((row, index) => {
    if (!row || typeof row !== "object") throw new Error(`scenario.contacts[${index}] must be an object`);
    return personFrom(row as Record<string, unknown>, `scenario.contacts[${index}]`, "contacts");
  });
  const scoutHandle = handle(root.scout_x_handle, "scenario.scout_x_handle");
  if (!root.helper || typeof root.helper !== "object") throw new Error("scenario.helper is required");
  const helper = personFrom(root.helper as Record<string, unknown>, "scenario.helper", "scenario");
  const network = Array.isArray(root.network)
    ? root.network.map((row, index) => {
        if (!row || typeof row !== "object") throw new Error(`scenario.network[${index}] must be an object`);
        return personFrom(row as Record<string, unknown>, `scenario.network[${index}]`, "scenario");
      })
    : [];
  const scriptRaw = root.script && typeof root.script === "object" ? (root.script as Record<string, unknown>) : {};
  const scoutName = contacts.find((person) => person.x_handle === scoutHandle)?.name ?? contacts[0].name;
  return {
    requester: {
      name: requiredString(requester as Record<string, unknown>, "name", "scenario.requester.name"),
      photo: typeof (requester as Record<string, unknown>).photo === "string" ? String((requester as Record<string, unknown>).photo).trim() : "",
    },
    ask: {
      text: requiredString(ask, "text", "scenario.ask.text"),
      place: requiredString(ask, "place", "scenario.ask.place"),
      time: requiredString(ask, "time", "scenario.ask.time"),
      reward,
      currency: typeof ask.currency === "string" && ask.currency.trim() ? ask.currency.trim().toUpperCase() : "CAD",
    },
    scout_x_handle: scoutHandle,
    contacts,
    helper,
    network,
    script: {
      vouch:
        typeof scriptRaw.vouch === "string" && scriptRaw.vouch.trim()
          ? scriptRaw.vouch.trim()
          : `${scoutName} can introduce ${helper.name}.`,
      accept:
        typeof scriptRaw.accept === "string" && scriptRaw.accept.trim()
          ? scriptRaw.accept.trim()
          : `${helper.name} accepted.`,
    },
  };
}
