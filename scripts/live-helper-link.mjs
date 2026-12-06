/** Accept only a fresh Helper link for the configured web origin. */
export function liveHelperLink(value, origin) {
  try {
    const url = new URL(value.trim());
    if (url.origin !== new URL(origin).origin || !/^\/h\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.search || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}
