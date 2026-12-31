// Turns serving on and off, and keeps it as asked: the proxy listening, and one `tailscale serve` entry
// pointing at it. Nothing here may throw into AOP: a problem is kept for the page, and tried again.

import type { Server } from "node:http";
import type { State } from "../shared/tailscale.js";
import { holds, type Status, type Tailscale, uses } from "./cli.js";
import type { Config } from "./config.js";
import { createProxy, HOSTNAME } from "./proxy.js";
import type { Published, Store } from "./store.js";

/** The HTTPS ports to serve on: the first that no other `tailscale serve` entry uses. */
const HTTPS_PORTS = [443, 8443, 10443];

const STARTING_MS = 1_000;
/** While the proxy's port is taken, such as by the AOP this one replaced. */
const RETRY_MS = 5_000;
const STEADY_MS = 60_000;
/** Lets the answer to "turn off" reach a phone before its connection is cut. */
const LINGER_MS = 1_000;

export interface ServingOptions {
  store: Store;
  tailscale: Tailscale;
  config: () => Config;
  /** This process's own AOP address, or null until it's up. */
  server: () => string | null;
  warn?: (text: string) => void;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const hostOf = ({ name, httpsPort }: Published) => (httpsPort === 443 ? name : `${name}:${httpsPort}`);

export function createServing({ store, tailscale, config, server, warn = (text) => console.warn(`tailscale: ${text}`) }: ServingOptions) {
  let proxy: { server: Server; port: number } | null = null;
  /** The entry that's in place. The proxy refuses everything without one. */
  let served: Published | null = null;
  let status: Status = { problem: "not_running", message: "Not checked yet.", name: null, login: null };
  let problem: string | null = null;
  let timer: NodeJS.Timeout | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const gate = { host: () => (served === null ? null : hostOf(served)), allowed: () => config().allow, target: server };

  async function listen(port: number): Promise<void> {
    if (proxy?.port === port) return;
    closeProxy();
    const next = createProxy(gate);
    await new Promise<void>((resolve, reject) => {
      next.once("error", reject);
      next.listen({ host: HOSTNAME, port }, resolve);
    });
    next.on("error", (error) => warn(error.message));
    // It mustn't keep the process alive once AOP stops.
    next.unref();
    proxy = { server: next, port };
  }

  function closeProxy(): void {
    if (proxy === null) return;
    const { server: old } = proxy;
    proxy = null;
    old.close();
    // Event streams never end by themselves.
    setTimeout(() => old.closeAllConnections(), LINGER_MS).unref();
  }

  /** Takes this extension's entry out of Tailscale's config, if it's still there as it was added. */
  async function unpublish(): Promise<void> {
    served = null;
    const { published } = store.get();
    if (published === null) return;
    if (holds(await tailscale.serveConfig(), published)) {
      // The command only reaches entries under the machine's current name.
      if (status.name !== null && status.name !== published.name) {
        throw new Error(
          `This machine was called ${published.name} when AOP was served, so that tailscale serve entry can't be removed under its new name. Rename the machine back to remove it`,
        );
      }
      await tailscale.remove(published);
      if (holds(await tailscale.serveConfig(), published)) throw new Error("tailscale serve didn't remove AOP's entry");
    }
    store.set({ ...store.get(), published: null });
  }

  async function publish(name: string, target: string): Promise<void> {
    const { published } = store.get();
    if (published?.name === name && published.target === target && holds(await tailscale.serveConfig(), published)) {
      served = published;
      return;
    }
    await unpublish();
    const current = await tailscale.serveConfig();
    const httpsPort = HTTPS_PORTS.find((port) => !uses(current, port));
    if (httpsPort === undefined) throw new Error(`Other tailscale serve entries use ports ${HTTPS_PORTS.join(", ")}. Free one of them to serve AOP`);
    const entry: Published = { name, httpsPort, target };
    store.set({ ...store.get(), published: entry });
    const output = await tailscale.add(entry);
    if (!holds(await tailscale.serveConfig(), entry)) throw new Error(`tailscale serve didn't add AOP: ${output.trim() || "no output"}`);
    served = entry;
  }

  async function keepOn(): Promise<void> {
    const { port, path } = config();
    if (port === null) throw new Error(`${path} is wrong, so nobody is let in`);
    try {
      await listen(port);
    } catch (error) {
      // Whatever has the port instead mustn't be what's served.
      await unpublish();
      throw new Error(`Couldn't listen on port ${port}: ${messageOf(error)}`);
    }
    if (status.problem === null && status.name !== null) await publish(status.name, `http://${HOSTNAME}:${port}`);
  }

  async function keepOff(): Promise<void> {
    served = null;
    closeProxy();
    await unpublish();
  }

  async function sync(): Promise<void> {
    // Until this process is the AOP that's running, neither the port nor Tailscale is its to touch.
    if (server() === null) return;
    const before = problem;
    try {
      status = await tailscale.status();
      await (store.get().on ? keepOn() : keepOff());
      problem = null;
    } catch (error) {
      problem = messageOf(error);
      if (problem !== before) warn(problem);
    }
  }

  /** One at a time, so two can't both change Tailscale's config. */
  function queued(work: () => Promise<void>): Promise<void> {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  }

  function wait(ms: number): void {
    timer = setTimeout(() => void tick(), ms);
    timer.unref();
  }

  async function tick(): Promise<void> {
    let next = STEADY_MS;
    try {
      const { on, published } = store.get();
      if (server() === null) next = STARTING_MS;
      else if (on || published !== null) {
        await queued(sync);
        if (on && proxy === null) next = RETRY_MS;
      }
    } catch (error) {
      warn(messageOf(error));
    }
    wait(next);
  }

  return {
    /** Starts keeping it as it was last left. */
    start: () => wait(0),
    /** How things are, once they've been brought up to date. */
    async state(): Promise<State> {
      await queued(sync);
      const { path, problem: wrong, allow } = config();
      return {
        on: store.get().on,
        url: served !== null && status.problem === null ? `https://${hostOf(served)}/` : null,
        tailscale: { problem: status.problem, message: status.message },
        problem,
        config: { path, problem: wrong, allow },
        login: status.login,
      };
    },
    /** Records what's wanted. `state` applies it. */
    turn: (on: boolean) => queued(async () => store.set({ ...store.get(), on })),
    stop(): void {
      if (timer !== null) clearTimeout(timer);
      closeProxy();
    },
  };
}

export type Serving = ReturnType<typeof createServing>;
