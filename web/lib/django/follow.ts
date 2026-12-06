import { readEventStream } from "@/lib/event-stream";
import { demoReward } from "@/lib/quest";
import { djangoBase, djangoClient, djangoQuestId, webQuestId } from "./client";
import { requesterHeaders } from "./identity";
import { createTranslator, type DjangoEvent, type QuestFacts, type StepFrame } from "./translate";

const encoder = new TextEncoder();

function encode(frame: StepFrame): Uint8Array {
  const id = frame.id > 0 ? `id: ${frame.id}\n` : "";
  return encoder.encode(`${id}event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`);
}

const streamHeaders = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

interface Followed {
  facts: QuestFacts;
  /** Django's SSE view reads the signed viewer token, not the Authorization header. */
  token: string;
}

/** What the translator needs that the event log does not carry: the requester's name and the split. */
async function factsFor(uuid: string, who: Record<string, string>): Promise<Followed | undefined> {
  const client = djangoClient(who);
  const [quest, me] = await Promise.all([client.GET("/api/quests/{quest_id}", { params: { path: { quest_id: uuid } } }), client.GET("/api/me")]);
  if (!quest.data) return undefined;
  const { split } = quest.data;
  return {
    token: quest.data.viewer_token,
    facts: {
      requester: me.data?.display_name || "You",
      split: { total_cents: split.total_cents, helper_cents: split.helper_cents, scout_cents: split.scout_cents, currency: split.currency },
    },
  };
}

/**
 * Follows one Django quest over its SSE stream and re-emits it as step frames.
 * `after` is the last frame number the client already has. Django's stream closes on its own
 * lifetime limit, so this reconnects to it with Last-Event-ID instead of ending the client's.
 */
function follow(uuid: string, { facts, token }: Followed, after: number, request: AbortSignal): ReadableStream<Uint8Array> {
  const translator = createTranslator(facts);
  const stop = new AbortController();
  const signal = AbortSignal.any([request, stop.signal]);

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: StepFrame) => {
        if (frame.id === 0 || frame.id > after) controller.enqueue(encode(frame));
      };
      // A first byte at once, so the browser sees the headers before the first event exists.
      controller.enqueue(encoder.encode(": open\n\n"));
      send(translator.start());
      let last = 0;
      let failures = 0;
      let ended = false;
      try {
        while (!signal.aborted && !translator.finished && !ended) {
          const response = await fetch(`${djangoBase()}/api/quests/${uuid}/events/stream?token=${encodeURIComponent(token)}`, {
            headers: { Accept: "text/event-stream", ...(last ? { "Last-Event-ID": String(last) } : {}) },
            cache: "no-store",
            signal,
          }).catch(() => undefined);
          if (!response?.ok || !response.body) {
            // Django restarting is a pause, not the end of the quest. Give up only after a sustained outage.
            if (++failures > 8) break;
            await new Promise((resolve) => setTimeout(resolve, 1000));
            continue;
          }
          failures = 0;
          for await (const frame of readEventStream(response.body)) {
            if (frame.event === "ping") {
              controller.enqueue(encoder.encode(": ping\n\n"));
              continue;
            }
            if (frame.event === "end") {
              // Django's log is complete: emit what a finished run still owes, then stop for good.
              for (const out of translator.end()) send(out);
              ended = true;
              break;
            }
            const event = frame.data as DjangoEvent;
            if (typeof event?.id === "number") last = Math.max(last, event.id);
            for (const out of translator.push(event)) send(out);
            if (translator.finished) break;
          }
        }
      } catch {
        // An aborted request or a failed read ends this client's stream; it reconnects with Last-Event-ID.
      } finally {
        stop.abort();
        try {
          controller.close();
        } catch {
          // Already closed by the client going away.
        }
      }
    },
    cancel() {
      stop.abort();
    },
  });
}

// Answers from Django that are decisions, not outages: the screen shows them as written.
const refusals = new Set([400, 402, 409, 422, 429, 503]);

/**
 * Django said no before the run began (the ask was screened out, the reward isn't held on a card yet,
 * Stripe is down). Passes on its code and message only. Anything else is an outage: 502, no body.
 */
function refusal(status: number, body: unknown, extra: Record<string, unknown> = {}): Response {
  const error = (body as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
  if (!refusals.has(status) || typeof error?.code !== "string") return new Response(null, { status: 502 });
  const message = typeof error.message === "string" ? error.message : "";
  return Response.json({ error: { code: error.code, message }, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

/** POST /api/run in django mode: create the quest (with the reward the Requester picked), press the one button, and follow the timeline. */
export async function startDjangoRun(ask: string, request: Request, rewardCents: number = demoReward.total): Promise<Response> {
  if (!ask) return new Response(null, { status: 400 });
  const who = await requesterHeaders();
  const client = djangoClient(who);
  const created = await client.POST("/api/quests", {
    body: { ask, mode: "IRL", duration_minutes: 5, reward_type: "CASH", reward_cents: rewardCents, currency: demoReward.currency },
    signal: request.signal,
  });
  if (!created.data) return refusal(created.response.status, created.error);
  const uuid = created.data.id;
  const followed = await factsFor(uuid, who);
  if (!followed) return new Response(null, { status: 502 });

  const started = await client.POST("/api/quests/{quest_id}/run", { params: { path: { quest_id: uuid } }, signal: request.signal });
  if (!started.response.ok) {
    // 402: the reward must be held on a card first. The quest exists, so the screen can hold it and go on.
    const quest = started.response.status === 402 ? { quest: webQuestId(uuid), payment: followed.facts.split } : {};
    return refusal(started.response.status, started.error, quest);
  }

  return new Response(follow(uuid, followed, 0, request.signal), { headers: { ...streamHeaders, "X-Quest-Id": webQuestId(uuid) } });
}

/** GET /api/quests/<id>/events in django mode: replay and follow one quest, resuming after Last-Event-ID. */
export async function followDjangoQuest(id: string, request: Request): Promise<Response> {
  const who = await requesterHeaders();
  const uuid = await djangoQuestId(id, who).catch(() => undefined);
  if (!uuid) return new Response(null, { status: 404 });
  const followed = await factsFor(uuid, who).catch(() => undefined);
  if (!followed) return new Response(null, { status: 502 });
  const last = request.headers.get("last-event-id") ?? "";
  const after = /^\d{1,12}$/.test(last) ? Number(last) : 0;
  return new Response(follow(uuid, followed, after, request.signal), { headers: streamHeaders });
}

/** Whether Django answers, for the idle screen. A run is always a live one, never a stand-in. */
export async function djangoMode(): Promise<"human" | "simulated"> {
  try {
    const health = await fetch(`${djangoBase()}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(1000) });
    return health.ok ? "human" : "simulated";
  } catch {
    return "simulated";
  }
}
