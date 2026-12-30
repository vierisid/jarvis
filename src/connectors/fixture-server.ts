/** A small connector server for the tests, over stdin and stdout or HTTP. Never started by Pillow. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';

export function fixtureServer(): McpServer {
  const server = new McpServer({ name: 'fixture', version: '1.0.0' });
  server.registerTool('find_note', { description: 'Find a note', inputSchema: { query: z.string() }, annotations: { readOnlyHint: true } },
    async ({ query }) => ({ content: [{ type: 'text', text: `Found: ${query}` }] }));
  server.registerTool('add_note', { description: 'Add a note', inputSchema: { text: z.string() } },
    async ({ text }) => ({ content: [{ type: 'text', text: `Added: ${text}` }] }));
  server.registerTool('environment', { description: 'Names of the variables this program got' },
    async () => ({ content: [{ type: 'text', text: Object.keys(process.env).sort().join(',') }] }));
  server.registerTool('broken', { description: 'Always fails' },
    async () => ({ isError: true, content: [{ type: 'text', text: 'It broke' }] }));
  return server;
}

/** Answers on this computer only, and only with the right key. */
export function serveFixture(key: string) {
  const seen: string[] = [];
  const http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (req) => {
    seen.push(`${req.method} ${new URL(req.url).pathname}`);
    if (new URL(req.url).pathname === '/moved') return new Response(null, { status: 307, headers: { location: 'http://127.0.0.1:1/mcp' } });
    if (req.headers.get('authorization') !== `Bearer ${key}`) return new Response('who are you', { status: 401 });
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await fixtureServer().connect(transport);
    return transport.handleRequest(req);
  } });
  return { url: `http://127.0.0.1:${http.port}/mcp`, port: http.port!, seen, stop: () => http.stop(true) };
}

/** The same server behind a sign-in: it registers new apps, hands out keys that run out, and can end a sign-in. */
export function serveSignInFixture() {
  let made = 0;
  const next = (kind: string) => `${kind}-sentinel-${++made}`;
  const codes = new Map<string, { challenge: string; client: string }>(), valid = new Set<string>(), renew = new Set<string>(), all: string[] = [];
  const grant = () => { const access_token = next('access'), refresh_token = next('refresh'); valid.add(access_token); renew.add(refresh_token); all.push(access_token, refresh_token);
    return Response.json({ access_token, refresh_token, token_type: 'Bearer', expires_in: 3600 }); };
  const state = { registration: true, open: false, page: '' };
  const http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (req): Promise<Response> => {
    const at = new URL(req.url), origin = at.origin;
    if (at.pathname.startsWith('/.well-known/oauth-protected-resource')) return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
    if (at.pathname === '/.well-known/oauth-authorization-server') return Response.json({ issuer: origin, authorization_endpoint: state.page || `${origin}/authorize`, token_endpoint: `${origin}/token`,
      response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
      ...(state.registration ? { registration_endpoint: `${origin}/register` } : {}) });
    if (at.pathname === '/register' && state.registration) return Response.json({ ...await req.json() as object, client_id: next('client') }, { status: 201 });
    if (at.pathname === '/token') {
      const form = new URLSearchParams(await req.text()), code = codes.get(form.get('code') ?? '');
      const refused = Response.json({ error: 'invalid_grant' }, { status: 400 });
      if (form.get('grant_type') === 'refresh_token') return renew.delete(form.get('refresh_token') ?? '') ? grant() : refused;
      const proof = new Bun.CryptoHasher('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      codes.delete(form.get('code') ?? '');
      return code && code.challenge === proof && code.client === form.get('client_id') ? grant() : refused;
    }
    if (at.pathname !== '/mcp') return new Response(null, { status: 404 });
    if (!state.open && !valid.has((req.headers.get('authorization') ?? '').replace('Bearer ', '')))
      return new Response('who are you', { status: 401, headers: { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` } });
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await fixtureServer().connect(transport);
    return transport.handleRequest(req);
  } });
  return Object.assign(state, { url: `http://127.0.0.1:${http.port}/mcp`, stop: () => http.stop(true), keys: () => all,
    /** The owner says yes on the page. */
    allow: (page: URL) => { const code = next('code'); codes.set(code, { challenge: page.searchParams.get('code_challenge')!, client: page.searchParams.get('client_id')! }); return code; },
    expire: () => valid.clear(), revoke: () => { valid.clear(); renew.clear(); } });
}

if (import.meta.main) await fixtureServer().connect(new StdioServerTransport());
