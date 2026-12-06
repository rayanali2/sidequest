/**
 * The cash reward a Requester picks on the run screen (Django runs). Amounts are integer cents, CAD, inside what
 * the backend takes for a cash quest ($1 to $1,000 here). The split mirrors backend/rewards/split.py exactly:
 * the Scout gets 20% rounded down, the Helper gets the rest, so the screen and the receipt agree to the cent.
 */
export const rewardChoices = [2000, 5000, 10000] as const;
export const minRewardCents = 100;
export const maxRewardCents = 100_000;

/** A reward from a request body: whole cents inside the bounds, or null (the caller keeps its default). */
export function cleanReward(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= minRewardCents && value <= maxRewardCents ? value : null;
}

/** "75", "75.5", "$1,000.00" typed in dollars → cents, or null when it isn't an amount in bounds. */
export function rewardFromDollars(text: string): number | null {
  const plain = text.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(plain)) return null;
  return cleanReward(Math.round(Number(plain) * 100));
}

export function splitReward(totalCents: number, helperSharePct = 80) {
  const scout = Math.floor((totalCents * (100 - helperSharePct)) / 100);
  return { total: totalCents, helper: totalCents - scout, scout };
}

/** "$20" for whole dollars, "$75.50" otherwise: short enough for a chip. */
export function rewardChip(cents: number): string {
  return cents % 100 === 0 ? `$${(cents / 100).toLocaleString("en-CA")}` : `$${(cents / 100).toFixed(2)}`;
}
