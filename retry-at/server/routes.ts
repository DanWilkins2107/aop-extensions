// The routes, under `/api/ext/retry-at`: list, add and remove the queued restarts,
// and restart straight away.

import type { Context, Route } from "@aop/server";
import type { Restarts } from "../shared/restarts.js";
import type { Restarter } from "./restarter.js";
import type { Store } from "./store.js";

const refuse = (c: Context, message: string): Response => c.json({ error: { code: "bad_request", message } }, 400);

export function routes(store: Store, restarter: Restarter, now: () => number = Date.now): Route[] {
  const current = (): Restarts => ({ times: store.get().times });

  return [
    {
      method: "GET",
      path: "/restarts",
      version: 1,
      handler: (c) => c.json(current()),
    },
    {
      method: "POST",
      path: "/restarts",
      version: 1,
      handler: async (c) => {
        const body: unknown = await c.req.json().catch(() => null);
        const at = typeof body === "object" && body !== null ? (body as { at?: unknown }).at : undefined;
        const time = typeof at === "string" ? Date.parse(at) : NaN;
        if (Number.isNaN(time)) return refuse(c, "at must be a time, such as 2026-12-20T14:00:00Z");
        if (time <= now()) return refuse(c, "Pick a time in the future");
        restarter.add(new Date(time).toISOString(), new URL(c.req.url).origin);
        return c.json(current());
      },
    },
    {
      method: "POST",
      path: "/restarts/now",
      version: 1,
      handler: async (c) => {
        try {
          await restarter.restartNow(new URL(c.req.url).origin);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          return c.json({ error: { code: "unreachable", message: `Couldn't list the failed nodes: ${reason}` } }, 502);
        }
        return c.json(current());
      },
    },
    {
      method: "DELETE",
      path: "/restarts/:at",
      version: 1,
      handler: (c) => {
        restarter.remove(c.req.param("at") ?? "");
        return c.json(current());
      },
    },
  ];
}
