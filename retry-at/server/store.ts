// Pending retries on disk, in one `pending.json`, so they outlive a restart of AOP.
// Only the server process writes here, one synchronous call at a time.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

/** One node's retry: when, and the AOP address to call if the server's own record is missing. */
export interface Entry {
  at: string;
  origin: string;
}

export function createStore(root: string = join(aopHome(), "ext-data", "retry-at")) {
  const file = join(root, "pending.json");

  function all(): Record<string, Entry> {
    if (!existsSync(file)) return {};
    return (JSON.parse(readFileSync(file, "utf8")) as { pending: Record<string, Entry> }).pending;
  }

  function save(pending: Record<string, Entry>): void {
    mkdirSync(root, { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify({ pending }, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  }

  return {
    all,
    get: (node: string): Entry | null => all()[node] ?? null,
    set(node: string, entry: Entry): void {
      save({ ...all(), [node]: entry });
    },
    /** Whether there was one to remove. */
    remove(node: string): boolean {
      const pending = all();
      if (!(node in pending)) return false;
      delete pending[node];
      save(pending);
      return true;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
