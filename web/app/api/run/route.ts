import { backendMode } from "@/lib/backend";
import { startDjangoRun } from "@/lib/django/follow";
import { redactedStream } from "@/lib/redact";
import { cleanAsk, demoReward } from "@/lib/quest";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (backendMode() === "django") {
    try {
      return await startDjangoRun(cleanAsk((await request.json()).ask), request);
    } catch {
      return new Response(null, { status: 502 });
    }
  }
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  if (!base) return new Response(null, { status: 204 });

  try {
    const { ask: rawAsk } = await request.json();
    const ask = cleanAsk(rawAsk);
    if (!ask) return new Response(null, { status: 400 });

    const created = await fetch(base + "/quests/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: ask, place: "Toronto", time: "this week", reward: demoReward.total / 100, currency: demoReward.currency }),
      signal: request.signal,
    });
    if (!created.ok) return new Response(null, { status: 502 });

    const { id } = await created.json();
    if (typeof id !== "string" || !id) return new Response(null, { status: 502 });

    const stream = await fetch(base + "/quests/" + encodeURIComponent(id) + "/events", {
      headers: { Accept: "text/event-stream" },
      cache: "no-store",
      signal: request.signal,
    });
    if (!stream.ok || !stream.body || !stream.headers.get("content-type")?.includes("text/event-stream")) {
      return new Response(null, { status: 502 });
    }

    return new Response(redactedStream(stream.body), {
      headers: {
        "X-Quest-Id": id,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
