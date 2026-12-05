"use client";

import { useEffect, useState } from "react";

type Invite = {
  ask?: string;
  location?: string | null;
  scout?: { display_name?: string };
  requester?: { display_name?: string };
  reward?: { share_cents?: number; currency?: string };
  status?: string;
};
type Phase = "loading" | "ready" | "pending" | "accepted" | "closed" | "error";
type CheckIn = "idle" | "pending" | "wrong" | "done" | "error";

const cad = (cents: number, currency = "CAD") => new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);

/**
 * The Helper page on the token link. Django has no Helper endpoints yet (submission/backend-gaps.md
 * item 1), so the page renders what it can and the Accept and PIN calls go to the expected paths:
 *   GET  /api/helper/<token>          the invite (ask, where, share, who vouched)
 *   POST /api/helper/<token>/accept   no body
 *   POST /api/helper/<token>/checkin  {"pin": "123456"}; 401 or 403 is a wrong PIN
 * A 404 or 405 from them means the backend has not shipped them, and the button says so.
 */
export function HelperLink({ token }: { token: string }) {
  const [invite, setInvite] = useState<Invite | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [live, setLive] = useState(true);
  const [checkIn, setCheckIn] = useState<CheckIn>("idle");
  const [pin, setPin] = useState("");

  useEffect(() => {
    let current = true;
    fetch(`/api/helper/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!current) return;
        if (response.ok) setInvite((await response.json().catch(() => null)) as Invite | null);
        else if (response.status === 404 || response.status === 405) setLive(false);
        else if (response.status === 410) return setPhase("closed");
        setPhase("ready");
      })
      .catch(() => current && setPhase("ready"));
    return () => { current = false; };
  }, [token]);

  async function accept() {
    setPhase("pending");
    try {
      const response = await fetch(`/api/helper/${encodeURIComponent(token)}/accept`, { method: "POST" });
      if (response.ok) return setPhase("accepted");
      if (response.status === 404 || response.status === 405) { setLive(false); return setPhase("ready"); }
      setPhase([409, 410].includes(response.status) ? "closed" : "error");
    } catch {
      setPhase("error");
    }
  }

  async function sendPin() {
    if (!/^\d{6}$/.test(pin)) return;
    setCheckIn("pending");
    try {
      const response = await fetch(`/api/helper/${encodeURIComponent(token)}/checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      setCheckIn(response.ok ? "done" : response.status === 401 || response.status === 403 ? "wrong" : "error");
    } catch {
      setCheckIn("error");
    }
  }

  if (phase === "loading") return <p className="helper-text" role="status">Opening</p>;
  if (phase === "closed") return <article className="stub"><h1 className="display stub-title">Already taken or expired.</h1></article>;

  const who = invite?.scout?.display_name;
  const share = invite?.reward?.share_cents !== undefined ? cad(invite.reward.share_cents, invite.reward.currency) : "";
  const accepted = phase === "accepted";

  return (
    <>
      <p className="kicker"><span className="signal" aria-hidden="true" /> {who ? `${who} vouched for you` : "Someone vouched for you"}</p>
      <article className="stub" aria-labelledby="ask-title">
        <h1 className="display stub-title ask" id="ask-title">{invite?.ask ?? "A favour, one hop away"}</h1>
        {(invite?.location || share) && (
          <dl className="stub-detail">
            {invite?.location && <div><dt>Where</dt><dd>{invite.location}</dd></div>}
            {share && <div><dt>Your share</dt><dd className="amount">{share}</dd></div>}
          </dl>
        )}
        <button className="button" data-accepted={accepted} data-pending={!live} type="button" onClick={accept} disabled={phase === "pending" || accepted}>
          {accepted ? "You’re in" : phase === "pending" ? "Saying yes" : "Yes, I’ll help"}
          <span aria-hidden="true">{accepted ? "✓" : "↗"}</span>
        </button>
        {!live && phase === "ready" && <p className="helper-text" role="status">Accepting opens soon.</p>}
        {phase === "error" && <p className="helper-text" role="status">Didn’t go through. Tap again.</p>}
        {accepted && (
          <form className="pin-form" data-checkin={checkIn} onSubmit={(event) => { event.preventDefault(); void sendPin(); }}>
            <label className="sr-only" htmlFor="pin">PIN from the requester</label>
            <input id="pin" className="pin-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="PIN" value={pin} disabled={checkIn === "done" || checkIn === "pending"} onChange={(event) => { setPin(event.target.value.replace(/\D/g, "").slice(0, 6)); if (checkIn === "wrong" || checkIn === "error") setCheckIn("idle"); }} />
            <button className="button" data-accepted={checkIn === "done"} type="submit" disabled={pin.length !== 6 || checkIn === "pending" || checkIn === "done"}>
              {checkIn === "done" ? "Checked in" : checkIn === "pending" ? "Checking" : "Check in"}
              <span aria-hidden="true">{checkIn === "done" ? "✓" : "↗"}</span>
            </button>
            {checkIn === "wrong" && <p className="helper-text" role="alert">That PIN is wrong.</p>}
            {checkIn === "error" && <p className="helper-text" role="alert">Didn’t go through. Try again.</p>}
          </form>
        )}
      </article>
    </>
  );
}
