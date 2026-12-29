// Claude's limits, from the runs' logs: Claude Code's stream-json output reports them as an agent starts,
// and again as they change.

import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import type { Limits, LimitWindow } from "../shared/subscriptions.js";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function windowFrom(value: unknown): LimitWindow | null {
  if (!isObject(value) || typeof value["utilization"] !== "number") return null;
  const resets = value["resetsAt"];
  return { used: value["utilization"] * 100, resets_at: typeof resets === "number" ? new Date(resets * 1000).toISOString() : null };
}

/** The limits a line of output reports, or null if it reports none. */
export function limitsIn(line: string, now: number): Limits | null {
  // Most lines don't, and can be long, so they aren't worth parsing.
  if (!line.includes('"rate_limit_event"')) return null;
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  // An agent's own output can quote one, inside an event of another type.
  if (!isObject(event) || event["type"] !== "rate_limit_event" || !isObject(event["rate_limit_info"])) return null;
  const windows = event["rate_limit_info"]["unifiedWindows"];
  if (!isObject(windows)) return null;
  const [five_hour, weekly] = [windowFrom(windows["five_hour"]), windowFrom(windows["seven_day"])];
  if (five_hour === null && weekly === null) return null;
  const written = typeof event["written_at"] === "string" ? Date.parse(event["written_at"]) : NaN;
  return { at: new Date(Number.isNaN(written) ? now : written).toISOString(), five_hour, weekly };
}

/** Reads a growing log's new lines each time it's called. Throws once the log is gone. */
export function followLog(path: string): () => string[] {
  /** Always the start of a line. */
  let offset = 0;
  return () => {
    const file = openSync(path, "r");
    try {
      const size = fstatSync(file).size;
      if (size <= offset) return [];
      const buffer = Buffer.alloc(size - offset);
      const chunk = buffer.subarray(0, readSync(file, buffer, 0, buffer.length, offset));
      const end = chunk.lastIndexOf("\n") + 1;
      offset += end;
      return chunk.subarray(0, end).toString("utf8").split("\n");
    } finally {
      closeSync(file);
    }
  };
}
