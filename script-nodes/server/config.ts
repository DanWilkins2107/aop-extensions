// The scripts nodes can run: `script-nodes.yaml` in AOP_HOME. Only a human edits it. The API picks a
// script by name, so nothing that reaches the API can choose what's executed.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { Script } from "../shared/scripts.js";

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

// The same settings and limits as a stage's `commands`.
const schema = z.record(
  z.string().regex(/^[a-z][a-z0-9_-]{0,49}$/i, "a script's name must be letters, digits, - and _, starting with a letter, up to 50 long"),
  z.strictObject({
    description: z.string().trim().min(1).max(500).optional(),
    run: z.string().trim().min(1),
    every_minutes: z.number().positive().max(1440).default(5),
    timeout_seconds: z.number().positive().max(3600),
  }),
);

export interface ScriptConfig {
  path: string;
  problem: string | null;
  scripts: Script[];
}

/** Read afresh each time, so an edit applies without a restart. */
export function readScripts(home: string = aopHome()): ScriptConfig {
  const path = join(home, "script-nodes.yaml");
  const failed = (problem: string): ScriptConfig => ({ path, problem, scripts: [] });
  if (!existsSync(path)) return failed("The file doesn't exist yet");
  let raw: unknown;
  try {
    raw = parse(readFileSync(path, "utf8"));
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error));
  }
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) return failed(parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; "));
  const scripts = Object.entries(parsed.data).map(([name, script]) => ({ ...script, name, description: script.description ?? null }));
  return { path, problem: null, scripts };
}
