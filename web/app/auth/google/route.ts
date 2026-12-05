import { go, publicOrigin, safeNext, startPkce, supabase } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starts Google sign-in through Supabase (PKCE). `?contacts=1` also asks Google for read-only access
 * to the person's contacts, so a Scout can import them once right after signing in.
 */
export async function GET(request: Request) {
  const config = supabase();
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  if (!config) return go(request, next);
  const contacts = url.searchParams.get("contacts") === "1";
  const back = new URL("/auth/callback", publicOrigin(request));
  back.searchParams.set("next", next);
  if (contacts) back.searchParams.set("contacts", "1");
  const target = new URL(`${config.url}/auth/v1/authorize`);
  target.searchParams.set("provider", "google");
  target.searchParams.set("redirect_to", back.toString());
  target.searchParams.set("code_challenge", await startPkce());
  target.searchParams.set("code_challenge_method", "s256");
  if (contacts) target.searchParams.set("scopes", "https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly");
  return new Response(null, { status: 303, headers: { Location: target.toString(), "Cache-Control": "no-store" } });
}
