import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTailscale, type Result, type ServeConfig } from "../server/cli.js";
import { readConfig } from "../server/config.js";
import { createServing, type Serving } from "../server/serving.js";
import { createStore, type Store } from "../server/store.js";

const NAME = "pc.tail1234.ts.net";
const LOGIN = "dan@example.com";
const RUNNING = { BackendState: "Running", Self: { DNSName: `${NAME}.`, UserID: 7 }, CertDomains: [NAME], User: { "7": { LoginName: LOGIN } } };
const OTHER = { Proxy: "http://127.0.0.1:3000" };

let root: string;
let port: number;
let store: Store;
let serving: Serving;
let up: boolean;
let status: object;
let serve: ServeConfig | null;
let commands: string[];
let override: ((args: readonly string[]) => Result | null) | null;

const ok = (stdout = ""): Result => ({ code: 0, stdout, stderr: "" });

/** Keeps a serve config as the real command does. */
async function fakeCli(args: readonly string[]): Promise<Result> {
  const special = override?.(args) ?? null;
  if (special !== null) return special;
  const line = args.join(" ");
  if (line === "status --json") return ok(JSON.stringify(status));
  if (line === "serve status --json") return ok(JSON.stringify(serve));
  commands.push(line);
  const https = /--https=(\d+)/.exec(line)?.[1] ?? "";
  const key = `${NAME}:${https}`;
  serve ??= {};
  serve.TCP ??= {};
  serve.Web ??= {};
  const handlers = (serve.Web[key] ??= { Handlers: {} }).Handlers ?? {};
  if (args.at(-1) === "off") {
    delete handlers["/"];
    if (Object.keys(handlers).length === 0) {
      delete serve.Web[key];
      delete serve.TCP[https];
    }
  } else {
    handlers["/"] = { Proxy: String(args.at(-1)) };
    serve.TCP[https] = { HTTPS: true };
  }
  return ok();
}

const newServing = () =>
  createServing({ store, tailscale: createTailscale(fakeCli), config: () => readConfig(root), server: () => (up ? "http://127.0.0.1:1" : null), warn: () => {} });
const turn = async (on: boolean) => {
  await serving.turn(on);
  return serving.state();
};
const listen = (server: Server, on: number) => new Promise<void>((resolve) => server.listen(on, "127.0.0.1", resolve));
/** The proxy's answer, or null if nothing listens. */
const knock = () =>
  new Promise<number | null>((resolve) => {
    request({ host: "127.0.0.1", port, headers: { host: NAME, "tailscale-user-login": LOGIN } }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    })
      .on("error", () => resolve(null))
      .end();
  });

beforeEach(async () => {
  const probe = createServer();
  await listen(probe, 0);
  port = (probe.address() as AddressInfo).port;
  await new Promise((resolve) => probe.close(resolve));

  root = mkdtempSync(join(tmpdir(), "tailscale-"));
  writeFileSync(join(root, "tailscale.yaml"), `allow: [Dan@Example.com]\nport: ${port}\n`);
  store = createStore(join(root, "data"));
  up = true;
  status = RUNNING;
  serve = null;
  commands = [];
  override = null;
  serving = newServing();
});
afterEach(() => {
  serving.stop();
  rmSync(root, { recursive: true, force: true });
});

