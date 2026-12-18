/**
 * The workflow engine's egress proxy (#1153).
 *
 * WHY. The per-step guards (http-egress.ts) cover the HTTP, GraphQL, SMTP and
 * SFTP steps and the engine's file download. A community piece's own HTTP
 * client, or a CODE step's `fetch`, connects wherever it is pointed: the
 * cloud metadata service, the daemon's own address, a private network on a
 * hosted install. The engine therefore starts with HTTP_PROXY and HTTPS_PROXY
 * pointing here, and every client that honours them (Bun's fetch, axios, and
 * so most pieces) is held to the same rule: `destinationAllowed`, under the
 * install's policy and with the machine's own addresses refused.
 *
 * HOW. A forward proxy on 127.0.0.1. `CONNECT host:port` (https) and
 * absolute-form requests (`GET http://host/path`, plain http) are both
 * resolved here once; every address the name resolves to must be allowed, and
 * the connection goes to the address that was checked, so a name that
 * resolves differently a second time changes nothing. The one exception is
 * the daemon's sandbox API, which the engine and its pieces call by design
 * (`allowLocal`). A refusal answers 403 with `X-Jarvis-Egress: refused` and
 * a reason; nothing is sent to the destination.
 *
 * WHAT IT DOES NOT COVER. Code that ignores the proxy env: Bun's node:http and
 * node:https without an agent, WebSockets, raw sockets (node:net, node:tls),
 * UDP. The per-step guards still apply to their steps; anything else reaches
 * the network directly. Hosted operators should also block link-local
 * addresses at the network layer (docs/SELF_HOSTING.md).
 */

import { lookup as dnsLookup } from "node:dns";
import { connect as netConnect, createServer, isIP, type AddressInfo, type Server, type Socket } from "node:net";
import { canonicalAddress, destinationAllowed, ownAddresses, type EgressPolicy } from "./http-egress";

/** All addresses of a name, as `dns.lookup(name, { all: true })` gives them. */
export type ResolveAll = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export interface EgressProxyOptions {
  policy: EgressPolicy;
  /** Addresses and ports on this machine the engine may reach: the sandbox API. */
  allowLocal?: ReadonlyArray<{ host: string; port: number }>;
  /** The machine's own addresses, read per request (they change). Default `ownAddresses()`. */
  own?: () => ReadonlySet<string>;
  /** Tests only. */
  resolve?: ResolveAll;
  /** Tests only: connect to a checked address. */
  connect?: (address: string, port: number) => Socket;
  log?: (message: string) => void;
  /** How long a client may take to send its request head. */
  headTimeoutMs?: number;
}

export interface EgressProxy {
  /** `http://127.0.0.1:<port>`, for HTTP_PROXY and HTTPS_PROXY. */
  url: string;
  port: number;
  close(): Promise<void>;
}

/** The response header a refusal carries, so a caller can tell it from the destination's own 403. */
export const EGRESS_REFUSED_HEADER = "X-Jarvis-Egress";

const MAX_HEAD_BYTES = 64 * 1024;
const CONNECT_TIMEOUT_MS = 30_000;

const defaultResolve: ResolveAll = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
  });

export class EgressDecisionError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** `host` and `port` of a CONNECT authority or an http URL; null when it is not one. */
export function parseTarget(method: string, target: string): { host: string; port: number; path: string } | null {
  if (method === "CONNECT") {
    const m = /^(\[[0-9A-Fa-f:.]+\]|[^\s:[\]/]+):(\d{1,5})$/.exec(target);
    if (!m) return null;
    const port = Number(m[2]);
    return port > 0 && port < 65536 ? { host: m[1]!.replace(/^\[(.*)\]$/, "$1"), port, path: "" } : null;
  }
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || url.username || url.password) return null;
  const port = url.port ? Number(url.port) : 80;
  return { host: url.hostname.replace(/^\[(.*)\]$/, "$1"), port, path: `${url.pathname}${url.search}` };
}

/**
 * Where to connect for `host:port`, or an EgressDecisionError saying why not.
 * Every address the name resolves to must be allowed (a name with one bad
 * address is refused whole, as the per-step guard does); the first is used.
 */
