import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Aop, type AopEvent, type AopNode, type AopRun, nodeOfRun } from "../server/aop.js";
import { readConfig } from "../server/config.js";
import { routes } from "../server/routes.js";
import { createStore } from "../server/store.js";
import type { State } from "../shared/experiments.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const LATER = "2026-12-27T13:00:00.000Z";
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
  nodes.set(id, { created_at: LATER, project_id: "p", type: "vibe", stage: "implement", ...change });
const run = (minutes: number, output_tokens: number | null, ending = "exited"): AopRun => ({
  started_at: LATER,
  ended_at: new Date(Date.parse(LATER) + minutes * 60_000).toISOString(),
  ending,
  output_tokens,
});

const writeConfig = (yaml: string) => writeFileSync(join(home, "ab-testing.yaml"), yaml);

const post = (path: string, body: unknown = {}) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const start = (change: object = {}) => post("/experiments", { name: "code-mode", project_id: "p", type: "vibe", limit: 4, ...change });
const assigned = async (id: string) => (await post("/assign", { run_id: id })).json();
const state = async () => (await (await app.request("/state")).json()) as State;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ab-testing-"));
  nodes = new Map();
  runs = {};
  events = {};
  writeConfig("code-mode:\n  b: { env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: 1 } }\n");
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
  it("splits new nodes evenly up to the limit, and keeps each on its side", async () => {
    expect((await start()).status).toBe(201);
    for (const id of ["n1", "n2", "n3", "n4", "n5"]) add(id);
    expect(await assigned("n1")).toEqual({ experiment: "code-mode", side: "a", env: {}, args: [] });
    expect(await assigned("n2")).toEqual({ experiment: "code-mode", side: "b", env: CODE_MODE, args: [] });
    expect(await assigned("n3")).toMatchObject({ side: "a" });
    expect(await assigned("n4")).toMatchObject({ side: "b" });
    expect(await assigned("n5")).toBeNull();

    // Later runs and types change nothing, nor does editing the config or starting another experiment.
    runs["n2"] = [run(1, 1)];
    add("n2", { type: "dev" });
    writeConfig("code-mode: { b: { args: [--verbose] } }");
    expect((await start()).status).toBe(201);
    expect(await assigned("n2")).toMatchObject({ side: "b", env: CODE_MODE, args: [] });
  });

  it("leaves out every other node", async () => {
    add("early");
    expect(await assigned("early")).toBeNull();
    await start();
    add("old", { created_at: "2026-12-27T11:00:00.000Z" });
    add("elsewhere", { project_id: "q" });
    add("dev", { type: "dev" });
    add("begun");
    runs["begun"] = [run(1, 1)];
    for (const id of ["old", "elsewhere", "dev", "begun", "steered"]) expect(await assigned(id)).toBeNull();
    expect((await state()).experiments[0]?.joined).toBe(0);
  });

  it("runs one experiment at a time, until it's stopped", async () => {
    await start();
    add("n1");
    add("n2");
    await assigned("n1");
    expect((await start()).status).toBe(409);

    const [first] = (await state()).experiments;
    await post(`/experiments/${first?.id}/stop`);
    expect(await assigned("n2")).toBeNull();
    expect(await assigned("n1")).toMatchObject({ side: "a" });
    expect((await start()).status).toBe(201);
    expect((await state()).experiments.map((one) => [one.joined, one.stopped_at !== null])).toEqual([
      [0, false],
      [1, true],
    ]);
  });

  it.each([{ name: "nope" }, { project_id: "nope" }, { limit: 3 }, { limit: 0 }, { type: "" }])("refuses to start with %o", async (change) => {
    expect((await start(change)).status).toBe(400);
    expect((await state()).experiments).toEqual([]);
  });
});

describe("results", () => {
  const moved = (actor: string, outcome: string): AopEvent => ({ actor, kind: "stage_changed", data: { via: "next", outcome } });

  it("compares the sides", async () => {
    await start({ limit: 6 });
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

    const [experiment] = (await state()).experiments;
    expect(await (await app.request(`/experiments/${experiment?.id}/results`)).json()).toEqual({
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
    expect((await app.request("/experiments/nope/results")).status).toBe(404);
  });
});
