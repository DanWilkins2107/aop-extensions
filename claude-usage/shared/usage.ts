// What the server and the web page agree on, and how the top bar words it.

/** Where the route is, below AOP's `/api`. */
export const BASE = "/ext/claude-usage";

/** One of the plan's rate limit windows, as Claude last reported it. */
export interface LimitWindow {
  /** The share used, from 0 to 1. */
  used: number;
  /** When the window resets, as an ISO time. */
  resetsAt: string;
}

export interface Limits {
  /** When Claude reported them, as an ISO time. */
  at: string;
  fiveHour: LimitWindow;
  sevenDay: LimitWindow | null;
}

export interface Usage {
  /** Null if no recent run reported any. */
  limits: Limits | null;
  /** What today's finished agent runs would cost at API prices, in US dollars. */
  costToday: number;
}

/** Limits older than this show their age. */
const STALE_MS = 10 * 60 * 1000;

const percent = (window: LimitWindow) => `${Math.round(window.used * 100)}%`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const dayAndTime = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
const hasReset = (window: LimitWindow, now: number) => Date.parse(window.resetsAt) <= now;

function age(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}

/** Such as `5h 44% · resets 14:00 · est. $12.40 today`. */
export function label({ limits, costToday }: Usage, now: number): string {
  const cost = `est. $${costToday.toFixed(2)} today`;
  if (limits === null) return cost;
  const { at, fiveHour } = limits;
  if (hasReset(fiveHour, now)) return `5h reset · ${cost}`;
  const old = now - Date.parse(at);
  const stale = old > STALE_MS ? ` (${age(old)})` : "";
  return `5h ${percent(fiveHour)}${stale} · resets ${clock(fiveHour.resetsAt)} · ${cost}`;
}

export function tooltip({ limits }: Usage, now: number): string {
  const lines: string[] = [];
  if (limits?.sevenDay) {
    const { sevenDay } = limits;
    lines.push(hasReset(sevenDay, now) ? "Weekly limit: reset" : `Weekly limit: ${percent(sevenDay)}, resets ${dayAndTime(sevenDay.resetsAt)}`);
  }
  lines.push(limits ? `Limits as of ${dayAndTime(limits.at)}, from the latest agent run` : "No recent agent run reported your limits");
  lines.push("Cost: today's finished agent runs at API prices, not what your plan bills");
  return lines.join("\n");
}
