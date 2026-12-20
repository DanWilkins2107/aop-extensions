// The routes, under `/api/ext/retry-at`: read, set and cancel a node's pending retry.

import type { Context, Route } from "@aop/server";
import type { Pending } from "../shared/retryAt.js";
import type { Retrier } from "./retrier.js";
import type { Store } from "./store.js";

const ID = /^[0-9a-zA-Z][0-9a-zA-Z-]{0,63}$/;

const refuse = (c: Context, message: string): Response => c.json({ error: { code: "bad_request", message } }, 400);

const pendingOf = (node: string, at: string | undefined): Pending | null => (at === undefined ? null : { node_id: node, at });

export function routes(store: Store, retrier: Retrier, now: () => number = Date.now): Route[] {
  /** The node ID from the path, or null if it isn't one. */
  const nodeOf = (c: Context): string | null => {
    const node = c.req.param("node") ?? "";
    return ID.test(node) ? node : null;
  };

  return [
    {
      method: "GET",
      path: "/nodes/:node",
      version: 1,
      handler: (c) => {
        const node = nodeOf(c);
        if (node === null) return refuse(c, "That isn't a node ID");
        return c.json(pendingOf(node, store.get(node)?.at));
      },
    },
    {
      method: "PUT",
      path: "/nodes/:node",
      version: 1,
      handler: async (c) => {
        const node = nodeOf(c);
        if (node === null) return refuse(c, "That isn't a node ID");
        const body: unknown = await c.req.json().catch(() => null);
        const at = typeof body === "object" && body !== null ? (body as { at?: unknown }).at : undefined;
        const time = typeof at === "string" ? Date.parse(at) : NaN;
        if (Number.isNaN(time)) return refuse(c, "at must be a time, such as 2026-12-20T14:00:00Z");
        if (time <= now()) return refuse(c, "Pick a time in the future");
        const iso = new Date(time).toISOString();
        store.set(node, { at: iso, origin: new URL(c.req.url).origin });
        retrier.arm();
        return c.json(pendingOf(node, iso));
      },
    },
    {
      method: "DELETE",
      path: "/nodes/:node",
      version: 1,
      handler: (c) => {
        const node = nodeOf(c);
        if (node === null) return refuse(c, "That isn't a node ID");
        const removed = store.remove(node);
        retrier.arm();
        return c.json({ removed });
      },
    },
  ];
}
