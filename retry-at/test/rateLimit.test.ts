import { describe, expect, it } from "vitest";
import { restartAfterReset } from "../shared/rateLimit.js";

const NOW = Date.parse("2026-12-20T01:00:00Z");
const fiveHour = { used: 1, resetsAt: "2026-12-20T03:00:00.000Z" };
const weekly = (used: number) => ({ used, resetsAt: "2026-12-22T09:00:00.000Z" });

describe("restartAfterReset", () => {
  it("is a minute after the 5-hour limit resets", () => {
    expect(restartAfterReset({ limits: { fiveHour, sevenDay: null } }, NOW)).toBe("2026-12-20T03:01:00.000Z");
    expect(restartAfterReset({ limits: { fiveHour, sevenDay: weekly(0.9) } }, NOW)).toBe("2026-12-20T03:01:00.000Z");
  });

  it("waits for the weekly limit once that's used up", () => {
    expect(restartAfterReset({ limits: { fiveHour, sevenDay: weekly(1) } }, NOW)).toBe("2026-12-22T09:01:00.000Z");
  });

  it("is null with no reset to come", () => {
    expect(restartAfterReset({ limits: null }, NOW)).toBeNull();
    expect(restartAfterReset({ limits: { fiveHour, sevenDay: null } }, Date.parse(fiveHour.resetsAt))).toBeNull();
  });
});
