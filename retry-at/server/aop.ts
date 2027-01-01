// The calls the extension makes to AOP's own API: the failed nodes, and retry.

import type { ServerApi } from "@aop/server";

export interface Aop {
  /** Every failed node, in every project. */
  failed(): Promise<string[]>;
  retry(node: string): Promise<void>;
}

export function localAop(api: ServerApi): Aop {
  async function call<T>(method: string, path: string): Promise<T> {
    const response = await api.fetch(`/api${path}`, { method });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = (payload as { error?: { message?: string } } | null)?.error?.message;
      throw new Error(message ?? `AOP answered ${response.status}`);
    }
    return payload as T;
  }

  type Staged = { id: string; stage: string };

  return {
    async failed() {
      const projects = await call<{ id: string }[]>("GET", "/projects");
      const lists = await Promise.all(projects.map((p) => call<Staged[]>("GET", `/projects/${encodeURIComponent(p.id)}/nodes`)));
      return lists.flat().filter((n) => n.stage === "failed").map((n) => n.id);
    },
    async retry(node) {
      await call("POST", `/nodes/${encodeURIComponent(node)}/retry`);
    },
  };
}
