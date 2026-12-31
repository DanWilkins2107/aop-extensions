// The proxy between `tailscale serve` and AOP. AOP only answers to its own local address, so this checks
// that a request came through Tailscale from someone allowed, then forwards it under that address.

import { createServer, type IncomingMessage, request as httpRequest, type Server, type ServerResponse } from "node:http";
import { pipeline } from "node:stream";

export const HOSTNAME = "127.0.0.1";

/** What each request is checked against, read afresh for each one. */
export interface Gate {
  /** The host AOP is served as, such as `pc.tail1234.ts.net`, with a port unless it's 443. Null while not served. */
  host(): string | null;
  /** The logins let in, in lower case. */
  allowed(): readonly string[];
  /** AOP's own address, or null if it isn't up. */
  target(): string | null;
}

/** Headers about one connection, which mustn't be passed on to another. */
const HOP_BY_HOP = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];

/** Why the request is refused, or null to let it through. */
export function refusal({ headers }: Pick<IncomingMessage, "headers">, gate: Gate): string | null {
  const host = gate.host();
  if (host === null || headers.host?.toLowerCase() !== host) return "This isn't the address AOP is served at";
  if (headers.origin !== undefined && headers.origin.toLowerCase() !== `https://${host}`) return "Cross-origin requests are not allowed";
  // Funnel is the public internet. Its requests carry no login either, so this only gives the better reason.
  if (headers["tailscale-funnel-request"] !== undefined) return "AOP can't be used through Tailscale Funnel";
  const login = headers["tailscale-user-login"];
  if (typeof login !== "string" || login === "") return "Tailscale didn't say who you are. Tagged devices have no login, so can't be let in";
  if (!gate.allowed().includes(login.toLowerCase())) return `${login} isn't allowed to use AOP. Add it to tailscale.yaml on the machine AOP runs on`;
  return null;
}

function endToEnd(headers: IncomingMessage["headers"]): IncomingMessage["headers"] {
  const named = String(headers.connection ?? "").toLowerCase().split(",").map((name) => name.trim());
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.includes(name) && !named.includes(name)));
}

function answer(res: ServerResponse, status: number, code: string, message: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  // AOP's own error shape, so its web app can show the message.
  res.writeHead(status, { "content-type": "application/json", connection: "close" });
  res.end(JSON.stringify({ error: { code, message } }));
}

function forward(req: IncomingMessage, res: ServerResponse, target: string): void {
  const { hostname, port, host, origin } = new URL(target);
  const headers = endToEnd(req.headers);
  headers.host = host;
  if (headers.origin !== undefined) headers.origin = origin;
  // A body of unknown length has to stay chunked.
  if (req.headers["transfer-encoding"] !== undefined) headers["transfer-encoding"] = "chunked";

  const upstream = httpRequest({ hostname, port, method: req.method, path: req.url, headers }, (reply) => {
    res.writeHead(reply.statusCode ?? 502, endToEnd(reply.headers));
    // Event streams can be quiet for a while after their headers.
    res.flushHeaders();
    pipeline(reply, res, () => {});
  });
  upstream.on("error", (error) => answer(res, 502, "unreachable", `Couldn't reach AOP: ${error.message}`));
  // Such as a phone closing the page, which must end AOP's side of an event stream.
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

export function createProxy(gate: Gate): Server {
  return createServer((req, res) => {
    // Such as a client that went away mid-answer.
    res.on("error", () => {});
    const refused = refusal(req, gate);
    if (refused !== null) return answer(res, 403, "forbidden", refused);
    const target = gate.target();
    if (target === null) return answer(res, 502, "unreachable", "AOP isn't up yet");
    try {
      forward(req, res, target);
    } catch (error) {
      // Such as a header Node won't send on.
      answer(res, 502, "unreachable", `Couldn't reach AOP: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
