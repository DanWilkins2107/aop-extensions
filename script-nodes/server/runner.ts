// Runs each script node's script on its timer, and creates the children it asks for.

import { z } from "zod";
import { type Script, SCRIPT_TYPE } from "../shared/scripts.js";
import type { Aop, AopNode } from "./aop.js";
import type { ScriptConfig } from "./config.js";
import type { Store } from "./store.js";

/** The most children one run may ask for: each may start an agent, so a buggy script mustn't flood the board. */
const MAX_CHILDREN = 5;

/** How much of an answer that can't be read its error quotes. */
const QUOTED_STDOUT = 500;

/** The stages where a child is over, so its key can be used again. */
const OVER: readonly string[] = ["done", "broken_down"];

const text = z.string().trim().min(1);
const outputSchema = z.strictObject({
  children: z
    .array(z.strictObject({ key: text.optional(), title: text.max(200), body: z.string().optional(), type: text.optional() }))
    .max(MAX_CHILDREN, `at most ${MAX_CHILDREN} children a run`)
    .default([]),
});
type Child = z.infer<typeof outputSchema>["children"][number];

const keyOf = (child: Child): string => child.key ?? child.title;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The children a script printed. Nothing at all means none. */
function parseOutput(stdout: string): Child[] {
  if (stdout.trim() === "") return [];
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new Error(`It must print nothing, or JSON. It printed: ${stdout.trim().slice(0, QUOTED_STDOUT)}`);
  }
  const parsed = outputSchema.safeParse(raw);
  if (parsed.success) return parsed.data.children;
  throw new Error(`It printed JSON that doesn't fit: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
}

/** Whether the node is a script node that nothing is holding back. */
const canRun = (node: AopNode): boolean =>
  node.type === SCRIPT_TYPE &&
  node.stage === "scheduled" &&
  node.claimed_by === null &&
  node.blocked_by.length === 0 &&
  !node.held &&
  !node.invalidated_by_parent;

export interface RunnerOptions {
  aop: Aop;
  config: () => ScriptConfig;
  /** Runs a script and gives its stdout. */
  run: (script: Script, input: unknown) => Promise<string>;
  now?: () => number;
  warn?: (text: string) => void;
}

export function createRunner(store: Store, options: RunnerOptions) {
  const { aop, config, run } = options;
  const now = options.now ?? Date.now;
  const warn = options.warn ?? ((message: string) => console.warn(`script-nodes: ${message}`));
  const running = new Set<string>();

  /**
   * The keys still in use. An invalidated child holds its key for as long as the script keeps
   * reporting it: a human said that work isn't wanted.
   */
  async function heldKeys(nodeId: string, reported: ReadonlySet<string>): Promise<Map<string, string>> {
    const held = new Map<string, string>();
    for (const [key, id] of Object.entries(store.get(nodeId)?.children ?? {})) {
      const child = await aop.node(id);
      if (child === null || OVER.includes(child.stage)) continue;
      if (child.stage === "invalidated" && !reported.has(key)) continue;
      held.set(key, id);
    }
    return held;
  }

  /** Creates the children whose keys aren't held. Each is saved as it's created, so a failure part-way can't repeat one. */
  async function createChildren(node: AopNode, children: readonly Child[]): Promise<number> {
    const held = await heldKeys(node.id, new Set(children.map(keyOf)));
    const save = () => store.update(node.id, { children: Object.fromEntries(held) });
    save();
    let created = 0;
    for (const child of children) {
      if (held.has(keyOf(child))) continue;
      const { title, body, type } = child;
      held.set(keyOf(child), await aop.createChild(node, { title, body, type }));
      save();
      created += 1;
    }
    return created;
  }

  async function runFor(node: AopNode, script: Script): Promise<void> {
    const started_at = new Date(now()).toISOString();
    const ended = (created: number, error: string | null) =>
      store.update(node.id, { last_run: { started_at, ended_at: new Date(now()).toISOString(), created, error } });
    const stillPicked = () => store.get(node.id)?.script === script.name;
    try {
      const project = await aop.project(node.project_id);
      const stdout = await run(script, {
        id: node.id,
        title: node.title,
        description: node.body,
        project: project === null ? null : { id: project.id, name: project.name, path: project.repo_path },
      });
      const children = parseOutput(stdout);
      // It may have been moved, claimed or given another script meanwhile.
      const current = await aop.node(node.id);
      if (current === null || !canRun(current) || !stillPicked()) return;
      ended(await createChildren(current, children), null);
    } catch (error) {
      if (!stillPicked()) return;
      warn(`${script.name} on node ${node.id} failed: ${messageOf(error)}`);
      ended(0, messageOf(error));
    }
  }

  async function look(nodeId: string, script: Script): Promise<void> {
    const node = await aop.node(nodeId);
    if (node === null) store.remove(nodeId);
    else if (canRun(node)) await runFor(node, script);
  }

  /** The nodes whose scripts are due, leaving out any still running. */
  function dueNow(): { nodeId: string; script: Script }[] {
    const scripts = new Map(config().scripts.map((script) => [script.name, script]));
    return Object.entries(store.all()).flatMap(([nodeId, { script: name, last_run }]) => {
      const script = scripts.get(name);
      if (script === undefined || running.has(nodeId)) return [];
      const waiting = last_run !== null && now() - Date.parse(last_run.started_at) < script.every_minutes * 60_000;
      return waiting ? [] : [{ nodeId, script }];
    });
  }

  return {
    /** Runs every script that's due. Resolves once those it started have finished. */
    async tick(): Promise<void> {
      await Promise.all(
        dueNow().map(async ({ nodeId, script }) => {
          running.add(nodeId);
          try {
            await look(nodeId, script);
          } catch (error) {
            warn(`couldn't look at node ${nodeId}: ${messageOf(error)}`);
          } finally {
            running.delete(nodeId);
          }
        }),
      );
    },
  };
}
