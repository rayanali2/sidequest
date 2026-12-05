const clip = (value: unknown, limit: number) => (typeof value === "string" ? value.slice(0, limit) : "");

const email = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const phone = /\+?\d[\d\s().-]{6,}\d/;

/**
 * What a live lookup found, as one short line the room can read: the first sentence, at most 90 characters,
 * and the host of the page it came from. Nothing when the answer was recorded or failed, when there is no real
 * source, or when the sentence holds anything that looks like an email address, a phone number or a link.
 */
export function foundFact(enrichment: unknown, lookedUp: { id: string; live: boolean }[]): { text: string; host: string } | null {
  if (!lookedUp.some((act) => act.id === "lookup" && act.live)) return null;
  const row = enrichment && typeof enrichment === "object" ? enrichment as Record<string, unknown> : {};
  const summary = clip(row.summary, 600).replace(/\s+/g, " ").trim();
  const sentence = summary.split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
  if (!sentence || email.test(sentence) || phone.test(sentence) || /https?:|www\./i.test(sentence)) return null;
  let host = "";
  try {
    const url = new URL(clip(row.source_url, 700));
    if (url.protocol === "https:" || url.protocol === "http:") host = url.hostname.replace(/^www\./, "").toLowerCase();
  } catch { /* no usable source */ }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || host.length > 60) return null;
  const text = sentence.length <= 90 ? sentence : sentence.slice(0, 89).replace(/\s+\S*$/, "").replace(/[\s,;:.-]+$/, "") + "…";
  return { text, host };
}
