import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { appendEvent, createQuest, getQuest, inviteSecret, listEvents, mustGetQuest, transition } from "./db.js";
import type { Env } from "./env.js";
import { invitePage } from "./html.js";
import { majorToCents } from "./money.js";
import { markOpened } from "./opened.js";
import { resetDemo } from "./reset.js";
import { contactsFromCsv, contactsFromJson, createUser, deleteContact, importContacts, listInRoom, listOwnedContacts, listScouts, listUsers } from "./graph.js";
import { allMetrics, callMetrics } from "./metrics.js";
import { parseAsk, defaultPlace, defaultRewardCents, defaultTime } from "./ask.js";
import { cleanLine, speak, voiceEnabled } from "./voice.js";
import { runPipeline } from "./pipeline.js";
import type { Scenario } from "./scenario.js";
import { acceptByToken } from "./stages/accept.js";
import { checkIn } from "./stages/checkin.js";
import { finishQuest } from "./outcome.js";
import type { Person, QuestRow } from "./types.js";
import { questResource } from "./view.js";

const MAX_BODY = 1_000_000;

function cors(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Last-Event-ID",
  };
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(json), ...cors() });
  res.end(json);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JSON body must be an object");
  }
  return parsed as Record<string, unknown>;
}

function asReward(value: unknown): number {
  if (typeof value === "number") return majorToCents(value);
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return majorToCents(Number(value));
  throw new Error("reward must be a number of major units, such as 20 for $20");
}

