"use client";

import { Route } from "@/components/route";
import type { Candidate } from "@/lib/quest";

/** The beat where a person is named: a Scout first, then the Helper behind them. */
export function Reveal({ candidate, image, scout, helper }: {
  candidate: Candidate;
  image?: string;
  scout: string;
  helper?: string;
}) {
  const isScout = candidate.role === "Scout";
  return (
    <div className="reveal" data-role={candidate.role} role="status" aria-live="polite">
      <div className="reveal-copy">
        <p className="kicker"><span className="signal" aria-hidden="true" /> {isScout ? "1st degree · your Scout" : `2nd degree · through ${scout}`}</p>
        <h2 className="reveal-name">{candidate.name}</h2>
        {candidate.detail && <p className="reveal-detail">{candidate.detail}</p>}
        <p className="reveal-reason">{candidate.evidence}</p>
        <Route scout={scout} helper={helper} track={isScout ? "scout" : "helper"} started animate />
      </div>
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="reveal-card" src={image} alt="" width={320} height={416} />
      )}
    </div>
  );
}
