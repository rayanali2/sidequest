"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadStripe, type Elements, type PaymentElement, type Stripe } from "@/lib/stripe-js";
import { InviteQr } from "@/components/invite-qr";
import "./requester-actions.css";

/**
 * The requester's two hands-on moments in a Django run (ONEAWAY_BACKEND=django). Both talk to the web
 * server's own /api/quests/<id>/... routes, which hold the requester's credentials; in agent mode those
 * routes answer 404 and both components render nothing.
 */

async function ask(questId: string, action: string, body?: unknown) {
  const response = await fetch(`/api/quests/${questId}/${action}`, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  return { status: response.status, data: response.ok ? ((await response.json().catch(() => null)) as Record<string, unknown> | null) : null };
}

/** The link to hand the Scout. The one-button run only emails it, so the requester shows it here. */
export function ScoutHandoff({ questId, scout, reachable, round = 0 }: {
  questId: string;
  scout?: string;
  reachable: boolean;
  /** Goes up each time the quest moves on to another Scout; the link shown is then fetched again. */
  round?: number;
}) {
  const [link, setLink] = useState("");
  const [who, setWho] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!questId) return;
    let live = true;
    // The link on screen belongs to the Scout who passed: take it down until the next one's is in.
    if (round > 0) { setLink(""); setWho(""); setCopied(false); }
    (async () => {
      // With recorded answers a Scout is picked at once. A live ranking takes 10 to 15 seconds, and until
      // then the backend answers "no Scout yet" (409, nothing is created), so keep asking for a minute.
      for (let attempt = 0; attempt < 40 && live; attempt++) {
        const result = await ask(questId, "scout-link").catch(() => ({ status: 0, data: null }));
        if (!live || result.status === 404) return;
        const url = typeof result.data?.scout_link === "string" ? result.data.scout_link : "";
        if (url) {
          // The link may name another origin (PUBLIC_BASE_URL); this page's own origin always serves /s/<token>.
          setLink(new URL(url, window.location.origin).pathname);
          const name = (result.data?.scout as { display_name?: string } | undefined)?.display_name;
          if (name) setWho(name);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    })();
    return () => { live = false; };
  }, [questId, round]);

  if (!link) return null;
  const name = who || scout || "your Scout";
  return (
    <aside className="handoff" aria-label="Scout link">
      <p className="handoff-title">{round > 0 ? `Trying someone else. Send this to ${name}` : `Send this to ${name}`}</p>
      {reachable && <InviteQr href={link} label="QR code for the Scout link" caption="Scan to vouch" />}
      <div className="handoff-row">
        <a className="handoff-link" href={link} target="_blank" rel="noreferrer">{window.location.host}{link}</a>
        <button
          className="handoff-copy"
          type="button"
          onClick={() => navigator.clipboard?.writeText(new URL(link, window.location.origin).toString()).then(() => setCopied(true), () => undefined)}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </aside>
  );
}

/**
 * Once the Helper has accepted: the PIN to read out (it lives about a minute, so it renews itself),
 * then "It happened". The quest completes when the Helper confirms as well.
 */
