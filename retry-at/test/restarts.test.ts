import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Aop, httpAop, ownServer } from "../server/aop.js";
import { createRestarter, type Restarter } from "../server/restarter.js";
import { routes } from "../server/routes.js";
import { createStore, type Store } from "../server/store.js";

const NOW = Date.parse("2026-12-20T01:00:00Z");
const ORIGIN = "http://localhost:4317";
const THREE = "2026-12-20T03:00:00.000Z";
const FOUR = "2026-12-20T04:00:00.000Z";

let root: string;
let store: Store;
let clock: number;
let failed: string[];
let retried: string[];
let warnings: string[];
const now = () => clock;

const fakeAop = (): Aop => ({
  failed: async () => failed,
  retry: async (_base, node) => {
    if (node === "moved") throw new Error('Can\'t retry: the node is at "implement", not failed');
    retried.push(node);
  },
});

const restarterFor = (aop = fakeAop()) => createRestarter(store, { aop, now, warn: (text) => warnings.push(text) });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "restart-at-"));
  store = createStore(root);
  clock = NOW;
  failed = [];
  retried = [];
  warnings = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("routes", () => {
  let app: Hono;
  let restarter: Restarter;
  beforeEach(() => {
    app = new Hono();
    restarter = restarterFor();
    for (const route of routes(store, restarter, now)) app.on(route.method, route.path, (c) => route.handler(c));
  });
  afterEach(() => restarter.stop());
  const call = (method: string, path = "/restarts", body?: unknown) =>
    app.request(`${ORIGIN}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  const add = (at: string) => call("POST", "/restarts", { at });

  it("queues several times, soonest first, and removes one", async () => {
    expect(await (await call("GET")).json()).toEqual({ times: [] });

    await add("2026-12-20T06:00:00+02:00");
    await add("2026-12-20T03:00:00Z");
    const again = await add("2026-12-20T03:00:00Z");
    expect(await again.json()).toEqual({ times: [THREE, FOUR] });
    expect(store.get()).toEqual({ times: [THREE, FOUR], origin: ORIGIN });

    const removed = await call("DELETE", `/restarts/${encodeURIComponent(THREE)}`);
    expect(await removed.json()).toEqual({ times: [FOUR] });
    expect(await (await call("GET")).json()).toEqual({ times: [FOUR] });
  });

  it("refuses a time that isn't one, or is past", async () => {
    expect((await add("soon")).status).toBe(400);
    const past = await add("2026-12-20T00:00:00Z");
    expect(past.status).toBe(400);
    expect((await past.json()).error.message).toBe("Pick a time in the future");
    expect(store.get().times).toEqual([]);
  });

  it("retries every failed node now, leaving the queue alone", async () => {
    await add(THREE);
    failed = ["a", "moved", "b"];
    const response = await call("POST", "/restarts/now");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ times: [THREE] });
    expect(retried).toEqual(["a", "b"]);
    expect(store.get().times).toEqual([THREE]);
  });

  it("says so when it can't reach AOP to retry now", async () => {
    const down = new Hono();
    const unreachable = restarterFor({ ...fakeAop(), failed: async () => Promise.reject(new Error("connection refused")) });
    for (const route of routes(store, unreachable, now)) down.on(route.method, route.path, (c) => route.handler(c));
    const response = await down.request(`${ORIGIN}/restarts/now`, { method: "POST" });
    expect(response.status).toBe(502);
    expect((await response.json()).error.message).toBe("Couldn't list the failed nodes: connection refused");
  });
});

describe("restarter", () => {
  it("retries every failed node once at each queued time", async () => {
    store.add(THREE, ORIGIN);
    store.add(FOUR, ORIGIN);
    const restarter = restarterFor();
    failed = ["a", "moved", "b"];

    await restarter.tick();
    expect(retried).toEqual([]);

    clock = Date.parse(THREE);
    await restarter.tick();
    await restarter.tick();
    expect(retried).toEqual(["a", "b"]);
    expect(warnings).toEqual(['couldn\'t retry node moved: Can\'t retry: the node is at "implement", not failed']);
    expect(store.get().times).toEqual([FOUR]);

    failed = ["c"];
    clock = Date.parse(FOUR);
    await restarter.tick();
    expect(retried).toEqual(["a", "b", "c"]);
    expect(store.get().times).toEqual([]);
  });

  it("retries once after AOP starts for all the times missed while it was down", async () => {
    store.add(THREE, ORIGIN);
    store.add(FOUR, ORIGIN);
    clock = Date.parse(FOUR) + 1;
    failed = ["a"];
    vi.useFakeTimers();
    const restarter = restarterFor();
    try {
      restarter.arm();
      await vi.advanceTimersByTimeAsync(60_000);
    } finally {
      restarter.stop();
      vi.useRealTimers();
    }
    expect(retried).toEqual(["a"]);
    expect(store.get().times).toEqual([]);
  });

  it("keeps a due time queued while AOP can't be reached", async () => {
    store.add(THREE, ORIGIN);
    clock = Date.parse(THREE);
    await restarterFor({ ...fakeAop(), failed: async () => Promise.reject(new Error("connection refused")) }).tick();
    expect(warnings).toEqual(["couldn't reach AOP: connection refused"]);
    expect(store.get().times).toEqual([THREE]);
  });
});

describe("httpAop", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists the failed nodes of every project", async () => {
    const api = new Hono();
    api.get("/api/projects", (c) => c.json([{ id: "one" }, { id: "two" }]));
    api.get("/api/projects/one/nodes", (c) => c.json([{ id: "a", stage: "failed" }, { id: "b", stage: "implement" }]));
    api.get("/api/projects/two/nodes", (c) => c.json([{ id: "c", stage: "done" }, { id: "d", stage: "failed" }]));
    api.notFound((c) => c.json({ error: { message: "No such route" } }, 404));
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => api.request(url, init));

    expect(await httpAop.failed(ORIGIN)).toEqual(["a", "d"]);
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
