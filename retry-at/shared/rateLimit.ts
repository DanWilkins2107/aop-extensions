// When to restart after Claude's rate limit resets, from what the claude-usage extension reports.

/** The extension that reports the limits, and its route. */
export const USAGE_EXTENSION = "claude-usage";
export const USAGE_URL = `/api/ext/${USAGE_EXTENSION}/usage`;

interface LimitWindow {
  /** The share used, from 0 to 1. */
  used: number;
  /** When the window resets, as an ISO time. */
  resetsAt: string;
}

/** The part of claude-usage's answer this needs. */
export interface Usage {
  /** Null if no recent run reported any. */
  limits: { fiveHour: LimitWindow; sevenDay: LimitWindow | null } | null;
}

/** How long after the reset to restart. */
const MARGIN_MS = 60_000;

/**
 * A minute after the 5-hour limit resets, or after the weekly one does if that's used up and resets
 * later. Null if no reset is known, or it has passed.
 */
export function restartAfterReset({ limits }: Usage, now: number): string | null {
  if (limits === null) return null;
  const { fiveHour, sevenDay } = limits;
  const resets = [Date.parse(fiveHour.resetsAt)];
  if (sevenDay !== null && sevenDay.used >= 1) resets.push(Date.parse(sevenDay.resetsAt));
  const reset = Math.max(...resets);
  return reset > now ? new Date(reset + MARGIN_MS).toISOString() : null;
}
