// The extension's server entry. If it was on when AOP last stopped, it's served again once AOP is up.

import { ownServer } from "./aop.js";
import { createTailscale } from "./cli.js";
import { readConfig } from "./config.js";
import { routes } from "./routes.js";
import { createServing } from "./serving.js";
import { createStore } from "./store.js";

const serving = createServing({ store: createStore(), tailscale: createTailscale(), config: () => readConfig(), server: () => ownServer() });
serving.start();

export default routes(serving);
