import type { DatabaseSync } from "node:sqlite";
import type { Env } from "./env.js";
import { logServer } from "./log.js";
import { recordCall } from "./telemetry.js";

/** A line the agent speaks is one short sentence. Anything longer is refused rather than read out. */
export const maxVoiceChars = 160;
const cacheLimit = 48;

const cache = new Map<string, Buffer>();

export function voiceEnabled(env: Env): boolean {
  return Boolean(env.elevenLabsApiKey);
}

export function cleanLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maxVoiceChars) : "";
}

/**
 * Speech for one line through ElevenLabs, or null when there is no key or the call failed.
 * Null is not an error: the browser speaks the same line with its own voice. The key stays on this server.
 * Lines repeat from run to run, so the audio is kept for the next one.
 */
export async function speak(
  db: DatabaseSync,
  env: Env,
  questId: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer | null> {
  const line = cleanLine(text);
  if (!line || !voiceEnabled(env)) return null;
  const key = `${env.elevenLabsVoiceId}|${env.elevenLabsModel}|${line}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const started = Date.now();
  const base = { quest_id: questId, kind: "tool" as const, name: "elevenlabs.speech", purpose: "voice", model: env.elevenLabsModel };
  try {
    const response = await fetchImpl(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env.elevenLabsVoiceId)}?output_format=mp3_44100_64`,
      {
        method: "POST",
        headers: { "xi-api-key": env.elevenLabsApiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text: line, model_id: env.elevenLabsModel }),
        signal: AbortSignal.timeout(env.elevenLabsTimeoutMs),
      },
    );
    if (!response.ok) throw new Error(`ElevenLabs HTTP ${response.status}`);
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0) throw new Error("ElevenLabs returned no audio");
    recordCall(db, { ...base, ms: Date.now() - started, ok: true, live: true });
    cache.set(key, audio);
    if (cache.size > cacheLimit) cache.delete(cache.keys().next().value as string);
    return audio;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    recordCall(db, { ...base, ms: Date.now() - started, ok: false, live: false, error: message });
    logServer(env, questId, `voice fallback: ${message}`);
    return null;
  }
}

export function clearVoiceCache(): void {
  cache.clear();
}
