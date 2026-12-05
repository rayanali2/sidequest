"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LoopDiagram } from "@/components/ai/loop-diagram";
import "@/components/ai/ai-native.css";
import { Mark } from "@/components/icons";
import { createFrameMapper } from "@/lib/agent-stream";
import { readEventStream } from "@/lib/event-stream";
import type { QuestEvent } from "@/lib/quest";

/** The loop diagram on its own screen, following one quest. A second screen for the pitch: open /loop/<quest id> beside the run. */
export function LoopView({ questId }: { questId: string }) {
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [link, setLink] = useState<"connecting" | "live" | "ended" | "missing">("connecting");

  useEffect(() => {
    const stop = new AbortController();
    let finished = false;
    async function follow() {
      while (!stop.signal.aborted && !finished) {
        try {
          const response = await fetch(`/api/quests/${encodeURIComponent(questId)}/events`, { signal: stop.signal, cache: "no-store" });
          if (response.status === 404 || response.status === 400 || response.status === 204) return setLink("missing");
          if (!response.ok || !response.body) throw new Error("unavailable");
          setLink("live");
          setEvents([]);
          const map = createFrameMapper();
          for await (const frame of readEventStream(response.body)) {
            const result = map(frame);
            if (result.stopped || result.end) { finished = true; break; }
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
    return () => stop.abort();
  }, [questId]);

  return (
    <main className="loop-page" data-link={link}>
      <Link className="brand" href="/" aria-label="OneAway, home"><Mark /><span>oneaway.</span></Link>
      {link === "missing" ? <p className="loop-missing">No quest here.</p> : <LoopDiagram events={events} />}
    </main>
  );
}
