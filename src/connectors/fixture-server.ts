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

if (import.meta.main) await fixtureServer().connect(new StdioServerTransport());
