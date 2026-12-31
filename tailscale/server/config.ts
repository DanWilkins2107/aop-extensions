// Who may use AOP, and the proxy's port: `tailscale.yaml` in AOP_HOME. Only a human edits it, and no
// route changes it, so someone let in can't let in others from the page.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export const DEFAULT_PORT = 4320;
/** AOP's API and its MCP server, which must never be what Tailscale serves. */
const AOP_PORTS = [4317, 4319];

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

const schema = z.strictObject({
  allow: z
    .array(z.string().trim().min(1))
    .nullish()
    .transform((logins) => (logins ?? []).map((login) => login.toLowerCase())),
  port: z
    .number()
    .int()
    .min(1024)
    .max(65535)
    .refine((port) => !AOP_PORTS.includes(port), "must not be one of AOP's own ports")
    .default(DEFAULT_PORT),
});

export interface Config {
  path: string;
  problem: string | null;
  /** In lower case. Empty if the file is missing or wrong, which lets nobody in. */
  allow: string[];
  /** Null if the file is wrong. */
  port: number | null;
}

/** Read afresh each time, so removing a login applies straight away. */
export function readConfig(home: string = aopHome()): Config {
  const path = join(home, "tailscale.yaml");
  const failed = (problem: string): Config => ({ path, problem, allow: [], port: null });
  let raw: unknown;
  try {
    if (!existsSync(path)) return { path, problem: null, allow: [], port: DEFAULT_PORT };
    raw = parse(readFileSync(path, "utf8"));
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error));
  }
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) return failed(parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; "));
  return { path, problem: null, ...parsed.data };
}
