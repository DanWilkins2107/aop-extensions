// Whether it's on, and what this extension added to Tailscale's own config, in one `state.json`, so
// both outlive a restart of AOP. Only the server process writes here.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aopHome } from "./config.js";

/** One `tailscale serve` entry: `https://<name>:<httpsPort>/`, forwarded to `target`. */
export interface Published {
  /** The machine's Tailscale name when it was added, which the entry is kept under. */
  name: string;
  httpsPort: number;
  target: string;
}

export interface Saved {
  on: boolean;
  /** Written before the entry is added, so a crash can't leave one that turning off would miss. */
  published: Published | null;
}

export function createStore(root: string = join(aopHome(), "ext-data", "tailscale")) {
  const file = join(root, "state.json");
  return {
    get(): Saved {
      if (!existsSync(file)) return { on: false, published: null };
      return JSON.parse(readFileSync(file, "utf8")) as Saved;
    },
    set(saved: Saved): void {
      mkdirSync(root, { recursive: true });
      writeFileSync(`${file}.tmp`, `${JSON.stringify(saved, null, 2)}\n`);
      renameSync(`${file}.tmp`, file);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
