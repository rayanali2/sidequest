"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Check } from "@/components/icons";
import { type CheckInStatus, Closed, InviteCard, Opening, PinStep, Thanks } from "@/components/invite-card";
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
  /** Once the quest is done: the Helper's share and whether it can be claimed (Stripe test mode). */
  claim?: Claim | null;
};
type Claim = {
  share: { label: string; status: string };
  account: { status: "NONE" | "PENDING" | "READY"; onboarding_url?: string | null };
  can_claim: boolean;
};
type Step = "idle" | "pending" | "declined" | "error";
type PinState = Exclude<CheckInStatus, "done">;

const cad = (cents: number, currency = "CAD") => new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);
const closedStates = new Set(["FILLED", "CLOSED", "CANCELLED", "EXPIRED"]);

function when(start?: string | null) {
  const date = start ? new Date(start) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Only ever leave for Stripe's hosted onboarding (or a local fake of it during development). */
function onboardingHost(url: string) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol === "https:" && (hostname === "stripe.com" || hostname.endsWith(".stripe.com"))) return true;
    return protocol === "http:" && (hostname === "127.0.0.1" || hostname === "localhost");
  } catch {
    return false;
  }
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

  // The share is sent when Stripe says the Helper's account is ready. Reading the claim back does that,
  // so check on arrival and whenever the phone returns from Stripe's onboarding.
  const [claim, setClaim] = useState<Claim | null>(null);
  const [claimStep, setClaimStep] = useState<"idle" | "pending" | "error">("idle");
  // Worth reading: they can still claim, or their account is ready and the share is on its way or being retried.
  const waiting = (view?: Claim | null) =>
    Boolean(view) && (view!.can_claim || (view!.account.status === "READY" && ["ALLOCATED", "UNCLAIMED", "FAILED"].includes(view!.share.status)));
  const claimable = card?.status === "COMPLETED" && waiting(claim ?? card.claim);
  const settling = claimable && (claim ?? card?.claim)?.account.status === "READY";
  useEffect(() => {
    if (!claimable) return;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      fetch(`/api/helper/${encodeURIComponent(token)}/claim`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: Claim | null) => { if (data) setClaim(data); })
        .catch(() => undefined);
    };
    read();
    document.addEventListener("visibilitychange", read);
    const timer = settling ? setInterval(read, 5000) : undefined;
    return () => { document.removeEventListener("visibilitychange", read); clearInterval(timer); };
  }, [claimable, settling, token]);

  async function startClaim() {
    if (busy.current) return;
    busy.current = true;
    setClaimStep("pending");
    try {
      const response = await fetch(`/api/helper/${encodeURIComponent(token)}/claim`, { method: "POST", cache: "no-store" });
      const data = response.ok ? ((await response.json()) as Claim) : null;
      const url = data?.account.onboarding_url;
      if (!data) return setClaimStep("error");
      setClaim(data);
      setClaimStep("idle");
      // Stripe's own hosted page (test mode). It sends them back to /stripe/return, which offers this link again.
      if (url && onboardingHost(url)) {
        try { localStorage.setItem("oneaway:claim-return", window.location.pathname); } catch { /* the return page still explains */ }
        window.location.assign(url);
      }
    } catch {
      setClaimStep("error");
    } finally {
      busy.current = false;
    }
  }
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

  if (gone) return <Closed title="Already taken or expired." hint="Ask whoever sent this for a new link." />;
  if (!card) return failed ? <Closed title="Couldn’t open this link." hint="Reload to try again." /> : <Opening />;
  if (closedStates.has(card.status)) {
    return <Closed title={card.status === "CANCELLED" ? "This was cancelled." : "Already taken or expired."} hint={card.message ?? undefined} />;
  }

  const scout = card.scout?.display_name;
  const requester = card.requester?.display_name;
  const them = requester ?? "They";
  const share = card.reward?.share_cents !== undefined ? cad(card.reward.share_cents, card.reward.currency) : "";

  if (step === "declined") {
    return (
      <Closed title="No problem." hint={optedOut ? "We won’t ask again." : `We’ll let ${scout ?? "them"} know.`}>
        {!optedOut && <button className="quiet-link" type="button" onClick={optOut}>Don’t ask me again</button>}
      </Closed>
    );
  }
  if (card.status === "COMPLETED") {
    const mine = claim ?? card.claim ?? null;
    return (
      <Thanks requester={requester} scout={scout} share={share} line={`${them} and you both confirmed it.`}>
        {mine && <p className="helper-text" role="status">{mine.share.label}</p>}
        {mine?.can_claim && (
          <>
            <button className="button" type="button" onClick={startClaim} disabled={claimStep === "pending"}>
              {claimStep === "pending" ? "Opening Stripe" : mine.account.status === "PENDING" ? "Finish claiming" : "Claim your reward"} <ArrowRight />
            </button>
            <p className="helper-text">{claimStep === "error" ? "Didn’t go through. Tap again." : "Stripe test mode: a practice account, no real bank details and no real money."}</p>
          </>
        )}
      </Thanks>
    );
  }

  const time = when(card.window_start);
  const remote = card.mode === "REMOTE";
  const open = card.status === "OPEN";
  const checkedIn = card.status === "CHECKED_IN";
  const helperDone = Boolean(card.progress?.helper_confirmed);
  // Once they have checked in they are plainly there; the choice only matters before that.
  const standInYes = Boolean(card.accepted_by_stand_in) && !checkedIn;
  // The yes is still theirs to give: an open invite, or one a stand-in answered for them.
  const asking = open || standInYes;
  const fits = card.qualifications?.length ? `Saying yes confirms you fit (${card.qualifications.join(", ")})${time ? " and are free then" : ""}.` : "";

  return (
    <InviteCard
      ask={card.ask ?? "A favour, one hop away"}
      line={standInYes ? "An AI stand-in said yes for you, because you hadn’t answered. Is that right?" : !open && !checkedIn && card.brief?.brief ? card.brief.brief : scout ? `${scout} vouched for you.` : "Someone vouched for you."}
      quote={asking ? card.vouch ?? undefined : undefined}
      quoteByAi={Boolean(card.vouch_by_stand_in)}
      requester={requester}
      scout={scout}
      where={card.location ?? undefined}
      when={time}
      time={card.duration_minutes ? `${card.duration_minutes} min` : ""}
      share={share}
      status={!asking ? "accepted" : step === "pending" ? "pending" : step === "error" ? "error" : "ready"}
      acceptedLabel={checkedIn ? "Checked in" : "You’re in"}
      note={step === "error" ? "Didn’t go through. Tap again." : ""}
      fine={open ? fits : ""}
      onAccept={accept}
      onDecline={decline}
      pinStep={(
        <>
          {remote && card.call_link && <a className="button quiet-button" href={card.call_link} target="_blank" rel="noreferrer">Open the call <ArrowUpRight /></a>}
          {!remote && !checkedIn && (
            <PinStep
              pin={pin}
              state={pinState}
              from={requester}
              onChange={(value) => { setPin(value); if (pinState !== "pending") setPinState("idle"); }}
              onSubmit={() => void sendPin()}
            />
          )}
          {(checkedIn || remote) && (helperDone ? (
            <p className="helper-text" role="status">Waiting for {them} to confirm.</p>
          ) : (
            <>
              <button className="button" type="button" onClick={confirm} disabled={confirmStep === "pending"}>
                {confirmStep === "pending" ? "Confirming" : "It happened"} {confirmStep === "pending" ? <ArrowRight /> : <Check />}
              </button>
              {confirmStep === "error" && <p className="helper-text" role="alert">Didn’t go through. Tap again.</p>}
            </>
          ))}
        </>
      )}
    />
  );
}
