"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ConsentToggles } from "@/components/consent";
import { ArrowRight, Check } from "@/components/icons";
import { Opening } from "@/components/invite-card";
import { Portrait } from "@/components/portrait";
import { SignIn } from "@/components/sign-in";
import { mine, useSession, type Consent, type Friendship } from "@/lib/visitor";

const first = (name: string) => name.trim().split(/\s+/)[0] || "Your friend";

/**
 * The page a personal invite link opens (SID-52). It shows who sent it (name and photo only), asks the
 * visitor to sign in, and records their "Yes, we're friends". The friendship only exists once the
 * inviter confirms this person too, so a forwarded link can never make a friendship on its own.
 */
export function FriendInvite({ token, inviter }: { token: string; inviter: { id: number; display_name: string; photo_url: string | null } }) {
  const { session, refresh, signOut } = useSession();
  const [friendship, setFriendship] = useState<Friendship | null>(null);
  const [consent, setConsent] = useState<Consent | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  // "I don't know them": nothing is sent anywhere; the page just stops asking.
  const [stranger, setStranger] = useState(false);
  const sending = useRef(false);
  const name = first(inviter.display_name);
  const me = session?.me ?? null;

  // Someone who already said yes (or is already friends) comes back to where they left off.
  useEffect(() => {
    if (!me) return;
    let live = true;
    void mine<Friendship[]>("friends").then((result) => {
      const existing = result.data?.find((row) => row.friend.id === inviter.id && row.i_confirmed && row.status !== "REMOVED");
      if (live && existing) setFriendship(existing);
    });
    return () => { live = false; };
  }, [me, inviter.id]);

  useEffect(() => {
    if (!friendship) return;
    let live = true;
    void mine<Consent[]>("consents").then((result) => {
      const row = result.data?.find((item) => item.requester.id === inviter.id);
      if (live && row) setConsent(row);
    });
    return () => { live = false; };
  }, [friendship, inviter.id]);

  async function accept() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote("");
    const result = await mine<Friendship>(`invites/friend/${encodeURIComponent(token)}/accept`, "POST");
    sending.current = false;
    setBusy(false);
    if (result.data) setFriendship(result.data);
    else setNote(result.message);
  }

  if (session === undefined) return <Opening />;
  const own = me?.id === inviter.id;
  if (stranger) {
    return (
      <article className="stub" aria-labelledby="invite-title">
        <h1 className="display stub-title" id="invite-title">No problem.</h1>
        <p className="lede">Nothing was shared with {name}, and nothing was saved about you.</p>
        <button className="button quiet-button" type="button" onClick={() => setStranger(false)}>Back to the invite</button>
      </article>
    );
  }

  return (
    <article className="stub" aria-labelledby="invite-title">
      <div className="invite-face"><Portrait name={inviter.display_name} photo={inviter.photo_url ?? undefined} lit size="5.5rem" /></div>
      <h1 className="display stub-title" id="invite-title">
        {friendship ? (friendship.status === "CONFIRMED" ? `You and ${name} are friends.` : `Waiting for ${name}.`) : `${name} invited you.`}
      </h1>
      <p className="lede">
        {friendship
          ? friendship.status === "CONFIRMED" ? "You both said yes." : `You said yes. It counts once ${name} confirms it’s really you.`
          : `OneAway gets ${name} to the right person through friends. Are you two friends?`}
      </p>

      {!me && session && <SignIn ways={session.ways} next={`/invite/${encodeURIComponent(token)}`} onSignedIn={refresh} />}
      {!me && session && <button className="quiet" type="button" onClick={() => setStranger(true)}>I don’t know {name}</button>}
      {!session && <p className="helper-text" role="alert">Couldn’t reach OneAway. Check your connection, then open the link again.</p>}

      {me && own && <p className="helper-text" role="status">This is your own invite link. Send it to a friend.</p>}
      {me && !own && !friendship && (
        <div className="actions">
          <button className="button" type="button" disabled={busy} onClick={() => void accept()}>Yes, we’re friends <ArrowRight /></button>
          <button className="quiet" type="button" disabled={busy} onClick={() => setStranger(true)}>I don’t know {name}</button>
          {note && <p className="helper-text" role="alert">{note}</p>}
        </div>
      )}
      {friendship && (
        <>
          <button className="button" data-accepted="true" type="button" disabled>You said yes <Check /></button>
          {consent && <ConsentToggles consent={consent} onChange={setConsent} />}
          <Link className="button quiet-button" href="/onboarding">Set up as a Scout <ArrowRight /></Link>
        </>
      )}
      {me && (
        <p className="helper-text">Signed in as {me.display_name || "you"}. <button className="quiet" type="button" onClick={() => { setFriendship(null); setConsent(null); void signOut(); }}>Sign out</button></p>
      )}
    </article>
  );
}
