// Asks for a fix when CI has failed on the newest commit of the project's default branch. Needs `gh`,
// logged in. Asks for nothing while any run on that commit is unfinished.

import { execFile } from "node:child_process";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

/** The failed runs on the newest commit, given a branch's push runs, newest first. */
export function failuresOnHead(runs) {
  const onHead = runs.filter((run) => run.headSha === runs[0].headSha);
  if (onHead.some((run) => run.status !== "completed")) return [];
  // A workflow can run twice on one commit, so only its newest counts.
  const newest = onHead.filter((run, index) => onHead.findIndex((other) => other.workflowName === run.workflowName) === index);
  return newest.filter((run) => FAILED.has(run.conclusion));
}

/** One child for all the failures, since one cause often breaks several workflows. */
export function childFor(branch, failures) {
  const names = failures.map((run) => run.workflowName).join(", ");
  return {
    key: "main-broken",
    title: `Fix ${branch}: ${names}`.slice(0, 200),
    body: [`CI failed on ${branch} at ${failures[0].headSha}:`, ...failures.map((run) => `- ${run.workflowName}: ${run.url}`)].join("\n"),
  };
}

async function main() {
  const { project } = JSON.parse(await text(process.stdin));
  if (!project?.path) throw new Error("The project has no path, so there's no repo to check");
  const gh = async (...args) => JSON.parse((await promisify(execFile)("gh", args, { cwd: project.path, windowsHide: true })).stdout);

  const branch = (await gh("repo", "view", "--json", "defaultBranchRef")).defaultBranchRef.name;
  const fields = "conclusion,headSha,status,url,workflowName";
  const runs = await gh("run", "list", "--branch", branch, "--event", "push", "--limit", "30", "--json", fields);
  const failures = failuresOnHead(runs);
  if (failures.length > 0) console.log(JSON.stringify({ children: [childFor(branch, failures)] }));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
