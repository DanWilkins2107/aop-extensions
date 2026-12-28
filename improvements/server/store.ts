// Proposals on disk, one JSON file per improvement. Only the server process writes here, one
// synchronous call at a time.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aopHome } from "./config.js";
import { Refusal } from "./refusal.js";

export interface StoredProposal {
  /** Absolute, with symlinks resolved. */
  path: string;
  content: string;
  updated_at: string;
  updated_by: "human" | "agent";
  /** What the real file held when this was saved: see `baseOf`. */
  base: string;
}

const ID = /^[0-9a-zA-Z][0-9a-zA-Z-]{0,63}$/;

export function createStore(root: string = join(aopHome(), "ext-data", "improvements")) {
  function fileOf(node: string): string {
    if (!ID.test(node)) throw new Refusal(400, "bad_request", `Node "${node}" isn't an ID`);
    return join(root, `${node}.json`);
  }

  function list(node: string): StoredProposal[] {
    const file = fileOf(node);
    if (!existsSync(file)) return [];
    return (JSON.parse(readFileSync(file, "utf8")) as { proposals: StoredProposal[] }).proposals;
  }

  function save(node: string, proposals: StoredProposal[]): void {
    const file = fileOf(node);
    mkdirSync(root, { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify({ proposals }, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  }

  /**
   * Windows ignores case in paths, and a new file keeps the case it was typed in, so one file could
   * otherwise have two proposals that each write it.
   */
  const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

  return {
    /** By path. */
    list: (node: string) => list(node).toSorted((a, b) => (a.path < b.path ? -1 : 1)),

    /** Adds the proposal, or replaces the one for the same file, keeping its spelling. Returns its path. */
    put(node: string, proposal: StoredProposal): string {
      const all = list(node);
      const old = all.find((other) => same(other.path, proposal.path));
      const saved = { ...proposal, path: old?.path ?? proposal.path };
      save(node, [...all.filter((other) => other !== old), saved]);
      return saved.path;
    },

    /** Drops the proposal for `path`. False if there wasn't one. */
    remove(node: string, path: string): boolean {
      const all = list(node);
      const kept = all.filter((other) => !same(other.path, path));
      if (kept.length === all.length) return false;
      save(node, kept);
      return true;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
