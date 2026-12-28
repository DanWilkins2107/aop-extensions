// The experiments that nodes have joined and which side each node is on, in one `experiments.json`, so
// they outlive a restart of AOP. Only the server process writes here, one synchronous call at a time.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Definition, Side } from "../shared/experiments.js";
import { aopHome } from "./config.js";

export interface StoredExperiment extends Pick<Definition, "name" | "variants"> {
  /** When its first node joined. */
  started_at: string;
  /** Each node's side, by node ID, in the order they joined. */
  sides: Record<string, Side>;
}

/** Whether `definition` is still this experiment. With other variants it's a new one, as its evidence is about something else. */
export const isSame = (stored: StoredExperiment, definition: Definition): boolean =>
  stored.name === definition.name && isDeepStrictEqual(stored.variants, definition.variants);

export function createStore(root: string = join(aopHome(), "ext-data", "ab-testing"), random: () => number = Math.random) {
  const file = join(root, "experiments.json");

  /** Oldest first. */
  const all = (): StoredExperiment[] => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as StoredExperiment[]) : []);
  const save = (experiments: StoredExperiment[]): void => {
    mkdirSync(root, { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(experiments, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };

  /** Random within each pair of nodes, so the sides stay level. */
  function nextSide(taken: readonly Side[]): Side {
    if (taken.length % 2 === 1) return taken.at(-1) === "a" ? "b" : "a";
    return random() < 0.5 ? "a" : "b";
  }

  return {
    all,
    /** The experiments `node` is in. It keeps its sides for good, even once one is out of the config. */
    of: (node: string): StoredExperiment[] => all().filter(({ sides }) => sides[node] !== undefined),
    /** Puts `node` on a side of each experiment it isn't in yet, chosen separately for each. */
    join(definitions: readonly Definition[], node: string, now: number): void {
      const experiments = all();
      for (const definition of definitions) {
        if (experiments.some(({ name, sides }) => name === definition.name && sides[node] !== undefined)) continue;
        let experiment = experiments.find((one) => isSame(one, definition));
        if (experiment === undefined) {
          const { name, variants } = definition;
          experiment = { name, variants, started_at: new Date(now).toISOString(), sides: {} };
          experiments.push(experiment);
        }
        experiment.sides[node] = nextSide(Object.values(experiment.sides));
      }
      save(experiments);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
