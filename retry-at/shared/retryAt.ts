// What the server and the web page agree on.

/** Where the routes are, below AOP's `/api`. */
export const BASE = "/ext/retry-at";

/** A node's pending retry. */
export interface Pending {
  node_id: string;
  /** When it retries, as an ISO time. */
  at: string;
}

export interface ScheduleRequest {
  at: string;
}
