// Which subscription each run used, and each subscription's last known limits, in one `state.json`, so
// they outlive a restart of AOP. Only the server process writes here, one synchronous call at a time.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Limits } from "../shared/subscriptions.js";

/** How long a run is remembered, for resuming its session: well past a weekly reset. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

interface Saved {
  /** By run ID. */
  runs: Record<string, { subscription: string; at: string }>;
  /** By subscription name. */
  limits: Record<string, Limits>;
}

export function createStore(root: string = join(aopHome(), "ext-data", "subscriptions")) {
  const file = join(root, "state.json");
  const saved: Saved = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Saved) : { runs: {}, limits: {} };

  const save = (): void => {
    mkdirSync(root, { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(saved, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };

  return {
    subscriptionOf: (run: string): string | null => saved.runs[run]?.subscription ?? null,
    limitsOf: (subscription: string): Limits | null => saved.limits[subscription] ?? null,
    addRun(run: string, subscription: string, now: number): void {
      const recent = Object.entries(saved.runs).filter(([, { at }]) => now - Date.parse(at) < KEEP_MS);
      saved.runs = { ...Object.fromEntries(recent), [run]: { subscription, at: new Date(now).toISOString() } };
      save();
    },
    /** Several agents report the same limits, so an older report than the one here is ignored. */
    setLimits(subscription: string, limits: Limits): void {
      const known = saved.limits[subscription];
      if (known !== undefined && Date.parse(known.at) > Date.parse(limits.at)) return;
      saved.limits[subscription] = limits;
      save();
    },
  };
}

export type Store = ReturnType<typeof createStore>;
