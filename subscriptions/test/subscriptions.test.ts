import { describe, expect, it } from "vitest";
import { label, type Limits, room, type SubscriptionView, tooltip } from "../shared/subscriptions.js";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const LATER = "2026-12-29T14:00:00.000Z";
const MAX = { five_hour: 95, weekly: 95 };
const EVEN = { five_hour: 50, weekly: 50 };
const limits = (fiveHour: number | null, weekly: number | null, resets_at: string | null = LATER): Limits => ({
  at: "2026-12-29T11:59:00.000Z",
  five_hour: fiveHour === null ? null : { used: fiveHour, resets_at },
  weekly: weekly === null ? null : { used: weekly, resets_at },
});

describe("room", () => {
  it("averages what's left before each max, by weight", () => {
    expect(room(limits(45, 85), { max: MAX, weights: EVEN }, NOW)).toBe(30);
    expect(room(limits(45, 85), { max: MAX, weights: { five_hour: 25, weekly: 75 } }, NOW)).toBe(20);
  });

  it("is none once either limit is at its max, until that resets", () => {
    expect(room(limits(0, 95), { max: MAX, weights: EVEN }, NOW)).toBe(0);
    expect(room(limits(95, 95), { max: MAX, weights: EVEN }, Date.parse(LATER))).toBe(95);
  });

  it("counts only the limits reported, or all of it when none are", () => {
    expect(room(limits(null, 55), { max: MAX, weights: EVEN }, NOW)).toBe(40);
    expect(room(null, { max: MAX, weights: EVEN }, NOW)).toBe(95);
    expect(room(limits(50, null), { max: MAX, weights: { five_hour: 0, weekly: 1 } }, NOW)).toBe(95);
  });
});

describe("the wording", () => {
  const view = (read: Limits | null): SubscriptionView => ({ name: "work", max: MAX, limits: read, problem: null });

  it("shows both limits, or when a full subscription resets", () => {
    expect(label(view(limits(44, 33)), NOW)).toBe("work 44% / 33%");
    expect(label(view(limits(null, 33)), NOW)).toBe("work – / 33%");
    expect(label(view(limits(96, 33)), NOW)).toMatch(/^work full until \S/);
    expect(label(view(limits(96, 33, null)), NOW)).toBe("work full");
    expect(label(view(null), NOW)).toBe("work ?");
  });

  it("explains each limit in the tooltip", () => {
    expect(tooltip(view(limits(44, null)), NOW)).toMatch(/^5-hour: 44% used, resets .+\. Agents stop at 95%\nweekly: not known\. Agents stop at 95%\nAs of /);
  });
});
