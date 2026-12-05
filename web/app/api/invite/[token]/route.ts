import { validInviteToken } from "@/lib/quest";

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  const { token } = await params;
  if (!base) return new Response(null, { status: 503 });
  if (!validInviteToken(token)) return new Response(null, { status: 400 });
  try {
    const result = await fetch(base + "/invite/" + encodeURIComponent(token) + "/accept", {
      method: "POST",
      headers: { Accept: "application/json" },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(3000)]),
    });
    if (result.status === 409) {
      // Already accepted. The same phone tapping twice (or retrying after a dropped answer) must still be let in,
      // so say which mode the agent runs in; the page decides whether this phone made the first tap.
      const health: unknown = await fetch(base + "/health", { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
      const mode = health && typeof health === "object" && (health as { mode?: unknown }).mode === "human" ? "human" : "simulated";
      return Response.json({ mode }, { status: 409 });
    }
    if (!result.ok) return new Response(null, { status: result.status === 410 ? 410 : 502 });
    // The phone learns whether it must check in itself (human mode) or a stand-in will (simulated).
    const body: unknown = await result.json().catch(() => null);
    const mode = body && typeof body === "object" && (body as { mode?: unknown }).mode === "human" ? "human" : "simulated";
    return Response.json({ mode });
  } catch {
    return new Response(null, { status: 502 });
  }
}
