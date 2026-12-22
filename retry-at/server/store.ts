// The pending restart on disk, in one `restart.json`, so it outlives a restart of AOP.
// Only the server process writes here, one synchronous call at a time.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

/** The pending restart. */
export interface Entry {
  /** When agents restart, as an ISO time. */
  at: string;
  /** The AOP address to call if the server's own record is missing. */
  origin: string;
  /** The agent limit before the pause, which the restart puts back. Null is no limit. */
  limitBefore: number | null;
}

export function createStore(root: string = join(aopHome(), "ext-data", "retry-at")) {
  const file = join(root, "restart.json");

  return {
    get(): Entry | null {
      if (!existsSync(file)) return null;
      return JSON.parse(readFileSync(file, "utf8")) as Entry;
    },
    set(entry: Entry): void {
      mkdirSync(root, { recursive: true });
      writeFileSync(`${file}.tmp`, `${JSON.stringify(entry, null, 2)}\n`);
      renameSync(`${file}.tmp`, file);
    },
    clear(): void {
      rmSync(file, { force: true });
    },
  };
}

export type Store = ReturnType<typeof createStore>;
