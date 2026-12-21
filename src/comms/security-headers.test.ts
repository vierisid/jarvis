import { afterAll, beforeAll, describe, test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DevServerManager } from '../sites/dev-server-manager.ts';
import { SiteProxy } from '../sites/proxy.ts';
import { NOTCH_PAGE_CSP, WebSocketServer, injectTokenStrip } from './websocket.ts';
import { cspScriptHash, notchPageCsp, withSecurityHeaders } from './security-headers.ts';

function expectBaseline(res: Response) {
  expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
  expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('referrer-policy')).toBe('same-origin');
}

test('dashboard HTML, the 401 page and API JSON all carry the framing and nosniff headers', async () => {
  const staticDir = mkdtempSync(path.join(tmpdir(), 'jarvis-sechdr-'));
  const srv = new WebSocketServer(3211);
  try {
    await Bun.write(path.join(staticDir, 'index.html'), '<!doctype html><title>Jarvis</title>');
    srv.setStaticDir(staticDir);
    srv.start();

    // Logged-out dashboard: the 401 HTML page.
    const page401 = await fetch('http://localhost:3211/');
    expect(page401.status).toBe(401);
    expectBaseline(page401);

    // API JSON 401, and the public health route.
    const api = await fetch('http://localhost:3211/api/health');
    expect(api.status).toBe(401);
    expect(api.headers.get('x-content-type-options')).toBe('nosniff');
    expectBaseline(await fetch('http://localhost:3211/health'));
  } finally {
    srv.stop();
    rmSync(staticDir, { recursive: true, force: true });
  }
});

