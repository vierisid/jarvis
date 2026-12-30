/**
 * The connection to a custom connector: the official MCP client over HTTP, or
 * over a program started on this computer.
 *
 * WHERE IT MAY CONNECT. The owner types the address, the model never does, so
 * this is wider than a workflow's HTTP step in one way: a self-hosted Pillow
 * may reach a server on its own computer when the address says so literally
 * (localhost, 127.0.0.1, ::1). Everything else follows http-egress.ts: a
 * hosted Pillow reaches public addresses only, cloud metadata is never
 * reached, and a name is checked by the same lookup the connection uses.
 * Plain http is refused on the public internet because it would send the key
 * unencrypted.
 *
 * WHAT A STARTED PROGRAM GETS. The allowlisted environment (subprocess-env.ts)
 * plus the variables the owner typed: never Pillow's own keys. A hosted
 * Pillow, and one started with --no-local-tools, starts no program.
 */
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { homedir } from 'node:os';
import { Readable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { sanitizedEnv } from '../util/subprocess-env.ts';
import { assertHostAllowed, classifyAddress, destinationAllowed, EgressRefusedError, guardedLookup, type EgressPolicy } from '../workflows/runtime/http-egress.ts';
import { savedAccount, SignInNeeded, type Account } from './sign-in.ts';
import { connectorFingerprint, type Connector, type ConnectorConfig, type ConnectorTool } from './store.ts';

const HTTP_CONNECT_MS = 20_000;
/** A first start can download the program (npx, uvx). */
const STDIO_CONNECT_MS = 90_000;
const CALL_MS = 120_000;
const IDLE_MS = 5 * 60_000;
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

export type ConnectorHost = {
  policy: EgressPolicy;
  /** False on a hosted install and under --no-local-tools. */
  localPrograms: boolean;
  /** Pillow's own port, which a connector may not point back at. */
  ownPort: number | null;
};

/** A failure in words the owner can act on. The server's own text never enters it. */
export class ConnectorError extends Error {
  constructor(readonly kind: 'refused' | 'unreachable' | 'not_allowed' | 'not_started' | 'signed_out', message: string) { super(message); }
}

const bare = (hostname: string) => hostname.replace(/^\[(.*)\]$/u, '$1');
const loopback = (address: string) => /^127\./u.test(address) || address === '::1' || /^::ffff:127\./iu.test(address);
export const namesThisComputer = (hostname: string) => bare(hostname) === 'localhost' || loopback(bare(hostname));

export function connectorFetch(host: ConnectorHost) {
  return async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const local = host.policy === 'private-allowed' && namesThisComputer(url.hostname);
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    if (local && port === host.ownPort) throw new ConnectorError('not_allowed', 'This is the address of Pillow itself.');
    const allowed = (address: string) => local ? loopback(address)
      : destinationAllowed(address, host.policy) && (url.protocol === 'https:' || classifyAddress(address) === 'private');
    assertHostAllowed(url.hostname, host.policy, allowed);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = init.body === undefined || init.body === null ? null : String(init.body);
    if (body !== null) headers['content-length'] = String(Buffer.byteLength(body));
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const answer = await new Promise<IncomingMessage>((done, fail) => {
      const req = send(url, { method: init.method ?? 'GET', headers, signal: init.signal ?? undefined, agent: false,
        lookup: guardedLookup(host.policy, undefined, allowed) as never }, done);
      req.on('error', fail);
      req.end(body ?? undefined);
    });
    let size = 0;
    answer.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_RESPONSE_BYTES) answer.destroy(new Error('response too large')); });
    answer.pause();
    const status = answer.statusCode ?? 502;
    const replyHeaders = new Headers();
    for (const [key, value] of Object.entries(answer.headers)) if (value !== undefined) replyHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
    const empty = status === 204 || status === 205 || status === 304;
    if (empty) answer.resume();
    // A redirect is handed back as it is: the client follows one only within the same origin.
    return new Response(empty ? null : Readable.toWeb(answer) as unknown as ReadableStream, { status, headers: replyHeaders });
  };
}

function plainError(error: unknown, config: ConnectorConfig): ConnectorError {
  if (error instanceof ConnectorError) return error;
  if (error instanceof SignInNeeded) return new ConnectorError('signed_out', `${config.name} no longer accepts the sign-in. Sign in again in Connections.`);
  for (let at: unknown = error, depth = 0; at && depth < 5; at = (at as { cause?: unknown }).cause, depth++) {
    if (at instanceof EgressRefusedError || (at as { code?: unknown }).code === 'ERR_EGRESS_REFUSED') {
      return new ConnectorError('not_allowed', 'Pillow does not connect to this address. Use an https address.');
    }
  }
  const code = (error as { code?: unknown }).code;
  if (code === 401 || code === 403 || (error as Error)?.name === 'UnauthorizedError') {
    return new ConnectorError('refused', config.transport === 'http' && config.headers.length
      ? 'The server did not accept this key. Check the header and try again.'
      : 'This server asks for a key. Add it as a header, for example Authorization with the value Bearer and your key.');
  }
  if (config.transport === 'stdio') return new ConnectorError('not_started', 'This program did not start as a connector. Check the command and its arguments.');
  return new ConnectorError('unreachable', 'This server did not answer as a connector. Check the URL.');
}

