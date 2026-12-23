// The extension's server entry. The queued restarts are kept on disk and re-armed when AOP starts,
// so they survive a restart.

import { httpAop, ownServer } from "./aop.js";
import { createRestarter } from "./restarter.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

const store = createStore();
const restarter = createRestarter(store, { aop: httpAop, server: () => ownServer() });
// Loaded once, when AOP starts: waits for the next queued restart, or fires any already due.
restarter.arm();

export default routes(store, restarter);
