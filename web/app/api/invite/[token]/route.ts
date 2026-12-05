import { validInviteToken } from "@/lib/quest";

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  if (!base) return new Response(null, { status: 503 });
  if (!validInviteToken(token)) return new Response(null, { status: 400 });
  try {
    const result = await fetch(base + "/invite/" + encodeURIComponent(token) + "/accept", {
      method: "POST",
      headers: { Accept: "application/json" },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(3000)]),
    });
    return new Response(null, { status: result.ok ? 204 : result.status === 409 || result.status === 410 ? result.status : 502 });
  } catch {
    return new Response(null, { status: 502 });
  }
}
