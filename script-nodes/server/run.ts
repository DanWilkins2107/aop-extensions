// Runs one script to its end: JSON in on stdin, its stdout back.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import type { Script } from "../shared/scripts.js";

/** Far more than a few children need, so a runaway script can't fill the server's memory. */
const MAX_OUTPUT = 1_000_000;

/** How much of a failing script's stderr its error quotes. */
const STDERR_TAIL = 500;

const IS_WINDOWS = process.platform === "win32";

const running = new Set<ChildProcess>();

/** Kills a script and everything it started. Synchronous, so it also works as the server exits. */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (IS_WINDOWS) {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

process.on("exit", () => {
  for (const child of running) killTree(child);
});

/** Its stdout. Rejects if it can't start, exits with anything but 0, prints too much or runs past its timeout. */
export function runScript(script: Script, input: unknown, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // The command is the user's own string, so it may need a shell. Nothing from a node goes in it, only on stdin.
    const child = spawn(script.run, {
      shell: true,
      cwd,
      // Stops Windows running a program from the working directory in place of one on the PATH.
      env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" },
      stdio: "pipe",
      windowsHide: true,
      // Its own process group, which is how `killTree` finds its children.
      detached: !IS_WINDOWS,
    });
    running.add(child);
    let stdout = "";
    let stderr = "";
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      running.delete(child);
      finish();
    };
    const kill = (why: string) => {
      if (!running.has(child)) return;
      killTree(child);
      // Something it started may have escaped with the pipes, which would keep them open.
      child.stdout.destroy();
      child.stderr.destroy();
      settle(() => reject(new Error(why)));
    };
    const timer = setTimeout(() => kill(`It was still running after ${script.timeout_seconds} seconds`), script.timeout_seconds * 1000);

    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (stdout.length + chunk.length > MAX_OUTPUT) kill("It printed too much");
      else stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL);
    });
    child.on("error", (error) => settle(() => reject(error)));
    child.on("close", (code) => {
      const said = stderr.trim();
      settle(() => (code === 0 ? resolve(stdout) : reject(new Error(`It exited with ${code ?? "a signal"}${said === "" ? "" : `: ${said}`}`))));
    });
    // A script needn't read its input, and one that has exited can't.
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(input));
  });
}
