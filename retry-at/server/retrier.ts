// Fires each pending retry when it comes due, by calling AOP's own retry route. One timer, armed for
// the soonest, and never sleeping longer than a minute, so a clock change can't strand one for long.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aopHome, type Store } from "./store.js";

const MAX_SLEEP_MS = 60_000;

/** Retries the node through AOP's API at `base`, such as `http://localhost:4317`. */
export type Fire = (node: string, base: string) => Promise<void>;

/** The address of the AOP server running in this process, from the record it keeps, or null. */
export function ownServer(home: string = aopHome()): string | null {
  const file = join(home, "server.json");
  if (!existsSync(file)) return null;
  try {
    const holder = JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown; url?: unknown };
    return holder.pid === process.pid && typeof holder.url === "string" ? holder.url : null;
  } catch {
    return null;
  }
}

/** Posts to AOP's retry route. Refused when the node is no longer failed, which drops the retry all the same. */
export const fetchRetry: Fire = async (node, base) => {
  const response = await fetch(`${base}/api/nodes/${encodeURIComponent(node)}/retry`, { method: "POST" });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `AOP answered ${response.status}`);
  }
};

export interface RetrierOptions {
  fire?: Fire;
  now?: () => number;
  server?: () => string | null;
  warn?: (text: string) => void;
}

export function createRetrier(store: Store, options: RetrierOptions = {}) {
  const fire = options.fire ?? fetchRetry;
  const now = options.now ?? Date.now;
  const server = options.server ?? (() => ownServer());
  const warn = options.warn ?? ((text: string) => console.warn(`retry-at: ${text}`));
  let timer: NodeJS.Timeout | null = null;

  /** Fires every retry that's due, each once: it's removed before AOP is called. */
  async function tick(): Promise<void> {
    const due = Object.entries(store.all()).filter(([, entry]) => Date.parse(entry.at) <= now());
    for (const [node, entry] of due) {
      store.remove(node);
      try {
        await fire(node, server() ?? entry.origin);
      } catch (error) {
        warn(`couldn't retry node ${node}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** Sets the timer for the soonest retry, replacing any. */
  function arm(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const times = Object.values(store.all()).map((entry) => Date.parse(entry.at));
    if (times.length === 0) return;
    const wait = Math.min(Math.max(Math.min(...times) - now(), 0), MAX_SLEEP_MS);
    timer = setTimeout(() => void tick().finally(arm), wait);
    // A pending retry mustn't keep the process alive once AOP stops.
    timer.unref();
  }

  return {
    tick,
    arm,
    stop(): void {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

export type Retrier = ReturnType<typeof createRetrier>;
