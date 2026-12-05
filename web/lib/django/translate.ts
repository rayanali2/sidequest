/**
 * Django quest events -> the frames the screens already read from the agent.
 *
 * The run screen and the stage view consume `step` frames (stage + evidence) through
 * createFrameMapper in lib/agent-stream.ts. Translating on the server means those components stay
 * as they are. The result is already redacted: only names, roles, the split and flags are set.
 *
 * Django's event log is append-only and ordered, and this translator is deterministic, so replaying
 * a quest from its first event always yields the same frames with the same numbers. A reconnecting
 * client passes the last frame number it saw and the follower skips what it already has.
 *
 * Kept free of imports so it can be exercised directly with `node --test`.
 */

export interface DjangoEvent {
  id: number;
  type: string;
  actor?: string;
  actor_kind?: string;
  summary?: string;
  data?: Record<string, unknown>;
}

export interface StepFrame {
  /** Frame number, 1-based and stable across replays. Sent as the SSE id. */
  id: number;
  event: "step" | "end";
  data: Record<string, unknown>;
}

export interface QuestFacts {
  requester: string;
  split: { total_cents: number; helper_cents: number; scout_cents: number; currency: string };
}

const ORDER = ["scouts", "helpers", "invite", "accept", "checkin", "reward"] as const;
type Stage = (typeof ORDER)[number];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * The Scout's name: `scout_picked.data.scout.display_name` since PR #25, and the summary
 * ("Rythm Panchal picked as Scout.") for a log written before that.
 */
export function scoutNameFrom(event: Pick<DjangoEvent, "summary" | "data">): string {
  return text(record(event.data?.scout).display_name) || (/^(.+?) picked as Scout\.?$/.exec(event.summary ?? "")?.[1]?.trim() ?? "");
}

/** "AI stand-in for the Helper: AI stand-in: happy to do it." reads as the stand-in's own words: "Happy to do it." */
export function standInLine(summary: string | undefined): string {
  const words = (summary ?? "").replace(/^AI stand-in for [^:]+:\s*/i, "").replace(/^AI stand-in:\s*/i, "").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "";
}

export function createTranslator(facts: QuestFacts) {
  const done = new Set<Stage>();
  let seq = 0;
  let scout = "";
  let helper = "";
  let helperRole = "";
  let helperCompany = "";
  let standIn = false;
  let channel = "";
  let method = "PIN";
  let finished = false;

  const scoutName = () => scout || "Your Scout";
  // The screens use the first word of a name, so this reads "Helper said yes." The Helper's name is
  // the Scout's to share: Django sends it only on route_accepted, after the screen has asked them.
  const helperName = () => "Helper";

  function evidence(stage: Stage): Record<string, unknown> {
    switch (stage) {
      case "scouts":
        return { chosen: { name: scoutName(), reason: "A friend who agreed to make introductions." }, ranked: [] };
      case "helpers":
        return { chosen: { name: helperName(), role: helperRole, company: helperCompany, reason: `${scoutName()} vouched for them.` }, ranked: [] };
      case "invite":
        // Django keeps the Helper link with the Scout, so the requester has none to show.
        return { mode: "human", link: "", via: channel === "SEND_FOR_ME" ? "email" : "link", requester: facts.requester };
      case "accept":
        return { actor: standIn ? "model" : "human" };
      case "checkin":
        return { method };
      case "reward":
        return { ...facts.split, simulated: true, scout_name: scout, helper_name: helper };
    }
  }

  function step(stage: Stage, out: StepFrame[], summary = "") {
    done.add(stage);
    out.push({ id: ++seq, event: "step", data: { stage, evidence: evidence(stage), ...(summary ? { summary } : {}) } });
  }

  /** Emits `stage`, after any earlier stage the log skipped, so the screen's step order always holds. */
  function reach(stage: Stage, out: StepFrame[]) {
    for (const earlier of ORDER.slice(0, ORDER.indexOf(stage) + 1)) {
      if (done.has(earlier)) continue;
      if (earlier === "accept") flushAccept(out);
      else step(earlier, out);
    }
  }

  // An AI stand-in's yes arrives as quest_accepted, then its own words as stand_in_reply a moment later.
  // The accept frame waits for those words so the screen can show them with the AI mark; anything that
  // moves the quest on flushes it, so a stand-in whose reply never comes still shows.
  let heldAccept = false;
  let reply = "";
  function flushAccept(out: StepFrame[]) {
    heldAccept = false;
    step("accept", out, standIn ? reply : "");
  }

  function stop(stage: "expire" | "cancel" | "error", status: string, out: StepFrame[]) {
    out.push({ id: ++seq, event: "step", data: { stage, evidence: {} } });
    out.push({ id: ++seq, event: "end", data: { status } });
    finished = true;
  }

  return {
    /** Sent first on every connection: tells the screen a person, not a stand-in, answers this run. */
    start(): StepFrame {
      return { id: 0, event: "step", data: { stage: "start", evidence: { mode: "human" } } };
    },
    get finished() {
      return finished;
    },
    push(event: DjangoEvent): StepFrame[] {
      const out: StepFrame[] = [];
      if (finished) return out;
      switch (event.type) {
        case "scout_picked":
          // A second Scout after a decline does not restart the run: the screen shows the first one.
          if (!done.has("scouts")) {
            scout = scoutNameFrom(event);
            reach("scouts", out);
          }
          break;
        case "route_vouched": {
          const who = record(event.data?.helper);
          helperRole = text(who.title);
          helperCompany = text(who.company);
          reach("helpers", out);
          break;
        }
        case "route_accepted":
          helper = text(record(event.data?.helper).display_name) || helper;
          standIn = event.actor_kind === "STAND_IN" || event.data?.stand_in === true || standIn;
          break;
        case "invite_sent":
          channel = String(event.data?.channel ?? "");
          reach("invite", out);
          break;
        case "quest_accepted":
          standIn = event.data?.stand_in === true || event.actor_kind === "STAND_IN" || standIn;
          // Hold a stand-in's yes for its words (stand_in_reply); a person's yes shows at once.
          if (standIn && !done.has("accept")) { reach("helpers", out); reach("invite", out); heldAccept = true; }
          else reach("accept", out);
          break;
        case "stand_in_reply":
          // Only the Helper's yes carries a line to show; the Scout's vouch is already on screen as a vouch.
          if (heldAccept && event.data?.action === "accept") {
            reply = standInLine(event.summary);
            flushAccept(out);
          }
          break;
        case "takeover":
          // A person replaced a stand-in's answer. The accept frame cannot be taken back (the run screen
          // never steps backwards), and a yes adds no second quest_accepted, so there is nothing to emit;
          // a person's "no" sends the quest back to the Scout and the run follows to whatever comes next.
          // The stand-in's mark is dropped for what follows.
          standIn = false;
          break;
        case "quest_checked_in":
          if (heldAccept) flushAccept(out);
          method = event.data?.method === "QR" ? "QR" : "PIN";
          reach("checkin", out);
          break;
        case "quest_completed":
          reach("reward", out);
          out.push({ id: ++seq, event: "end", data: { status: "COMPLETED" } });
          finished = true;
          break;
        case "quest_expired":
          stop("expire", "EXPIRED", out);
          break;
        case "quest_cancelled":
          stop("cancel", "CANCELLED", out);
          break;
      }
      return out;
    },
  };
}
