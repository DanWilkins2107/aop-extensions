// The calls the extension makes to AOP's own API.

import type { ServerApi } from "@aop/server";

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

export function localAop(api: ServerApi): Aop {
  /** Null for a 404. */
  async function call<T>(method: string, path: string, body?: unknown): Promise<T | null> {
    const response = await api.fetch(`/api${path}`, {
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
