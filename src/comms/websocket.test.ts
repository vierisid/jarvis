import { test, expect, beforeEach, afterEach } from 'bun:test';
import { PanelSessionStore, PANEL_SESSION_CLOSED_CODE } from '../sidecar/panel-sessions.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocketServer, requestedSubprotocols, withoutTokenParam, type WSMessage } from './websocket.ts';

let server: WebSocketServer;

beforeEach(() => {
  server = new WebSocketServer(3143); // Use different port for tests
  // These tests exercise routing/WS mechanics, not the auth gate (the gate
  // is on by default now; its own tests are below).
  server.setInsecureOpenAccess(true);
});

afterEach(() => {
  if (server.isRunning()) {
    server.stop();
  }
});

test('WebSocketServer - initialization', () => {
  expect(server.isRunning()).toBe(false);
  expect(server.getPort()).toBe(3143);
  expect(server.getClientCount()).toBe(0);
});

test('WebSocketServer - start and stop', () => {
  server.start();
  expect(server.isRunning()).toBe(true);

  server.stop();
  expect(server.isRunning()).toBe(false);
  expect(server.getClientCount()).toBe(0);
});

test('WebSocketServer - health endpoint', async () => {
  server.start();

  const response = await fetch('http://localhost:3143/health');
  expect(response.ok).toBe(true);

  const data = await response.json() as any;
  expect(data.status).toBe('ok');
  expect(data.clients).toBe(0);
  expect(typeof data.uptime).toBe('number');
  // version reflects the JARVIS_VERSION pin (null when unset, e.g. self-host).
  expect(data).toHaveProperty('version');

  server.stop();
});

test('WebSocketServer - health reports the JARVIS_VERSION pin', async () => {
  const prev = process.env.JARVIS_VERSION;
  process.env.JARVIS_VERSION = '2026.07.01';
  try {
    server.start(); // inside try so a start() throw still restores the env
    const data = (await (await fetch('http://localhost:3143/health')).json()) as any;
    expect(data.version).toBe('2026.07.01');
  } finally {
    server.stop();
    if (prev === undefined) delete process.env.JARVIS_VERSION;
    else process.env.JARVIS_VERSION = prev;
  }
});

test('WebSocketServer - root endpoint returns 404 without static dir', async () => {
  server.start();

  const response = await fetch('http://localhost:3143/');
  expect(response.status).toBe(404);

  server.stop();
});

test('WebSocketServer - dashboard HTML is never cached by a reverse proxy', async () => {
  const staticDir = mkdtempSync(path.join(tmpdir(), 'jarvis-static-'));
  // Own port: earlier tests leave a pooled keep-alive connection to 3143
  // whose (stopped, draining) server instance would answer this fetch with
  // its own routing — a 404, since it had no staticDir.
  const htmlServer = new WebSocketServer(3144);
  htmlServer.setInsecureOpenAccess(true);
  try {
    await Bun.write(path.join(staticDir, 'index.html'), '<!doctype html><title>Jarvis</title>');
    htmlServer.setStaticDir(staticDir);
    htmlServer.start();

    const response = await fetch('http://localhost:3144/');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('text/html');
  } finally {
    htmlServer.stop();
    rmSync(staticDir, { recursive: true, force: true });
  }
});

test('WebSocketServer - app logos are served from Pillow and kept by the browser', async () => {
  const publicDir = mkdtempSync(path.join(tmpdir(), 'jarvis-public-'));
  const iconServer = new WebSocketServer(3145);
  iconServer.setInsecureOpenAccess(true);
  try {
    await Bun.write(path.join(publicDir, 'app-icons', 'notion-0a1b2c3d.webp'), 'RIFF');
    await Bun.write(path.join(publicDir, 'other.txt'), 'x');
    iconServer.setPublicDir(publicDir);
    iconServer.start();

    const icon = await fetch('http://localhost:3145/app-icons/notion-0a1b2c3d.webp');
    expect(icon.status).toBe(200);
    expect(icon.headers.get('content-type')).toContain('image/webp');
    expect(icon.headers.get('cache-control')).toContain('immutable');
    expect((await fetch('http://localhost:3145/other.txt')).headers.get('cache-control')).toBeNull();
    expect((await fetch('http://localhost:3145/app-icons/missing.webp')).status).toBe(404);
  } finally {
    iconServer.stop();
    rmSync(publicDir, { recursive: true, force: true });
  }
});

