// The extension's server entry: its say in how agents run, and its routes.

import type { AgentPolicy } from "@aop/server";
import { readCodexLimits } from "./codex.js";
import { configPath, createConfig } from "./config.js";
import { createFile } from "./file.js";
import { createPolicy } from "./policy.js";
import { routes } from "./routes.js";
import { createStore } from "./store.js";

const policy = createPolicy({ config: createConfig(), store: createStore(), readCodex: (env) => readCodexLimits(env) });

export const agents: AgentPolicy = policy.agents;

export default routes(policy, createFile(configPath()));
