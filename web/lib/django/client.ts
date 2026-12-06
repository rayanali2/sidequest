import createClient from "openapi-fetch";
import type { paths } from "./schema";

/**
 * Server-side only. The browser never calls Django: the web server holds the credentials, so
 * nothing here needs CORS and nothing secret reaches a bundle.
 *
 *   ONEAWAY_DJANGO_URL        Django origin. Falls back to BACKEND_INTERNAL_URL, which docker compose sets
 *                             for the web container, then to http://127.0.0.1:8000.
 *   ONEAWAY_DJANGO_BEARER     A Supabase access token, sent as `Authorization: Bearer`.
 *   ONEAWAY_DJANGO_DEV_USER   Seeded persona for Django's DEBUG-only `X-Dev-User` header
 *                             (default `demo_rayan`, from `manage.py seed_demo`). Ignored when a bearer is set.
 */
export function djangoBase(): string {
  const url = process.env.ONEAWAY_DJANGO_URL?.trim() || process.env.BACKEND_INTERNAL_URL?.trim() || "http://127.0.0.1:8000";
  return url.replace(/\/+$/, "");
}

export function djangoHeaders(): Record<string, string> {
  const bearer = process.env.ONEAWAY_DJANGO_BEARER?.trim();
  if (bearer) return { Authorization: `Bearer ${bearer}` };
  const persona = (process.env.ONEAWAY_DJANGO_DEV_USER ?? "demo_rayan").trim();
  return persona ? { "X-Dev-User": persona } : {};
}

/**
 * A client typed from contract/openapi.yaml (`npm run gen:api` rebuilds lib/django/schema.d.ts).
 * `headers` says whose calls these are: the server's own identity by default, or a signed-in
 * visitor's (lib/django/identity.ts).
 */
export function djangoClient(headers: Record<string, string> = djangoHeaders()) {
  return createClient<paths>({
    baseUrl: djangoBase(),
    headers,
    // Next patches fetch and loses the body of a prebuilt Request, so hand it the parts instead.
    fetch: async (request) =>
      fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.text(),
        cache: "no-store",
        signal: request.signal,
      }),
  });
}

const quests = new Map<string, string>();

/** The web's quest id: the shape the screens already validate (`q_` plus 16 hex digits). */
export function webQuestId(uuid: string): string {
  const id = "q_" + uuid.replace(/-/g, "").slice(0, 16).toLowerCase();
  quests.set(id, uuid);
  return id;
}

/**
 * Finds the Django quest behind a web id. The mapping lives in memory, and after a web restart it
 * is rebuilt from the account's latest quests, so a stage link keeps working.
 */
export async function djangoQuestId(id: string, headers: Record<string, string> = djangoHeaders()): Promise<string | undefined> {
  const known = quests.get(id);
  if (known) return known;
  const { data } = await djangoClient(headers).GET("/api/quests");
  for (const quest of data ?? []) webQuestId(quest.id);
  return quests.get(id);
}
