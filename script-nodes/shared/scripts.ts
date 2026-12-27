// What the server and the web pages agree on.

/** Where the routes are, below AOP's root. */
export const BASE = "/api/ext/script-nodes";

/** The type a script node has. Your process file defines it, starting at `scheduled`. */
export const SCRIPT_TYPE = "script";

/** A script as the config file defines it. */
export interface Script {
  name: string;
  description: string | null;
  /** A shell command, as the user wrote it. */
  run: string;
  every_minutes: number;
  timeout_seconds: number;
}

export interface LastRun {
  started_at: string;
  ended_at: string;
  /** How many children it created. */
  created: number;
  /** Why it failed, or null if it didn't. */
  error: string | null;
}

export interface NodeScript {
  /** The name of the script the node runs. */
  script: string;
  last_run: LastRun | null;
}

export interface ScriptsState {
  config_path: string;
  /** Why the config can't be used, or null. */
  problem: string | null;
  scripts: Script[];
  /** What each node runs, by node ID. */
  nodes: Record<string, NodeScript>;
}

export interface PickRequest {
  /** Null stops the node running one. */
  script: string | null;
}