async function open(config: ConnectorConfig, host: ConnectorHost, account?: Account): Promise<Client> {
  if (config.transport === 'stdio' && !host.localPrograms) throw new ConnectorError('not_allowed', 'This Pillow cannot start programs. Use a server URL instead.');
  const client = new Client({ name: 'pillow', version: '1.0.0' });
  const transport = config.transport === 'http'
    ? new StreamableHTTPClientTransport(new URL(config.url), { fetch: connectorFetch(host) as never, authProvider: account,
      requestInit: { headers: Object.fromEntries(config.headers.map(({ key, value }) => [key, value])) } })
    : new StdioClientTransport({ command: config.command, args: config.args, cwd: homedir(), stderr: 'ignore',
      env: { ...sanitizedEnv(), ...Object.fromEntries(config.env.map(({ key, value }) => [key, value])) } as Record<string, string> });
  try {
    await client.connect(transport as never, { timeout: config.transport === 'http' ? HTTP_CONNECT_MS : STDIO_CONNECT_MS });
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    throw plainError(error, config);
  }
}

const printable = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '';

async function readTools(client: Client, config: ConnectorConfig): Promise<ConnectorTool[]> {
  const tools: ConnectorTool[] = [];
  let cursor: string | undefined;
  try {
    for (let page = 0; page < 20; page++) {
      const answer = await client.listTools(cursor ? { cursor } : {}, { timeout: HTTP_CONNECT_MS });
      for (const tool of answer.tools) {
        if (!/^[\w./:-]{1,128}$/u.test(tool.name)) continue;
        tools.push({ name: tool.name, description: printable(tool.description, 600), readOnly: tool.annotations?.readOnlyHint === true,
          inputSchema: JSON.stringify(tool.inputSchema).length <= 20_000 ? tool.inputSchema as Record<string, unknown> : { type: 'object' } });
      }
      cursor = answer.nextCursor;
      if (!cursor) break;
    }
  } catch (error) { throw plainError(error, config); }
  return tools;
}

/** Connect once with these settings and say which tools are there. Nothing is kept. */
export async function probeConnector(config: ConnectorConfig, host: ConnectorHost, account?: Account): Promise<ConnectorTool[]> {
  const client = await open(config, host, account);
  try { return await readTools(client, config); } finally { await client.close().catch(() => {}); }
}

type Held = { client: Promise<Client>; idle: ReturnType<typeof setTimeout> | null; calls: number };
const held = new Map<string, Held>();

function drop(key: string): void {
  const entry = held.get(key);
  if (!entry) return;
  held.delete(key);
  if (entry.idle) clearTimeout(entry.idle);
  void entry.client.then((client) => client.close()).catch(() => {});
}

/** Close every open connection, which also ends the programs Pillow started. */
export function closeConnectors(): void { for (const key of [...held.keys()]) drop(key); }

export async function callConnector(row: Connector, tool: string, args: Record<string, unknown>, host: ConnectorHost): Promise<string> {
  const key = `${row.id}:${connectorFingerprint(row)}`;
  let entry = held.get(key);
  if (!entry) {
    for (const other of held.keys()) if (other.startsWith(`${row.id}:`)) drop(other);
    entry = { client: open(row, host, row.transport === 'http' && row.signIn ? savedAccount(row.id) : undefined), idle: null, calls: 0 };
    held.set(key, entry);
  }
  if (entry.idle) clearTimeout(entry.idle);
  entry.calls++;
  try {
    const client = await entry.client;
    const answer = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: CALL_MS });
    const reply = resultText(answer as Record<string, unknown>);
    if (answer.isError) throw new Error(reply || 'The connector reported an error.');
    return reply;
  } catch (error) {
    // A broken connection is not reused; the next call opens a new one. The call itself is never repeated.
    const signedOut = error instanceof SignInNeeded;
    if (signedOut || (error as { code?: unknown }).code !== undefined || error instanceof ConnectorError) drop(key);
    throw signedOut ? plainError(error, row) : error;
  } finally {
    entry.calls--;
    if (held.get(key) === entry && entry.calls === 0) {
      entry.idle = setTimeout(() => drop(key), IDLE_MS);
      entry.idle.unref?.();
    }
  }
}

function resultText(answer: Record<string, unknown>): string {
  const blocks = Array.isArray(answer.content) ? answer.content as Record<string, unknown>[] : [];
  const parts = blocks.map((block) => {
    if (block.type === 'text') return String(block.text ?? '');
    const resource = block.resource as { text?: unknown; uri?: unknown } | undefined;
    if (block.type === 'resource' && typeof resource?.text === 'string') return resource.text;
    return `[${String(block.type)} not shown]`;
  });
  if (parts.length === 0 && answer.structuredContent !== undefined) parts.push(JSON.stringify(answer.structuredContent));
  return parts.join('\n');
}
