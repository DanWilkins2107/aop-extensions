// Pauses every agent until a set time, then restarts the work: puts the agent limit back and
// retries every failed node, such as the ones a rate limit failed. One timer, never sleeping longer
// than a minute, so a clock change can't strand the restart for long.

import type { Aop } from "./aop.js";
import type { Store } from "./store.js";

const MAX_SLEEP_MS = 60_000;
/** After AOP starts, how soon to try pausing again, once its API is up. */
const STARTUP_RETRY_MS = 5_000;

export interface RestarterOptions {
  aop: Aop;
  now?: () => number;
  /** This process's own AOP address, preferred to the one saved with the restart. */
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
  // Whether this process has paused the agents. AOP forgets the limit when it restarts, so a
  // pending restart that outlives AOP pauses again on the first tick.
  let paused = false;

  const baseOf = (origin: string) => server() ?? origin;

  /** Puts the limit back, unless someone has changed it from the pause since. */
  async function unpause(base: string, limitBefore: number | null): Promise<void> {
    if ((await aop.limit(base)) === 0) await aop.setLimit(base, limitBefore);
    paused = false;
  }

  async function tick(): Promise<void> {
    const entry = store.get();
    if (entry === null) return;
    const base = baseOf(entry.origin);
    try {
      if (Date.parse(entry.at) > now()) {
        if (!paused) {
          await aop.setLimit(base, 0);
          paused = true;
        }
        return;
      }
      await unpause(base, entry.limitBefore);
      const failed = await aop.failed(base);
      store.clear();
      for (const node of failed) {
        try {
          await aop.retry(base, node);
        } catch (error) {
          warn(`couldn't retry node ${node}: ${messageOf(error)}`);
        }
      }
    } catch (error) {
      // Tried again on the next tick.
      warn(`couldn't reach AOP: ${messageOf(error)}`);
    }
  }

  /** Sets the timer for the next tick, replacing any. */
  function arm(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const entry = store.get();
    if (entry === null) return;
    const wait = paused ? Math.min(Math.max(Date.parse(entry.at) - now(), 0), MAX_SLEEP_MS) : STARTUP_RETRY_MS;
    timer = setTimeout(() => void tick().finally(arm), wait);
    // A pending restart mustn't keep the process alive once AOP stops.
    timer.unref();
  }

  return {
    tick,
    arm,
    /** Pauses the agents now and restarts them at `at`. Moving a pending restart keeps the limit it saved. */
    async schedule(at: string, origin: string): Promise<void> {
      const pending = store.get();
      const base = baseOf(origin);
      const limitBefore = pending !== null ? pending.limitBefore : await aop.limit(base);
      await aop.setLimit(base, 0);
      paused = true;
      store.set({ at, origin, limitBefore });
      arm();
    },
    /** Drops the pending restart and puts the limit back, retrying nothing. Whether there was one. */
    async cancel(origin: string): Promise<boolean> {
      const pending = store.get();
      if (pending === null) return false;
      await unpause(baseOf(origin), pending.limitBefore);
      store.clear();
      arm();
      return true;
    },
    stop(): void {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

export type Restarter = ReturnType<typeof createRestarter>;
