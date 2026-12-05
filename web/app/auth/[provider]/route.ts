import { appleSignIn, go, publicOrigin, safeNext, startPkce, supabase } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starts sign-in with Google or Apple through Supabase (PKCE): /auth/google, /auth/apple.
 * `?contacts=1` (Google only) also asks for read-only access to the person's contacts, so a Scout can
 * import them once right after signing in.
 */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const config = supabase();
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  if (!config || (provider !== "google" && !(provider === "apple" && appleSignIn()))) return go(request, next);
  const contacts = provider === "google" && url.searchParams.get("contacts") === "1";
  const back = new URL("/auth/callback", publicOrigin(request));
  back.searchParams.set("next", next);
  if (contacts) back.searchParams.set("contacts", "1");
  const target = new URL(`${config.url}/auth/v1/authorize`);
  target.searchParams.set("provider", provider);
  target.searchParams.set("redirect_to", back.toString());
  target.searchParams.set("code_challenge", await startPkce());
  target.searchParams.set("code_challenge_method", "s256");
  if (contacts) target.searchParams.set("scopes", "https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly");
  return new Response(null, { status: 303, headers: { Location: target.toString(), "Cache-Control": "no-store" } });
}
