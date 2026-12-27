// The extension's server entry. Loaded once, when AOP starts, which starts the timer.

import { httpAop, ownServer } from "./aop.js";
import { aopHome, readScripts } from "./config.js";
import { routes } from "./routes.js";
import { runScript } from "./run.js";
import { createRunner } from "./runner.js";
import { createStore } from "./store.js";

/** How often to look for scripts that are due. */
const TICK_MS = 5_000;

const store = createStore();
const aop = httpAop();
const config = () => readScripts();
// Scripts run in the config file's folder, so it can name one by a relative path.
const runner = createRunner(store, { aop, config, run: (script, input) => runScript(script, input, aopHome()) });

const timer = setInterval(() => {
  // Nothing can run until AOP is listening.
  if (ownServer() !== null) runner.tick().catch((error: unknown) => console.error(error));
}, TICK_MS);
// It mustn't keep the process alive once AOP stops.
timer.unref();

export default routes(store, config, aop);
