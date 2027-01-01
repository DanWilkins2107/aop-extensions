// The extension's server entry.

import type { ServerApi } from "@aop/server";
import { localAop } from "./aop.js";
import { readConfig } from "./config.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

export default function createRoutes(api: ServerApi) {
  return routes(createStore(), () => readConfig(), localAop(api));
}
