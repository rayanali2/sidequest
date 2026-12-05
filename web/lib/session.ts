import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { djangoBase } from "@/lib/django/client";

/**
 * Who is using this browser. Server-side only: the browser never holds a token it can read and never
 * calls Django or Supabase itself. Two ways in:
 *
 *   Supabase Auth   when NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are set (both public
 *                   by design). Email code, or Google. The access and refresh tokens live in httpOnly
 *                   cookies and the access token is what Django verifies.
 *   Test persona    only when Supabase is not configured. Sends Django's `X-Dev-User`, which Django itself
 *                   accepts only in DEBUG with DEV_AUTH_ENABLED and only for seeded test users.
 *
 * Cookies can only be written in a Route Handler, so tokens are refreshed there (`sessionHeaders`).
 */
const ACCESS = "oneaway_at";
const REFRESH = "oneaway_rt";
const PERSONA = "oneaway_dev";
const VERIFIER = "oneaway_pkce";
const MONTH = 60 * 60 * 24 * 30;

export const personaName = /^demo_[a-z]{2,20}$/;

export function supabase(): { url: string; anon: string } | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const anon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? "").trim();
  return url && anon ? { url, anon } : null;
}

export type Providers = { email: boolean; google: boolean; apple: boolean };
let providers: { at: number; value: Providers } | undefined;

/**
 * Which ways of signing in the Supabase project actually has switched on, from its public settings.
 * A button for a provider that is off leads to a raw error page, so only what is on is offered.
 * Remembered for a minute; when the project can't be reached, only the emailed code is assumed.
 */
