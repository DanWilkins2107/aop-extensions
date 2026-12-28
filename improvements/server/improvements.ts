// What can be done with an improvement: capture one from a message, change its proposals, and save
// them to their real files. An improvement is any node in the project `improvements.yaml` names.

import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  type CaptureRequest,
  CLOSED_STAGES,
  type Improvement,
  type ImprovementsProject,
  type NodeState,
  type Proposal,
  type ProposeRequest,
  type SaveRequest,
  type SaveResult,
  sourceLine,
  WAITING_STAGES,
} from "../shared/improvements.js";
import type { Aop, AopNode, AopProject } from "./aop.js";
import { aopHome, type Config, configFile, readConfig } from "./config.js";
import { type Allowed, allowedTarget, assertAbsolute, baseOf, canonicalPath, displayPath, readCurrent, repoAround, writeAll } from "./files.js";
import { Refusal, refused } from "./refusal.js";
import type { Store, StoredProposal } from "./store.js";

const TITLE_LENGTH = 80;
const EXCERPT_LENGTH = 2000;

type By = "human" | "agent";

function cut(text: string, length: number): string {
  const chars = [...text];
  return chars.length <= length ? text : `${chars.slice(0, length - 1).join("").trimEnd()}…`;
}

const firstLine = (text: string) => text.trim().split(/\r?\n/)[0]?.trim() ?? "";

/** Names a proposal's path and contents, so a save can tell that what a human reviewed is what's stored. */
const revisionOf = ({ path, content }: StoredProposal) => createHash("sha256").update(path).update("\0").update(content).digest("hex");

const isStale = ({ path, base }: StoredProposal) => baseOf(path) !== base;

const view = (folder: string, proposal: StoredProposal): Proposal => ({
  path: proposal.path,
  display_path: displayPath(folder, proposal.path),
  proposed: proposal.content,
  current: readCurrent(proposal.path),
  stale: isStale(proposal),
  revision: revisionOf(proposal),
  updated_at: proposal.updated_at,
  updated_by: proposal.updated_by,
});

/** The description of an improvement captured from a message, which keeps the message's text and a link to it. */
function describeSource(body: string, node: AopNode, project: string, message: { id: string; body: string }): string {
  const quoted = cut(message.body, EXCERPT_LENGTH).split(/\r?\n/).map((line) => `> ${line}`.trimEnd());
  return [body, "", sourceLine(node.title, node.id, message.id, project), "", ...quoted].join("\n");
}

