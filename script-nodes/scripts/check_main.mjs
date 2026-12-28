// Asks for a fix when CI has failed on the newest commit of the project's default branch. Needs `gh`,
// logged in. Asks for nothing while any run on that commit is unfinished.

import { FAILED_CONCLUSIONS, runCheckIfLaunchedDirectly } from "./run_check.mjs";

/** The failed runs on the newest commit, given a branch's push runs, newest first. */
export function failuresOnHead(runs) {
  const onHead = runs.filter((run) => run.headSha === runs[0].headSha);
  if (onHead.some((run) => run.status !== "completed")) return [];
  // A workflow can run twice on one commit, so only its newest counts.
  const newest = onHead.filter((run, index) => onHead.findIndex((other) => other.workflowName === run.workflowName) === index);
  return newest.filter((run) => FAILED_CONCLUSIONS.has(run.conclusion));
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

await runCheckIfLaunchedDirectly(import.meta.url, async (gh, branch) => {
  const fields = "conclusion,headSha,status,url,workflowName";
  const runs = await gh("run", "list", "--branch", branch, "--event", "push", "--limit", "30", "--json", fields);
  const failures = failuresOnHead(runs);
  return failures.length > 0 ? childFor(branch, failures) : null;
});
