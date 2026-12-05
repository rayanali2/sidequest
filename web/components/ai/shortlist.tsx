import { firstSentence } from "@/lib/agent-stream";
import type { Candidate } from "@/lib/quest";

/** The agent's ranking, as it made it: who it weighed, how it scored each, and why, for the person it then chose. */
export function Shortlist({ who, candidates }: { who: "scout" | "helper"; candidates: Candidate[] }) {
  const rows = candidates.slice(0, 4);
  if (rows.length < 2) return null;
  return (
    <ol className="shortlist" data-role={who} aria-hidden="true">
      {rows.map((person, index) => (
        <li key={person.id} data-chosen={index === 0} style={{ "--i": index } as React.CSSProperties}>
          <span className="sl-name">{person.name}</span>
          <span className="sl-bar"><i style={{ "--w": `${Math.max(4, person.score ?? (index === 0 ? 100 : 12))}%` } as React.CSSProperties} /></span>
          {person.evidence && <span className="sl-why">{firstSentence(person.evidence, 72)}</span>}
        </li>
      ))}
    </ol>
  );
}