export async function signInProviders(): Promise<Providers> {
  const config = supabase();
  if (!config) return { email: false, google: false, apple: false };
  if (providers && Date.now() - providers.at < 60_000) return providers.value;
  let value: Providers = { email: true, google: false, apple: false };
  try {
    const response = await fetch(`${config.url}/auth/v1/settings`, { headers: { apikey: config.anon }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    const external = response.ok ? (((await response.json()) as { external?: Record<string, unknown> }).external ?? {}) : null;
    if (external) value = { email: external.email === true, google: external.google === true, apple: external.apple === true };
    providers = { at: Date.now(), value };
  } catch {
    // Not remembered: ask again next time.
  }
  return value;
}

/** Test personas are offered only when there is no real sign-in to use. */
export function devSignIn(): boolean {
  return !supabase() && process.env.ONEAWAY_DEV_SIGNIN !== "false";
}

/**
 * httpOnly always. `Secure` whenever the page itself came over https: the stage runs on a plain-http LAN
 * address, where a Secure cookie would simply be dropped by the browser.
 */
async function options(maxAge: number) {
  const incoming = await headers();
  const https = (incoming.get("x-forwarded-proto") ?? "").split(",")[0].trim() === "https" || (incoming.get("origin") ?? incoming.get("referer") ?? "").startsWith("https://");
  return { httpOnly: true, sameSite: "lax" as const, secure: https, path: "/", maxAge };
}

export interface Tokens { access_token: string; refresh_token: string; provider_token?: string }

function tokens(body: unknown): Tokens | null {
  const data = body as Partial<Tokens> | null;
  if (typeof data?.access_token !== "string" || typeof data.refresh_token !== "string") return null;
  return { access_token: data.access_token, refresh_token: data.refresh_token, ...(typeof data.provider_token === "string" ? { provider_token: data.provider_token } : {}) };
}

/** One call to Supabase Auth's REST API with the public anon key. Null when it can't be reached. */
export async function auth(path: string, body: unknown): Promise<{ status: number; data: unknown } | null> {
  const config = supabase();
  if (!config) return null;
  try {
    const response = await fetch(`${config.url}/auth/v1/${path}`, {
      method: "POST",
      headers: { apikey: config.anon, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  } catch {
    return null;
  }
}

export async function signInWithTokens(body: unknown): Promise<Tokens | null> {
  const session = tokens(body);
  if (!session) return null;
  await store(session);
  return session;
}

async function store(session: Tokens): Promise<void> {
  const jar = await cookies();
  const how = await options(MONTH);
  jar.set(ACCESS, session.access_token, how);
  jar.set(REFRESH, session.refresh_token, how);
  jar.delete(PERSONA);
}

/**
 * A refresh token works once. A page fires several requests together, and each would try to spend the
 * same one, so the first refresh is shared: requests that arrive with the old token in the next half
 * minute get the same new session instead of a failure. "ended" means Supabase no longer knows it.
 */
const renewals = new Map<string, { at: number; result: Promise<Tokens | "ended" | null> }>();

function renew(refresh: string): Promise<Tokens | "ended" | null> {
  const now = Date.now();
  for (const [token, entry] of renewals) if (now - entry.at > 60_000) renewals.delete(token);
  const known = renewals.get(refresh);
  if (known && now - known.at < 30_000) return known.result;
  const result = auth("token?grant_type=refresh_token", { refresh_token: refresh }).then((renewed) => {
    if (renewed?.status === 200) return tokens(renewed.data);
    return renewed && renewed.status >= 400 && renewed.status < 500 ? "ended" : null;
  });
  renewals.set(refresh, { at: now, result });
  return result;
}

export async function signInAsPersona(name: string): Promise<boolean> {
  if (!devSignIn() || !personaName.test(name)) return false;
  (await cookies()).set(PERSONA, name, await options(MONTH));
  return true;
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  for (const name of [ACCESS, REFRESH, PERSONA, VERIFIER]) jar.delete(name);
}

/** Seconds until a JWT expires, read from its payload. The signature is Django's to check, not ours. */
function secondsLeft(jwt: string): number {
  try {
    const { exp } = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString()) as { exp?: number };
    return typeof exp === "number" ? exp - Date.now() / 1000 : 0;
  } catch {
    return 0;
  }
}

/**
 * The headers that make a Django call this visitor's own, or null when nobody is signed in.
 * Route Handlers only: a token that is about to expire is refreshed here and the cookies rewritten.
 */
export async function sessionHeaders(): Promise<Record<string, string> | null> {
  const jar = await cookies();
  if (supabase()) {
    let access = jar.get(ACCESS)?.value ?? "";
    const refresh = jar.get(REFRESH)?.value ?? "";
    if (refresh && secondsLeft(access) < 60) {
      const renewed = await renew(refresh);
      if (renewed === "ended") await signOut(); // signed out elsewhere, or the session was revoked
      else if (renewed) {
        await store(renewed);
        access = renewed.access_token;
      } // else Supabase couldn't be reached: carry on with the token in hand while it lasts
    }
    return access && secondsLeft(access) > 0 ? { Authorization: `Bearer ${access}` } : null;
  }
  const persona = jar.get(PERSONA)?.value ?? "";
  return devSignIn() && personaName.test(persona) ? { "X-Dev-User": persona } : null;
}

/**
 * The same without refreshing, for Server Components (a page render cannot write cookies).
 * A token that has run out counts as signed out here; the next Route Handler call renews it.
 */
export async function visitorHeaders(): Promise<Record<string, string> | null> {
  const jar = await cookies();
  if (supabase()) {
    const access = jar.get(ACCESS)?.value ?? "";
    return access && secondsLeft(access) > 0 ? { Authorization: `Bearer ${access}` } : null;
  }
  const persona = jar.get(PERSONA)?.value ?? "";
  return devSignIn() && personaName.test(persona) ? { "X-Dev-User": persona } : null;
}

/** A Django call as this visitor. 401 when nobody is signed in; 502 when Django can't be reached. */
export async function asVisitor(
  path: string,
  init: { method?: string; body?: BodyInit | null; contentType?: string; signal?: AbortSignal; /** Identity to use instead of the cookies (right after sign-in). */ as?: Record<string, string> } = {},
): Promise<Response> {
  const headers = init.as ?? (await sessionHeaders());
  if (!headers) return Response.json({ error: { code: "SIGNED_OUT", message: "Sign in first." } }, { status: 401 });
  try {
    const result = await fetch(djangoBase() + path, {
      method: init.method ?? "GET",
      headers: { Accept: "application/json", ...(init.contentType ? { "Content-Type": init.contentType } : {}), ...headers },
      body: init.body ?? undefined,
      cache: "no-store",
      signal: AbortSignal.any([...(init.signal ? [init.signal] : []), AbortSignal.timeout(20000)]),
      // A file upload is forwarded as a stream.
      ...(init.body instanceof ReadableStream ? { duplex: "half" } : {}),
    } as RequestInit);
    const text = result.status === 204 ? null : await result.text();
    return new Response(text, { status: result.status, headers: { "Content-Type": result.headers.get("Content-Type") ?? "application/json", "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 502 });
  }
}

/** PKCE for the Google redirect: the verifier waits in an httpOnly cookie until Supabase sends the code back. */
export async function startPkce(): Promise<string> {
  const verifier = randomBytes(48).toString("base64url");
  // Long enough for someone to find the sign-in email and tap its link.
  (await cookies()).set(VERIFIER, verifier, await options(3600));
  return createHash("sha256").update(verifier).digest("base64url");
}

export async function takePkce(): Promise<string> {
  const jar = await cookies();
  const verifier = jar.get(VERIFIER)?.value ?? "";
  jar.delete(VERIFIER);
  return verifier;
}

/**
 * The origin the browser used. `request.url` carries the address the server is bound to (0.0.0.0 on the
 * stage laptop), which is not where the browser's cookies live, so redirects are built from the Host header.
 */
export function publicOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = (request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")).split(",")[0].trim();
  return host ? `${proto}://${host}` : url.origin;
}

/** A redirect to a page on this site, by its full address (see `publicOrigin`). */
export function go(request: Request, path: string): Response {
  return new Response(null, { status: 303, headers: { Location: publicOrigin(request) + path, "Cache-Control": "no-store" } });
}

/** Only ever send people back to a page on this site. */
export function safeNext(value: string | null | undefined): string {
  return value && /^\/(?!\/)[\w\-./?=&%~]*$/.test(value) ? value : "/friends";
}
