import { forward, linkToken } from "@/lib/django/links";

// The Scout's own contacts, searched by name, title or company, to pick someone other than the
// suggestions. Never anyone's email or phone; people who can't be asked on this quest are left out.
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!linkToken.test(token)) return new Response(null, { status: 400 });
  const search = (new URL(request.url).searchParams.get("search") ?? "").trim().slice(0, 80);
  return forward(request, "/api/scout/" + encodeURIComponent(token) + "/contacts?search=" + encodeURIComponent(search), "GET");
}
