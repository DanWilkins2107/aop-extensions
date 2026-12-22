// What the server and the web page agree on.

/** Where the routes are, below AOP's `/api`. */
export const BASE = "/ext/retry-at";

/** The pending restart: agents are paused until `at`, an ISO time. */
export interface Restart {
  at: string;
}

export interface RestartRequest {
  at: string;
}
