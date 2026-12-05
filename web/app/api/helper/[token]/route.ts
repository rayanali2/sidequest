import { forward, linkToken } from "@/lib/django/links";

/** TODO(backend-gaps #1): Django has no Helper read endpoint yet; expected GET /api/helper/<token>. A 404 shows as "pending" on the page. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!linkToken.test(token)) return new Response(null, { status: 400 });
  return forward(request, "/api/helper/" + encodeURIComponent(token), "GET");
}
