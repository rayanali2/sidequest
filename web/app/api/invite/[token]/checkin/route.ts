import { validInviteToken } from "@/lib/quest";

/** The Helper's phone sends the PIN the requester read out. The agent decides if it is right. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  const { token } = await params;
  if (!base) return new Response(null, { status: 503 });
  if (!validInviteToken(token)) return new Response(null, { status: 400 });
  let pin = "";
  try {
    const body: unknown = await request.json();
    pin = body && typeof body === "object" && typeof (body as { pin?: unknown }).pin === "string" ? (body as { pin: string }).pin.trim() : "";
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!/^\d{6}$/.test(pin)) return new Response(null, { status: 400 });
  try {
    const result = await fetch(base + "/invite/" + encodeURIComponent(token) + "/checkin", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(3000)]),
    });
    return new Response(null, { status: result.ok ? 204 : [401, 409].includes(result.status) ? result.status : 502 });
  } catch {
    return new Response(null, { status: 502 });
  }
}
