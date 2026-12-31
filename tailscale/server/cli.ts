// The calls to the `tailscale` command: how it is, and the `tailscale serve` entries on this machine.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { TailscaleProblem } from "../shared/tailscale.js";
import type { Published } from "./store.js";

/** `serve` waits for ever if the tailnet needs a feature turned on first. */
const TIMEOUT_MS = 15_000;

export interface Result {
  /** Null if the command isn't there. */
  code: number | null;
  stdout: string;
  stderr: string;
}
export type Run = (args: readonly string[]) => Promise<Result>;

/** Tailscale's installer puts it here, which a PATH from before it was installed won't have. */
function command(): string {
  const installed = join(process.env["ProgramFiles"] ?? "C:\\Program Files", "Tailscale", "tailscale.exe");
  return process.platform === "win32" && existsSync(installed) ? installed : "tailscale";
}

const run: Run = (args) =>
  new Promise((resolve) => {
    // On Windows, the variable stops a `tailscale.exe` in the current folder running in place of the real one.
    const env = { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" };
    execFile(command(), [...args], { env, timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error === null) return resolve({ code: 0, stdout, stderr });
      if (error.code === "ENOENT") return resolve({ code: null, stdout, stderr });
      const code = typeof error.code === "number" ? error.code : 1;
      return resolve({ code, stdout, stderr: stderr || (error.killed ? "It took too long to answer" : error.message) });
    });
  });

export interface Status {
  problem: TailscaleProblem | null;
  message: string;
  /** This machine's Tailscale name, such as `pc.tail1234.ts.net`, in lower case. */
  name: string | null;
  login: string | null;
}

/** The parts read of `tailscale status --json`. */
interface RawStatus {
  BackendState?: string;
  Self?: { DNSName?: string; UserID?: number } | null;
  CertDomains?: string[] | null;
  User?: Record<string, { LoginName?: string }> | null;
}

/** The parts read of `tailscale serve status --json`, which is `null` with nothing served. */
export interface ServeConfig {
  TCP?: Record<string, unknown> | null;
  /** By `name:port`. */
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> | null }> | null;
  AllowFunnel?: Record<string, boolean> | null;
  /** Those of `tailscale serve` commands still running in a terminal. */
  Foreground?: Record<string, ServeConfig> | null;
}

const said = ({ stdout, stderr }: Result): string => [stderr.trim(), stdout.trim()].filter(Boolean).join("\n") || "no output";

function readStatus(raw: RawStatus): Status {
  const name = raw.Self?.DNSName?.replace(/\.$/, "").toLowerCase() || null;
  const login = raw.User?.[String(raw.Self?.UserID)]?.LoginName ?? null;
  const not = (problem: TailscaleProblem, message: string): Status => ({ problem, message, name, login });
  switch (raw.BackendState) {
    case "Running":
      break;
    case "Stopped":
      return not("stopped", "Tailscale is disconnected. Connect it from its tray icon, or run: tailscale up");
    case "NeedsLogin":
      return not("signed_out", "Tailscale is signed out. Sign in from its tray icon, or run: tailscale up");
    case "NeedsMachineAuth":
      return not("signed_out", "This machine is waiting to be approved in Tailscale's admin console.");
    default:
      return not("not_running", "Tailscale is still starting.");
  }
  if (name === null) return not("unreadable", "Tailscale gave this machine no name. Turn on MagicDNS in Tailscale's admin console: https://login.tailscale.com/admin/dns");
  if (!raw.CertDomains?.length) {
    return not("no_https", "HTTPS isn't enabled for your tailnet. Turn on HTTPS certificates in Tailscale's admin console: https://login.tailscale.com/admin/dns");
  }
  return { problem: null, message: `Connected as ${name}`, name, login };
}

export function createTailscale(exec: Run = run) {
  /** Runs a command that has to work. */
  const must = async (args: readonly string[]): Promise<string> => {
    const result = await exec(args);
    if (result.code !== 0) throw new Error(`tailscale ${args.join(" ")} failed: ${said(result)}`);
    return result.stdout;
  };

  return {
    async status(): Promise<Status> {
      const result = await exec(["status", "--json"]);
      const not = (problem: TailscaleProblem, message: string): Status => ({ problem, message, name: null, login: null });
      if (result.code === null) return not("missing", "Tailscale isn't installed. Get it from https://tailscale.com/download, then sign in.");
      if (result.code !== 0) return not("not_running", `Tailscale isn't running: ${said(result)}`);
      try {
        return readStatus(JSON.parse(result.stdout) as RawStatus);
      } catch {
        return not("unreadable", "Couldn't read Tailscale's status.");
      }
    },

    async serveConfig(): Promise<ServeConfig> {
      return (JSON.parse((await must(["serve", "status", "--json"])) || "null") as ServeConfig | null) ?? {};
    },

    /** Adds the entry, to the tailnet only. Returns what the command said: it can succeed without adding anything. */
    add: ({ httpsPort, target }: Published): Promise<string> => must(["serve", "--bg", "--yes", `--https=${httpsPort}`, "--set-path=/", target]),

    /** Removes only what's at `/` on that port, and none of its other paths. */
    async remove({ httpsPort }: Published): Promise<void> {
      await must(["serve", "--yes", `--https=${httpsPort}`, "--set-path=/", "off"]);
    },
  };
}

export type Tailscale = ReturnType<typeof createTailscale>;

/** Whether `entry` is in the config, just as this extension added it. */
export const holds = (config: ServeConfig, { name, httpsPort, target }: Published): boolean =>
  config.Web?.[`${name}:${httpsPort}`]?.Handlers?.["/"]?.Proxy === target;

/** Whether anything at all uses the port, in the background or from a terminal. */
export function uses(config: ServeConfig, port: number): boolean {
  const named = [...Object.keys(config.Web ?? {}), ...Object.keys(config.AllowFunnel ?? {})];
  return (
    config.TCP?.[String(port)] !== undefined ||
    named.some((hostPort) => hostPort.endsWith(`:${port}`)) ||
    Object.values(config.Foreground ?? {}).some((one) => uses(one, port))
  );
}
