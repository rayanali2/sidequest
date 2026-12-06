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

/** A file under /people/ only. A full URL is reduced to that file name; anything else is dropped. */
function photoFile(value: unknown): string {
  const raw = text(value);
  if (!/\/people\//i.test(raw)) return "";
  const name = (raw.split("/").pop() ?? "").split("?")[0];
  return /^[\w.-]{1,80}\.(jpe?g|png|webp|avif)$/i.test(name) ? name : "";
}

/** Ranking bookkeeping is not a line a person would read. */
function humanReason(value: string): string {
  const line = value.replace(/\s+/g, " ").trim();
  if (!line || line.length > 160) return "";
  if (/contact\(s\) match|no clear match|no keyword|matched:|model score/i.test(line)) return "";
  return line;
}

/** Public names from a Django list (display_name, title, company). No contact details. */
function people(value: unknown): Record<string, string>[] {
  if (!Array.isArray(value)) return [];
  const out: Record<string, string>[] = [];
  for (const row of value) {
    const item = record(row);
    const name = text(item.display_name) || text(item.name);
    if (!name) continue;
    const person: Record<string, string> = { name };
    const reason = humanReason(text(item.reason));
    const role = text(item.title) || text(item.role);
    const company = text(item.company);
    const photo = photoFile(item.photo_url) || photoFile(item.photo);
    if (reason) person.reason = reason;
    if (role) person.role = role;
    if (company) person.company = company;
    if (photo) person.photo = photo;
    out.push(person);
    if (out.length === 5) break;
  }
  return out;
}

/**
 * The Scout's name: `scout_picked.data.scout.display_name` since PR #25, and the summary
 * ("Adarsh picked as Scout.") for a log written before that.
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
  let scoutReason = "";
  let scoutPhoto = "";
  let scoutRanked: Record<string, string>[] = [];
  let helper = "";
  let helperRole = "";
  let helperCompany = "";
  let helperPhoto = "";
  let helperRanked: Record<string, string>[] = [];
  let inviteVouch = "";
  let inviteVouchBy = "";
  let standIn = false;
  let channel = "";
  let method = "PIN";
  let finished = false;
  // After both confirm, Django still writes the split, the Stripe charge and Transfers and the closing
  // sentence. The run stays open for them and ends on Django's own `end`, or sooner once nothing more is due.
  let completed = false;
  let summarised = false;
  let held = false;
  let charged = false;
  let released = false;
  // Shares Stripe is done with for now: sent, or waiting until their person connects.
  const settled = new Set<string>();
  let intent = "";
  const transfers: Record<string, string> = {};
  // What was actually given: a share an AI stand-in answered for is withheld (not given, not charged).
  let paid: QuestFacts["split"] = facts.split;
  let withheld: string[] = [];

  const scoutName = () => scout || "Your Scout";
  // Django names the Helper from the Scout's vouch on (route_vouched.data.helper.display_name). A log
  // written before that carries only the title, and the screens then read "Helper said yes."
  const helperName = () => helper || "Helper";

  function evidence(stage: Stage): Record<string, unknown> {
    switch (stage) {
      case "scouts":
        return {
          chosen: {
            name: scoutName(),
            reason: scoutReason || "A friend who agreed to make introductions.",
            ...(scoutPhoto ? { photo: scoutPhoto } : {}),
          },
          ranked: scoutRanked.filter((person) => person.name !== scoutName()),
        };
      case "helpers": {
        const line = helperRole && helperCompany ? `${helperRole} at ${helperCompany}` : helperRole || `${scoutName()} vouched for them.`;
        return {
          chosen: {
            name: helperName(),
            role: helperRole,
            company: helperCompany,
            reason: line,
            ...(helperPhoto ? { photo: helperPhoto } : {}),
          },
          ranked: helperRanked.filter((person) => person.name !== helperName()),
        };
      }
      case "invite":
        // Django keeps the Helper link with the Scout, so the requester has none to show.
        // The Scout's own words, once the invite has gone out, are the line under the wait.
        return {
          mode: "human",
          link: "",
          via: channel === "SEND_FOR_ME" ? "email" : "link",
          requester: facts.requester,
          ...(inviteVouch ? { vouch: inviteVouch, ...(inviteVouchBy ? { vouch_by: inviteVouchBy } : {}) } : {}),
        };
      case "accept":
        return { actor: standIn ? "model" : "human" };
      case "checkin":
        return { method };
      case "reward":
        return { ...paid, simulated: true, scout_name: scout, helper_name: helper, ...(withheld.length ? { withheld } : {}) };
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

  /** Closes a completed run: the split if it never came, the Stripe test ids if a charge was made, then `end`. */
  function finish(out: StepFrame[]) {
    if (finished) return;
    reach("reward", out);
    if (intent && charged) {
      const evidence = { mode: "test", payment_intent: intent, helper_transfer: transfers.HELPER ?? "", scout_transfer: transfers.SCOUT ?? "" };
      out.push({ id: ++seq, event: "step", data: { stage: "payment", evidence } });
    }
    out.push({ id: ++seq, event: "end", data: { status: "COMPLETED" } });
    finished = true;
  }

  /**
   * Ends the run as soon as nothing more is due, without waiting for Django's `end`: with no card hold that
   * is the closing sentence; with one, the charge (or release) and each paid share either sent or left
   * waiting for its person to connect Stripe.
   */
  function finishIfSettled(out: StepFrame[]) {
    if (!completed || !done.has("reward") || !summarised) return;
    const owed = [paid && paid.helper_cents > 0 && "HELPER", paid && paid.scout_cents > 0 && "SCOUT"].filter(Boolean) as string[];
    if (!held || released || (charged && owed.every((role) => settled.has(role)))) finish(out);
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
    /** Django's stream said `end`: its log is complete. Emits whatever a completed run still owes. */
    end(): StepFrame[] {
      const out: StepFrame[] = [];
      if (completed) finish(out);
      return out;
    },
    push(event: DjangoEvent): StepFrame[] {
      const out: StepFrame[] = [];
      if (finished) return out;
      switch (event.type) {
        case "scout_picked":
          if (!done.has("scouts")) {
            scout = scoutNameFrom(event);
            scoutReason = humanReason(text(event.data?.reason));
            scoutPhoto = photoFile(record(event.data?.scout).photo_url);
            scoutRanked = people(event.data?.ranked);
            reach("scouts", out);
          } else {
            // The first Scout passed and QuestMaster moved on. The run does not restart, but from here on
            // the next Scout is the one named (the invite, the split), and the requester's screen is told
            // so it can show the link for the right person.
            const next = scoutNameFrom(event);
            if (next && next !== scout) {
              scout = next;
              out.push({ id: ++seq, event: "step", data: { stage: "reroute", evidence: { scout } } });
            }
          }
          break;
        case "route_vouched": {
          // A second one (the Scout changed their pick) updates who is named from here on; the screen
          // never steps back, so it adds no frame.
          const who = record(event.data?.helper);
          helper = text(who.display_name) || helper;
          helperRole = text(who.title);
          helperCompany = text(who.company);
          helperPhoto = photoFile(who.photo_url) || helperPhoto;
          helperRanked = people(event.data?.ranked);
          reach("helpers", out);
          break;
        }
        case "route_accepted":
          helper = text(record(event.data?.helper).display_name) || helper;
          standIn = event.actor_kind === "STAND_IN" || event.data?.stand_in === true || standIn;
          break;
        case "invite_sent": {
          channel = String(event.data?.channel ?? "");
          // The Scout's own words, up to the 280 the API stores. Ranking filters do not apply.
          const words = text(event.data?.vouch);
          if (words) {
            inviteVouch = words;
            inviteVouchBy = event.data?.stand_in === true ? "" : "scout";
          }
          reach("invite", out);
          break;
        }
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
          // The split follows at once as reward_allocated, with what was really given.
          if (heldAccept) flushAccept(out);
          completed = true;
          break;
        case "reward_allocated": {
          const data = record(event.data);
          const cents = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
          withheld = Array.isArray(data.withheld) ? data.withheld.filter((role): role is string => role === "HELPER" || role === "SCOUT") : [];
          const helperCents = data.cash === true && !withheld.includes("HELPER") ? cents(data.helper_cents) : 0;
          const scoutCents = data.cash === true && !withheld.includes("SCOUT") ? cents(data.scout_cents) : 0;
          paid = { total_cents: helperCents + scoutCents, helper_cents: helperCents, scout_cents: scoutCents, currency: text(data.currency) || facts.split.currency };
          if (completed) reach("reward", out);
          finishIfSettled(out);
          break;
        }
        case "outcome_summary":
          // The closing sentence, written from the record. The run screen speaks it.
          if (completed && !summarised && text(event.summary)) {
            reach("reward", out);
            out.push({ id: ++seq, event: "step", data: { stage: "summary", evidence: {}, summary: text(event.summary) } });
          }
          summarised = true;
          finishIfSettled(out);
          break;
        case "payment_authorized":
          held = true;
          intent = text(event.data?.intent) || intent;
          break;
        case "payment_captured":
          charged = true;
          intent = text(event.data?.intent) || intent;
          finishIfSettled(out);
          break;
        case "payment_released":
          released = true;
          finishIfSettled(out);
          break;
        case "reward_transferred":
        case "reward_unclaimed": {
          const role = text(event.data?.role);
          if (role && event.type === "reward_transferred") transfers[role] = text(event.data?.transfer);
          if (role) settled.add(role);
          finishIfSettled(out);
          break;
        }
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
