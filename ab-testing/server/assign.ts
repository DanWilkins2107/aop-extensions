// Decides what a run's agent starts with: its node's side of every experiment, or nothing different.

import type { Definition, Side, Variant } from "../shared/experiments.js";
import type { Aop } from "./aop.js";
import type { Store } from "./store.js";

export interface Assignment extends Variant {
  /** The node's side in each experiment, by the experiment's name. */
  sides: Record<string, Side>;
}

/** A node joins at its first run, so none has work on it from before it had a side. Its first stage may start several runs at once. */
async function canJoin(aop: Aop, node: string): Promise<boolean> {
  const runs = await aop.runs(node);
  return runs !== null && runs.every((run) => run.ended_at === null);
}

/** Null for a run that isn't in an experiment, which starts as usual. */
export async function assign(store: Store, definitions: readonly Definition[], aop: Aop, run: string, now: number): Promise<Assignment | null> {
  const node = aop.nodeOfRun(run);
  if (node === null) return null;
  const names = new Set(store.of(node).map(({ name }) => name));
  const unjoined = definitions.filter(({ name }) => !names.has(name));
  if (unjoined.length > 0 && (await canJoin(aop, node))) store.join(unjoined, node, now);

  const assignment: Assignment = { sides: {}, env: {}, args: [] };
  for (const { name, variants, sides } of store.of(node)) {
    const side = sides[node];
    if (side === undefined) continue;
    assignment.sides[name] = side;
    Object.assign(assignment.env, variants[side].env);
    assignment.args.push(...variants[side].args);
  }
  return Object.keys(assignment.sides).length === 0 ? null : assignment;
}
