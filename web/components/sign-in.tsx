"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "@/components/icons";

export type Ways = { email: boolean; google: boolean; apple?: boolean; personas: string[] };

/** Apps that open links in their own browser, where Google refuses to sign anyone in. */
const inAppBrowser = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|TikTok|musical_ly|LinkedInApp|Snapchat|Twitter|; wv\)/i;

const label = (persona: string) => persona.replace(/^demo_/, "").replace(/^./, (letter) => letter.toUpperCase());

/**
 * Sign-in for the people who use the web: friends accepting an invite and Scouts setting up. Google or an
 * emailed code through Supabase Auth; with no Supabase project configured, a seeded test persona instead
 * (the backend accepts those only in its debug mode). Tokens stay in httpOnly cookies on this origin.
 * `googleContacts` asks Google for read-only contacts in the same step, for a Scout's import.
 */
export function SignIn({ ways, next, onSignedIn, googleContacts = false }: { ways: Ways; next: string; onSignedIn: () => void; googleContacts?: boolean }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const sending = useRef(false);
  const [embedded, setEmbedded] = useState(false);
  useEffect(() => setEmbedded(inAppBrowser.test(navigator.userAgent)), []);

  // Back from Google or the emailed link without a session: say so instead of showing the form as if nothing happened.
  useEffect(() => {
    const why = new URLSearchParams(window.location.search).get("signin");
    if (why === "failed") setNote("Sign-in didn’t finish. Try again.");
    if (why === "no-contacts") setNote("Signed in, but Google didn’t share contacts. You can add them another way.");
  }, []);

  async function post(body: Record<string, string>) {
    if (sending.current) return null;
    sending.current = true;
    setBusy(true);
    setNote("");
    try {
      const response = await fetch("/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; sent?: boolean; error?: { message?: string } } | null;
      if (!response.ok) setNote(data?.error?.message || "Didn’t go through. Try again.");
      return response.ok ? data : null;
    } catch {
      setNote("Didn’t go through. Try again.");
      return null;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const google = `/auth/google?next=${encodeURIComponent(next)}${googleContacts ? "&contacts=1" : ""}`;
  const apple = `/auth/apple?next=${encodeURIComponent(next)}`;
  const nothing = !ways.email && !ways.google && !ways.apple && ways.personas.length === 0;

  return (
    <div className="actions" aria-label="Sign in">
      {ways.google && <a className="button" href={google}>Continue with Google <ArrowRight /></a>}
      {ways.google && embedded && (
        <p className="helper-text" role="note">Google won’t sign in inside this app’s browser. Open this page in Safari or Chrome{ways.email ? ", or use the email code below" : ""}.</p>
      )}
      {ways.apple && <a className="button quiet-button" href={apple}>Continue with Apple <ArrowRight /></a>}
      {ways.email && !sent && (
        <form className="pin-form" onSubmit={async (event) => { event.preventDefault(); if ((await post({ email, next }))?.sent) setSent(true); }}>
          <label className="sr-only" htmlFor="signin-email">Your email</label>
          <input id="signin-email" className="pin-input vouch-input" type="email" autoComplete="email" inputMode="email" placeholder="Your email" value={email} onChange={(event) => setEmail(event.target.value)} />
          <button className="button quiet-button" type="submit" disabled={busy || !email.includes("@")}>Email me a code <ArrowRight /></button>
        </form>
      )}
      {ways.email && sent && (
        <form className="pin-form" onSubmit={async (event) => { event.preventDefault(); if ((await post({ email, code }))?.ok) onSignedIn(); }}>
          <label className="sr-only" htmlFor="signin-code">The code from the email</label>
          <input id="signin-code" className="pin-input" autoComplete="one-time-code" inputMode="numeric" maxLength={8} placeholder="000000" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
          <button className="button" type="submit" disabled={busy || code.length < 6}>Sign in <ArrowRight /></button>
          <p className="helper-text">Sent to {email}. The link in that email works too.</p>
        </form>
      )}
      {ways.personas.map((persona) => (
        <button key={persona} className="button quiet-button" type="button" disabled={busy} onClick={async () => { if ((await post({ persona }))?.ok) onSignedIn(); }}>
          Continue as {label(persona)} <ArrowRight />
        </button>
      ))}
      {ways.personas.length > 0 && <p className="helper-text">Test personas: seeded accounts for trying this out. No real sign-in is set up on this site.</p>}
      {nothing && <p className="helper-text" role="status">Sign-in isn’t set up on this site yet.</p>}
      {note && <p className="helper-text" role="alert">{note}</p>}
    </div>
  );
}
