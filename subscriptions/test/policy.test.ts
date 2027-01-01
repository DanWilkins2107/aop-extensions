import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createConfig } from "../server/config.js";
import { createPolicy, type Policy } from "../server/policy.js";
import { createStore } from "../server/store.js";
import type { Limits } from "../shared/subscriptions.js";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const HOUR = 60 * 60_000;
const TWO_CLAUDES = `
subscriptions:
  - name: personal
  - name: work
    env: { CLAUDE_CONFIG_DIR: ~/.claude-work }
`;

let home: string;
let clock: number;
let random: number;
let codex: () => Promise<Limits>;
let policy: Policy;

/** As restarting AOP would. */
const restart = () => {
  policy = createPolicy({
    config: createConfig(home),
    store: createStore(join(home, "data")),
    readCodex: () => codex(),
    now: () => clock,
    random: () => random,
  });
};

let edits = 0;
const configure = (yaml: string) => {
  const file = join(home, "subscriptions.yaml");
  writeFileSync(file, yaml);
  // Two edits in one test can otherwise share a time and a size.
  edits += 1;
  utimesSync(file, NOW / 1000 + edits, NOW / 1000 + edits);
};

const logOf = (run: string) => join(home, `${run}.log`);
const start = (run: string, resumes: string | null = null, running: string[] = []) => {
  const started = policy.agents.start({ run_id: run, node_id: "n", project_id: "p", stage: "implement", log_path: logOf(run), resumes, running });
  if (started !== null) appendFileSync(logOf(run), `[aop] run ${run}\n`);
  return started;
};
const whyStopped = (run: string) => (policy.agents.pause(run) as { fail: string } | null)?.fail;
const event = (fiveHour: number, weekly: number, resets = NOW + HOUR) =>
  `${JSON.stringify({
    type: "rate_limit_event",
    rate_limit_info: {
      unifiedWindows: {
        five_hour: { utilization: fiveHour / 100, resetsAt: resets / 1000 },
        seven_day: { utilization: weekly / 100, resetsAt: (NOW + 72 * HOUR) / 1000 },
      },
    },
    written_at: new Date(clock).toISOString(),
  })}\n`;
/** Appends to a run's log, a second after the last time, as each log is read once a second at most. */
const write = (run: string, text: string) => {
  clock += 1_000;
  appendFileSync(logOf(run), text);
};
const report = (run: string, fiveHour: number, weekly: number) => write(run, event(fiveHour, weekly));
const nameOf = (started: ReturnType<typeof start>) =>
  started !== null && "env" in started && started.env?.["CLAUDE_CONFIG_DIR"] ? "work" : "personal";

/** Has one agent run on each Claude subscription, reporting these limits. */
function measured(personal: [number, number], work: [number, number]) {
  random = 0;
  expect(nameOf(start("p1"))).toBe("personal");
  random = 0.99;
  expect(nameOf(start("w1"))).toBe("work");
  report("p1", ...personal);
  report("w1", ...work);
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "subscriptions-"));
  clock = NOW;
  random = 0;
  codex = () => Promise.reject(new Error("not installed"));
  restart();
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("starting an agent", () => {
  it("leaves agents as they were without a file", () => {
    expect(start("a")).toEqual({});
    expect(policy.agents.pause("a")).toBeNull();
  });

  it("gives the chosen subscription's command and environment", () => {
    configure("subscriptions:\n  - name: work\n    command: claude --model opus\n    env: { CLAUDE_CONFIG_DIR: ~/.claude-work, FLAG: 1 }\n");
    expect(start("a")).toEqual({ command: "claude --model opus", env: { CLAUDE_CONFIG_DIR: join(homedir(), ".claude-work"), FLAG: "1" } });
  });

  it("picks each in proportion to its room, afresh each time", { timeout: 60_000 }, () => {
    configure(`max: { five_hour: 100, weekly: 100 }${TWO_CLAUDES}`);
    // 60 and 40 left, so personal gets 6 in 10.
    measured([40, 40], [50, 70]);
    const picks = Array.from({ length: 100 }, (_, i) => {
      random = i / 100;
      return nameOf(start(`r${i}`));
    });
    expect(picks.filter((name) => name === "personal")).toHaveLength(60);
  });

  it("multiplies room by size, which is 1 unless set", { timeout: 60_000 }, () => {
    configure("subscriptions:\n  - { name: personal, size: 4 }\n  - { name: work, env: { CLAUDE_CONFIG_DIR: x } }\n");
    const picks = Array.from({ length: 100 }, (_, i) => {
      random = i / 100;
      return nameOf(start(`r${i}`));
    });
    expect(picks.filter((name) => name === "personal")).toHaveLength(80);
  });

  it("skips one with either limit at its max, and holds agents when all are", () => {
    configure(TWO_CLAUDES);
    measured([10, 95], [10, 10]);
    random = 0;
    expect(nameOf(start("a"))).toBe("work");
    report("a", 96, 10);
    expect(start("b")).toBeNull();
    clock = NOW + HOUR;
    expect(nameOf(start("b"))).toBe("work");
  });

  it("holds agents while the file has never been right, then uses the last right one", () => {
    configure("subscriptions: []\n");
    expect(start("a")).toBeNull();
    expect(policy.state()).toMatchObject({ holding: true, subscriptions: [] });
    configure(TWO_CLAUDES);
    expect(start("a")).not.toBeNull();
    configure("subscriptions: [{ name: x, env: { AOP_RUN_ID: y } }]\n");
    expect(start("b")).not.toBeNull();
    expect(policy.state()).toMatchObject({ holding: false, problem: expect.stringContaining("not one of AOP's own") });
  });
});

