import type { Env } from "../env.js";
import type { AdapterReport, Person } from "../types.js";

const NAME_KEYS = ["name", "full_name", "fullname", "person", "contact", "title"];
const ROLE_KEYS = ["role", "job", "job_title", "position", "headline"];
const COMPANY_KEYS = ["company", "organization", "org", "employer"];
const URL_KEYS = ["profile_url", "profile", "url", "link", "linkedin", "linkedin_url"];
const NOTES_KEYS = ["notes", "note", "description", "bio", "snippet", "summary"];

function pick(record: Record<string, unknown>, keys: string[]): string {
  const lowered = new Map(Object.entries(record).map(([key, value]) => [key.toLowerCase().replace(/\s+/g, "_"), value]));
  for (const key of keys) {
    const value = lowered.get(key);
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

export function personFromOctoparseRow(row: unknown): Person | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;
  let name = pick(record, NAME_KEYS);
  if (!name) {
    const firstString = Object.values(record).find((value) => typeof value === "string" && value.trim());
    name = typeof firstString === "string" ? firstString.trim() : "";
  }
  if (!name) return null;
  const profile = pick(record, URL_KEYS);
  return {
    name,
    role: pick(record, ROLE_KEYS),
    company: pick(record, COMPANY_KEYS),
    notes: pick(record, NOTES_KEYS),
    profile_url: profile,
    channel: "",
    source: "octoparse",
    source_url: profile,
    x_handle: pick(record, ["x_handle", "handle", "twitter"]).replace(/^@/, ""),
    x_user_id: pick(record, ["x_user_id", "twitter_id"]),
    raw: record,
  };
}

function missingCreds(env: Env): string[] {
  const missing: string[] = [];
  if (!env.octoparseUsername) missing.push("OCTOPARSE_USERNAME");
  if (!env.octoparsePassword) missing.push("OCTOPARSE_PASSWORD");
  if (!env.octoparseTaskId) missing.push("OCTOPARSE_TASK_ID");
  return missing;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text.slice(0, 500) };
  }
}

function tokenFrom(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  if (typeof record.access_token === "string") return record.access_token;
  const data = record.data;
  if (data && typeof data === "object" && typeof (data as Record<string, unknown>).access_token === "string") {
    return (data as Record<string, unknown>).access_token as string;
  }
  return "";
}

export function readTaskStatus(body: unknown, taskId: string): string {
  if (!body || typeof body !== "object") return "";
  const data = (body as Record<string, unknown>).data ?? body;
  if (Array.isArray(data)) {
    const hit = data.find((item) => {
      if (!item || typeof item !== "object") return false;
      const row = item as Record<string, unknown>;
      return row.taskId === taskId || row.task_id === taskId || data.length === 1;
    }) as Record<string, unknown> | undefined;
    const status = hit?.status ?? hit?.Status;
    return typeof status === "string" ? status : "";
  }
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (typeof record.status === "string") return record.status;
    const nested = record[taskId];
    if (nested && typeof nested === "object" && typeof (nested as Record<string, unknown>).status === "string") {
      return (nested as Record<string, unknown>).status as string;
    }
  }
  return "";
}

export function readRows(body: unknown): unknown[] {
  if (!body || typeof body !== "object") return [];
  const data = (body as Record<string, unknown>).data;
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (Array.isArray(record.data)) return record.data;
    if (Array.isArray(record.list)) return record.list;
  }
  return [];
}

function nextOffset(body: unknown, previous: number, batch: number): number | null {
  if (!body || typeof body !== "object") return batch > 0 ? previous + batch : null;
  const data = (body as Record<string, unknown>).data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return batch > 0 ? previous + batch : null;
  }
  const record = data as Record<string, unknown>;
  const total = typeof record.total === "number" ? record.total : null;
  const offset = typeof record.offset === "number" ? record.offset : previous + batch;
  if (batch === 0) return null;
  if (total != null && offset >= total) return null;
  if (offset <= previous) return null;
  return offset;
}

function finished(status: string): boolean {
  return /finished|stopped|completed|failed/i.test(status);
}

export async function discoverWithOctoparse(env: Env, fetchImpl: typeof fetch = fetch): Promise<AdapterReport> {
  const missing = missingCreds(env);
  if (missing.length > 0) {
    return {
      adapter: "octoparse",
      available: false,
      summary: `Octoparse unavailable: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set.`,
      evidence: { missing },
      candidates: [],
    };
  }
  const base = env.octoparseBaseUrl;
  try {
    const login = await fetchImpl(`${base}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: env.octoparseUsername,
        password: env.octoparsePassword,
        grant_type: "password",
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const loginBody = await readJson(login);
    const access = tokenFrom(loginBody);
    if (!login.ok || !access) {
      return {
        adapter: "octoparse",
        available: true,
        summary: `Octoparse login failed with HTTP ${login.status}.`,
        evidence: { status: login.status },
        candidates: [],
      };
    }
    const auth = { Authorization: `Bearer ${access}`, "Content-Type": "application/json" };
    const started = await fetchImpl(`${base}/cloudextraction/start`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ taskId: env.octoparseTaskId }),
      signal: AbortSignal.timeout(30_000),
    });
    const startBody = await readJson(started);
    let status = "";
    const attempts = Number.isFinite(env.octoparsePollAttempts) ? env.octoparsePollAttempts : 15;
    const waitMs = Number.isFinite(env.octoparsePollMs) ? env.octoparsePollMs : 2_000;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const statusResponse = await fetchImpl(`${base}/cloudextraction/statuses`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ taskIds: [env.octoparseTaskId] }),
        signal: AbortSignal.timeout(30_000),
      });
      const statusBody = await readJson(statusResponse);
      status = readTaskStatus(statusBody, env.octoparseTaskId);
      if (finished(status) || !statusResponse.ok) break;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    const rows: unknown[] = [];
    let offset = 0;
    let pageBody: unknown = null;
    for (let page = 0; page < 5; page += 1) {
      const dataResponse = await fetchImpl(
        `${base}/data/all?taskId=${encodeURIComponent(env.octoparseTaskId)}&offset=${offset}&size=100`,
        { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(30_000) },
      );
      pageBody = await readJson(dataResponse);
      const batch = readRows(pageBody);
      rows.push(...batch);
      const next = nextOffset(pageBody, offset, batch.length);
      if (next == null) break;
      offset = next;
    }
    const candidates = rows.flatMap((row) => {
      const person = personFromOctoparseRow(row);
      return person ? [person] : [];
    });
    return {
      adapter: "octoparse",
      available: true,
      summary: `Octoparse task ${env.octoparseTaskId} is ${status || "unknown"} and returned ${candidates.length} row${candidates.length === 1 ? "" : "s"}.`,
      evidence: {
        task_id: env.octoparseTaskId,
        start_status: started.status,
        start_body: startBody,
        task_status: status,
        row_count: rows.length,
        sample: rows.slice(0, 20),
        page: pageBody,
      },
      candidates,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      adapter: "octoparse",
      available: true,
      summary: `Octoparse failed: ${message}`,
      evidence: { error: message },
      candidates: [],
    };
  }
}
