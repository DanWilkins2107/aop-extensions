// The extension's server entry: its say in how agents run, and one route, `/api/ext/subscriptions/state`.

import type { AgentPolicy, Route } from "@aop/server";
import { readCodexLimits } from "./codex.js";
import { createConfig } from "./config.js";
import { createPolicy } from "./policy.js";
import { createStore } from "./store.js";

const policy = createPolicy({ config: createConfig(), store: createStore(), readCodex: (env) => readCodexLimits(env) });

export const agents: AgentPolicy = policy.agents;

const routes: Route[] = [{ method: "GET", path: "/state", version: 1, handler: (c) => c.json(policy.state()) }];

export default routes;
