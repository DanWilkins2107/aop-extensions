#!/usr/bin/env node
// Starts Claude for AOP, as its `agent_session_command`, with the variant of the node it's working on:
//   node <this file> claude --permission-mode auto
// Every agent starts through here, so if it can't get a variant, it starts the command as it was given.
// AOP tells which agent a command runs from its program's name, so this file's must contain "claude".

import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, extname, isAbsolute, join, resolve } from "node:path";

const ASSIGN_TIMEOUT_MS = 5_000;
const IS_WINDOWS = process.platform === "win32";

/** On stderr, which AOP keeps in the run's log. */
const note = (text) => process.stderr.write(`[ab-testing] ${text}\n`);

const isObject = (value) => typeof value === "object" && value !== null;

/** The run's variant, or null to start as usual. */
async function variant() {
  const run_id = process.env.AOP_RUN_ID;
  if (!run_id) return null;
  try {
    const home = process.env.AOP_HOME ? resolve(process.env.AOP_HOME) : join(homedir(), ".aop");
    const { url } = JSON.parse(readFileSync(join(home, "server.json"), "utf8"));
    const response = await fetch(`${url}/api/ext/ab-testing/assign`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ run_id }),
      signal: AbortSignal.timeout(ASSIGN_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`AOP answered ${response.status}`);
    const assigned = await response.json();
    if (assigned === null) return null;
    const { sides, env, args } = assigned;
    if (!isObject(sides) || !isObject(env) || !Array.isArray(args)) throw new Error("AOP's answer isn't a variant");
    note(Object.entries(sides).map(([experiment, side]) => `${experiment}: side ${String(side).toUpperCase()}`).join(", "));
    return { env, args };
  } catch (error) {
    note(`starting without a variant: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/** The program's full path on Windows, from PATH alone: the working directory may be a repo with a `claude.exe` of its own. */
function onPath(program) {
  if (!IS_WINDOWS || isAbsolute(program)) return program;
  const names = extname(program) === "" ? [".exe", ".cmd", ".bat"].map((extension) => program + extension) : [program];
  const folders = (process.env.PATH ?? "").split(delimiter).filter((folder) => isAbsolute(folder));
  return folders.flatMap((folder) => names.map((name) => join(folder, name))).find(isFile) ?? program;
}

const quoted = (text) => (/^[\w./:\\=,@-]+$/.test(text) ? text : `"${text.replaceAll('"', '""')}"`);

function start(program, args, env) {
  const options = { stdio: "inherit", env: { ...process.env, ...env }, windowsHide: true };
  const file = onPath(program);
  // Windows only runs batch files, such as npm's `claude.cmd`, through a shell.
  if (IS_WINDOWS && /\.(cmd|bat)$/i.test(file)) return spawn([file, ...args].map(quoted).join(" "), { ...options, shell: true });
  return spawn(file, args, options);
}

const [program, ...args] = process.argv.slice(2);
if (program === undefined) {
  note("give the command to start, such as: ab-claude.mjs claude --permission-mode auto");
  process.exit(2);
}

const chosen = await variant();
const child = start(program, [...args, ...(chosen?.args ?? [])], chosen?.env ?? {});
// Ctrl+C reaches Claude from the terminal, which decides what to do. This only waits for it.
for (const signal of IS_WINDOWS ? ["SIGINT", "SIGBREAK"] : ["SIGINT"]) process.on(signal, () => {});
if (!IS_WINDOWS) for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.once("error", (error) => {
  note(`couldn't start ${program}: ${error.message}`);
  process.exit(1);
});
child.once("exit", (code) => process.exit(code ?? 1));