function stringField(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} is required`);
  return value.trim();
}

function summaryOf(quest: QuestRow): string {
  if (!quest.structured_json) return quest.text;
  const parsed = JSON.parse(quest.structured_json) as { summary?: string };
  return parsed.summary || quest.text;
}

function helperOf(quest: QuestRow): Person | null {
  if (!quest.helper_json) return null;
  return JSON.parse(quest.helper_json) as Person;
}

/** Simulated mode only: a phone said yes for this quest, so it is the Helper and no stand-in answers for them. */
function phoneIsHelper(db: DatabaseSync, env: Env, questId: string): boolean {
  if (env.demoMode !== "simulated") return false;
  return listEvents(db, questId).some((event) => event.stage === "accept" && (event.evidence as { takeover?: unknown } | null)?.takeover === true);
}

export function createApp(db: DatabaseSync, env: Env, scenario: Scenario | null = null): ReturnType<typeof createServer> {
  const secret = () => inviteSecret(db, env.inviteSecret);
  return createServer((req, res) => {
    void handle(req, res, db, env, secret, scenario).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) send(res, 400, { error: message });
    });
  });
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  db: DatabaseSync,
  env: Env,
  secret: () => string,
  scenario: Scenario | null,
): Promise<void> {
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors());
    res.end();
    return;
  }
  const url = new URL(req.url ?? "/", env.publicBaseUrl);
  const path = url.pathname;
  if (req.method === "GET" && path === "/health") {
    send(res, 200, { ok: true, mode: env.demoMode, voice: voiceEnabled(env) });
    return;
  }
  if (req.method === "GET" && path === "/metrics") {
    send(res, 200, { runs: allMetrics(db), calls: callMetrics(db) });
    return;
  }
  if (req.method === "GET" && path === "/users") {
    send(res, 200, { users: listUsers(db) });
    return;
  }
  if (req.method === "POST" && path === "/users") {
    const body = await readJson(req);
    const user = createUser(
      db,
      {
        name: stringField(body, "name"),
        email: typeof body.email === "string" ? body.email : "",
        phone: typeof body.phone === "string" ? body.phone : "",
        linkedin_url: typeof body.linkedin_url === "string" ? body.linkedin_url : "",
        x_handle: typeof body.x_handle === "string" ? body.x_handle : "",
      },
      Date.now(),
    );
    send(res, 201, user);
    return;
  }
  const userContacts = path.match(/^\/users\/([^/]+)\/contacts$/);
  if (userContacts && req.method === "GET") {
    send(res, 200, { contacts: listOwnedContacts(db, decodeURIComponent(userContacts[1])) });
    return;
  }
  if (userContacts && req.method === "POST") {
    const id = decodeURIComponent(userContacts[1]);
    const raw = await readBody(req);
    const contentType = req.headers["content-type"] ?? "";
    const rows = contentType.includes("text/csv") ? contactsFromCsv(raw) : contactsFromJson(JSON.parse(raw || "[]"));
    const added = importContacts(db, id, rows, Date.now());
    send(res, 200, { added, contacts: listOwnedContacts(db, id) });
    return;
  }
  // The people added by hand from the meet page, and the Scouts they can be added to.
  if (req.method === "GET" && path === "/in-room") {
    send(res, 200, { people: listInRoom(db), scouts: listScouts(db) });
    return;
  }
  const userContact = path.match(/^\/users\/([^/]+)\/contacts\/([^/]+)$/);
  if (userContact && req.method === "DELETE") {
    const removed = deleteContact(db, decodeURIComponent(userContact[1]), decodeURIComponent(userContact[2]));
    send(res, removed ? 200 : 404, removed ? { removed: true } : { error: "contact not found" });
    return;
  }
  if (req.method === "POST" && path === "/demo/reset") {
    send(res, 200, { reset: resetDemo(db, env) });
    return;
  }
  if (req.method === "POST" && path === "/voice") {
    const body = await readJson(req);
    const line = cleanLine(body.text);
    if (!line) {
      send(res, 400, { error: "text is required" });
      return;
    }
    const audio = await speak(db, env, typeof body.quest === "string" ? body.quest : "", line);
    // 204 means "speak it yourself": no key, or the call failed. The run never waits on a voice.
    if (!audio) {
      res.writeHead(204, cors());
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audio.length, "Cache-Control": "no-store", ...cors() });
    res.end(audio);
    return;
  }
  if (req.method === "POST" && path === "/quests/run") {
    const body = await readJson(req);
    const heard = stringField(body, "text");
    // Place, time and reward are optional. What the person said fills them in, then the demo defaults do.
    const parsed = parseAsk(heard);
    const input = {
      text: parsed.text,
      place: typeof body.place === "string" && body.place.trim() ? body.place.trim() : parsed.place ?? defaultPlace,
      time: typeof body.time === "string" && body.time.trim() ? body.time.trim() : parsed.time ?? defaultTime,
      reward_cents:
        body.reward === undefined || body.reward === null || body.reward === ""
          ? parsed.reward_cents ?? defaultRewardCents
          : asReward(body.reward),
      currency: typeof body.currency === "string" && body.currency.trim() ? body.currency.trim().toUpperCase() : "CAD",
      dry_run: body.dry_run === true,
    };
    const quest = createQuest(db, input, Date.now());
    void runPipeline(db, quest.id, env, secret(), { scenario, heard });
    send(res, 202, {
      id: quest.id,
      status: quest.status,
      replay: quest.dry_run === 1,
      events_url: `/quests/${quest.id}/events`,
    });
    return;
  }
  const questEvents = path.match(/^\/quests\/([^/]+)\/events$/);
  if (req.method === "GET" && questEvents) {
    streamEvents(req, res, db, decodeURIComponent(questEvents[1]));
    return;
  }
  const questCheckin = path.match(/^\/quests\/([^/]+)\/checkin$/);
  if (req.method === "POST" && questCheckin) {
    const id = decodeURIComponent(questCheckin[1]);
    const body = await readJson(req);
    const pin = typeof body.pin === "string" ? body.pin : "";
    const result = checkIn(db, id, pin, Date.now());
    if (result.ok) await finishQuest(db, env, id, undefined, false);
    if (!result.ok) {
      send(res, result.http, { error: result.error, quest: result.quest ? questResource(db, result.quest, env.publicBaseUrl) : undefined });
      return;
    }
    send(res, 200, questResource(db, result.quest, env.publicBaseUrl));
    return;
  }
  const questCancel = path.match(/^\/quests\/([^/]+)\/cancel$/);
  if (req.method === "POST" && questCancel) {
    const id = decodeURIComponent(questCancel[1]);
    const existing = getQuest(db, id);
    if (!existing) {
      send(res, 404, { error: "quest not found" });
      return;
    }
    try {
      const quest = transition(db, id, "CANCELLED", Date.now());
      appendEvent(db, quest, "cancel", "Quest cancelled.", {}, Date.now());
      send(res, 200, questResource(db, quest, env.publicBaseUrl));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      send(res, 409, { error: message });
    }
    return;
  }
  const questGet = path.match(/^\/quests\/([^/]+)$/);
  if (req.method === "GET" && questGet) {
    const quest = getQuest(db, decodeURIComponent(questGet[1]));
    if (!quest) {
      send(res, 404, { error: "quest not found" });
      return;
    }
    send(res, 200, questResource(db, quest, env.publicBaseUrl));
    return;
  }
  const invite = path.match(/^\/invite\/([^/]+)$/);
  if (req.method === "GET" && invite) {
    const token = decodeURIComponent(invite[1]);
    const found = db.prepare("SELECT id FROM quests WHERE invite_token = ?").get(token) as { id: string } | undefined;
    if (!found) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", ...cors() });
      res.end("<!doctype html><title>Invite</title><p>Invite not recognized.</p>");
      return;
    }
    const quest = mustGetQuest(db, found.id);
    markOpened(quest.id, Date.now());
    const html = invitePage(quest, token, helperOf(quest), summaryOf(quest));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...cors() });
    res.end(html);
    return;
  }
  // A phone has the Helper page open. Simulated mode gives it a little longer before a stand-in answers.
  const inviteOpen = path.match(/^\/invite\/([^/]+)\/open$/);
  if (req.method === "POST" && inviteOpen) {
    const token = decodeURIComponent(inviteOpen[1]);
    const found = db.prepare("SELECT id FROM quests WHERE invite_token = ?").get(token) as { id: string } | undefined;
    if (!found) {
      send(res, 404, { error: "invite not recognized" });
      return;
    }
    markOpened(found.id, Date.now());
    res.writeHead(204, cors());
    res.end();
    return;
  }
  const inviteAccept = path.match(/^\/invite\/([^/]+)\/accept$/);
  if (req.method === "POST" && inviteAccept) {
    const token = decodeURIComponent(inviteAccept[1]);
    const result = acceptByToken(db, token, secret(), Date.now());
    if (result.ok) {
      // In simulated mode a phone that accepts takes over the Helper: it checks in itself, with the PIN the requester reads out.
      appendEvent(
        db,
        result.quest,
        "accept",
        "Helper accepted. The quest is locked.",
        { quest_id: result.quest.id, actor: "phone", ...(env.demoMode === "simulated" ? { takeover: true, pin: result.quest.pin } : {}) },
        Date.now(),
      );
    } else if (result.quest && result.http === 410) {
      appendEvent(db, result.quest, "accept", "Invite expired before accept.", { quest_id: result.quest.id }, Date.now());
    }
    const wantsJson = (req.headers.accept ?? "").includes("application/json");
    if (wantsJson) {
      if (!result.ok) {
        // A retry from the phone that already said yes must still learn it checks in itself.
        send(res, result.http, { error: result.error, takeover: result.quest ? phoneIsHelper(db, env, result.quest.id) : false });
        return;
      }
      send(res, 200, { ...questResource(db, result.quest, env.publicBaseUrl), mode: env.demoMode, takeover: env.demoMode === "simulated" });
      return;
    }
    res.writeHead(303, { Location: `/invite/${token}`, ...cors() });
    res.end();
    return;
  }
  const inviteCheckin = path.match(/^\/invite\/([^/]+)\/checkin$/);
  if (req.method === "POST" && inviteCheckin) {
    const token = decodeURIComponent(inviteCheckin[1]);
    const found = db.prepare("SELECT id FROM quests WHERE invite_token = ?").get(token) as { id: string } | undefined;
    if (!found) {
      send(res, 404, { error: "invite not recognized" });
      return;
    }
    const raw = await readBody(req);
    const contentType = req.headers["content-type"] ?? "";
    let pin = "";
    if (contentType.includes("application/json")) {
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      pin = typeof parsed.pin === "string" ? parsed.pin : "";
    } else {
      pin = new URLSearchParams(raw).get("pin") ?? "";
    }
    const result = checkIn(db, found.id, pin, Date.now());
    if (result.ok) await finishQuest(db, env, found.id, undefined, false);
    const wantsJson = (req.headers.accept ?? "").includes("application/json");
    if (wantsJson) {
      if (!result.ok) {
        send(res, result.http, { error: result.error });
        return;
      }
      send(res, 200, { ...questResource(db, result.quest, env.publicBaseUrl), mode: env.demoMode });
      return;
    }
    res.writeHead(303, { Location: `/invite/${token}`, ...cors() });
    res.end();
    return;
  }
  send(res, 404, { error: "not found" });
}

function streamEvents(req: IncomingMessage, res: ServerResponse, db: DatabaseSync, questId: string): void {
  const quest = getQuest(db, questId);
  if (!quest) {
    send(res, 404, { error: "quest not found" });
    return;
  }
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    ...cors(),
  });
  // A browser that loses the connection waits this long before it asks again.
  res.write("retry: 1500\n\n");
  const rawHeader = req.headers["last-event-id"];
  const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  let cursor = header && /^\d+$/.test(header) ? Number(header) : 0;
  let closed = false;
  let lastPing = 0;
  req.on("close", () => {
    closed = true;
  });
  const tick = (): void => {
    if (closed) return;
    const current = getQuest(db, questId);
    if (!current) {
      closed = true;
      res.end();
      return;
    }
    for (const event of listEvents(db, questId, cursor)) {
      cursor = event.id;
      res.write(`id: ${event.id}\n`);
      res.write("event: step\n");
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    const terminal =
      current.status === "COMPLETED" ||
      current.status === "CANCELLED" ||
      current.status === "EXPIRED" ||
      current.step === "stalled" ||
      current.step === "error";
    // A completed run ends on one model-written sentence. Hold the end for it, but never for long.
    const awaitingSummary =
      current.status === "COMPLETED" &&
      Date.now() - (current.completed_at ?? 0) < 9000 &&
      !db.prepare("SELECT 1 AS found FROM events WHERE quest_id = ? AND stage = 'summary' LIMIT 1").get(questId);
    if (terminal && !awaitingSummary) {
      res.write("event: end\n");
      res.write(`data: ${JSON.stringify({ status: current.status, waiting: null })}\n\n`);
      closed = true;
      res.end();
      return;
    }
    const stamp = Date.now();
    if (stamp - lastPing > 15_000) {
      res.write(": ping\n\n");
      lastPing = stamp;
    }
    setTimeout(tick, 400);
  };
  tick();
}
