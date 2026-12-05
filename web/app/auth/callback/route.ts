import { asVisitor, auth, go, safeNext, signInWithTokens, takePkce } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Where Supabase sends the browser back with a one-time code (Google, or the link in the sign-in email).
 * The code is exchanged here, on the server, and the session goes into httpOnly cookies.
 * With `contacts=1`, Google's provider token is used once to import the person's contacts and is never stored.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const say = (key: string, value: string | number) => go(request, `${next}${next.includes("?") ? "&" : "?"}${key}=${value}`);
  const code = url.searchParams.get("code") ?? "";
  const verifier = await takePkce();
  if (!code || !verifier) return say("signin", "failed");

  const exchanged = await auth("token?grant_type=pkce", { auth_code: code, code_verifier: verifier });
  const session = exchanged?.status === 200 ? await signInWithTokens(exchanged.data) : null;
  if (!session) return say("signin", "failed");

  if (url.searchParams.get("contacts") === "1") {
    if (!session.provider_token) return say("signin", "no-contacts");
    // The cookies just set are not on this request yet, so this one call carries the new token itself.
    const imported = await asVisitor("/api/contacts/import/google", {
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify({ provider_token: session.provider_token }),
      as: { Authorization: `Bearer ${session.access_token}` },
    });
    const result = imported.ok ? ((await imported.json().catch(() => null)) as { created?: number; updated?: number } | null) : null;
    return say("google", result ? (result.created ?? 0) + (result.updated ?? 0) : "failed");
  }
  return go(request, next);
}
