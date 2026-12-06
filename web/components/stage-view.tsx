"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LoopOverlay, LoopToggle, useLoopKey } from "@/components/ai/loop-diagram";
import "@/components/ai/ai-native.css";
import { Mark } from "@/components/icons";
import { celebrateYes } from "@/components/invite-card";
import { InviteQr } from "@/components/invite-qr";
import { Route } from "@/components/route";
import { StandIn } from "@/components/stand-in";
import { StillField } from "@/components/still-field";
import { createFrameMapper } from "@/lib/agent-stream";
import { readEventStream } from "@/lib/event-stream";
import { demoLink, money, type QuestEvent, steps } from "@/lib/quest";
import { useReach } from "@/lib/reach";
import { onWake } from "@/lib/wake-lock";
import { stageHelperPath } from "@/lib/stage-helper-link";

type LinkState = "connecting" | "live" | "ended" | "missing";
type Stop = "" | "expired" | "stopped" | "cancelled";

// The history of a quest arrives in one burst as the stream opens: frames milliseconds apart, in the first moments.
// A live event follows the burst by at least one poll of the agent (400 ms), so a frame that comes late, or alone, is happening now.
const replayWindow = 1500;
const burstGap = 250;

/** One quest, read from the back of a room. Each hop lights the moment its real event arrives. */
export function StageView({ questId }: { questId: string }) {
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [link, setLink] = useState<LinkState>("connecting");
  const [stop, setStop] = useState<Stop>("");
  const [loopOpen, setLoopOpen] = useState(false);
  const [sharedLink, setSharedLink] = useState("");
  const [linkInput, setLinkInput] = useState("");
  const [linkError, setLinkError] = useState(false);
  // A phone can open a link to this page only on a LAN or hosted address, or when the server names a public one.
  const { reachable, origin } = useReach();
  useLoopKey(() => setLoopOpen((open) => !open));

  useEffect(() => {
    const stop = new AbortController();
    let finished = false;

    // A phone that was backgrounded holds a half-dead stream; on return, drop it and replay the history.
    let attempt = new AbortController();
    const unwake = onWake(() => attempt.abort());

    // The room floods once per quest, for a yes it sees arrive. A reconnect replays the whole history in one burst,
    // and a stage opened after the yes reads that same burst: neither floods.
    let yesSeen = false;

    async function follow() {
      while (!stop.signal.aborted && !finished) {
        attempt = new AbortController();
        const signal = AbortSignal.any([stop.signal, attempt.signal]);
        try {
          const response = await fetch(`/api/quests/${encodeURIComponent(questId)}/events`, { signal, cache: "no-store" });
          if (response.status === 404 || response.status === 400 || response.status === 204) return setLink("missing");
          if (!response.ok || !response.body) throw new Error("unavailable");
          setLink("live");
          setEvents([]);
          const map = createFrameMapper();
          const opened = performance.now();
          let before = opened;
          for await (const frame of readEventStream(response.body)) {
            const arrived = performance.now();
            const inBurst = arrived - opened < replayWindow && arrived - before < burstGap;
            before = arrived;
            const result = map(frame);
            if (result.stopped) { setStop(result.stopped); finished = true; break; }
            if (result.end) { finished = true; break; }
            if (result.event) {
              if (result.event.kind === "helper_accepted" && !yesSeen) {
                yesSeen = true;
                if (!inBurst) celebrateYes({ haptic: false });
              }
              setEvents((previous) => [...previous, result.event!]);
            }
          }
        } catch {
          if (stop.signal.aborted) return;
        }
        if (!finished) await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      if (!stop.signal.aborted) setLink("ended");
    }

    void follow();
    return () => { unwake(); stop.abort(); };
  }, [questId]);

  const find = <K extends QuestEvent["kind"]>(kind: K) => events.find((event): event is Extract<QuestEvent, { kind: K }> => event.kind === kind);
  const scoutEvent = find("scouts_ranked");
  const helperEvent = find("helpers_ranked");
  const sent = find("ask_sent");
  const accepted = find("helper_accepted");
  const checkedIn = find("check_in_confirmed");
  const reward = find("reward_split");
  const scout = scoutEvent?.candidates[0];
  const helper = helperEvent?.candidates[0];
  const done = Boolean(reward);
  // While the Helper has not answered, the room can scan the same link the requester screen offers and answer from a phone.
  const helperHref = sent?.invite
    ? demoLink("/helper", find("ask_understood")?.summary ?? "", { token: sent.invite, scout: sent.scout || scout?.name || "Scout", from: sent.requester || "Rayan" })
    : sharedLink;
  const canShare = sent?.mode === "human" && !sent.invite && !accepted && !stop && !reward;

  function showSharedLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const path = stageHelperPath(linkInput, [window.location.origin, origin].filter(Boolean));
    setLinkError(!path);
    if (path) { setSharedLink(path); setLinkInput(""); }
  }
  const scanning = Boolean(helperHref) && !accepted && !stop && !reward && reachable;

  let headline = "Finding a Scout";
  let detail = "";
  let standIn = false;
  let quote = false;
  if (link === "missing") { headline = "No quest here"; detail = ""; }
  else if (stop && !reward) { headline = stop === "expired" ? "No one answered" : stop === "cancelled" ? "Cancelled" : "Stopped"; detail = ""; }
  else if (reward) { headline = `${helper?.name ?? "The Helper"} said yes.`; detail = ""; }
  else if (checkedIn) { headline = "Checking in"; detail = ""; }
  else if (accepted) { headline = `${accepted.helper} said yes.`; detail = accepted.line ? `“${accepted.line.replace(/^["“]|["”]$/g, "")}”` : ""; standIn = accepted.by === "demo"; quote = Boolean(detail); }
  else if (sent) { headline = `Waiting for ${sent.helper}`; detail = sent.vouch ? `“${sent.vouch.replace(/^["“]|["”]$/g, "")}”` : ""; standIn = Boolean(sent.vouch) && sent.vouchBy !== "scout"; quote = Boolean(detail); }
  else if (helper) { headline = helper.name; detail = helper.evidence || helper.detail; }
  else if (scout) { headline = scout.name; detail = scout.evidence || scout.detail; }

  const reached = [true, Boolean(scout), Boolean(helper)];
  // A share an AI stand-in answered for is not given, and says so.
  const share = (role: "HELPER" | "SCOUT", cents: number) =>
    reward?.withheld?.includes(role) ? <>No share <StandIn /></> : <>{money(cents)}</>;
  const lit = steps.map((step) => events.some((event) => event.kind === step.kind));

  return (
    <main className="stage" data-link={link} data-done={done}>
      <StillField />
      <header className="stage-top">
        <Link className="brand" href="/" aria-label="OneAway, home"><Mark /><span>oneaway.</span></Link>
        <div className="masthead-end">
          <LoopToggle open={loopOpen} onClick={() => setLoopOpen((open) => !open)} />
          {(link === "missing" || sent?.mode === "human") && <p className="mode" data-live={link === "live" && !done}>{link === "missing" ? "Not found" : "Live run"}</p>}
        </div>
      </header>

      <section className="stage-hero" aria-live="polite" data-qr={scanning}>
        <h1 className="stage-headline" key={headline}>{headline}</h1>
        {/* Always there, so the headline does not jump when a line arrives under it. */}
        <p className="stage-detail" data-voice={quote ? "quote" : "plain"} key={detail}>{detail}{detail && standIn && <> <StandIn /></>}</p>
        {scanning && <div className="stage-qr"><InviteQr href={helperHref} /></div>}
        {canShare && !sharedLink && (
          <details className="stage-share">
            <summary>Show Helper QR</summary>
            <form onSubmit={showSharedLink}>
              <label htmlFor="stage-helper-link">Paste the link the Scout copied</label>
              <input id="stage-helper-link" type="url" value={linkInput} onChange={(event) => setLinkInput(event.target.value)} autoComplete="off" required />
              <button type="submit">Show QR</button>
              {linkError && <p role="alert">Use the Helper link from this app.</p>}
            </form>
          </details>
        )}
      </section>

      <Route
        label="Quest route"
        stops={[
          { name: sent?.requester || "Rayan", label: sent?.requester || "Rayan", reached: reached[0] },
          { name: scout?.name ?? "", label: scout?.name ?? "Scout", note: reward ? share("SCOUT", reward.scout) : undefined, reached: reached[1] },
          { name: helper?.name ?? "", label: helper?.name ?? "Helper", note: reward ? share("HELPER", reward.helper) : undefined, reached: reached[2] },
        ]}
      />

      <ol className="stage-steps" aria-label="Quest steps">
        {steps.map((step, index) => (
          <li key={step.kind} data-lit={lit[index]}>{step.label}</li>
        ))}
      </ol>
      <LoopOverlay events={events} open={loopOpen} onClose={() => setLoopOpen(false)} />
    </main>
  );
}
