// The calls the extension makes to AOP's own API.

import type { ServerApi } from "@aop/server";

/** The parts of AOP's node the extension reads. */
export interface AopNode {
  id: string;
  project_id: string;
  title: string;
  stage: string;
  turn: "agent" | "human" | null;
}

export interface AopProject {
  id: string;
  name: string;
}

export interface AopMessage {
  id: string;
  body: string;
}

/** A file AOP's settings and process pages edit. */
export interface AopConfigFile {
  path: string;
  kind: "config" | "stages" | "prompt";
}

export interface Aop {
  /** Null if there's no such node. */
  node(id: string): Promise<AopNode | null>;
  projects(): Promise<AopProject[]>;
  messages(node: string): Promise<AopMessage[]>;
  configFiles(): Promise<AopConfigFile[]>;
  /** Creates a node at the start of the project's process, as the human. */
  createNode(project: string, node: { title: string; body: string }): Promise<{ id: string }>;
  post(node: string, body: string): Promise<void>;
  finish(node: string): Promise<void>;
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

  /** For what must be there. */
  async function must<T>(method: string, path: string, body?: unknown): Promise<T> {
    const answer = await call<T>(method, path, body);
    if (answer === null) throw new Error(`AOP has no ${path}`);
    return answer;
  }

  const nodePath = (id: string) => `/nodes/${encodeURIComponent(id)}`;
  return {
    node: (id) => call<AopNode>("GET", nodePath(id)),
    projects: () => must<AopProject[]>("GET", "/projects"),
    messages: async (node) => (await call<AopMessage[]>("GET", `${nodePath(node)}/messages`)) ?? [],
    configFiles: () => must<AopConfigFile[]>("GET", "/config/files"),
    createNode: (project, node) => must<{ id: string }>("POST", `/projects/${encodeURIComponent(project)}/nodes`, { ...node, actor: "human" }),
    async post(node, body) {
      await must("POST", `${nodePath(node)}/messages`, { body, author: "human" });
    },
    async finish(node) {
      await must("POST", `${nodePath(node)}/move`, { stage: "done" });
    },
  };
}
