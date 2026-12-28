// The experiments that are running: those in `ab-testing.yaml` in AOP_HOME. Only a human edits it, and no
// route changes it, so nothing that reaches the API can choose what agents are launched with.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { Definition } from "../shared/experiments.js";

export const DEFAULT_SENT_BACK: readonly string[] = ["further_changes"];

/** AOP's state directory, as AOP itself finds it. */
export function aopHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
}

/** No shell reads these, so `~` is expanded here. */
const expandHome = (text: string): string => (/^~[\\/]/.test(text) ? join(homedir(), text.slice(2)) : text);

// YAML reads `1` and `true` as other types, and an environment variable is always text.
const value = z.union([z.string(), z.number(), z.boolean()]).transform((raw) => expandHome(String(raw)));

const variant = z
  .strictObject({
    env: z
      .record(z.string().regex(/^(?!AOP_)[A-Z_][A-Z0-9_]*$/i, "must be a variable's name, and not one of AOP's own"), value)
      .default({}),
    args: z.array(value).default([]),
  })
  .default({ env: {}, args: [] });

const schema = z.record(
  z.string().regex(/^[a-z][a-z0-9_-]{0,49}$/i, "an experiment's name must be letters, digits, - and _, starting with a letter, up to 50 long"),
  z
    .strictObject({
      description: z.string().trim().min(1).max(500).optional(),
      sent_back: z.array(z.string().min(1)).default([...DEFAULT_SENT_BACK]),
      a: variant,
      b: variant,
    })
    .refine(({ a, b }) => JSON.stringify(a) !== JSON.stringify(b), "a and b are the same"),
);

/** Zod keeps why a key was refused inside its issue. */
const reasonOf = (issue: z.core.$ZodIssue): string => (issue.code === "invalid_key" ? (issue.issues[0]?.message ?? issue.message) : issue.message);

export interface Config {
  path: string;
  problem: string | null;
  definitions: Definition[];
}

/** Read afresh each time, so an edit applies without a restart. */
export function readConfig(home: string = aopHome()): Config {
  const path = join(home, "ab-testing.yaml");
  const failed = (problem: string): Config => ({ path, problem, definitions: [] });
  if (!existsSync(path)) return failed("The file doesn't exist yet");
  let raw: unknown;
  try {
    raw = parse(readFileSync(path, "utf8"));
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error));
  }
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) return failed(parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${reasonOf(issue)}`).join("; "));
  const definitions = Object.entries(parsed.data).map(([name, { description, sent_back, a, b }]) => ({
    name,
    description: description ?? null,
    sent_back,
    variants: { a, b },
  }));
  return { path, problem: null, definitions };
}
