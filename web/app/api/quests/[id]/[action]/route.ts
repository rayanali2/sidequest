import { backendMode } from "@/lib/backend";
import { djangoBase, djangoHeaders, djangoQuestId } from "@/lib/django/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// What the requester's own screen asks of Django for the quest it started. The web server holds the
// requester's credentials; the browser sends only the web quest id.
//   scout-link    the link to hand the Scout (the one-button run emails it and keeps only a hash)
//   checkin-code  the check-in PIN, valid for ttl_seconds; each call replaces the last code
//   confirm       "the favor happened" from the requester's side; the quest completes when the Helper confirms too
//   cancel        any time before completion: links stop working, no reward goes out, any card hold is released
const actions = new Set(["scout-link", "checkin-code", "confirm", "cancel"]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params;
  if (backendMode() !== "django") return new Response(null, { status: 404 });
  if (!/^q_[0-9a-f]{16}$/.test(id) || !actions.has(action)) return new Response(null, { status: 400 });
  try {
    const uuid = await djangoQuestId(id);
    if (!uuid) return new Response(null, { status: 404 });
    const body = action === "confirm" ? await request.text() : "";
    const result = await fetch(`${djangoBase()}/api/quests/${uuid}/${action}`, {
      method: "POST",
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...djangoHeaders() },
      body: body || undefined,
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
    });
    const text = await result.text();
    return new Response(text || null, {
      status: result.status,
      headers: { "Content-Type": result.headers.get("Content-Type") ?? "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
