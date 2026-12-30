// The routes, under `/api/ext/subscriptions`. Every save answers with the file as it now is.

import type { Context, Route } from "@aop/server";
import { z } from "zod";
import type { SaveFileRequest, SaveLimitsRequest } from "../shared/subscriptions.js";
import { Refusal, type SubscriptionsFile } from "./file.js";
import type { Policy } from "./policy.js";

const percent = z.number().min(0).max(100).nullable();
const limits = z.strictObject({
  max: z.strictObject({ five_hour: percent, weekly: percent }),
  max_agents: z.number().int().min(0).nullable(),
});
const limitsBody: z.ZodType<SaveLimitsRequest> = z.strictObject({ name: z.string(), limits, base: limits });
const fileBody: z.ZodType<SaveFileRequest> = z.strictObject({ content: z.string().max(1_000_000), base: z.string().nullable() });

async function read<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (parsed.success) return parsed.data;
  throw new Refusal(400, parsed.error.issues.map((issue) => `${issue.path.join(".") || "The body"}: ${issue.message}`).join("; "));
}

/** Runs `save`, answering refusals in AOP's error shape. */
const saving =
  (file: SubscriptionsFile, save: (c: Context) => Promise<void>) =>
  async (c: Context): Promise<Response> => {
    try {
      await save(c);
      return c.json(file.view());
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return c.json({ error: { code: error.status === 400 ? "bad_request" : "refused", message: error.message } }, error.status);
    }
  };

export function routes(policy: Policy, file: SubscriptionsFile): Route[] {
  return [
    { method: "GET", path: "/state", version: 1, handler: (c) => c.json(policy.state()) },
    { method: "GET", path: "/file", version: 1, handler: (c) => c.json(file.view()) },
    { method: "PUT", path: "/file", version: 1, handler: saving(file, async (c) => file.save(await read(c, fileBody))) },
    { method: "PUT", path: "/limits", version: 1, handler: saving(file, async (c) => file.saveLimits(await read(c, limitsBody))) },
  ];
}
