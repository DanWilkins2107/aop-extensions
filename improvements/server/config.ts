// `improvements.yaml` in AOP_HOME: the project improvements live in, and the folder they may change.
// Only a human edits it, so nothing that reaches the API can choose where a save writes.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { isWithin } from "./files.js";

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

const schema = z.strictObject({
  project: z.string().trim().min(1),
  path: z.string().trim().min(1).default("./skills"),
});

export interface Config {
  /** The project's ID or name. */
  project: string;
  /** The improvements folder, absolute. It may not exist. */
  folder: string;
}

export const configFile = (home: string) => join(home, "improvements.yaml");

/** Read afresh each time, so an edit applies without a restart. A string says what's wrong with it. */
export function readConfig(home: string = aopHome()): Config | string {
  const file = configFile(home);
  if (!existsSync(file)) return `${file} doesn't exist yet. Create it, with "project: <the improvements project's ID or name>"`;
  let raw: unknown;
  try {
    raw = parse(readFileSync(file, "utf8"));
  } catch (error) {
    return `${file}: ${error instanceof Error ? error.message : String(error)}`;
  }
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) return `${file}: ${parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ")}`;
  const { project, path } = parsed.data;
  // `~` is the user's home, and other relative paths start at AOP_HOME, as in config.yaml.
  const folder = /^~(?=$|[\\/])/.test(path) ? resolve(join(homedir(), path.slice(1))) : resolve(home, path);
  if (isWithin(resolve(home), folder)) return `${file}: path: ${folder} can't be AOP_HOME (${home}) or a folder holding it`;
  return { project, folder };
}
