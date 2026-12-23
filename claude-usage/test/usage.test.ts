import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReader } from "../server/reader.js";
import { label, tooltip, type Usage } from "../shared/usage.js";

// Local times, because "today" is the machine's day.
const at = (hour: number, minute = 0, day = 23) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(12);

const result = (session: string, cost: number, time: number) =>
  `${JSON.stringify({ type: "result", session_id: session, total_cost_usd: cost, written_at: new Date(time).toISOString() })}\n`;
const limit = (used: number, time: number) =>
  `${JSON.stringify({
    type: "rate_limit_event",
    rate_limit_info: {
      unifiedWindows: {
        five_hour: { utilization: used, resetsAt: at(14) / 1000 },
        seven_day: { utilization: 0.33, resetsAt: at(9, 0, 27) / 1000 },
      },
    },
    written_at: new Date(time).toISOString(),
  })}\n`;

describe("the reader", () => {
  let folder: string;
  beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), "claude-usage-"))));
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const touch = (name: string, modified = NOW) => utimesSync(join(folder, name), modified / 1000, modified / 1000);
  const log = (name: string, text: string, modified = NOW) => {
    writeFileSync(join(folder, name), text);
    touch(name, modified);
  };
  const append = (name: string, text: string) => {
    appendFileSync(join(folder, name), text);
    touch(name);
  };
  const reader = () => createReader(folder, () => NOW);

  it("adds up today's runs, counting a session's running total once", async () => {
    log("a.log", result("a", 1, at(9)) + result("a", 1.5, at(10)));
    log("b.log", `[aop] started\n${result("b", 2, at(11))}[aop] exited, code 0`);
    log("yesterday.log", result("c", 50, at(11, 0, 22)), at(11, 0, 22));
    expect((await reader().read()).costToday).toBeCloseTo(3.5);
  });

  it("leaves out what a session had cost before midnight", async () => {
    log("a.log", result("a", 4, at(23, 50, 22)) + result("a", 5, at(0, 10)));
    expect((await reader().read()).costToday).toBeCloseTo(1);
  });

  it("takes the latest limits across the logs", async () => {
    log("a.log", limit(0.4, at(11, 50)));
    log("b.log", limit(0.2, at(11, 10)));
    expect((await reader().read()).limits).toEqual({
      at: new Date(at(11, 50)).toISOString(),
      fiveHour: { used: 0.4, resetsAt: new Date(at(14)).toISOString() },
      sevenDay: { used: 0.33, resetsAt: new Date(at(9, 0, 27)).toISOString() },
    });
  });

  it("falls back to the newest older log's limits when no run reported any today", async () => {
    log("older.log", limit(0.1, at(8, 0, 21)), at(8, 0, 21));
    log("newer.log", limit(0.6, at(8, 0, 22)), at(8, 0, 22));
    expect((await reader().read()).limits?.fiveHour.used).toBe(0.6);
  });

  it("picks up what's appended, once its line is complete", async () => {
    log("a.log", result("a", 1, at(9)));
    const usage = reader();
    expect((await usage.read()).costToday).toBe(1);
    const next = result("a", 3, at(11));
    append("a.log", next.slice(0, 20));
    expect((await usage.read()).costToday).toBe(1);
    append("a.log", next.slice(20));
    expect((await usage.read()).costToday).toBe(3);
  });

  it("ignores events quoted in an agent's own output", async () => {
    log("a.log", `${JSON.stringify({ type: "user", message: { content: result("x", 9, at(9)) + limit(0.9, at(9)) } })}\n`);
    expect(await reader().read()).toEqual({ limits: null, costToday: 0 });
  });

  it("has nothing to report without a logs folder", async () => {
    expect(await createReader(join(folder, "none")).read()).toEqual({ limits: null, costToday: 0 });
  });
});

describe("the wording", () => {
  const usage = (reported: number, resets = at(14)): Usage => ({
    limits: {
      at: new Date(reported).toISOString(),
      fiveHour: { used: 0.44, resetsAt: new Date(resets).toISOString() },
      sevenDay: { used: 0.33, resetsAt: new Date(at(9, 0, 27)).toISOString() },
    },
    costToday: 12.4,
  });

  it("shows the 5-hour limit, its reset and the cost, with the weekly limit in the tooltip", () => {
    expect(label(usage(at(11, 55)), NOW)).toMatch(/^5h 44% · resets \S.* · est\. \$12\.40 today$/);
    expect(tooltip(usage(at(11, 55)), NOW)).toContain("Weekly limit: 33%");
  });

  it("shows how old the limits are once they're stale", () => {
    expect(label(usage(at(11, 35)), NOW)).toContain("5h 44% (25m ago)");
    expect(label(usage(at(9)), NOW)).toContain("5h 44% (3h ago)");
  });

  it("says the window has reset once its time passes", () => {
    expect(label(usage(at(9), at(11)), NOW)).toBe("5h reset · est. $12.40 today");
  });

  it("shows only the cost when no limits are known", () => {
    expect(label({ limits: null, costToday: 0 }, NOW)).toBe("est. $0.00 today");
  });
});
