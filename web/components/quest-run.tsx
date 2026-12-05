"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Composer } from "@/components/composer";
import { ArrowUpRight, Redo } from "@/components/icons";
import { InviteQr } from "@/components/invite-qr";
import { Masthead } from "@/components/masthead";
import { NetworkField, type NetworkFieldApi } from "@/components/network-field";
import { StandIn } from "@/components/stand-in";
import { HumanRunStopped, onQuestId, streamAgent } from "@/lib/agent-stream";
import type { Beat, FieldInput } from "@/lib/field";
import type { FacePerson } from "@/lib/people";
import {
  type Candidate,
  cleanAsk,
  type DemoMode,
  demoLink,
  money,
  type QuestEvent,
  type QuestEventSource,
  type Resume,
  sampleAsk,
  steps,
  streamDemo,
} from "@/lib/quest";

type RunStatus = "ready" | "running" | "complete" | "error";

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

const face = (person: Candidate): FacePerson => ({ id: person.id, name: person.name, photo: person.photo });
const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

export function QuestRun() {
  const [ask, setAsk] = useState("");
  const [submittedAsk, setSubmittedAsk] = useState("");
  const [status, setStatus] = useState<RunStatus>("ready");
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [focus, setFocus] = useState<{ who: "scout" | "helper"; candidate: Candidate } | null>(null);
  // True from the moment a person is named until the field lets go of them.
  const [revealing, setRevealing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [reachable, setReachable] = useState(false);
  const [questId, setQuestId] = useState("");
  const [agentMode, setAgentMode] = useState<DemoMode>("simulated");
  const [stopped, setStopped] = useState<HumanRunStopped["reason"] | "">("");
  const controller = useRef<AbortController | null>(null);
  const field = useRef<NetworkFieldApi>(null);
  const latest = useRef<{ scout?: Candidate; helper?: Candidate }>({});

  useEffect(() => {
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
  const scout = scoutEvent?.candidates[0];
  const helper = helperEvent?.candidates[0];
  latest.current = { scout, helper };
  const requester = sent?.requester || "Rayan";
  const invite = sent?.invite;
  // Human mode: only a real phone accepts and checks in, so the requester reads the PIN out.
  const human = (sent?.mode ?? agentMode) === "human";
  const modeLabel = human ? "Live run" : "Simulated demo";

  const active = status === "running" ? steps.find((step) => !events.some((event) => event.kind === step.kind)) : undefined;
  const helperHref = invite ? demoLink("/helper", submittedAsk, { token: invite, scout: scout?.name ?? "Scout", from: requester }) : "";
  const receiptHref = demoLink("/receipt", submittedAsk, {
    ...(helper && scout ? { helper: helper.name, scout: scout.name } : {}),
    ...(reward ? { helperPay: String(reward.helper), scoutPay: String(reward.scout) } : {}),
    ...(status === "complete" ? { took: String(seconds) } : {}),
  });

  const input = useMemo<FieldInput>(() => ({
    mode: status === "ready" ? "idle" : status,
    requester: { id: "you", name: requester },
    scouts: scoutEvent?.candidates.map(face) ?? [],
    helpers: helperEvent?.candidates.map(face) ?? [],
    invited: Boolean(sent),
    accepted: Boolean(accepted),
    checkedIn: Boolean(checkedIn),
    split: Boolean(reward),
  }), [status, requester, scoutEvent, helperEvent, sent, accepted, checkedIn, reward]);

  function beat(next: Beat) {
    if (next.kind === "locked") {
      const candidate = next.who === "scout" ? latest.current.scout : latest.current.helper;
      if (candidate) setFocus({ who: next.who, candidate });
    } else {
      setFocus(null);
      setRevealing(false);
    }
  }

  async function run(text: string) {
    if (controller.current) return;
    const request = cleanAsk(text) || sampleAsk;
    const runController = new AbortController();
    controller.current = runController;
    setEvents([]);
    setFocus(null);
    setRevealing(false);
    setQuestId("");
    setStopped("");
    setAsk(request);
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

        if (next.kind === "scouts_ranked") progress.scout = next.candidates[0].name;
        if (next.kind === "helpers_ranked") progress.helper = next.candidates[0].name;
        if (ranked) setRevealing(true);
        setEvents((previous) => [...previous, next]);
        progress.cursor++;
        lastShown = performance.now();

        if (ranked) {
          // Let the field play this moment out before the next event can move it on.
          await sleep(120, runController.signal);
          await field.current?.whenIdle(16000);
          if (runController.signal.aborted) return;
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
      controller.current = null;
    }
  }

  function again() {
    controller.current?.abort();
    controller.current = null;
    setEvents([]);
    setFocus(null);
    setQuestId("");
    setAsk("");
    setStatus("ready");
  }

  const running = status !== "ready";
  const finale = Boolean(sent) && !focus;
  const caption = !running || focus || revealing ? "" : active?.kind === "helpers_ranked" || (scout && !helper && active)
    ? `Looking through ${firstName(scout?.name ?? "their")}’s network`
    : active?.kind === "scouts_ranked" ? "Looking through your network" : active?.running ?? "";

  let headline = "";
  let line = "";
  let lineByAi = false;
  if (status === "error") headline = stopped === "expired" ? "No one answered in time." : "That run was interrupted.";
  else if (reward && helper) headline = `${firstName(helper.name)} said yes.`;
  else if (checkedIn) headline = "Checking in.";
  else if (accepted && helper) { headline = `${firstName(helper.name)} said yes.`; line = accepted.line ?? ""; lineByAi = accepted.by === "demo"; }
  else if (sent && helper) { headline = `Asking ${firstName(helper.name)}.`; line = sent.vouch ?? ""; lineByAi = Boolean(sent.vouch); }

  return (
    <div className="experience" data-status={status} data-finale={finale} data-focus={focus?.who ?? ""}>
      <NetworkField
        ref={field}
        input={input}
        names={{ you: requester, scout: scout?.name ?? "", helper: helper?.name ?? "" }}
        pay={reward ? { scout: reward.scout, helper: reward.helper } : null}
        onBeat={beat}
      />
      <div className="veil" aria-hidden="true" />

      <Masthead>
        <div className="masthead-end">
          {running && questId && (
            <Link className="quiet-link" href={`/stage/${questId}`} target="_blank" rel="noreferrer" prefetch={false}>
              Stage <ArrowUpRight />
            </Link>
          )}
          {running && invite && (
            <Link className="quiet-link" href={helperHref} target="_blank" rel="noreferrer" prefetch={false}>
              Helper link <ArrowUpRight />
            </Link>
          )}
          <span className="meta">{modeLabel}</span>
        </div>
      </Masthead>

      <main className="stagefront">
        <section className="entry" data-hidden={running} inert={running}>
          <h1 className="tagline">You’re closer <span>than you think.</span></h1>
          <Composer value={ask} onChange={setAsk} onSubmit={run} hidden={running} />
        </section>

        <p className="sr-only" role="status">
          {status === "running" ? (focus ? `${focus.candidate.name} found` : active?.running ?? "") : status === "complete" ? "Quest complete. Receipt available." : status === "error" ? "The run was interrupted." : ""}
        </p>

        {running && <p className="ask-echo" data-show={!finale}>{submittedAsk}</p>}

        {focus && (
          <div className="focus" key={focus.candidate.id} data-role={focus.who}>
            <h2 className="focus-name">{focus.candidate.name}</h2>
            <p className="focus-detail">{[focus.who === "scout" ? "Scout" : "Helper", focus.candidate.detail].filter(Boolean).join(" · ")}</p>
            {focus.candidate.evidence && <p className="focus-reason">{focus.candidate.evidence}</p>}
          </div>
        )}

        <section className="verdict" data-show={(finale || status === "error") && Boolean(headline)} aria-live="polite">
          {headline && <h2 className="verdict-title" key={headline}>{headline}</h2>}
          {line && <p className="verdict-line" key={line}>“{line.replace(/^["“]|["”]$/g, "")}” {lineByAi && <StandIn />}</p>}
        </section>

        {finale && sent && !accepted && status === "running" && reachable && helperHref && (
          <div className="qr-dock"><InviteQr href={helperHref} /></div>
        )}

        {human && finale && accepted && !checkedIn && sent?.pin && status === "running" && (
          <div className="pin-dock" aria-live="polite">
            <p className="pin-code" aria-label={`PIN ${sent.pin.split("").join(" ")}`}>{sent.pin}</p>
          </div>
        )}

        <nav className="finish" data-show={status === "complete" || status === "error"} aria-label="Next">
          {status === "complete" && (
            <Link className="quiet-link" href={receiptHref}>Receipt <ArrowUpRight /></Link>
          )}
          {(status === "complete" || status === "error") && (
            <button className="quiet-link" type="button" onClick={again}>Again <Redo /></button>
          )}
        </nav>

        {status === "running" && (
          <footer className="rail" aria-hidden="true">
            <ol>
              {steps.map((step) => (
                <li key={step.kind} data-done={events.some((event) => event.kind === step.kind)} data-current={active?.kind === step.kind} />
              ))}
            </ol>
            <p className="rail-caption" key={caption} data-show={Boolean(caption)}>{caption}</p>
          </footer>
        )}
      </main>
    </div>
  );
}
