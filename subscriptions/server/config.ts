// The subscriptions agents run on: those in `subscriptions.yaml` in AOP_HOME. `file.ts` saves the page's edits.

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { PerLimit } from "../shared/subscriptions.js";
import { aopHome } from "./store.js";

export const DEFAULT_MAX = 95;

/** No shell reads these, so `~` is expanded here. */
const expandHome = (text: string): string => (/^~[\\/]/.test(text) ? join(homedir(), text.slice(2)) : text);

const percent = z.number().min(0).max(100);
const maxes = z.strictObject({ five_hour: percent.optional(), weekly: percent.optional() }).default({});
const weight = z.number().min(0).default(50);

const subscription = z
  .strictObject({
    name: z.string().regex(/^[a-z0-9][a-z0-9 _-]{0,29}$/i, "must be letters, digits, spaces, - and _, up to 30 long"),
    tool: z.enum(["claude", "codex"]).default("claude"),
    command: z.string().trim().min(1).optional(),
    env: z
      .record(
        z.string().regex(/^(?!AOP_)[A-Z_][A-Z0-9_]*$/i, "must be a variable's name, and not one of AOP's own"),
        // YAML reads `1` and `true` as other types, and an environment variable is always text.
        z.union([z.string(), z.number(), z.boolean()]).transform((raw) => expandHome(String(raw))),
      )
      .default({}),
    size: z.number().positive().default(1),
    max: maxes,
    max_agents: z.number().int().min(0).optional(),
  })
  .refine(({ tool, command }) => tool !== "codex" || command !== undefined, "a codex subscription needs a command, such as codex --approve-for-me");

const schema = z.strictObject({
  max: maxes,
  weights: z
    .strictObject({ five_hour: weight, weekly: weight })
    .refine(({ five_hour, weekly }) => five_hour + weekly > 0, "one of them must be above 0")
    .default({ five_hour: 50, weekly: 50 }),
  subscriptions: z
    .array(subscription)
    .min(1)
    .refine((list) => new Set(list.map(({ name }) => name)).size === list.length, "two have the same name"),
});

export interface Subscription {
  name: string;
  tool: "claude" | "codex";
  /** Null for AOP's own `agent_session_command`. */
  command: string | null;
  env: Record<string, string>;
  /** How big its plan is next to the others. */
  size: number;
  max: PerLimit;
  /** The most agents to run on it at once, or null for no limit but AOP's own. */
  max_agents: number | null;
}

export interface Settings {
  weights: PerLimit;
  /** In the file's order. Empty without a file, which leaves agents to start as usual. */
  subscriptions: Subscription[];
}

export interface Config {
  path: string;
  problem: string | null;
  /** The last settings that were right. Null if the file has been wrong since AOP started. */
  settings: Settings | null;
}

/** Zod keeps why a key was refused inside its issue. */
const reasonOf = (issue: z.core.$ZodIssue): string => (issue.code === "invalid_key" ? (issue.issues[0]?.message ?? issue.message) : issue.message);

/** What the file sets, without the defaults for maxes. Throws, saying why, if it's wrong. */
export function parseSource(text: string): z.output<typeof schema> {
  const parsed = schema.safeParse(parse(text) ?? {});
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${reasonOf(issue)}`).join("; "));
  return parsed.data;
}

function settingsFrom(text: string): Settings {
  const { max, weights, subscriptions } = parseSource(text);
  return {
    weights,
    subscriptions: subscriptions.map(({ command = null, max_agents = null, ...one }) => ({
      ...one,
      command,
      max_agents,
      max: {
        five_hour: one.max.five_hour ?? max.five_hour ?? DEFAULT_MAX,
        weekly: one.max.weekly ?? max.weekly ?? DEFAULT_MAX,
      },
    })),
  };
}

export const configPath = (home: string = aopHome()): string => join(home, "subscriptions.yaml");

/** Reads the file again whenever it changes, so an edit applies without a restart. */
export function createConfig(home: string = aopHome()): () => Config {
  const path = configPath(home);
  let seen = "";
  let config: Config = { path, problem: null, settings: null };
  return () => {
    const file = statSync(path, { throwIfNoEntry: false });
    const version = file === undefined ? "none" : `${file.mtimeMs} ${file.size}`;
    if (version === seen) return config;
    seen = version;
    try {
      const settings = file === undefined ? { weights: { five_hour: 50, weekly: 50 }, subscriptions: [] } : settingsFrom(readFileSync(path, "utf8"));
      config = { path, problem: null, settings };
    } catch (error) {
      config = { ...config, problem: error instanceof Error ? error.message : String(error) };
    }
    return config;
  };
}
