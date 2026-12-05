import { redactedStream } from "@/lib/redact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Follows one quest by id, replaying its events from the start. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  if (!base) return new Response(null, { status: 204 });
  if (!/^q_[0-9a-f]{16}$/.test(id)) return new Response(null, { status: 400 });
  try {
    const stream = await fetch(base + "/quests/" + id + "/events", {
      headers: { Accept: "text/event-stream" },
      cache: "no-store",
      signal: request.signal,
    });
    if (!stream.ok || !stream.body || !stream.headers.get("content-type")?.includes("text/event-stream")) {
      return new Response(null, { status: stream.status === 404 ? 404 : 502 });
    }
    return new Response(redactedStream(stream.body), {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
