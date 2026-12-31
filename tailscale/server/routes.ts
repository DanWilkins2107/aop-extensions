// The routes, under `/api/ext/tailscale`. Each answers with how things now are.

import type { Route } from "@aop/server";
import type { Serving } from "./serving.js";

export function routes(serving: Serving): Route[] {
  const turn = (path: string, on: boolean): Route => ({
    method: "POST",
    path,
    version: 1,
    handler: async (c) => {
      await serving.turn(on);
      return c.json(await serving.state());
    },
  });
  return [{ method: "GET", path: "/state", version: 1, handler: async (c) => c.json(await serving.state()) }, turn("/on", true), turn("/off", false)];
}
