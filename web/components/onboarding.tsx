"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConsentToggles } from "@/components/consent";
import { ArrowRight, Check } from "@/components/icons";
import { Opening } from "@/components/invite-card";
import { Portrait } from "@/components/portrait";
import { SignIn } from "@/components/sign-in";
import { leaveForStripe } from "@/lib/stripe-host";
import { mine, useSession, type Consent } from "@/lib/visitor";

type Profile = { display_name: string; phone: string; enrichment_allowed: boolean };
type Summary = { total: number; by_source: Record<string, number>; enriched: number };
type Imported = { created: number; updated: number; unchanged: number; errors: { row?: number; error?: string }[] };
type Payouts = { status: "NONE" | "PENDING" | "READY"; onboarding_url: string | null; label: string };

const sources: Record<string, string> = { GOOGLE: "Google", LINKEDIN: "LinkedIn", CSV: "a file", MANUAL: "added by hand" };

function summed(result: Imported): string {
  const skipped = result.errors.length;
  const first = result.errors[0];
  return `Added ${result.created}, updated ${result.updated}${result.unchanged ? `, ${result.unchanged} already there` : ""}`
    + (skipped ? `. ${skipped} row${skipped === 1 ? "" : "s"} skipped${first?.error ? ` (row ${first.row ?? "?"}: ${first.error})` : ""}.` : ".");
}

/**
 * A Scout's setup on the web (SID-60), one page top to bottom: contacts, who may ask, public work lookups,
 * and payouts. Each part works alone and says where it stands, so someone can stop after contacts and
 * still be asked. Contacts stay the Scout's own: friends never see them, and they can be deleted here.
 */
