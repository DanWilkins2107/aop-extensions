// What the page and the server agree on.

export const BASE = "/ext/tailscale";

/** What's stopping AOP being served, or null if Tailscale is ready. */
export type TailscaleProblem = "missing" | "not_running" | "signed_out" | "stopped" | "no_https" | "unreadable";

export interface State {
  /** Whether you've turned it on, whatever's happened since. */
  on: boolean;
  /** The address to open on your phone, or null while AOP isn't being served. */
  url: string | null;
  tailscale: { problem: TailscaleProblem | null; message: string };
  /** Why AOP isn't served though it's on, or is still served though it's off. */
  problem: string | null;
  config: {
    path: string;
    problem: string | null;
    /** The logins let in. */
    allow: string[];
  };
  /** The login this machine is signed in to Tailscale with. */
  login: string | null;
}
