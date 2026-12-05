"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LoopOverlay, LoopToggle, useLoopKey } from "@/components/ai/loop-diagram";
import "@/components/ai/ai-native.css";
import { StandIn } from "@/components/stand-in";
import { createFrameMapper } from "@/lib/agent-stream";
import { readEventStream } from "@/lib/event-stream";
import { money, type QuestEvent, steps } from "@/lib/quest";
import { onWake } from "@/lib/wake-lock";

type LinkState = "connecting" | "live" | "ended" | "missing";
type Stop = "" | "expired" | "stopped";

/** One quest, read from the back of a room. Each hop lights the moment its real event arrives. */
export function StageView({ questId }: { questId: string }) {
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [link, setLink] = useState<LinkState>("connecting");
  const [stop, setStop] = useState<Stop>("");
  const [loopOpen, setLoopOpen] = useState(false);
  useLoopKey(() => setLoopOpen((open) => !open));

  useEffect(() => {
    const stop = new AbortController();
    let finished = false;

    // A phone that was backgrounded holds a half-dead stream; on return, drop it and replay the history.
    let attempt = new AbortController();
    const unwake = onWake(() => attempt.abort());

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
          for await (const frame of readEventStream(response.body)) {
            const result = map(frame);
            if (result.stopped) { setStop(result.stopped); finished = true; break; }
            if (result.end) { finished = true; break; }
            if (result.event) setEvents((previous) => [...previous, result.event!]);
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

  let headline = "Finding a Scout";
  let detail = "";
  let standIn = false;
  if (link === "missing") { headline = "No quest here"; detail = ""; }
  else if (stop && !reward) { headline = stop === "expired" ? "No one answered" : "Stopped"; detail = ""; }
  else if (reward) { headline = `${helper?.name ?? "The Helper"} said yes.`; detail = `${money(reward.helper)} · ${money(reward.scout)}`; }
  else if (checkedIn) { headline = "Checking in"; detail = ""; }
  else if (accepted) { headline = `${accepted.helper} said yes.`; detail = accepted.line ?? ""; standIn = accepted.by === "demo"; }
  else if (sent) { headline = `Waiting for ${sent.helper}`; detail = sent.vouch ? `“${sent.vouch}”` : ""; standIn = Boolean(sent.vouch); }
  else if (helper) { headline = helper.name; detail = helper.detail || helper.evidence; }
  else if (scout) { headline = scout.name; detail = scout.detail || scout.evidence; }

  const reached = [true, Boolean(scout), Boolean(helper)];
  const lit = steps.map((step) => events.some((event) => event.kind === step.kind));

  return (
    <main className="stage" data-link={link} data-done={done}>
      <header className="stage-top">
        <Link className="brand" href="/"><span className="brand-mark" aria-hidden="true">↗</span>oneaway.</Link>
        <div className="stage-end" style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <LoopToggle open={loopOpen} onClick={() => setLoopOpen((open) => !open)} />
          <p className="meta stage-state"><span className="signal" aria-hidden="true" />{link === "missing" ? "Not found" : sent?.mode === "human" ? "Live run" : "Simulated demo"}</p>
        </div>
      </header>

      <section className="stage-hero" aria-live="polite">
        <h1 className="stage-headline" key={headline}>{headline}</h1>
        {detail && <p className="stage-detail" key={detail}>{detail}{standIn && <> <StandIn /></>}</p>}
      </section>

      <ol className="stage-route" aria-label="Quest route">
        {[
          { name: "You", sub: "Requester" },
          { name: scout?.name ?? "Scout", sub: "1st degree" },
          { name: helper?.name ?? "Helper", sub: "2nd degree" },
        ].map((stop, index) => (
          <li key={index} data-reached={reached[index]}>
            <span className="stage-node" aria-hidden="true" />
            <span className="stage-name">{stop.name}</span>
            <small>{stop.sub}</small>
          </li>
        ))}
      </ol>

      <ol className="stage-steps" aria-label="Quest steps">
        {steps.map((step, index) => (
          <li key={step.kind} data-lit={lit[index]}>{step.label}</li>
        ))}
      </ol>
      <LoopOverlay events={events} open={loopOpen} onClose={() => setLoopOpen(false)} />
    </main>
  );
}
