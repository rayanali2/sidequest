import { backendMode } from "@/lib/backend";
import { forward, linkToken } from "@/lib/django/links";

// The QR path: the Requester's QR opens /c/<code> and its page posts here, which forwards to Django's
// POST /api/checkin/<code>. The code is the credential (403 unknown or replaced, 410 expired, 409 not now).
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  if (backendMode() !== "django") return new Response(null, { status: 404 });
  const { code } = await params;
  if (!linkToken.test(code)) return new Response(null, { status: 400 });
  return forward(request, "/api/checkin/" + encodeURIComponent(code), "POST");
}
