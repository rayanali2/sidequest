import { forward, linkToken } from "@/lib/django/links";

const actions = new Set(["vouch", "forward", "decline"]);

export async function POST(request: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  if (!linkToken.test(token) || !actions.has(action)) return new Response(null, { status: 400 });
  return forward(request, "/api/scout/" + encodeURIComponent(token) + "/" + action, "POST");
}