export function RequesterCheckIn({ questId, helper, accepted, checkedIn, done }: { questId: string; helper: string; accepted: boolean; checkedIn: boolean; done: boolean }) {
  const [pin, setPin] = useState("");
  const [scanUrl, setScanUrl] = useState("");
  const [left, setLeft] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const expires = useRef(0);

  const renew = useCallback(async () => {
    const result = await ask(questId, "checkin-code").catch(() => ({ status: 0, data: null }));
    const code = typeof result.data?.pin === "string" ? result.data.pin : "";
    if (!code) return;
    const ttl = typeof result.data?.ttl_seconds === "number" ? result.data.ttl_seconds : 60;
    expires.current = Date.now() + ttl * 1000;
    setPin(code);
    // The same code as a link: its QR opens /c/<code> on the Helper's phone (POST /api/checkin/<code>).
    setScanUrl(typeof result.data?.url === "string" ? result.data.url : "");
    setLeft(ttl);
  }, [questId]);

  const showPin = Boolean(questId) && accepted && !checkedIn && !done;
  useEffect(() => {
    if (!showPin) return;
    void renew();
    const timer = setInterval(() => {
      const remaining = Math.ceil((expires.current - Date.now()) / 1000);
      setLeft(Math.max(0, remaining));
      if (remaining <= 5) { expires.current = Date.now() + 60_000; void renew(); }
    }, 1000);
    return () => clearInterval(timer);
  }, [showPin, renew]);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    const result = await ask(questId, "confirm", { done: true }).catch(() => ({ status: 0, data: null }));
    setBusy(false);
    if (result.data) setConfirmed(true);
    else setFailed(true);
  }

  if (showPin && pin) {
    return (
      <div className="pin-dock" aria-live="polite">
        <p className="pin-code" aria-label={`PIN ${pin.split("").join(" ")}`}>{pin}</p>
        <p className="checkin-note">Read it to {helper}. {left > 0 ? `Good for ${left}s.` : "Renewing."}</p>
        {scanUrl && <InviteQr href={scanUrl} label="QR code to check in" caption="Or scan" />}
      </div>
    );
  }
  if (questId && checkedIn && !done) {
    return (
      <div className="pin-dock" aria-live="polite">
        {confirmed ? (
          <p className="checkin-note">Waiting for {helper} to confirm.</p>
        ) : (
          <>
            <button className="checkin-confirm" type="button" onClick={confirm} disabled={busy}>{busy ? "Confirming" : "It happened"}</button>
            <p className="checkin-note">{failed ? "Didn’t go through. Tap again." : `${helper} checked in. Confirm once you have met.`}</p>
          </>
        )}
      </div>
    );
  }
  return null;
}

/**
 * The requester's two ways to change course on a Django run, out of the way at the top right.
 *
 * Cancel, any time before the quest completes. Two taps, because it can't be undone: everyone's link
 * stops working, no reward goes out and any card hold is released. The run screen then hears
 * `quest_cancelled` on its stream and says so.
 *
 * Change the time or place, while nobody has said yes yet (`canReschedule`). After a yes the Helper has
 * to agree to the new time, which the app handles; this screen does not step back, so it does not offer it.
 */
export function CancelQuest({ questId, canReschedule = false }: { questId: string; canReschedule?: boolean }) {
  const [step, setStep] = useState<"idle" | "sure" | "busy" | "failed" | "when" | "saving">("idle");
  const [when, setWhen] = useState("");
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  if (!questId) return null;

  async function cancel() {
    setStep("busy");
    const result = await ask(questId, "cancel").catch(() => ({ status: 0, data: null }));
    // 404: not a Django run. Anything else that isn't a success can be tried again.
    if (!result.data) setStep(result.status === 404 ? "idle" : "failed");
  }

  async function reschedule() {
    const start = when ? new Date(when) : null;
    if (start && Number.isNaN(start.getTime())) return setNote("Pick a date and time.");
    if (start && start.getTime() < Date.now()) return setNote("Pick a time that hasn’t passed.");
    const changes = {
      // An hour's window from the chosen start, in the time zone of this screen.
      ...(start ? { window_start: start.toISOString(), window_end: new Date(start.getTime() + 60 * 60 * 1000).toISOString() } : {}),
      ...(place.trim() ? { location: place.trim() } : {}),
    };
    setStep("saving");
    setNote("");
    const result = await ask(questId, "reschedule", changes).catch(() => ({ status: 0, data: null }));
    setStep(result.data ? "idle" : "when");
    setNote(result.data ? "Changed. Anyone already asked was told." : result.status === 409 ? "Too late to change it now." : "Didn’t go through. Try again.");
    if (result.data) { setWhen(""); setPlace(""); }
  }

  if (step === "when" || step === "saving") {
    return (
      <form className="cancel-quest reschedule" aria-label="Change the time or place" onSubmit={(event) => { event.preventDefault(); void reschedule(); }}>
        <label className="sr-only" htmlFor="new-when">New time</label>
        <input id="new-when" type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} />
        <label className="sr-only" htmlFor="new-place">New place</label>
        <input id="new-place" type="text" maxLength={200} placeholder="New place (optional)" value={place} onChange={(event) => setPlace(event.target.value)} />
        <button type="submit" disabled={step === "saving" || (!when && !place.trim())}>{step === "saving" ? "Saving" : "Save"}</button>
        <button type="button" onClick={() => { setStep("idle"); setNote(""); }} disabled={step === "saving"}>Never mind</button>
        {note && <span role="alert">{note}</span>}
      </form>
    );
  }
  if (step === "idle") {
    return (
      <div className="cancel-quest" role="group" aria-label="Change this quest">
        {note && <span role="status">{note}</span>}
        {canReschedule && <button type="button" onClick={() => { setStep("when"); setNote(""); }}>Change time or place</button>}
        <button type="button" onClick={() => { setStep("sure"); setNote(""); }}>Cancel quest</button>
      </div>
    );
  }
  return (
    <div className="cancel-quest" role="group" aria-label="Cancel this quest?">
      <span>{step === "failed" ? "Didn’t go through." : "Cancel for everyone?"}</span>
      <button type="button" onClick={cancel} disabled={step === "busy"}>{step === "busy" ? "Cancelling" : "Yes, cancel"}</button>
      <button type="button" onClick={() => setStep("idle")} disabled={step === "busy"}>Keep it</button>
    </div>
  );
}

