// The agents' tools: upload a file of evidence to a node, and read back the reviewer's verdicts.

import { readFileSync, statSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import type { McpExtension, ToolDefinition } from "@aop/mcp";
import { z } from "zod";
import { BASE, type Item, MAX_BYTES, typeOf, type UploadRequest } from "../shared/evidence.js";

const items = (node: string) => `${BASE}/nodes/${encodeURIComponent(node)}/items`;

/** One line per item: its name, caption and verdict. */
export function describe(list: Item[]): string {
  if (list.length === 0) return "No evidence yet.";
  return list
    .map((item) => {
      const verdict = item.verdict === null ? "not reviewed" : `${item.verdict.status}${item.verdict.comment ? `: ${item.verdict.comment}` : ""}`;
      return `- ${item.name}${item.caption ? ` (${item.caption})` : ""}: ${verdict}`;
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
    "prototype as a self-contained HTML page. Takes png, jpg, gif, webp, svg, mp4, webm or html, up to 10 MB.",
    "Uploading a file of the same name again replaces it and clears its verdict.",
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
    if (typeOf(name) === null) throw new Error(`${name} isn't a type taken: png, jpg, gif, webp, svg, mp4, webm or html`);
    const size = statSync(path).size;
    if (size > MAX_BYTES) throw new Error(`${name} is ${size} bytes, over the ${MAX_BYTES / (1024 * 1024)} MB limit`);
    // Checks the node is there before sending the file.
    await api.json("GET", `/nodes/${encodeURIComponent(node_id)}`);
    const body: UploadRequest = { name, data: readFileSync(path).toString("base64"), ...(caption !== undefined ? { caption } : {}) };
    const item = await api.json<Item>("POST", items(node_id), body);
    return `Uploaded ${item.name}. The reviewer sees it on the node's page.`;
  },
});

export const list = define({
  name: "pr_evidence_list",
  description: "List a node's evidence, with each file's verdict (approved or rejected) and the reviewer's comment.",
  input: { node_id: nodeId },
  annotations: { readOnlyHint: true },
  async run({ node_id }, api) {
    return describe(await api.json<Item[]>("GET", items(node_id)));
  },
});

export default { tools: [upload, list] } satisfies McpExtension;