describe("turning on and off", () => {
  it("is off until turned on", async () => {
    expect(await serving.state()).toMatchObject({ on: false, url: null, problem: null, login: LOGIN });
    expect(commands).toEqual([]);
    expect(await knock()).toBeNull();
  });

  it("serves the proxy to the tailnet, then removes just that", async () => {
    expect(await turn(true)).toMatchObject({ on: true, url: `https://${NAME}/`, problem: null, config: { allow: [LOGIN] } });
    expect(commands).toEqual([`serve --bg --yes --https=443 --set-path=/ http://127.0.0.1:${port}`]);
    // Through the proxy to an AOP that isn't there.
    expect(await knock()).toBe(502);

    expect(await turn(false)).toMatchObject({ on: false, url: null, problem: null });
    expect(commands.slice(1)).toEqual(["serve --yes --https=443 --set-path=/ off"]);
    expect(serve).toEqual({ TCP: {}, Web: {} });
    expect(await knock()).toBeNull();
  });

  it("leaves other entries alone, on another port", async () => {
    const theirs = () => ({ TCP: { "443": { HTTPS: true } }, Web: { [`${NAME}:443`]: { Handlers: { "/": OTHER } } } });
    serve = theirs();
    expect((await turn(true)).url).toBe(`https://${NAME}:8443/`);
    await turn(false);
    expect(serve).toEqual(theirs());
  });

  it("says so when every port is used, whether by Funnel or from a terminal", async () => {
    const before = { TCP: { "443": {} }, AllowFunnel: { [`${NAME}:8443`]: true }, Foreground: { session: { TCP: { "10443": {} } } } };
    serve = structuredClone(before);
    const state = await turn(true);
    expect(state.url).toBeNull();
    expect(state.problem).toContain("Other tailscale serve entries use ports 443, 8443, 10443");
    expect(serve).toEqual(before);
  });

  it("doesn't remove an entry someone has since pointed elsewhere", async () => {
    await turn(true);
    const web = serve?.Web?.[`${NAME}:443`];
    if (web) web.Handlers = { "/": OTHER };
    commands = [];
    await turn(false);
    expect(commands).toEqual([]);
    expect(store.get()).toEqual({ on: false, published: null });
  });

  it("removes its entry later if Tailscale couldn't be reached to turn off", async () => {
    await turn(true);
    override = () => ({ code: 1, stdout: "", stderr: "failed to connect" });
    expect((await turn(false)).problem).toContain("failed to connect");
    expect(await knock()).toBeNull();
    override = null;
    expect((await serving.state()).problem).toBeNull();
    expect(serve).toEqual({ TCP: {}, Web: {} });
  });

  it("says so when the command works but adds nothing", async () => {
    override = (args) => (args.includes("--bg") ? ok("Serve is not enabled on your tailnet.") : null);
    expect(await turn(true)).toMatchObject({ url: null, problem: "tailscale serve didn't add AOP: Serve is not enabled on your tailnet." });
  });
});

describe("restarting AOP", () => {
  it("carries on with the entry it had", async () => {
    await turn(true);
    serving.stop();
    serving = newServing();
    commands = [];
    expect((await serving.state()).url).toBe(`https://${NAME}/`);
    expect(commands).toEqual([]);
  });

  it("touches nothing until this process is the AOP that's up", async () => {
    up = false;
    await turn(true);
    expect(commands).toEqual([]);
    expect(await knock()).toBeNull();
  });

  it("never serves a port something else has, and recovers once it's free", async () => {
    await turn(true);
    serving.stop();
    const old = createServer((_req, res) => res.end());
    await expect.poll(knock).toBeNull();
    await listen(old, port);

    serving = newServing();
    const state = await serving.state();
    expect(state).toMatchObject({ on: true, url: null });
    expect(state.problem).toContain(`Couldn't listen on port ${port}`);
    expect(serve).toEqual({ TCP: {}, Web: {} });

    old.closeAllConnections();
    await new Promise((resolve) => old.close(resolve));
    expect(await serving.state()).toMatchObject({ url: `https://${NAME}/`, problem: null });
  });
});

describe("Tailscale's problems", () => {
  it.each([
    ["signed_out", { BackendState: "NeedsLogin" }],
    ["stopped", { ...RUNNING, BackendState: "Stopped" }],
    ["not_running", { BackendState: "Starting" }],
    ["no_https", { ...RUNNING, CertDomains: null }],
  ])("reports %s, and adds nothing", async (problem, raw) => {
    status = raw;
    expect(await turn(true)).toMatchObject({ on: true, url: null, tailscale: { problem } });
    expect(commands).toEqual([]);
  });

  it("reports it missing", async () => {
    override = () => ({ code: null, stdout: "", stderr: "" });
    expect(await turn(true)).toMatchObject({ url: null, tailscale: { problem: "missing" } });
  });
});

describe("tailscale.yaml", () => {
  const write = (text: string) => writeFileSync(join(root, "tailscale.yaml"), text);

  it("lets nobody in when it's missing, empty or wrong", () => {
    rmSync(join(root, "tailscale.yaml"));
    expect(readConfig(root)).toMatchObject({ problem: null, allow: [], port: 4320 });
    write("allow:\n");
    expect(readConfig(root)).toMatchObject({ problem: null, allow: [], port: 4320 });
    write(`allow: ${LOGIN}\n`);
    expect(readConfig(root)).toMatchObject({ problem: expect.stringContaining("allow"), allow: [], port: null });
  });

  it.each([4317, 4319])("refuses AOP's own port %i", (own) => {
    write(`port: ${own}\n`);
    expect(readConfig(root)).toMatchObject({ problem: "port: must not be one of AOP's own ports", port: null });
  });
});
