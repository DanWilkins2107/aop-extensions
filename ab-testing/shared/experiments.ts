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

/** An experiment in `ab-testing.yaml`, which runs for as long as it's there. */
export interface Definition {
  name: string;
  description: string | null;
  /** The outcomes that count as a person sending work back. */
  sent_back: string[];
  variants: Record<Side, Variant>;
}

export interface Experiment extends Definition {
  /** When its first node joined, or null before then. */
  started_at: string | null;
  joined: Record<Side, number>;
}

export interface State {
  config_path: string;
  /** Why the config can't be read, or null. */
  problem: string | null;
  /** Those running now, in the config's order. */
  experiments: Experiment[];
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

export interface NodeResults {
  id: string;
  side: Side;
  /** Null once the node is deleted, as are `type` and `stage`. */
  project: string | null;
  type: string | null;
  stage: string | null;
  output_tokens: number;
  agent_ms: number;
  failed_runs: number;
  sent_back: number;
}

export interface Results {
  name: string;
  /** False once it's out of the config, or its variants there have changed. */
  running: boolean;
  variants: Record<Side, Variant>;
  started_at: string;
  sides: Record<Side, SideResults>;
  nodes: NodeResults[];
}
