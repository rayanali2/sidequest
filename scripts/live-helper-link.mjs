/** Accept only a fresh link of one kind ("/h/" Helper, "/s/" Scout) for the configured web origin. */
function liveLink(value, origin, kind) {
  try {
    const url = new URL(value.trim());
    const path = new RegExp(`^/${kind}/[A-Za-z0-9_-]+$`);
    if (url.origin !== new URL(origin).origin || !path.test(url.pathname) || url.search || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Accept only a fresh Helper link for the configured web origin. */
export const liveHelperLink = (value, origin) => liveLink(value, origin, "h");

/** Accept only a fresh Scout link for the configured web origin (the judge demo). */
export const liveScoutLink = (value, origin) => liveLink(value, origin, "s");
