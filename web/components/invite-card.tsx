import type { ReactNode } from "react";
import { TestMoney } from "@/components/test-money";
import { ArrowRight, Check } from "@/components/icons";
import { Route } from "@/components/route";
import { StandIn } from "@/components/stand-in";

export type InviteStatus = "ready" | "pending" | "accepted" | "closed" | "error";
export type CheckInStatus = "idle" | "pending" | "wrong" | "locked" | "expired" | "done" | "error";

/**
 * A yes that went through: the whole screen floods with the accent for under a second, the phone gives one short tap
 * (the stage in the room has no phone to tap), and then the PIN step is what is left. It is drawn straight onto the page so it cannot be missed or run twice by a re-render.
 * With reduced motion it is a still colour that lifts, not an animation.
 */
export function celebrateYes({ haptic = true }: { haptic?: boolean } = {}) {
  if (haptic) try { navigator.vibrate?.(30); } catch { /* no haptics here */ }
  if (typeof document === "undefined" || document.querySelector(".yes-flood")) return;
  const flood = document.createElement("div");
  flood.className = "yes-flood";
  flood.setAttribute("aria-hidden", "true");
  document.body.append(flood);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.setTimeout(() => flood.remove(), still ? 450 : 800);
}

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 * What the Helper sees on their phone: who it came through, the ask, their share, and one button.
 * The agent link (/helper) and the Django link (/h/<token>) both draw this; only where the
 * answers go differs.
 */
export function InviteCard({ ask, line, quote, quoteByAi, requester, scout, where, when, time, share, status, ready = true, note, fine, pinStep, onAccept, onDecline, acceptLabel = "Yes, I’ll help", acceptedLabel = "You’re in" }: {
  ask: string;
  /** One sentence on who vouched. */
  line: string;
  /** The Scout's own words, when they wrote some. */
  quote?: string;
  /** An AI stand-in wrote the vouch, because the Scout did not answer in time. */
  quoteByAi?: boolean;
  requester?: string;
  scout?: string;
  where?: string;
  when?: string;
  /** How long it takes. */
  time?: string;
  share?: string;
  status: InviteStatus;
  /** False until the page's script runs, so a tap on the server-drawn button is never lost. */
  ready?: boolean;
  /** Says why the button did not work, when it did not. */
  note?: string;
  /** What a yes commits to, in one line under the button. */
  fine?: string;
  /** What follows the yes: the PIN form, then the confirmation. */
  pinStep?: ReactNode;
  onAccept(): void;
  onDecline?(): void;
  acceptLabel?: string;
  acceptedLabel?: string;
}) {
  const accepted = status === "accepted";
  return (
    <article className="stub" aria-labelledby="ask-title">
      <Route
        label="How this reached you"
        stops={[
          { name: requester ?? "", label: requester ? first(requester) : "A friend", reached: true },
          { name: scout ?? "", label: scout ? first(scout) : "Someone you know", reached: true },
          { name: "", label: "You", self: true, reached: accepted },
        ]}
      />
      <h1 className="display stub-title ask" id="ask-title">{ask}</h1>
      <p className="lede" data-long={line.length > 110}>{line}</p>
      {quote && <blockquote className="vouch">“{quote.replace(/^["“]|["”]$/g, "")}”{quoteByAi && <> <StandIn /></>}</blockquote>}
      {(where || when || time || share) && (
        <dl className="stub-detail">
          {where && <div><dt>Where</dt><dd>{where}</dd></div>}
          {when && <div><dt>When</dt><dd>{when}</dd></div>}
          {time && <div><dt>Time</dt><dd>{time}</dd></div>}
          {share && <div><dt>Your share</dt><dd className="amount">{share}<TestMoney /></dd></div>}
        </dl>
      )}
      <div className="actions">
        <button className="button" data-accepted={accepted} type="button" onClick={onAccept} disabled={!ready || status === "pending" || accepted || status === "closed"}>
          {accepted ? acceptedLabel : status === "pending" ? "Saying yes" : acceptLabel}
          {accepted ? <Check /> : <ArrowRight />}
        </button>
        {note && <p className="helper-text" role="status">{note}</p>}
        {!accepted && onDecline && <button className="quiet-link" type="button" onClick={onDecline} disabled={status === "pending"}>Not this time</button>}
        {!accepted && fine && <p className="helper-text">{fine}</p>}
        {accepted && pinStep}
      </div>
    </article>
  );
}

/** The six digits the requester reads out. */
export function PinStep({ pin, state, from, onChange, onSubmit }: {
  pin: string;
  /** Who reads the PIN out. */
  from?: string;
  state: CheckInStatus;
  onChange(pin: string): void;
  onSubmit(): void;
}) {
  const done = state === "done";
  return (
    <form className="pin-form" data-checkin={state} onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <label className="helper-text" htmlFor="pin">The PIN {from ? first(from) : "the requester"} reads out</label>
      <input
        id="pin"
        className="pin-input"
        name="pin"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        placeholder="······"
        value={pin}
        disabled={done || state === "pending"}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
      />
      <button className="button" data-accepted={done} type="submit" disabled={pin.length !== 6 || state === "pending" || done}>
        {done ? "Checked in" : state === "pending" ? "Checking" : "Check in"}
        {done ? <Check /> : <ArrowRight />}
      </button>
      {state === "wrong" && <p className="helper-text" role="alert">That PIN is wrong. Ask them to read it again.</p>}
      {state === "locked" && <p className="helper-text" role="alert">Too many tries. Ask {from ? first(from) : "them"} for a new code.</p>}
      {state === "expired" && <p className="helper-text" role="alert">That code expired. Ask {from ? first(from) : "them"} for a new one.</p>}
      {state === "error" && <p className="helper-text" role="alert">Didn’t go through. Try again.</p>}
    </form>
  );
}

/** A link that cannot be answered any more, or could not be opened. */
export function Closed({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <article className="stub">
      <h1 className="display stub-title ask">{title}</h1>
      {hint && <p className="lede">{hint}</p>}
      {children}
    </article>
  );
}

/** Both sides confirmed: the whole route lit, and what the Helper earned. */
export function Thanks({ requester, scout, share, line, children }: { requester?: string; scout?: string; share?: string; line: string; children?: ReactNode }) {
  return (
    <article className="stub">
      <Route
        label="How this reached you"
        stops={[
          { name: requester ?? "", label: requester ? first(requester) : "A friend", reached: true },
          { name: scout ?? "", label: scout ? first(scout) : "Someone you know", reached: true },
          { name: "", label: "You", self: true, reached: true },
        ]}
      />
      <h1 className="display stub-title ask">Thank you.</h1>
      <p className="lede">{line}</p>
      {share && <dl className="stub-detail"><div><dt>Your share</dt><dd className="amount">{share}<TestMoney /></dd></div></dl>}
      {children}
    </article>
  );
}

/** While a link page asks the backend what it is. */
export function Opening() {
  return <div className="opening" role="status"><span aria-hidden="true" /><p className="sr-only">Opening</p></div>;
}
