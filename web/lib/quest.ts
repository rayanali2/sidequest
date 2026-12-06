export const sampleAsk = "I want an intro to a CEO";
export const maxAskLength = 120;

/**
 * The asks offered on the first screen, each with the route it takes in the agent's cast. The words are the ask:
 * choosing one sends exactly what typing it would. The last one is for nobody in the cast, and ends on the no-match line.
 */
export const presetAsks = [
  { id: "ceo", ask: "I want an intro to a CEO", label: "CEO" },
  { id: "designer", ask: "I need a designer to look at my landing page", label: "Designer" },
  { id: "video", ask: "I need someone to film a short product video", label: "Video" },
  { id: "nobody", ask: "I need a pastry chef for my wedding", label: "Pastry chef" },
] as const;

export function cleanAsk(value: string | string[] | undefined) {
  return typeof value === "string" ? value.trim().slice(0, maxAskLength) : "";
}

export function demoLink(page: "/helper" | "/receipt", ask: string, details: Record<string, string> = {}) {
  return page + "?" + new URLSearchParams({ ask, ...details });
}

export function validInviteToken(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,512}\.[\w-]{1,128}$/.test(value);
}

/** How long it took, as the receipt says it: "28 seconds.", "1 second.", "3 minutes." */
export function elapsed(seconds: number) {
  if (seconds < 100) return `${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
  const minutes = Math.round(seconds / 60);
  return `${minutes} minutes.`;
}

export function queryCents(value: string | string[] | undefined, fallback: number) {
  return typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : fallback;
}

/** One thing the agent did to reach an event: which tool acted, how long it took, and whether the answer was live. */
export interface Act {
  id: "understand" | "rank" | "lookup" | "draft" | "channel" | "summary";
  /** openrouter, grok, or the channel the invite went out on. */
  tool: string;
  model: string;
  ms: number;
  /** False when a recorded answer stood in for the call. */
  live: boolean;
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
  /** A file name in web/public/people/. Without one the screen draws a monogram. */
  photo?: string;
  /** The agent's own score for this person, 0 to 100, when a model or the matcher gave one. */
  score?: number;
}

// The bundled run names only real people (their photos are in public/people/). Nothing is made up about the
// runners-up: they are people the requester knows, and the screen shows their name and face, no claims.
const scouts: Candidate[] = [
  { id: "adarsh", name: "Adarsh", role: "Scout", rank: 1, evidence: "Rayan's friend, and works with Runbo Li.", detail: "Software engineer · Magic Hour", photo: "adarsh.jpg" },
  { id: "rythm", name: "Rythm Panchal", role: "Scout", rank: 2, evidence: "", detail: "", photo: "rythm.png" },
  { id: "nitya", name: "Nitya", role: "Scout", rank: 3, evidence: "", detail: "", photo: "nitya.png" },
  { id: "jack", name: "Jack", role: "Scout", rank: 4, evidence: "", detail: "", photo: "jack.jpg" },
  { id: "jay", name: "Jay", role: "Scout", rank: 5, evidence: "", detail: "", photo: "jay.png" },
  { id: "sammy", name: "Sammy", role: "Scout", rank: 6, evidence: "", detail: "", photo: "sammy.png" },
];

const helpers: Candidate[] = [
  { id: "runbo", name: "Runbo Li", role: "Helper", rank: 1, evidence: "CEO of Magic Hour, in Adarsh's own contacts.", detail: "CEO · Magic Hour", photo: "runbo.jpg" },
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

/** simulated: AI stand-ins accept and check in. human: only a real phone does. */
export type DemoMode = "simulated" | "human";

export type QuestEvent =
  | { kind: "scouts_ranked"; candidates: Candidate[]; acts?: Act[] }
  | { kind: "helpers_ranked"; candidates: Candidate[]; via: string; acts?: Act[] }
  | { kind: "ask_sent"; scout: string; helper: string; via: Via; invite?: string; requester?: string; vouch?: string; vouchBy?: "scout"; message?: string; acts?: Act[]; mode?: DemoMode; pin?: string; share?: number; place?: string; time?: string }
  | { kind: "helper_accepted"; helper: string; by: "phone" | "demo"; line?: string; /** A phone said yes in a simulated run and checks in itself; the requester reads this PIN out. */ pin?: string }
  | { kind: "check_in_confirmed"; method: "PIN" | "QR" }
  | {
      kind: "reward_split"; total: number; helper: number; scout: number; currency: "CAD"; helperName?: string; scoutName?: string;
      /** Whose share was not given because an AI stand-in answered for them (Django runs). */
      withheld?: ("HELPER" | "SCOUT")[];
    }
  | AgentNote;

/**
 * What the agent says about its own work, beside the six hops. These never count as a step:
 * the run screen shows them as they arrive and the step order ignores them.
 */
export type AgentNote =
  | { kind: "ask_understood"; summary: string; acts: Act[] }
  | { kind: "agent_act"; acts: Act[]; /** A live lookup's one-line finding and the host it came from. Absent when recorded or failed. */ found?: Found }
  | { kind: "outcome"; text: string; acts: Act[] }
  | { kind: "payment"; paymentIntent: string; helperTransfer: string; scoutTransfer: string }
  /** Nobody in the network fits the ask. The run ends here, with no invite. */
  | { kind: "no_match"; acts: Act[] };

export interface Found {
  text: string;
  host: string;
}

export function isNote(event: QuestEvent): event is AgentNote {
  return event.kind === "ask_understood" || event.kind === "agent_act" || event.kind === "outcome" || event.kind === "payment" || event.kind === "no_match";
}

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
  { wait: 3000, build: (r) => ({ kind: "helpers_ranked", candidates: helpers, via: r.scout || "Adarsh" }) },
  { wait: 700, build: (r) => ({ kind: "ask_sent", scout: r.scout || "Adarsh", helper: r.helper || "Runbo Li", via: "email", vouch: "I know Runbo Li, and I can make this intro." }) },
  { wait: 24000, build: (r) => ({ kind: "helper_accepted", helper: r.helper || "Runbo Li", by: "demo", line: "I’ll take the intro." }) },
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
    case "ask_understood":
    case "agent_act":
      return "";
    case "no_match":
      return "Nobody one away yet.";
    case "outcome":
      return event.text;
    case "scouts_ranked":
      return event.candidates[0].name;
    case "helpers_ranked":
      return [event.candidates[0].name, event.candidates[0].detail].filter(Boolean).join(" · ");
    case "ask_sent":
      return event.via === "link" ? "Link ready" : viaPhrase(event.via).replace(/^by /, "").replace(/^on /, "").replace(/^./, (letter) => letter.toUpperCase());
    case "helper_accepted":
      return event.by === "phone" ? "Yes, on a real phone" : "Yes";
    case "check_in_confirmed":
      return event.method;
    case "reward_split":
      return `${money(event.helper)} · ${money(event.scout)}`;
  }
}
