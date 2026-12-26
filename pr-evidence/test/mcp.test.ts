import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clear, describe as describeItems, hide, list, upload } from "../mcp/index.js";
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

  it("sends a file over 8 MB in parts, then names the upload", async () => {
    const path = join(dir, "flow.mp4");
    const bytes = Buffer.alloc(8 * 1024 * 1024 + 3, 1);
    writeFileSync(path, bytes);
    const { api, calls } = fakeApi((method, path) => (path.endsWith("/parts") ? { upload: "u1", size: 0 } : method === "POST" ? item("flow.mp4", null) : {}));
    await upload.run({ node_id: "n1", path }, api);
    expect(calls.map(({ method, path, body }) => [method, path, (body as { upload?: string } | undefined)?.upload])).toEqual([
      ["GET", "/nodes/n1", undefined],
      ["POST", "/ext/pr-evidence/nodes/n1/parts", undefined],
      ["POST", "/ext/pr-evidence/nodes/n1/parts", "u1"],
      ["POST", "/ext/pr-evidence/nodes/n1/items", "u1"],
    ]);
    const sent = Buffer.concat(calls.slice(1, 3).map(({ body }) => Buffer.from((body as { data: string }).data, "base64")));
    expect(sent.equals(bytes)).toBe(true);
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
    expect(describeItems([{ ...item("d.png", null, "Old"), hidden: true }])).toBe("- d.png (Old) [hidden]: not reviewed");
    expect(describeItems([])).toBe("No evidence yet.");
  });
});

describe("pr_evidence_hide", () => {
  it("hides by prefix", async () => {
    const { api, calls } = fakeApi(() => ({ hidden: 1 }));
    expect(await hide.run({ node_id: "n1", prefix: "prototype-" }, api)).toBe("Hid 1 file.");
    expect(calls).toEqual([{ method: "POST", path: "/ext/pr-evidence/nodes/n1/hide", body: { prefix: "prototype-" } }]);
  });
});

describe("pr_evidence_clear", () => {
  it("clears all, or by prefix", async () => {
    const { api, calls } = fakeApi(() => ({ removed: 2 }));
    expect(await clear.run({ node_id: "n1" }, api)).toBe("Removed 2 files.");
    await clear.run({ node_id: "n1", prefix: "build-" }, api);
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual(["DELETE /ext/pr-evidence/nodes/n1/items", "DELETE /ext/pr-evidence/nodes/n1/items?prefix=build-"]);
  });
});

describe("reviewText", () => {
  it("leaves hidden files out", () => {
    const approved = { status: "approved" as const, comment: "", at: "" };
    expect(reviewText([{ ...item("old.png", approved), hidden: true }, item("a.png", approved)])).toBe("Evidence review:\n- **a.png**: approved");
  });

  it("has a line per reviewed file, and counts the rest", () => {
    const text = reviewText([item("a.png", { status: "approved", comment: "", at: "" }), item("b.png", { status: "rejected", comment: "Too dark", at: "" }), item("c.png", null)]);
    expect(text).toBe(["Evidence review:", "- **a.png**: approved", "- **b.png**: rejected. Too dark", "- 1 not reviewed"].join("\n"));
  });
});
