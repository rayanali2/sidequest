/** Only ever leave for Stripe's hosted onboarding (or a local fake of it during development). */
export function onboardingHost(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol === "https:" && (hostname === "stripe.com" || hostname.endsWith(".stripe.com"))) return true;
    return protocol === "http:" && (hostname === "127.0.0.1" || hostname === "localhost");
  } catch {
    return false;
  }
}

/** Go to Stripe's onboarding, remembering which page of this site to offer on the way back (/stripe/return). */
export function leaveForStripe(url: string): boolean {
  if (!onboardingHost(url)) return false;
  try { localStorage.setItem("oneaway:claim-return", window.location.pathname); } catch { /* the return page still explains */ }
  window.location.assign(url);
  return true;
}
