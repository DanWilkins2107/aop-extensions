// What the server and the web page agree on: how full a subscription is, and how the top bar words it.

/** Where the routes are, below AOP's `/api`. */
export const BASE = "/ext/subscriptions";

/** The two limits a plan has. */
export type LimitName = "five_hour" | "weekly";

/** A number for each limit: a percentage of it, or its weight. */
export type PerLimit = Record<LimitName, number>;

export interface LimitWindow {
  /** The percentage used, when it was read. */
  used: number;
  /** When it resets, as an ISO time. Null if the tool didn't say. */
  resets_at: string | null;
}

/** A subscription's limits as its tool last reported them. A null window is one it didn't report. */
export type Limits = Record<LimitName, LimitWindow | null> & {
  /** When they were read, as an ISO time. */
  at: string;
};

export interface SubscriptionView {
  name: string;
  max: PerLimit;
  /** Null until an agent, or Codex itself, has reported any. */
  limits: Limits | null;
  /** Why its limits couldn't be read last time, or null. */
  problem: string | null;
}

export interface State {
  /** The file the subscriptions are in. */
  path: string;
  /** What's wrong with that file, or null. */
  problem: string | null;
  /** Whether that problem holds every new agent, as there are no earlier settings to use. */
  holding: boolean;
  subscriptions: SubscriptionView[];
}

/** What the file sets for one subscription. Null is unset: the default for a max, or no limit on agents. */
export interface OwnLimits {
  max: Record<LimitName, number | null>;
  max_agents: number | null;
}

/** `subscriptions.yaml` as the page edits it. */
export interface FileView {
  path: string;
  /** Null without a file. */
  content: string | null;
  /** The maxes for subscriptions without their own. */
  defaults: PerLimit;
  /** By name. Empty if the file is wrong, as then only its text can be edited. */
  limits: Record<string, OwnLimits>;
}

/** Saves the whole file, if it still holds `base`. */
export interface SaveFileRequest {
  content: string;
  base: string | null;
}

/** Saves one subscription's limits, if the file still sets `base` for it. */
export interface SaveLimitsRequest {
  name: string;
  limits: OwnLimits;
  base: OwnLimits;
}

export const NAMES: Record<LimitName, string> = { five_hour: "5-hour", weekly: "weekly" };
export const LIMIT_NAMES = Object.keys(NAMES) as LimitName[];

/** The percentage used now, which is none once the limit has reset. */
const usedNow = ({ used, resets_at }: LimitWindow, now: number): number => (resets_at !== null && Date.parse(resets_at) <= now ? 0 : used);

/** The limits at or past their max. With several, all have to reset before there's room. */
function fullLimits(limits: Limits | null, max: PerLimit, now: number): { name: LimitName; used: number; resets_at: string | null }[] {
  return LIMIT_NAMES.flatMap((name) => {
    const window = limits?.[name] ?? null;
    const used = window === null ? 0 : usedNow(window, now);
    return used >= max[name] ? [{ name, used, resets_at: window?.resets_at ?? null }] : [];
  });
}

/** Why a subscription is full, or null if it has room. */
export function whyFull(limits: Limits | null, max: PerLimit, now: number): string | null {
  const [full] = fullLimits(limits, max, now);
  return full === undefined ? null : `${Math.round(full.used)}% of its ${NAMES[full.name]} limit is used, and its max is ${max[full.name]}%`;
}

/**
 * How much room a subscription has: the weighted average of what's left before each limit's max. 0 if
 * either is at its max. A limit nobody has reported counts as unused.
 */
export function room(limits: Limits | null, { max, weights }: { max: PerLimit; weights: PerLimit }, now: number): number {
  if (fullLimits(limits, max, now).length > 0) return 0;
  // A plan can have only one of the limits, and the other then says nothing about its room.
  const reported = LIMIT_NAMES.filter((name) => limits?.[name] && weights[name] > 0);
  const counted = reported.length > 0 ? reported : LIMIT_NAMES;
  const left = (name: LimitName) => {
    const window = limits?.[name] ?? null;
    return max[name] - (window === null ? 0 : usedNow(window, now));
  };
  const total = counted.reduce((sum, name) => sum + weights[name], 0);
  return counted.reduce((sum, name) => sum + weights[name] * left(name), 0) / total;
}

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** Such as `work 44% / 33%`: the 5-hour limit, then the weekly one. */
export function label({ name, max, limits }: SubscriptionView, now: number): string {
  const full = fullLimits(limits, max, now);
  if (full.length > 0) {
    const resets = full.map(({ resets_at }) => resets_at);
    if (resets.some((reset) => reset === null)) return `${name} full`;
    return `${name} full until ${time((resets as string[]).toSorted((a, b) => Date.parse(a) - Date.parse(b)).at(-1)!)}`;
  }
  if (limits === null) return `${name} ?`;
  return `${name} ${LIMIT_NAMES.map((limit) => (limits[limit] ? `${Math.round(usedNow(limits[limit], now))}%` : "–")).join(" / ")}`;
}

export function tooltip({ max, limits, problem }: SubscriptionView, now: number): string {
  const lines = LIMIT_NAMES.map((name) => {
    const window = limits?.[name] ?? null;
    const used = window === null ? "not known" : `${Math.round(usedNow(window, now))}% used`;
    const resets = window?.resets_at && Date.parse(window.resets_at) > now ? `, resets ${time(window.resets_at)}` : "";
    return `${NAMES[name]}: ${used}${resets}. Agents stop at ${max[name]}%`;
  });
  if (limits !== null) lines.push(`As of ${time(limits.at)}`);
  if (problem !== null) lines.push(problem);
  return lines.join("\n");
}
