import type { Act } from "@/lib/quest";
import { actTitle, Glyph } from "@/components/ai/marks";

/**
 * The tools the agent used, in the order it used them, one mark each. A mark appears when its real event arrives.
 * A recorded answer is dimmer. The time each call took and who made it are in the mark's title and on the loop view,
 * not in small type under the screen.
 */
export function AgentTrace({ acts }: { acts: Act[] }) {
  if (acts.length === 0) return null;
  return (
    <ol className="trace" aria-label="What the agent did">
      {acts.map((act, index) => (
        <li key={`${act.id}-${index}`} className="trace-mark" data-live={act.live} data-tool={act.tool} title={actTitle(act)}>
          <Glyph id={act.id} />
        </li>
      ))}
    </ol>
  );
}
