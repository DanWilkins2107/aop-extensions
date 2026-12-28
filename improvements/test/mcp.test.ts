import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { describe as describeImprovement } from "../mcp/index.js";
import type { Proposal } from "../shared/improvements.js";

const folder = resolve("skills");
const proposal = (path: string, extra: Partial<Proposal>): Proposal => ({
  path,
  display_path: path,
  proposed: "",
  current: "",
  stale: false,
  revision: "r",
  updated_at: "",
  updated_by: "agent",
  ...extra,
});

it("has no tool that calls the route which writes real files", () => {
  const mcp = join(import.meta.dirname, "..", "mcp");
  for (const file of readdirSync(mcp)) expect(readFileSync(join(mcp, file), "utf8"), file).not.toMatch(/\/save\b|["'`]save["'`]/);
});

describe("what an agent reads", () => {
  it("says where each proposal is in the repo", () => {
    const text = describeImprovement({
      folder,
      repo: folder,
      prompts: [],
      proposals: [proposal(join(folder, "a", "SKILL.md"), { current: null }), proposal(resolve("prompts/implement.md"), { stale: true })],
    });
    expect(text).toContain("(new file, last by agent; in the repo at a/SKILL.md)");
    expect(text).toContain("(changes the file, last by agent; the file has changed since; outside the repo)");
  });

  it("says when Raise PR isn't offered", () => {
    expect(describeImprovement({ folder, repo: null, prompts: [], proposals: [] })).toContain("Raise PR isn't offered");
  });
});
