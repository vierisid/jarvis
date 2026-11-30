import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createHmac } from 'node:crypto';
import { createApiRoutes, type ApiContext } from './api-routes.ts';
import type { JarvisConfig } from '../config/types.ts';
import { forgetManagedRings, setManagedDoorbell } from '../peers/managed.ts';

type Handler = (req: Request) => Response | Promise<Response>;

/**
 * Hosting's collab doorbell (docs/peers/README.md, "Managed mode"). PUBLIC,
 * like the Google doorbell: the HMAC over the exact body is the whole access
 * control, and the body carries no data.
 */
const DOORBELL = 'd'.repeat(64);
const BLOCK = {
  server_url: 'https://collab.invalid',
  instance_id: 'i-1',
  authorize_url: 'https://app.invalid/api/collab/oauth/authorize',
  login_url: 'https://app.invalid/api/collab/instance/authorize',
  roster_url: 'https://app.invalid/api/collab/instance/roster',
  secret: 'e'.repeat(64),
  doorbell_secret: DOORBELL,
  engine_path: '/opt/jarvis-collab/bin/collab-claude',
};

function route(block: Record<string, unknown> | null = BLOCK) {
  const config = {
    daemon: { port: 3142, data_dir: '/tmp/jarvis', db_path: '/tmp/jarvis/jarvis.db' },
    ...(block ? { usejarvis_collab: block } : {}),
  } as JarvisConfig;
  const routes = createApiRoutes({ daemonStartedAt: Date.now(), healthMonitor: {} as ApiContext['healthMonitor'], config } as ApiContext) as Record<string, { POST?: Handler }>;
  return routes['/api/webhooks/usejarvis/collab']!.POST!;
}

const ring = (body: string, secret = DOORBELL) => new Request('http://localhost/api/webhooks/usejarvis/collab', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-jarvis-signature': createHmac('sha256', secret).update(body).digest('hex') },
  body,
});
const body = (at = new Date().toISOString()) => JSON.stringify({ event: 'roster_changed', at });

beforeEach(() => forgetManagedRings());
afterEach(() => setManagedDoorbell(null));

describe('POST /api/webhooks/usejarvis/collab', () => {
  it('rings the managed peers on a good doorbell, and answers at once', async () => {
    let rung = 0;
    setManagedDoorbell(() => { rung++; });
    const res = await route()(ring(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, rung: true });
    expect(rung).toBe(1);
  });

  it('accepts a good doorbell while nothing listens (the notch is off): hosting stops ringing', async () => {
    const res = await route()(ring(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, rung: false });
  });

  it('is 404 without a whole usejarvis_collab block', async () => {
    expect((await route(null)(ring(body()))).status).toBe(404);
    const { doorbell_secret: _, ...partial } = BLOCK;
    expect((await route(partial)(ring(body()))).status).toBe(404);
  });

  it('rejects a bad signature and rings nothing', async () => {
    let rung = 0;
    setManagedDoorbell(() => { rung++; });
    expect((await route()(ring(body(), 'f'.repeat(64)))).status).toBe(401);
    const unsigned = new Request('http://localhost/api/webhooks/usejarvis/collab', { method: 'POST', body: body() });
    expect((await route()(unsigned)).status).toBe(401);
    // A 64-character non-ASCII signature is a 401, not a throw.
    const odd = new Request('http://localhost/api/webhooks/usejarvis/collab', { method: 'POST', headers: { 'x-jarvis-signature': '\u00e9'.repeat(64) }, body: body() });
    expect((await route()(odd)).status).toBe(401);
    expect(rung).toBe(0);
  });

  it('refuses the same signed doorbell a second time, and rings nothing for it', async () => {
    let rung = 0;
    setManagedDoorbell(() => { rung++; });
    const once = body();
    expect((await route()(ring(once))).status).toBe(200);
    const again = await route()(ring(once));
    expect(again.status).toBe(409);
    expect(rung).toBe(1);
    expect((await route()(ring(body(new Date(Date.now() + 1000).toISOString())))).status).toBe(200);
    expect(rung).toBe(2);
  });

  it('rejects a stale or a future doorbell', async () => {
    expect((await route()(ring(body(new Date(Date.now() - 6 * 60_000).toISOString())))).status).toBe(400);
    expect((await route()(ring(body(new Date(Date.now() + 6 * 60_000).toISOString())))).status).toBe(400);
  });

  it('rejects another event, and a body too large to be a doorbell', async () => {
    expect((await route()(ring(JSON.stringify({ event: 'other', at: new Date().toISOString() })))).status).toBe(400);
    expect((await route()(ring('x'.repeat(5000)))).status).toBe(413);
  });
});