export function Onboarding() {
  const { session, refresh, signOut } = useSession();
  const me = session?.me ?? null;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [consents, setConsents] = useState<Consent[]>([]);
  const [payouts, setPayouts] = useState<Payouts | null>(null);
  const [contactNote, setContactNote] = useState("");
  const [payoutNote, setPayoutNote] = useState("");
  const [profileNote, setProfileNote] = useState("");
  const [busy, setBusy] = useState("");
  const [person, setPerson] = useState({ name: "", reach: "", also: "", title: "", company: "" });
  const [adding, setAdding] = useState(false);
  const [sure, setSure] = useState(false);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const working = useRef(false);
  const typing = useRef(false);
  const typingName = useRef(false);

  const load = useCallback(async () => {
    const [mine_, counts, allowed, account] = await Promise.all([
      mine<Profile>("me"),
      mine<Summary>("contacts/summary"),
      mine<Consent[]>("consents"),
      mine<Payouts>("me/payouts"),
    ]);
    // Reading the account again must not wipe a number that is being typed.
    if (mine_.data) {
      setProfile(mine_.data);
      if (!typing.current) setPhone(mine_.data.phone ?? "");
      if (!typingName.current) setName(mine_.data.display_name ?? "");
    }
    if (counts.data) setSummary(counts.data);
    if (allowed.data) setConsents(allowed.data);
    if (account.data) setPayouts(account.data);
  }, []);

  useEffect(() => {
    if (!me) return;
    void load();
    // Back from Google with contacts, or from Stripe: say what happened, then read the state again.
    const google = new URLSearchParams(window.location.search).get("google");
    if (google === "failed") setContactNote("Couldn’t read your Google contacts. Try again, or add them another way.");
    else if (google) setContactNote(`Imported ${google} contact${google === "1" ? "" : "s"} from Google.`);
    const again = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [me, load]);

  /**
   * One change at a time; a double tap sends once. The counts are read again afterwards without holding
   * the next action back, so someone who picks a second file straight away is not silently ignored.
   */
  async function once(name: string, work: () => Promise<unknown>): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(name);
    try { await work(); } finally { working.current = false; setBusy(""); }
    void load();
  }

  async function upload(kind: "linkedin" | "csv", file: File | undefined) {
    if (!file) return;
    await once(kind, async () => {
      setContactNote("");
      const form = new FormData();
      form.append("file", file);
      try {
        const response = await fetch(`/api/me/contacts/import/${kind}`, { method: "POST", body: form, cache: "no-store" });
        const data = (await response.json().catch(() => null)) as (Imported & { error?: { message?: string; fields?: Record<string, string[]> } }) | null;
        if (response.ok && data) setContactNote(summed(data));
        else setContactNote(Object.values(data?.error?.fields ?? {})[0]?.[0] || data?.error?.message || "That file didn’t go through. Try again.");
      } catch {
        setContactNote("That file didn’t go through. Check your connection.");
      }
    });
  }

  async function addOne() {
    const reach = person.reach.trim();
    await once("add", async () => {
      setContactNote("");
      // One field is enough; a second lets an invite fall back to email when a text can't be sent.
      const reaches = [reach, person.also.trim()].filter(Boolean);
      const email = reaches.find((one) => one.includes("@"));
      const mobile = reaches.find((one) => !one.includes("@"));
      const body = { name: person.name.trim(), title: person.title.trim(), company: person.company.trim(), ...(email ? { email } : {}), ...(mobile ? { phone: mobile } : {}) };
      const result = await mine<Imported>("contacts", "POST", body);
      if (!result.data) return setContactNote(result.message);
      setContactNote(result.data.created ? `Added ${body.name}.` : `${body.name} was already there; details updated.`);
      setPerson({ name: "", reach: "", also: "", title: "", company: "" });
    });
  }

  async function removeAll() {
    await once("delete", async () => {
      const result = await mine<{ deleted: number }>("contacts", "DELETE");
      setSure(false);
      setContactNote(result.data ? `Deleted ${result.data.deleted} contact${result.data.deleted === 1 ? "" : "s"}. Nothing is kept.` : result.message);
    });
  }

  /** A switch shows its new position at once and goes back if the server says no. */
  async function setLookups(allowed: boolean) {
    if (!profile) return;
    setProfileNote("");
    setProfile({ ...profile, enrichment_allowed: allowed });
    const result = await mine<Profile>("me", "PATCH", { enrichment_allowed: allowed });
    if (result.data) setProfile(result.data);
    else { setProfile((current) => (current ? { ...current, enrichment_allowed: !allowed } : current)); setProfileNote(result.message); }
  }

  async function savePhone() {
    await once("profile", async () => {
      setProfileNote("");
      const result = await mine<Profile>("me", "PATCH", { phone: phone.trim() });
      if (result.data) { typing.current = false; setProfile(result.data); setPhone(result.data.phone ?? ""); setProfileNote(result.data.phone ? "Saved." : "Removed."); }
      else setProfileNote(result.message);
    });
  }

  /** Signing in with an emailed code names someone after the start of their address; this is how they say who they are. */
  async function saveName() {
    await once("name", async () => {
      setProfileNote("");
      const result = await mine<Profile>("me", "PATCH", { display_name: name.trim() });
      if (result.data) { typingName.current = false; setProfile(result.data); setName(result.data.display_name ?? ""); setProfileNote("Saved."); void refresh(); }
      else setProfileNote(result.message);
    });
  }

  async function connect() {
    await once("payouts", async () => {
      setPayoutNote("");
      const result = await mine<Payouts>("me/payouts", "POST");
      if (!result.data) return setPayoutNote(result.message);
      setPayouts(result.data);
      if (result.data.onboarding_url && !leaveForStripe(result.data.onboarding_url)) setPayoutNote("Couldn’t open Stripe. Try again.");
    });
  }

  if (session === undefined) return <Opening />;
  if (!session) return <article className="stub"><h1 className="display stub-title">Couldn’t reach OneAway.</h1><p className="lede">Check your connection, then try again.</p></article>;
  if (!me) {
    return (
      <article className="stub" aria-labelledby="setup-title">
        <h1 className="display stub-title" id="setup-title">Set up as a Scout.</h1>
        <p className="lede">When a friend needs a hand, OneAway asks you who you know. Sign in to start.</p>
        <SignIn ways={session.ways} next="/onboarding" onSignedIn={refresh} />
      </article>
    );
  }

  const total = summary?.total ?? 0;
  const from = Object.entries(summary?.by_source ?? {}).filter(([, count]) => count > 0).map(([source, count]) => `${count} ${sources[source] ?? source.toLowerCase()}`).join(", ");
  const asking = consents.filter((row) => row.routing_allowed).length;

  return (
    <article className="stub setup" aria-labelledby="setup-title">
      <div className="setup-who">
        <Portrait name={me.display_name || "You"} photo={me.photo_url ?? undefined} lit size="4.5rem" />
        <ol className="setup-rail" aria-label="Setup progress">
          <li data-done={total > 0} />
          <li data-done={asking > 0} />
          <li data-done={Boolean(profile?.enrichment_allowed)} />
          <li data-done={payouts?.status === "READY"} />
        </ol>
      </div>
      <h1 className="display stub-title" id="setup-title">Set up as a Scout.</h1>
      <p className="lede">When a friend needs a hand, OneAway asks you who you know. Your contacts stay yours: friends never see them.</p>
      <p className="helper-text" id="what-we-access">
        What OneAway sees: only the contacts you add on this page. Not your inbox or messages, not your social accounts, and nothing is scraped. You can delete them here at any time.
      </p>

      <section className="setup-step" aria-labelledby="step-contacts" data-done={total > 0}>
        <h2 id="step-contacts">1. Your contacts</h2>
        <p className="setup-state" role="status">{summary ? (total ? `${total} contact${total === 1 ? "" : "s"}${from ? `: ${from}` : ""}.` : "None yet. Add them any way below.") : "…"}</p>
        <div className="actions">
          {session.ways.google && <a className="button quiet-button" href="/auth/google?next=/onboarding&contacts=1">Import from Google <ArrowRight /></a>}
          <label className="button quiet-button file-button" data-busy={busy === "linkedin"}>
            {busy === "linkedin" ? "Reading the file" : "Upload LinkedIn Connections.csv"}
            <input type="file" accept=".csv,text/csv" aria-label="LinkedIn Connections.csv" disabled={Boolean(busy)} onChange={(event) => { void upload("linkedin", event.target.files?.[0]); event.target.value = ""; }} />
          </label>
          <label className="button quiet-button file-button" data-busy={busy === "csv"}>
            {busy === "csv" ? "Reading the file" : "Upload another CSV"}
            <input type="file" accept=".csv,text/csv" aria-label="Contacts CSV" disabled={Boolean(busy)} onChange={(event) => { void upload("csv", event.target.files?.[0]); event.target.value = ""; }} />
          </label>
          {!adding && <button className="button quiet-button" type="button" onClick={() => setAdding(true)}>Add someone by hand <ArrowRight /></button>}
        </div>
        {adding && (
          <form className="pick-other" onSubmit={(event) => { event.preventDefault(); void addOne(); }}>
            <label className="sr-only" htmlFor="contact-name">Name</label>
            <input id="contact-name" className="pin-input vouch-input" autoComplete="off" maxLength={200} placeholder="Name" value={person.name} onChange={(event) => setPerson({ ...person, name: event.target.value })} />
            <label className="sr-only" htmlFor="contact-reach">Email or phone</label>
            <input id="contact-reach" className="pin-input vouch-input" autoComplete="off" maxLength={200} placeholder="Email or phone" value={person.reach} onChange={(event) => setPerson({ ...person, reach: event.target.value })} />
            <label className="sr-only" htmlFor="contact-also">A second way to reach them</label>
            <input id="contact-also" className="pin-input vouch-input" autoComplete="off" maxLength={200} placeholder="A second way: email, or phone (optional)" value={person.also} onChange={(event) => setPerson({ ...person, also: event.target.value })} />
            <label className="sr-only" htmlFor="contact-title">What they do</label>
            <input id="contact-title" className="pin-input vouch-input" autoComplete="off" maxLength={200} placeholder="What they do (optional)" value={person.title} onChange={(event) => setPerson({ ...person, title: event.target.value })} />
            <label className="sr-only" htmlFor="contact-company">Where</label>
            <input id="contact-company" className="pin-input vouch-input" autoComplete="off" maxLength={200} placeholder="Where (optional)" value={person.company} onChange={(event) => setPerson({ ...person, company: event.target.value })} />
            <button className="button" type="submit" disabled={Boolean(busy) || !person.name.trim() || !person.reach.trim()}>Add <ArrowRight /></button>
          </form>
        )}
        {contactNote && <p className="helper-text" role="status">{contactNote}</p>}
        <p className="helper-text">LinkedIn: Settings → Data privacy → Get a copy of your data → Connections. The file can take up to a day to arrive.</p>
        {total > 0 && (
          <p className="helper-text">
            {sure
              ? <>Delete all {total} for good? <button className="quiet" type="button" disabled={Boolean(busy)} onClick={() => void removeAll()}>Yes, delete</button> <button className="quiet" type="button" onClick={() => setSure(false)}>Keep them</button></>
              : <button className="quiet" type="button" onClick={() => setSure(true)}>Delete my contacts</button>}
          </p>
        )}
      </section>

      <section className="setup-step" aria-labelledby="step-friends" data-done={asking > 0}>
        <h2 id="step-friends">2. Who may ask you</h2>
        <p className="setup-state" role="status">
          {consents.length === 0 ? "No friends yet. Open a friend’s invite link, or share yours." : asking ? `${asking} friend${asking === 1 ? "’s" : "s’"} quests can come to you.` : "Nobody yet. Switch it on for the friends you’d help."}
        </p>
        {consents.map((consent) => (
          <div className="setup-friend" key={consent.requester.id}>
            <p className="pick-name">{consent.requester.display_name}</p>
            <ConsentToggles consent={consent} onChange={(next) => setConsents((all) => all.map((row) => (row.requester.id === next.requester.id ? next : row)))} />
          </div>
        ))}
        <Link className="button quiet-button" href="/friends">Friends and your invite link <ArrowRight /></Link>
      </section>

      <section className="setup-step" aria-labelledby="step-lookups" data-done={Boolean(profile?.enrichment_allowed)}>
        <h2 id="step-lookups">3. Better matches</h2>
        <fieldset className="consent">
          <legend className="sr-only">Public work lookups</legend>
          <label>
            <input type="checkbox" checked={Boolean(profile?.enrichment_allowed)} disabled={!profile} onChange={(event) => void setLookups(event.target.checked)} />
            <span><b>Look up public work info about my contacts</b>Job, company and public projects, from public pages, to find better matches. Never home addresses, family or personal social accounts. Switching it off deletes what was found.</span>
          </label>
        </fieldset>
        <form className="pick-other" onSubmit={(event) => { event.preventDefault(); void saveName(); }}>
          <label className="sr-only" htmlFor="my-name">Your name</label>
          <input id="my-name" className="pin-input vouch-input" autoComplete="name" maxLength={120} placeholder="Your name, as friends know you" value={name} onChange={(event) => { typingName.current = true; setName(event.target.value); }} />
          {name.trim() && name.trim() !== (profile?.display_name ?? "") && <button className="button quiet-button" type="submit" disabled={Boolean(busy)}>Save name <ArrowRight /></button>}
        </form>
        <form className="pick-other" onSubmit={(event) => { event.preventDefault(); void savePhone(); }}>
          <label className="sr-only" htmlFor="my-phone">Your mobile number</label>
          <input id="my-phone" className="pin-input vouch-input" type="tel" autoComplete="tel" maxLength={32} placeholder="Your mobile number (optional)" value={phone} onChange={(event) => { typing.current = true; setPhone(event.target.value); }} />
          {phone.trim() !== (profile?.phone ?? "") && <button className="button quiet-button" type="submit" disabled={Boolean(busy)}>Save number <ArrowRight /></button>}
        </form>
        <p className="helper-text">Your name is what friends and the people you refer see in a text or email. With a number, a friend’s ask is texted to you when possible. Otherwise it’s emailed.</p>
        {profileNote && <p className="helper-text" role="status">{profileNote}</p>}
      </section>

      <section className="setup-step" aria-labelledby="step-payouts" data-done={payouts?.status === "READY"}>
        <h2 id="step-payouts">4. Your share</h2>
        <p className="setup-state" role="status">
          {payouts?.status === "READY" ? "Stripe is connected. Your share is sent when a quest you helped route completes."
            : payouts?.status === "PENDING" ? "Stripe isn’t finished yet. Shares wait for you until it is."
            : "Not connected. You can still help; your share waits until you connect."}
        </p>
        {payouts?.status === "READY"
          ? <button className="button" data-accepted="true" type="button" disabled>Connected <Check /></button>
          : <button className="button quiet-button" type="button" disabled={Boolean(busy)} onClick={() => void connect()}>{busy === "payouts" ? "Opening Stripe" : payouts?.status === "PENDING" ? "Finish connecting Stripe" : "Connect Stripe"} <ArrowRight /></button>}
        <p className="helper-text test-mode">{payouts?.label || "Stripe test mode, not real money"}. A practice account: no real bank details.</p>
        {payoutNote && <p className="helper-text" role="alert">{payoutNote}</p>}
      </section>

      <p className="signed-in">Signed in as {me.display_name || "you"}. <button className="quiet" type="button" onClick={() => void signOut()}>Sign out</button></p>
    </article>
  );
}
