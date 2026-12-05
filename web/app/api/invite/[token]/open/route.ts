import { validInviteToken } from "@/lib/quest";

/** The Helper's phone has the invite page open. A simulated run waits a little longer for the tap, so a stand-in does not answer first. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  const { token } = await params;
  if (!base) return new Response(null, { status: 503 });
  if (!validInviteToken(token)) return new Response(null, { status: 400 });
  try {
    const result = await fetch(base + "/invite/" + encodeURIComponent(token) + "/open", {
      method: "POST",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(3000)]),
    });
    return new Response(null, { status: result.ok ? 204 : result.status === 404 ? 404 : 502 });
  } catch {
    return new Response(null, { status: 502 });
  }
}
