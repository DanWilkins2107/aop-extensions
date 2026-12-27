// The routes, under `/api/ext/ab-testing`: start and stop experiments, read their results, and tell
// the launcher what a run's agent starts with.

import type { Context, Route } from "@aop/server";
import { z } from "zod";
import type { State } from "../shared/experiments.js";
import type { Aop } from "./aop.js";
import { assign } from "./assign.js";
import type { Config } from "./config.js";
import { readResults } from "./results.js";
import { type Store, viewOf } from "./store.js";

const MAX_NODES = 200;

const startSchema = z.strictObject({
  name: z.string(),
  project_id: z.string(),
  type: z.string().min(1),
  limit: z.number().int().min(2).max(MAX_NODES).multipleOf(2),
});
const assignSchema = z.strictObject({ run_id: z.string() });

const CODES = { 400: "bad_request", 404: "not_found", 409: "conflict" } as const;

const refuse = (c: Context, message: string, status: keyof typeof CODES = 400): Response =>
  c.json({ error: { code: CODES[status], message } }, status);

export function routes(store: Store, config: () => Config, aop: Aop, now: () => number = Date.now): Route[] {
  const state = (): State => {
    const { path, problem, definitions } = config();
    return { config_path: path, problem, definitions, experiments: store.all().map(viewOf).reverse() };
  };

  return [
    { method: "GET", path: "/state", version: 1, handler: (c) => c.json(state()) },
    {
      method: "POST",
      path: "/experiments",
      version: 1,
      handler: async (c) => {
        const body = startSchema.safeParse(await c.req.json().catch(() => null));
        if (!body.success) return refuse(c, `Give a name, project_id, type, and limit: an even number of nodes from 2 to ${MAX_NODES}`);
        const { name, project_id, type, limit } = body.data;
        const definition = config().definitions.find((one) => one.name === name);
        if (definition === undefined) return refuse(c, `No experiment "${name}" in the config`);
        const project = (await aop.projects()).find((one) => one.id === project_id);
        if (project === undefined) return refuse(c, "No such project");
        const started = store.start(definition, { project: { id: project.id, name: project.name }, type, limit }, now());
        return started ? c.json(state(), 201) : refuse(c, "Another experiment is still taking nodes. Stop it first", 409);
      },
    },
    {
      method: "POST",
      path: "/experiments/:id/stop",
      version: 1,
      handler: (c) => {
        store.stop(c.req.param("id") ?? "", now());
        return c.json(state());
      },
    },
    {
      method: "GET",
      path: "/experiments/:id/results",
      version: 1,
      handler: async (c) => {
        const experiment = store.all().find(({ id }) => id === c.req.param("id"));
        return experiment === undefined ? refuse(c, "No such experiment", 404) : c.json(await readResults(aop, experiment));
      },
    },
    {
      method: "POST",
      path: "/assign",
      version: 1,
      handler: async (c) => {
        const body = assignSchema.safeParse(await c.req.json().catch(() => null));
        return body.success ? c.json(await assign(store, aop, body.data.run_id)) : refuse(c, "Give a run_id");
      },
    },
  ];
}
