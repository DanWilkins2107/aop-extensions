import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRetrier, ownServer } from "../server/retrier.js";
import { routes } from "../server/routes.js";
import { createStore, type Store } from "../server/store.js";

const NODE = "node-1";
const NOW = Date.parse("2026-12-20T12:00:00Z");

let root: string;
let store: Store;
let clock: number;
let fired: [string, string][];
let warnings: string[];
const now = () => clock;

const retrierFor = (fire = async (node: string, base: string) => void fired.push([node, base])) =>
  createRetrier(store, { fire, now, server: () => null, warn: (text) => warnings.push(text) });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "retry-at-"));
  store = createStore(root);
  clock = NOW;
  fired = [];
  warnings = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("routes", () => {
  let app: Hono;
  beforeEach(() => {
    app = new Hono();
    for (const route of routes(store, retrierFor(), now)) app.on(route.method, route.path, (c) => route.handler(c));
  });
  const call = (method: string, body?: unknown) =>
    app.request(`http://localhost:4317/nodes/${NODE}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  it("schedules, reads and cancels a retry", async () => {
    expect(await (await call("GET")).json()).toBeNull();

    const set = await call("PUT", { at: "2026-12-20T14:00:00+00:00" });
    expect(await set.json()).toEqual({ node_id: NODE, at: "2026-12-20T14:00:00.000Z" });
    expect(store.get(NODE)).toEqual({ at: "2026-12-20T14:00:00.000Z", origin: "http://localhost:4317" });
    expect(await (await call("GET")).json()).toEqual({ node_id: NODE, at: "2026-12-20T14:00:00.000Z" });

    expect(await (await call("DELETE")).json()).toEqual({ removed: true });
    expect(await (await call("GET")).json()).toBeNull();
  });

  it("refuses a time that isn't one, or is past", async () => {
    expect((await call("PUT", { at: "soon" })).status).toBe(400);
    const past = await call("PUT", { at: "2026-12-20T11:00:00Z" });
    expect(past.status).toBe(400);
    expect((await past.json()).error.message).toBe("Pick a time in the future");
    expect(store.get(NODE)).toBeNull();
  });
});

describe("retrier", () => {
  it("fires only what's due, once, through its saved origin", async () => {
    store.set(NODE, { at: "2026-12-20T12:30:00.000Z", origin: "http://localhost:4317" });
    store.set("node-2", { at: "2026-12-20T13:00:00.000Z", origin: "http://localhost:4317" });
    const retrier = retrierFor();

    await retrier.tick();
    expect(fired).toEqual([]);

    clock = Date.parse("2026-12-20T12:30:00Z");
    await retrier.tick();
    await retrier.tick();
    expect(fired).toEqual([[NODE, "http://localhost:4317"]]);
    expect(Object.keys(store.all())).toEqual(["node-2"]);
  });

  it("drops a retry AOP refuses, with a warning", async () => {
    store.set(NODE, { at: "2026-12-20T11:00:00.000Z", origin: "http://localhost:4317" });
    await retrierFor(async () => {
      throw new Error('Can\'t retry: the node is at "implement", not failed');
    }).tick();
    expect(store.all()).toEqual({});
    expect(warnings).toEqual([`couldn't retry node ${NODE}: Can't retry: the node is at "implement", not failed`]);
  });

  it("arms a timer that fires when due, as after a restart", async () => {
    vi.useFakeTimers();
    try {
      store.set(NODE, { at: "2026-12-20T11:00:00.000Z", origin: "http://localhost:4317" });
      const retrier = retrierFor();
      retrier.arm();
      await vi.advanceTimersByTimeAsync(0);
      expect(fired).toEqual([[NODE, "http://localhost:4317"]]);
      retrier.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ownServer", () => {
  it("reads this process's server address, and no other's", () => {
    writeFileSync(join(root, "server.json"), JSON.stringify({ pid: process.pid, url: "http://127.0.0.1:4317" }));
    expect(ownServer(root)).toBe("http://127.0.0.1:4317");
    writeFileSync(join(root, "server.json"), JSON.stringify({ pid: process.pid + 1, url: "http://127.0.0.1:4317" }));
    expect(ownServer(root)).toBeNull();
  });
});
