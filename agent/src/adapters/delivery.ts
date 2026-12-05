import type { Env } from "../env.js";
import type { AdapterReport, Person } from "../types.js";

export async function deliverInvite(
  env: Env,
  input: { link: string; helper: Person; scoutName: string; summary: string },
  fetchImpl: typeof fetch = fetch,
): Promise<AdapterReport> {
  if (!env.xDmAccessToken) {
    return {
      adapter: "x-dm",
      available: false,
      summary: "X DM unavailable: X_DM_ACCESS_TOKEN is not set. The invite link is in this event.",
      evidence: { missing: ["X_DM_ACCESS_TOKEN"], link: input.link },
      candidates: [],
    };
  }
  const recipient = input.helper.x_user_id || env.xDmRecipientId;
  if (!recipient) {
    return {
      adapter: "x-dm",
      available: false,
      summary: "X DM unavailable: the helper has no x_user_id and X_DM_RECIPIENT_ID is not set.",
      evidence: { missing: ["x_user_id", "X_DM_RECIPIENT_ID"], link: input.link },
      candidates: [],
    };
  }
  const text = `OneAway: ${input.scoutName} thinks you can help. ${input.summary} Open ${input.link}`;
  try {
    const response = await fetchImpl(
      `https://api.x.com/2/dm_conversations/with/${encodeURIComponent(recipient)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.xDmAccessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(30_000),
      },
    );
    const body: unknown = await response.json().catch(() => ({}));
    return {
      adapter: "x-dm",
      available: true,
      summary: response.ok
        ? `Sent the invite by X DM to ${recipient}.`
        : `X DM failed with HTTP ${response.status}. The link is still in this event.`,
      evidence: { recipient, status: response.status, body, link: input.link },
      candidates: [],
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      adapter: "x-dm",
      available: true,
      summary: `X DM failed: ${message}. The link is still in this event.`,
      evidence: { error: message, link: input.link },
      candidates: [],
    };
  }
}
