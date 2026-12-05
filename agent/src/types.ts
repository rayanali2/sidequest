export const STATUSES = [
  "CREATED",
  "SCOUTING",
  "NOMINATED",
  "ACCEPTED",
  "CHECKED_IN",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
] as const;

export type Status = (typeof STATUSES)[number];

export type Source = "contacts" | "grok" | "octoparse" | "scenario";

export interface Person {
  name: string;
  role: string;
  company: string;
  notes: string;
  profile_url: string;
  channel: string;
  source: Source;
  source_url: string;
  x_handle: string;
  x_user_id: string;
  /** File name in web/public/people/. Empty means the screen draws a monogram. */
  photo?: string;
  email?: string;
  phone?: string;
  linkedin_url?: string;
  tags?: string[];
  user_id?: string;
  /** A contact row's id, so a person added by hand can be taken out again. */
  contact_id?: string;
  /** One line from the Scout about this person. When set, the invite carries it word for word and no model writes the vouch. */
  vouch?: string;
  raw?: unknown;
}

export interface RankedPerson {
  person: Person;
  score: number;
  reason: string;
}

export interface StructuredAsk {
  summary: string;
  skills_needed: string[];
  constraints: string[];
  place: string;
  time: string;
  reward_cents: number;
  currency: string;
}

export interface QuestRow {
  id: string;
  status: Status;
  text: string;
  place: string;
  time_window: string;
  reward_cents: number;
  currency: string;
  dry_run: number;
  step: string;
  structured_json: string | null;
  scout_json: string | null;
  helper_json: string | null;
  candidates_json: string | null;
  invite_token: string | null;
  invite_expires_at: number | null;
  pin: string | null;
  created_at: number;
  updated_at: number;
  accepted_at: number | null;
  checked_in_at: number | null;
  completed_at: number | null;
}

export interface QuestEvent {
  id: number;
  quest_id: string;
  stage: string;
  summary: string;
  evidence: unknown;
  replay: boolean;
  at: string;
}

export interface RunInput {
  text: string;
  place: string;
  time: string;
  reward_cents: number;
  currency: string;
  dry_run: boolean;
}

export interface FixtureCandidate {
  name?: string;
  role?: string;
  company?: string;
  notes?: string;
  profile_url?: string;
  channel?: string;
  source_url?: string;
  x_handle?: string;
  x_user_id?: string;
}

export interface FixtureScore {
  name?: string;
  score?: number;
  reason?: string;
}

export interface FixtureFile {
  replay?: boolean;
  description?: string;
  llm?: {
    structured?: {
      summary?: string;
      skills_needed?: string[];
      constraints?: string[];
    };
    scout_scores?: FixtureScore[];
    helper_scores?: FixtureScore[];
  };
  grok?: {
    citations?: string[];
    output_text?: string;
    candidates?: FixtureCandidate[];
  };
  octoparse?: {
    task_id?: string;
    status?: string;
    rows?: Array<FixtureCandidate | Record<string, unknown>>;
  };
}

export interface AdapterReport {
  adapter: "grok" | "octoparse" | "x-dm";
  available: boolean;
  summary: string;
  evidence: unknown;
  candidates: Person[];
}