export async function decideDestination(
  host: string,
  port: number,
  opts: Pick<EgressProxyOptions, "policy" | "allowLocal" | "own" | "resolve">,
): Promise<string> {
  const literal = isIP(host) ? canonicalAddress(host) : null;
  if (literal && opts.allowLocal?.some((l) => canonicalAddress(l.host) === literal && l.port === port)) return literal;
  if (!literal && host.toLowerCase() === "localhost" && opts.allowLocal?.some((l) => l.port === port && canonicalAddress(l.host) === "127.0.0.1")) {
    return "127.0.0.1";
  }
  let addresses: string[];
  if (literal) {
    addresses = [literal];
  } else {
    try {
      addresses = (await (opts.resolve ?? defaultResolve)(host)).map((a) => a.address);
    } catch (e) {
      throw new EgressDecisionError(`could not resolve ${host}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`, 502);
    }
    if (addresses.length === 0) throw new EgressDecisionError(`${host} resolved to no address`, 502);
  }
  const own = (opts.own ?? (() => ownAddresses()))();
  const refused = addresses.find((a) => !destinationAllowed(a, opts.policy, own));
  if (refused !== undefined) {
    const rule = opts.policy === "public-only" ? "public addresses only" : "no loopback, link-local, metadata or own addresses";
    throw new EgressDecisionError(`${host} (${refused}) is not a destination workflows may reach (${rule})`, 403);
  }
  return addresses[0]!;
}

function respond(sock: Socket, status: number, reason: string, message: string, refused: boolean): void {
  const body = `${message}\n`;
  const head =
    `HTTP/1.1 ${status} ${reason}\r\n` +
    (refused ? `${EGRESS_REFUSED_HEADER}: refused\r\n` : "") +
    `Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n`;
  sock.end(head + body);
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request", 403: "Forbidden", 408: "Request Timeout", 431: "Request Header Fields Too Large",
  501: "Not Implemented", 502: "Bad Gateway",
};

/** A header line's lower-case name; "" for a line with no colon, which names nothing. */
function headerName(line: string): string {
  const colon = line.indexOf(":");
  return colon < 0 ? "" : line.slice(0, colon).trim().toLowerCase();
}

/**
 * `lines` without the headers `names` lists, and without the folded
 * continuation lines (starting with a space or tab) of a header it drops,
 * which would otherwise fold into the header before them.
 *
 * Only these fixed names go. The names a `Connection` header lists are kept
 * on purpose, against RFC 9110 7.6.1: honouring `Connection: Content-Length`
 * or `Connection: Transfer-Encoding` is how a peer gets a proxy to strip the
 * framing it forwards raw (strip smuggling). Do not "fix" that.
 */
function withoutHeaders(lines: string[], names: ReadonlySet<string>): string[] {
  const kept: string[] = [];
  let dropping = false;
  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (!dropping) kept.push(line);
      continue;
    }
    dropping = names.has(headerName(line));
    if (!dropping) kept.push(line);
  }
  return kept;
}

const REQUEST_DROPPED = new Set(["proxy-connection", "proxy-authorization", "connection", "keep-alive"]);
const RESPONSE_DROPPED = new Set(["connection", "keep-alive", "proxy-connection"]);

/**
 * The request head to send on for an absolute-form request: origin-form
 * request line, no proxy headers, and `Connection: close`, so a client that
 * reuses its proxy connection for another host opens a new one (that request
 * would otherwise reach this host).
 */
export function rewriteHead(method: string, path: string, version: string, headerLines: string[]): string {
  return [`${method} ${path || "/"} ${version}`, ...withoutHeaders(headerLines, REQUEST_DROPPED), "Connection: close", "", ""].join("\r\n");
}

/**
 * A response head as the client gets it from this proxy: the destination's
 * own `Connection` and `Keep-Alive` headers replaced by `Connection: close`.
 * The proxy forwards one request per client connection and closes it after
 * the answer, and a server that does not keep a connection open must say so
 * (RFC 9112 9.6). Bun.serve does not echo the close it was sent, so without
 * this a pooling client (Bun's fetch) kept the connection and sent its next
 * request into one the proxy was closing: ECONNRESET, a failed step.
 * `head` is everything before the empty line; its lines may end in a bare LF,
 * which clients accept, and come out ending in CRLF.
 */
