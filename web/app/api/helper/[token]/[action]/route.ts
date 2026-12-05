import { forward, linkToken } from "@/lib/django/links";

const actions = new Set(["accept", "checkin"]);

/** TODO(backend-gaps #1): expected POST /api/helper/<token>/accept (no body) and /checkin ({"pin": "123456"}). */
export async function POST(request: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  if (!linkToken.test(token) || !actions.has(action)) return new Response(null, { status: 400 });
  return forward(request, "/api/helper/" + encodeURIComponent(token) + "/" + action, "POST");
}
