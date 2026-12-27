import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Aop, AopNode, NewChild } from "../server/aop.js";
import type { ScriptConfig } from "../server/config.js";
import { routes } from "../server/routes.js";
import { createRunner } from "../server/runner.js";
import { createStore, type Store } from "../server/store.js";
import type { ScriptsState } from "../shared/scripts.js";

const MINUTE = 60_000;
const NODE = "watcher";

let root: string;
let store: Store;
let clock: number;
let nodes: Map<string, AopNode>;
let created: NewChild[];
let config: ScriptConfig;
let output: string | Error;
let inputs: unknown[];

const nodeAt = (id: string, stage: string, type = "vibe"): AopNode => ({
  id,
  project_id: "p",
  title: id,
  body: "",
  type,
  stage,
  claimed_by: null,
  blocked_by: [],
  held: false,
  invalidated_by_parent: false,
});

const aop: Aop = {
  node: async (id) => nodes.get(id) ?? null,
  project: async (id) => ({ id, name: "Chess", repo_path: "/code/chess" }),
  createChild: async (_parent, child) => {
    if (child.type === "nope") throw new Error('Unknown type "nope"');
    created.push(child);
    const id = `child-${created.length}`;
    nodes.set(id, nodeAt(id, "breakdown"));
    return id;
  },
};

const runner = () =>
  createRunner(store, {
    aop,
    config: () => config,
    run: async (_script, input) => {
      inputs.push(input);
      if (output instanceof Error) throw output;
      return output;
    },
    now: () => clock,
    warn: () => undefined,
  });

const prints = (...children: unknown[]) => {
  output = JSON.stringify({ children });
};
const move = (id: string, change: Partial<AopNode>) => nodes.set(id, { ...nodes.get(id)!, ...change });
/** Runs the script again, a full interval later. */
const runAgain = async () => {
  clock += 5 * MINUTE;
  await runner().tick();
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "script-nodes-"));
  store = createStore(root);
  clock = Date.parse("2026-12-27T01:00:00Z");
  nodes = new Map([[NODE, nodeAt(NODE, "scheduled", "script")]]);
  created = [];
  inputs = [];
  output = "";
  config = {
    path: "script-nodes.yaml",
    problem: null,
    scripts: [{ name: "check", description: null, run: "node check.mjs", every_minutes: 5, timeout_seconds: 60 }],
  };
  store.pick(NODE, "check");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("runner", () => {
  it("runs a script straight away, then once an interval, with the node and its project", async () => {
    await runner().tick();
    clock += 5 * MINUTE - 1;
    await runner().tick();
    expect(inputs).toEqual([{ id: NODE, title: NODE, description: "", project: { id: "p", name: "Chess", path: "/code/chess" } }]);
    expect(store.get(NODE)?.last_run).toMatchObject({ created: 0, error: null });
    clock += 1;
    await runner().tick();
    expect(inputs).toHaveLength(2);
  });

  it("creates each child once while it's unfinished, and again after it's done", async () => {
    prints({ key: "broken", title: "Fix main" }, { title: "Other", type: "dev", body: "Why" });
    await runner().tick();
    expect(created).toEqual([{ title: "Fix main" }, { title: "Other", type: "dev", body: "Why" }]);
    expect(store.get(NODE)?.last_run?.created).toBe(2);

    await runAgain();
    expect(created).toHaveLength(2);

    move("child-1", { stage: "done" });
    await runAgain();
    expect(created).toHaveLength(3);
  });

  it("doesn't repeat an invalidated child until the script has stopped reporting it", async () => {
    prints({ key: "broken", title: "Fix main" });
    await runner().tick();
    move("child-1", { stage: "invalidated" });
    await runAgain();
    expect(created).toHaveLength(1);

    output = "";
    await runAgain();
    prints({ key: "broken", title: "Fix main" });
    await runAgain();
    expect(created).toHaveLength(2);
  });

  it("keeps the children made before one was refused", async () => {
    prints({ key: "a", title: "A" }, { key: "b", title: "B", type: "nope" });
    await runner().tick();
    expect(store.get(NODE)?.last_run?.error).toBe('Unknown type "nope"');
    await runAgain();
    expect(created).toEqual([{ title: "A" }]);
  });

  it.each([
    ["too many children", JSON.stringify({ children: Array.from({ length: 6 }, (_, i) => ({ title: `${i}` })) }), /at most 5/],
    ["something other than JSON", "hello", /It printed: hello/],
    ["an unknown field", '{"outcome":"done"}', /doesn't fit/],
    ["nothing, by failing", new Error("It exited with 1"), /exited with 1/],
  ])("creates nothing, and says why, for a script that prints %s", async (_what, printed, why) => {
    output = printed;
    await runner().tick();
    expect(created).toEqual([]);
    expect(store.get(NODE)?.last_run?.error).toMatch(why);
  });

  it.each<[string, Partial<AopNode>]>([
    ["claimed", { claimed_by: "human" }],
    ["blocked", { blocked_by: ["x"] }],
    ["held", { held: true }],
    ["invalidated", { stage: "invalidated" }],
    ["under an invalidated parent", { invalidated_by_parent: true }],
    ["of another type", { type: "vibe" }],
  ])("leaves a node alone while it's %s", async (_what, change) => {
    move(NODE, change);
    await runner().tick();
    expect(inputs).toEqual([]);
  });

  it("creates nothing if the node was claimed while the script ran", async () => {
    const claiming = createRunner(store, {
      aop,
      config: () => config,
      run: async () => {
        move(NODE, { claimed_by: "human" });
        return '{"children":[{"title":"Late"}]}';
      },
    });
    await claiming.tick();
    expect(created).toEqual([]);
  });

  it("forgets a deleted node", async () => {
    nodes.delete(NODE);
    await runner().tick();
    expect(store.all()).toEqual({});
  });
});

describe("routes", () => {
  const pick = async (id: string, script: unknown) => {
    const app = new Hono();
    for (const route of routes(store, () => config, aop)) app.on(route.method, route.path, (c) => route.handler(c));
    return app.request(`/nodes/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ script }) });
  };

  it("picks a configured script for a script node, and clears it", async () => {
    store.remove(NODE);
    const picked = (await (await pick(NODE, "check")).json()) as ScriptsState;
    expect(picked.nodes).toEqual({ [NODE]: { script: "check", last_run: null } });
    const cleared = (await (await pick(NODE, null)).json()) as ScriptsState;
    expect(cleared.nodes).toEqual({});
  });

  it("refuses a command, an unknown script and a node of another type", async () => {
    nodes.set("work", nodeAt("work", "implement"));
    expect((await pick(NODE, "rm -rf /")).status).toBe(400);
    expect((await pick(NODE, undefined)).status).toBe(400);
    expect((await pick("work", "check")).status).toBe(400);
    expect(Object.keys(store.all())).toEqual([NODE]);
  });
});
