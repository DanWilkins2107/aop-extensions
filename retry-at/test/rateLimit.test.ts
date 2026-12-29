import { describe, expect, it } from "vitest";
import { type LimitsState, restartAfterReset } from "../shared/rateLimit.js";

const NOW = Date.parse("2026-12-20T01:00:00Z");
const FIVE_HOUR = "2026-12-20T03:00:00.000Z";
const five_hour = { used: 100, resets_at: FIVE_HOUR };
const weekly = (used: number, resets_at: string | null = "2026-12-22T09:00:00.000Z") => ({ used, resets_at });
const one = (limits: LimitsState["subscriptions"][number]["limits"]) => ({ max: { weekly: 95 }, limits });
const restart = (...subscriptions: LimitsState["subscriptions"]) => restartAfterReset({ subscriptions }, NOW);

describe("restartAfterReset", () => {
  it("is a minute after the 5-hour limit resets", () => {
    expect(restart(one({ five_hour, weekly: null }))).toBe("2026-12-20T03:01:00.000Z");
    expect(restart(one({ five_hour, weekly: weekly(94) }))).toBe("2026-12-20T03:01:00.000Z");
  });

  it("waits for the weekly limit once that's at its max", () => {
    expect(restart(one({ five_hour, weekly: weekly(95) }))).toBe("2026-12-22T09:01:00.000Z");
    expect(restart(one({ five_hour: null, weekly: weekly(95) }))).toBe("2026-12-22T09:01:00.000Z");
  });

  it("is for the first subscription to reset", () => {
    expect(restart(one({ five_hour, weekly: weekly(95) }), one({ five_hour, weekly: null }))).toBe("2026-12-20T03:01:00.000Z");
    expect(restart(one(null), one({ five_hour: null, weekly: weekly(10) }), one({ five_hour, weekly: null }))).toBe("2026-12-20T03:01:00.000Z");
  });

  it("is null with no reset to come", () => {
    expect(restart()).toBeNull();
    expect(restart(one(null))).toBeNull();
    expect(restart(one({ five_hour: null, weekly: weekly(10) }))).toBeNull();
    expect(restart(one({ five_hour, weekly: weekly(95, null) }))).toBeNull();
    expect(restartAfterReset({ subscriptions: [one({ five_hour, weekly: null })] }, Date.parse(FIVE_HOUR))).toBeNull();
  });
});
