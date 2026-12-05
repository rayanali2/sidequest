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
    if (!result.ok) return new Response(null, { status: result.status === 409 || result.status === 410 ? result.status : 502 });
    // The phone learns whether it must check in itself (human mode) or a stand-in will (simulated).
    const body: unknown = await result.json().catch(() => null);
    const mode = body && typeof body === "object" && (body as { mode?: unknown }).mode === "human" ? "human" : "simulated";
    return Response.json({ mode });
  } catch {
    return new Response(null, { status: 502 });
  }
}
