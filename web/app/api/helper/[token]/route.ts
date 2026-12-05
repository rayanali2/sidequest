import { forward, linkToken } from "@/lib/django/links";

/** The Helper's card: GET /api/helper/<token> on Django (404 unknown link, 410 expired). */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!linkToken.test(token)) return new Response(null, { status: 400 });
  return forward(request, "/api/helper/" + encodeURIComponent(token), "GET");
}
