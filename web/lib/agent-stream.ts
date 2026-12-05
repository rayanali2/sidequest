import { readEventStream } from "@/lib/event-stream";
import { type Candidate, type QuestEvent, type QuestEventSource, type Via, validInviteToken } from "@/lib/quest";

// The agent answers the request headers almost at once.
const connectLimit = 3000;
// Longest quiet gap before the invite is out (a stage waiting on a model).
const searchLimit = 14000;
// Longest quiet gap once the Helper has the invite (the accept window plus slack).
const waitLimit = 45000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The first sentence, short enough for a card. Model hedging after it is dropped. */
export function firstSentence(value: string, limit = 96): string {
  const flat = value.replace(/\s+/g, " ").trim();
  const end = flat.search(/[.!?](\s|$)/);
  const sentence = end > 0 ? flat.slice(0, end + 1) : flat;
  if (sentence.length <= limit) return sentence;
  return sentence.slice(0, limit - 1).replace(/[\s,;:]+\S*$/, "") + "…";
}

/** A keyword-match line is bookkeeping, not a reason a person would read. */
function reasonFor(person: Record<string, unknown>): string {
  const reason = text(person.reason).trim();
  const bookkeeping = !reason || /^(matched:|no keyword overlap|model score)/i.test(reason);
  return firstSentence(bookkeeping ? text(person.notes) : reason);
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
    evidence: reasonFor(person),
    detail: [text(person.role), text(person.company)].filter(Boolean).map((part) => part.replace(/^./, (letter) => letter.toUpperCase())).join(" · "),
    colour: colours[index % colours.length],
  }));
}

function cents(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid agent reward");
  return value;
}

function via(value: unknown): Via {
  return value === "email" || value === "sms" || value === "linkedin" ? value : "link";
}

export interface Frame {
  event: string;
  data: unknown;
}

export type FrameResult = { event?: QuestEvent; end?: boolean; limit?: number };

/** Turns the redacted agent frames into screen events. One mapper follows one run. */
export function createFrameMapper() {
  let scout = "";
  let helper = "";
  let requester = "";

  return function map(frame: Frame): FrameResult {
    if (frame.event === "end") return { end: true };
    if (frame.event !== "step") return {};
    const payload = record(frame.data);
    const evidence = record(payload.evidence);

    switch (payload.stage) {
      case "scouts": {
        const ranked = candidates(evidence, "Scout");
        scout = ranked[0].name;
        return { event: { kind: "scouts_ranked", candidates: ranked } };
      }
      case "helpers": {
        const ranked = candidates(evidence, "Helper");
        helper = ranked[0].name;
        return { event: { kind: "helpers_ranked", via: scout, candidates: ranked } };
      }
      case "invite": {
        const url = new URL(text(evidence.link));
        const token = url.pathname.split("/").at(-1);
        if (!validInviteToken(token)) throw new Error("Invalid agent invite");
        requester = text(evidence.requester);
        return {
          limit: waitLimit,
          event: { kind: "ask_sent", scout, helper, invite: token, via: via(evidence.via), requester, vouch: text(evidence.vouch) || undefined },
        };
      }
      case "accept": {
        const model = evidence.actor === "model";
        return { event: { kind: "helper_accepted", helper, by: model ? "demo" : "phone", line: model ? text(payload.summary) || undefined : undefined } };
      }
      case "checkin":
        return { event: { kind: "check_in_confirmed", method: "PIN" } };
      case "reward": {
        const total = cents(evidence.total_cents);
        const helperPay = cents(evidence.helper_cents);
        const scoutPay = cents(evidence.scout_cents);
        if (evidence.currency !== "CAD" || evidence.simulated !== true || helperPay + scoutPay !== total) {
          throw new Error("Invalid agent split");
        }
        return { event: { kind: "reward_split", total, helper: helperPay, scout: scoutPay, currency: "CAD" } };
      }
      case "error":
      case "cancel":
        throw new Error("Agent stopped the run");
    }
    return {};
  };
}

export const streamAgent: QuestEventSource = async function* (ask, signal, resume) {
  if (resume.cursor > 0) throw new Error("A live run cannot resume");
  const deadline = new AbortController();
  const combined = AbortSignal.any([signal, deadline.signal]);
  let timer = setTimeout(() => deadline.abort(new Error(`no answer from the agent in ${connectLimit}ms`)), connectLimit);
  let limit = searchLimit;
  const map = createFrameMapper();

  try {
    const response = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ ask }),
      signal: combined,
    });
    if (!response.ok || response.status === 204 || !response.body) throw new Error("Agent is unavailable");
    questIdListener?.(response.headers.get("X-Quest-Id") ?? "");

    clearTimeout(timer);
    timer = setTimeout(() => deadline.abort(new Error(`agent quiet for ${limit}ms`)), limit);
    for await (const frame of readEventStream(response.body)) {
      const result = map(frame);
      if (result.end) return;
      if (result.limit) limit = result.limit;
      clearTimeout(timer);
      if (result.event) yield result.event;
      timer = setTimeout(() => deadline.abort(new Error(`agent quiet for ${limit}ms`)), limit);
    }
  } finally {
    clearTimeout(timer);
    deadline.abort();
  }
};

let questIdListener: ((id: string) => void) | undefined;

/** The run page learns the quest id from the stream so it can link the stage view. */
export function onQuestId(listener: ((id: string) => void) | undefined) {
  questIdListener = listener;
}
