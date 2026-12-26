// The agents' tools: upload a file of evidence to a node, read back the reviewer's verdicts, hide it, and clear it.

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import type { McpExtension, ToolDefinition } from "@aop/mcp";
import { z } from "zod";
import { BASE, type HideRequest, type Item, MAX_BYTES, mb, PART_BYTES, type PartRequest, type PartResponse, typeOf, type UploadRequest } from "../shared/evidence.js";

const items = (node: string) => `${BASE}/nodes/${encodeURIComponent(node)}/items`;
const parts = (node: string) => `${BASE}/nodes/${encodeURIComponent(node)}/parts`;

/** The file's bytes, `PART_BYTES` at a time, as base64. */
function* chunks(path: string, size: number): Generator<string> {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(Math.min(PART_BYTES, size));
    for (let at = 0; at < size; ) {
      const read = readSync(fd, buffer, 0, buffer.length, at);
      if (read === 0) break;
      yield buffer.subarray(0, read).toString("base64");
      at += read;
    }
  } finally {
    closeSync(fd);
  }
}

/** One line per item: its name, caption and verdict, and whether it's hidden. */
export function describe(list: Item[]): string {
  if (list.length === 0) return "No evidence yet.";
  return list
    .map((item) => {
      const verdict = item.verdict === null ? "not reviewed" : `${item.verdict.status}${item.verdict.comment ? `: ${item.verdict.comment}` : ""}`;
      return `- ${item.name}${item.caption ? ` (${item.caption})` : ""}${item.hidden ? " [hidden]" : ""}: ${verdict}`;
    })
    .join("\n");
}

/** Types `run`'s arguments from `input`. */
const define = <Shape extends z.ZodRawShape>(tool: ToolDefinition<Shape>): ToolDefinition<Shape> => tool;

const nodeId = z.string().min(1).describe("The node the evidence is for. Your own node's ID is in your prompt.");

export const upload = define({
  name: "pr_evidence_upload",
  description: [
    "Upload one file of evidence to a node, for a human to review there: a screenshot, a screen recording, or a",
    "prototype as a self-contained HTML page. Takes png, jpg, gif, webp, svg or html up to 10 MB, and mp4 or webm up to 50 MB.",
    "Uploading a file of the same name again replaces it, clears its verdict, and shows it if it was hidden.",
  ].join(" "),
  input: {
    node_id: nodeId,
    path: z.string().min(1).describe("The file's absolute path. Its name is what the reviewer sees, so make it say what it shows."),
    caption: z.string().optional().describe("One line on what it shows, or what to look at."),
  },
  writes: true,
  async run({ node_id, path, caption }, api) {
    if (!isAbsolute(path)) throw new Error(`${path} must be an absolute path`);
    const name = basename(path);
    const type = typeOf(name);
    if (type === null) throw new Error(`${name} isn't a type taken: png, jpg, gif, webp, svg, mp4, webm or html`);
    const size = statSync(path).size;
    if (size > MAX_BYTES[type.kind]) throw new Error(`${name} is ${size} bytes, over the ${mb(MAX_BYTES[type.kind])} limit`);
    // Checks the node is there before sending the file.
    await api.json("GET", `/nodes/${encodeURIComponent(node_id)}`);
    const extra = caption !== undefined ? { caption } : {};
    let body: UploadRequest;
    if (size <= PART_BYTES) {
      body = { name, data: [...chunks(path, size)].join(""), ...extra };
    } else {
      // Too big for one request: send it in parts, then name the upload they make.
      let upload: string | undefined;
      for (const data of chunks(path, size)) {
        const part: PartRequest = { data, ...(upload !== undefined ? { upload } : {}) };
        upload = (await api.json<PartResponse>("POST", parts(node_id), part)).upload;
      }
      body = { name, upload: upload!, ...extra };
    }
    const item = await api.json<Item>("POST", items(node_id), body);
    return `Uploaded ${item.name}. The reviewer sees it on the node's page.`;
  },
});

export const list = define({
  name: "pr_evidence_list",
  description: "List a node's evidence, with each file's verdict (approved or rejected) and the reviewer's comment. Hidden files are listed too, marked [hidden].",
  input: { node_id: nodeId },
  annotations: { readOnlyHint: true },
  async run({ node_id }, api) {
    return describe(await api.json<Item[]>("GET", items(node_id)));
  },
});

export const hide = define({
  name: "pr_evidence_hide",
  description: [
    "Hide a node's evidence whose names start with a prefix, so the reviewer isn't shown it again.",
    "The files, verdicts and comments stay, and pr_evidence_list still lists them. Uploading a file of the same name shows it again.",
  ].join(" "),
  input: {
    node_id: nodeId,
    prefix: z.string().min(1).describe("Hide only files whose names start with this, such as `prototype-`."),
  },
  writes: true,
  async run({ node_id, prefix }, api) {
    const body: HideRequest = { prefix };
    const { hidden } = await api.json<{ hidden: number }>("POST", `${BASE}/nodes/${encodeURIComponent(node_id)}/hide`, body);
    return `Hid ${hidden} file${hidden === 1 ? "" : "s"}.`;
  },
});

export const clear = define({
  name: "pr_evidence_clear",
  description: "Remove a node's evidence: every file, or only those whose names start with a prefix. Their verdicts go with them.",
  input: {
    node_id: nodeId,
    prefix: z.string().optional().describe("Remove only files whose names start with this, such as `build-`. Leave it out to remove them all."),
  },
  writes: true,
  async run({ node_id, prefix }, api) {
    const query = prefix ? `?prefix=${encodeURIComponent(prefix)}` : "";
    const { removed } = await api.json<{ removed: number }>("DELETE", `${items(node_id)}${query}`);
    return `Removed ${removed} file${removed === 1 ? "" : "s"}.`;
  },
});

export default { tools: [upload, list, hide, clear] } satisfies McpExtension;
