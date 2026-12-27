// The extension's server entry.

import { httpAop } from "./aop.js";
import { readConfig } from "./config.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

export default routes(createStore(), () => readConfig(), httpAop());
