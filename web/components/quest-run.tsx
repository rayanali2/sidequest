"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Masthead } from "@/components/masthead";
import Endless from "@/components/ui/endless";
import TeamShowcase from "@/components/ui/team-showcase";
import { streamAgent } from "@/lib/agent-stream";
import { candidateArt } from "@/lib/candidate-art";
import {
  cleanAsk,
  demoCandidates,
  demoLink,
  demoReward,
  eventDetail,
  maxAskLength,
  money,
  type QuestEvent,
  type QuestEventSource,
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

export function QuestRun() {
  const [ask, setAsk] = useState(sampleAsk);
  const [submittedAsk, setSubmittedAsk] = useState("");
  const [status, setStatus] = useState<RunStatus>("ready");
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [artwork, setArtwork] = useState<Record<string, string>>({});
  const controller = useRef<AbortController | null>(null);
  const relay = useRef<HTMLElement>(null);

  useEffect(() => {
    setArtwork(Object.fromEntries(demoCandidates.map((person) => [person.id, candidateArt(person)])));
    return () => controller.current?.abort();
  }, []);

  const scoutEvent = events.find((event) => event.kind === "scouts_ranked");
  const helperEvent = events.find((event) => event.kind === "helpers_ranked");
  const invite = events.find((event) => event.kind === "ask_sent")?.invite;
  const reward = events.find((event) => event.kind === "reward_split");
  const scout = scoutEvent?.candidates[0]?.name;
  const helper = helperEvent?.candidates[0]?.name;
  const foundCandidates = [...(scoutEvent?.candidates ?? []), ...(helperEvent?.candidates ?? [])]
    .sort((first, second) => first.rank - second.rank);

  const active = status === "running" ? steps.find((step) => !events.some((event) => event.kind === step.kind)) : undefined;
  const searching = active?.kind === "scouts_ranked" || active?.kind === "helpers_ranked";
  const caption = active?.kind === "scouts_ranked" ? "Looking in your network" : `Looking through ${scout ?? "the Scout"}’s network`;
  const corridor = useMemo(() => {
    const previews = demoCandidates.map((person) => artwork[person.id]).filter(Boolean);
    return [...previews, ...previews, ...previews];
  }, [artwork]);
  const message = status === "running" ? active?.running ?? "Finishing the quest"
    : status === "complete" ? "Sample quest complete. Receipt available."
      : "";

  useEffect(() => {
    if (status === "running" && !searching && window.matchMedia("(max-width: 47.99rem)").matches) {
      relay.current?.scrollIntoView({ block: "start" });
    }
  }, [searching, status]);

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
    setSubmittedAsk(request);
    setStatus("running");
    window.scrollTo(0, 0);

    async function play(source: QuestEventSource) {
      let cursor = 0;
      let beganStep = performance.now();
      for await (const next of source(request, runController.signal)) {
        const step = steps[cursor];
        if (next.kind !== step.kind) throw new Error("Unexpected quest event");
        const remaining = step.duration - (performance.now() - beganStep);
        if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        if (runController.signal.aborted) return;
        const candidates = next.kind === "scouts_ranked" || next.kind === "helpers_ranked" ? next.candidates : [];
        if (candidates.length) {
          const images = Object.fromEntries(candidates.map((person) => [person.id, candidateArt(person)]));
          setArtwork((previous) => Object.entries(images).some(([id, image]) => previous[id] !== image)
            ? { ...previous, ...images }
            : previous);
        }
        setEvents((previous) => [...previous, next]);
        cursor++;
        if (cursor === steps.length) return;
        beganStep = performance.now();
      }
      if (!runController.signal.aborted) throw new Error("Quest stream ended before the receipt");
    }

    try {
      try {
        await play(streamAgent);
      } catch {
        if (runController.signal.aborted) return;
        setEvents([]);
        await play(streamDemo);
      }
      if (!runController.signal.aborted) setStatus("complete");
    } catch {
      if (!runController.signal.aborted) setStatus("error");
    } finally {
      controller.current = null;
    }
  }

  return (
    <div className="experience" data-searching={searching} data-status={status}>
      <Masthead>
        {!searching && (
          invite ? <Link className="quiet-link" href={demoLink("/helper", submittedAsk, { token: invite, scout: scout ?? "Scout" })} target="_blank" rel="noreferrer" prefetch={false}>
            Helper invite <span aria-hidden="true">↗</span>
          </Link> : <Link className="quiet-link" href={demoLink("/helper", submittedAsk || sampleAsk)}>
            Helper preview <span aria-hidden="true">↗</span>
          </Link>
        )}
        {searching && <span className="meta">Simulated demo</span>}
      </Masthead>

      <p className="sr-only" role="status">{message}</p>
      {searching && (
        <div className="search-scene" data-search-scene aria-hidden="true">
          <Endless images={corridor} title={active.running} caption={caption} />
        </div>
      )}

      <main className="wrap runway">
        <section className="intro" aria-labelledby="title">
          <p className="kicker"><span className="signal" aria-hidden="true" /> Simulated demo</p>
          <h1 className="display" id="title">You’re closer<br /><span>than you think.</span></h1>
          <p className="deck">Ask for a quick favour in person. OneAway finds a Scout you know and reaches a Helper through them.</p>

          <form className="quest-form" onSubmit={run}>
            <label htmlFor="ask">What do you need?</label>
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
            {status === "error" && <p className="helper-text" role="alert">The demo was interrupted. Run the quest again to retry.</p>}
          </form>
        </section>

        <section className="relay" id="relay" ref={relay} aria-labelledby="relay-title">
          <div className="relay-head">
            <h2 id="relay-title">Quest relay</h2>
            <p className="meta relay-state"><span className="signal" aria-hidden="true" />{statusLabel[status]}</p>
          </div>

          <div className="network" data-track={helper ? "helper" : scout ? "scout" : "requester"}>
            <div className="network-art" aria-hidden="true">
              <span className="field-ring outer" />
              <span className="field-ring middle" />
              <span className="field-ring inner" />
              <span className="network-track"><span className="network-progress" /></span>
            </div>
            <ol className="network-stops" aria-label="Quest route">
              <li data-reached={status !== "ready"}><span className="node" aria-hidden="true" /><span>You</span><small>Requester</small></li>
              <li data-reached={Boolean(scout)}><span className="node" aria-hidden="true" /><span>{scout ?? "Scout"}</span><small>1st degree</small></li>
              <li data-reached={Boolean(helper)}><span className="node" aria-hidden="true" /><span>{helper ?? "Helper"}</span><small>2nd degree</small></li>
            </ol>
          </div>

          <ol className="steps" aria-label="Demo steps">
            {steps.map((step) => {
              const result = events.find((event) => event.kind === step.kind);
              const current = active?.kind === step.kind;
              return (
                <li key={step.kind} data-step={step.kind} data-done={Boolean(result)} aria-current={current ? "step" : undefined}>
                  <span className="step-marker" aria-hidden="true">{result && "✓"}</span>
                  <div>
                    <h3>{step.label}</h3>
                    {result && <p>{eventDetail(result)}</p>}
                    {current && <p>{step.running}…</p>}
                  </div>
                </li>
              );
            })}
          </ol>

          {status === "complete" && (
            <div className="relay-footer">
              <span className="meta">Test payment</span>
              <Link className="quiet-link" href={demoLink("/receipt", submittedAsk, {
                ...(helper && scout ? { helper, scout } : {}),
                ...(reward ? { helperPay: String(reward.helper), scoutPay: String(reward.scout) } : {}),
              })}>
                View receipt <span aria-hidden="true">↗</span>
              </Link>
            </div>
          )}
        </section>

        {foundCandidates.length > 0 && (
          <section className="candidate-showcase" aria-labelledby="matches-title">
            <div className="relay-head">
              <h2 id="matches-title">Ranked matches</h2>
              <span className="meta">Demo contacts</span>
            </div>
            <TeamShowcase members={foundCandidates.map((person) => ({
              id: person.id,
              name: person.name,
              image: artwork[person.id],
              role: `${person.role} · #${person.rank}`,
            }))} />
          </section>
        )}
      </main>
    </div>
  );
}