export function rewriteResponseHead(head: string): string {
  const [statusLine = "", ...headerLines] = head.split(/\r?\n/);
  return [statusLine, ...withoutHeaders(headerLines, RESPONSE_DROPPED), "Connection: close", "", ""].join("\r\n");
}

/** A status line `pipeClosingResponse` rewrites after; anything else passes raw. */
const STATUS_LINE = /^HTTP\/1\.[01] (\d{3})(?: [^\r\n]*)?\r?$/;

/**
 * Pipes a plain http answer to the client with its final head rewritten by
 * `rewriteResponseHead`. A head ends at the first empty line, CRLF or bare LF.
 * An interim 1xx head (100 Continue, 103) passes as it is and the next head is
 * read; a 101 and its bytes pass as they are. Bytes that do not start with a
 * status line pass raw, unrewritten: the proxy does not judge the answer.
 * A head past MAX_HEAD_BYTES, or an upstream that closes before its head
 * ended, is answered 502 (as the request side answers 431), not a bare reset.
 * Returns whether the relay owns the client's end: until the head has
 * passed (an upstream close or error then becomes this 502) and after the
 * 502, the caller must not reset the client.
 */
function pipeClosingResponse(upstream: Socket, client: Socket, host: string): () => boolean {
  let buffered = Buffer.alloc(0);
  let piped = false;
  let answered = false;
  const fail = (message: string): void => {
    if (piped || answered) return;
    answered = true;
    upstream.off("data", onData);
    respond(client, 502, STATUS_TEXT[502]!, `Jarvis egress proxy: ${message}`, false);
    upstream.destroy();
  };
  const passRest = (): void => {
    piped = true;
    upstream.off("data", onData);
    if (buffered.length > 0) client.write(buffered);
    upstream.pipe(client);
  };
  const onData = (chunk: Buffer): void => {
    buffered = Buffer.concat([buffered, chunk]);
    for (;;) {
      const text = buffered.toString("latin1");
      const lineEnd = text.indexOf("\n");
      if (lineEnd !== -1 && !STATUS_LINE.test(text.slice(0, lineEnd))) return passRest();
      const end = /\r?\n\r?\n/.exec(text);
      if (!end) {
        if (buffered.length > MAX_HEAD_BYTES) fail(`response head from ${host} too large`);
        return;
      }
      const head = text.slice(0, end.index);
      const status = Number(STATUS_LINE.exec(head.slice(0, lineEnd))![1]);
      if (status >= 100 && status < 200 && status !== 101) {
        client.write(buffered.subarray(0, end.index + end[0].length));
        buffered = buffered.subarray(end.index + end[0].length);
        continue;
      }
      if (status !== 101) {
        client.write(rewriteResponseHead(head), "latin1");
        buffered = buffered.subarray(end.index + end[0].length);
      }
      return passRest();
    }
  };
  upstream.on("data", onData);
  upstream.once("close", () => fail(`${host} closed the connection before its response head ended`));
  return () => answered || !piped;
}

