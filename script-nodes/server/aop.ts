// The calls the extension makes to AOP's own API.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aopHome } from "./config.js";

/** The parts of AOP's node the extension reads. */
export interface AopNode {
  id: string;
  project_id: string;
  title: string;
  body: string;
  type: string;
  stage: string;
  claimed_by: string | null;
  blocked_by: string[];
  held: boolean;
  invalidated_by_parent: boolean;
}

export interface AopProject {
  id: string;
  name: string;
  repo_path: string | null;
}

export interface NewChild {
  title: string;
  body?: string | undefined;
  type?: string | undefined;
}

export interface Aop {
  /** Null if there's no such node. */
  node(id: string): Promise<AopNode | null>;
  project(id: string): Promise<AopProject | null>;
  /** Creates a child of `parent`, and gives its ID. */
  createChild(parent: AopNode, child: NewChild): Promise<string>;
}

/** The address of the AOP server running in this process, from the record it keeps, or null until it's listening. */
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

export function httpAop(server: () => string | null = ownServer): Aop {
  /** Null for a 404. */
  async function call<T>(method: string, path: string, body?: unknown): Promise<T | null> {
    const base = server();
    if (base === null) throw new Error("AOP isn't listening yet");
    const response = await fetch(`${base}/api${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (response.status === 404) return null;
    if (!response.ok) {
      const message = (payload as { error?: { message?: string } } | null)?.error?.message;
      throw new Error(message ?? `AOP answered ${response.status}`);
    }
    return payload as T;
  }

  return {
    node: (id) => call<AopNode>("GET", `/nodes/${encodeURIComponent(id)}`),
    async project(id) {
      const projects = await call<AopProject[]>("GET", "/projects");
      return projects?.find((project) => project.id === id) ?? null;
    },
    async createChild(parent, child) {
      const path = `/projects/${encodeURIComponent(parent.project_id)}/nodes`;
      const created = await call<{ id: string }>("POST", path, { ...child, parent_id: parent.id, actor: "system" });
      if (created === null) throw new Error("The node or its project is gone");
      return created.id;
    },
  };
}
