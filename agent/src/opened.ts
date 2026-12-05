/**
 * Which invite links a phone has opened. Simulated mode reads it so an AI stand-in does not
 * overtake a person who has the page open and is about to tap yes. Memory only: a restart forgets it,
 * and a forgotten open just means the plain accept window applies.
 */
const opened = new Map<string, number>();

export function markOpened(questId: string, now: number): void {
  opened.set(questId, now);
}

export function wasOpened(questId: string): boolean {
  return opened.has(questId);
}
