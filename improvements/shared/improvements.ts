// What the server, the tools and the page share.

/** Where the extension's routes are, below AOP's `/api`. */
export const BASE = "/ext/improvements";

export const nodePath = (node: string) => `${BASE}/nodes/${encodeURIComponent(node)}`;
export const proposalsPath = (node: string) => `${nodePath(node)}/proposals`;

/** One proposed file, with the real file's current contents to diff against. */
export interface Proposal {
  /** Absolute. */
  path: string;
  /** Relative to the improvements folder when it's inside it, otherwise the absolute path. */
  display_path: string;
  proposed: string;
  /** Null when the file doesn't exist yet. */
  current: string | null;
  /** The real file has changed since this was last saved, so saving locally is refused until it's saved again. */
  stale: boolean;
  /** Names this path and these proposed contents. A save sends back the ones it was shown. */
  revision: string;
  updated_at: string;
  updated_by: "human" | "agent";
}

/** An improvement, with what its agents may change. */
export interface Improvement {
  /** The improvements folder. */
  folder: string;
  /** The git repo holding the folder, which Raise PR needs, or null. */
  repo: string | null;
  /** The stage prompts that can change too. */
  prompts: string[];
  proposals: Proposal[];
}

/** What a node's page shows. */
export interface NodeState {
  /** Whether messages on the node can become improvements. */
  can_capture: boolean;
  /** Null for a node that isn't an improvement. */
  improvement: Improvement | null;
}

/** The project improvements live in, for the Improvements tab. */
export interface ImprovementsProject {
  /** Null until improvements are set up. */
  id: string | null;
  /** What's missing, when they aren't. */
  problem: string | null;
}

export interface CaptureRequest {
  body: string;
  /** The message it came from. Left out for one written on the Improvements tab. */
  source?: { node_id: string; message_id: string };
}

export interface ProposeRequest {
  path: string;
  content: string;
}

export interface WithdrawRequest {
  path: string;
}

/** `reviewed` is every proposal the human's page showed, by the `revision` each had. */
export interface SaveRequest {
  reviewed: { path: string; revision: string }[];
}

export interface SaveResult {
  /** Absolute paths. */
  written: string[];
}

/** The line of a captured improvement's description that links to its message. `sourceOf` reads it back. */
export const sourceLine = (title: string, node: string, message: string, project: string) =>
  // Brackets in the title would end the link's text early.
  `From [${title.replaceAll(/[[\]]/g, "")}](/n/${node}#m-${message}) in ${project}:`;

/** Where a description says its improvement came from, or null if it doesn't. */
export function sourceOf(description: string): { project: string; title: string } | null {
  const [, title, project] = /^From \[([^\]]*)\]\(\/n\/[^)]*\) in (.*):$/m.exec(description) ?? [];
  return title === undefined || project === undefined ? null : { project, title };
}

/** Stages where an improvement is over, so its proposals can't change. */
export const CLOSED_STAGES: readonly string[] = ["done", "broken_down", "invalidated"];

/** AOP's own stages where a human acts, none of which is a review. */
export const WAITING_STAGES: readonly string[] = ["ask_human_question", "failed", "externally_blocked"];

/** The stage that needs a git repo. Outcomes leading to it are hidden without one. */
export const RAISE_PR_STAGE = "raise_pr";
