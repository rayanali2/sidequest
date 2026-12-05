export const runtime = "nodejs";

/**
 * Speech for one of the agent's lines. The ElevenLabs key lives on the agent, never here and never in the browser:
 * this route only forwards the line. 204 means "speak it yourself", which the page does with the browser's own voice.
 */
export async function POST(request: Request) {
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  if (!base) return new Response(null, { status: 204 });
  try {
    const body: unknown = await request.json();
    const row = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const text = typeof row.text === "string" ? row.text.replace(/\s+/g, " ").trim().slice(0, 160) : "";
    const quest = typeof row.quest === "string" && /^q_[0-9a-f]{16}$/.test(row.quest) ? row.quest : "";
    if (!text) return new Response(null, { status: 400 });
    const spoken = await fetch(base + "/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, quest }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
    });
    if (spoken.status !== 200 || !spoken.body) return new Response(null, { status: 204 });
    return new Response(spoken.body, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 204 });
  }
}
