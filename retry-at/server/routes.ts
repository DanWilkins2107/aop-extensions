// The routes, under `/api/ext/retry-at`: read, set and cancel the pending restart.

import type { Context, Route } from "@aop/server";
import type { Restart } from "../shared/restartAt.js";
import type { Restarter } from "./restarter.js";
import type { Store } from "./store.js";

const refuse = (c: Context, message: string): Response => c.json({ error: { code: "bad_request", message } }, 400);

const originOf = (c: Context) => new URL(c.req.url).origin;

export function routes(store: Store, restarter: Restarter, now: () => number = Date.now): Route[] {
  const current = (): Restart | null => {
    const entry = store.get();
    return entry === null ? null : { at: entry.at };
  };

  return [
    {
      method: "GET",
      path: "/restart",
      version: 1,
      handler: (c) => c.json(current()),
    },
    {
      method: "PUT",
      path: "/restart",
      version: 1,
      handler: async (c) => {
        const body: unknown = await c.req.json().catch(() => null);
        const at = typeof body === "object" && body !== null ? (body as { at?: unknown }).at : undefined;
        const time = typeof at === "string" ? Date.parse(at) : NaN;
        if (Number.isNaN(time)) return refuse(c, "at must be a time, such as 2026-12-20T14:00:00Z");
        if (time <= now()) return refuse(c, "Pick a time in the future");
        await restarter.schedule(new Date(time).toISOString(), originOf(c));
        return c.json(current());
      },
    },
    {
      method: "DELETE",
      path: "/restart",
      version: 1,
      handler: async (c) => c.json({ removed: await restarter.cancel(originOf(c)) }),
    },
  ];
}