test('WebSocketServer - WebSocket connection', async () => {
  let connectCalled = false;
  let disconnectCalled = false;

  server.setHandler({
    async onMessage(msg, _ws) {
      return {
        type: 'status',
        payload: { echo: msg.payload },
        timestamp: Date.now(),
      };
    },
    onConnect(_ws) {
      connectCalled = true;
    },
    onDisconnect(_ws) {
      disconnectCalled = true;
    },
  });

  server.start();

  // Connect WebSocket client
  const ws = new WebSocket('ws://localhost:3143/ws');

  await new Promise<void>((resolve) => {
    ws.onopen = () => {
      expect(server.getClientCount()).toBe(1);
      expect(connectCalled).toBe(true);
      resolve();
    };
  });

  // Send message and receive response
  const received = await new Promise<WSMessage>((resolve) => {
    ws.onmessage = (event) => {
      resolve(JSON.parse(event.data));
    };

    const testMessage: WSMessage = {
      type: 'chat',
      payload: 'Hello J.A.R.V.I.S.',
      timestamp: Date.now(),
    };

    ws.send(JSON.stringify(testMessage));
  });

  expect(received.type).toBe('status');
  expect(received.payload).toEqual({ echo: 'Hello J.A.R.V.I.S.' });

  // Close connection
  ws.close();

  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(disconnectCalled).toBe(true);
  expect(server.getClientCount()).toBe(0);

  server.stop();
});

test('WebSocketServer - a full dashboard socket says so and never counts as answering a broadcast room action (#1157)', async () => {
  const opened: unknown[] = [];
  server.setHandler({ async onMessage() { return undefined as never; }, onConnect(ws) { opened.push(ws); }, onDisconnect() {} });
  server.start();
  const sockets: WebSocket[] = [];
  for (const query of ['?client=dashboard', '', '?client=panel']) {
    const ws = new WebSocket(`ws://localhost:3143/ws${query}`);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error('ws failed')); });
    while (opened.length < sockets.length) await Bun.sleep(5);
  }
  try {
    expect(opened.map((ws) => server.socketAnswersBroadcastRoomActions(ws))).toEqual([false, true, true]);
  } finally {
    for (const ws of sockets) ws.close();
  }
});

test('WebSocketServer - broadcast', async () => {
  server.start();

  const clients: WebSocket[] = [];
  const messages: WSMessage[][] = [[], []];

  // Connect two clients
  for (let i = 0; i < 2; i++) {
    const ws = new WebSocket('ws://localhost:3143/ws');
    clients.push(ws);

    await new Promise<void>((resolve) => {
      ws.onopen = () => resolve();
    });

    ws.onmessage = (event) => {
      messages[i]!.push(JSON.parse(event.data));
    };
  }

  expect(server.getClientCount()).toBe(2);

  // Broadcast message
  const broadcastMsg: WSMessage = {
    type: 'status',
    payload: { text: 'Broadcast to all' },
    timestamp: Date.now(),
  };

  server.broadcast(broadcastMsg);

  // Wait for messages to arrive
  await new Promise((resolve) => setTimeout(resolve, 100));

  expect(messages[0]!.length).toBe(1);
  expect(messages[1]!.length).toBe(1);
  expect(messages[0]![0]!.payload).toEqual({ text: 'Broadcast to all' });
  expect(messages[1]![0]!.payload).toEqual({ text: 'Broadcast to all' });

  clients.forEach((ws) => ws.close());
  server.stop();
});

test('WebSocketServer - binary message routing', async () => {
  let receivedBinary: Buffer | null = null;
  let receivedFromWs: any = null;

  server.setHandler({
    async onMessage(msg, _ws) { return undefined; },
    async onBinaryMessage(data, ws) {
      receivedBinary = data;
      receivedFromWs = ws;
    },
    onConnect(_ws) {},
    onDisconnect(_ws) {},
  });

  server.start();

  const ws = new WebSocket('ws://localhost:3143/ws');
  await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });

  // Send binary data
  const testData = new Uint8Array([1, 2, 3, 4, 5]);
  ws.send(testData.buffer);

  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(receivedBinary).not.toBeNull();
  expect(receivedBinary!.length).toBe(5);
  expect(receivedFromWs).not.toBeNull();

  ws.close();
  server.stop();
});

