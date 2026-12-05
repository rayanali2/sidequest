import type { Env } from "./env.js";
import type { LlmRunner } from "./llm.js";

let cached: { at: number; ok: boolean; key: string } | null = null;

/**
 * One cheap request before a run. A blocked or dead network answers in 1.5 seconds,
 * so the stages that need OpenRouter go straight to the recording instead of each
 * waiting out its own timeout. Any HTTP answer counts as reachable.
 */
export async function llmReachable(env: Env): Promise<boolean> {
  if (!env.openRouterApiKey) return false;
  const key = env.openRouterBaseUrl;
  const now = Date.now();
  if (cached && cached.key === key && now - cached.at < 20_000) return cached.ok;
  let ok = false;
  try {
    await fetch(`${env.openRouterBaseUrl}/models`, { method: "GET", signal: AbortSignal.timeout(1500) });
    ok = true;
  } catch {
    ok = false;
  }
  cached = { at: Date.now(), ok, key };
  return ok;
}

export const unreachableLlm: LlmRunner = {
  complete: () => Promise.reject(new Error("OpenRouter is unreachable")),
};
