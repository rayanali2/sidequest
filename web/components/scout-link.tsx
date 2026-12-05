"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Check, Copy } from "@/components/icons";
import { Closed, Opening } from "@/components/invite-card";
import { TestMoney } from "@/components/test-money";
import { Portrait } from "@/components/portrait";
import { Route } from "@/components/route";
import { useKeepAwake } from "@/lib/wake-lock";

type Helper = { contact_id: number; display_name: string; title: string | null; company: string | null };
type Card = {
  status: "OPEN" | "CLOSED";
  message: string | null;
  requester: { display_name?: string };
  quest: { ask?: string; location?: string | null; window_start?: string | null; window_end?: string | null };
  reward: { type: string; currency?: string; share_cents?: number; label?: string; perk?: string };
  suggested_helpers: Helper[];
  clarification: string | null;
};
type Phase = "loading" | "gone" | "error" | "open" | "vouched" | "forwarded" | "declined";

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const cad = (cents: number, currency = "CAD") => new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);

function when(card: Card) {
  const start = card.quest.window_start ? new Date(card.quest.window_start) : null;
  if (!start || Number.isNaN(start.getTime())) return "This week";
  return start.toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

async function post(token: string, action: string, body: unknown) {
  const response = await fetch(`/api/scout/${encodeURIComponent(token)}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: response.ok, data: (await response.json().catch(() => null)) as Record<string, string> | null };
}

export function ScoutLink({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [card, setCard] = useState<Card | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [vouch, setVouch] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [channelUsed, setChannelUsed] = useState("");
  useKeepAwake(phase === "open" || phase === "vouched");
  // A double tap lands before the button is disabled: only the first goes out.
  const sending = useRef(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/scout/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!live) return;
        if (response.status === 404 || response.status === 410) return setPhase("gone");
        if (!response.ok) return setPhase("error");
        const data = (await response.json()) as Card;
        setCard(data);
        setPick(data.suggested_helpers[0]?.contact_id ?? null);
        setNote(data.clarification ?? "");
        setPhase(data.status === "OPEN" ? "open" : "gone");
      })
      .catch(() => live && setPhase("error"));
    return () => { live = false; };
  }, [token]);

  async function sendVouch() {
    if (pick === null || !vouch.trim() || sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote("");
    const { ok, data } = await post(token, "vouch", { contact_id: pick, vouch: vouch.trim() }).catch(() => ({ ok: false, data: null }));
    sending.current = false;
    setBusy(false);
    if (!ok || !data) return setNote("Didn’t go through. Tap again.");
    if (data.status === "CLARIFY") return setNote(data.clarification || "Say a little more.");
    setLink(data.helper_link ?? "");
    setPhase("vouched");
  }

  async function send(channel: "SHARE" | "COPY" | "SEND_FOR_ME") {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote("");
    const { ok, data } = await post(token, "forward", { channel }).catch(() => ({ ok: false, data: null }));
    sending.current = false;
    setBusy(false);
    if (!ok) return setNote("Didn’t go through. Tap again.");
    if (data?.status === "NOT_SENT") return setNote("Couldn’t send it. Copy or share the link.");
    if (channel === "COPY" && link) {
      try { await navigator.clipboard.writeText(link); setCopied(true); } catch { /* the link stays on screen */ }
    }
    if (channel === "SHARE" && link && typeof navigator.share === "function") {
      try { await navigator.share({ url: link }); } catch { /* cancelled */ }
    }
    setChannelUsed(channel);
    setPhase("forwarded");
  }

  async function decline(reason: "cant_help" | "no_fit") {
    setBusy(true);
    const { ok } = await post(token, "decline", { reason });
    setBusy(false);
    if (!ok) return setNote("Didn’t go through. Tap again.");
    setPhase("declined");
  }

  if (phase === "loading") return <Opening />;
  if (phase === "gone") return <Closed title={card?.message ?? "This link has moved on."} />;
  if (phase === "error" || !card) return <Closed title="Couldn’t open this link." hint="Check your connection, then open it again." />;

  const share = card.reward.type === "CASH" && card.reward.share_cents !== undefined ? cad(card.reward.share_cents, card.reward.currency) : card.reward.label ?? "";
  const picked = card.suggested_helpers.find((helper) => helper.contact_id === pick);
  const requester = card.requester.display_name;
  const vouched = phase === "vouched" || phase === "forwarded";

  return (
    <article className="stub" aria-labelledby="ask-title">
      <Route
        label="Where this goes"
        stops={[
          { name: requester ?? "", label: requester ? first(requester) : "A friend", reached: true },
          { name: "", label: "You", self: true, reached: vouched },
          { name: picked?.display_name ?? "", label: picked ? first(picked.display_name) : "Someone you know", reached: phase === "forwarded" },
        ]}
      />
      <h1 className="display stub-title ask" id="ask-title">{card.quest.ask}</h1>
      <p className="lede">{requester ?? "A friend"} needs a hand. Who do you know?</p>
      <dl className="stub-detail">
        <div><dt>When</dt><dd>{when(card)}</dd></div>
        {card.quest.location && <div><dt>Where</dt><dd>{card.quest.location}</dd></div>}
        {share && <div><dt>Your share</dt><dd className="amount">{share}{card.reward.type === "CASH" && <TestMoney />}</dd></div>}
      </dl>

      {phase === "open" && (
        <div className="actions">
          {card.suggested_helpers.length > 0 && (
            <ul className="pick-list" aria-label="Who could help">
              {card.suggested_helpers.map((helper) => (
                <li key={helper.contact_id}>
                  <button type="button" className="pick" aria-pressed={pick === helper.contact_id} onClick={() => setPick(helper.contact_id)}>
                    <Portrait name={helper.display_name} lit={pick === helper.contact_id} />
                    <span className="pick-name">{helper.display_name}</span>
                    {(helper.title || helper.company) && <span className="pick-title">{[helper.title, helper.company].filter(Boolean).join(" · ")}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form className="pin-form" onSubmit={(event) => { event.preventDefault(); void sendVouch(); }}>
            <label className="sr-only" htmlFor="vouch">Your word for {picked?.display_name ?? "them"}</label>
            <input id="vouch" className="pin-input vouch-input" maxLength={280} placeholder={picked ? `One line for ${first(picked.display_name)}` : "One line"} value={vouch} onChange={(event) => setVouch(event.target.value)} />
            <button className="button" type="submit" disabled={busy || pick === null || !vouch.trim()}>
              Vouch <ArrowRight />
            </button>
          </form>
          <div className="quiet-row">
            <button type="button" className="quiet" disabled={busy} onClick={() => void decline("cant_help")}>Can’t help</button>
            <button type="button" className="quiet" disabled={busy} onClick={() => void decline("no_fit")}>Not my crowd</button>
          </div>
        </div>
      )}

      {phase === "vouched" && (
        <div className="actions">
          <button className="button" type="button" disabled={busy} onClick={() => void send("SEND_FOR_ME")}>Send it for me <ArrowRight /></button>
          <button className="button quiet-button" type="button" disabled={busy} onClick={() => void send("SHARE")}>Share the link <ArrowRight /></button>
          <button className="button quiet-button" type="button" disabled={busy} onClick={() => void send("COPY")}>Copy the link <Copy /></button>
        </div>
      )}

      {phase === "forwarded" && (
        <button className="button" data-accepted="true" type="button" disabled>
          {copied ? "Link copied" : "Sent"} <Check />
        </button>
      )}
      {phase === "forwarded" && link && channelUsed !== "SEND_FOR_ME" && (
        <p className="helper-text">Didn’t copy? <a className="quiet-link" href={new URL(link, "http://x").pathname} target="_blank" rel="noreferrer">Helper link <ArrowUpRight /></a></p>
      )}
      {phase === "declined" && <p className="helper-text" role="status">Thanks. We’ll try someone else.</p>}
      {note && <p className="helper-text" role="status">{note}</p>}
    </article>
  );
}
