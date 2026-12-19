import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describe as describeItems, list, upload } from "../mcp/index.js";
import { type Item, reviewText } from "../shared/evidence.js";

const item = (name: string, verdict: Item["verdict"], caption = ""): Item => ({
  id: name,
  name,
  kind: "image",
  mime: "image/png",
  size: 1,
  caption,
  uploaded_at: "2026-12-19T00:00:00.000Z",
  run_id: null,
  verdict,
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pr-evidence-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A ToolApi that records calls and answers each with `answer`. */
function fakeApi(answer: (method: string, path: string) => unknown) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const api = {
    async json<T>(method: string, path: string, body?: unknown) {
      calls.push({ method, path, body });
      return answer(method, path) as T;
    },
    async text() {
      return "";
    },
    asRun() {
      return api;
    },
  };
  return { api, calls };
}

describe("pr_evidence_upload", () => {
  it("checks the node, then sends the file as base64", async () => {
    const path = join(dir, "home-page.png");
    writeFileSync(path, "png");
    const { api, calls } = fakeApi((method) => (method === "POST" ? item("home-page.png", null) : {}));
    const text = await upload.run({ node_id: "n1", path, caption: "Home" }, api);
    expect(text).toBe("Uploaded home-page.png. The reviewer sees it on the node's page.");
    expect(calls).toEqual([
      { method: "GET", path: "/nodes/n1", body: undefined },
      { method: "POST", path: "/ext/pr-evidence/nodes/n1/items", body: { name: "home-page.png", data: Buffer.from("png").toString("base64"), caption: "Home" } },
    ]);
  });

  it("refuses a relative path and a type it can't take, sending nothing", async () => {
    const { api, calls } = fakeApi(() => ({}));
    await expect(upload.run({ node_id: "n1", path: "shot.png" }, api)).rejects.toThrow("must be an absolute path");
    await expect(upload.run({ node_id: "n1", path: join(dir, "notes.txt") }, api)).rejects.toThrow("isn't a type taken");
    expect(calls).toEqual([]);
  });
});

describe("pr_evidence_list", () => {
  it("lists each file's verdict", async () => {
    const { api } = fakeApi(() => [
      item("a.png", { status: "approved", comment: "", at: "" }, "Wide"),
      item("b.png", { status: "rejected", comment: "Too dark", at: "" }),
      item("c.png", null),
    ]);
    expect(await list.run({ node_id: "n1" }, api)).toBe(["- a.png (Wide): approved", "- b.png: rejected: Too dark", "- c.png: not reviewed"].join("\n"));
    expect(describeItems([])).toBe("No evidence yet.");
  });
});

describe("reviewText", () => {
  it("has a line per reviewed file, and counts the rest", () => {
    const text = reviewText([item("a.png", { status: "approved", comment: "", at: "" }), item("b.png", { status: "rejected", comment: "Too dark", at: "" }), item("c.png", null)]);
    expect(text).toBe(["Evidence review:", "- **a.png**: approved", "- **b.png**: rejected. Too dark", "- 1 not reviewed"].join("\n"));
  });
});
