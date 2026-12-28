import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Aop, type AopEvent, type AopNode, type AopRun, nodeOfRun } from "../server/aop.js";
import { readConfig } from "../server/config.js";
import { routes } from "../server/routes.js";
import { createStore } from "../server/store.js";
import type { Results, State } from "../shared/experiments.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const LATER = "2026-12-27T13:00:00.000Z";
const CONFIG = "code-mode:\n  b: { env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: 1 } }\n";
const CODE_MODE = { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1" };

let home: string;
let app: Hono;
let nodes: Map<string, AopNode>;
let runs: Record<string, AopRun[]>;
let events: Record<string, AopEvent[]>;

const aop: Aop = {
  // Each run is named after its node here.
  nodeOfRun: (run) => (nodes.has(run) ? run : null),
  node: async (id) => nodes.get(id) ?? null,
  runs: async (id) => runs[id] ?? [],
  events: async (id) => events[id] ?? [],
  projects: async () => [{ id: "p", name: "Chess" }],
};

const add = (id: string, change: Partial<AopNode> = {}) =>
  nodes.set(id, { project_id: "p", type: "vibe", stage: "implement", ...change });
const run = (minutes: number, output_tokens: number | null, ending = "exited"): AopRun => ({
  started_at: LATER,
  ended_at: new Date(Date.parse(LATER) + minutes * 60_000).toISOString(),
  ending,
  output_tokens,
});

const writeConfig = (yaml: string) => writeFileSync(join(home, "ab-testing.yaml"), yaml);

const post = (path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const assigned = async (id: string) => (await post("/assign", { run_id: id })).json();
const state = async () => (await (await app.request("/state")).json()) as State;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ab-testing-"));
  nodes = new Map();
  runs = {};
  events = {};
  writeConfig(CONFIG);
  app = new Hono();
  // Always picks A first in each pair.
  const store = createStore(join(home, "data"), () => 0);
  for (const route of routes(store, () => readConfig(home), aop, () => NOW)) app.on(route.method, route.path, (c) => route.handler(c));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("readConfig", () => {
  const read = (yaml: string) => {
    writeConfig(yaml);
    return readConfig(home);
  };

  it("reads each variant, with nothing different by default", () => {
    const { problem, definitions } = read("skill:\n  description: New skill\n  b: { args: [--plugin-dir, ~/skills/new] }\n");
    expect(problem).toBeNull();
    expect(definitions).toEqual([
      {
        name: "skill",
        description: "New skill",
        sent_back: ["further_changes"],
        variants: { a: { env: {}, args: [] }, b: { env: {}, args: ["--plugin-dir", join(homedir(), "skills", "new")] } },
      },
    ]);
  });

  it("says what's wrong, rather than throwing", () => {
    expect(readConfig(join(home, "none")).problem).toBe("The file doesn't exist yet");
    expect(read("same: {}").problem).toMatch(/a and b are the same/);
    expect(read("run-id: { b: { env: { AOP_RUN_ID: x } } }").problem).toMatch(/AOP's own/);
    expect(read("typo: { c: {} }").problem).toMatch(/typo/);
    expect(read("broken: [").problem).not.toBeNull();
  });
});

describe("nodeOfRun", () => {
  const RUN = "675823d3-803b-4039-8a04-e5eb4352de72";
  const NODE = "ec454a0e-2f69-4aec-874f-c7f9d0052b51";

  it("reads the node from the log's first line", () => {
    mkdirSync(join(home, "logs"));
    writeFileSync(join(home, "logs", `${RUN}.log`), `[aop] run ${RUN} on node ${NODE}, stage implement, at ${LATER}\n[aop] claude\n`);
    expect(nodeOfRun(RUN, home)).toBe(NODE);
    expect(nodeOfRun(NODE, home)).toBeNull();
    expect(nodeOfRun(`../logs/${RUN}`, home)).toBeNull();
  });
});

describe("joining", () => {
  it("splits every new node evenly, without being started, and keeps each on its side", async () => {
    expect((await state()).experiments).toMatchObject([{ name: "code-mode", started_at: null, joined: { a: 0, b: 0 } }]);
    for (const id of ["n1", "n2", "n4"]) add(id);
    add("n3", { type: "dev", project_id: "q" });
    expect(await assigned("n1")).toEqual({ sides: { "code-mode": "a" }, env: {}, args: [] });
    expect(await assigned("n2")).toEqual({ sides: { "code-mode": "b" }, env: CODE_MODE, args: [] });
    expect(await assigned("n3")).toMatchObject({ sides: { "code-mode": "a" } });
    expect(await assigned("n4")).toMatchObject({ sides: { "code-mode": "b" } });

    runs["n2"] = [run(1, 1)];
    expect(await assigned("n2")).toMatchObject({ env: CODE_MODE });
    expect((await state()).experiments).toMatchObject([{ started_at: new Date(NOW).toISOString(), joined: { a: 2, b: 2 } }]);
  });

  it("leaves out nodes already worked on, and runs AOP didn't start", async () => {
    add("begun");
    runs["begun"] = [run(1, 1)];
    for (const id of ["begun", "steered"]) expect(await assigned(id)).toBeNull();
    expect((await state()).experiments[0]?.joined).toEqual({ a: 0, b: 0 });
  });

  it("runs every experiment at once, combining a node's sides", async () => {
    writeConfig(`${CONFIG}model:\n  a: { args: [--model, opus] }\n  b: { args: [--model, sonnet], env: { FAST: 1 } }\n`);
    add("n1");
    add("n2");
    expect(await assigned("n1")).toEqual({ sides: { "code-mode": "a", model: "a" }, env: {}, args: ["--model", "opus"] });
    expect(await assigned("n2")).toEqual({
      sides: { "code-mode": "b", model: "b" },
      env: { ...CODE_MODE, FAST: "1" },
      args: ["--model", "sonnet"],
    });
  });

  it("starts afresh when the variants change, and carries on when they're put back", async () => {
    for (const id of ["n1", "n2", "n3", "n4"]) add(id);
    await assigned("n1");
    writeConfig("code-mode: { b: { args: [--verbose] } }");
    expect((await state()).experiments).toMatchObject([{ started_at: null }]);
    expect(await assigned("n1")).toEqual({ sides: { "code-mode": "a" }, env: {}, args: [] });
    await assigned("n2");
    expect(await assigned("n3")).toMatchObject({ args: ["--verbose"] });

    writeConfig("{}");
    expect(await assigned("n4")).toBeNull();
    expect(await assigned("n3")).toMatchObject({ args: ["--verbose"] });
    expect((await state()).experiments).toEqual([]);

    writeConfig(`${CONFIG}  description: Reworded\n`);
    expect(await assigned("n4")).toMatchObject({ env: CODE_MODE });
    expect((await state()).experiments).toMatchObject([{ joined: { a: 1, b: 1 } }]);
  });
});

describe("results", () => {
  const moved = (actor: string, outcome: string): AopEvent => ({ actor, kind: "stage_changed", data: { via: "next", outcome } });
  const results = async () => (await (await app.request("/results")).json()) as Results[];

  it("compares the sides, and lists each node", async () => {
    for (const id of ["a1", "b1", "a2", "b2", "a3", "b3"]) {
      add(id);
      await assigned(id);
    }
    add("a1", { stage: "done" });
    runs["a1"] = [run(2, 100), run(4, null, "failed")];
    add("a2", { stage: "done" });
    runs["a2"] = [run(10, 500)];
    runs["a3"] = [run(60, 9000, "timed_out")];
    events["a3"] = [moved("human", "further_changes"), moved("human", "done"), moved("agent", "further_changes")];
    add("b1", { stage: "invalidated" });
    nodes.delete("b2");

    const [found] = await results();
    expect(found).toMatchObject({ name: "code-mode", running: true, variants: { b: { env: CODE_MODE } } });
    expect(found?.sides).toEqual({
      a: {
        joined: 3,
        finished: 2,
        dropped: 0,
        output_tokens: { median: 300, mean: 300 },
        agent_ms: { median: 8 * 60_000, mean: 8 * 60_000 },
        failed_runs: 2,
        sent_back: 1,
      },
      b: { joined: 3, finished: 0, dropped: 2, output_tokens: null, agent_ms: null, failed_runs: 0, sent_back: 0 },
    });
    expect(found?.nodes).toHaveLength(6);
    expect(found?.nodes[0]).toEqual({
      id: "a1",
      side: "a",
      project: "Chess",
      type: "vibe",
      stage: "done",
      output_tokens: 100,
      agent_ms: 6 * 60_000,
      failed_runs: 1,
      sent_back: 0,
    });
    expect(found?.nodes[3]).toMatchObject({ id: "b2", project: null, type: null, stage: null });
  });

  it("keeps those of an experiment that's out of the config", async () => {
    add("n1");
    await assigned("n1");
    writeConfig("{}");
    expect(await results()).toMatchObject([{ name: "code-mode", running: false, sides: { a: { joined: 1 } } }]);
  });
});
