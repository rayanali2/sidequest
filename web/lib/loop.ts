import type { Act, QuestEvent } from "@/lib/quest";

/**
 * The agent's loop, one cell per decision. Each cell goes plan -> act -> observe:
 * it plans once the cell before it has observed, it acts while its tool or model works, and it observes when the result lands.
 * Everything here is read off the real events, so a cell lights when its event does and carries the real time it took.
 */

export type LoopState = "idle" | "active" | "done";
export type LoopTool = "model" | "web" | "agent" | "channel" | "person" | "ledger";

export interface LoopCell {
  key: string;
  /** One or two words. Readable from the back of a room. */
  label: string;
  tool: LoopTool;
  state: LoopState;
  /** Who did the work: "OpenRouter", "Grok", "Agent", "Phone". */
  by: string;
  /** The model that answered, when a model did. */
  model: string;
  ms: number | null;
  /** True when the answer was live. False when a recording stood in. Null when nothing was called. */
  live: boolean | null;
  /** The thing it found or chose, short. */
  result: string;
  /** Runs beside the main line instead of holding it up. */
  parallel?: boolean;
}

const tools: Record<string, string> = { openrouter: "OpenRouter", grok: "Grok" };

/** "anthropic/claude-sonnet-5.5" -> "claude-sonnet-5.5". */
export function modelName(model: string) {
  return model.replace(/^[^/]+\//, "");
}

function pick(acts: Act[] | undefined, id: Act["id"]): Act | undefined {
  return acts?.find((act) => act.id === id);
}

export function loopCells(events: QuestEvent[]): LoopCell[] {
  const find = <K extends QuestEvent["kind"]>(kind: K) => events.find((event): event is Extract<QuestEvent, { kind: K }> => event.kind === kind);
  const understood = find("ask_understood");
  const scouts = find("scouts_ranked");
  const helpers = find("helpers_ranked");
  const sent = find("ask_sent");
  const accepted = find("helper_accepted");
  const checkedIn = find("check_in_confirmed");
  const reward = find("reward_split");
  const outcome = find("outcome");
  const lookedUp = events.find((event) => event.kind === "agent_act" && event.acts.some((act) => act.id === "lookup"));
  const lookup = lookedUp?.kind === "agent_act" ? lookedUp.acts.find((act) => act.id === "lookup") : undefined;
  // A live lookup shows what it found; a recorded or failed one only says it ran.
  const found = lookedUp?.kind === "agent_act" ? lookedUp.found : undefined;

  const call = (act: Act | undefined, label: string, key: string, result: string, done: boolean, fallback: Partial<LoopCell> = {}): LoopCell => ({
    key,
    label,
    tool: act?.tool === "grok" ? "web" : "model",
    state: done ? "done" : "idle",
    by: act ? tools[act.tool] ?? act.tool : "OpenRouter",
    model: act ? modelName(act.model) : "",
    ms: act ? act.ms : null,
    live: act ? act.live : null,
    result,
    ...fallback,
  });
  const decide = (key: string, label: string, result: string, done: boolean, by = "Agent", tool: LoopTool = "agent"): LoopCell => ({
    key, label, tool, state: done ? "done" : "idle", by, model: "", ms: null, live: null, result,
  });

  const draft = pick(sent?.acts, "draft");
  const channel = pick(sent?.acts, "channel");
  const cells: LoopCell[] = [
    call(pick(understood?.acts, "understand"), "Understand the ask", "understand", understood?.summary ?? "", Boolean(understood)),
    call(pick(scouts?.acts, "rank"), "Rank your contacts", "rank-scout", scouts ? `${scouts.candidates.length} weighed` : "", Boolean(scouts)),
    decide("pick-scout", "Pick the Scout", scouts?.candidates[0]?.name ?? "", Boolean(scouts)),
    call(pick(helpers?.acts, "rank"), "Rank their contacts", "rank-helper", helpers ? `${helpers.candidates.length} weighed` : "", Boolean(helpers)),
    call(lookup, "Look them up", "lookup", lookup ? found?.text ?? "Public web" : "", Boolean(lookup), { parallel: true, tool: "web", by: "Grok" }),
    call(draft, "Write the invite", "draft", sent?.message ?? sent?.vouch ?? "", Boolean(sent)),
    decide("channel", "Choose the channel", channel ? channel.tool : "", Boolean(sent), "Agent", "channel"),
    decide("send", "Send", sent ? (sent.via === "link" ? "Link ready" : sent.via) : "", Boolean(sent), "Agent", "channel"),
    decide("accept", "Wait for a yes", accepted ? (accepted.by === "phone" ? "Phone" : "AI stand-in") : "", Boolean(accepted), accepted?.by === "phone" ? "Phone" : "Helper", "person"),
    decide("checkin", "Check in", checkedIn ? checkedIn.method : "", Boolean(checkedIn), "PIN", "person"),
    decide("split", "Split 80 / 20", reward ? `${reward.helper / 100} + ${reward.scout / 100}` : "", Boolean(reward), "Ledger", "ledger"),
    call(outcome?.kind === "outcome" ? pick(outcome.acts, "summary") : undefined, "Say what happened", "summary", outcome?.kind === "outcome" ? outcome.text : "", Boolean(outcome)),
  ];

  // The main line is the cells in order. The first one not done is the one working now. A parallel cell waits on the side.
  const working = cells.find((cell) => !cell.parallel && cell.state !== "done");
  if (working) working.state = "active";
  const lookupCell = cells.find((cell) => cell.parallel);
  if (lookupCell && lookupCell.state !== "done" && scouts) lookupCell.state = "active";
  return cells;
}

export interface LoopTotals {
  calls: number;
  /** Seconds spent in live calls, as the agent measured them. */
  thinkingMs: number;
  recorded: number;
}

export function loopTotals(events: QuestEvent[]): LoopTotals {
  const acts = events.flatMap((event) => ("acts" in event && event.acts ? event.acts : [])).filter((act) => act.id !== "channel");
  return {
    calls: acts.length,
    thinkingMs: acts.filter((act) => act.live).reduce((sum, act) => sum + act.ms, 0),
    recorded: acts.filter((act) => !act.live).length,
  };
}
