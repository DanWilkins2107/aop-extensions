// Asks for a fix when the newest finished `mutation` run on the project's default branch failed. Needs `gh`,
// logged in. Asks for nothing if a fix has merged since that run started: the next run decides.

import { FAILED_CONCLUSIONS, runCheckIfLaunchedDirectly } from "./run_check.mjs";

const WORKFLOW = "mutation";
const FIX_PREFIX = "mutation-fix";
const NIGHTLY_OR_MANUAL_EVENTS = new Set(["schedule", "workflow_dispatch"]);

/** The newest finished nightly or manual run, if it failed, given a branch's runs, newest first. Cancelled runs say nothing, so they don't count. */
export function newestRunIfFailed(runs) {
  const newest = runs.find((run) => NIGHTLY_OR_MANUAL_EVENTS.has(run.event) && run.status === "completed" && run.conclusion !== "cancelled");
  return newest && FAILED_CONCLUSIONS.has(newest.conclusion) ? newest : null;
}

/** Whether a fix is among the merged PRs, and merged too late for the run to include it. */
export function fixMergedSince(run, prs) {
  return prs.some((pr) => pr.title.toLowerCase().startsWith(FIX_PREFIX) && Date.parse(pr.mergedAt) > Date.parse(run.createdAt));
}

export function childFor(branch, run) {
  return {
    key: "mutation-broken",
    title: `Fix ${branch}: ${WORKFLOW}`,
    body: [
      `The ${WORKFLOW} run failed on ${branch} at ${run.headSha}: ${run.url}`,
      "",
      `Title the PR \`${FIX_PREFIX}: ...\`, so mutation testing runs on it.`,
    ].join("\n"),
  };
}

await runCheckIfLaunchedDirectly(import.meta.url, async (gh, branch) => {
  const fields = "conclusion,createdAt,event,headSha,status,url";
  const failure = newestRunIfFailed(await gh("run", "list", "--workflow", WORKFLOW, "--branch", branch, "--limit", "30", "--json", fields));
  if (!failure) return null;
  const search = `${FIX_PREFIX} in:title merged:>=${failure.createdAt}`;
  const prs = await gh("pr", "list", "--state", "merged", "--base", branch, "--search", search, "--json", "mergedAt,title");
  return fixMergedSince(failure, prs) ? null : childFor(branch, failure);
});
