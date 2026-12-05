/** Helper 80% / Scout 20%. Remainder cents stay with the helper. */
const SCOUT_BPS = 2_000;
const BPS = 10_000;

export interface Split {
  helper_cents: number;
  scout_cents: number;
}

export function majorToCents(reward: number): number {
  if (typeof reward !== "number" || !Number.isFinite(reward) || reward < 0) {
    throw new Error("reward must be a non-negative finite number");
  }
  const cents = Math.round(reward * 100);
  if (!Number.isSafeInteger(cents)) {
    throw new Error("reward is too large");
  }
  return cents;
}

export function splitCents(totalCents: number): Split {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new Error("totalCents must be a non-negative integer");
  }
  const scout_cents = Math.floor((totalCents * SCOUT_BPS) / BPS);
  const helper_cents = totalCents - scout_cents;
  return { helper_cents, scout_cents };
}

export function formatMoney(cents: number, currency: string): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, "0");
  return `${sign}${major}.${minor} ${currency}`;
}
