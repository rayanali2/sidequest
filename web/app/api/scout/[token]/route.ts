import { forward, linkToken } from "@/lib/django/links";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!linkToken.test(token)) return new Response(null, { status: 400 });
  return forward(request, "/api/scout/" + encodeURIComponent(token), "GET");
}
