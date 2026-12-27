// Decides what a run's agent starts with: its node's variant, or nothing different.

import type { Side, Variant } from "../shared/experiments.js";
import type { Aop } from "./aop.js";
import type { Store, StoredExperiment } from "./store.js";

export interface Assignment extends Variant {
  experiment: string;
  side: Side;
}

/** A node joins at its first run, so none has work on it from before it had a side. */
async function canJoin(aop: Aop, experiment: StoredExperiment, nodeId: string): Promise<boolean> {
  const [node, runs] = await Promise.all([aop.node(nodeId), aop.runs(nodeId)]);
  return (
    node !== null &&
    node.project_id === experiment.project.id &&
    node.type === experiment.type &&
    node.created_at >= experiment.started_at &&
    // Its first stage may start several runs at once.
    (runs ?? []).every((run) => run.ended_at === null)
  );
}

/** Null for a run that isn't in an experiment, which starts as usual. */
export async function assign(store: Store, aop: Aop, run: string): Promise<Assignment | null> {
  const nodeId = aop.nodeOfRun(run);
  if (nodeId === null) return null;
  if (store.sideOf(nodeId) === null) {
    const experiment = store.open();
    if (experiment === undefined || !(await canJoin(aop, experiment, nodeId))) return null;
    store.join(experiment.id, nodeId);
  }
  const found = store.sideOf(nodeId);
  return found && { experiment: found.experiment.name, side: found.side, ...found.experiment.variants[found.side] };
}
