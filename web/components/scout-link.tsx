"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Check, Copy } from "@/components/icons";
import { Closed, Opening } from "@/components/invite-card";
import { TestMoney } from "@/components/test-money";
import { Portrait } from "@/components/portrait";
import { Route } from "@/components/route";
import { StandIn } from "@/components/stand-in";
import { useKeepAwake } from "@/lib/wake-lock";

type Helper = { contact_id: number; display_name: string; title: string | null; company: string | null };
type Card = {
  status: "OPEN" | "CLOSED";
  message: string | null;
  requester: { display_name?: string };
  quest: { ask?: string; location?: string | null; window_start?: string | null; window_end?: string | null };
  reward: { type: string; currency?: string; share_cents?: number; label?: string; perk?: string };
  suggested_helpers: Helper[];
  /** An AI stand-in answered for this Scout after the wait; their own pick replaces it. */
  stand_in?: boolean;
  clarification: string | null;
};
/** How the Scout is choosing: one of the suggestions, a search of their own contacts, or someone new. */
type Choosing = "suggested" | "search" | "new";
type ApiError = { error?: { message?: string; fields?: Record<string, string[]> } };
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
  return { ok: response.ok, data: (await response.json().catch(() => null)) as (Record<string, string> & ApiError) | null };
}

/** What the server said was wrong with the pick or the words, in its own words; else a plain retry line. */
function problem(data: ApiError | null) {
  const fields = data?.error?.fields ?? {};
  return fields.new_person?.[0] ?? fields.contact_id?.[0] ?? fields.vouch?.[0] ?? "Didn’t go through. Tap again.";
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
  // Someone other than the suggestions: found in the Scout's own contacts, or typed in.
  const [choosing, setChoosing] = useState<Choosing>("suggested");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Helper[] | null>(null);
  const [other, setOther] = useState<Helper | null>(null);
  const [person, setPerson] = useState({ name: "", reach: "" });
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

  // Search the Scout's own contacts as they type (names, titles and companies only; never contact details).
  useEffect(() => {
    if (choosing !== "search") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/scout/${encodeURIComponent(token)}/contacts?search=${encodeURIComponent(query.trim())}`, { cache: "no-store", signal: controller.signal })
        .then((response) => (response.ok ? response.json() : []))
        .then((rows: Helper[]) => setFound(rows.slice(0, 6)))
        .catch(() => { if (!controller.signal.aborted) setFound([]); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [choosing, query, token]);

  // Someone new needs a name and one way to reach them. The server checks it properly; this only gates the button.
  const reach = person.reach.trim();
  const newPerson = person.name.trim() && reach ? { name: person.name.trim(), ...(reach.includes("@") ? { email: reach } : { phone: reach }) } : null;
  const ready = choosing === "new" ? newPerson !== null : pick !== null;

  function choose(next: Choosing) {
    setChoosing(next);
    setNote("");
    if (next === "suggested") setPick(card?.suggested_helpers[0]?.contact_id ?? null);
  }

  async function sendVouch() {
    if (!ready || !vouch.trim() || sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote("");
    const who = choosing === "new" ? { new_person: newPerson } : { contact_id: pick };
    const { ok, data } = await post(token, "vouch", { ...who, vouch: vouch.trim() }).catch(() => ({ ok: false, data: null }));
    sending.current = false;
    setBusy(false);
    if (!ok || !data) return setNote(problem(data));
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
  // The suggestions, plus the one person the Scout found themselves.
  const options = other && !card.suggested_helpers.some((helper) => helper.contact_id === other.contact_id) ? [...card.suggested_helpers, other] : card.suggested_helpers;
  const picked = choosing === "new"
    ? (person.name.trim() ? { contact_id: -1, display_name: person.name.trim(), title: null, company: null } : undefined)
    : options.find((helper) => helper.contact_id === pick);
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

      {phase === "open" && card.stand_in && (
        <p className="helper-text" role="status">You didn’t answer in time, so an AI stand-in picked for you. Your own pick replaces it. <StandIn /></p>
      )}
      {phase === "open" && (
        <div className="actions">
          {choosing !== "new" && options.length > 0 && (
            <ul className="pick-list" aria-label="Who could help">
              {options.map((helper) => (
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
          {choosing === "search" && (
            <div className="pick-other">
              <label className="sr-only" htmlFor="contact-search">Search your contacts</label>
              <input id="contact-search" className="pin-input vouch-input" type="search" autoComplete="off" placeholder="Search your contacts" value={query} onChange={(event) => setQuery(event.target.value)} />
              {found && found.filter((row) => !options.some((helper) => helper.contact_id === row.contact_id)).length > 0 && (
                <ul className="pick-list" aria-label="Your contacts">
                  {found.filter((row) => !options.some((helper) => helper.contact_id === row.contact_id)).map((row) => (
                    <li key={row.contact_id}>
                      <button type="button" className="pick" aria-pressed="false" onClick={() => { setOther(row); setPick(row.contact_id); setQuery(""); setChoosing("suggested"); }}>
                        <Portrait name={row.display_name} />
                        <span className="pick-name">{row.display_name}</span>
                        {(row.title || row.company) && <span className="pick-title">{[row.title, row.company].filter(Boolean).join(" · ")}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {found && found.length === 0 && <p className="helper-text" role="status">No one by that name who can be asked.</p>}
            </div>
          )}
          {choosing === "new" && (
            <div className="pick-other">
              <label className="sr-only" htmlFor="new-name">Their name</label>
              <input id="new-name" className="pin-input vouch-input" autoComplete="off" maxLength={200} placeholder="Their name" value={person.name} onChange={(event) => setPerson({ ...person, name: event.target.value })} />
              <label className="sr-only" htmlFor="new-reach">Their email or phone</label>
              <input id="new-reach" className="pin-input vouch-input" autoComplete="off" inputMode="email" maxLength={200} placeholder="Their email or phone" value={person.reach} onChange={(event) => setPerson({ ...person, reach: event.target.value })} />
              <p className="helper-text">Only used to send them this one invite. {requester ? first(requester) : "The requester"} never sees it.</p>
            </div>
          )}
          <div className="quiet-row">
            {choosing !== "search" && <button type="button" className="quiet" disabled={busy} onClick={() => choose("search")}>Someone else I know</button>}
            {choosing !== "new" && <button type="button" className="quiet" disabled={busy} onClick={() => choose("new")}>Not in my contacts</button>}
            {choosing !== "suggested" && card.suggested_helpers.length > 0 && <button type="button" className="quiet" disabled={busy} onClick={() => choose("suggested")}>Back to suggestions</button>}
          </div>
          <form className="pin-form" onSubmit={(event) => { event.preventDefault(); void sendVouch(); }}>
            <label className="sr-only" htmlFor="vouch">Your word for {picked?.display_name ?? "them"}</label>
            <input id="vouch" className="pin-input vouch-input" maxLength={280} placeholder={picked ? `One line for ${first(picked.display_name)}` : "One line"} value={vouch} onChange={(event) => setVouch(event.target.value)} />
            <button className="button" type="submit" disabled={busy || !ready || !vouch.trim()}>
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
