import type { CSSProperties, ReactNode } from "react";
import { Check } from "@/components/icons";
import { Portrait } from "@/components/portrait";

export interface RouteStop {
  /** Whose face to draw. Empty draws an open ring: someone not found yet, or the person holding the phone. */
  name: string;
  photo?: string;
  /** The word under the face. Defaults to the name. */
  label?: string;
  /** A second line under the label, for example what they earned. */
  note?: ReactNode;
  reached: boolean;
  /** The person looking at this page. Their ring fills with a tick once they have said yes. */
  self?: boolean;
}

/** The route as faces: requester, Scout, Helper, joined by a line that draws as each hop is reached. */
export function Route({ stops, label, size, hops }: { stops: RouteStop[]; label: string; size?: string; /** How long each hop took, one per line between two faces, for example ["9s", "14s"]. */ hops?: string[] }) {
  return (
    <ol className="route" aria-label={label} style={size ? ({ "--face": size } as CSSProperties) : undefined}>
      {stops.map((stop, index) => (
        <li key={index} className="route-stop" data-reached={stop.reached}>
          {stop.name
            ? <Portrait name={stop.name} photo={stop.photo} lit={stop.reached} />
            : <span className="face" data-empty="true" data-self={Boolean(stop.self)} data-lit={stop.reached} aria-hidden="true">{stop.self && stop.reached && <Check />}</span>}
          <span className="route-name">{stop.label ?? stop.name}</span>
          {stop.note ? <span className="route-note">{stop.note}</span> : null}
          {index > 0 && hops?.[index - 1] ? <span className="route-hop">{hops[index - 1]}</span> : null}
        </li>
      ))}
    </ol>
  );
}
