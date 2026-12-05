"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StandIn } from "@/components/stand-in";
import { useHydrated } from "@/lib/hydrated";
import { useKeepAwake } from "@/lib/wake-lock";

type Card = {
  status: "OPEN" | "ACCEPTED" | "CHECKED_IN" | "COMPLETED" | "FILLED" | "CLOSED" | "CANCELLED" | "EXPIRED";
  message?: string | null;
  ask?: string;
  qualifications?: string[];
  duration_minutes?: number;
  mode?: "IRL" | "REMOTE";
  location?: string | null;
  window_start?: string | null;
  call_link?: string | null;
  requester?: { display_name?: string };
  scout?: { display_name?: string };
  referred_by?: string | null;
  vouch?: string | null;
  /** An AI stand-in vouched for this Helper (the Scout did not answer in time). */
  vouch_by_stand_in?: boolean;
  /** An AI stand-in said yes for this Helper; their own yes or no replaces it (a takeover). */
  accepted_by_stand_in?: boolean;
  reward?: { share_cents?: number; currency?: string };
  brief?: { brief?: string } | null;
  progress?: { checked_in?: boolean; helper_confirmed?: boolean; requester_confirmed?: boolean };
};
type Step = "idle" | "pending" | "declined" | "error";
type PinState = "idle" | "pending" | "wrong" | "locked" | "expired" | "error";

const cad = (cents: number, currency = "CAD") => new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);
const closedStates = new Set(["FILLED", "CLOSED", "CANCELLED", "EXPIRED"]);

