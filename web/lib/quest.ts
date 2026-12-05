export const sampleAsk = "I want an intro to a VC";
export const maxAskLength = 120;

export function cleanAsk(value: string | string[] | undefined) {
  return typeof value === "string" ? value.trim().slice(0, maxAskLength) : "";
}

export function demoLink(page: "/helper" | "/receipt", ask: string, details: Record<string, string> = {}) {
  return page + "?" + new URLSearchParams({ ask, ...details });
}

export function validInviteToken(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,512}\.[\w-]{1,128}$/.test(value);
}

export function queryCents(value: string | string[] | undefined, fallback: number) {
  return typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : fallback;
}

export interface Candidate {
  id: string;
  name: string;
  role: "Scout" | "Helper";
  rank: number;
  /** One short sentence on why this person fits the ask. */
  evidence: string;
  /** Role and company, for example "Founder · Example Studio". */
  detail: string;
  colour: string;
}

const scouts: Candidate[] = [
  { id: "nitya", name: "Nitya", role: "Scout", rank: 1, evidence: "Knows investors and can introduce a VC.", detail: "Founder · Example Studio", colour: "#cced95" },
  { id: "samir", name: "Samir Adeyemi", role: "Scout", rank: 2, evidence: "Builds hardware and keeps no investor network.", detail: "Engineer · Campus Robotics", colour: "#adb6f1" },
];

const helpers: Candidate[] = [
  { id: "alicia", name: "Alicia Romero", role: "Helper", rank: 1, evidence: "A VC in Nitya's own contacts who backs early developer tools.", detail: "Partner · Northline Capital", colour: "#efac92" },
  { id: "helen", name: "Helen Ward", role: "Helper", rank: 2, evidence: "Ships product design and has no investor intros.", detail: "Designer · Freelance", colour: "#e9d8ad" },
];

export const demoCandidates = [...scouts, ...helpers];
export const demoScouts = scouts;
export const demoHelpers = helpers;

export const demoReward = { total: 2000, helper: 1600, scout: 400, currency: "CAD" } as const;
const cad = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
export function money(cents: number) {
  return cad.format(cents / 100);
}

export const steps = [
  { kind: "scouts_ranked", label: "Scout", running: "Searching your network" },
  { kind: "helpers_ranked", label: "Helper", running: "Searching their network" },
  { kind: "ask_sent", label: "Invite", running: "Reaching the Helper" },
  { kind: "helper_accepted", label: "Accept", running: "Waiting for a yes" },
  { kind: "check_in_confirmed", label: "Check-in", running: "Meeting up" },
  { kind: "reward_split", label: "Split", running: "Splitting the reward" },
] as const;

export type Via = "email" | "sms" | "linkedin" | "link";

export type QuestEvent =
  | { kind: "scouts_ranked"; candidates: Candidate[] }
  | { kind: "helpers_ranked"; candidates: Candidate[]; via: string }
  | { kind: "ask_sent"; scout: string; helper: string; via: Via; invite?: string; requester?: string; vouch?: string }
  | { kind: "helper_accepted"; helper: string; by: "phone" | "demo"; line?: string }
  | { kind: "check_in_confirmed"; method: "PIN" | "QR" }
  | { kind: "reward_split"; total: number; helper: number; scout: number; currency: "CAD" };

/** Where a run resumes when the live stream drops: how many events were shown and who was found. */
export interface Resume {
  cursor: number;
  scout: string;
  helper: string;
}

export type QuestEventSource = (ask: string, signal: AbortSignal, resume: Resume) => AsyncIterable<QuestEvent>;

/** Hold on each reveal so the room can read who was found. */
export const revealDwell = 3800;

// Seconds a live run takes, so the bundled run feels the same when the agent is down.
const timeline: { wait: number; build: (resume: Resume) => QuestEvent }[] = [
  { wait: 2400, build: () => ({ kind: "scouts_ranked", candidates: scouts }) },
  { wait: 3000, build: (r) => ({ kind: "helpers_ranked", candidates: helpers, via: r.scout || "Nitya" }) },
  { wait: 700, build: (r) => ({ kind: "ask_sent", scout: r.scout || "Nitya", helper: r.helper || "Alicia Romero", via: "email", vouch: "I know Alicia Romero at Northline Capital, and I can make this intro." }) },
  { wait: 24000, build: (r) => ({ kind: "helper_accepted", helper: r.helper || "Alicia Romero", by: "demo", line: "I’ll take the intro." }) },
  { wait: 3500, build: () => ({ kind: "check_in_confirmed", method: "PIN" }) },
  { wait: 800, build: () => ({ kind: "reward_split", ...demoReward }) },
];

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

export const streamDemo: QuestEventSource = async function* (_ask, signal, resume) {
  const known = { ...resume };
  for (let index = resume.cursor; index < timeline.length; index++) {
    await pause(index === resume.cursor && index > 0 ? 1500 : timeline[index].wait, signal);
    if (signal.aborted) return;
    const event = timeline[index].build(known);
    if (event.kind === "scouts_ranked") known.scout = event.candidates[0].name;
    if (event.kind === "helpers_ranked") known.helper = event.candidates[0].name;
    yield event;
  }
};

const viaWords: Record<Via, string> = {
  email: "by email",
  sms: "by text",
  linkedin: "on LinkedIn",
  link: "with a link",
};

export function viaPhrase(via: Via) {
  return viaWords[via];
}

export function eventDetail(event: QuestEvent) {
  switch (event.kind) {
    case "scouts_ranked":
      return `${event.candidates[0].name} · ${event.candidates[0].evidence}`;
    case "helpers_ranked":
      return `${event.candidates[0].name} · ${event.candidates[0].detail}`;
    case "ask_sent":
      return `${event.helper} is being contacted ${viaPhrase(event.via)}.`;
    case "helper_accepted":
      return event.by === "phone" ? `${event.helper} said yes on a real phone.` : `${event.helper} said yes.`;
    case "check_in_confirmed":
      return `Both sides confirmed with a ${event.method}.`;
    case "reward_split":
      return `${money(event.helper)} Helper · ${money(event.scout)} Scout · test`;
  }
}