test('the served dashboard HTML (open access) is not framable by another origin', async () => {
  const staticDir = mkdtempSync(path.join(tmpdir(), 'jarvis-sechdr-'));
  const srv = new WebSocketServer(3212);
  srv.setInsecureOpenAccess(true);
  try {
    await Bun.write(path.join(staticDir, 'index.html'), '<!doctype html><title>Jarvis</title>');
    srv.setStaticDir(staticDir);
    srv.start();
    const res = await fetch('http://localhost:3212/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expectBaseline(res);
  } finally {
    srv.stop();
    rmSync(staticDir, { recursive: true, force: true });
  }
});

test('withSecurityHeaders keeps a header the route set', () => {
  const own = new Response('x', { headers: { 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" } });
  const out = withSecurityHeaders(own);
  expect(out.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect(out.headers.get('x-frame-options')).toBe('SAMEORIGIN');
});

test('withSecurityHeaders rebuilds a response whose headers refuse writes, and passes a network error through', async () => {
  // Bun's own Response headers are always writable (Response.error() and
  // fetch() included), so the read-only case is built by hand.
  class ReadOnlyHeaders extends Headers {
    override set(): void { throw new TypeError('immutable'); }
  }
  const locked = new Response('body', { status: 404, headers: { 'X-Mine': '1' } });
  Object.defineProperty(locked, 'headers', { value: new ReadOnlyHeaders(locked.headers) });
  const out = withSecurityHeaders(locked);
  expect(out).not.toBe(locked);
  expect(out.status).toBe(404);
  expect(out.headers.get('x-mine')).toBe('1');
  expectBaseline(out);
  expect(await out.text()).toBe('body');

  const networkError = Response.error();
  Object.defineProperty(networkError, 'headers', { value: new ReadOnlyHeaders() });
  expect(withSecurityHeaders(networkError)).toBe(networkError);
});

test('a route that throws still answers with the headers, not the bare default error page', async () => {
  const srv = new WebSocketServer(3213);
  srv.setInsecureOpenAccess(true);
  srv.setApiRoutes({ '/api/boom': { GET: () => { throw new Error('route-source-detail'); } } });
  try {
    srv.start();
    const res = await fetch('http://localhost:3213/api/boom');
    expect(res.status).toBe(500);
    expectBaseline(res);
    expect(await res.text()).not.toContain('route-source-detail');
  } finally {
    srv.stop();
  }
});

test('a proxied site preview is framable by the dashboard only, and keeps its own page behaviour', async () => {
  let upstreamHeaders: Record<string, string> = {};
  const upstream = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response('<!doctype html><title>preview</title>', { headers: { 'Content-Type': 'text/html', ...upstreamHeaders } }),
  });
  const srv = new WebSocketServer(3214);
  srv.setInsecureOpenAccess(true);
  srv.setSiteProxy(new SiteProxy({ getPort: (id: string) => (id === 'proj1' ? upstream.port! : null) } as unknown as DevServerManager));
  try {
    srv.start();
    // Explicit route and the cookie-routed catch-all both relay the page.
    for (const [url, init] of [
      ['http://localhost:3214/api/sites/proj1/proxy/', {}],
      ['http://localhost:3214/src/main.tsx', { headers: { Cookie: '__proj=proj1' } }],
    ] as const) {
      const res = await fetch(url, init);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('preview');
      // The dashboard (same origin) may frame it; another origin may not.
      expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
      expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
      // The previewed site behaves as it would on its own server.
      expect(res.headers.get('referrer-policy')).toBeNull();
      expect(res.headers.get('x-content-type-options')).toBeNull();
    }

    // What the dev server sets itself comes through untouched.
    upstreamHeaders = { 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': "default-src 'self'" };
    const own = await fetch('http://localhost:3214/api/sites/proj1/proxy/');
    expect(own.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(own.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(own.headers.get('x-frame-options')).toBe('SAMEORIGIN');

    // A proxy error is the daemon's own answer and gets the full set.
    const down = await fetch('http://localhost:3214/api/sites/nope/proxy/');
    expect(down.status).toBe(502);
    expectBaseline(down);
  } finally {
    srv.stop();
    upstream.stop(true);
  }
});

// R8-2 (owner, 10 Dec 2026): the notch's page carries a policy of its own,
// and the built page asks for nothing that policy refuses.
describe('the notch page policy', () => {
  const policyOf = (csp: string): Map<string, string[]> =>
    new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name!, values]));
  const allows = (sources: string[] | undefined, url: string): boolean => {
    if (!sources) return false;
    if (url.startsWith('data:')) return sources.includes('data:');
    return !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url) && sources.includes("'self'");
  };
  const buildDir = mkdtempSync(path.join(tmpdir(), 'jarvis-notch-csp-'));
  const repo = path.join(import.meta.dir, '..', '..');
  let html = '';
  /** The files the notch page loads: what its HTML names, and what those scripts import in turn. */
  let emitted: string[] = [];

  beforeAll(async () => {
    // The same entrypoints as the production build (package.json build:ui), so
    // a chunk the notch shares with the dashboard would be looked at too.
    const script = String((await Bun.file(path.join(repo, 'package.json')).json()).scripts['build:ui']);
    const entrypoints = script.split(/\s+/).filter((word) => word.endsWith('.html')).map((word) => path.join(repo, word));
    expect(entrypoints).toContain(path.join(repo, 'ui', 'notch.html'));
    expect(entrypoints.length).toBeGreaterThan(1);
    const built = await Bun.build({ entrypoints, outdir: buildDir });
    expect(built.success).toBe(true);
    html = await Bun.file(path.join(buildDir, 'notch.html')).text();
    const seen = new Set<string>();
    const visit = async (file: string): Promise<void> => {
      if (seen.has(file)) return;
      seen.add(file);
      if (!file.endsWith('.js')) return;
      const text = await Bun.file(path.join(buildDir, file)).text();
      for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']\.\/([^"']+)["']/g)) await visit(m[1]!);
    };
    for (const m of html.matchAll(/\b(?:src|href)="(?:\.\/)?([^"]+)"/g)) await visit(m[1]!);
    emitted = [...seen];
  });
  afterAll(() => rmSync(buildDir, { recursive: true, force: true }));

  test('the built notch.html is served with it, and loads every file it names through it', async () => {
    const srv = new WebSocketServer(3215);
    srv.setInsecureOpenAccess(true);
    srv.setStaticDir(buildDir);
    try {
      srv.start();
      const res = await fetch('http://localhost:3215/notch.html');
      expect(res.status).toBe(200);
      const csp = res.headers.get('content-security-policy')!;
      expect(csp).toBe(NOTCH_PAGE_CSP);
      const policy = policyOf(csp);
      expect(policy.get('default-src')).toEqual(["'none'"]);
      expect(policy.get('frame-ancestors')).toEqual(["'self'"]);
      expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');

      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
      expect(scripts.length).toBeGreaterThan(0);
      for (const [, attrs, body] of scripts) {
        const src = /\bsrc="([^"]+)"/.exec(attrs!)?.[1];
        if (src) expect(allows(policy.get('script-src'), src)).toBe(true);
        else expect(policy.get('script-src')).toContain(cspScriptHash(body!));
      }
      const sheets = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map((m) => /\bhref="([^"]+)"/.exec(m[0])![1]!);
      expect(sheets.length).toBeGreaterThan(0);
      expect(html).not.toMatch(/<style\b|\sstyle="|\son[a-z]+="/i);
      for (const href of sheets) {
        expect(allows(policy.get('style-src'), href)).toBe(true);
        const css = await fetch(new URL(href, 'http://localhost:3215/notch.html'));
        expect(css.status).toBe(200);
        const text = await css.text();
        expect(text).not.toContain('@import');
        // Fonts are font-src; every other url() in the sheet is an image.
        for (const block of text.matchAll(/@font-face\s*{[^}]*}/g)) {
          for (const [, url] of block[0].matchAll(/url\("?([^")]+)"?\)/g)) expect(allows(policy.get('font-src'), url!)).toBe(true);
        }
        const rest = text.replace(/@font-face\s*{[^}]*}/g, '');
        for (const [, url] of rest.matchAll(/url\("?([^")]+)"?\)/g)) {
          if (url!.startsWith('%23') || url!.startsWith('#')) continue; // a reference inside an inline SVG
          expect(allows(policy.get('img-src'), url!)).toBe(true);
        }
      }
      expect(emitted.filter((f) => f.endsWith('.js')).length).toBeGreaterThan(0);
      for (const file of emitted) expect((await fetch(`http://localhost:3215/${file}`)).status).toBe(200);

      // Nothing in the script asks for what default-src 'none' refuses.
      const js = (await Promise.all(emitted.filter((f) => f.endsWith('.js')).map((f) => Bun.file(path.join(buildDir, f)).text()))).join('\n');
      expect(js).not.toMatch(/new WebSocket|new EventSource|new (Shared)?Worker|importScripts|new Function\(|\beval\(|sendBeacon|setAttribute\(['"]style/);
      // Markup the page puts in through innerHTML (its skeleton, its icons)
      // carries no style attribute, <style> element or inline handler, which
      // style-src 'self' and script-src would refuse.
      expect(js).not.toMatch(/\sstyle=\\?["']|<style\b/);
      expect(js).not.toMatch(/\son[a-z]+=\\?["']/);
      expect([...js.matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => m[0]).filter((u) => !u.startsWith('http://www.w3.org/'))).toEqual([]);
      expect(policy.get('connect-src')).toEqual(["'self'"]);
      expect(policy.get('img-src')).toEqual(["'self'", 'data:']);

      // Other pages keep only the framing policy.
      expect((await fetch('http://localhost:3215/')).headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
    } finally {
      srv.stop();
    }
  });

  /** A GET with the path exactly as spelt: fetch() folds `//` into `/` before sending. */
  const rawGet = (port: number, target: string): Promise<{ status: number; headers: Headers }> =>
    new Promise((done, fail) => {
      let text = '';
      const answer = (): void => {
        const [head = ''] = text.split('\r\n\r\n');
        const [statusLine = '', ...lines] = head.split('\r\n');
        const headers = new Headers();
        for (const line of lines) { const at = line.indexOf(':'); if (at > 0) headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim()); }
        done({ status: Number(statusLine.split(' ')[1]), headers });
      };
      void Bun.connect({
        hostname: '127.0.0.1', port,
        socket: {
          open(socket) { socket.write(`GET ${target} HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: close\r\n\r\n`); },
          data(_socket, chunk) { text += chunk.toString(); },
          close: answer,
          error(_socket, err) { fail(err); },
        },
      });
    });

  // Review 3 H1: the policy follows the file served, not the spelling of its path.
  test('every spelling that reaches notch.html gets the policy or is sent to /notch.html', async () => {
    // What a case-insensitive disk (APFS, NTFS) answers for these spellings.
    const cased = ['NOTCH.html', 'Notch.HTML'];
    for (const name of cased) await Bun.write(path.join(buildDir, name), html);
    const srv = new WebSocketServer(3216);
    srv.setInsecureOpenAccess(true);
    srv.setStaticDir(buildDir);
    try {
      srv.start();
      const spellings = ['/notch.html', '//notch.html', '/notch.html/', '//notch.html/', '/NOTCH.html', '/Notch.HTML', '/notch%2Ehtml',
        '/notch%2ehtml', '/./notch.html', '/x/../notch.html', '/%2E/notch.html', '/notch.html?card=installed', '//notch.html?card=installed'];
      const answers: string[] = [];
      for (const spelling of spellings) {
        const res = await rawGet(3216, spelling);
        const query = spelling.includes('?') ? spelling.slice(spelling.indexOf('?')) : '';
        const fine = res.status === 404
          || (res.status === 200 && res.headers.get('content-security-policy') === NOTCH_PAGE_CSP)
          || (res.status === 308 && res.headers.get('location') === `/notch.html${query}`);
        if (!fine) answers.push(`${spelling} -> ${res.status} ${res.headers.get('content-security-policy')}`);
      }
      expect(answers).toEqual([]);
      // The ones that reach the file are sent on, not refused.
      for (const spelling of ['//notch.html', '/notch.html/', '/NOTCH.html']) {
        const res = await rawGet(3216, spelling);
        expect(`${spelling} ${res.status}`).toBe(`${spelling} 308`);
      }
    } finally {
      srv.stop();
      for (const name of cased) rmSync(path.join(buildDir, name), { force: true });
    }
  });

  test('the token strip the server puts into a signed-in page is allowed by its hash', () => {
    const served = injectTokenStrip(html);
    const policy = policyOf(NOTCH_PAGE_CSP);
    const inline = [...served.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(inline).toHaveLength(1);
    expect(policy.get('script-src')).toEqual(["'self'", cspScriptHash(inline[0]!)]);
    expect(policyOf(notchPageCsp([])).get('script-src')).toEqual(["'self'"]);
  });
});
