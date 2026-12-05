import { readEventStream } from "@/lib/event-stream";
import { type Candidate, type QuestEvent, type QuestEventSource, validInviteToken } from "@/lib/quest";

const connectLimit = 3000;
const progressLimit = 45000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function candidates(evidence: Record<string, unknown>, role: Candidate["role"]): Candidate[] {
  const chosen = text(record(evidence.chosen).name);
  const ranked = Array.isArray(evidence.ranked) ? evidence.ranked.map(record) : [];
  if (!chosen) throw new Error("Agent found no match");
  const ordered = [record(evidence.chosen), ...ranked.filter((person) => text(person.name) !== chosen)];
  const colours = role === "Scout" ? ["#cced95", "#adb6f1"] : ["#efac92", "#e9d8ad"];
  return ordered.filter((person) => text(person.name)).map((person, index) => ({
    id: `${role}-${index}-${text(person.name)}`,
    name: text(person.name),
    role,
    rank: index + 1,
    evidence: text(person.reason) || text(person.notes),
    colour: colours[index % colours.length],
  }));
}

function cents(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid agent reward");
  return value;
}

export const streamAgent: QuestEventSource = async function* (ask, signal) {
  const deadline = new AbortController();
  const combined = AbortSignal.any([signal, deadline.signal]);
  let timer = setTimeout(() => deadline.abort(), connectLimit);
  let scout = "";
  let helper = "";

  try {
    const response = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ ask }),
      signal: combined,
    });
    if (!response.ok || !response.body) throw new Error("Agent is unavailable");

    clearTimeout(timer);
    timer = setTimeout(() => deadline.abort(), progressLimit);
    for await (const frame of readEventStream(response.body)) {
      if (frame.event === "end") return;
      if (frame.event !== "step") continue;
      const payload = record(frame.data);
      const evidence = record(payload.evidence);
      let event: QuestEvent | undefined;

      switch (payload.stage) {
        case "scouts": {
          const ranked = candidates(evidence, "Scout");
          scout = ranked[0].name;
          event = { kind: "scouts_ranked", candidates: ranked };
          break;
        }
        case "helpers": {
          const ranked = candidates(evidence, "Helper");
          helper = ranked[0].name;
          event = { kind: "helpers_ranked", via: scout, candidates: ranked };
          break;
        }
        case "invite": {
          const url = new URL(text(evidence.link));
          const token = url.pathname.split("/").at(-1);
          if (!validInviteToken(token)) throw new Error("Invalid agent invite");
          event = { kind: "ask_sent", scout, helper, invite: token };
          break;
        }
        case "accept":
          event = { kind: "helper_accepted", helper };
          break;
        case "checkin":
          event = { kind: "check_in_confirmed", method: "PIN" };
          break;
        case "reward": {
          const total = cents(evidence.total_cents);
          const helperPay = cents(evidence.helper_cents);
          const scoutPay = cents(evidence.scout_cents);
          if (evidence.currency !== "CAD" || evidence.simulated !== true || helperPay + scoutPay !== total) {
            throw new Error("Invalid agent split");
          }
          event = { kind: "reward_split", total, helper: helperPay, scout: scoutPay, currency: "CAD" };
          break;
        }
        case "error":
        case "cancel":
          throw new Error("Agent stopped the run");
      }

      clearTimeout(timer);
      if (event) yield event;
      timer = setTimeout(() => deadline.abort(), progressLimit);
    }
  } finally {
    clearTimeout(timer);
    deadline.abort();
  }
};
