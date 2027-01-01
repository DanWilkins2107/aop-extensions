// Chooses the subscription each agent starts on, and fails the agents of one that reaches its max.

import type { AgentPolicy } from "@aop/server";
import { type Limits, room, type State, whyFull } from "../shared/subscriptions.js";
import { followLog, limitsIn } from "./claude.js";
import type { Config, Settings, Subscription } from "./config.js";
import type { Store } from "./store.js";

/** How old Codex's limits can be before they're read again. */
const CODEX_FRESH_MS = 2 * 60_000;
/** How often to read a log, at most: AOP asks about every queued node and running agent after each change. */
const LOG_GAP_MS = 1_000;

export interface PolicyOptions {
  config: () => Config;
  store: Store;
  readCodex: (env: Record<string, string>) => Promise<Limits>;
  now?: () => number;
  /** From 0 up to 1. */
  random?: () => number;
}

interface CodexRead {
  at: number;
  reading: boolean;
  problem: string | null;
}

export interface Policy {
  agents: Required<AgentPolicy>;
  state(): State;
}

export function createPolicy({ config, store, readCodex, now = Date.now, random = Math.random }: PolicyOptions): Policy {
  /** The running agents' logs, by run ID. */
  const logs = new Map<string, { read: () => string[]; at: number }>();
  const codexReads = new Map<string, CodexRead>();

  /** Takes in what a run's log says that's new. */
  function catchUp(run: string): void {
    const log = logs.get(run);
    const subscription = store.subscriptionOf(run);
    if (log === undefined || subscription === null || now() - log.at < LOG_GAP_MS) return;
    log.at = now();
    let lines: string[];
    try {
      lines = log.read();
    } catch {
      // Deleted along with its project.
      logs.delete(run);
      return;
    }
    for (const line of lines) {
      const limits = limitsIn(line, now());
      if (limits !== null) store.setLimits(subscription, limits);
      if (line.startsWith("[aop] exited")) logs.delete(run);
    }
  }

  /** Whether a Codex subscription's limits are fresh, reading them in the background if not. A failed read counts, so it can't hold agents. */
  function isFresh({ name, tool, env }: Subscription): boolean {
    if (tool !== "codex") return true;
    const last = codexReads.get(name) ?? { at: -Infinity, reading: false, problem: null };
    if (now() - last.at < CODEX_FRESH_MS) return true;
    if (last.reading) return false;
    codexReads.set(name, { ...last, reading: true });
    const done = (problem: string | null) => void codexReads.set(name, { at: now(), reading: false, problem });
    readCodex(env).then(
      (limits) => {
        store.setLimits(name, limits);
        done(null);
      },
      (error: unknown) => done(`Couldn't read its limits from Codex: ${error instanceof Error ? error.message : String(error)}`),
    );
    return false;
  }

  /** Why a subscription's agents can't carry on, or null if they can. Their sessions are no use on another, so a retry starts again. */
  function failure({ name, max }: Subscription): { fail: string } | null {
    const why = whyFull(store.limitsOf(name), max, now());
    return why === null ? null : { fail: `Subscription "${name}" is full: ${why}. Retry starts a new session, on any subscription with room.` };
  }

  /** One at random, in proportion to each one's size times its room, or null if none has room. */
  function pick(candidates: Subscription[], weights: Settings["weights"]): Subscription | null {
    const shares = candidates
      .map((one) => ({ one, share: one.size * room(store.limitsOf(one.name), { max: one.max, weights }, now()) }))
      .filter((each) => each.share > 0);
    let left = random() * shares.reduce((sum, each) => sum + each.share, 0);
    for (const each of shares) {
      left -= each.share;
      if (left < 0) return each.one;
    }
    return shares.at(-1)?.one ?? null;
  }

  const agents: Required<AgentPolicy> = {
    start({ run_id, log_path, resumes, running }) {
      const { settings } = config();
      // The file is wrong, so there's no telling whose limits an agent would use.
      if (settings === null) return null;
      const { subscriptions, weights } = settings;
      if (subscriptions.length === 0) return {};
      for (const run of [...logs.keys()]) catchUp(run);
      // Every one, so that they're all read at once.
      if (subscriptions.filter((one) => !isFresh(one)).length > 0) return null;
      // Sessions are kept per account, so only the same subscription can carry one on.
      const before = resumes === null ? null : store.subscriptionOf(resumes);
      const same = subscriptions.find(({ name }) => name === before);
      const failed = same === undefined ? null : failure(same);
      if (failed !== null) return failed;
      const using = running.map((run) => store.subscriptionOf(run));
      const free = (same === undefined ? subscriptions : [same]).filter(
        ({ name, max_agents }) => max_agents === null || using.filter((used) => used === name).length < max_agents,
      );
      const chosen = pick(free, weights);
      if (chosen === null) return null;
      store.addRun(run_id, chosen.name, now());
      logs.set(run_id, { read: followLog(log_path), at: -Infinity });
      return { ...(chosen.command === null ? {} : { command: chosen.command }), env: chosen.env };
    },
    pause(run) {
      catchUp(run);
      const name = store.subscriptionOf(run);
      const subscription = config().settings?.subscriptions.find((one) => one.name === name);
      if (subscription === undefined) return null;
      isFresh(subscription);
      return failure(subscription);
    },
  };

  return {
    agents,
    state() {
      const { path, problem, settings } = config();
      // Codex's can be read with no agent running, so the page needn't wait for one.
      settings?.subscriptions.forEach(isFresh);
      const subscriptions = (settings?.subscriptions ?? []).map(({ name, max }) => ({
        name,
        max,
        limits: store.limitsOf(name),
        problem: codexReads.get(name)?.problem ?? null,
      }));
      return { path, problem, holding: settings === null, subscriptions };
    },
  };
}
