import { readEventStream } from "@/lib/event-stream";
import { validPhoto } from "@/lib/people";
import { type Act, type Candidate, type DemoMode, type Found, type QuestEvent, type QuestEventSource, type Via, validInviteToken } from "@/lib/quest";
import { onWake } from "@/lib/wake-lock";

// The agent answers the request headers almost at once.
let connectLimit = 3000;

/**
 * How long to wait for a run to start before giving up on the backend. The agent answers at once, so 3 s
 * is plenty there. Django creates the quest first, and with a live model that includes screening the ask:
 * several seconds. Giving up early there played the bundled demo over a quest that was never created.
 */
export function setConnectPatience(ms: number) {
  connectLimit = ms;
}
// Longest quiet gap before the invite is out (a stage waiting on a model).
const searchLimit = 14000;
// Longest quiet gap once the Helper has the invite: the accept window (the stage runs 30 s), the extra time a phone
// that has the link open is given (20 s), and the stand-in's check-in, with slack.
const waitLimit = 90000;
// Human mode waits on a real phone, so only the agent's own timeout ends the wait.
const humanWaitLimit = 2 * 60 * 60 * 1000;
// The agent sends a heartbeat every 15 seconds. This much silence means the connection died.
const silenceLimit = 40000;
// Simulated runs give up on a lost connection quickly and carry on with the bundled run.
const simulatedRetries = 3;
// Human runs keep trying for about this long, because a real run cannot be replayed from the fixture.
const humanRetryMs = 10 * 60 * 1000;

/** The backend said no before the run began (screened out, Stripe down). The screen says why; it never plays the bundled run instead. */
export class RunRefused extends Error {
  constructor(readonly code: string, readonly detail: string) {
    super("Run refused: " + code);
  }
}

/** The quest exists but its reward must be held on a card first (Stripe test mode). The screen offers the hold, then follows the quest. */
export class PaymentNeeded extends Error {
  constructor(readonly questId: string, readonly split: { total_cents: number; helper_cents: number; scout_cents: number; currency: string }) {
    super("Payment needed");
  }
}

async function refused(response: Response): Promise<Error | undefined> {
  if (!response.headers.get("content-type")?.includes("application/json")) return undefined;
  const body = (await response.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown }; quest?: unknown; payment?: Record<string, unknown> } | null;
  const code = typeof body?.error?.code === "string" ? body.error.code : "";
  if (!code) return undefined;
  const cents = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
  if (response.status === 402 && typeof body?.quest === "string" && questIdPattern.test(body.quest)) {
    const pay = body.payment ?? {};
    return new PaymentNeeded(body.quest, { total_cents: cents(pay.total_cents), helper_cents: cents(pay.helper_cents), scout_cents: cents(pay.scout_cents), currency: typeof pay.currency === "string" ? pay.currency : "CAD" });
  }
  return new RunRefused(code, typeof body?.error?.message === "string" ? body.error.message : "");
}

/** The live run ended in human mode. The screen must say so, never play the bundled run in its place. */
export class HumanRunStopped extends Error {
  constructor(readonly reason: "expired" | "stopped" | "cancelled" | "lost") {
    super(`Human run ${reason}`);
  }
}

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
  // Prefer ending on a whole clause over a trailing "…" that cuts a thought in half.
  const head = sentence.slice(0, limit);
  const clause = Math.max(head.lastIndexOf(","), head.lastIndexOf(";"), head.lastIndexOf(":"));
  if (clause >= limit * 0.45) return head.slice(0, clause) + ".";
  return sentence.slice(0, limit - 1).replace(/[\s,;:]+\S*$/, "") + "…";
}

/**
 * The line under a name must not say the name again. "Sofia Reyes is a CEO of Northwind Labs and personally known to Emma."
 * under the headline "Sofia Reyes" reads as "CEO of Northwind Labs and personally known to Emma." The words are the agent's;
 * only the repeated subject and a leading article go.
 */
export function tidyReason(name: string, reason: string): string {
  // A model's "so ..." afterthought restates the ask; the screen already shows the ask.
  const flat = reason.replace(/\s+/g, " ").trim().replace(/,?\s+(?:so|which means|meaning)\s.+?([.!?])?$/i, ".");
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const subject = [parts.join(" "), parts[0]].filter(Boolean).map(escape).join("|");
  if (!subject) return flat;
  const rest = flat.replace(new RegExp(`^(?:${subject})(?:'s)?\\s+(?:is|was)\\s+(?:(?:a|an|the)\\s+)?`, "i"), "").replace(new RegExp(`^(?:${subject})\\s+(?=[a-z])`, "i"), "");
  if (!rest || rest === flat) return flat;
  return rest.replace(/^./, (letter) => letter.toUpperCase());
}

