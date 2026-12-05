"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { InviteQr } from "@/components/invite-qr";
import { Masthead } from "@/components/masthead";
import { Reveal } from "@/components/reveal";
import { Route } from "@/components/route";
import Endless from "@/components/ui/endless";
import TeamShowcase from "@/components/ui/team-showcase";
import { HumanRunStopped, onQuestId, streamAgent } from "@/lib/agent-stream";
import { StandIn } from "@/components/stand-in";
import { candidateArt } from "@/lib/candidate-art";
import {
  type Candidate,
  cleanAsk,
  type DemoMode,
  demoCandidates,
  demoHelpers,
  demoLink,
  demoReward,
  demoScouts,
  eventDetail,
  maxAskLength,
  money,
  type QuestEvent,
  type QuestEventSource,
  type Resume,
  revealDwell,
  sampleAsk,
  steps,
  streamDemo,
} from "@/lib/quest";

type RunStatus = "ready" | "running" | "complete" | "error";
const statusLabel: Record<RunStatus, string> = {
  ready: "Ready",
  running: "Running",
  complete: "Complete",
  error: "Interrupted",
};

// Never let two screen changes land closer together than this, even when the agent batches events.
const minGap = 500;
// A search always shows for at least this long, even when a recorded answer is instant.
const minSearch = 2400;

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

/** The line an AI stand-in played at this step, if any. A real phone accept has none. */
function spoken(event: QuestEvent) {
  if (event.kind === "ask_sent") return event.vouch;
  if (event.kind === "helper_accepted" && event.by === "demo") return event.line;
  return undefined;
}

function repeated(images: string[]) {
  return [...images, ...images, ...images];
}

