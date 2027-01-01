// The extension's server entry. Loaded once, when AOP starts.

import type { ServerApi } from "@aop/server";
import { localAop } from "./aop.js";
import { readConfig } from "./config.js";
import { createImprovements } from "./improvements.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

const config = readConfig();
if (typeof config === "string") console.warn(`Improvements aren't set up. ${config}`);

export default function createRoutes(api: ServerApi) {
  return routes(createImprovements({ aop: localAop(api), store: createStore() }));
}
