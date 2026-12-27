// Compares an experiment's two sides, from what AOP recorded about their nodes.

import type { Results, Side, SideResults, Spread } from "../shared/experiments.js";
import type { Aop, AopEvent, AopRun } from "./aop.js";
import type { StoredExperiment } from "./store.js";

const DROPPED: readonly string[] = ["broken_down", "invalidated"];
const FAILED: readonly string[] = ["failed", "timed_out"];

interface NodeResults {
  /** Null once the node is deleted. */
  stage: string | null;
  output_tokens: number;
  agent_ms: number;
  failed_runs: number;
  sent_back: number;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

function spread(values: readonly number[]): Spread | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  // One value, or two when there's an even number.
  const middle = sorted.slice(Math.ceil(sorted.length / 2) - 1, Math.floor(sorted.length / 2) + 1);
  return { median: sum(middle) / middle.length, mean: sum(sorted) / sorted.length };
}

const lengthOf = ({ started_at, ended_at }: AopRun): number => (ended_at === null ? 0 : Date.parse(ended_at) - Date.parse(started_at));

function isSentBack({ actor, kind, data }: AopEvent, outcomes: readonly string[]): boolean {
  if (actor !== "human" || kind !== "stage_changed" || typeof data !== "object" || data === null) return false;
  const { outcome } = data as { outcome?: unknown };
  return typeof outcome === "string" && outcomes.includes(outcome);
}

async function resultsOf(aop: Aop, id: string, outcomes: readonly string[]): Promise<NodeResults> {
  const [node, foundRuns, events] = await Promise.all([aop.node(id), aop.runs(id), aop.events(id)]);
  const runs = foundRuns ?? [];
  return {
    stage: node?.stage ?? null,
    output_tokens: sum(runs.map((run) => run.output_tokens ?? 0)),
    agent_ms: sum(runs.map(lengthOf)),
    failed_runs: runs.filter((run) => FAILED.includes(run.ending)).length,
    sent_back: (events ?? []).filter((event) => isSentBack(event, outcomes)).length,
  };
}

function summarise(nodes: readonly NodeResults[]): SideResults {
  const finished = nodes.filter((node) => node.stage === "done");
  return {
    joined: nodes.length,
    finished: finished.length,
    dropped: nodes.filter(({ stage }) => stage === null || DROPPED.includes(stage)).length,
    output_tokens: spread(finished.map((node) => node.output_tokens)),
    agent_ms: spread(finished.map((node) => node.agent_ms)),
    failed_runs: sum(nodes.map((node) => node.failed_runs)),
    sent_back: sum(nodes.map((node) => node.sent_back)),
  };
}

export async function readResults(aop: Aop, experiment: StoredExperiment): Promise<Results> {
  const side = async (wanted: Side): Promise<SideResults> => {
    const ids = Object.entries(experiment.sides).flatMap(([id, one]) => (one === wanted ? [id] : []));
    return summarise(await Promise.all(ids.map((id) => resultsOf(aop, id, experiment.sent_back))));
  };
  const [a, b] = await Promise.all([side("a"), side("b")]);
  return { a, b };
}
