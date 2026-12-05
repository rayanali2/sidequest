import path from "node:path";
import { agentRoot } from "./paths.js";

export type DemoMode = "simulated" | "human";

export interface Env {
  /** simulated: AI stand-ins accept and check in. human: only a real phone does, and the run expires if nobody answers. */
  demoMode: DemoMode;
  /** Human mode: how long one wait (the accept, then the check-in) may last before the quest expires. */
  humanTimeoutMs: number;
  xaiApiKey: string;
  xaiModel: string;
  xaiBaseUrl: string;
  octoparseUsername: string;
  octoparsePassword: string;
  octoparseTaskId: string;
  octoparseBaseUrl: string;
  octoparsePollMs: number;
  octoparsePollAttempts: number;
  xDmAccessToken: string;
  xDmRecipientId: string;
  inviteSecret: string;
  inviteTtlSeconds: number;
  publicBaseUrl: string;
  port: number;
  sqlitePath: string;
  contactsPath: string;
  fixturePath: string;
  scenarioPath: string;
  /** The stage asks and their recorded scores. */
  presetsPath: string;
  /** A Helper scoring under this (0 to 100) is no match: the run says so instead of inviting someone. */
  matchThreshold: number;
  demoLogPath: string;
  grokBin: string;
  grokCli: boolean;
  stageTimeoutMs: number;
  /** Budget for the Grok CLI, which starts a session and searches the web; it runs beside the visible run. */
  grokTimeoutMs: number;
  recordTimeoutMs: number;
  octoparseEnabled: boolean;
  openRouterApiKey: string;
  openRouterBaseUrl: string;
  structureModel: string;
  rankModel: string;
  /** Writes two short lines. A fast model without mandatory reasoning keeps it well inside the stage budget. */
  draftModel: string;
  simDelayMs: number;
  simCheckinMs: number;
  /** Simulated mode: extra accept time, only while a phone has opened the Helper link, so a person mid-tap is not overtaken. */
  simOpenGraceMs: number;
  revealMs: number;
  resendApiKey: string;
  resendFrom: string;
  smtpHost: string;
  smtpPort: number;
  smtpFrom: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioFrom: string;
  /** Stripe test-mode secret key. Only sk_test_ keys are ever used. */
  stripeSecretKey: string;
  stripeHelperAccount: string;
  stripeScoutAccount: string;
  stripeTimeoutMs: number;
  /** ElevenLabs speaks the agent's lines through the /voice proxy. Without a key the browser speaks them. */
  elevenLabsApiKey: string;
  elevenLabsVoiceId: string;
  elevenLabsModel: string;
  elevenLabsTimeoutMs: number;
}

