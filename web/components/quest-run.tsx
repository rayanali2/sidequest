"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AgentTrace } from "@/components/ai/agent-trace";
import "@/components/ai/ai-native.css";
import { DraftCard } from "@/components/ai/draft-card";
import { LoopOverlay, LoopToggle, useLoopKey } from "@/components/ai/loop-diagram";
import { Shortlist } from "@/components/ai/shortlist";
import { VoiceToggle } from "@/components/ai/voice-toggle";
import { Composer } from "@/components/composer";
import { ArrowRight, Phone, Redo, Screen } from "@/components/icons";
import { InviteQr } from "@/components/invite-qr";
import { Masthead } from "@/components/masthead";
import { NetworkField, type NetworkFieldApi } from "@/components/network-field";
import { CancelQuest, HoldReward, RequesterCheckIn, ScoutHandoff } from "@/components/requester-actions";
import { RewardPicker } from "@/components/reward-picker";
import { StandIn } from "@/components/stand-in";
import { HumanRunStopped, PaymentNeeded, RunRefused, onQuestId, onReroute, setConnectPatience, setRunReward, streamAgent, streamQuest } from "@/lib/agent-stream";
import type { Actor, Beat, FieldInput } from "@/lib/field";
import type { FacePerson } from "@/lib/people";
import { armSound, holdWhileSpeaking, play as playCue, readMode, setSoundMode, type Cue, type SoundMode } from "@/lib/sound";
import { createVoice, lines, type Voice } from "@/lib/voice";
import {
  type Candidate,
  cleanAsk,
  isNote,
  presetAsks,
  type DemoMode,
  demoLink,
  demoReward,
  type QuestEvent,
  type QuestEventSource,
  type Resume,
  sampleAsk,
  steps,
  streamDemo,
} from "@/lib/quest";
import { holdMs, isPhoneYes, prefetch, yesGrace } from "@/lib/pacing";
import { useReach } from "@/lib/reach";

