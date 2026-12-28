// The agents' tools: read an improvement's proposals and what it may change, propose a file, and
// withdraw one. None writes a real file: only a human's save does, which has no tool.

import { isAbsolute, relative } from "node:path";
import type { McpExtension, ToolDefinition } from "@aop/mcp";
import { z } from "zod";
import { type Improvement, type Proposal, proposalsPath, type ProposeRequest, type WithdrawRequest } from "../shared/improvements.js";

/** Types `run`'s arguments from `input`. */
const define = <Shape extends z.ZodRawShape>(tool: ToolDefinition<Shape>): ToolDefinition<Shape> => tool;

const nodeId = z.string().min(1).describe("The improvement node. Your own node's ID is in your prompt.");

function assertAbsolute(path: string): void {
  if (!isAbsolute(path)) throw new Error(`${path} must be an absolute path`);
}

/** Where a proposal's file is in the repo, which is where a PR's worktree has it. */
function inRepo(repo: string | null, path: string): string {
  if (repo === null) return "";
  const rel = relative(repo, path).replaceAll("\\", "/");
  return rel.startsWith("../") || isAbsolute(rel) ? "; outside the repo" : `; in the repo at ${rel}`;
}

function line(repo: string | null, proposal: Proposal): string {
  const what = proposal.current === null ? "new file" : "changes the file";
  return `- ${proposal.path} (${what}, last by ${proposal.updated_by}${proposal.stale ? "; the file has changed since" : ""}${inRepo(repo, proposal.path)})`;
}

export function describe({ folder, repo, prompts, proposals }: Improvement): string {
  return [
    "## What can change",
    `- Files inside ${folder}`,
    ...prompts.map((path) => `- ${path}`),
    repo === null ? "That folder isn't in a git repo, so Raise PR isn't offered." : `That folder is in the git repo ${repo}.`,
    "",
    "## Proposed changes",
    ...(proposals.length === 0 ? ["No proposals."] : proposals.map((proposal) => line(repo, proposal))),
  ].join("\n");
}

export const proposals = define({
  name: "improvements_proposals",
  description: [
    "Read an improvement node: which files it may change, and its proposals, each a new file or a change to an existing one.",
    "With `show`, return one proposal's proposed contents instead.",
    "Proposals are only stored. No tool writes them to the real files: only a human's save does.",
  ].join(" "),
  input: {
    node_id: nodeId,
    show: z.string().min(1).optional().describe("A proposal to print: its absolute path, or its path relative to the improvements folder."),
  },
  annotations: { readOnlyHint: true },
  async run({ node_id, show }, api) {
    const improvement = await api.json<Improvement>("GET", proposalsPath(node_id));
    if (show === undefined) return describe(improvement);
    const proposal = improvement.proposals.find((one) => one.path.toLowerCase() === show.toLowerCase() || one.display_path === show);
    if (proposal === undefined) throw new Error(`No proposal for ${show}`);
    return proposal.proposed;
  },
});

export const propose = define({
  name: "improvements_propose",
  description: [
    "Store a file's proposed new contents on an improvement node: a skill, or a stage prompt.",
    "The real file is unchanged: a human reviews the diff. Proposing the same path again replaces its proposal.",
    "A new skill is a new `SKILL.md` in its own folder.",
  ].join(" "),
  input: {
    node_id: nodeId,
    path: z.string().min(1).describe("The real file's absolute path."),
    content: z.string().describe("The file's full proposed contents."),
  },
  writes: true,
  async run({ node_id, path, content }, api) {
    assertAbsolute(path);
    const body: ProposeRequest = { path, content };
    const proposal = await api.json<Proposal>("PUT", proposalsPath(node_id), body);
    return `Proposed ${proposal.path}${proposal.current === null ? " (new file)" : ""}. The real file is unchanged.`;
  },
});

export const withdraw = define({
  name: "improvements_withdraw",
  description: "Drop a file's proposal from an improvement node, for a file that no longer belongs in the change.",
  input: {
    node_id: nodeId,
    path: z.string().min(1).describe("The real file's absolute path, as it was proposed."),
  },
  writes: true,
  async run({ node_id, path }, api) {
    assertAbsolute(path);
    const body: WithdrawRequest = { path };
    await api.json("DELETE", proposalsPath(node_id), body);
    return `Withdrew the proposal for ${path}`;
  },
});

export default { tools: [proposals, propose, withdraw] } satisfies McpExtension;
