// The routes, under `/api/ext/improvements`. Proposals are only stored: `save` alone writes real files,
// only for a human, and no tool calls it.

import type { Context, Route } from "@aop/server";
import { z } from "zod";
import type { Improvements } from "./improvements.js";
import { Refusal } from "./refusal.js";

const RUN_ID_HEADER = "x-aop-run-id";

const nonBlank = z.string().refine((text) => text.trim() !== "", "can't be blank");
const captureBody = z.strictObject({ body: nonBlank, source: z.strictObject({ node_id: nonBlank, message_id: nonBlank }).optional() });
const proposeBody = z.strictObject({ path: nonBlank, content: z.string().max(1_000_000, "must be at most 1,000,000 characters") });
const withdrawBody = z.strictObject({ path: nonBlank });
const saveBody = z.strictObject({ reviewed: z.array(z.strictObject({ path: nonBlank, revision: nonBlank })).max(10_000) });

async function read<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (parsed.success) return parsed.data;
  throw new Refusal(400, "bad_request", parsed.error.issues.map((issue) => `${issue.path.join(".") || "The body"}: ${issue.message}`).join("; "));
}

/** Every tool that writes sends its run's ID, and the page never does. */
const actorOf = (c: Context) => (c.req.header(RUN_ID_HEADER)?.trim() ? "agent" : "human");

const nodeOf = (c: Context) => c.req.param("node") ?? "";

/** Runs `handle`, answering refusals in AOP's error shape. */
const guarded =
  (handle: (c: Context) => Promise<Response>) =>
  async (c: Context): Promise<Response> => {
    try {
      return await handle(c);
    } catch (error) {
      if (error instanceof Refusal) return c.json({ error: { code: error.code, message: error.message } }, error.status);
      throw error;
    }
  };

export function routes(improvements: Improvements): Route[] {
  const route = (method: Route["method"], path: string, handle: (c: Context) => Promise<Response>): Route => ({ method, path, version: 1, handler: guarded(handle) });
  return [
    route("GET", "/project", async (c) => c.json(await improvements.project())),
    route("POST", "/capture", async (c) => c.json(await improvements.capture(await read(c, captureBody)), 201)),
    route("GET", "/nodes/:node", async (c) => c.json(await improvements.state(nodeOf(c)))),
    route("GET", "/nodes/:node/proposals", async (c) => c.json(await improvements.improvement(nodeOf(c)))),
    route("PUT", "/nodes/:node/proposals", async (c) => c.json(await improvements.propose(nodeOf(c), await read(c, proposeBody), actorOf(c)))),
    route("DELETE", "/nodes/:node/proposals", async (c) => {
      await improvements.withdraw(nodeOf(c), (await read(c, withdrawBody)).path, actorOf(c));
      return c.json({ ok: true });
    }),
    route("POST", "/nodes/:node/save", async (c) => c.json(await improvements.save(nodeOf(c), await read(c, saveBody), actorOf(c)))),
  ];
}