function read(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function abs(value: string, fallback: string): string {
  const picked = value || fallback;
  return path.isAbsolute(picked) ? picked : path.join(agentRoot, picked);
}

function readMode(): DemoMode {
  const raw = read("DEMO_MODE").toLowerCase();
  if (!raw || raw === "simulated") return "simulated";
  if (raw === "human") return "human";
  throw new Error(`DEMO_MODE must be "simulated" or "human", got "${raw}"`);
}

export function loadEnv(overrides: Partial<Env> = {}): Env {
  const env: Env = {
    demoMode: readMode(),
    humanTimeoutMs: Number(read("HUMAN_TIMEOUT_MS") || String(30 * 60_000)),
    xaiApiKey: read("XAI_API_KEY"),
    xaiModel: read("XAI_MODEL") || "grok-4.7",
    xaiBaseUrl: (read("XAI_BASE_URL") || "https://api.x.ai/v1").replace(/\/$/, ""),
    octoparseUsername: read("OCTOPARSE_USERNAME"),
    octoparsePassword: read("OCTOPARSE_PASSWORD"),
    octoparseTaskId: read("OCTOPARSE_TASK_ID"),
    octoparseBaseUrl: (read("OCTOPARSE_BASE_URL") || "https://openapi.octoparse.com").replace(/\/$/, ""),
    octoparsePollMs: Number(read("OCTOPARSE_POLL_MS") || "2000"),
    octoparsePollAttempts: Number(read("OCTOPARSE_POLL_ATTEMPTS") || "15"),
    xDmAccessToken: read("X_DM_ACCESS_TOKEN"),
    xDmRecipientId: read("X_DM_RECIPIENT_ID"),
    inviteSecret: read("INVITE_SECRET"),
    inviteTtlSeconds: Number(read("INVITE_TTL_SECONDS") || "172800"),
    publicBaseUrl: (read("PUBLIC_BASE_URL") || "http://127.0.0.1:8787").replace(/\/$/, ""),
    port: Number(read("PORT") || "8787"),
    sqlitePath: abs(read("SQLITE_PATH"), path.join("data", "oneaway.sqlite")),
    contactsPath: abs(read("CONTACTS_PATH"), path.join("data", "contacts.csv")),
    fixturePath: abs(read("DRY_RUN_FIXTURE"), path.join("fixtures", "discovery.json")),
    scenarioPath: abs(read("SCENARIO_PATH"), path.join("demo", "scenario.json")),
    presetsPath: abs(read("PRESETS_PATH"), path.join("demo", "presets.json")),
    matchThreshold: Number(read("MATCH_THRESHOLD") || "35"),
    demoLogPath: abs(read("DEMO_LOG_PATH"), path.join("data", "demo.log")),
    grokBin: read("GROK_BIN") || "grok",
    grokCli: read("GROK_CLI") !== "0",
    stageTimeoutMs: Number(read("STAGE_TIMEOUT_MS") || "6000"),
    grokTimeoutMs: Number(read("GROK_TIMEOUT_MS") || "30000"),
    recordTimeoutMs: Number(read("RECORD_TIMEOUT_MS") || "120000"),
    octoparseEnabled: read("OCTOPARSE_ENABLED") === "1",
    openRouterApiKey: read("OPENROUTER_API_KEY"),
    openRouterBaseUrl: (read("OPENROUTER_BASE_URL") || "https://openrouter.ai/api/v1").replace(/\/$/, ""),
    structureModel: read("OPENROUTER_STRUCTURE_MODEL") || "anthropic/claude-haiku-5.5",
    rankModel: read("OPENROUTER_RANK_MODEL") || "anthropic/claude-sonnet-5.5",
    draftModel: read("OPENROUTER_DRAFT_MODEL") || read("OPENROUTER_STRUCTURE_MODEL") || "anthropic/claude-haiku-5.5",
    simDelayMs: Number(read("SIM_DELAY_MS") || "3000"),
    simCheckinMs: Number(read("SIM_CHECKIN_MS") || "4000"),
    simOpenGraceMs: Number(read("SIM_OPEN_GRACE_MS") || "20000"),
    revealMs: Number(read("REVEAL_MS") || "3400"),
    resendApiKey: read("RESEND_API_KEY"),
    resendFrom: read("RESEND_FROM"),
    smtpHost: read("SMTP_HOST"),
    smtpPort: Number(read("SMTP_PORT") || "587"),
    smtpFrom: read("SMTP_FROM"),
    twilioAccountSid: read("TWILIO_ACCOUNT_SID"),
    twilioAuthToken: read("TWILIO_AUTH_TOKEN"),
    twilioFrom: read("TWILIO_FROM"),
    stripeSecretKey: read("STRIPE_SECRET_KEY"),
    stripeHelperAccount: read("STRIPE_HELPER_ACCOUNT"),
    stripeScoutAccount: read("STRIPE_SCOUT_ACCOUNT"),
    stripeTimeoutMs: Number(read("STRIPE_TIMEOUT_MS") || "5000"),
    elevenLabsApiKey: read("ELEVENLABS_API_KEY"),
    elevenLabsVoiceId: read("ELEVENLABS_VOICE_ID") || "21m00Tcm4TlvDq8ikWAM",
    elevenLabsModel: read("ELEVENLABS_MODEL") || "eleven_flash_v2_5",
    elevenLabsTimeoutMs: Number(read("ELEVENLABS_TIMEOUT_MS") || "6000"),
  };
  return { ...env, ...overrides };
}
