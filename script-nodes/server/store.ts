// Which script each node runs, on disk in one `nodes.json`, so it outlives a restart of AOP.
// Only the server process writes here, one synchronous call at a time.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NodeScript } from "../shared/scripts.js";
import { aopHome } from "./config.js";

export interface StoredNode extends NodeScript {
  /** The child created for each key the script reported, by key, until that child is over. */
  children: Record<string, string>;
}

export function createStore(root: string = join(aopHome(), "ext-data", "script-nodes")) {
  const file = join(root, "nodes.json");

  const all = (): Record<string, StoredNode> =>
    existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, StoredNode>) : {};
  const save = (nodes: Record<string, StoredNode>): void => {
    mkdirSync(root, { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(nodes, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };

  return {
    all,
    get: (node: string): StoredNode | undefined => all()[node],
    /** Sets the script `node` runs, starting afresh. Picking the one it already has changes nothing. */
    pick(node: string, script: string): void {
      const nodes = all();
      if (nodes[node]?.script === script) return;
      save({ ...nodes, [node]: { script, last_run: null, children: {} } });
    },
    /** Changes what's kept for `node`, unless it has been removed. */
    update(node: string, change: Partial<StoredNode>): void {
      const nodes = all();
      const known = nodes[node];
      if (known !== undefined) save({ ...nodes, [node]: { ...known, ...change } });
    },
    remove(node: string): void {
      const { [node]: _removed, ...rest } = all();
      save(rest);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