const cad = (cents: number, currency: string) => new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);

/**
 * Before anyone is asked, a cash reward is held on a card (Stripe test mode). The whole product runs on
 * test money, so the hold uses one of Stripe's own test cards and needs no card form: the server confirms
 * it. Charged only when both people confirm; released if the quest is cancelled or expires.
 * `onHeld` fires once the hold is in and the quest is running; `onDropped` after the requester backs out.
 */
export function HoldReward({ questId, split, onHeld, onDropped }: {
  questId: string;
  split: { total_cents: number; helper_cents: number; scout_cents: number; currency: string };
  onHeld: () => void;
  onDropped: () => void;
}) {
  const [step, setStep] = useState<"idle" | "busy">("idle");
  const [note, setNote] = useState("");
  const [paying, setPaying] = useState(false);
  const busy = useRef(false);
  const total = `${cad(split.total_cents, split.currency)} ${split.currency}`;

  async function hold(card: "pm_card_visa" | "pm_card_chargeDeclined") {
    if (busy.current) return;
    busy.current = true;
    setStep("busy");
    setNote("");
    try {
      const held = await ask(questId, "hold", { test_card: card });
      if (held.data?.status !== "AUTHORIZED") {
        // A decline comes back as FAILED with Stripe's reason; anything else is Stripe or the server being away.
        const why = typeof held.data?.error === "string" && held.data.error ? held.data.error : "";
        return setNote(held.data?.status === "FAILED" ? `${why || "The card was declined."} Nothing was held.` : "Couldn’t reach Stripe. Try again.");
      }
      const started = await ask(questId, "run");
      if (!started.data) return setNote("The hold is in, but the quest didn’t start. Try again.");
      onHeld();
    } catch {
      setNote("Didn’t go through. Try again.");
    } finally {
      busy.current = false;
      setStep("idle");
    }
  }

  async function drop() {
    if (busy.current) return;
    busy.current = true;
    setStep("busy");
    // Cancelling releases any hold and closes the quest; nobody was asked yet.
    await ask(questId, "cancel").catch(() => undefined);
    busy.current = false;
    onDropped();
  }

  return (
    <aside className="handoff hold" aria-label="Hold the reward" data-paying={paying}>
      <p className="handoff-title">Hold {total} for this quest</p>
      <p className="checkin-note">
        {cad(split.helper_cents, split.currency)} to your Helper and {cad(split.scout_cents, split.currency)} to your Scout, only if you both confirm it happened.
        Released if it’s cancelled or expires.
      </p>
      {!paying && (
        <>
          <button className="checkin-confirm" type="button" disabled={step === "busy"} onClick={() => void hold("pm_card_visa")}>
            {step === "busy" ? "Holding" : "Hold the reward"}
          </button>
          <p className="checkin-note django-only test-mode">Stripe test mode: a test card, not a real payment.</p>
        </>
      )}
      {note && <p className="checkin-note" role="alert">{note}</p>}
      {paying ? (
        <CardForm questId={questId} total={total} onHeld={async () => {
          const started = await ask(questId, "run").catch(() => ({ status: 0, data: null }));
          if (started.data) onHeld();
          else setNote("The hold is in, but the quest didn’t start. Try again.");
        }} onClose={() => setPaying(false)} />
      ) : null}
      <div className="hold-row">
        {!paying && <button className="test-mode" type="button" disabled={step === "busy"} onClick={() => { setNote(""); setPaying(true); }}>Enter a card</button>}
        {!paying && <button className="test-mode" type="button" disabled={step === "busy"} onClick={() => void hold("pm_card_chargeDeclined")}>Try a declined card</button>}
        <button type="button" disabled={step === "busy"} onClick={() => void drop()}>Not now</button>
      </div>
    </aside>
  );
}

