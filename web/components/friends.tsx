"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ConsentToggles } from "@/components/consent";
import { ArrowRight, Check, Copy } from "@/components/icons";
import { Opening } from "@/components/invite-card";
import { Portrait } from "@/components/portrait";
import { SignIn } from "@/components/sign-in";
import { mine, useSession, type Consent, type Friendship } from "@/lib/visitor";

const first = (name: string) => name.trim().split(/\s+/)[0] || "them";

/**
 * Friends on the web: the personal invite link, who is waiting to be confirmed, and what each friend
 * may do. A friendship counts only when both people confirmed; either can remove it.
 */
export function Friends() {
  const { session, refresh, signOut } = useSession();
  const me = session?.me ?? null;
  const [friends, setFriends] = useState<Friendship[] | null>(null);
  const [consents, setConsents] = useState<Consent[]>([]);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    const [rows, allowed] = await Promise.all([mine<Friendship[]>("friends"), mine<Consent[]>("consents")]);
    if (rows.data) setFriends(rows.data);
    else setNote(rows.message);
    if (allowed.data) setConsents(allowed.data);
  }, []);

  useEffect(() => {
    if (!me) return;
    void load();
    void mine<{ url: string }>("invites/friend", "POST").then((result) => {
      // The link may name another origin (PUBLIC_BASE_URL); this page's own origin always serves /invite/<token>.
      if (result.data?.url) setLink(window.location.origin + new URL(result.data.url, window.location.origin).pathname);
    });
  }, [me, load]);

  async function act(path: string, method: "POST" | "DELETE") {
    setNote("");
    const result = await mine(path, method);
    if (!result.data) setNote(result.message);
    await load();
  }

  async function share() {
    if (!link) return;
    if (typeof navigator.share === "function") {
      try { await navigator.share({ url: link, text: "Join me on OneAway" }); return; } catch { /* cancelled: fall through to copy */ }
    }
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { /* the link stays on screen */ }
  }

  if (session === undefined) return <Opening />;
  if (!session) return <article className="stub"><h1 className="display stub-title">Couldn’t reach OneAway.</h1><p className="lede">Check your connection, then try again.</p></article>;
  if (!me) {
    return (
      <article className="stub" aria-labelledby="friends-title">
        <h1 className="display stub-title" id="friends-title">Your friends.</h1>
        <p className="lede">Sign in to invite friends and choose what each may do.</p>
        <SignIn ways={session.ways} next="/friends" onSignedIn={refresh} />
      </article>
    );
  }

  const waiting = friends?.filter((row) => row.status === "PENDING" && row.awaiting_my_confirmation) ?? [];
  const asked = friends?.filter((row) => row.status === "PENDING" && !row.awaiting_my_confirmation) ?? [];
  const confirmed = friends?.filter((row) => row.status === "CONFIRMED") ?? [];

  return (
    <article className="stub" aria-labelledby="friends-title">
      <h1 className="display stub-title" id="friends-title">Your friends.</h1>
      <p className="lede">A friendship counts once you both say yes.</p>

      <div className="actions">
        <button className="button" type="button" disabled={!link} onClick={() => void share()}>
          {copied ? <>Link copied <Check /></> : <>Share your invite link <Copy /></>}
        </button>
        {link && <p className="helper-text invite-link">{link.replace(/^https?:\/\//, "")}</p>}
      </div>

      {!friends && !note && <Opening />}

      {waiting.length > 0 && (
        <section className="friend-group" aria-label="Waiting for you">
          <h2>Is this really them?</h2>
          <ul className="pick-list">
            {waiting.map((row) => (
              <li key={row.id} className="friend">
                <Portrait name={row.friend.display_name} photo={row.friend.photo_url ?? undefined} />
                <span className="pick-name">{row.friend.display_name}</span>
                <span className="pick-title">Opened your link and said you’re friends</span>
                <span className="friend-actions">
                  <button className="quiet" type="button" onClick={() => void act(`friends/${row.id}/confirm`, "POST")}>Confirm</button>
                  <button className="quiet" type="button" onClick={() => void act(`friends/${row.id}`, "DELETE")}>Not a friend</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {confirmed.length > 0 && (
        <section className="friend-group" aria-label="Friends">
          <h2>Friends</h2>
          <ul className="pick-list">
            {confirmed.map((row) => {
              const consent = consents.find((item) => item.requester.id === row.friend.id);
              return (
                <li key={row.id} className="friend">
                  <Portrait name={row.friend.display_name} photo={row.friend.photo_url ?? undefined} lit />
                  <span className="pick-name">{row.friend.display_name}</span>
                  <span className="pick-title">{row.they_allow_routing ? `Your quests can go to ${first(row.friend.display_name)}` : `${first(row.friend.display_name)} hasn’t opened their network to you`}</span>
                  <span className="friend-actions">
                    <button className="quiet" type="button" onClick={() => void act(`friends/${row.id}`, "DELETE")}>Remove</button>
                  </span>
                  {consent && <ConsentToggles consent={consent} onChange={(next) => setConsents((all) => all.map((item) => (item.requester.id === next.requester.id ? next : item)))} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {asked.length > 0 && (
        <section className="friend-group" aria-label="Waiting for them">
          <h2>Waiting for them</h2>
          <ul className="pick-list">
            {asked.map((row) => (
              <li key={row.id} className="friend">
                <Portrait name={row.friend.display_name} photo={row.friend.photo_url ?? undefined} />
                <span className="pick-name">{row.friend.display_name}</span>
                <span className="pick-title">You said yes; they haven’t confirmed yet</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {friends && friends.filter((row) => row.status !== "REMOVED").length === 0 && <p className="helper-text" role="status">No friends yet. Send your link to someone you know.</p>}
      {note && <p className="helper-text" role="alert">{note}</p>}

      <Link className="button quiet-button" href="/onboarding">Your contacts and payouts <ArrowRight /></Link>
      <Link className="button quiet-button" href="/">Start a quest <ArrowRight /></Link>
      <p className="helper-text">Signed in as {me.display_name || "you"}. <button className="quiet" type="button" onClick={() => { setFriends(null); void signOut(); }}>Sign out</button></p>
    </article>
  );
}