test('WebSocketServer - sendBinary reaches client', async () => {
  let serverWsRef: any = null;

  server.setHandler({
    async onMessage(msg, ws) {
      serverWsRef = ws;
      return { type: 'status', payload: { ok: true }, timestamp: Date.now() };
    },
    onConnect(_ws) {},
    onDisconnect(_ws) {},
  });

  server.start();

  const ws = new WebSocket('ws://localhost:3143/ws');
  ws.binaryType = 'arraybuffer';

  let receivedBinary: ArrayBuffer | null = null;

  await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });

  ws.onmessage = (e) => {
    if (e.data instanceof ArrayBuffer) {
      receivedBinary = e.data;
    }
  };

  // Send a JSON message first to capture the server ws ref
  ws.send(JSON.stringify({ type: 'status', payload: {}, timestamp: Date.now() }));
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(serverWsRef).not.toBeNull();

  // Send binary from server to client
  server.sendBinary(serverWsRef, Buffer.from([10, 20, 30]));
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(receivedBinary).not.toBeNull();
  expect(new Uint8Array(receivedBinary!)).toEqual(new Uint8Array([10, 20, 30]));

  ws.close();
  server.stop();
});

// --- Auth tests (use dedicated ports to avoid port reuse timing issues) ---
//
// JWT-only by default: non-public routes require a valid short-lived sidecar
// access token; auth.insecure_open_access is the sole (loud) escape hatch.

/**
 * Backed by the REAL PanelSessionStore, so these exercise the actual bootstrap
 * -> session -> cookie path rather than a stub of it. `revoke()` drops the
 * bootstrap credential WITHOUT touching the store, which is how a test
 * reproduces the thing this design fixes: the access token going invalid
 * (expiry, in production) while the panel is mid-use.
 */
function fakeSidecarManager(validToken: string) {
  const sessions = new PanelSessionStore();
  let accepted: string | null = validToken;
  // Typed as a Pick of the REAL class, with no `unknown` hop, so a SHAPE change
  // to any of these five stops compiling instead of silently passing while the
  // real code takes a different branch. A sync `resolvePanelSession` that
  // became async would otherwise return a Promise, which `if (!session)` treats
  // as authorized -- an auth bypass no test here could see.
  //
  // It does not catch the server calling a SIXTH method: the final assertion
  // widens this to the full class, so that surfaces as a TypeError at test
  // time rather than a compile error. Still a failing test, just later.
  const impl: Pick<
    import('../sidecar/manager.ts').SidecarManager,
    'verifyAccessToken' | 'openPanelSession' | 'resolvePanelSession' | 'panelSocketOpened' | 'panelSocketClosed'
  > = {
    verifyAccessToken: async (tok: string) => (tok === accepted ? { sid: 's1' } : null),
    openPanelSession: async (tok: string) => (tok === accepted ? sessions.create('s1') : null),
    resolvePanelSession: (id: string) => sessions.get(id),
    panelSocketOpened: (id: string, socket: { close(code?: number, reason?: string): void }) =>
      sessions.socketOpened(id, socket),
    panelSocketClosed: (id: string, socket: { close(code?: number, reason?: string): void }) =>
      sessions.socketClosed(id, socket),
  };
  return Object.assign(impl as import('../sidecar/manager.ts').SidecarManager, {
    /** Make the BOOTSTRAP credential stop verifying, which is what expiry does
     *  in production. Not revocation: that also kills live sessions, and is
     *  covered against the real manager in src/sidecar/manager.test.ts. */
    expireToken: () => {
      accepted = null;
    },
    sessions,
  });
}

/** Pull the session id out of a Set-Cookie header. */
function sessionCookie(setCookie: string | null): string {
  const m = /panel_session=([^;]+)/.exec(setCookie ?? '');
  if (!m) throw new Error(`no panel_session in Set-Cookie: ${setCookie}`);
  return `panel_session=${m[1]}`;
}

