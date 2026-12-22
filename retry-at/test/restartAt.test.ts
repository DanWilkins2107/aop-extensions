import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Aop, ownServer } from "../server/aop.js";
import { createRestarter } from "../server/restarter.js";
import { routes } from "../server/routes.js";
import { createStore, type Store } from "../server/store.js";

const NOW = Date.parse("2026-12-20T01:00:00Z");
const ORIGIN = "http://localhost:4317";

let root: string;
let store: Store;
let clock: number;
let limit: number | null;
let failed: string[];
let retried: string[];
let warnings: string[];
const now = () => clock;

const fakeAop = (): Aop => ({
  limit: async () => limit,
  setLimit: async (_base, next) => void (limit = next),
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
  limit = 3;
  failed = [];
  retried = [];
  warnings = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("routes", () => {
  let app: Hono;
  beforeEach(() => {
    app = new Hono();
    for (const route of routes(store, restarterFor(), now)) app.on(route.method, route.path, (c) => route.handler(c));
  });
  const call = (method: string, body?: unknown) =>
    app.request(`${ORIGIN}/restart`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  it("pauses the agents until the time, and cancelling puts the limit back", async () => {
    expect(await (await call("GET")).json()).toBeNull();

    const set = await call("PUT", { at: "2026-12-20T03:00:00+00:00" });
    expect(await set.json()).toEqual({ at: "2026-12-20T03:00:00.000Z" });
    expect(limit).toBe(0);
    expect(store.get()).toEqual({ at: "2026-12-20T03:00:00.000Z", origin: ORIGIN, limitBefore: 3 });

    // Moving it keeps the limit from before the pause.
    await call("PUT", { at: "2026-12-20T04:00:00Z" });
    expect(store.get()?.limitBefore).toBe(3);

    expect(await (await call("DELETE")).json()).toEqual({ removed: true });
    expect(limit).toBe(3);
    expect(await (await call("GET")).json()).toBeNull();
  });

  it("refuses a time that isn't one, or is past", async () => {
    expect((await call("PUT", { at: "soon" })).status).toBe(400);
    const past = await call("PUT", { at: "2026-12-20T00:00:00Z" });
    expect(past.status).toBe(400);
    expect((await past.json()).error.message).toBe("Pick a time in the future");
    expect(store.get()).toBeNull();
    expect(limit).toBe(3);
  });
});

describe("restarter", () => {
  it("at the time, puts the limit back and retries every failed node, once", async () => {
    const restarter = restarterFor();
    await restarter.schedule("2026-12-20T03:00:00.000Z", ORIGIN);
    failed = ["a", "moved", "b"];

    await restarter.tick();
    expect(limit).toBe(0);
    expect(retried).toEqual([]);

    clock = Date.parse("2026-12-20T03:00:00Z");
    await restarter.tick();
    await restarter.tick();
    expect(limit).toBe(3);
    expect(retried).toEqual(["a", "b"]);
    expect(warnings).toEqual(['couldn\'t retry node moved: Can\'t retry: the node is at "implement", not failed']);
    expect(store.get()).toBeNull();
  });

  it("leaves a limit someone changed during the pause", async () => {
    const restarter = restarterFor();
    await restarter.schedule("2026-12-20T03:00:00.000Z", ORIGIN);
    limit = 1;
    clock = Date.parse("2026-12-20T03:00:00Z");
    await restarter.tick();
    expect(limit).toBe(1);
  });

  it("pauses again after AOP restarts, and keeps the restart if AOP can't be reached", async () => {
    store.set({ at: "2026-12-20T03:00:00.000Z", origin: ORIGIN, limitBefore: null });
    const down = { ...fakeAop(), setLimit: async () => Promise.reject(new Error("connection refused")) };
    await restarterFor(down).tick();
    expect(warnings).toEqual(["couldn't reach AOP: connection refused"]);

    vi.useFakeTimers();
    try {
      const restarter = restarterFor();
      restarter.arm();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(limit).toBe(0);
      restarter.stop();
    } finally {
      vi.useRealTimers();
    }
    expect(store.get()?.limitBefore).toBeNull();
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
