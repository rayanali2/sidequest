/**
 * Reveal pacing for the requester screen. Pure and dependency free, so the agent's test run can load it.
 * Simulated runs keep the full holds. In a human run, once a real person has said yes, every hold shrinks so the
 * PIN reaches the requester about 3 seconds later no matter how far behind the screen was.
 */

// Never let two screen changes land closer together than this, even when the agent batches events.
export const minGap = 500;
// A search always shows for at least this long, even when a recorded answer is instant.
export const minSearch = 2400;
// The drafted invite stays on screen this long before a yes can replace it, so it can be read.
export const minDraft = 5500;
// With a real yes already in, the gap between screen changes.
export const yesGap = 400;
// With a real yes already in, how long a field reveal may keep playing before it is cut short.
export const yesGrace = 1000;

export interface HoldInput {
  kind: string;
  /** Milliseconds since the last screen change. */
  sinceShown: number;
  /** A real person's yes has arrived from the agent (human mode only). */
  phoneYes: boolean;
}

/** How long to wait before showing the next event. */
export function holdMs({ kind, sinceShown, phoneYes }: HoldInput): number {
  const base = phoneYes
    ? yesGap
    : kind === "scouts_ranked" || kind === "helpers_ranked"
      ? minSearch
      : kind === "helper_accepted"
        ? minDraft
        : minGap;
  return Math.max(0, base - sinceShown);
}

/** True for the event a real phone produces when the Helper says yes. */
export function isPhoneYes(event: { kind: string; by?: string }): boolean {
  return event.kind === "helper_accepted" && event.by === "phone";
}

export interface Prefetched<T> extends AsyncIterable<T> {
  /** Resolves when an event matching `isYes` has arrived from the source, shown or not. */
  readonly yes: Promise<void>;
  readonly yesArrived: boolean;
}

/**
 * Reads the source ahead of the screen. The stream otherwise stops reading while the screen plays a reveal, so a
 * quick yes would sit unread. Events are still handed out in order; only the arrival is noticed early.
 */
export function prefetch<T>(source: AsyncIterable<T>, isYes: (event: T) => boolean): Prefetched<T> {
  const queue: T[] = [];
  let done = false;
  let failure: { error: unknown } | null = null;
  let closed = false;
  let wake: (() => void) | null = null;
  let yesArrived = false;
  let markYes: () => void = () => {};
  const yes = new Promise<void>((resolve) => { markYes = resolve; });
  const poke = () => { const w = wake; wake = null; w?.(); };

  const iterator = source[Symbol.asyncIterator]();
  void (async () => {
    try {
      while (!closed) {
        const step = await iterator.next();
        if (step.done || closed) break;
        if (!yesArrived && isYes(step.value)) { yesArrived = true; markYes(); }
        queue.push(step.value);
        poke();
      }
    } catch (error) {
      failure = { error };
    } finally {
      done = true;
      poke();
    }
  })();

  return {
    yes,
    get yesArrived() { return yesArrived; },
    [Symbol.asyncIterator]() {
      return {
        async next(): Promise<IteratorResult<T>> {
          for (;;) {
            if (queue.length > 0) return { value: queue.shift() as T, done: false };
            if (failure) throw failure.error;
            if (done) return { value: undefined, done: true };
            await new Promise<void>((resolve) => { wake = resolve; });
          }
        },
        async return(): Promise<IteratorResult<T>> {
          closed = true;
          void iterator.return?.();
          return { value: undefined, done: true };
        },
      };
    },
  };
}
