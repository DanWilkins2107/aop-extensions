// The extension's server entry. The queued restarts are kept on disk and re-armed when AOP starts,
// so they survive a restart.

import type { ServerApi } from "@aop/server";
import { localAop } from "./aop.js";
import { createRestarter } from "./restarter.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

export default function createRoutes(api: ServerApi) {
  const store = createStore();
  const restarter = createRestarter(store, { aop: localAop(api), ready: api.ready });
  // Loaded once, when AOP starts: waits for the next queued restart, or fires any already due.
  restarter.arm();

  return routes(store, restarter);
}
