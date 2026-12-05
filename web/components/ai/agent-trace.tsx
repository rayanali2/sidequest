import type { Act } from "@/lib/quest";
import { actTitle, formatMs, Glyph } from "@/components/ai/marks";

/**
 * The tools the agent used, in the order it used them, one mark each. A mark appears when its real event arrives
 * and carries the real time the call took. A recorded answer is dimmer and says so instead of showing a time.
 */
export function AgentTrace({ acts }: { acts: Act[] }) {
  if (acts.length === 0) return null;
  return (
    <ol className="trace" aria-label="What the agent did">
      {acts.map((act, index) => (
        <li key={`${act.id}-${index}`} className="trace-mark" data-live={act.live} data-tool={act.tool} title={actTitle(act)}>
          <Glyph id={act.id} />
          <span>{act.id === "channel" ? act.tool : act.live ? formatMs(act.ms) : "rec"}</span>
        </li>
      ))}
    </ol>
  );
}
