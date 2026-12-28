// Compares each experiment's two sides, from what AOP recorded about their nodes.

import type { Definition, NodeResults, Results, Side, SideResults, Spread } from "../shared/experiments.js";
import type { Aop, AopEvent, AopNode, AopRun } from "./aop.js";
import { DEFAULT_SENT_BACK } from "./config.js";
import { isSame, type StoredExperiment } from "./store.js";

const DROPPED: readonly string[] = ["broken_down", "invalidated"];
const FAILED: readonly string[] = ["failed", "timed_out"];
const READ_AT_ONCE = 20;

/** What AOP recorded about a node, whichever experiments it's in. */
interface Recorded {
  /** Null once the node is deleted. */
  node: AopNode | null;
  runs: AopRun[];
  events: AopEvent[];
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

/** Reads a few nodes at a time, as an experiment that's always running can have thousands. */
async function readNodes(aop: Aop, ids: readonly string[]): Promise<Map<string, Recorded>> {
  const found = new Map<string, Recorded>();
  for (let start = 0; start < ids.length; start += READ_AT_ONCE) {
    await Promise.all(
      ids.slice(start, start + READ_AT_ONCE).map(async (id) => {
        const [node, runs, events] = await Promise.all([aop.node(id), aop.runs(id), aop.events(id)]);
        found.set(id, { node, runs: runs ?? [], events: events ?? [] });
      }),
    );
  }
  return found;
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

/** Every experiment that nodes have joined, running or not, oldest first. */
export async function readResults(aop: Aop, experiments: readonly StoredExperiment[], definitions: readonly Definition[]): Promise<Results[]> {
  const ids = [...new Set(experiments.flatMap(({ sides }) => Object.keys(sides)))];
  const [recorded, projects] = await Promise.all([readNodes(aop, ids), aop.projects()]);
  const projectNames = new Map(projects.map(({ id, name }) => [id, name]));

  return experiments.map((experiment) => {
    const { name, variants, started_at, sides } = experiment;
    const outcomes = definitions.find((one) => one.name === name)?.sent_back ?? DEFAULT_SENT_BACK;
    const nodes = Object.entries(sides).map(([id, side]): NodeResults => {
      const { node, runs, events } = recorded.get(id) ?? { node: null, runs: [], events: [] };
      return {
        id,
        side,
        project: node && (projectNames.get(node.project_id) ?? node.project_id),
        type: node?.type ?? null,
        stage: node?.stage ?? null,
        output_tokens: sum(runs.map((run) => run.output_tokens ?? 0)),
        agent_ms: sum(runs.map(lengthOf)),
        failed_runs: runs.filter((run) => FAILED.includes(run.ending)).length,
        sent_back: events.filter((event) => isSentBack(event, outcomes)).length,
      };
    });
    const on = (wanted: Side) => summarise(nodes.filter(({ side }) => side === wanted));
    const running = definitions.some((one) => isSame(experiment, one));
    return { name, running, variants, started_at, sides: { a: on("a"), b: on("b") }, nodes };
  });
}