export async function startEgressProxy(opts: EgressProxyOptions): Promise<EgressProxy> {
  const sockets = new Set<Socket>();
  const log = opts.log ?? ((m: string) => console.warn(m));
  const recent = new Map<string, number>();
  const logRefusal = (message: string): void => {
    // Once a minute per message: piece code in a loop must not flood the log.
    const now = Date.now();
    if ((recent.get(message) ?? 0) > now - 60_000) return;
    if (recent.size > 1000) recent.clear();
    recent.set(message, now);
    log(`[egress-proxy] refused: ${message}`);
  };
  const connect = opts.connect ?? ((address: string, port: number) => netConnect({ host: address, port }));

  const handle = (client: Socket): void => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    let buffered = Buffer.alloc(0);
    const headTimer = setTimeout(() => respond(client, 408, STATUS_TEXT[408]!, "request head not received in time", false), opts.headTimeoutMs ?? 10_000);
    headTimer.unref?.();
    client.once("close", () => clearTimeout(headTimer));
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf("\r\n\r\n");
      if (end === -1) {
        if (buffered.length > MAX_HEAD_BYTES) {
          clearTimeout(headTimer);
          client.off("data", onData);
          respond(client, 431, STATUS_TEXT[431]!, "request head too large", false);
        }
        return;
      }
      clearTimeout(headTimer);
      client.off("data", onData);
      client.pause();
      const head = buffered.subarray(0, end).toString("latin1");
      const rest = buffered.subarray(end + 4);
      void forward(client, head, rest);
    };
    client.on("data", onData);
  };

  const forward = async (client: Socket, head: string, rest: Buffer): Promise<void> => {
    const [requestLine = "", ...headerLines] = head.split("\r\n");
    const parts = requestLine.split(" ");
    const [method = "", target = "", version = ""] = parts;
    if (parts.length !== 3 || !/^HTTP\/1\.[01]$/.test(version)) {
      respond(client, 400, STATUS_TEXT[400]!, "not an HTTP/1.x proxy request", false);
      return;
    }
    const parsed = parseTarget(method, target);
    if (!parsed) {
      const message = method === "CONNECT"
        ? `CONNECT needs host:port, got ${JSON.stringify(target.slice(0, 200))}`
        : `this proxy forwards http:// URLs and CONNECT only, got ${JSON.stringify(target.slice(0, 200))}`;
      respond(client, method === "CONNECT" ? 400 : 501, STATUS_TEXT[method === "CONNECT" ? 400 : 501]!, message, false);
      return;
    }
    let address: string;
    try {
      address = await decideDestination(parsed.host, parsed.port, opts);
    } catch (e) {
      const err = e instanceof EgressDecisionError ? e : new EgressDecisionError(String(e), 502);
      if (err.status === 403) logRefusal(`${method} ${parsed.host}:${parsed.port}: ${err.message}`);
      respond(client, err.status, STATUS_TEXT[err.status] ?? "Error", `Jarvis egress proxy: ${err.message}`, err.status === 403);
      return;
    }
    if (client.destroyed) return;
    const upstream = connect(address, parsed.port);
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
    let connected = false;
    // Whether the plain-http response relay owns the client's end (its head
    // has not passed yet, or the relay answered 502): then the upstream's
    // close or error must not reset the client.
    let relayOwnsClient = (): boolean => false;
    const connectTimer = setTimeout(() => upstream.destroy(new Error("connect timed out")), CONNECT_TIMEOUT_MS);
    connectTimer.unref?.();
    upstream.on("error", (err) => {
      clearTimeout(connectTimer);
      if (!connected) respond(client, 502, STATUS_TEXT[502]!, `Jarvis egress proxy: could not connect to ${parsed.host}:${parsed.port}: ${(err as NodeJS.ErrnoException).code ?? err.message}`, false);
      else if (!relayOwnsClient()) client.destroy();
    });
    upstream.once("connect", () => {
      clearTimeout(connectTimer);
      connected = true;
      if (method === "CONNECT") {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (rest.length > 0) upstream.write(rest);
      } else {
        // The head and the body bytes that came with it in ONE write. In one
        // set of local probes Bun.serve (1.4.2, 1.4.4) left a few connections
        // in tens of thousands unanswered when a `Connection: close` head and
        // its body arrived in two writes; a later probe of 60,000 saw none,
        // so the rate is unconfirmed. One write costs nothing either way.
        upstream.write(Buffer.concat([Buffer.from(rewriteHead(method, parsed.path, version, headerLines), "latin1"), rest]));
      }
      client.pipe(upstream);
      if (method === "CONNECT") upstream.pipe(client);
      else relayOwnsClient = pipeClosingResponse(upstream, client, parsed.host);
      client.on("close", () => upstream.destroy());
      upstream.on("close", () => { if (!relayOwnsClient()) client.destroy(); });
      client.resume();
    });
  };

  const server: Server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
