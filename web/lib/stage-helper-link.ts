/** Accept only a Helper link on this app's origin (or its configured public origin).
 * The path rule matches scripts/live-helper-link.mjs, so a link the three-phone watcher accepts
 * is the same link this stage can show. The returned URL is what the QR encodes.
 * The bearer token stays in that page, never in the stage URL or a server log.
 */
export function stageHelperPath(value: string, origins: string[]): string {
  try {
    const url = new URL(value.trim());
    if (!origins.includes(url.origin) || url.username || url.password || url.search || url.hash) return "";
    return /^\/h\/[A-Za-z0-9_-]+$/.test(url.pathname) ? `${url.origin}${url.pathname}` : "";
  } catch {
    return "";
  }
}
