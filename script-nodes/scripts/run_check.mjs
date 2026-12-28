// What the scripts that check a project's GitHub Actions runs share. Needs `gh`, logged in.

import { execFile } from "node:child_process";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

export const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);

/** Prints the child `check` returns, if any. Does nothing when a test imports the script, rather than running it. */
export async function runCheckIfLaunchedDirectly(scriptUrl, check) {
  if (process.argv[1] === undefined || scriptUrl !== pathToFileURL(process.argv[1]).href) return;
  try {
    const { project } = JSON.parse(await text(process.stdin));
    if (!project?.path) throw new Error("The project has no path, so there's no repo to check");
    const gh = async (...args) => JSON.parse((await promisify(execFile)("gh", args, { cwd: project.path, windowsHide: true })).stdout);
    const branch = (await gh("repo", "view", "--json", "defaultBranchRef")).defaultBranchRef.name;
    const child = await check(gh, branch);
    if (child) console.log(JSON.stringify({ children: [child] }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
