// What the extension reads from AOP: its own API, and the start of a run's log.

import { closeSync, existsSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import { aopHome } from "./config.js";

/** The parts of AOP's node the extension reads. */
export interface AopNode {
  created_at: string;
  project_id: string;
  type: string;
  stage: string;
}

export interface AopRun {
  started_at: string;
  ended_at: string | null;
  ending: string;
  output_tokens: number | null;
}

export interface AopEvent {
  actor: string;
  kind: string;
  data: unknown;
}

export interface Aop {
  /** The node a run works, or null for one AOP didn't start, such as a steered session. */
  nodeOfRun(run: string): string | null;
  /** Null if there's no such node, as are `runs` and `events`. */
  node(id: string): Promise<AopNode | null>;
  runs(node: string): Promise<AopRun[] | null>;
  events(node: string): Promise<AopEvent[] | null>;
  projects(): Promise<{ id: string; name: string }[]>;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The address of the AOP server running in this process, from the record it keeps, or null until it's listening. */
function ownServer(home: string): string | null {
  const file = join(home, "server.json");
  if (!existsSync(file)) return null;
  try {
    const holder = JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown; url?: unknown };
    return holder.pid === process.pid && typeof holder.url === "string" ? holder.url : null;
  } catch {
    return null;
  }
}

/** Read from the log's first line, which AOP writes before it launches the agent. No route gives it. */
export function nodeOfRun(run: string, home: string = aopHome()): string | null {
  const file = join(home, "logs", `${run}.log`);
  if (!UUID.test(run) || !existsSync(file)) return null;
  const start = Buffer.alloc(200);
  const log = openSync(file, "r");
  try {
    readSync(log, start, 0, start.length, 0);
  } finally {
    closeSync(log);
  }
  const [, logged, node] = /^\[aop\] run (\S+) on node ([0-9a-f-]{36}),/i.exec(start.toString("utf8")) ?? [];
  return logged === run && node !== undefined ? node : null;
}

export function httpAop(home: string = aopHome()): Aop {
  /** Null for a 404. */
  async function get<T>(path: string): Promise<T | null> {
    const base = ownServer(home);
    if (base === null) throw new Error("AOP isn't listening yet");
    const response = await fetch(`${base}/api${path}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`AOP answered ${response.status}`);
    return (await response.json()) as T;
  }
  const nodePath = (id: string) => `/nodes/${encodeURIComponent(id)}`;

  return {
    nodeOfRun: (run) => nodeOfRun(run, home),
    node: (id) => get(nodePath(id)),
    runs: (id) => get(`${nodePath(id)}/runs`),
    events: (id) => get(`${nodePath(id)}/events`),
    projects: async () => (await get<{ id: string; name: string }[]>("/projects")) ?? [],
  };
}