test('WebSocketServer - JWT-only by DEFAULT: unauthenticated requests are blocked', async () => {
  const authServer = new WebSocketServer(3150);
  authServer.start();

  try {
    // Health is public — still accessible
    const health = await fetch('http://localhost:3150/health');
    expect(health.ok).toBe(true);

    // API without a token → 401 JSON
    const api = await fetch('http://localhost:3150/api/health');
    expect(api.status).toBe(401);
    const body = await api.json() as any;
    expect(body.error).toBe('Unauthorized');

    // Dashboard without a token → 401 HTML with hash-to-query bootstrap script
    const dash = await fetch('http://localhost:3150/');
    expect(dash.status).toBe(401);
    const html = await dash.text();
    expect(html).toContain("location.replace");
    expect(html).toContain(".get('token')");
    // ...and a person reading it learns what happened and what to do.
    expect(html).toContain('Your Jarvis session has ended');
    expect(html).toContain('desktop app');
    expect(html).toContain('jarvis enroll');
    expect(html).not.toContain('Access requires a valid token');

    // WebSocket endpoint blocked too
    const ws = await fetch('http://localhost:3150/ws');
    expect(ws.status).toBe(401);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - every service worker script fetch gets the self-unregistering script, before auth', async () => {
  // Auth gate on and no session: a worker a site preview registered on this
  // origin must still be evicted on its next update check.
  const swServer = new WebSocketServer(3159);
  swServer.start();
  try {
    for (const p of ['/sw.js', '/dev-sw.js?dev-sw', '/api/content/files/x/evil.js', '/api/sites/p/proxy/sw.js']) {
      const resp = await fetch(`http://localhost:3159${p}`, { headers: { 'Service-Worker': 'script' } });
      expect([p, resp.status]).toEqual([p, 200]);
      expect(resp.headers.get('content-type')).toStartWith('text/javascript');
      expect(resp.headers.get('service-worker-allowed')).toBe('/');
      expect(resp.headers.get('vary')).toBe('Service-Worker');
      expect(await resp.text()).toContain('self.registration.unregister()');
    }
    // Without the header nothing changes: the gate still answers.
    const plain = await fetch('http://localhost:3159/sw.js');
    expect(plain.status).toBe(401);
  } finally {
    swServer.stop();
  }
});

test('WebSocketServer - ?token= is exchanged for a panel session, and the session is what the cookie carries', async () => {
  const authServer = new WebSocketServer(3151);
  authServer.setSidecarManager(fakeSidecarManager('valid-access-token'));
  authServer.setApiRoutes({
    '/api/health': {
      GET: () => Response.json({ status: 'ok' }),
    },
  });
  authServer.start();

  try {
    // Query param with a valid access token -> 302 + a session cookie.
    const withToken = await fetch('http://localhost:3151/?token=valid-access-token', { redirect: 'manual' });
    expect(withToken.status).toBe(302);
    expect(withToken.headers.get('Location')).toBe('/');
    const setCookie = withToken.headers.get('Set-Cookie');
    expect(setCookie).toContain('panel_session=');
    expect(setCookie).toContain('HttpOnly');
    // The whole point: the credential is NOT what ends up in the cookie.
    expect(setCookie).not.toContain('valid-access-token');

    // The session authorizes API requests.
    const res = await fetch('http://localhost:3151/api/health', {
      headers: { Cookie: sessionCookie(setCookie) },
    });
    expect(res.ok).toBe(true);
    const data = await res.json() as any;
    expect(data.status).toBe('ok');

    // A bad bootstrap token opens nothing, and the old scheme's cookie (the
    // access token itself) is not a session id and buys nothing either.
    expect((await fetch('http://localhost:3151/?token=wrong', { redirect: 'manual' })).status).toBe(401);
    expect((await fetch('http://localhost:3151/api/health', { headers: { Cookie: 'panel_session=wrong' } })).status).toBe(401);
    expect((await fetch('http://localhost:3151/api/health', { headers: { Cookie: 'token=valid-access-token' } })).status).toBe(401);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - a panel session outlives the expiry of the bootstrap token that opened it', async () => {
  // THE REGRESSION THIS PHASE EXISTS FOR. The access token used to BE the
  // cookie, so when it expired (10 minutes) the panel was dead mid-use with no
  // way back. Here the token goes invalid right after bootstrap and the panel
  // carries on, which is exactly the production sequence.
  const authServer = new WebSocketServer(3157);
  const mgr = fakeSidecarManager('valid-access-token');
  authServer.setSidecarManager(mgr);
  authServer.setApiRoutes({
    '/api/health': { GET: () => Response.json({ status: 'ok' }) },
  });
  authServer.start();

  try {
    const boot = await fetch('http://localhost:3157/?token=valid-access-token', { redirect: 'manual' });
    const cookie = sessionCookie(boot.headers.get('Set-Cookie'));

    mgr.expireToken();

    // The bootstrap credential is gone, so no NEW panel can open...
    expect((await fetch('http://localhost:3157/?token=valid-access-token', { redirect: 'manual' })).status).toBe(401);
    // ...but the one already open keeps working.
    const res = await fetch('http://localhost:3157/api/health', { headers: { Cookie: cookie } });
    expect(res.ok).toBe(true);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - there is NO shared-token backdoor without a sidecar manager', async () => {
  // A server with no sidecar manager wired can validate nothing → everything
  // non-public fails closed, whatever token is presented.
  const authServer = new WebSocketServer(3152);
  authServer.start();

  try {
    expect((await fetch('http://localhost:3152/api/health', { headers: { Cookie: 'panel_session=anything' } })).status).toBe(401);
    // ...and with the cookie the previous scheme used, which is now just a
    // string that names no session.
    expect((await fetch('http://localhost:3152/api/health', { headers: { Cookie: 'token=anything' } })).status).toBe(401);
    expect((await fetch('http://localhost:3152/?token=anything', { redirect: 'manual' })).status).toBe(401);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - public routes bypass auth', async () => {
  const authServer = new WebSocketServer(3153);
  authServer.start();

  try {
    // /health is public
    const health = await fetch('http://localhost:3153/health');
    expect(health.ok).toBe(true);

    // OPTIONS (CORS preflight) is public
    const options = await fetch('http://localhost:3153/api/anything', { method: 'OPTIONS' });
    expect(options.status).not.toBe(401);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - auth.insecure_open_access opens the dashboard (setup escape hatch)', async () => {
  const authServer = new WebSocketServer(3154);
  authServer.setInsecureOpenAccess(true);
  authServer.setApiRoutes({
    '/api/health': {
      GET: () => Response.json({ status: 'ok' }),
    },
  });
  authServer.start();

  try {
    const res = await fetch('http://localhost:3154/api/health');
    expect(res.ok).toBe(true);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - WebSocket upgrade allowed with a valid panel-session cookie', async () => {
  const authServer = new WebSocketServer(3155);
  const mgr = fakeSidecarManager('valid-access-token');
  authServer.setSidecarManager(mgr);
  authServer.start();

  const sessionId = mgr.sessions.create('s1').id;
  const cookie = `panel_session=${sessionId}`;

  try {
    const ws = new WebSocket('ws://localhost:3155/ws', {
      headers: { Cookie: cookie },
    } as any);

    const connected = await new Promise<boolean>((resolve) => {
      ws.onopen = () => resolve(true);
      ws.onerror = () => resolve(false);
      setTimeout(() => resolve(false), 2000);
    });

    expect(connected).toBe(true);
    // The plumbing this phase IS: upgrade stamps the session onto ws.data, and
    // open/close move the store's socket count. Without this assertion the
    // whole liveness mechanism could be unwired and every store-level test
    // would still pass.
    expect(mgr.sessions.socketsOpen(sessionId)).toBe(1);

    ws.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mgr.sessions.socketsOpen(sessionId)).toBe(0);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - tearing down a session hangs up on its live socket and refuses the reconnect', async () => {
  // The end-to-end shape of `jarvis revoke` against an open panel: not just
  // "the map entry is gone" but "the socket the attacker already had is
  // closed, and the reconnect it will immediately attempt is refused". A
  // socket is authorized ONCE, at the upgrade, and never re-checked.
  const authServer = new WebSocketServer(3158);
  const mgr = fakeSidecarManager('valid-access-token');
  authServer.setSidecarManager(mgr);
  authServer.start();

  const sessionId = mgr.sessions.create('s1').id;
  const cookie = `panel_session=${sessionId}`;

  try {
    const ws = new WebSocket('ws://localhost:3158/ws', { headers: { Cookie: cookie } } as any);
    const closed = new Promise<number>((resolve) => {
      ws.onclose = (e) => resolve(e.code);
    });
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('did not connect'));
      setTimeout(() => reject(new Error('connect timed out')), 2000);
    });
    expect(mgr.sessions.socketsOpen(sessionId)).toBe(1);

    mgr.sessions.deleteBySid('s1');

    expect(await closed).toBe(PANEL_SESSION_CLOSED_CODE);

    // And the cookie it still holds buys nothing on the way back in.
    const retry = new WebSocket('ws://localhost:3158/ws', { headers: { Cookie: cookie } } as any);
    const reconnected = await new Promise<boolean>((resolve) => {
      retry.onopen = () => resolve(true);
      retry.onerror = () => resolve(false);
      setTimeout(() => resolve(false), 1500);
    });
    expect(reconnected).toBe(false);
  } finally {
    authServer.stop();
  }
});

test('WebSocketServer - sendToClient unicasts JSON', async () => {
  let serverWsRef: any = null;

  server.setHandler({
    async onMessage(msg, ws) {
      serverWsRef = ws;
      return undefined;  // No auto-response
    },
    onConnect(_ws) {},
    onDisconnect(_ws) {},
  });

  server.start();

  const ws = new WebSocket('ws://localhost:3143/ws');
  const received: WSMessage[] = [];

  await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });

  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      received.push(JSON.parse(e.data));
    }
  };

  // Trigger to get ws ref
  ws.send(JSON.stringify({ type: 'command', payload: {}, timestamp: Date.now() }));
  await new Promise((resolve) => setTimeout(resolve, 200));

  // Unicast a tts_start message
  server.sendToClient(serverWsRef, {
    type: 'tts_start',
    payload: { requestId: 'test-123' },
    timestamp: Date.now(),
  });
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(received.length).toBe(1);
  expect(received[0]!.type).toBe('tts_start');
  expect((received[0]!.payload as any).requestId).toBe('test-123');

  ws.close();
  server.stop();
});

