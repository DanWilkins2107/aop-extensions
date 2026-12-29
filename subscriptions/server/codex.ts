// Codex's limits, from its own app server, which answers `account/rateLimits/read` without a session or any
// usage. So they're right even after you've used Codex yourself.

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import type { Limits, LimitWindow } from "../shared/subscriptions.js";

const TIMEOUT_MS = 20_000;
/** How long it gets to exit once its input closes. */
const EXIT_MS = 3_000;
/** A limit over a longer time than this is the weekly one. */
const DAY_MINUTES = 24 * 60;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** The limits in the answer to `account/rateLimits/read`. */
export function limitsFrom(result: unknown, now: number): Limits | null {
  if (!isObject(result)) return null;
  const byId = isObject(result["rateLimitsByLimitId"]) ? result["rateLimitsByLimitId"]["codex"] : undefined;
  const snapshot = isObject(byId) ? byId : result["rateLimits"];
  if (!isObject(snapshot)) return null;
  const limits: Limits = { at: new Date(now).toISOString(), five_hour: null, weekly: null };
  for (const window of [snapshot["primary"], snapshot["secondary"]]) {
    if (!isObject(window) || typeof window["usedPercent"] !== "number" || typeof window["windowDurationMins"] !== "number") continue;
    const resets = window["resetsAt"];
    const read: LimitWindow = { used: window["usedPercent"], resets_at: typeof resets === "number" ? new Date(resets * 1000).toISOString() : null };
    limits[window["windowDurationMins"] > DAY_MINUTES ? "weekly" : "five_hour"] = read;
  }
  return limits.five_hour === null && limits.weekly === null ? null : limits;
}

/** Ends the app server, which exits as its input closes, and the shell it's in. */
function end(child: ChildProcessWithoutNullStreams): void {
  child.stdin.end();
  const kill = setTimeout(() => {
    if (process.platform === "win32") spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
    else child.kill();
  }, EXIT_MS);
  child.once("exit", () => clearTimeout(kill));
}

/** Asks Codex for the limits of the account `env` points at. Rejects if it can't say. */
export function readCodexLimits(env: Record<string, string>, command = "codex app-server", timeoutMs = TIMEOUT_MS): Promise<Limits> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      // npm installs `codex` on Windows as a batch file, which only a shell can run.
      shell: true,
      cwd: homedir(),
      env: { ...process.env, ...env, NoDefaultCurrentDirectoryInExePath: "1" },
      windowsHide: true,
    });
    const settle = (act: () => void) => {
      clearTimeout(timer);
      act();
      end(child);
    };
    const fail = (reason: string) => settle(() => reject(new Error(reason)));
    const timer = setTimeout(() => fail("it didn't answer in time"), timeoutMs);
    const send = (message: Json) => child.stdin.write(`${JSON.stringify(message)}\n`);

    child.once("error", (error) => fail(error.message));
    child.once("exit", (code) => fail(`it exited with code ${code}`));
    child.stdin.on("error", () => {});
    child.stderr.resume();
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (!isObject(message) || (message["id"] !== 1 && message["id"] !== 2)) return;
      if (isObject(message["error"])) return fail(String(message["error"]["message"]));
      if (message["id"] === 1) {
        send({ method: "initialized" });
        send({ id: 2, method: "account/rateLimits/read" });
        return;
      }
      const limits = limitsFrom(message["result"], Date.now());
      if (limits === null) fail("it reported no 5-hour or weekly limit");
      else settle(() => resolve(limits));
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "aop_subscriptions", title: "AOP subscriptions", version: "1.0.0" } } });
  });
}
