/**
 * The address a phone outside the room can reach this web server at (a tunnel, a hosted URL).
 * Read at run time from ONEAWAY_PUBLIC_ORIGIN on the server, never baked into the bundle.
 * Only an http(s) origin counts: anything else is treated as unset, so a typo cannot put a dead address on a QR.
 */
export function parsePublicOrigin(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (url.username || url.password) return "";
    return url.origin;
  } catch {
    return "";
  }
}
