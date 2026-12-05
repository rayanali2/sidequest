import { asVisitor } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// What a signed-in visitor may ask Django for through this site: their own account, friends, consent,
// contacts and payouts. Everything else is refused here, whatever Django would say.
const allowed: [RegExp, string[]][] = [
  [/^me$/, ["GET", "PATCH"]],
  [/^me\/payouts$/, ["GET", "POST"]],
  [/^invites\/friend$/, ["POST"]],
  [/^invites\/friend\/[\w.:-]{8,512}\/accept$/, ["POST"]],
  [/^friends$/, ["GET"]],
  [/^friends\/\d{1,12}\/confirm$/, ["POST"]],
  [/^friends\/\d{1,12}$/, ["DELETE"]],
  [/^consents$/, ["GET"]],
  [/^consents\/\d{1,12}$/, ["PATCH"]],
  [/^contacts$/, ["GET", "POST", "DELETE"]],
  [/^contacts\/summary$/, ["GET"]],
  [/^contacts\/import\/(csv|linkedin)$/, ["POST"]],
];

async function handle(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join("/");
  if (!allowed.some(([shape, methods]) => shape.test(path) && methods.includes(request.method))) return new Response(null, { status: 404 });
  const search = new URL(request.url).search;
  const hasBody = request.method !== "GET" && request.method !== "DELETE";
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return asVisitor(`/api/${encoded}${search}`, {
    method: request.method,
    // Uploads keep their multipart boundary; everything else is JSON.
    contentType: hasBody ? request.headers.get("content-type") ?? "application/json" : undefined,
    body: hasBody ? await request.arrayBuffer() : null,
    signal: request.signal,
  });
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