describe("a subscription with max_agents", () => {
  it("gets no more agents than that at once, leaving the rest to the others", () => {
    configure("subscriptions:\n  - { name: personal, max_agents: 1 }\n  - { name: work, env: { CLAUDE_CONFIG_DIR: x } }\n");
    expect(nameOf(start("a"))).toBe("personal");
    expect(nameOf(start("b", null, ["a"]))).toBe("work");
    expect(nameOf(start("c", null, ["b"]))).toBe("personal");
    // Its session is on personal, so it waits for a place there.
    expect(start("d", "a", ["b", "c"])).toBeNull();
    expect(nameOf(start("d", "a", ["b"]))).toBe("personal");
  });

  it("holds new agents when it's the only one", () => {
    configure("subscriptions:\n  - { name: a, max_agents: 1 }\n");
    expect(start("a")).not.toBeNull();
    expect(start("b", null, ["a"])).toBeNull();
    expect(start("b")).not.toBeNull();
  });
});

describe("stopping an agent", () => {
  it("fails only the full subscription's agents, and those waiting to carry on there, even across a restart", () => {
    configure(TWO_CLAUDES);
    measured([50, 50], [20, 20]);
    expect(policy.agents.pause("p1")).toBeNull();
    report("p1", 95, 50);
    const full = { fail: expect.stringContaining('"personal" is full: 95% of its 5-hour limit') };
    expect(policy.agents.pause("p1")).toEqual(full);
    expect(policy.agents.pause("w1")).toBeNull();

    restart();
    expect(start("p2", "p1")).toEqual(full);
    // A retry has no session to carry on.
    random = 0;
    expect(nameOf(start("p2"))).toBe("work");
    clock = NOW + HOUR;
    random = 0.99;
    expect(nameOf(start("p2", "p1"))).toBe("personal");
  });

  it("uses each subscription's own max for each limit", () => {
    configure("max: { weekly: 80 }\nsubscriptions:\n  - { name: a, max: { five_hour: 50 } }\n");
    start("a");
    report("a", 49, 79);
    expect(policy.agents.pause("a")).toBeNull();
    report("a", 49, 80);
    expect(whyStopped("a")).toContain("80% of its weekly limit");
    report("a", 50, 10);
    expect(whyStopped("a")).toContain("50% of its 5-hour limit");
  });

  it("ignores half-written lines, and limits an agent only quotes", () => {
    configure("subscriptions:\n  - name: a\n");
    start("a");
    write("a", `${JSON.stringify({ type: "user", message: event(99, 99) })}\n`);
    const line = event(97, 10);
    write("a", line.slice(0, 40));
    expect(policy.agents.pause("a")).toBeNull();
    write("a", line.slice(40));
    expect(whyStopped("a")).toContain("97%");
  });
});

describe("a Codex subscription", () => {
  const CODEX = "subscriptions:\n  - { name: codex, tool: codex, command: codex --approve-for-me }\n";
  const settled = () => new Promise((done) => setImmediate(done));
  const limits = (used: number): Limits => ({ at: new Date(clock).toISOString(), five_hour: null, weekly: { used, resets_at: null } });

  it("reads its limits before starting an agent, and again once they're old", async () => {
    configure(CODEX);
    codex = async () => limits(20);
    expect(start("a")).toBeNull();
    await settled();
    expect(start("a")).toEqual({ command: "codex --approve-for-me", env: {} });

    codex = async () => limits(96);
    clock += 3 * 60_000;
    policy.agents.pause("a");
    await settled();
    expect(whyStopped("a")).toContain("96% of its weekly limit");
  });

  it("starts agents anyway when they can't be read, and says so", async () => {
    configure(CODEX);
    expect(start("a")).toBeNull();
    await settled();
    expect(start("a")).not.toBeNull();
    expect(policy.state().subscriptions[0]?.problem).toContain("not installed");
  });

  it("shows its limits before any agent has run, reading them again only once they're old", async () => {
    configure(CODEX);
    let reads = 0;
    codex = async () => limits((reads += 1));
    const used = () => policy.state().subscriptions[0]?.limits?.weekly?.used;
    expect(used()).toBeUndefined();
    await settled();
    expect(used()).toBe(1);
    clock += 3 * 60_000;
    used();
    used();
    await settled();
    expect(used()).toBe(2);
  });

  it("needs a command", () => {
    configure("subscriptions:\n  - { name: codex, tool: codex }\n");
    expect(start("a")).toBeNull();
    expect(policy.state().problem).toContain("needs a command");
  });
});
