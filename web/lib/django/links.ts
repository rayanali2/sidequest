import { djangoBase } from "./client";

/**
 * Token links (/s/<token> Scout, /h/<token> Helper). The signed token is the credential, so these
 * calls carry no account headers. The browser still only talks to this origin; these routes forward.
 */
export const linkToken = /^[\w-]{8,512}$/;

export async function forward(request: Request, path: string, method: "GET" | "POST"): Promise<Response> {
  try {
    const result = await fetch(djangoBase() + path, {
      method,
      headers: { Accept: "application/json", ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
      body: method === "POST" ? await request.text() : undefined,
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
    });
    const body = await result.text();
    return new Response(body || null, {
      status: result.status,
      headers: { "Content-Type": result.headers.get("Content-Type") ?? "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