test('WebSocketServer - a daemon ?token= is redirected away even when the panel already has a session (#1163)', async () => {
  const authServer = new WebSocketServer(3164);
  const mgr = fakeSidecarManager('valid-access-token');
  authServer.setSidecarManager(mgr);
  authServer.setApiRoutes({ '/api/thing': { GET: () => Response.json({ ok: true }) } });
  authServer.start();
  const cookie = `panel_session=${mgr.sessions.create('s1').id}`;
  try {
    const res = await fetch('http://localhost:3164/?room=chat&token=valid-access-token', { headers: { Cookie: cookie }, redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/?room=chat');
    // A junk token first does not hide a real one behind it.
    const doubled = await fetch('http://localhost:3164/?token=junk&token=valid-access-token', { headers: { Cookie: cookie }, redirect: 'manual' });
    expect(doubled.status).toBe(302);
    expect(doubled.headers.get('location')).toBe('/');
    // A path that starts with two slashes is not redirected off-origin.
    const offsite = await fetch('http://localhost:3164//evil.example/x?token=valid-access-token', { headers: { Cookie: cookie }, redirect: 'manual' });
    expect(offsite.status).toBe(302);
    expect(offsite.headers.get('location')).toBe('/evil.example/x');
    // A ?token= the daemon did not mint (a dev server's own, e.g. Vite's) is left alone.
    const foreign = await fetch('http://localhost:3164/api/thing?token=vite-own-token', { headers: { Cookie: cookie }, redirect: 'manual' });
    expect(foreign.status).toBe(200);
  } finally {
    authServer.stop();
  }
});

test('withoutTokenParam keeps the redirect on this origin and drops every token', () => {
  const at = (path: string) => withoutTokenParam(new URL(`http://localhost:3142${path}`));
  expect(at('/?room=chat&token=a')).toBe('/?room=chat');
  expect(at('/?token=a&token=b')).toBe('/');
  expect(at('//evil.example/x?token=a')).toBe('/evil.example/x');
  expect(at('/\\evil.example/x?token=a')).toBe('/evil.example/x');
  expect(at('///evil.example?token=a&q=1')).toBe('/evil.example?q=1');
});

test('requestedSubprotocols keeps RFC 6455 tokens only, at most eight', () => {
  const req = (value?: string) => new Request('http://x/', value === undefined ? {} : { headers: { 'Sec-WebSocket-Protocol': value } });
  expect(requestedSubprotocols(req())).toEqual([]);
  expect(requestedSubprotocols(req('vite-hmr'))).toEqual(['vite-hmr']);
  expect(requestedSubprotocols(req('vite-hmr, vite-ping'))).toEqual(['vite-hmr', 'vite-ping']);
  expect(requestedSubprotocols(req('a b, ok, x;y, "q", ,'))).toEqual(['ok']);
  expect(requestedSubprotocols(req(Array.from({ length: 12 }, (_, i) => `p${i}`).join(',')))).toHaveLength(8);
});
