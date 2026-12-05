import { backendMode } from "@/lib/backend";
import { djangoMode } from "@/lib/django/follow";
import { parsePublicOrigin } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

/**
 * Which demo mode the agent runs in, so the idle screen says so before a run starts.
 * Also the public origin (ONEAWAY_PUBLIC_ORIGIN, read here at run time) a phone off this network can open, when there is one.
 */
export async function GET() {
  const origin = parsePublicOrigin(process.env.ONEAWAY_PUBLIC_ORIGIN);
  const reach = origin ? { publicOrigin: origin } : {};
  if (backendMode() === "django") return Response.json({ mode: await djangoMode(), backend: "django", ...reach });
  const base = process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "");
  if (!base) return Response.json({ mode: "simulated", ...reach });
  try {
    const health = await fetch(base + "/health", { cache: "no-store", signal: AbortSignal.timeout(1000) });
    const body: unknown = await health.json();
    const human = body && typeof body === "object" && (body as { mode?: unknown }).mode === "human";
    return Response.json({ mode: human ? "human" : "simulated", ...reach });
  } catch {
    return Response.json({ mode: "simulated", ...reach });
  }
}