/** A keyword-match line is bookkeeping, not a reason a person would read. */
function reasonFor(person: Record<string, unknown>): string {
  const reason = text(person.reason).trim();
  const bookkeeping = !reason || /^(matched:|no keyword overlap|model score)/i.test(reason);
  return tidyReason(text(person.name), firstSentence(bookkeeping ? text(person.notes) : reason));
}

/** The redacted one-line finding of a live lookup, checked again here: short, with a host, and nothing that looks like contact details. */
function foundOf(value: unknown): { found?: Found } {
  const row = record(value);
  const line = text(row.text);
  const host = text(row.host);
  if (!line || line.length > 90 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /@|https?:|www\./i.test(line) || /\d[\d\s().-]{6,}\d/.test(line)) return {};
  return { found: { text: line, host } };
}

function acts(value: unknown): Act[] {
  if (!Array.isArray(value)) return [];
  return value.map(record).flatMap((row) => {
    const id = text(row.id);
    if (!["understand", "rank", "lookup", "draft", "channel", "summary"].includes(id)) return [];
    return [{ id: id as Act["id"], tool: text(row.tool), model: text(row.model), ms: typeof row.ms === "number" ? row.ms : 0, live: row.live === true }];
  });
}

/** The scenario names a photo by its public path (/people/x.jpg); the screens know it by file name. */
function photoFile(value: unknown): string | undefined {
  const file = text(value).replace(/^\/?people\//, "");
  return validPhoto(file) ? file : undefined;
}

function candidates(evidence: Record<string, unknown>, role: Candidate["role"]): Candidate[] {
  const chosen = text(record(evidence.chosen).name);
  const ranked = Array.isArray(evidence.ranked) ? evidence.ranked.map(record) : [];
  if (!chosen) throw new Error("Agent found no match");
  const ordered = [record(evidence.chosen), ...ranked.filter((person) => text(person.name) !== chosen)];
  return ordered.filter((person) => text(person.name)).map((person, index) => ({
    id: `${role}-${index}-${text(person.name)}`,
    name: text(person.name),
    role,
    rank: index + 1,
    evidence: reasonFor(person),
    detail: [text(person.role), text(person.company)].filter(Boolean).map((part) => part.replace(/^./, (letter) => letter.toUpperCase())).join(" · "),
    photo: photoFile(person.photo),
    score: typeof person.score === "number" ? person.score : undefined,
  }));
}

/** The agent writes a drafted line as "Name: words". On screen the face already says who is speaking. */
function spoken(line: string, speaker: string): string {
  const prefix = speaker.trim().toLowerCase() + ":";
  return speaker && line.trim().toLowerCase().startsWith(prefix) ? line.trim().slice(prefix.length).trim() : line;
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

export type FrameResult = {
  event?: QuestEvent;
  end?: boolean;
  limit?: number;
  /** The agent ended the run without a receipt. */
  stopped?: "expired" | "stopped" | "cancelled";
};

export interface FrameMapper {
  (frame: Frame): FrameResult;
  /** Known once the invite arrives. */
  readonly mode: DemoMode | undefined;
  readonly rewarded: boolean;
}

/** Turns the redacted agent frames into screen events. One mapper follows one run. */
export function createFrameMapper(): FrameMapper {
  let scout = "";
  let helper = "";
  let requester = "";
  let mode: DemoMode | undefined;
  let rewarded = false;
  let linkless = false;

  function map(frame: Frame): FrameResult {
    if (frame.event === "end") return { end: true };
    if (frame.event !== "step") return {};
    const payload = record(frame.data);
    const evidence = record(payload.evidence);

    switch (payload.stage) {
      case "start":
        // The Django adapter says up front that a person answers, so the wait for the Scout is not
        // cut off at the stage's search limit and a live run is never replayed from the bundle.
        if (evidence.mode !== "human") return {};
        mode = "human";
        linkless = true;
        return { limit: humanWaitLimit };
      case "structure": {
        const summary = text(evidence.summary);
        return summary ? { event: { kind: "ask_understood", summary, acts: acts(evidence.acts) } } : {};
      }
      case "discover":
        return { event: { kind: "agent_act", acts: acts(evidence.acts), ...foundOf(evidence.found) } };
      case "summary": {
        const sentence = text(payload.summary);
        return sentence ? { event: { kind: "outcome", text: sentence, acts: acts(evidence.acts) } } : {};
      }
      case "payment": {
        const id = (value: unknown) => (typeof value === "string" && /^[a-z]{2,3}_[\w]{4,70}$/.test(value) ? value : "");
        const paymentIntent = id(evidence.payment_intent);
        return paymentIntent ? { event: { kind: "payment", paymentIntent, helperTransfer: id(evidence.helper_transfer), scoutTransfer: id(evidence.scout_transfer) } } : {};
      }
      case "reroute": {
        // The first Scout passed; another is being asked (Django runs). Not a step of its own.
        const next = text(evidence.scout);
        if (next) {
          scout = next;
          rerouteListener?.(next);
        }
        return {};
      }
      case "scouts": {
        const ranked = candidates(evidence, "Scout");
        scout = ranked[0].name;
        return { event: { kind: "scouts_ranked", candidates: ranked, acts: acts(evidence.acts) } };
      }
      case "helpers": {
        const ranked = candidates(evidence, "Helper");
        helper = ranked[0].name;
        return { event: { kind: "helpers_ranked", via: scout, candidates: ranked, acts: acts(evidence.acts) } };
      }
      case "invite": {
        // Django keeps the Helper link with the Scout, so a requester run may have no link to show.
        const link = text(evidence.link);
        const token = link || !linkless ? new URL(link).pathname.split("/").at(-1) : undefined;
        if ((link || !linkless) && !validInviteToken(token)) throw new Error("Invalid agent invite");
        requester = text(evidence.requester);
        mode = evidence.mode === "human" ? "human" : "simulated";
        const share = record(evidence.split).helper_cents;
        return {
          limit: mode === "human" ? humanWaitLimit : waitLimit,
          event: {
            kind: "ask_sent",
            scout,
            helper,
            invite: token,
            via: via(evidence.via),
            requester,
            vouch: spoken(text(evidence.vouch), scout) || undefined,
            vouchBy: evidence.vouch_by === "scout" ? "scout" : undefined,
            message: text(evidence.message) || undefined,
            acts: acts(evidence.acts),
            mode,
            pin: mode === "human" ? text(evidence.pin) || undefined : undefined,
            share: typeof share === "number" && Number.isSafeInteger(share) && share >= 0 ? share : undefined,
            place: text(evidence.place) || undefined,
            time: text(evidence.time) || undefined,
          },
        };
      }
      case "accept": {
        const model = evidence.actor === "model";
        // A phone's yes in a simulated run makes it the Helper: the run now waits on its PIN, so it is never replayed from the bundle.
        const takeover = !model && evidence.takeover === true;
        if (takeover) mode = "human";
        return {
          ...(takeover ? { limit: humanWaitLimit } : {}),
          event: {
            kind: "helper_accepted",
            helper,
            by: model ? "demo" : "phone",
            line: model ? spoken(text(payload.summary), helper) || undefined : undefined,
            pin: takeover ? text(evidence.pin) || undefined : undefined,
          },
        };
      }
      case "checkin":
        return { event: { kind: "check_in_confirmed", method: evidence.method === "QR" ? "QR" : "PIN" } };
      case "reward": {
        const total = cents(evidence.total_cents);
        const helperPay = cents(evidence.helper_cents);
        const scoutPay = cents(evidence.scout_cents);
        if (evidence.currency !== "CAD" || evidence.simulated !== true || helperPay + scoutPay !== total) {
          throw new Error("Invalid agent split");
        }
        rewarded = true;
        return {
          event: {
            kind: "reward_split", total, helper: helperPay, scout: scoutPay, currency: "CAD",
            // Django names both once the Helper has said yes; the agent's run keeps the names it already showed.
            ...(text(evidence.helper_name) ? { helperName: text(evidence.helper_name) } : {}),
            ...(text(evidence.scout_name) ? { scoutName: text(evidence.scout_name) } : {}),
            ...(Array.isArray(evidence.withheld) && evidence.withheld.length
              ? { withheld: evidence.withheld.filter((role): role is "HELPER" | "SCOUT" => role === "HELPER" || role === "SCOUT") }
              : {}),
          },
        };
      }
      case "nomatch":
        // Nobody fits. The run ends on this one event; it is not an error and nothing was sent.
        return { event: { kind: "no_match", acts: acts(evidence.acts) } };
      case "expire":
        return { stopped: "expired" };
      case "cancel":
        return { stopped: "cancelled" };
      case "error":
        return { stopped: "stopped" };
    }
    return {};
  }

  return Object.defineProperties(map, {
    mode: { get: () => mode },
    rewarded: { get: () => rewarded },
  }) as FrameMapper;
}

const questIdPattern = /^q_[0-9a-f]{16}$/;

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

/**
 * Follows one run. A dropped connection reopens the same quest from the last event id,
 * so the run is neither lost nor repeated. Only a run that never got an id, or a simulated
 * run that stays unreachable, throws so the caller can carry on with the bundled run.
 * A human run never falls back: it keeps reconnecting, and throws HumanRunStopped when it ends.
 */
const follow = (existing: string): QuestEventSource => async function* (ask, signal, resume) {
  if (resume.cursor > 0) throw new Error("A live run cannot resume");
  const map = createFrameMapper();
  let questId = questIdPattern.test(existing) ? existing : "";
  if (questId) questIdListener?.(questId);
  let lastId = 0;
  let limit = searchLimit;
  let failures = 0;
  let firstFailureAt = 0;

  while (!signal.aborted) {
    const attempt = new AbortController();
    const combined = AbortSignal.any([signal, attempt.signal]);
    let quiet = "";
    let progress: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const armProgress = (ms: number, why: string) => {
      clearTimeout(progress);
      progress = setTimeout(() => { quiet = why; attempt.abort(); }, ms);
    };
    const armSilence = () => {
      clearTimeout(silence);
      silence = setTimeout(() => { quiet ||= "silent"; attempt.abort(); }, silenceLimit);
    };
    let dropped: unknown = new Error("The agent closed the stream");
    // A phone that was backgrounded or offline holds a half-dead stream: reopen it now from the last event id instead of waiting out the silence.
    let woke = false;
    const stopWaking = typeof window === "undefined" ? () => {} : onWake(() => {
      if (!questId || woke) return;
      woke = true;
      attempt.abort();
    });

    try {
      if (!questId) armProgress(connectLimit, `no answer from the agent in ${connectLimit}ms`);
      const response = questId
        ? await fetch(`/api/quests/${questId}/events`, {
          headers: { Accept: "text/event-stream", ...(lastId ? { "Last-Event-ID": String(lastId) } : {}) },
          cache: "no-store",
          signal: combined,
        })
        : await fetch("/api/run", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(runReward ? { ask, reward_cents: runReward } : { ask }),
          signal: combined,
        });
      if (!response.ok && !questId) {
        const why = await refused(response);
        if (why instanceof PaymentNeeded) questIdListener?.(why.questId);
        if (why) throw why;
      }
      if (!response.ok || response.status === 204 || !response.body) throw new Error("Agent is unavailable");
      if (!questId) {
        const id = response.headers.get("X-Quest-Id") ?? "";
        questIdListener?.(id);
        if (questIdPattern.test(id)) questId = id;
      }

      armProgress(limit, `agent quiet for ${limit}ms`);
      armSilence();
      for await (const frame of readEventStream(response.body)) {
        armSilence();
        if (frame.event === "ping") continue;
        const numeric = frame.id && /^\d+$/.test(frame.id) ? Number(frame.id) : 0;
        if (numeric && numeric <= lastId) continue;
        const result = map(frame);
        if (numeric) lastId = numeric;
        failures = 0;
        firstFailureAt = 0;
        if (result.end) {
          if (map.mode === "human" && !map.rewarded) throw new HumanRunStopped("expired");
          return;
        }
        if (result.stopped) {
          if (map.mode === "human") throw new HumanRunStopped(result.stopped);
          throw new Error("Agent stopped the run");
        }
        if (result.limit) limit = result.limit;
        clearTimeout(progress);
        if (result.event) yield result.event;
        armProgress(limit, `agent quiet for ${limit}ms`);
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof HumanRunStopped || error instanceof RunRefused || error instanceof PaymentNeeded) throw error;
      dropped = quiet && quiet !== "silent" ? new Error(quiet) : error;
      // A run that went quiet while the agent was alive is a stall, not a drop: do not wait on it.
      if (quiet && quiet !== "silent" && map.mode !== "human") throw dropped;
    } finally {
      stopWaking();
      clearTimeout(progress);
      clearTimeout(silence);
      attempt.abort();
    }

    // The connection dropped. Reopen the same quest after a short wait.
    if (woke && !signal.aborted) continue;
    if (!questId) throw dropped;
    failures += 1;
    firstFailureAt ||= Date.now();
    if (map.mode === "human") {
      if (Date.now() - firstFailureAt > humanRetryMs) throw new HumanRunStopped("lost");
    } else if (failures > simulatedRetries) {
      throw dropped;
    }
    await wait(Math.min(1000 * failures, 4000), signal);
  }
};

export const streamAgent: QuestEventSource = follow("");

/** Follows a quest that already exists and is running (a Django quest after its reward was held). */
export const streamQuest = (id: string): QuestEventSource => follow(id);

let rerouteListener: ((scout: string) => void) | undefined;

/** Called when the quest moves on to another Scout, with that Scout's name. One listener at a time. */
export function onReroute(listener: ((scout: string) => void) | undefined) {
  rerouteListener = listener;
}

let questIdListener: ((id: string) => void) | undefined;

/** The run page learns the quest id from the stream so it can link the stage view. */
/** The cash reward the Requester picked, sent with the next run (Django runs; the agent reads it from the ask). */
let runReward: number | undefined;
export function setRunReward(cents: number | undefined) {
  runReward = cents;
}

export function onQuestId(listener: ((id: string) => void) | undefined) {
  questIdListener = listener;
}
