import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describe as describeItems, setStart } from "../mcp/index.js";
import { secondsOf } from "../server/duration.js";
import { routes } from "../server/index.js";
import { createStore, type Store } from "../server/store.js";
import type { Item } from "../shared/evidence.js";

const NODE = "node-1";

/** An EBML element whose size fits in one byte. */
const element = (id: number[], ...body: Buffer[]) => {
  const bytes = Buffer.concat(body);
  return Buffer.concat([Buffer.from([...id, 0x80 | bytes.length]), bytes]);
};
const SEGMENT = [0x18, 0x53, 0x80, 0x67];
const INFO = [0x15, 0x49, 0xa9, 0x66];
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];

/** A webm that says it's `ms` long. */
function webm(ms: number): Buffer {
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(ms);
  return element(SEGMENT, element(INFO, element([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40])), element([0x44, 0x89], duration)));
}

/** A live recording: unknown sizes, no duration, and a last frame at 5.5 seconds. */
const liveWebm = Buffer.concat([
  Buffer.from([...SEGMENT, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
  Buffer.from([...CLUSTER, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
  element([0xe7], Buffer.from([0x13, 0x88])),
  element([0xa3], Buffer.from([0x81, 0x00, 0x00, 0x80])),
  element([0xa0], element([0xa1], Buffer.from([0x81, 0x01, 0xf4, 0x80]))),
]);

/** An mp4 that says it's `ms` long. */
function mp4(ms: number): Buffer {
  const box = (type: string, body: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length + 8);
    return Buffer.concat([size, Buffer.from(type), body]);
  };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(ms, 16);
  return Buffer.concat([box("ftyp", Buffer.from("isom")), box("moov", box("mvhd", mvhd))]);
}

let root: string;
let store: Store;
let app: Hono;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pr-evidence-"));
  store = createStore(root);
  app = new Hono();
  for (const route of routes(store)) app.on(route.method, route.path, (c) => route.handler(c));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const json = (method: string, path: string, body: unknown) =>
  app.request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const upload = (name: string, bytes: Buffer, start?: number) => json("POST", `/nodes/${NODE}/items`, { name, data: bytes.toString("base64"), start });

describe("secondsOf", () => {
  it("reads a webm's length, stored or from its last frame", () => {
    expect(secondsOf(webm(6000), "video/webm")).toBe(6);
    expect(secondsOf(liveWebm, "video/webm")).toBe(5.5);
  });

  it("reads an mp4's length", () => {
    expect(secondsOf(mp4(2500), "video/mp4")).toBe(2.5);
  });

  it("is null when the file doesn't say", () => {
    expect(secondsOf(mp4(0), "video/mp4")).toBeNull();
    for (const mime of ["video/mp4", "video/webm"]) expect(secondsOf(Buffer.from("not a video"), mime)).toBeNull();
  });
});

describe("a video's start", () => {
  it("is kept from the upload, and dropped when the file is replaced", async () => {
    expect(await (await upload("flow.webm", webm(6000), 2.5)).json()).toMatchObject({ start: 2.5 });
    expect(store.list(NODE)[0]!.start).toBe(2.5);
    await upload("flow.webm", webm(6000));
    expect(store.list(NODE)[0]).not.toHaveProperty("start");
  });

  it("changes later, keeping the file and its verdict", async () => {
    const { id } = (await (await upload("flow.mp4", mp4(6000), 1)).json()) as Item;
    const { verdict } = store.judge(NODE, id, "approved", "nice");
    const set = await json("PUT", `/nodes/${NODE}/items/${id}/start`, { start: 3 });
    expect(await set.json()).toMatchObject({ id, start: 3, verdict });
    await json("PUT", `/nodes/${NODE}/items/${id}/start`, { start: 0 });
    expect(store.list(NODE)[0]).not.toHaveProperty("start");
    expect(store.list(NODE)[0]!.verdict).toEqual(verdict);
  });

  it("is refused past the end, on other files, and when the length is unknown", async () => {
    const message = async (response: Response) => [response.status, ((await response.json()) as { error: { message: string } }).error.message];
    const long = await upload("flow.webm", webm(6000), 6);
    expect(await message(long)).toEqual([400, 'start is 6 seconds, but "flow.webm" is only 6.0 seconds long']);
    expect(await message(await upload("a.png", Buffer.from("x"), 1))).toEqual([400, '"a.png" isn\'t a video, so it can\'t have a start']);
    expect(await message(await upload("b.mp4", Buffer.from("x"), 1))).toEqual([400, 'Can\'t set a start: "b.mp4" doesn\'t say how long it is']);
    expect((await upload("flow.webm", webm(6000), -1)).status).toBe(400);
    expect(store.list(NODE)).toEqual([]);

    const { id } = (await (await upload("flow.webm", webm(6000), 2)).json()) as Item;
    expect((await json("PUT", `/nodes/${NODE}/items/${id}/start`, { start: 9 })).status).toBe(400);
    expect((await json("PUT", `/nodes/${NODE}/items/${id}/start`, {})).status).toBe(400);
    expect(store.list(NODE)[0]!.start).toBe(2);
  });

  it("drops the parts of an upload whose start is refused", () => {
    const { upload: id } = store.part(NODE, null, webm(6000).toString("base64"));
    expect(() => store.upload(NODE, { name: "flow.webm", upload: id, start: 7, runId: null })).toThrow("only 6.0 seconds long");
    expect(readdirSync(join(root, NODE, ".parts"))).toEqual([]);
  });
});

describe("pr_evidence_set_start", () => {
  const item = { id: "i1", name: "flow.webm", caption: "", verdict: null, start: 2 } as Item;
  const calls: unknown[] = [];
  const api = {
    async json<T>(method: string, path: string, body?: unknown) {
      calls.push([method, path, body]);
      return [item] as T;
    },
    text: async () => "",
    asRun: () => api,
  };

  it("finds the video by name", async () => {
    expect(await setStart.run({ node_id: "n1", name: "flow.webm", start: 4 }, api)).toBe("flow.webm now starts at 4 seconds.");
    expect(calls.at(-1)).toEqual(["PUT", "/ext/pr-evidence/nodes/n1/items/i1/start", { start: 4 }]);
    await expect(setStart.run({ node_id: "n1", name: "nope.webm", start: 4 }, api)).rejects.toThrow("no evidence called nope.webm");
  });

  it("shows in the list", () => {
    expect(describeItems([item])).toBe("- flow.webm [starts at 2s]: not reviewed");
  });
});

describe("the file route", () => {
  it("serves the part a browser asks for", async () => {
    const { id } = store.upload(NODE, { name: "a.webm", data: Buffer.from("abcdef").toString("base64"), runId: null });
    const get = async (range: string) => {
      const response = await app.request(`/nodes/${NODE}/items/${id}/file`, { headers: { range } });
      return [response.status, response.headers.get("content-range"), await response.text()];
    };
    expect(await get("bytes=1-3")).toEqual([206, "bytes 1-3/6", "bcd"]);
    expect(await get("bytes=4-")).toEqual([206, "bytes 4-5/6", "ef"]);
    expect(await get("bytes=-2")).toEqual([206, "bytes 4-5/6", "ef"]);
    expect(await get("bytes=0-99")).toEqual([206, "bytes 0-5/6", "abcdef"]);
    expect(await get("bytes=6-")).toEqual([416, "bytes */6", ""]);
    expect(await get("bytes=3-1")).toEqual([200, null, "abcdef"]);
  });
});
