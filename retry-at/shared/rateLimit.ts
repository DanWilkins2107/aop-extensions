// When to restart after a rate limit resets, from what the subscriptions extension reports.

/** The extension that reports the limits, and its route. */
export const LIMITS_EXTENSION = "subscriptions";
export const LIMITS_URL = `/api/ext/${LIMITS_EXTENSION}/state`;

interface LimitWindow {
  /** The percentage used. */
  used: number;
  /** When the window resets, as an ISO time. Null if it isn't known. */
  resets_at: string | null;
}

interface Subscription {
  /** The percentages its agents stop at. */
  max: { weekly: number };
  /** Null until any are known. A null window is one its plan doesn't have. */
  limits: { five_hour: LimitWindow | null; weekly: LimitWindow | null } | null;
}

/** The part of subscriptions' answer this needs. */
export interface LimitsState {
  subscriptions: Subscription[];
}

/** How long after the reset to restart. */
const MARGIN_MS = 60_000;

/** When a subscription's 5-hour limit resets, or its weekly one if that's at its max and resets later. */
function nextReset({ max, limits }: Subscription, now: number): number | null {
  const windows = [limits?.five_hour, limits?.weekly && limits.weekly.used >= max.weekly ? limits.weekly : null];
  const resets = windows.flatMap((window) => (window ? [window.resets_at === null ? NaN : Date.parse(window.resets_at)] : []));
  const reset = Math.max(...resets);
  // Without any, that's -Infinity. With one that isn't known, it's NaN.
  return reset > now ? reset : null;
}

/** A minute after the first subscription to reset does. Null if no reset is known, or they've all passed. */
export function restartAfterReset({ subscriptions }: LimitsState, now: number): string | null {
  const resets = subscriptions.map((one) => nextReset(one, now)).filter((reset) => reset !== null);
  return resets.length === 0 ? null : new Date(Math.min(...resets) + MARGIN_MS).toISOString();
}
