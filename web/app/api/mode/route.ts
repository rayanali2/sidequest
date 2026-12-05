import { backendMode } from "@/lib/backend";
import { djangoMode } from "@/lib/django/follow";

export const dynamic = "force-dynamic";

/** Which demo mode the agent runs in, so the idle screen says so before a run starts. */
export async function GET() {
  if (backendMode() === "django") return Response.json({ mode: await djangoMode(), backend: "django" });
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  if (!base) return Response.json({ mode: "simulated" });
  try {
    const health = await fetch(base + "/health", { cache: "no-store", signal: AbortSignal.timeout(1000) });
    const body: unknown = await health.json();
    const human = body && typeof body === "object" && (body as { mode?: unknown }).mode === "human";
    return Response.json({ mode: human ? "human" : "simulated" });
  } catch {
    return Response.json({ mode: "simulated" });
  }
}
