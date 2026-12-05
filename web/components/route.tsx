"use client";

import { useEffect, useState } from "react";

export type Track = "requester" | "scout" | "helper";

/** You, the Scout, the Helper, and a line that fills as each hop resolves. */
export function Route({ scout, helper, track, started, animate = false }: {
  scout?: string;
  helper?: string;
  track: Track;
  started: boolean;
  animate?: boolean;
}) {
  // Mount one step behind so the line visibly travels instead of appearing.
  const [shown, setShown] = useState<Track>(animate ? (track === "helper" ? "scout" : "requester") : track);
  useEffect(() => {
    if (!animate) return setShown(track);
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setShown(track)));
    return () => cancelAnimationFrame(frame);
  }, [animate, track]);

  return (
    <div className="network" data-track={shown}>
      <div className="network-art" aria-hidden="true">
        <span className="field-ring outer" />
        <span className="field-ring middle" />
        <span className="field-ring inner" />
        <span className="network-track"><span className="network-progress" /></span>
      </div>
      <ol className="network-stops" aria-label="Quest route">
        <li data-reached={started}><span className="node" aria-hidden="true" /><span>You</span><small>Requester</small></li>
        <li data-reached={shown !== "requester" && Boolean(scout)}><span className="node" aria-hidden="true" /><span>{scout ?? "Scout"}</span><small>1st degree</small></li>
        <li data-reached={shown === "helper" && Boolean(helper)}><span className="node" aria-hidden="true" /><span>{helper ?? "Helper"}</span><small>2nd degree</small></li>
      </ol>
    </div>
  );
}
