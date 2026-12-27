// The experiments started so far and which side each node is on, in one `experiments.json`, so they
// outlive a restart of AOP. Only the server process writes here, one synchronous call at a time.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Definition, type Experiment, isOpen, type Side } from "../shared/experiments.js";
import { aopHome } from "./config.js";

export interface StoredExperiment extends Omit<Experiment, "joined"> {
  /** Each node's side, by node ID, in the order they joined. */
  sides: Record<string, Side>;
}

export const viewOf = ({ sides, ...experiment }: StoredExperiment): Experiment => ({ ...experiment, joined: Object.keys(sides).length });

export function createStore(root: string = join(aopHome(), "ext-data", "ab-testing"), random: () => number = Math.random) {
  const file = join(root, "experiments.json");

  /** Oldest first. */
  const all = (): StoredExperiment[] => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as StoredExperiment[]) : []);
  const save = (experiments: StoredExperiment[]): void => {
    mkdirSync(root, { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(experiments, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };
  /** The one new nodes can join, if any. */
  const open = (): StoredExperiment | undefined => all().find((experiment) => isOpen(viewOf(experiment)));

  /** Random within each pair of nodes, so the sides stay level however early it stops. */
  function nextSide(taken: readonly Side[]): Side {
    if (taken.length % 2 === 1) return taken.at(-1) === "a" ? "b" : "a";
    return random() < 0.5 ? "a" : "b";
  }

  return {
    all,
    open,
    /** The experiment `node` is in, and its side. It keeps both for good, even once the experiment has stopped. */
    sideOf(node: string): { experiment: StoredExperiment; side: Side } | null {
      for (const experiment of all()) {
        const side = experiment.sides[node];
        if (side !== undefined) return { experiment, side };
      }
      return null;
    },
    /** False if one is still open. */
    start(definition: Definition, choice: Pick<Experiment, "project" | "type" | "limit">, now: number): boolean {
      if (open() !== undefined) return false;
      const started_at = new Date(now).toISOString();
      save([...all(), { ...definition, ...choice, id: randomUUID(), started_at, stopped_at: null, sides: {} }]);
      return true;
    },
    /** Stops new nodes joining. */
    stop(id: string, now: number): void {
      const stopped_at = new Date(now).toISOString();
      save(all().map((one) => (one.id === id && isOpen(viewOf(one)) ? { ...one, stopped_at } : one)));
    },
    /** Puts `node` on a side of the experiment `id`, unless that has closed meanwhile. */
    join(id: string, node: string): void {
      const experiment = open();
      if (experiment?.id !== id || experiment.sides[node] !== undefined) return;
      const side = nextSide(Object.values(experiment.sides));
      save(all().map((one) => (one.id === id ? { ...one, sides: { ...one.sides, [node]: side } } : one)));
    },
  };
}

export type Store = ReturnType<typeof createStore>;
