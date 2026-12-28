// The routes, under `/api/ext/ab-testing`: list the running experiments, read every experiment's
// results, and tell the launcher what a run's agent starts with.

import type { Context, Route } from "@aop/server";
import { z } from "zod";
import type { Side, State } from "../shared/experiments.js";
import type { Aop } from "./aop.js";
import { assign } from "./assign.js";
import type { Config } from "./config.js";
import { readResults } from "./results.js";
import { isSame, type Store } from "./store.js";

const assignSchema = z.strictObject({ run_id: z.string() });

const refuse = (c: Context, message: string): Response => c.json({ error: { code: "bad_request", message } }, 400);

export function routes(store: Store, config: () => Config, aop: Aop, now: () => number = Date.now): Route[] {
  const state = (): State => {
    const { path, problem, definitions } = config();
    const stored = store.all();
    const experiments = definitions.map((definition) => {
      const found = stored.find((one) => isSame(one, definition));
      const sides = Object.values(found?.sides ?? {});
      const count = (wanted: Side) => sides.filter((side) => side === wanted).length;
      return { ...definition, started_at: found?.started_at ?? null, joined: { a: count("a"), b: count("b") } };
    });
    return { config_path: path, problem, experiments };
  };

  return [
    { method: "GET", path: "/state", version: 1, handler: (c) => c.json(state()) },
    {
      method: "GET",
      path: "/results",
      version: 1,
      handler: async (c) => c.json(await readResults(aop, store.all(), config().definitions)),
    },
    {
      method: "POST",
      path: "/assign",
      version: 1,
      handler: async (c) => {
        const body = assignSchema.safeParse(await c.req.json().catch(() => null));
        if (!body.success) return refuse(c, "Give a run_id");
        return c.json(await assign(store, config().definitions, aop, body.data.run_id, now()));
      },
    },
  ];
}