/**
 * Stripe's own card form (Payment Element, test mode), for holding the reward on a card someone types in:
 * 4242 4242 4242 4242, or 4000 0025 0000 3155 to see the bank's check. Card details go straight to
 * Stripe; this page never sees them. The hold is confirmed here, and the backend reads it back from
 * Stripe before anyone is asked.
 */
function CardForm({ questId, total, onHeld, onClose }: { questId: string; total: string; onHeld: () => Promise<void>; onClose: () => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const form = useRef<{ stripe: Stripe; elements: Elements } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "busy" | "unavailable">("loading");
  const [note, setNote] = useState("");

  useEffect(() => {
    let live = true;
    let element: PaymentElement | undefined;
    (async () => {
      const started = await ask(questId, "card").catch(() => ({ status: 0, data: null }));
      const secret = typeof started.data?.client_secret === "string" ? started.data.client_secret : "";
      const key = typeof started.data?.publishable_key === "string" ? started.data.publishable_key : "";
      if (!live) return;
      if (!secret || !key) {
        setState("unavailable");
        return setNote(key ? "Couldn’t start the card form. Try again." : "The card form isn’t set up here (no Stripe publishable key). Use the test card above.");
      }
      try {
        const stripe = await loadStripe(key);
        if (!live || !mount.current) return;
        const style = getComputedStyle(document.documentElement);
        const color = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
        const elements = stripe.elements({
          clientSecret: secret,
          appearance: {
            theme: "night",
            variables: {
              colorPrimary: color("--accent", "#d4f28c"),
              colorBackground: color("--surface", "#141512"),
              colorText: color("--foreground", "#f4f5ed"),
              borderRadius: "12px",
            },
          },
        });
        // Card only, and no offer to save details with Stripe's Link: one short form.
        element = elements.create("payment", { layout: "tabs", wallets: { link: "never", applePay: "never", googlePay: "never" } });
        element.on("ready", () => live && setState("ready"));
        element.mount(mount.current);
        form.current = { stripe, elements };
      } catch (error) {
        if (live) { setState("unavailable"); setNote(error instanceof Error ? error.message : "Stripe couldn’t be loaded."); }
      }
    })();
    return () => { live = false; element?.destroy(); };
  }, [questId]);

  async function submit() {
    const current = form.current;
    if (!current || state !== "ready") return;
    setState("busy");
    setNote("");
    const checked = await current.elements.submit();
    if (checked.error) { setState("ready"); return setNote(checked.error.message ?? "Check the card details."); }
    // A bank check (3-D Secure) opens over this page; nothing navigates away unless the card needs it.
    const result = await current.stripe.confirmPayment({
      elements: current.elements,
      redirect: "if_required",
      confirmParams: { return_url: window.location.href },
    });
    if (result.error) { setState("ready"); return setNote(`${result.error.message ?? "The card was declined."} Nothing was held.`); }
    if (result.paymentIntent?.status !== "requires_capture") { setState("ready"); return setNote("The card wasn’t held. Try again."); }
    await onHeld();
    setState("ready");
  }

  return (
    <form className="card-form" aria-label="Card" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div ref={mount} className="card-element" data-state={state} />
      {state === "loading" && <p className="checkin-note" role="status">Opening Stripe…</p>}
      {state !== "unavailable" && (
        <button className="checkin-confirm" type="submit" disabled={state !== "ready"}>{state === "busy" ? "Holding" : `Hold ${total}`}</button>
      )}
      {note && <p className="checkin-note" role="alert">{note}</p>}
      <p className="checkin-note">Card details go to Stripe, not to OneAway.<span className="test-mode"> Test mode: use 4242 4242 4242 4242.</span></p>
      <div className="hold-row"><button type="button" onClick={onClose} disabled={state === "busy"}>Back</button></div>
    </form>
  );
}
