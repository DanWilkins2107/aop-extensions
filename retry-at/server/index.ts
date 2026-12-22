// The extension's server entry. The pending restart is kept on disk and re-armed when AOP starts,
// so it survives a restart.

import { httpAop, ownServer } from "./aop.js";
import { createRestarter } from "./restarter.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

const store = createStore();
const restarter = createRestarter(store, { aop: httpAop, server: () => ownServer() });
// Loaded once, when AOP starts: pauses again until a pending restart, or fires one already due.
restarter.arm();

export default routes(store, restarter);
