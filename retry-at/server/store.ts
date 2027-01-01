// The queued restarts on disk, in one `restarts.json`, so they outlive a restart of AOP.
// Only the server process writes here, one synchronous call at a time.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

export interface Queue {
  /** When failed agents restart, as ISO times in UTC, soonest first. */
  times: string[];
}

export function createStore(root: string = join(aopHome(), "ext-data", "retry-at")) {
  const file = join(root, "restarts.json");

  const get = (): Queue => {
    if (!existsSync(file)) return { times: [] };
    return JSON.parse(readFileSync(file, "utf8")) as Queue;
  };
  const set = (queue: Queue): void => {
    mkdirSync(root, { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(queue, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };

  return {
    get,
    /** Queues `at`. A time already queued stays queued once. */
    add(at: string): void {
      set({ times: [...new Set([...get().times, at])].sort() });
    },
    remove(times: readonly string[]): void {
      const queue = get();
      set({ ...queue, times: queue.times.filter((time) => !times.includes(time)) });
    },
  };
}

export type Store = ReturnType<typeof createStore>;
