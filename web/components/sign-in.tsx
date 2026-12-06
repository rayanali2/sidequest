"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "@/components/icons";

export type Ways = { email: boolean; google: boolean; apple?: boolean; personas: string[] };

/** Apps that open links in their own browser, where Google refuses to sign anyone in. */
const inAppBrowser = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|TikTok|musical_ly|LinkedInApp|Snapchat|Twitter|; wv\)/i;

const label = (persona: string) => persona.replace(/^demo_/, "").replace(/^./, (letter) => letter.toUpperCase());

/**
 * Sign-in for the people who use the web: friends accepting an invite and Scouts setting up. Email and
 * password (or Google, once it is switched on) through Supabase Auth; with no Supabase project configured, a seeded test persona instead
 * (the backend accepts those only in its debug mode). Tokens stay in httpOnly cookies on this origin.
 * `googleContacts` asks Google for read-only contacts in the same step, for a Scout's import.
 */
export function SignIn({ ways, next, onSignedIn, googleContacts = false }: { ways: Ways; next: string; onSignedIn: () => void; googleContacts?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const sending = useRef(false);
  const [embedded, setEmbedded] = useState(false);
  useEffect(() => setEmbedded(inAppBrowser.test(navigator.userAgent)), []);

  // Back from Google without a session: say so instead of showing the form as if nothing happened.
  useEffect(() => {
    const why = new URLSearchParams(window.location.search).get("signin");
    if (why === "failed") setNote("Sign-in didn’t finish. Try again.");
    if (why === "no-contacts") setNote("Signed in, but Google didn’t share contacts. You can add them another way.");
  }, []);

  async function post(body: Record<string, string | boolean>) {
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

  // `?as=demo_adarsh`: sign straight in as that test persona, for a stage phone that must open already signed in.
  // Only where test personas are offered at all (no Supabase, a debug backend), so it never skips a real sign-in.
  const asPersona = useRef(false);
  useEffect(() => {
    const persona = new URLSearchParams(window.location.search).get("as");
    if (!persona || asPersona.current || !ways.personas.includes(persona)) return;
    asPersona.current = true;
    void post({ persona }).then((ok) => { if (ok?.ok) onSignedIn(); });
  }, [ways.personas]);  // once, for the persona in the link
  const google = `/auth/google?next=${encodeURIComponent(next)}${googleContacts ? "&contacts=1" : ""}`;
  const apple = `/auth/apple?next=${encodeURIComponent(next)}`;
  const nothing = !ways.email && !ways.google && !ways.apple && ways.personas.length === 0;

  return (
    <div className="actions" aria-label="Sign in">
      {ways.google && <a className="button" href={google}>Continue with Google <ArrowRight /></a>}
      {ways.google && embedded && (
        <p className="helper-text" role="note">Google won’t sign in inside this app’s browser. Open this page in Safari or Chrome{ways.email ? ", or use your email and password below" : ""}.</p>
      )}
      {ways.apple && <a className="button quiet-button" href={apple}>Continue with Apple <ArrowRight /></a>}
      {ways.email && (
        <form className="pin-form" aria-label={creating ? "Create an account" : "Sign in with email"} onSubmit={async (event) => { event.preventDefault(); if ((await post(creating ? { email, password, create: true, name } : { email, password }))?.ok) onSignedIn(); }}>
          {creating && (
            <>
              <label className="sr-only" htmlFor="signin-name">Your name</label>
              <input id="signin-name" className="pin-input vouch-input" autoComplete="name" maxLength={80} placeholder="Your name, the way friends know you" value={name} onChange={(event) => setName(event.target.value)} />
            </>
          )}
          <label className="sr-only" htmlFor="signin-email">Your email</label>
          <input id="signin-email" className="pin-input vouch-input" type="email" autoComplete="email" inputMode="email" placeholder="Your email" value={email} onChange={(event) => setEmail(event.target.value)} />
          <label className="sr-only" htmlFor="signin-password">{creating ? "Choose a password" : "Your password"}</label>
          <input id="signin-password" className="pin-input vouch-input" type="password" autoComplete={creating ? "new-password" : "current-password"} placeholder={creating ? "Choose a password (6+ characters)" : "Your password"} value={password} onChange={(event) => setPassword(event.target.value)} />
          <button className="button" type="submit" disabled={busy || !email.includes("@") || !password || (creating && !name.trim())}>{creating ? "Create account" : "Sign in"} <ArrowRight /></button>
          <button className="quiet" type="button" onClick={() => { setCreating(!creating); setNote(""); }}>{creating ? "Have an account? Sign in" : "New here? Create an account"}</button>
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