export function QuestRun() {
  const [ask, setAsk] = useState(sampleAsk);
  const [submittedAsk, setSubmittedAsk] = useState("");
  const [status, setStatus] = useState<RunStatus>("ready");
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [revealed, setRevealed] = useState<Candidate | null>(null);
  const [artwork, setArtwork] = useState<Record<string, string>>({});
  const [corridor, setCorridor] = useState<{ Scout: string[]; Helper: string[] }>({ Scout: [], Helper: [] });
  const [seconds, setSeconds] = useState(0);
  const [reachable, setReachable] = useState(false);
  const [questId, setQuestId] = useState("");
  const [agentMode, setAgentMode] = useState<DemoMode>("simulated");
  const [stopped, setStopped] = useState<HumanRunStopped["reason"] | "">("");
  const controller = useRef<AbortController | null>(null);
  const relay = useRef<HTMLElement>(null);

  useEffect(() => {
    const art = Object.fromEntries(demoCandidates.map((person) => [person.id, candidateArt(person)]));
    setArtwork(art);
    setCorridor({
      Scout: repeated(demoScouts.map((person) => art[person.id]).filter(Boolean)),
      Helper: repeated(demoHelpers.map((person) => art[person.id]).filter(Boolean)),
    });
    // A phone cannot open a loopback address, so only offer the code on a LAN or hosted origin.
    setReachable(!["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname));
    fetch("/api/mode", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { mode?: unknown }) => setAgentMode(body.mode === "human" ? "human" : "simulated"))
      .catch(() => undefined);
    onQuestId((id) => setQuestId(/^q_[0-9a-f]{16}$/.test(id) ? id : ""));
    return () => {
      onQuestId(undefined);
      controller.current?.abort();
    };
  }, []);

  const scoutEvent = events.find((event) => event.kind === "scouts_ranked");
  const helperEvent = events.find((event) => event.kind === "helpers_ranked");
  const sent = events.find((event) => event.kind === "ask_sent");
  const accepted = events.find((event) => event.kind === "helper_accepted");
  const checkedIn = events.find((event) => event.kind === "check_in_confirmed");
  const reward = events.find((event) => event.kind === "reward_split");
  const invite = sent?.invite;
  const scout = scoutEvent?.candidates[0]?.name;
  const helper = helperEvent?.candidates[0]?.name;
  const requester = sent?.requester || "Rayan";
  // Human mode: only a real phone accepts and checks in, so the requester reads out the PIN.
  const human = (sent?.mode ?? agentMode) === "human";
  const modeLabel = human ? "Live run" : "Simulated demo";
  const foundCandidates = [...(scoutEvent?.candidates ?? []), ...(helperEvent?.candidates ?? [])]
    .sort((first, second) => first.rank - second.rank);

  const active = status === "running" ? steps.find((step) => !events.some((event) => event.kind === step.kind)) : undefined;
  const hunting = active?.kind === "scouts_ranked" || active?.kind === "helpers_ranked";
  const scene = revealed ? "reveal" : hunting ? "search" : "relay";
  const huntRole = active?.kind === "helpers_ranked" ? "Helper" : "Scout";
  const caption = huntRole === "Scout" ? "Looking in your network" : `Looking through ${scout ?? "the Scout"}’s network`;
  const huntTitle = huntRole === "Scout" ? "Finding a Scout" : "Finding a Helper";
  const message = status === "running" ? revealed ? `${revealed.name} found` : active?.running ?? "Finishing the quest"
    : status === "complete" ? "Quest complete. Receipt available."
      : "";
  const helperHref = invite ? demoLink("/helper", submittedAsk, { token: invite, scout: scout ?? "Scout", from: requester }) : "";
  const track = helper ? "helper" : scout ? "scout" : "requester";

  useEffect(() => {
    if (status === "running" && scene === "relay" && window.matchMedia("(max-width: 47.99rem)").matches) {
      relay.current?.scrollIntoView({ block: "start" });
    }
  }, [scene, status]);

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (controller.current) return;
    const input = event.currentTarget.elements.namedItem("ask") as HTMLTextAreaElement;
    const request = cleanAsk(ask);
    if (!request) {
      input.setCustomValidity("Enter an ask to start the quest.");
      input.reportValidity();
      return;
    }
    const runController = new AbortController();
    controller.current = runController;
    setEvents([]);
    setRevealed(null);
    setQuestId("");
    setStopped("");
    setSubmittedAsk(request);
    setStatus("running");
    window.scrollTo(0, 0);

    const began = performance.now();
    const progress: Resume = { cursor: 0, scout: "", helper: "" };
    let lastShown = began;

    async function play(source: QuestEventSource) {
      for await (const next of source(request, runController.signal, { ...progress })) {
        const step = steps[progress.cursor];
        if (!step || next.kind !== step.kind) throw new Error("Unexpected quest event");
        const ranked = next.kind === "scouts_ranked" || next.kind === "helpers_ranked";
        const wait = (ranked ? minSearch : minGap) - (performance.now() - lastShown);
        if (wait > 0) await sleep(wait, runController.signal);
        if (runController.signal.aborted) return;

        const candidates = next.kind === "scouts_ranked" || next.kind === "helpers_ranked" ? next.candidates : [];
        if (candidates.length) {
          const images = Object.fromEntries(candidates.map((person) => [person.id, candidateArt(person)]));
          setArtwork((previous) => Object.entries(images).some(([id, image]) => previous[id] !== image)
            ? { ...previous, ...images }
            : previous);
          if (next.kind === "scouts_ranked") progress.scout = candidates[0].name;
          else progress.helper = candidates[0].name;
        }
        setEvents((previous) => [...previous, next]);
        progress.cursor++;
        lastShown = performance.now();

        if (candidates.length) {
          setRevealed(candidates[0]);
          await sleep(revealDwell, runController.signal);
          if (runController.signal.aborted) return;
          setRevealed(null);
          lastShown = performance.now();
        }
        if (progress.cursor === steps.length) return;
      }
      if (!runController.signal.aborted) throw new Error("Quest stream ended before the receipt");
    }

    try {
      try {
        await play(streamAgent);
      } catch (error) {
        if (runController.signal.aborted) return;
        // A human run is never replayed from the bundle. It ends here, and the screen says why.
        if (error instanceof HumanRunStopped) {
          setStopped(error.reason);
          throw error;
        }
        console.warn("OneAway: live stream stopped, continuing with the bundled run.", error);
        // Carry on from the same place with the bundled run, so the stage never restarts.
        await play(streamDemo);
      }
      if (!runController.signal.aborted) {
        setSeconds(Math.round((performance.now() - began) / 1000));
        setStatus("complete");
      }
    } catch {
      if (!runController.signal.aborted) setStatus("error");
    } finally {
      setRevealed(null);
      controller.current = null;
    }
  }

  const receiptHref = demoLink("/receipt", submittedAsk, {
    ...(helper && scout ? { helper, scout } : {}),
    ...(reward ? { helperPay: String(reward.helper), scoutPay: String(reward.scout) } : {}),
    ...(status === "complete" ? { took: String(seconds) } : {}),
  });

  const scoutImage = useMemo(() => (scoutEvent ? artwork[scoutEvent.candidates[0].id] : undefined), [artwork, scoutEvent]);
  const helperImage = useMemo(() => (helperEvent ? artwork[helperEvent.candidates[0].id] : undefined), [artwork, helperEvent]);
  const revealImage = revealed ? (revealed.role === "Scout" ? scoutImage : helperImage) : undefined;

  return (
    <div className="experience" data-scene={scene} data-status={status}>
      <Masthead>
        {scene === "relay" && questId && (
          <Link className="quiet-link" href={`/stage/${questId}`} target="_blank" rel="noreferrer" prefetch={false}>
            Stage view <span aria-hidden="true">↗</span>
          </Link>
        )}
        {scene === "relay" && (
          invite && <Link className="quiet-link" href={helperHref} target="_blank" rel="noreferrer" prefetch={false}>
            Helper link <span aria-hidden="true">↗</span>
          </Link>
        )}
        {scene !== "relay" && <span className="meta">{modeLabel}</span>}
      </Masthead>

      <p className="sr-only" role="status">{message}</p>
      {scene === "search" && (
        <div className="search-scene" data-search-scene aria-hidden="true">
          <Endless key={huntRole} images={corridor[huntRole]} title={huntTitle} caption="" />
        </div>
      )}
      {scene === "reveal" && revealed && (
        <div className="reveal-scene" data-reveal-scene>
          <Reveal candidate={revealed} image={revealImage} scout={scout ?? "Scout"} helper={helper} />
        </div>
      )}

      <main className="wrap runway">
        <section className="intro" aria-labelledby="title">
          <p className="kicker"><span className="signal" aria-hidden="true" /> {modeLabel}</p>
          <h1 className="display" id="title">You’re closer<br /><span>than you think.</span></h1>

          <form className="quest-form" onSubmit={run}>
            <label className="sr-only" htmlFor="ask">What do you need?</label>
            <div className="composer">
              <textarea
                id="ask"
                name="ask"
                rows={2}
                maxLength={maxAskLength}
                required
                aria-describedby="demo-reward"
                placeholder={sampleAsk}
                value={ask}
                readOnly={status === "running"}
                onChange={(event) => {
                  event.target.setCustomValidity("");
                  setAsk(event.target.value);
                }}
              />
              <div className="composer-footer">
                <span className="meta" id="demo-reward">{money(demoReward.total)} CAD · test reward</span>
                <button className="button" type="submit" disabled={status === "running"}>
                  {status === "running" ? "Running" : status === "complete" ? "Run again" : "Run quest"}
                  <span aria-hidden="true">↗</span>
                </button>
              </div>
            </div>
            {status === "error" && (
              <p className="helper-text" role="alert">
                {stopped === "expired" ? "No one answered in time. Run it again." : "That run was interrupted. Run it again."}
              </p>
            )}
          </form>
        </section>

        <section className="relay" id="relay" ref={relay} aria-labelledby="relay-title">
          <div className="relay-head">
            <h2 className="sr-only" id="relay-title">Quest relay</h2>
            <p className="sr-only">{statusLabel[status]}</p>
          </div>

          <Route scout={scout} helper={helper} track={track} started={status !== "ready"} />
          {status === "complete" && helper && (
            <div className="done" data-done-card>
              <p className="done-title">{helper} said yes.</p>
              <p className="done-split">{reward ? `${money(reward.helper)} · ${money(reward.scout)}` : ""} <small>{seconds}s</small></p>
              <Link className="quiet-link" href={receiptHref}>Receipt <span aria-hidden="true">↗</span></Link>
            </div>
          )}

          <ol className="steps" aria-label="Quest steps">
            {steps.map((step) => {
              const result = events.find((event) => event.kind === step.kind);
              const current = active?.kind === step.kind;
              const waiting = current && (step.kind === "helper_accepted" || (human && step.kind === "check_in_confirmed"));
              return (
                <li key={step.kind} data-step={step.kind} data-done={Boolean(result)} aria-current={current ? "step" : undefined}>
                  <span className="step-marker" aria-hidden="true">{result && "✓"}</span>
                  <div>
                    <h3>{step.label}</h3>
                    {result && (spoken(result)
                      ? <p className="line"><span className="line-text">“{spoken(result)}”</span><StandIn /></p>
                      : <p>{eventDetail(result)}</p>)}
                    {waiting && <p className="waiting" aria-label={step.kind === "helper_accepted" ? "Waiting for a yes" : "Waiting for the PIN"} />}
                    {step.kind === "ask_sent" && result && !accepted && status === "running" && reachable && helperHref && (
                      <InviteQr href={helperHref} />
                    )}
                    {step.kind === "check_in_confirmed" && !result && human && accepted && !checkedIn && sent?.pin && status === "running" && (
                      <p className="pin-code" aria-label={`PIN ${sent.pin.split("").join(" ")}`}>{sent.pin}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>

        </section>

        {foundCandidates.length > 0 && (
          <section className="candidate-showcase" aria-labelledby="matches-title">
            <h2 className="sr-only" id="matches-title">Ranked matches</h2>
            <TeamShowcase members={foundCandidates.map((person) => ({
              id: person.id,
              name: person.name,
              image: artwork[person.id],
              role: person.detail || person.role,
              reason: person.evidence,
            }))} />
          </section>
        )}
      </main>
    </div>
  );
}
