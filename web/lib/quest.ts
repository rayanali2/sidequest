export const sampleAsk = "Test my onboarding at Demo Hall";
export const maxAskLength = 120;

export function cleanAsk(value: string | string[] | undefined) {
  return typeof value === "string" ? value.trim().slice(0, maxAskLength) : "";
}

export function demoLink(page: "/helper" | "/receipt", ask: string) {
  return page + "?" + new URLSearchParams({ ask });
}

export interface Candidate {
  id: string;
  name: string;
  role: "Scout" | "Helper";
  rank: number;
  evidence: string;
  colour: string;
}

const scouts: Candidate[] = [
  { id: "maya", name: "Maya", role: "Scout", rank: 1, evidence: "Knows the requester and has hosted a demo test.", colour: "#cced95" },
  { id: "jules", name: "Jules", role: "Scout", rank: 2, evidence: "Knows the requester from a sample workshop.", colour: "#adb6f1" },
];

const helpers: Candidate[] = [
  { id: "ari", name: "Ari", role: "Helper", rank: 1, evidence: "Connected to Maya and free for the sample meet-up.", colour: "#efac92" },
  { id: "noor", name: "Noor", role: "Helper", rank: 2, evidence: "Connected to Maya and has tried a demo task.", colour: "#e9d8ad" },
];

export const demoCandidates = [...scouts, ...helpers];

export const demoReward = { total: 2000, helper: 1600, scout: 400, currency: "CAD" } as const;
const cad = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
export function money(cents: number) {
  return cad.format(cents / 100);
}

export const steps = [
  { kind: "scouts_ranked", label: "Scout match", running: "Finding a Scout" },
  { kind: "helpers_ranked", label: "Helper match", running: "Finding a Helper" },
  { kind: "ask_sent", label: "Ask sent", running: "Sending the ask" },
  { kind: "helper_accepted", label: "Helper accepts", running: "Waiting for the Helper to accept" },
  { kind: "check_in_confirmed", label: "In-person check-in", running: "Simulating check-in" },
  { kind: "reward_split", label: "Reward split", running: "Calculating the split" },
] as const;

export type QuestEvent =
  | { kind: "scouts_ranked"; candidates: Candidate[] }
  | { kind: "helpers_ranked"; candidates: Candidate[]; via: string }
  | { kind: "ask_sent"; scout: string; helper: string }
  | { kind: "helper_accepted"; helper: string }
  | { kind: "check_in_confirmed"; method: "PIN" | "QR" }
  | { kind: "reward_split"; total: number; helper: number; scout: number; currency: "CAD" };

export type QuestEventSource = (ask: string, signal: AbortSignal) => AsyncIterable<QuestEvent>;

const fixture: { wait: number; event: QuestEvent }[] = [
  { wait: 2600, event: { kind: "scouts_ranked", candidates: scouts } },
  { wait: 2600, event: { kind: "helpers_ranked", candidates: helpers, via: "Maya" } },
  { wait: 600, event: { kind: "ask_sent", scout: "Maya", helper: "Ari" } },
  { wait: 650, event: { kind: "helper_accepted", helper: "Ari" } },
  { wait: 850, event: { kind: "check_in_confirmed", method: "PIN" } },
  { wait: 650, event: { kind: "reward_split", ...demoReward } },
];

export const streamDemo: QuestEventSource = async function* (_ask, signal) {
  for (const { wait, event } of fixture) {
    await new Promise<void>((resolve) => setTimeout(resolve, wait));
    if (signal.aborted) return;
    yield event;
  }
};

export function eventDetail(event: QuestEvent) {
  switch (event.kind) {
    case "scouts_ranked":
      return `${event.candidates[0].name} ranked first. ${event.candidates[0].evidence}`;
    case "helpers_ranked":
      return `${event.candidates[0].name} ranked first through ${event.via}’s network.`;
    case "ask_sent":
      return `${event.scout} vouched and forwarded the Helper link to ${event.helper}.`;
    case "helper_accepted":
      return `${event.helper} accepted the sample request.`;
    case "check_in_confirmed":
      return `Both sides confirmed the sample favour with a ${event.method}.`;
    case "reward_split":
      return `${money(event.helper)} Helper · ${money(event.scout)} Scout · test`;
  }
}
