import { createServer, type IncomingHttpHeaders, type IncomingMessage, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProxy } from "../server/proxy.js";

const HOST = "pc.tail1234.ts.net";
const LOGIN = "dan@example.com";
const GOOD = { host: HOST, "tailscale-user-login": LOGIN };

let aop: Server;
let proxy: Server;
let host: string | null;
let allowed: string[];
let up: boolean;
let seen: { method: string | undefined; url: string | undefined; headers: IncomingHttpHeaders; body: string }[];
let streamClosed: Promise<void>;

const listen = (server: Server) => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const portOf = (server: Server) => (server.address() as AddressInfo).port;
const close = (server: Server) =>
  new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });

async function text(stream: IncomingMessage): Promise<string> {
  let all = "";
  for await (const chunk of stream) all += String(chunk);
  return all;
}

const open = (headers: Record<string, string>, { method = "GET", path = "/api/nodes?x=1", body = "" } = {}) =>
  new Promise<IncomingMessage>((resolve, reject) => {
    request({ host: "127.0.0.1", port: portOf(proxy), method, path, headers }, resolve).on("error", reject).end(body);
  });

async function call(headers: Record<string, string>, options?: Parameters<typeof open>[1]) {
  const response = await open(headers, options);
  return { status: response.statusCode, headers: response.headers, body: await text(response) };
}

beforeEach(async () => {
  host = HOST;
  allowed = [LOGIN];
  up = true;
  seen = [];
  let closed = () => {};
  streamClosed = new Promise((resolve) => (closed = resolve));
  aop = createServer(async (req, res) => {
    if (req.url === "/api/events") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: ready\ndata: {}\n\n");
      res.on("close", closed);
      return;
    }
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: await text(req) });
    res.writeHead(201, { "content-type": "application/json", "x-aop": "yes" }).end('{"ok":true}');
  });
  await listen(aop);
  proxy = createProxy({ host: () => host, allowed: () => allowed, target: () => (up ? `http://127.0.0.1:${portOf(aop)}` : null) });
  await listen(proxy);
});
afterEach(() => Promise.all([close(proxy), close(aop)]));

describe("who's let in", () => {
  it.each([
    ["another Host", { ...GOOD, host: "evil.example" }],
    ["the local address as Host", { ...GOOD, host: "127.0.0.1:4320" }],
    ["the right name on another port", { ...GOOD, host: `${HOST}:8443` }],
    ["another Origin", { ...GOOD, origin: "https://evil.example" }],
    ["the right name over http as Origin", { ...GOOD, origin: `http://${HOST}` }],
    ["a null Origin", { ...GOOD, origin: "null" }],
    ["no login", { host: HOST }],
    ["an empty login", { ...GOOD, "tailscale-user-login": "" }],
    ["a login not on the allowlist", { ...GOOD, "tailscale-user-login": "eve@example.com" }],
    ["Funnel", { ...GOOD, "tailscale-funnel-request": "?1" }],
  ])("refuses %s", async (_what, headers) => {
    const response = await call(headers);
    expect(response.status).toBe(403);
    expect(JSON.parse(response.body).error.code).toBe("forbidden");
    expect(seen).toEqual([]);
  });

  it("refuses everyone with an empty allowlist, or while not served", async () => {
    allowed = [];
    expect((await call(GOOD)).status).toBe(403);
    allowed = [LOGIN];
    host = null;
    expect((await call(GOOD)).status).toBe(403);
    expect(seen).toEqual([]);
  });

  it("ignores the case of the Host and login", async () => {
    expect((await call({ host: HOST.toUpperCase(), "tailscale-user-login": "Dan@Example.com" })).status).toBe(201);
  });
});

describe("forwarding", () => {
  it("rewrites Host and Origin to AOP's own, and passes on the rest", async () => {
    const headers = { ...GOOD, origin: `https://${HOST}`, "content-type": "application/json", connection: "x-hop", "x-hop": "1" };
    const response = await call(headers, { method: "POST", body: '{"title":"é"}' });

    const local = `127.0.0.1:${portOf(aop)}`;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "POST", url: "/api/nodes?x=1", body: '{"title":"é"}' });
    expect(seen[0]?.headers).toMatchObject({ host: local, origin: `http://${local}`, "content-type": "application/json" });
    expect(seen[0]?.headers["x-hop"]).toBeUndefined();
    expect(response).toMatchObject({ status: 201, body: '{"ok":true}' });
    expect(response.headers["x-aop"]).toBe("yes");
  });

  it("adds no Origin to a request without one", async () => {
    await call(GOOD);
    expect(seen[0]?.headers.origin).toBeUndefined();
  });

  it("streams events as they come, and ends AOP's side when the client goes", async () => {
    const response = await open(GOOD, { path: "/api/events" });
    expect(response.headers["content-type"]).toBe("text/event-stream");
    // AOP never ends this response, so any data here was streamed.
    const first = await new Promise((resolve) => response.once("data", (chunk) => resolve(String(chunk))));
    expect(first).toBe("event: ready\ndata: {}\n\n");
    response.on("error", () => {});
    response.destroy();
    await streamClosed;
  });

  it("answers 502 while AOP can't be reached", async () => {
    up = false;
    expect((await call(GOOD)).status).toBe(502);
    up = true;
    const port = portOf(aop);
    await close(aop);
    proxy.removeAllListeners("request");
    proxy.on("request", createProxy({ host: () => host, allowed: () => allowed, target: () => `http://127.0.0.1:${port}` }).listeners("request")[0] as () => void);
    expect((await call(GOOD)).status).toBe(502);
  });
});
