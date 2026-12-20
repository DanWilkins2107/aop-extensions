// The extension's server entry. Pending retries are kept on disk and re-armed when AOP starts, so
// they survive a restart.

import { createRetrier } from "./retrier.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

const store = createStore();
const retrier = createRetrier(store);
// Loaded once, when AOP starts: picks up the retries pending from before, firing any already due.
retrier.arm();

export default routes(store, retrier);
