import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStore, Refusal, type Store } from "../server/store.js";
import { hasNew, visible } from "../shared/evidence.js";

const NODE = "e904a1a1-d096-4c79-8bcf-787c2164840b";
const b64 = (text: string) => Buffer.from(text).toString("base64");

let root: string;
let store: Store;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pr-evidence-"));
  store = createStore(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const refusal = (run: () => unknown): Refusal => {
  try {
    run();
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("store", () => {
  it("lists nothing for a node with no evidence", () => {
    expect(store.list(NODE)).toEqual([]);
  });

  it("keeps an upload, its type and its bytes", () => {
    const item = store.upload(NODE, { name: "home.png", data: b64("png"), caption: " The home page ", runId: "run-1" });
    expect(item).toMatchObject({ name: "home.png", kind: "image", mime: "image/png", size: 3, caption: "The home page", run_id: "run-1", verdict: null });
    expect(store.list(NODE)).toEqual([item]);
    expect(store.file(NODE, item.id).bytes.toString()).toBe("png");
  });

  it("replaces a file of the same name in place, dropping its verdict and old file", () => {
    const first = store.upload(NODE, { name: "a.html", data: b64("one"), runId: null });
    store.upload(NODE, { name: "b.png", data: b64("b"), runId: null });
    store.judge(NODE, first.id, "rejected", "too busy");
    const second = store.upload(NODE, { name: "a.html", data: b64("two"), runId: null });
    expect(store.list(NODE).map((item) => item.name)).toEqual(["a.html", "b.png"]);
    expect(store.list(NODE)[0]).toMatchObject({ id: second.id, verdict: null });
    expect(store.file(NODE, second.id).bytes.toString()).toBe("two");
    // The index and the two files.
    expect(readdirSync(join(root, NODE))).toHaveLength(3);
  });

  it("sets and clears a verdict", () => {
    const item = store.upload(NODE, { name: "v.webm", data: b64("v"), runId: null });
    expect(store.judge(NODE, item.id, "approved", " nice ").verdict).toMatchObject({ status: "approved", comment: "nice" });
    expect(store.judge(NODE, item.id, null, "").verdict).toBeNull();
    expect(store.list(NODE)[0]!.verdict).toBeNull();
  });

  it("refuses names, types, sizes and IDs it can't take", () => {
    const upload = (name: string, data = b64("x"), node = NODE) => () => store.upload(node, { name, data, runId: null });
    expect(refusal(upload("notes.txt")).status).toBe(400);
    expect(refusal(upload(".hidden.png")).status).toBe(400);
    expect(refusal(upload("a.png", "")).status).toBe(400);
    expect(refusal(upload("a.png", "not base64!")).status).toBe(400);
    expect(refusal(upload("a.png", Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64"))).status).toBe(413);
    expect(refusal(upload("a.png", b64("x"), "..")).status).toBe(400);
    expect(refusal(() => store.file(NODE, "missing")).status).toBe(404);
    expect(refusal(() => store.judge(NODE, "../x", "approved", "")).status).toBe(400);
  });

  it("takes videos up to 50 MB, other files up to 10 MB", () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64");
    expect(store.upload(NODE, { name: "flow.mp4", data: big, runId: null }).size).toBe(10 * 1024 * 1024 + 1);
    expect(refusal(() => store.upload(NODE, { name: "page.html", data: big, runId: null })).status).toBe(413);
  });

  it("builds a file from parts, then drops the parts", () => {
    const { upload } = store.part(NODE, null, b64("ab"));
    expect(store.part(NODE, upload, b64("cd"))).toEqual({ upload, size: 4 });
    const item = store.upload(NODE, { name: "flow.webm", upload, runId: null });
    expect(item.size).toBe(4);
    expect(store.file(NODE, item.id).bytes.toString()).toBe("abcd");
    expect(refusal(() => store.upload(NODE, { name: "again.webm", upload, runId: null })).status).toBe(404);
    expect(refusal(() => store.part(NODE, "unknown", b64("x"))).status).toBe(404);
  });

  it("refuses parts that take a file over its limit", () => {
    const { upload } = store.part(NODE, null, Buffer.alloc(8 * 1024 * 1024).toString("base64"));
    store.part(NODE, upload, Buffer.alloc(4 * 1024 * 1024).toString("base64"));
    expect(refusal(() => store.upload(NODE, { name: "big.png", upload, runId: null })).status).toBe(413);
    expect(refusal(() => store.part(NODE, null, Buffer.alloc(8 * 1024 * 1024 + 1).toString("base64"))).status).toBe(413);
  });

  it("clears files by prefix, or all of them", () => {
    store.upload(NODE, { name: "proto.png", data: b64("p"), runId: null });
    store.upload(NODE, { name: "build-a.png", data: b64("a"), runId: null });
    store.upload(NODE, { name: "build-b.png", data: b64("b"), runId: null });
    expect(store.clear(NODE, "build-")).toBe(2);
    expect(store.list(NODE).map((item) => item.name)).toEqual(["proto.png"]);
    expect(readdirSync(join(root, NODE))).toHaveLength(2);
    store.part(NODE, null, b64("x"));
    expect(store.clear(NODE)).toBe(1);
    expect(store.list(NODE)).toEqual([]);
    expect(readdirSync(root)).toEqual([]);
    expect(store.clear(NODE)).toBe(0);
  });

  it("hides files by prefix, keeping them and their verdicts, until uploaded again", () => {
    const proto = store.upload(NODE, { name: "prototype-a.png", data: b64("a"), runId: null });
    store.upload(NODE, { name: "build-a.png", data: b64("b"), runId: null });
    const { verdict } = store.judge(NODE, proto.id, "approved", "nice");
    const names = () => visible(store.list(NODE)).map((item) => item.name);

    expect(store.hide(NODE, "prototype-")).toBe(1);
    expect(names()).toEqual(["build-a.png"]);
    expect(store.list(NODE)[0]).toEqual({ ...proto, verdict, hidden: true });
    expect(store.file(NODE, proto.id).bytes.toString()).toBe("a");
    expect(store.hide(NODE, "prototype-")).toBe(0);
    expect(refusal(() => store.hide(NODE, "")).status).toBe(400);

    store.upload(NODE, { name: "prototype-a.png", data: b64("again"), runId: null });
    expect(names()).toEqual(["prototype-a.png", "build-a.png"]);
  });

  it("doesn't count a hidden file as new", () => {
    const item = store.upload(NODE, { name: "a.png", data: b64("a"), runId: null });
    const before = new Date(Date.parse(item.uploaded_at) - 1).toISOString();
    expect(hasNew(store.list(NODE), before)).toBe(true);
    store.hide(NODE, "a");
    expect(hasNew(store.list(NODE), before)).toBe(false);
  });

  it("marks a node's evidence viewed, and counts later uploads as new", async () => {
    const old = store.upload(NODE, { name: "a.png", data: b64("a"), runId: null });
    expect(store.viewed(NODE)).toEqual({ viewed_at: null });
    expect(hasNew([old], null)).toBe(true);
    const { viewed_at } = store.markViewed(NODE);
    expect(store.viewed(NODE)).toEqual({ viewed_at });
    expect(hasNew(store.list(NODE), viewed_at)).toBe(false);
    await new Promise((done) => setTimeout(done, 2));
    store.upload(NODE, { name: "a.png", data: b64("again"), runId: null });
    expect(hasNew(store.list(NODE), viewed_at)).toBe(true);
  });

  it("takes only a path's file name", () => {
    expect(store.upload(NODE, { name: "C:\\tmp\\shots/wide.jpg", data: b64("x"), runId: null }).name).toBe("wide.jpg");
  });
});
