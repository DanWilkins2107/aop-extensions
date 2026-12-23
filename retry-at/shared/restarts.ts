// What the server and the web page agree on.

/** Where the routes are below AOP's `/api`, and the page below its root. */
export const BASE = "/ext/retry-at";

/** When failed agents restart: ISO times in UTC, soonest first. */
export interface Restarts {
  times: string[];
}

export interface RestartRequest {
  at: string;
}