export function createImprovements({ aop, store, home = aopHome() }: { aop: Aop; store: Store; home?: string }) {
  function config(): Config {
    const read = readConfig(home);
    if (typeof read === "string") throw refused(`Improvements aren't set up. ${read}`);
    return read;
  }

  /** The project improvements live in. An ID wins over a name. */
  function projectIn(projects: AopProject[], named: string): AopProject {
    const byId = projects.find((project) => project.id === named);
    const found = byId === undefined ? projects.filter((project) => project.name === named) : [byId];
    const [only] = found;
    if (only === undefined) throw refused(`Improvements aren't set up. There's no project "${named}", which ${configFile(home)} names`);
    if (found.length > 1) throw refused(`Several projects are called "${named}". Give the improvements project's ID in ${configFile(home)}`);
    return only;
  }

  async function nodeOf(id: string): Promise<AopNode> {
    const node = await aop.node(id);
    if (node === null) throw new Refusal(404, "not_found", `No node ${id}`);
    return node;
  }

  async function improvementNode(id: string): Promise<{ node: AopNode; folder: string }> {
    const { project, folder } = config();
    const [node, projects] = await Promise.all([nodeOf(id), aop.projects()]);
    if (node.project_id !== projectIn(projects, project).id) throw refused("Only improvements have proposals");
    return { node, folder };
  }

  /** What may change now. AOP's config, process files, database, logs and extension data never may. */
  async function allowedIn(folder: string): Promise<Allowed> {
    const files = await aop.configFiles();
    const own = ["config.yaml", "improvements.yaml", "aop.db", "aop.db-wal", "aop.db-shm", "server.json", "logs", "ext-data"];
    return {
      folder,
      prompts: files.filter((file) => file.kind === "prompt").map((file) => file.path),
      forbidden: [...own.map((name) => join(home, name)), ...files.filter((file) => file.kind !== "prompt").map((file) => file.path)],
    };
  }

  /** Refuses unless the improvement's proposals can change now, by this actor. */
  function assertCanChange(node: AopNode, by: By): void {
    if (CLOSED_STAGES.includes(node.stage)) throw refused(`Can't change proposals: the improvement is ${node.stage}`);
    if (by === "agent" && node.turn !== "agent") throw refused(`Stage "${node.stage}" is a human turn, so an agent can't change the proposals`);
  }

  async function improvement(id: string): Promise<Improvement> {
    const { folder } = await improvementNode(id);
    const { prompts } = await allowedIn(folder);
    return { folder, repo: repoAround(folder), prompts, proposals: store.list(id).map((proposal) => view(folder, proposal)) };
  }

  /** The stored proposals, once they're known to be the ones reviewed, against files that haven't changed. */
  function reviewedProposals(id: string, reviewed: SaveRequest["reviewed"]): StoredProposal[] {
    const proposals = store.list(id);
    if (proposals.length === 0) throw refused("Nothing to save: this improvement has no proposals");
    const seen = new Map(reviewed.map(({ path, revision }) => [path, revision]));
    if (seen.size !== proposals.length || proposals.some((proposal) => seen.get(proposal.path) !== revisionOf(proposal))) {
      throw refused("The proposals have changed since they were shown. Nothing was written. Review them again, then save");
    }
    // Writing a proposal over a file that changed since it was drafted would silently undo that change.
    const stale = proposals.filter(isStale).map((proposal) => proposal.path);
    if (stale.length > 0) {
      throw refused(
        `Changed since the proposal was drafted: ${stale.join(", ")}. Nothing was written. Redraft, or save the proposal again, against the current file`,
      );
    }
    return proposals;
  }

  /** Creates an improvement. An agent starts on it straight away. */
  async function create(project: AopProject, text: string, body: string): Promise<{ id: string }> {
    const { id } = await aop.createNode(project.id, { title: cut(firstLine(text), TITLE_LENGTH), body });
    return { id };
  }

  return {
    improvement,

    /** The improvements project, or what's wrong with the set-up. */
    async project(): Promise<ImprovementsProject> {
      const projects = await aop.projects();
      try {
        return { id: projectIn(projects, config().project).id, problem: null };
      } catch (error) {
        if (error instanceof Refusal) return { id: null, problem: error.message };
        throw error;
      }
    },

    /** What a node's page needs. Until improvements are set up, no node is one and nothing can be captured. */
    async state(id: string): Promise<NodeState> {
      const none: NodeState = { can_capture: false, improvement: null };
      const read = readConfig(home);
      if (typeof read === "string") return none;
      const [node, projects] = await Promise.all([nodeOf(id), aop.projects()]);
      let project: AopProject;
      try {
        project = projectIn(projects, read.project);
      } catch {
        return none;
      }
      if (node.project_id !== project.id) return { can_capture: true, improvement: null };
      return { can_capture: false, improvement: await improvement(id) };
    },

    /** Creates an improvement from a message, or from its text alone. */
    async capture({ body, source }: CaptureRequest): Promise<{ id: string }> {
      const text = body.trim();
      if (text === "") throw new Refusal(400, "bad_request", "An improvement needs some text");
      const { project: named } = config();
      if (source === undefined) return create(projectIn(await aop.projects(), named), text, text);
      const [node, projects, messages] = await Promise.all([nodeOf(source.node_id), aop.projects(), aop.messages(source.node_id)]);
      const project = projectIn(projects, named);
      if (node.project_id === project.id) throw refused("Improvements come from messages on other projects' nodes, not on other improvements");
      const message = messages.find((one) => one.id === source.message_id);
      if (message === undefined) throw new Refusal(404, "not_found", `No message ${source.message_id}`);
      const from = projects.find((one) => one.id === node.project_id)?.name ?? "a deleted project";
      return create(project, text, describeSource(text, node, from, message));
    },

    /** Stores what a file should become. Never touches the file itself. */
    async propose(id: string, { path, content }: ProposeRequest, by: By): Promise<Proposal> {
      const { node, folder } = await improvementNode(id);
      assertCanChange(node, by);
      const target = allowedTarget(await allowedIn(folder), path);
      // Every save, by agent or human, is based on the file as it is now.
      const stored = store.put(id, { path: target, content, updated_at: new Date().toISOString(), updated_by: by, base: baseOf(target) });
      return view(folder, store.list(id).find((proposal) => proposal.path === stored)!);
    },

    async withdraw(id: string, path: string, by: By): Promise<void> {
      assertAbsolute(path);
      const { node } = await improvementNode(id);
      assertCanChange(node, by);
      if (!store.remove(id, canonicalPath(path))) throw new Refusal(404, "not_found", `No proposal for ${path}`);
    },

    /**
     * Saves the proposals to their real files and finishes the improvement, as one action a human
     * takes from a human stage. Agents can't change proposals there, and what's written must still
     * be what the human's page showed. Every path is checked again first, and nothing is written if
     * any check fails. Nothing here waits between the checks on the proposals and the writes.
     */
    async save(id: string, { reviewed }: SaveRequest, by: By): Promise<SaveResult> {
      if (by !== "human") throw refused("Only a human can save an improvement's proposals to their real files");
      const { folder } = await improvementNode(id);
      const allowed = await allowedIn(folder);
      const node = await nodeOf(id);
      if (node.turn !== "human" || WAITING_STAGES.includes(node.stage)) {
        throw refused(`Proposals are saved from a human stage of the improvement process, and this improvement is at ${node.stage}`);
      }
      const plan = reviewedProposals(id, reviewed).map((proposal) => ({ target: allowedTarget(allowed, proposal.path), content: proposal.content }));
      const { written, failure } = writeAll(plan);
      if (written.length > 0) await aop.post(id, `Saved locally:\n${written.map((path) => `- ${path}`).join("\n")}`);
      if (failure !== undefined) throw failure;
      await aop.finish(id);
      return { written };
    },
  };
}

export type Improvements = ReturnType<typeof createImprovements>;
