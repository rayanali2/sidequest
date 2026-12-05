import { backendMode } from "@/lib/backend";
import { djangoBase, djangoQuestId } from "@/lib/django/client";
import { requesterHeaders } from "@/lib/django/identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// What the requester's own screen asks of Django for the quest it started. The web server holds the
// requester's credentials; the browser sends only the web quest id.
//   scout-link    the link to hand the Scout (the one-button run emails it and keeps only a hash)
//   checkin-code  the check-in PIN, valid for ttl_seconds; each call replaces the last code
//   confirm       "the favor happened" from the requester's side; the quest completes when the Helper confirms too
//   cancel        any time before completion: links stop working, no reward goes out, any card hold is released
//   reschedule    a new time or place, before check-in: {"window_start", "window_end", "location"}
//   hold          hold the reward on a Stripe test card (test mode only; the server confirms it, no card form)
//   card          start a hold to be confirmed in Stripe's own card form (Payment Element, test mode):
//                 returns the PaymentIntent's client secret and the publishable key, nothing else
//   run           press the one button on a quest that already exists (after the hold)
const actions = new Set(["scout-link", "checkin-code", "confirm", "cancel", "reschedule", "hold", "card", "run"]);
// Stripe's own test PaymentMethods: one that works and one that is declined. Never a real card.
const testCards = new Set(["pm_card_visa", "pm_card_chargeDeclined"]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params;
  if (backendMode() !== "django") return new Response(null, { status: 404 });
  if (!/^q_[0-9a-f]{16}$/.test(id) || !actions.has(action)) return new Response(null, { status: 400 });
  try {
    const who = await requesterHeaders();
    const uuid = await djangoQuestId(id, who);
    if (!uuid) return new Response(null, { status: 404 });
    let body = action === "confirm" || action === "reschedule" ? await request.text() : "";
    if (action === "hold") {
      const wanted = ((await request.json().catch(() => null)) as { test_card?: unknown } | null)?.test_card;
      body = JSON.stringify({ test_card: typeof wanted === "string" && testCards.has(wanted) ? wanted : "pm_card_visa" });
    }
    const path = action === "hold" || action === "card" ? "payment" : action;
    const result = await fetch(`${djangoBase()}/api/quests/${uuid}/${path}`, {
      method: "POST",
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...who },
      body: body || undefined,
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
    });
    let text = await result.text();
    if (result.ok && (action === "hold" || action === "card" || action === "run" || action === "reschedule")) {
      // Only what the screen shows. The quest record stays on the server; the client secret goes to this
      // requester's browser only for the card form, which is what Stripe designed it for.
      const data = JSON.parse(text || "{}") as Record<string, unknown>;
      const held = { status: data.status, error: data.error ?? null, message: data.message ?? "" };
      text = JSON.stringify(
        action === "hold" ? held
          : action === "card" ? { ...held, client_secret: data.client_secret ?? null, publishable_key: data.publishable_key ?? null }
          : { status: data.status },
      );
    }
    return new Response(text || null, {
      status: result.status,
      headers: { "Content-Type": result.headers.get("Content-Type") ?? "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
