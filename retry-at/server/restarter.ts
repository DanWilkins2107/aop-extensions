// Retries every failed node at each queued time, such as the ones a rate limit failed, or straight
// away when asked. One timer, never sleeping longer than a minute, so a clock change can't strand a
// restart for long.

import type { Aop } from "./aop.js";
import type { Store } from "./store.js";

const MAX_SLEEP_MS = 60_000;
/** How soon to try a restart that's already due: AOP has only just started, or couldn't be reached. */
const OVERDUE_MS = 5_000;

export interface RestarterOptions {
  aop: Aop;
  now?: () => number;
  /** This process's own AOP address, preferred to the one saved with the queue. */
  server?: () => string | null;
  warn?: (text: string) => void;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createRestarter(store: Store, options: RestarterOptions) {
  const { aop } = options;
  const now = options.now ?? Date.now;
  const server = options.server ?? (() => null);
  const warn = options.warn ?? ((text: string) => console.warn(`retry-at: ${text}`));
  let timer: NodeJS.Timeout | null = null;

  async function retryAll(base: string, nodes: readonly string[]): Promise<void> {
    for (const node of nodes) {
      try {
        await aop.retry(base, node);
      } catch (error) {
        warn(`couldn't retry node ${node}: ${messageOf(error)}`);
      }
    }
  }

  /** If any times are due, takes them off the queue and retries the failed nodes once, however many there are. */
  async function tick(): Promise<void> {
    const { times, origin } = store.get();
    const due = times.filter((at) => Date.parse(at) <= now());
    if (due.length === 0) return;
    const base = server() ?? origin;
    let failed: string[];
    try {
      failed = await aop.failed(base);
    } catch (error) {
      // Still queued, so it's tried again on the next tick.
      warn(`couldn't reach AOP: ${messageOf(error)}`);
      return;
    }
    store.remove(due);
    await retryAll(base, failed);
  }

  /** Sets the timer for the next tick, replacing any. */
  function arm(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const [next] = store.get().times;
    if (next === undefined) return;
    const left = Date.parse(next) - now();
    timer = setTimeout(() => void tick().finally(arm), left > 0 ? Math.min(left, MAX_SLEEP_MS) : OVERDUE_MS);
    // A queued restart mustn't keep the process alive once AOP stops.
    timer.unref();
  }

  return {
    tick,
    arm,
    /** Retries every failed node straight away, leaving the queue alone. Throws if AOP can't be reached. */
    async restartNow(origin: string): Promise<void> {
      const base = server() ?? origin;
      await retryAll(base, await aop.failed(base));
    },
    add(at: string, origin: string): void {
      store.add(at, origin);
      arm();
    },
    remove(at: string): void {
      store.remove([at]);
      arm();
    },
    stop(): void {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

export type Restarter = ReturnType<typeof createRestarter>;
