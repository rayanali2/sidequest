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

/** "Rythm Panchal picked as Scout." -> "Rythm Panchal". Django does not send the name as a field yet. */
export function scoutNameFrom(summary: string | undefined): string {
  return /^(.+?) picked as Scout\.?$/.exec(summary ?? "")?.[1]?.trim() ?? "";
}

export function createTranslator(facts: QuestFacts) {
  const done = new Set<Stage>();
  let seq = 0;
  let scout = "";
  let channel = "";
  let finished = false;

  const scoutName = () => scout || "Your Scout";
  // The screens use the first word of a name, so this reads "Helper said yes."
  const helperName = () => "Helper";

  function evidence(stage: Stage): Record<string, unknown> {
    switch (stage) {
      case "scouts":
        return { chosen: { name: scoutName(), reason: "A friend who agreed to make introductions." }, ranked: [] };
      case "helpers":
        return { chosen: { name: helperName(), reason: `${scoutName()} vouched for them.` }, ranked: [] };
      case "invite":
        // Django keeps the Helper link with the Scout, so the requester has none to show.
        return { mode: "human", link: "", via: channel === "SEND_FOR_ME" ? "email" : "link", requester: facts.requester };
      case "accept":
        return { actor: "human" };
      case "checkin":
        return {};
      case "reward":
        return { ...facts.split, simulated: true };
    }
  }

  function step(stage: Stage, out: StepFrame[]) {
    done.add(stage);
    out.push({ id: ++seq, event: "step", data: { stage, evidence: evidence(stage) } });
  }

  /** Emits `stage`, after any earlier stage the log skipped, so the screen's step order always holds. */
  function reach(stage: Stage, out: StepFrame[]) {
    for (const earlier of ORDER.slice(0, ORDER.indexOf(stage) + 1)) if (!done.has(earlier)) step(earlier, out);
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
            scout = scoutNameFrom(event.summary);
            reach("scouts", out);
          }
          break;
        case "route_vouched":
          reach("helpers", out);
          break;
        case "invite_sent":
          channel = String(event.data?.channel ?? "");
          reach("invite", out);
          break;
        case "quest_accepted":
          reach("accept", out);
          break;
        case "quest_checked_in":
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
