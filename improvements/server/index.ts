// The extension's server entry. Loaded once, when AOP starts.

import { httpAop } from "./aop.js";
import { readConfig } from "./config.js";
import { createImprovements } from "./improvements.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

const config = readConfig();
if (typeof config === "string") console.warn(`Improvements aren't set up. ${config}`);

export default routes(createImprovements({ aop: httpAop(), store: createStore() }));
