import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { routes } from "../server/index.js";
import { createStore } from "../server/store.js";

const NODE = "node-1";
let root: string;
let app: Hono;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pr-evidence-"));
  app = new Hono();
  for (const route of routes(createStore(root))) app.on(route.method, route.path, (c) => route.handler(c));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, { method, headers: { "content-type": "application/json", ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

describe("routes", () => {
  it("uploads, lists, serves and judges", async () => {
    const data = Buffer.from("<h1>Hi</h1>").toString("base64");
    const created = await json("POST", `/nodes/${NODE}/items`, { name: "proto.html", data }, { "x-aop-run-id": "run-9" });
    expect(created.status).toBe(201);
    const item = await created.json();
    expect(item).toMatchObject({ name: "proto.html", kind: "html", run_id: "run-9" });

    expect(await (await json("GET", `/nodes/${NODE}/items`)).json()).toEqual([item]);

    const file = await app.request(`/nodes/${NODE}/items/${item.id}/file`);
    expect(await file.text()).toBe("<h1>Hi</h1>");
    expect(file.headers.get("content-type")).toContain("text/html");
    expect(file.headers.get("content-security-policy")).toBe("sandbox allow-scripts");

    const judged = await json("PUT", `/nodes/${NODE}/items/${item.id}/verdict`, { status: "rejected", comment: "Too dark" });
    expect((await judged.json()).verdict).toMatchObject({ status: "rejected", comment: "Too dark" });
  });

  it("serves images without a sandbox", async () => {
    const created = await (await json("POST", `/nodes/${NODE}/items`, { name: "a.png", data: "eA==" })).json();
    const file = await app.request(`/nodes/${NODE}/items/${created.id}/file`);
    expect(file.headers.get("content-type")).toBe("image/png");
    expect(file.headers.get("content-security-policy")).toBeNull();
  });

  it("uploads in parts, and clears", async () => {
    const { upload } = await (await json("POST", `/nodes/${NODE}/parts`, { data: Buffer.from("ab").toString("base64") })).json();
    expect(await (await json("POST", `/nodes/${NODE}/parts`, { upload, data: Buffer.from("cd").toString("base64") })).json()).toEqual({ upload, size: 4 });
    const created = await json("POST", `/nodes/${NODE}/items`, { name: "build-flow.mp4", upload });
    expect((await created.json()).size).toBe(4);
    await json("POST", `/nodes/${NODE}/items`, { name: "proto.png", data: "eA==" });

    expect(await (await json("DELETE", `/nodes/${NODE}/items?prefix=build-`)).json()).toEqual({ removed: 1 });
    expect(await (await json("DELETE", `/nodes/${NODE}/items`)).json()).toEqual({ removed: 1 });
    expect(await (await json("GET", `/nodes/${NODE}/items`)).json()).toEqual([]);
  });

  it("hides by prefix", async () => {
    await json("POST", `/nodes/${NODE}/items`, { name: "prototype-a.png", data: "eA==" });
    expect(await (await json("POST", `/nodes/${NODE}/hide`, { prefix: "prototype-" })).json()).toEqual({ hidden: 1 });
    expect(await (await json("GET", `/nodes/${NODE}/items`)).json()).toMatchObject([{ name: "prototype-a.png", hidden: true }]);
    expect((await json("POST", `/nodes/${NODE}/hide`, {})).status).toBe(400);
  });

  it("marks a node's evidence viewed", async () => {
    expect(await (await json("GET", `/nodes/${NODE}/viewed`)).json()).toEqual({ viewed_at: null });
    const marked = await (await json("PUT", `/nodes/${NODE}/viewed`)).json();
    expect(typeof marked.viewed_at).toBe("string");
    expect(await (await json("GET", `/nodes/${NODE}/viewed`)).json()).toEqual(marked);
  });

  it("answers refusals in AOP's error shape", async () => {
    const bad = await json("POST", `/nodes/${NODE}/items`, { name: "a.png" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { code: "bad_request", message: "Send one of data or upload, as a string" } });

    const missing = await json("PUT", `/nodes/${NODE}/items/nope/verdict`, { status: "approved" });
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe("not_found");

    const status = await json("PUT", `/nodes/${NODE}/items/nope/verdict`, { status: "maybe" });
    expect(status.status).toBe(400);
  });
});
