// Reads Claude's usage from AOP's run logs, where Claude Code's stream-json output reports the plan's
// limits as it works and the cost when it finishes. Only reads, and only what's new since last time.

import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Limits, LimitWindow, Usage } from "../shared/usage.js";

/** With no limits reported today, how many older logs to look through, newest first. */
const OLDER_LOGS = 50;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** A session's cost so far: each `result` in a session includes the ones before it. */
interface Cost {
  session: string;
  at: number;
  total: number;
}

interface Log {
  /** How many bytes have been read, always up to the end of a line. */
  offset: number;
  costs: Cost[];
}

/** AOP's state directory, as AOP itself finds it. */
function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

function parse(line: string): Json | null {
  // Most lines are neither, and can be long, so they aren't worth parsing.
  if (!line.includes('"rate_limit_event"') && !line.includes('"result"')) return null;
  try {
    const value: unknown = JSON.parse(line);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function windowFrom(value: unknown): LimitWindow | null {
  if (!isObject(value) || typeof value["utilization"] !== "number" || typeof value["resetsAt"] !== "number") return null;
  return { used: value["utilization"], resetsAt: new Date(value["resetsAt"] * 1000).toISOString() };
}

function limitsFrom(event: Json, at: number): Limits | null {
  const info = event["rate_limit_info"];
  const windows = isObject(info) ? info["unifiedWindows"] : null;
  if (!isObject(windows)) return null;
  const fiveHour = windowFrom(windows["five_hour"]);
  return fiveHour && { at: new Date(at).toISOString(), fiveHour, sevenDay: windowFrom(windows["seven_day"]) };
}

/** What the log's sessions cost since `start`, leaving out what they'd already cost by then. */
function costSince(costs: Cost[], start: number): number {
  const sessions = new Map<string, { before: number; total: number }>();
  for (const { session, at, total } of costs) {
    const entry = sessions.get(session) ?? { before: 0, total: 0 };
    if (at < start) entry.before = total;
    entry.total = total;
    sessions.set(session, entry);
  }
  return [...sessions.values()].reduce((sum, { before, total }) => sum + total - before, 0);
}

/** `read` gives the usage now. Calls made while one is running share its answer. */
export function createReader(folder: string = join(aopHome(), "logs"), now: () => number = Date.now) {
  let logs = new Map<string, Log>();
  let limits: Limits | null = null;
  let reading: Promise<Usage> | null = null;

  /** Reads the log's complete new lines. `modified` dates events that carry no time of their own. */
  async function catchUp(name: string, log: Log, size: number, modified: number): Promise<void> {
    if (size <= log.offset) return;
    const file = await open(join(folder, name), "r");
    let chunk: Buffer;
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size - log.offset), 0, size - log.offset, log.offset);
      chunk = buffer.subarray(0, bytesRead);
    } finally {
      await file.close();
    }
    const end = chunk.lastIndexOf("\n") + 1;
    log.offset += end;
    for (const line of chunk.subarray(0, end).toString("utf8").split("\n")) {
      const event = parse(line);
      if (event === null) continue;
      const written = typeof event["written_at"] === "string" ? Date.parse(event["written_at"]) : NaN;
      const at = Number.isNaN(written) ? modified : written;
      if (event["type"] === "result" && typeof event["total_cost_usd"] === "number") {
        log.costs.push({ session: String(event["session_id"]), at, total: event["total_cost_usd"] });
      } else if (event["type"] === "rate_limit_event") {
        const found = limitsFrom(event, at);
        if (found && (limits === null || at >= Date.parse(limits.at))) limits = found;
      }
    }
  }

  async function scan(): Promise<Usage> {
    const start = new Date(now()).setHours(0, 0, 0, 0);
    const names = (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".log"));
    // A log can be deleted, along with its project, at any point: skip it.
    const stats = await Promise.all(
      names.map((name) => stat(join(folder, name)).then(({ size, mtimeMs }) => ({ name, size, modified: mtimeMs }), () => null)),
    );
    const files = stats.filter((file) => file !== null).sort((a, b) => b.modified - a.modified);

    const today = new Map<string, Log>();
    for (const { name, size, modified } of files.filter((file) => file.modified >= start)) {
      const log = logs.get(name) ?? { offset: 0, costs: [] };
      today.set(name, log);
      await catchUp(name, log, size, modified).catch(() => undefined);
    }
    logs = today;
    for (const { name, size, modified } of files.filter((file) => file.modified < start).slice(0, OLDER_LOGS)) {
      if (limits !== null) break;
      await catchUp(name, { offset: 0, costs: [] }, size, modified).catch(() => undefined);
    }
    return { limits, costToday: [...logs.values()].reduce((sum, log) => sum + costSince(log.costs, start), 0) };
  }

  return {
    read(): Promise<Usage> {
      reading ??= scan().finally(() => (reading = null));
      return reading;
    },
  };
}
