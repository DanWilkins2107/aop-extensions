// The routes, under `/api/ext/pr-evidence`: list a node's evidence, upload a file (whole, or in
// parts when it's too big for one request), serve it, record a reviewer's verdict on it, hide it, and clear it.
// The reviewer can also mark a node's evidence viewed, so only files uploaded later show as new.

import type { Context, Route } from "@aop/server";
import type { HideRequest, PartRequest, UploadRequest, VerdictRequest } from "../shared/evidence.js";
import { createStore, Refusal, type Store } from "./store.js";

const RUN_ID_HEADER = "x-aop-run-id";

/** AOP's own error shape, which its tools and pages read. */
function failure(c: Context, error: unknown): Response {
  if (error instanceof Refusal) {
    const code = error.status === 404 ? "not_found" : error.status === 413 ? "payload_too_large" : "bad_request";
    return c.json({ error: { code, message: error.message } }, error.status);
  }
  throw error;
}

async function bodyOf(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Refusal(400, "The body must be a JSON object");
  return body as Record<string, unknown>;
}

function uploadOf(body: Record<string, unknown>): UploadRequest {
  const { name, data, upload, caption } = body;
  if (typeof name !== "string") throw new Refusal(400, "name must be a string");
  if ((typeof data === "string") === (typeof upload === "string")) throw new Refusal(400, "Send one of data or upload, as a string");
  if (caption !== undefined && typeof caption !== "string") throw new Refusal(400, "caption must be a string");
  const extra = caption !== undefined ? { caption } : {};
  return typeof data === "string" ? { name, data, ...extra } : { name, upload: upload as string, ...extra };
}

function partOf(body: Record<string, unknown>): PartRequest {
  const { upload, data } = body;
  if (typeof data !== "string") throw new Refusal(400, "data must be a string");
  if (upload !== undefined && typeof upload !== "string") throw new Refusal(400, "upload must be a string");
  return { data, ...(upload !== undefined ? { upload } : {}) };
}

function hideOf(body: Record<string, unknown>): HideRequest {
  const { prefix } = body;
  if (typeof prefix !== "string") throw new Refusal(400, "prefix must be a string");
  return { prefix };
}

function verdictOf(body: Record<string, unknown>): VerdictRequest {
  const { status, comment } = body;
  if (status !== null && status !== "approved" && status !== "rejected") throw new Refusal(400, 'status must be "approved", "rejected" or null');
  if (comment !== undefined && typeof comment !== "string") throw new Refusal(400, "comment must be a string");
  return { status, ...(comment !== undefined ? { comment } : {}) };
}

/** Runs `handle`, answering the store's refusals in AOP's error shape. */
const guarded =
  (handle: (c: Context) => Response | Promise<Response>) =>
  async (c: Context): Promise<Response> => {
    try {
      return await handle(c);
    } catch (error) {
      return failure(c, error);
    }
  };

export function routes(store: Store): Route[] {
  return [
    {
      method: "GET",
      path: "/nodes/:node/items",
      version: 1,
      handler: guarded((c) => c.json(store.list(c.req.param("node") ?? ""))),
    },
    {
      method: "POST",
      path: "/nodes/:node/items",
      version: 1,
      handler: guarded(async (c) => {
        const upload = uploadOf(await bodyOf(c));
        const item = store.upload(c.req.param("node") ?? "", { ...upload, runId: c.req.header(RUN_ID_HEADER) ?? null });
        return c.json(item, 201);
      }),
    },
    {
      method: "DELETE",
      path: "/nodes/:node/items",
      version: 1,
      handler: guarded((c) => c.json({ removed: store.clear(c.req.param("node") ?? "", c.req.query("prefix") ?? "") })),
    },
    {
      method: "POST",
      path: "/nodes/:node/hide",
      version: 1,
      handler: guarded(async (c) => {
        const { prefix } = hideOf(await bodyOf(c));
        return c.json({ hidden: store.hide(c.req.param("node") ?? "", prefix) });
      }),
    },
    {
      method: "POST",
      path: "/nodes/:node/parts",
      version: 1,
      handler: guarded(async (c) => {
        const { upload, data } = partOf(await bodyOf(c));
        return c.json(store.part(c.req.param("node") ?? "", upload ?? null, data));
      }),
    },
    {
      method: "GET",
      path: "/nodes/:node/items/:item/file",
      version: 1,
      handler: guarded((c) => {
        const { item, bytes } = store.file(c.req.param("node") ?? "", c.req.param("item") ?? "");
        const headers: Record<string, string> = { "content-type": item.mime, "cache-control": "no-store" };
        // A prototype's scripts run, but in an origin of their own, so they can't call AOP's API.
        if (item.kind === "html" || item.mime === "image/svg+xml") headers["content-security-policy"] = "sandbox allow-scripts";
        return new Response(new Uint8Array(bytes), { headers });
      }),
    },
    {
      method: "GET",
      path: "/nodes/:node/viewed",
      version: 1,
      handler: guarded((c) => c.json(store.viewed(c.req.param("node") ?? ""))),
    },
    {
      method: "PUT",
      path: "/nodes/:node/viewed",
      version: 1,
      handler: guarded((c) => c.json(store.markViewed(c.req.param("node") ?? ""))),
    },
    {
      method: "PUT",
      path: "/nodes/:node/items/:item/verdict",
      version: 1,
      handler: guarded(async (c) => {
        const { status, comment } = verdictOf(await bodyOf(c));
        return c.json(store.judge(c.req.param("node") ?? "", c.req.param("item") ?? "", status, comment ?? ""));
      }),
    },
  ];
}

export default routes(createStore());
