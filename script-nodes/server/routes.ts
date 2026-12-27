// The routes, under `/api/ext/script-nodes`: what there is to run, and which node runs what.

import type { Context, Route } from "@aop/server";
import { SCRIPT_TYPE, type ScriptsState } from "../shared/scripts.js";
import type { Aop } from "./aop.js";
import type { ScriptConfig } from "./config.js";
import type { Store } from "./store.js";

const refuse = (c: Context, message: string): Response => c.json({ error: { code: "bad_request", message } }, 400);

export function routes(store: Store, config: () => ScriptConfig, aop: Aop): Route[] {
  const state = (): ScriptsState => {
    const { path, problem, scripts } = config();
    const nodes = Object.entries(store.all()).map(([id, { script, last_run }]) => [id, { script, last_run }] as const);
    return { config_path: path, problem, scripts, nodes: Object.fromEntries(nodes) };
  };

  return [
    { method: "GET", path: "/state", version: 1, handler: (c) => c.json(state()) },
    {
      method: "PUT",
      path: "/nodes/:id",
      version: 1,
      handler: async (c) => {
        const id = c.req.param("id") ?? "";
        const body: unknown = await c.req.json().catch(() => null);
        const script = typeof body === "object" && body !== null ? (body as { script?: unknown }).script : undefined;
        if (script === null) {
          store.remove(id);
          return c.json(state());
        }
        if (typeof script !== "string" || !config().scripts.some(({ name }) => name === script)) {
          return refuse(c, "script must be the name of a configured script, or null");
        }
        const node = await aop.node(id);
        if (node?.type !== SCRIPT_TYPE) return refuse(c, `Only a node of type "${SCRIPT_TYPE}" can run a script`);
        store.pick(id, script);
        return c.json(state());
      },
    },
  ];
}
