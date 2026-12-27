// What the server and the web page agree on.

/** Where the routes are below AOP's `/api`, and the page below its root. */
export const BASE = "/ext/ab-testing";

export type Side = "a" | "b";

/** What's different when Claude starts. With neither, it starts as usual. */
export interface Variant {
  env: Record<string, string>;
  /** Added after the usual command's own arguments. */
  args: string[];
}

/** An experiment in `ab-testing.yaml`, which can be started any number of times. */
export interface Definition {
  name: string;
  description: string | null;
  /** The outcomes that count as a person sending work back. */
  sent_back: string[];
  variants: Record<Side, Variant>;
}

/** An experiment that was started, with its definition as it was then. */
export interface Experiment extends Definition {
  id: string;
  project: { id: string; name: string };
  /** The type a node must have when its first agent starts. */
  type: string;
  /** How many nodes join, half on each side. */
  limit: number;
  started_at: string;
  /** Null if it wasn't stopped early. */
  stopped_at: string | null;
  joined: number;
}

/** Whether new nodes can still join. */
export const isOpen = ({ stopped_at, joined, limit }: Pick<Experiment, "stopped_at" | "joined" | "limit">): boolean =>
  stopped_at === null && joined < limit;

export interface State {
  config_path: string;
  /** Why the config can't be read, or null. */
  problem: string | null;
  definitions: Definition[];
  /** Newest first. */
  experiments: Experiment[];
}

export interface StartRequest {
  name: string;
  project_id: string;
  type: string;
  limit: number;
}

export interface Spread {
  median: number;
  mean: number;
}

export interface SideResults {
  joined: number;
  /** Nodes at `done`. */
  finished: number;
  /** Nodes that will never be: broken down, invalidated or deleted. */
  dropped: number;
  /** Per finished node, or null with none. */
  output_tokens: Spread | null;
  /** Per finished node, or null with none. */
  agent_ms: Spread | null;
  /** Runs that failed or timed out, on every node that joined. */
  failed_runs: number;
  /** Times a person sent work back, on every node that joined. */
  sent_back: number;
}

export type Results = Record<Side, SideResults>;
