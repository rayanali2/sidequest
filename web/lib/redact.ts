/**
 * The browser gets the story of a run, never the contact book behind it.
 * Only the fields the screens use survive; emails, phones, PINs, tags, and
 * delivery logs stay on the agent.
 */

import { validPhoto } from "@/lib/people";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function str(value: unknown, limit = 200): string {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

function person(value: unknown) {
  const row = record(value);
  return {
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
        },
      };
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
          split: { helper_cents: split.helper_cents, scout_cents: split.scout_cents },
        },
      };
    }
    case "accept": {
      const model = evidence.actor === "model";
      return { ...base, summary: model ? str(event.summary, 300) : "", evidence: { actor: model ? "model" : "human" } };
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