type RunStatus = "ready" | "running" | "complete" | "error";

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
  // The cash reward picked before Start (Django runs): sent with the ask, held, then split 80/20.
  const [rewardCents, setRewardCents] = useState<number>(demoReward.total);
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [focus, setFocus] = useState<{ who: "scout" | "helper"; candidate: Candidate } | null>(null);
  // True from the moment a person is named until the field lets go of them.
  const [revealing, setRevealing] = useState(false);
  // The yes has travelled back to the requester; the headline says it then, not before, and keeps saying it for a beat.
  const [landed, setLanded] = useState(false);
  const [settled, setSettled] = useState(false);
  const [seconds, setSeconds] = useState(0);
  // A phone can open a link to this page only on a LAN or hosted address, or when the server names a public one.
  const { reachable } = useReach();
  const [questId, setQuestId] = useState("");
  const [agentMode, setAgentMode] = useState<DemoMode>("simulated");
  // Django runs read their receipt from the backend's own record; agent runs carry it in the link.
  const [django, setDjango] = useState(false);
  const [stopped, setStopped] = useState<HumanRunStopped["reason"] | "refused" | "">("");
  // Why the backend would not start the run (screened out, Stripe away), in its own words.
  const [refusal, setRefusal] = useState("");
  // A Django cash quest waits here until its reward is held on a card; the panel resolves it.
  const [hold, setHold] = useState<{ questId: string; split: PaymentNeeded["split"] } | null>(null);
  const holdDone = useRef<((held: boolean) => void) | null>(null);
  // The first Scout passed and another is being asked: who, and how many times it has happened.
  const [reroute, setReroute] = useState({ times: 0, scout: "" });
  // The ranking on screen while the field chooses between people.
  const [listing, setListing] = useState<{ who: "scout" | "helper"; candidates: Candidate[] } | null>(null);
  const [sound, setSound] = useState<SoundMode>("tones");
  // The agent looked through the network and nobody fits. The run ends on one line.
  const [noMatch, setNoMatch] = useState(false);
  const [loopOpen, setLoopOpen] = useState(false);
  useLoopKey(() => setLoopOpen((open) => !open));
  const voice = useRef<Voice | null>(null);
  const questRef = useRef("");
  const closed = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const field = useRef<NetworkFieldApi>(null);
  const latest = useRef<{ scout?: Candidate; helper?: Candidate }>({});
  const requesterName = useRef("Rayan");
  // Seconds from the ask until the Scout, then the Helper, were named: the two hop times the receipt marks.
  const hopAt = useRef<{ scout?: number; helper?: number }>({});
  const echo = useRef<HTMLParagraphElement>(null);
  // Where the ask sat in the composer when it was sent, so the same words can travel to the top.
  const travel = useRef<{ left: number; top: number; size: string } | null>(null);
  const [travelling, setTravelling] = useState(false);

  useEffect(() => {
    fetch("/api/mode", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { mode?: unknown; backend?: unknown }) => {
        setAgentMode(body.mode === "human" ? "human" : "simulated");
        setDjango(body.backend === "django");
        setConnectPatience(body.backend === "django" ? 45000 : 3000);
      })
      .catch(() => undefined);
    onQuestId((id) => {
      questRef.current = /^q_[0-9a-f]{16}$/.test(id) ? id : "";
      setQuestId(questRef.current);
    });
    onReroute((name) => setReroute((before) => ({ times: before.times + 1, scout: name })));
    // Sound starts at the first key press or tap, and the agent only speaks when the person has asked it to.
    const disarm = armSound();
    const chosen = readMode();
    setSoundMode(chosen);
    setSound(chosen);
    const speaker = createVoice(chosen !== "voice");
    voice.current = speaker;
    holdWhileSpeaking(() => speaker.speaking);
    return () => {
      disarm();
      holdWhileSpeaking(() => false);
      speaker.stop();
      voice.current = null;
      onQuestId(undefined);
      onReroute(undefined);
      controller.current?.abort();
    };
  }, []);

  // Every tool the agent used so far, in order, from the events themselves.
  const acts = useMemo(() => events.flatMap((event) => ("acts" in event && event.acts ? event.acts : [])), [events]);
  const outcome = events.find((event) => event.kind === "outcome");
  const scoutEvent = events.find((event) => event.kind === "scouts_ranked");
  const helperEvent = events.find((event) => event.kind === "helpers_ranked");
  const sent = events.find((event) => event.kind === "ask_sent");
  const accepted = events.find((event) => event.kind === "helper_accepted");
  const checkedIn = events.find((event) => event.kind === "check_in_confirmed");
  const reward = events.find((event) => event.kind === "reward_split");
  const payment = events.find((event) => event.kind === "payment");
  const scout = scoutEvent?.candidates[0];
  const helper = helperEvent?.candidates[0];
  latest.current = { scout, helper };
  // What a live lookup found about the Helper: one line, shown only while they are being asked.
  const finding = events.flatMap((event) => (event.kind === "agent_act" && event.found ? [event.found] : []))[0];
  const requester = sent?.requester || "Rayan";
  requesterName.current = requester;
  const invite = sent?.invite;
  // Human mode: only a real phone accepts and checks in, so the requester reads the PIN out.
  const human = (sent?.mode ?? agentMode) === "human";
  const modeLabel = human ? "Live run" : "";
  // The PIN the requester reads out: always in a human run, and in a simulated one only once a phone has taken over the Helper.
  const pin = human ? sent?.pin : accepted?.kind === "helper_accepted" && accepted.by === "phone" ? accepted.pin : undefined;

  const active = status === "running" ? steps.find((step) => !events.some((event) => event.kind === step.kind)) : undefined;
  const helperHref = invite ? demoLink("/helper", submittedAsk, {
    token: invite,
    scout: scout?.name ?? "Scout",
    from: requester,
    // What this quest actually pays, and where and when, so the Helper's phone shows the same terms.
    ...(sent?.share !== undefined ? { share: String(sent.share) } : {}),
    ...(sent?.place ? { place: sent.place } : {}),
    ...(sent?.time ? { time: sent.time } : {}),
  }) : "";
  const receiptHref = django && questId ? `/receipt?quest=${questId}` : demoLink("/receipt", submittedAsk, {
    from: requester,
    ...(helper && scout ? { helper: reward?.helperName ?? helper.name, scout: reward?.scoutName ?? scout.name } : {}),
    ...(reward ? { helperPay: String(reward.helper), scoutPay: String(reward.scout) } : {}),
    ...(status === "complete" ? { took: String(seconds) } : {}),
    ...(status === "complete" && hopAt.current.scout && hopAt.current.helper && hopAt.current.helper > hopAt.current.scout
      ? { hop1: String(hopAt.current.scout), hop2: String(hopAt.current.helper - hopAt.current.scout) } : {}),
    ...(payment?.kind === "payment" ? { pi: payment.paymentIntent, htr: payment.helperTransfer, str: payment.scoutTransfer } : {}),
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

  // If the field never reports the yes arriving (a screen with no canvas), the headline does not wait for it for long.
  const yesIn = Boolean(accepted);
  useEffect(() => {
    if (!yesIn) { setLanded(false); return; }
    const timer = setTimeout(() => setLanded(true), 4500);
    return () => clearTimeout(timer);
  }, [yesIn]);
  // Whatever follows the yes (the check-in, the split) waits a beat after it lands, so it can be read.
  useEffect(() => {
    if (!landed) { setSettled(false); return; }
    const timer = setTimeout(() => setSettled(true), 800);
    return () => clearTimeout(timer);
  }, [landed]);

  // The ask does not fade and reappear: the line the requester wrote shrinks and rises into place.
  useLayoutEffect(() => {
    const from = travel.current;
    const line = echo.current;
    travel.current = null;
    if (!from || !line || status !== "running") return;
    const rest = getComputedStyle(line);
    if (rest.display === "none") return;
    line.animate(
      [
        { top: `${from.top}px`, left: `${from.left}px`, transform: "translateX(0)", fontSize: from.size, lineHeight: "1.06", color: "#f4f5ed", maxWidth: "100vw" },
        { top: rest.top, left: "50%", transform: "translateX(-50%)", fontSize: rest.fontSize, lineHeight: "1.4", color: rest.color, maxWidth: rest.maxWidth },
      ],
      { duration: 1100, easing: "cubic-bezier(0.76, 0, 0.24, 1)" },
    );
  }, [status, submittedAsk]);

  function chooseSound(next: SoundMode) {
    setSoundMode(next);
    setSound(next);
    voice.current?.setMuted(next !== "voice");
  }

  // Each person sounds their own note, from the side of the screen their face is on.
  const who = (actor: Actor, name: string | undefined) => ({ name: name ?? "", pan: field.current?.pan(actor) });

  // The room hears the same moments the screen shows. A cue never waits and never throws.
  function cueFor(next: QuestEvent) {
    const cue: Cue | "" = next.kind === "scouts_ranked" || next.kind === "helpers_ranked" ? "resolve"
      : next.kind === "reward_split" ? "split" : "";
    if (!cue) return;
    const { scout: s, helper: h } = latest.current;
    if (cue === "split" && next.kind === "reward_split") playCue(cue, [who("scout", next.scoutName ?? s?.name), who("helper", next.helperName ?? h?.name)]);
    else playCue(cue);
  }

  function beat(next: Beat) {
    // The yes sounds as it leaves the Helper, so its notes land on the places it passes: Helper, Scout, requester, headline.
    if (next.kind === "yes") {
      const { scout: s, helper: h } = latest.current;
      playCue("yes", [who("you", requesterName.current), who("scout", s?.name), who("helper", h?.name)]);
    } else if (next.kind === "landed") setLanded(true);
    else if (next.kind === "locked") {
      const candidate = next.who === "scout" ? latest.current.scout : latest.current.helper;
      playCue("lock", candidate ? [{ name: candidate.name, pan: field.current?.pan(next.who) }] : undefined);
      if (candidate) setFocus({ who: next.who, candidate });
    } else {
      setFocus(null);
      setRevealing(false);
      setListing(null);
    }
  }

  // The agent says one short line at each hop. It never waits for the voice and the voice never waits for it.
  function speakFor(next: QuestEvent, progress: Resume) {
    const say = (line: string) => voice.current?.say(line, questRef.current || undefined);
    if (next.kind === "no_match") say(lines.noMatch());
    else if (next.kind === "ask_understood") say(lines.understood());
    else if (next.kind === "scouts_ranked") say(lines.scout(next.candidates[0].name));
    else if (next.kind === "helpers_ranked") say(lines.helper(next.candidates[0].name, progress.scout || next.via));
    else if (next.kind === "ask_sent") say(lines.invited(next.helper));
    else if (next.kind === "helper_accepted") say(lines.accepted(next.helper));
    else if (next.kind === "outcome") {
      closed.current = true;
      say(next.text);
    }
  }

  async function run(text: string) {
    if (controller.current) return;
    setRunReward(rewardCents);
    const request = cleanAsk(text) || sampleAsk;
    const runController = new AbortController();
    controller.current = runController;
    setEvents([]);
    setFocus(null);
    setRevealing(false);
    setQuestId("");
    setStopped("");
    setRefusal("");
    setNoMatch(false);
    setHold(null);
    setReroute({ times: 0, scout: "" });
    setListing(null);
    hopAt.current = {};
    voice.current?.stop();
    closed.current = false;
    questRef.current = "";
    setAsk(request);
    setSubmittedAsk(request);
    // One line of text can travel; a wrapped ask, a phone, or reduced motion simply cross-fades.
    const area = document.getElementById("ask");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    travel.current = null;
    if (area && !still && window.innerWidth >= 768) {
      const box = area.getBoundingClientRect();
      const style = getComputedStyle(area);
      if (box.height <= parseFloat(style.lineHeight) * 1.5) travel.current = { left: box.left, top: box.top, size: style.fontSize };
    }
    setTravelling(Boolean(travel.current));
    setStatus("running");
    window.scrollTo(0, 0);

    const began = performance.now();
    const progress: Resume = { cursor: 0, scout: "", helper: "" };
    let lastShown = began;
    let found = true;

    async function play(source: QuestEventSource) {
      try {
      // The live stream is read ahead, so a real person's yes is noticed the moment it arrives and cuts the holds short.
      // Any live source is read ahead (a quest resumed after its hold is as live as a fresh one); only the bundled run is not.
      const feed = source !== streamDemo ? prefetch(source(request, runController.signal, { ...progress }), isPhoneYes) : null;
      const items = feed ?? source(request, runController.signal, { ...progress });
      for await (const next of items) {
        if (isNote(next)) {
          // The agent's own notes ride beside the six hops and never move the step order.
          setEvents((previous) => [...previous, next]);
          cueFor(next);
          speakFor(next, progress);
          if (next.kind === "no_match") {
            // Nobody fits: the run is over, and it is an answer, not a failure.
            found = false;
            setNoMatch(true);
            return;
          }
          continue;
        }
        const step = steps[progress.cursor];
        if (!step || next.kind !== step.kind) throw new Error("Unexpected quest event");
        const ranked = next.kind === "scouts_ranked" || next.kind === "helpers_ranked";
        const wait = holdMs({ kind: next.kind, sinceShown: performance.now() - lastShown, phoneYes: feed?.yesArrived ?? false });
        if (wait > 0) await sleep(wait, runController.signal);
        if (runController.signal.aborted) return;

        if (next.kind === "scouts_ranked") hopAt.current.scout = Math.max(1, Math.round((performance.now() - began) / 1000));
        if (next.kind === "helpers_ranked") hopAt.current.helper = Math.max(1, Math.round((performance.now() - began) / 1000));
        if (next.kind === "scouts_ranked") progress.scout = next.candidates[0].name;
        if (next.kind === "helpers_ranked") progress.helper = next.candidates[0].name;
        if (ranked) setRevealing(true);
        if (next.kind === "scouts_ranked") setListing({ who: "scout", candidates: next.candidates });
        if (next.kind === "helpers_ranked") setListing({ who: "helper", candidates: next.candidates });
        setEvents((previous) => [...previous, next]);
        cueFor(next);
        speakFor(next, progress);
        progress.cursor++;
        lastShown = performance.now();

        if (ranked) {
          // Let the field play this moment out before the next event can move it on.
          await sleep(120, runController.signal);
          const idle = field.current?.whenIdle(16000);
          // A real yes already in: let the reveal play only a moment longer.
          await (feed ? Promise.race([idle, feed.yes.then(() => sleep(yesGrace, runController.signal))]) : idle);
          if (runController.signal.aborted) return;
          lastShown = performance.now();
        }
        // After the last hop, keep reading until the agent's closing sentence arrives or the stream ends.
      }
      } catch (error) {
        if (progress.cursor < steps.length) throw error;
      }
      if (!runController.signal.aborted && found && progress.cursor < steps.length) throw new Error("Quest stream ended before the receipt");
    }

    try {
      let source = streamAgent;
      for (;;) {
        try {
          await play(source);
          break;
        } catch (error) {
          if (runController.signal.aborted) return;
          // The reward must be held first (Stripe test mode). Wait for the panel, then follow the same quest.
          if (error instanceof PaymentNeeded) {
            setHold({ questId: error.questId, split: error.split });
            const held = await new Promise<boolean>((resolve) => {
              holdDone.current = resolve;
              runController.signal.addEventListener("abort", () => resolve(false), { once: true });
            });
            holdDone.current = null;
            setHold(null);
            if (!held || runController.signal.aborted) return;
            source = streamQuest(error.questId);
            continue;
          }
          // A human run is never replayed from the bundle. It ends here, and the screen says why.
          if (error instanceof HumanRunStopped) {
            setStopped(error.reason);
            throw error;
          }
          // Nor is a run the backend refused: the screen shows its reason.
          if (error instanceof RunRefused) {
            setStopped("refused");
            setRefusal(error.detail);
            throw error;
          }
          console.warn("OneAway: live stream stopped, continuing with the bundled run.", error);
          // Carry on from the same place with the bundled run, so the stage never restarts.
          await play(streamDemo);
          break;
        }
      }
      if (!runController.signal.aborted && !found) {
        setSeconds(Math.round((performance.now() - began) / 1000));
        setStatus("error");
      } else if (!runController.signal.aborted) {
        // No closing sentence came from the agent (a bundled run): say the plain one.
        if (!closed.current) voice.current?.say(lines.done(), questRef.current || undefined);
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
    setListing(null);
    voice.current?.stop();
    setQuestId("");
    setNoMatch(false);
    setAsk("");
    setStatus("ready");
  }

  const running = status !== "ready";
  // A soft tick while the field is searching, five a second at most. It stops when someone is found and starts again for the next search.
  const searching = status === "running" && !noMatch && !focus && !revealing && !hold && (active?.kind === "scouts_ranked" || active?.kind === "helpers_ranked");
  useEffect(() => {
    if (!searching) return;
    const timer = setInterval(() => playCue("tick"), 200);
    return () => clearInterval(timer);
  }, [searching]);
  const finale = Boolean(sent) && !focus;
  // The headline speaks once the Helper is reached, so the caption only narrates the two searches.
  const caption = !running || focus || revealing || finale || hold ? "" : active?.kind === "helpers_ranked" || (scout && !helper && active)
    ? `Looking through ${firstName(scout?.name ?? "their")}’s network`
    : active?.kind === "scouts_ranked" ? "Looking through your network" : active?.running ?? "";

  let headline = "";
  let line = "";
  let lineByAi = false;
  // The agent's own closing sentence. It is not anyone's words, so it is never set as a quote.
  let closing = "";
  if (status === "error" && noMatch) headline = "Nobody one away yet.";
  else if (status === "error") headline = stopped === "expired" ? "No one answered in time." : stopped === "cancelled" ? "Quest cancelled." : stopped === "refused" ? "This one can’t be sent." : "That run was interrupted.";
  // The yes is travelling back, or has just landed: say so before anything that follows it.
  else if (accepted && helper && status === "running" && !(landed && settled)) {
    if (landed) { headline = `${firstName(helper.name)} said yes.`; line = accepted.line ?? ""; lineByAi = accepted.by === "demo"; }
    else headline = `Asking ${firstName(helper.name)}.`;
  }
  else if (reward && helper) { headline = `${firstName(helper.name)} said yes.`; closing = outcome?.kind === "outcome" ? outcome.text : ""; }
  else if (checkedIn) headline = "Checking in.";
  else if (accepted && helper) { headline = `${firstName(helper.name)} said yes.`; line = accepted.line ?? ""; lineByAi = accepted.by === "demo"; }
  else if (sent && helper) headline = `Asking ${firstName(helper.name)}.`;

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
            <Link className="icon-link" href={`/stage/${questId}`} target="_blank" rel="noreferrer" prefetch={false} aria-label="Stage view" title="Stage view">
              <Screen />
            </Link>
          )}
          <LoopToggle open={loopOpen} onClick={() => setLoopOpen((open) => !open)} />
          <VoiceToggle mode={sound} onChange={chooseSound} />
          {running && invite && (
            <Link className="icon-link" href={helperHref} target="_blank" rel="noreferrer" prefetch={false} aria-label="Helper link" title="Helper link">
              <Phone />
            </Link>
          )}
          {modeLabel && <span className="mode" data-live={human}>{modeLabel}</span>}
        </div>
      </Masthead>

      <main className="stagefront">
        <section className="entry" data-hidden={running} data-travel={travelling} inert={running}>
          <h1 className="tagline">You’re closer <span>than you think.</span></h1>
          <Composer value={ask} onChange={setAsk} onSubmit={run} hidden={running} />
          <div className="presets" role="group" aria-label="Asks">
            {presetAsks.map((preset) => (
              <button key={preset.id} className="preset" type="button" tabIndex={running ? -1 : 0} title={preset.ask} onClick={() => run(preset.ask)}>
                {preset.label}
              </button>
            ))}
          </div>
          <RewardPicker cents={rewardCents} onChange={setRewardCents} disabled={running} />
        </section>

        <p className="sr-only" role="status">
          {status === "running" ? (focus ? `${focus.candidate.name} found` : active?.running ?? "") : status === "complete" ? "Quest complete. Receipt available." : status === "error" ? "The run was interrupted." : ""}
        </p>

        {running && <p className="ask-echo" ref={echo} data-show={!finale}>{submittedAsk}</p>}

        {listing && running && <Shortlist key={listing.who} who={listing.who} candidates={listing.candidates} />}

        {focus && (
          <div className="focus" key={focus.candidate.id} data-role={focus.who}>
            <h2 className="focus-name">{focus.candidate.name}</h2>
            {(focus.candidate.evidence || focus.candidate.detail) && <p className="focus-reason">{focus.candidate.evidence || focus.candidate.detail}</p>}
          </div>
        )}

        <section className="verdict" data-show={(finale || status === "error") && Boolean(headline)} aria-live="polite">
          {headline && <h2 className="verdict-title" key={headline}>{headline}</h2>}
          {finding && sent && !accepted && !reward && status === "running" && (
            <p className="verdict-found" key={finding.text}>{finding.text}<cite>{finding.host}</cite></p>
          )}
          {line && <p className="verdict-line" key={line}>“{line.replace(/^["“]|["”]$/g, "")}” {lineByAi && <StandIn />}</p>}
          {/* The agent's closing sentence is spoken and kept for screen readers; the faces and the split already show it. */}
          {closing && <p className="sr-only" key={closing}>{closing}</p>}
          {status === "error" && stopped === "refused" && refusal && <p className="verdict-note" data-reason>{refusal}</p>}
          {/* The amounts under the faces are test money, and a share an AI stand-in answered for is not given. */}
          {reward && reward.total > 0 && (
            <p className="verdict-note django-only">
              <span className="test-mode">Test money, not a real payment.</span>
              {reward.withheld?.map((role) => <span key={role}> {role === "SCOUT" ? "The Scout’s" : "The Helper’s"} share isn’t given: an AI stand-in answered. <StandIn /></span>)}
            </p>
          )}
        </section>

        {finale && sent && !accepted && status === "running" && (sent.message || sent.vouch) && (
          <DraftCard key={sent.invite ?? "draft"} message={sent.message ?? ""} vouch={sent.vouch ?? ""} scout={sent.scout} typed={sent.vouchBy === "scout"} />
        )}

        {running && <AgentTrace acts={acts} />}
        <LoopOverlay events={events} open={loopOpen} onClose={() => setLoopOpen(false)} />

        {finale && sent && !accepted && status === "running" && reachable && helperHref && (
          <div className="qr-dock"><InviteQr href={helperHref} /></div>
        )}

        {finale && accepted && !checkedIn && pin && status === "running" && (
          <div className="pin-dock" aria-live="polite">
            <p className="pin-code" aria-label={`PIN ${pin.split("").join(" ")}`}>{pin}</p>
          </div>
        )}

        {/* Django runs: the Scout link to hand over, then the PIN and "It happened". Each renders nothing in agent mode. */}
        {human && status === "running" && !sent && !hold && <ScoutHandoff questId={questId} scout={reroute.scout || scout?.name} reachable={reachable} round={reroute.times} />}
        {hold && status === "running" && (
          <HoldReward questId={hold.questId} split={hold.split} onHeld={() => holdDone.current?.(true)} onDropped={again} />
        )}
        {human && status === "running" && !reward && !hold && <CancelQuest questId={questId} canReschedule={django && !accepted} />}
        {human && status === "running" && !sent?.pin && (
          <RequesterCheckIn questId={questId} helper={firstName(reward?.helperName ?? helper?.name ?? "your Helper")} accepted={Boolean(accepted)} checkedIn={Boolean(checkedIn)} done={Boolean(reward)} />
        )}

        <nav className="finish" data-show={status === "complete" || status === "error"} aria-label="Next">
          {status === "complete" && (
            <Link className="button" href={receiptHref}>Receipt <ArrowRight /></Link>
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