function when(start?: string | null) {
  const date = start ? new Date(start) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

async function post(token: string, action: string, body?: unknown) {
  const response = await fetch(`/api/helper/${encodeURIComponent(token)}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return response.status;
}

/**
 * The Helper page on the token link, on Django's Helper link API (contract/openapi.yaml, `helper`):
 *   GET  /api/helper/<token>           the card; its `status` says where the quest is, so a reload resumes
 *   POST .../accept                    {"qualified": true, "available": true}
 *   POST .../decline                   and .../opt-out for "don't ask me again"
 *   POST .../checkin                   {"pin": "123456"}; 403 wrong, 423 locked, 410 expired code
 *   POST .../confirm                   {"done": true}; the quest completes when the Requester confirms too
 * The signed token is the credential, so these go through this origin without account headers.
 */
export function HelperLink({ token }: { token: string }) {
  const [card, setCard] = useState<Card | null>(null);
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<Step>("idle");
  const [pin, setPin] = useState("");
  const [pinState, setPinState] = useState<PinState>("idle");
  const [confirmStep, setConfirmStep] = useState<Step>("idle");
  const [optedOut, setOptedOut] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/helper/${encodeURIComponent(token)}`, { cache: "no-store", signal });
      if (response.status === 404 || response.status === 410) return setGone(true);
      if (!response.ok) return setFailed(true);
      setFailed(false);
      setCard((await response.json()) as Card);
    } catch {
      if (!signal?.aborted) setFailed(true);
    }
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // After a yes, the Requester's side moves the quest on (they confirm, or cancel), so keep the card current.
  const live = card?.status === "ACCEPTED" || card?.status === "CHECKED_IN";
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [live, load]);

  // A phone that was locked, backgrounded or offline comes back to the real state, not the one it left.
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("online", again);
    return () => { document.removeEventListener("visibilitychange", again); window.removeEventListener("online", again); };
  }, [load]);
  useKeepAwake(live);
  // A double tap lands before the button is disabled: only the first goes out.
  const busy = useRef(false);

  async function accept() {
    if (busy.current) return;
    busy.current = true;
    setStep("pending");
    try {
      const status = await post(token, "accept", { qualified: true, available: true });
      if (status === 409 || status === 410) { setStep("idle"); return setGone(true); }
      if (status >= 400) return setStep("error");
      setStep("idle");
      await load();
    } catch {
      setStep("error");
    } finally {
      busy.current = false;
    }
  }

  async function decline() {
    setStep("pending");
    try {
      const status = await post(token, "decline");
      setStep(status < 400 ? "declined" : "error");
    } catch {
      setStep("error");
    }
  }

  async function optOut() {
    try {
      if ((await post(token, "opt-out")) < 400) setOptedOut(true);
    } catch {
      // The button stays; the Helper can tap again.
    }
  }

  async function sendPin() {
    if (!/^\d{6}$/.test(pin) || busy.current) return;
    busy.current = true;
    setPinState("pending");
    try {
      const status = await post(token, "checkin", { pin });
      if (status < 400) { setPinState("idle"); return await load(); }
      setPinState(status === 403 ? "wrong" : status === 423 ? "locked" : status === 410 ? "expired" : "error");
    } catch {
      setPinState("error");
    } finally {
      busy.current = false;
    }
  }

  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setConfirmStep("pending");
    try {
      const status = await post(token, "confirm", { done: true });
      if (status >= 400) return setConfirmStep("error");
      setConfirmStep("idle");
      await load();
    } catch {
      setConfirmStep("error");
    } finally {
      busy.current = false;
    }
  }

  if (gone) return <article className="stub"><h1 className="display stub-title">Already taken or expired.</h1></article>;
  if (!card) return <p className="helper-text" role="status">{failed ? "Couldn’t open this link. Reload to try again." : "Opening"}</p>;
  if (closedStates.has(card.status)) {
    return (
      <article className="stub">
        <h1 className="display stub-title">{card.status === "CANCELLED" ? "This was cancelled." : "Already taken or expired."}</h1>
        {card.message && <p className="helper-text">{card.message}</p>}
      </article>
    );
  }
  if (step === "declined") {
    return (
      <article className="stub">
        <h1 className="display stub-title">No problem.</h1>
        <p className="helper-text">{optedOut ? "We won’t ask again." : `We’ll let ${card.scout?.display_name ?? "them"} know.`}</p>
        {!optedOut && <button className="quiet-link" type="button" onClick={optOut}>Don’t ask me again</button>}
      </article>
    );
  }

  const scout = card.scout?.display_name;
  const requester = card.requester?.display_name ?? "They";
  const share = card.reward?.share_cents !== undefined ? cad(card.reward.share_cents, card.reward.currency) : "";
  const time = when(card.window_start);
  const remote = card.mode === "REMOTE";
  const checkedIn = card.status === "CHECKED_IN";
  const helperDone = Boolean(card.progress?.helper_confirmed);
  // Once they have checked in they are plainly there; the choice only matters before that.
  const standInYes = Boolean(card.accepted_by_stand_in) && !checkedIn;

  if (card.status === "COMPLETED") {
    return (
      <>
        <p className="kicker"><span className="signal" aria-hidden="true" /> Done</p>
        <article className="stub">
          <h1 className="display stub-title">Thank you.</h1>
          <p className="helper-text">{requester} and you both confirmed it.</p>
          {share && <dl className="stub-detail"><div><dt>Your share</dt><dd className="amount">{share}</dd></div></dl>}
        </article>
      </>
    );
  }

  if (card.status === "OPEN") {
    return (
      <>
        <p className="kicker"><span className="signal" aria-hidden="true" /> {scout ? `${scout} vouched for you` : "Someone vouched for you"}</p>
        <article className="stub" aria-labelledby="ask-title">
          <h1 className="display stub-title ask" id="ask-title">{card.ask ?? "A favour, one hop away"}</h1>
          {card.vouch && <p className="helper-text">“{card.vouch}” {card.vouch_by_stand_in && <StandIn />}</p>}
          <dl className="stub-detail">
            {requester && <div><dt>From</dt><dd>{requester}</dd></div>}
            {card.location && <div><dt>Where</dt><dd>{card.location}</dd></div>}
            {time && <div><dt>When</dt><dd>{time}</dd></div>}
            {card.duration_minutes ? <div><dt>Time</dt><dd>{card.duration_minutes} min</dd></div> : null}
            {share && <div><dt>Your share</dt><dd className="amount">{share}</dd></div>}
          </dl>
          {card.qualifications && card.qualifications.length > 0 && (
            <p className="helper-text">By saying yes you confirm you fit ({card.qualifications.join(", ")}){time ? " and are free then" : ""}.</p>
          )}
          <button className="button" type="button" onClick={accept} disabled={step === "pending"}>
            {step === "pending" ? "Saying yes" : "Yes, I’ll help"}<span aria-hidden="true">↗</span>
          </button>
          <button className="quiet-link" type="button" onClick={decline} disabled={step === "pending"}>Not this time</button>
          {step === "error" && <p className="helper-text" role="status">Didn’t go through. Tap again.</p>}
        </article>
      </>
    );
  }

  // ACCEPTED or CHECKED_IN
  return (
    <>
      <p className="kicker"><span className="signal" aria-hidden="true" /> {checkedIn ? "Checked in" : "You’re in"}</p>
      <article className="stub" aria-labelledby="ask-title">
        <h1 className="display stub-title ask" id="ask-title">{card.ask ?? "A favour, one hop away"}</h1>
        {card.brief?.brief && !checkedIn && <p className="helper-text">{card.brief.brief}</p>}
        {standInYes && (
          <>
            <p className="helper-text" role="status">An AI stand-in <StandIn /> said yes for you, because you hadn’t answered. Is that right?</p>
            <button className="button" type="button" onClick={accept} disabled={step === "pending"}>
              {step === "pending" ? "Saying yes" : "Yes, I’ll help"}<span aria-hidden="true">↗</span>
            </button>
            <button className="quiet-link" type="button" onClick={decline} disabled={step === "pending"}>Not this time</button>
            {step === "error" && <p className="helper-text" role="status">Didn’t go through. Tap again.</p>}
          </>
        )}
        {remote && card.call_link && <p className="helper-text"><a className="quiet-link" href={card.call_link} target="_blank" rel="noreferrer">Open the call</a></p>}
        {!remote && !checkedIn && !standInYes && (
          <form className="pin-form" data-checkin={pinState} onSubmit={(event) => { event.preventDefault(); void sendPin(); }}>
            <label className="sr-only" htmlFor="pin">PIN from {requester}</label>
            <input id="pin" className="pin-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="PIN" value={pin} disabled={pinState === "pending"} onChange={(event) => { setPin(event.target.value.replace(/\D/g, "").slice(0, 6)); if (pinState !== "pending") setPinState("idle"); }} />
            <button className="button" type="submit" disabled={pin.length !== 6 || pinState === "pending"}>
              {pinState === "pending" ? "Checking" : "Check in"}<span aria-hidden="true">↗</span>
            </button>
            {pinState === "wrong" && <p className="helper-text" role="alert">That PIN is wrong.</p>}
            {pinState === "locked" && <p className="helper-text" role="alert">Too many tries. Ask {requester} for a new code.</p>}
            {pinState === "expired" && <p className="helper-text" role="alert">That code expired. Ask {requester} for a new one.</p>}
            {pinState === "error" && <p className="helper-text" role="alert">Didn’t go through. Try again.</p>}
          </form>
        )}
        {(checkedIn || remote) && !standInYes && (helperDone ? (
          <p className="helper-text" role="status">Waiting for {requester} to confirm.</p>
        ) : (
          <>
            <button className="button" type="button" onClick={confirm} disabled={confirmStep === "pending"}>
              {confirmStep === "pending" ? "Confirming" : "It happened"}<span aria-hidden="true">✓</span>
            </button>
            {confirmStep === "error" && <p className="helper-text" role="alert">Didn’t go through. Tap again.</p>}
          </>
        ))}
      </article>
    </>
  );
}
