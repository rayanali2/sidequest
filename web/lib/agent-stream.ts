import { readEventStream, type EventFrame } from "@/lib/event-stream";
import { type QuestEvent, type QuestEventSource } from "@/lib/quest";

const waitLimit = 3000;

function toQuestEvent(frame: EventFrame): QuestEvent | undefined {
  if (frame.event === "error") throw new Error("Agent stream failed");
  if (frame.data === null || typeof frame.data !== "object") return;
  const payload = frame.data as Record<string, unknown>;
  const kind = frame.event === "message" ? payload.kind : frame.event;
  switch (kind) {
    case "scouts_ranked":
    case "helpers_ranked":
    case "ask_sent":
    case "helper_accepted":
    case "check_in_confirmed":
    case "reward_split":
      return { ...payload, kind } as QuestEvent;
    default:
      return;
  }
}

export const streamAgent: QuestEventSource = async function* (ask, signal) {
  const deadline = new AbortController();
  const combined = AbortSignal.any([signal, deadline.signal]);
  let timer = setTimeout(() => deadline.abort(), waitLimit);

  try {
    const response = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ ask }),
      signal: combined,
    });
    if (!response.ok || !response.body) throw new Error("Agent is unavailable");

    for await (const frame of readEventStream(response.body)) {
      const event = toQuestEvent(frame);
      if (!event) continue;
      clearTimeout(timer);
      yield event;
      timer = setTimeout(() => deadline.abort(), waitLimit);
    }
  } finally {
    clearTimeout(timer);
    deadline.abort();
  }
};
