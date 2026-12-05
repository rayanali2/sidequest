import { appleSignIn, asVisitor, auth, devSignIn, signInAsPersona, signInWithTokens, signOut, supabase } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const email = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

/** Who is signed in on this browser (name and photo only), and which ways of signing in this site offers. */
export async function GET() {
  const me = await asVisitor("/api/me");
  const data = me.ok ? ((await me.json().catch(() => null)) as { id?: number; display_name?: string; photo_url?: string | null } | null) : null;
  return Response.json(
    {
      me: data ? { id: data.id, display_name: data.display_name ?? "", photo_url: data.photo_url ?? null } : null,
      ways: { email: Boolean(supabase()), google: Boolean(supabase()), apple: appleSignIn(), personas: devSignIn() ? ["demo_rythm", "demo_jimmy", "demo_rayan"] : [] },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Sign in. One of:
 *   {"email"}            Supabase emails a six-digit code (and a link that lands on /auth/callback)
 *   {"email", "code"}    the code from that email
 *   {"persona"}          a seeded test persona, only when Supabase is not configured
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { email?: unknown; code?: unknown; persona?: unknown } | null;
  if (typeof body?.persona === "string") {
    if (!(await signInAsPersona(body.persona))) return Response.json({ error: { code: "NOT_OFFERED", message: "Test personas are off here." } }, { status: 400 });
    // Django is the gate: it accepts a persona only in DEBUG, and only a seeded test user.
    const me = await asVisitor("/api/me");
    if (!me.ok) {
      await signOut();
      return Response.json({ error: { code: "NOT_OFFERED", message: "That test persona isn’t available on this backend." } }, { status: 400 });
    }
    return Response.json({ ok: true });
  }

  const address = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email.test(address)) return Response.json({ error: { code: "BAD_EMAIL", message: "Enter your email address." } }, { status: 400 });
  if (!supabase()) return Response.json({ error: { code: "NOT_OFFERED", message: "Email sign-in isn’t set up here." } }, { status: 400 });

  if (typeof body?.code !== "string") {
    const sent = await auth("otp", { email: address, create_user: true });
    if (sent?.status === 429) return Response.json({ error: { code: "SLOW_DOWN", message: "Wait a minute, then ask for a new code." } }, { status: 429 });
    if (!sent || sent.status >= 400) return Response.json({ error: { code: "NOT_SENT", message: "Couldn’t send the code. Try again." } }, { status: 502 });
    return Response.json({ sent: true });
  }

  const code = body.code.replace(/\s+/g, "");
  if (!/^\d{6,8}$/.test(code)) return Response.json({ error: { code: "BAD_CODE", message: "Enter the code from the email." } }, { status: 400 });
  const verified = await auth("verify", { type: "email", email: address, token: code });
  if (!verified) return Response.json({ error: { code: "UNAVAILABLE", message: "Couldn’t check the code. Try again." } }, { status: 502 });
  if (verified.status !== 200 || !(await signInWithTokens(verified.data))) {
    return Response.json({ error: { code: "BAD_CODE", message: "That code is wrong or has expired." } }, { status: 400 });
  }
  return Response.json({ ok: true });
}

export async function DELETE() {
  await signOut();
  return Response.json({ ok: true });
}
