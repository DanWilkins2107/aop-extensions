// The extension's server entry: one route, `/api/ext/claude-usage/usage`.

import type { Route } from "@aop/server";
import { createReader } from "./reader.js";

const reader = createReader();

const routes: Route[] = [{ method: "GET", path: "/usage", version: 1, handler: async (c) => c.json(await reader.read()) }];

export default routes;
