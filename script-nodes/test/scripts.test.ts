import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readScripts } from "../server/config.js";
import { runScript } from "../server/run.js";
// @ts-expect-error A plain script, with no types.
import { childFor, failuresOnHead } from "../scripts/check_main.mjs";
// @ts-expect-error A plain script, with no types.
import { childFor as mutationChildFor, fixMergedSince, newestRunIfFailed } from "../scripts/check_mutation.mjs";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "script-nodes-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("readScripts", () => {
  const read = (yaml: string) => {
    writeFileSync(join(home, "script-nodes.yaml"), yaml);
    return readScripts(home);
  };

  it("reads each script, with a default interval", () => {
    expect(read("check:\n  run: node check.mjs\n  timeout_seconds: 60\n")).toMatchObject({
      problem: null,
      scripts: [{ name: "check", description: null, run: "node check.mjs", every_minutes: 5, timeout_seconds: 60 }],
    });
  });

  it("says what's wrong, rather than throwing", () => {
    expect(readScripts(home).problem).toBe("The file doesn't exist yet");
    expect(read("check: { run: x }").problem).toMatch(/check\.timeout_seconds/);
    expect(read("check: [").problem).not.toBeNull();
  });
});

// Real processes, which can take longer than the default 5 seconds to start and kill on a busy machine.
describe("runScript", { timeout: 30_000 }, () => {
  const run = (code: string, timeout_seconds = 20) => {
    writeFileSync(join(home, "it.mjs"), code);
    const script = { name: "it", description: null, run: "node it.mjs", every_minutes: 5, timeout_seconds };
    return runScript(script, { title: "Hi" }, home);
  };

  it("gives the script its input, and returns what it prints", async () => {
    expect(await run("process.stdin.pipe(process.stdout)")).toBe('{"title":"Hi"}');
  });

  it("rejects with what a failing script said", async () => {
    await expect(run("console.error('no gh'); process.exit(3)")).rejects.toThrow("It exited with 3: no gh");
  });

  it("kills a script at its timeout", async () => {
    await expect(run("setInterval(() => {}, 1000)", 1)).rejects.toThrow("still running after 1 seconds");
  });
});

describe("check_main", () => {
  const ciRun = (workflowName: string, conclusion: string, headSha = "new", status = "completed") => ({
    workflowName,
    conclusion,
    headSha,
    status,
    url: `https://ci/${workflowName}`,
  });

  it("reports only failures on the newest commit, by each workflow's newest run", () => {
    const runs = [ciRun("CI", "failure"), ciRun("Lint", "success"), ciRun("Lint", "failure"), ciRun("Old", "failure", "old")];
    expect(failuresOnHead(runs)).toEqual([runs[0]]);
    expect(childFor("main", failuresOnHead(runs))).toEqual({
      key: "main-broken",
      title: "Fix main: CI",
      body: "CI failed on main at new:\n- CI: https://ci/CI",
    });
  });

  it("reports nothing while a run is unfinished, or with no runs", () => {
    expect(failuresOnHead([ciRun("CI", "failure"), ciRun("Lint", "", "new", "in_progress")])).toEqual([]);
    expect(failuresOnHead([])).toEqual([]);
  });
});

describe("check_mutation", () => {
  const mutationRun = (conclusion: string, event = "schedule", status = "completed") => ({
    conclusion,
    createdAt: "2026-01-02T10:00:00Z",
    event,
    headSha: "abc",
    status,
    url: "https://ci/mutation",
  });

  it("reports the newest finished nightly or manual run, if it failed", () => {
    const failed = mutationRun("failure");
    const ignored = [mutationRun("", "schedule", "in_progress"), mutationRun("success", "pull_request"), mutationRun("cancelled")];
    expect(newestRunIfFailed([...ignored, failed])).toBe(failed);
    expect(newestRunIfFailed([mutationRun("timed_out", "workflow_dispatch")])).not.toBeNull();
    expect(newestRunIfFailed([mutationRun("success"), failed])).toBeNull();
    expect(newestRunIfFailed([])).toBeNull();
  });

  it("only counts a fix merged after the run started, by its title", () => {
    const pr = (title: string, mergedAt: string) => ({ title, mergedAt });
    const run = mutationRun("failure");
    expect(fixMergedSince(run, [pr("Mutation-fix: kill mutants", "2026-01-02T11:00:00Z")])).toBe(true);
    expect(fixMergedSince(run, [pr("mutation-fix: kill mutants", "2026-01-02T09:00:00Z")])).toBe(false);
    expect(fixMergedSince(run, [pr("Run mutation testing on mutation-fix PRs", "2026-01-02T11:00:00Z")])).toBe(false);
  });

  it("links the run, and says how to title the PR", () => {
    expect(mutationChildFor("main", mutationRun("failure"))).toEqual({
      key: "mutation-broken",
      title: "Fix main: mutation",
      body: "The mutation run failed on main at abc: https://ci/mutation\n\nTitle the PR `mutation-fix: ...`, so mutation testing runs on it.",
    });
  });
});
