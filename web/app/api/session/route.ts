import { asVisitor, auth, devSignIn, signInAsPersona, signInProviders, signInWithTokens, signOut } from "@/lib/session";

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
      ways: { ...(await signInProviders()), personas: devSignIn() ? ["demo_adarsh", "demo_jimmy", "demo_rayan"] : [] },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Sign in. One of:
 *   {"email", "password"}                   an existing account
 *   {"email", "password", "create": true}   a new account (Supabase's "Confirm email" is off, so it is
 *                                           signed in at once; if it is ever turned back on, this says so)
 *   {"persona"}                             a seeded test persona, only when Supabase is not configured
 * The emailed code is gone: Supabase's default email carries a link, not a code, and its template can
 * only be changed with custom SMTP. Email and password is what the iOS app uses too.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { email?: unknown; password?: unknown; create?: unknown; name?: unknown; persona?: unknown } | null;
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

  const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
  const address = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const create = body?.create === true;
  if (!email.test(address)) return fail(400, "BAD_EMAIL", "Enter your email address.");
  if (!password) return fail(400, "BAD_PASSWORD", "Enter your password.");
  // The name friends see on invites and receipts. Without it the backend would fall back to the part of
  // the email before the @.
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  if (create && !name) return fail(400, "NO_NAME", "Enter your name, the way friends know you.");
  if (create && password.length < 6) return fail(400, "WEAK_PASSWORD", "Use at least 6 characters.");
  if (!(await signInProviders()).email) return fail(400, "NOT_OFFERED", "Email sign-in isn’t set up here.");

  const answer = await auth(create ? "signup" : "token?grant_type=password", create ? { email: address, password, data: { full_name: name } } : { email: address, password });
  if (!answer) return fail(502, "UNAVAILABLE", "Couldn’t reach sign-in. Try again.");
  const error = (answer.data ?? {}) as { error_code?: unknown; msg?: unknown };
  if (answer.status === 429) return fail(429, "SLOW_DOWN", "Too many tries. Wait a minute, then try again.");
  if (answer.status >= 400) {
    switch (error.error_code) {
      case "invalid_credentials": return fail(400, "BAD_LOGIN", "That email and password don’t match.");
      case "user_already_exists": return fail(400, "EXISTS", "That email already has an account. Sign in instead.");
      case "weak_password": return fail(400, "WEAK_PASSWORD", typeof error.msg === "string" ? error.msg : "Choose a longer password.");
      case "email_not_confirmed": return fail(400, "UNCONFIRMED", "Confirm your email first, then sign in.");
      case "signup_disabled": return fail(400, "NO_SIGNUP", "New accounts are closed here.");
      default: return fail(400, "REFUSED", "Couldn’t sign in. Check your email and password.");
    }
  }
  if (!(await signInWithTokens(answer.data))) {
    // Signed up, but the project asks people to confirm their email before a session is given.
    return create ? fail(400, "UNCONFIRMED", "Account made. Confirm it from the email Supabase sent, then sign in.") : fail(502, "UNAVAILABLE", "Couldn’t sign in. Try again.");
  }
  return Response.json({ ok: true });
}

export async function DELETE() {
  await signOut();
  return Response.json({ ok: true });
}
