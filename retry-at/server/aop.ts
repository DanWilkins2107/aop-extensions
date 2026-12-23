// The calls the extension makes to AOP's own API: the failed nodes, and retry.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aopHome } from "./store.js";

/** AOP's API, at a base such as `http://localhost:4317`. */
export interface Aop {
  /** Every failed node, in every project and among the improvements. */
  failed(base: string): Promise<string[]>;
  retry(base: string, node: string): Promise<void>;
}

/** The address of the AOP server running in this process, from the record it keeps, or null. */
export function ownServer(home: string = aopHome()): string | null {
  const file = join(home, "server.json");
  if (!existsSync(file)) return null;
  try {
    const holder = JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown; url?: unknown };
    return holder.pid === process.pid && typeof holder.url === "string" ? holder.url : null;
  } catch {
    return null;
  }
}

async function call<T>(base: string, method: string, path: string): Promise<T> {
  const response = await fetch(`${base}/api${path}`, { method });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `AOP answered ${response.status}`);
  }
  return payload as T;
}

type Staged = { id: string; stage: string };

export const httpAop: Aop = {
  async failed(base) {
    const projects = await call<{ id: string }[]>(base, "GET", "/projects");
    const lists = await Promise.all(projects.map((p) => call<Staged[]>(base, "GET", `/projects/${encodeURIComponent(p.id)}/nodes`)));
    const improvements = await call<{ improvements: { node: Staged }[] }>(base, "GET", "/improvements");
    return [...lists.flat(), ...improvements.improvements.map((i) => i.node)].filter((n) => n.stage === "failed").map((n) => n.id);
  },
  async retry(base, node) {
    await call(base, "POST", `/nodes/${encodeURIComponent(node)}/retry`);
  },
};
