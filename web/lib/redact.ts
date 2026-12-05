/**
 * The browser gets the story of a run, never the contact book behind it.
 * Only the fields the screens use survive; emails, phones, PINs, tags, and
 * delivery logs stay on the agent.
 */

import { foundFact } from "@/lib/found";
import { validPhoto } from "@/lib/people";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function str(value: unknown, limit = 200): string {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

const actIds = new Set(["understand", "rank", "lookup", "draft", "channel", "summary"]);

/** Which tool acted and how long it took. Nothing else about the call leaves the agent. */
function acts(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 4).map(record).flatMap((row) => {
    const id = str(row.id, 12);
    if (!actIds.has(id)) return [];
    const ms = typeof row.ms === "number" && Number.isFinite(row.ms) ? Math.max(0, Math.min(600000, Math.round(row.ms))) : 0;
    return [{ id, tool: str(row.tool, 24), model: str(row.model, 60), ms, live: row.live === true }];
  });
}

function foundWith(evidence: Record<string, unknown>) {
  const found = foundFact(evidence.enrichment, acts(evidence.acts));
  return found ? { found } : {};
}

function person(value: unknown) {
  const row = record(value);
  return {
    score: typeof row.score === "number" && Number.isFinite(row.score) ? Math.max(0, Math.min(100, Math.round(row.score))) : undefined,
    name: str(row.name, 80),
    role: str(row.role, 80),
    company: str(row.company, 80),
    reason: str(row.reason),
    notes: str(row.notes),
    // A plain file name from web/public/people/. Anything else is dropped here and again on the screen.
    photo: validPhoto(row.photo) ? row.photo : "",
  };
}

export function redactStep(raw: unknown): unknown | null {
  const event = record(raw);
  const evidence = record(event.evidence);
  const base = { id: event.id, stage: event.stage };
  switch (event.stage) {
    case "scouts":
    case "helpers":
      return {
        ...base,
        evidence: {
          chosen: person(evidence.chosen),
          ranked: Array.isArray(evidence.ranked) ? evidence.ranked.slice(0, 5).map(person) : [],
          acts: acts(evidence.acts),
        },
      };
    case "structure":
      return { ...base, evidence: { summary: str(record(evidence.structured).summary, 200), acts: acts(evidence.acts) } };
    case "discover":
      // That a lookup ran, and when it was live the one short line it found with its source. The rest of the profile stays on the agent.
      if (!Array.isArray(evidence.acts) || evidence.acts.length === 0) return null;
      return { ...base, evidence: { acts: acts(evidence.acts), ...foundWith(evidence) } };
    case "summary":
      return { ...base, summary: str(event.summary, 300), evidence: { acts: acts(evidence.acts) } };
    case "invite": {
      const split = record(evidence.split);
      const human = evidence.mode === "human";
      return {
        ...base,
        evidence: {
          mode: human ? "human" : "simulated",
          // Only a real phone needs the PIN, so the requester can read it out. A stand-in run never shows one.
          pin: human ? str(evidence.pin, 8) : "",
          link: str(evidence.link, 700),
          via: str(evidence.via, 20),
          requester: str(evidence.requester, 80),
          vouch: str(evidence.vouch, 400),
          // A line a Scout typed for a person in the room, not one a model wrote.
          ...(evidence.vouch_by === "scout" ? { vouch_by: "scout" } : {}),
          message: str(evidence.message, 400),
          // Where and when, for the Helper's phone.
          place: str(evidence.place, 80),
          time: str(evidence.time, 80),
          acts: acts(evidence.acts),
          split: { helper_cents: split.helper_cents, scout_cents: split.scout_cents },
        },
      };
    }
    case "accept": {
      const model = evidence.actor === "model";
      // A phone that says yes in a simulated run is the Helper and checks in itself, so the requester needs the PIN to read out.
      const takeover = !model && evidence.takeover === true;
      return {
        ...base,
        summary: model ? str(event.summary, 300) : "",
        evidence: { actor: model ? "model" : "human", ...(takeover ? { takeover: true, pin: str(evidence.pin, 8) } : {}) },
      };
    }
    case "checkin":
      return { ...base, evidence: {} };
    case "reward":
      return {
        ...base,
        evidence: {
          total_cents: evidence.total_cents,
          helper_cents: evidence.helper_cents,
          scout_cents: evidence.scout_cents,
          currency: evidence.currency,
          simulated: evidence.simulated,
        },
      };
    case "payment":
      // Stripe test-mode ids only, for the receipt. Never an amount, an account or a key.
      return {
        ...base,
        evidence: {
          mode: "test",
          payment_intent: str(evidence.payment_intent, 80),
          helper_transfer: str(evidence.helper_transfer, 80),
          scout_transfer: str(evidence.scout_transfer, 80),
        },
      };
    case "nomatch":
      // The headline is all the screen needs. The closest person stays on the agent.
      return { ...base, evidence: { acts: acts(evidence.acts) } };
    case "error":
    case "cancel":
    case "expire":
      return { ...base, evidence: {} };
    default:
      return null;
  }
}

/** Re-frames an agent event stream, passing only redacted `step` frames and the `end` frame. */
export function redactedStream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";

  function emit(frame: string, controller: TransformStreamDefaultController<Uint8Array>) {
    let event = "message";
    let id = "";
    const data: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("id:")) id = line.slice(3).trim();
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    // A comment-only frame is the agent's heartbeat. Pass it on so a dead link shows up as silence.
    if (!data.length) {
      if (frame.split(/\r?\n/).some((line) => line.startsWith(": ping"))) controller.enqueue(encoder.encode(": ping\n\n"));
      return;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(data.join("\n")); } catch { return; }
    let out: unknown = null;
    if (event === "step") out = redactStep(parsed);
    else if (event === "end") out = { status: str(record(parsed).status, 20) };
    if (out === null) return;
    controller.enqueue(encoder.encode(`${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(out)}\n\n`));
  }

  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    // Send a first byte at once so the browser sees the headers before the first event exists.
    start(controller) {
      controller.enqueue(encoder.encode(": open\n\n"));
    },
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      let match: RegExpMatchArray | null;
      while ((match = buffer.match(/\r?\n\r?\n/))) {
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice((match.index ?? 0) + match[0].length);
        emit(frame, controller);
      }
    },
  }));
}
