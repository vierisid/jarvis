/**
 * The same layer against the real engine. Runs only when asked for:
 *
 *   JARVIS_TEST_PEERS_ENGINE=/path/to/collab-claude bun test src/peers/engine-real.test.ts
 *
 * It needs no network: the managed test signs in at a stand-in for hosting
 * on 127.0.0.1, and the other signs in nowhere (set COLLAB_SERVER_URL to an
 * address on this machine when the engine was built with no default server,
 * or it asks for one). The engine checks who owns every
 * folder from its data up to the home folder, so the brain's data folder of
 * this test is made inside HOME.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { EngineDialog } from './engine-client.ts';
import { PeerEngine } from './engine.ts';
import { PeerLink, engineErrorCode } from './link.ts';
import type { PeerDecision } from './link.ts';
import { ManagedPeers, managedEnginePins, readManagedCollab } from './managed.ts';
import { createHmac } from 'node:crypto';

const path = process.env.JARVIS_TEST_PEERS_ENGINE;
const made: string[] = [];
afterAll(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }); });

async function until(done: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('waited too long');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe.skipIf(!path)('the real engine under the brain', () => {
  test('comes up, counts the brain as able to ask a person, and hands it a dialog', async () => {
    const brain = mkdtempSync(join(homedir(), '.jarvis-peers-test-'));
    made.push(brain);
    const dialogs: EngineDialog[] = [];
    let closeAtOnce = true;
    const engine = new PeerEngine({
      path: path!, brainDataDir: brain,
      // As if the brain had been started from a coding agent's shell, with a keychain it must not touch in a test.
      env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', AI_AGENT: 'claude-code/2.1', COLLAB_INTERACTIVE: '0', COLLAB_KEYSTORE: 'file' },
      onDialog: async (dialog) => { dialogs.push(dialog); if (!closeAtOnce) await new Promise((resolve) => setTimeout(resolve, 600)); return { action: 'cancel' }; },
    });
    engine.start();
    await until(() => engine.state() === 'up');

    const status = await engine.call('account', { action: 'status' });
    expect(status.failed).toBe(false);
    expect(status.text).toContain('Logged in: no');
    expect(status.text).toContain('Dialogs: available');

    // The first dialog is closed the moment it comes, as it is when no notch is up to show it.
    // The engine must not take that for proof that nobody can ever be asked.
    expect((await engine.call('policy', { action: 'set', kind: 'task', effect: 'deny' })).text).toContain('nothing changed');
    expect(dialogs.length).toBe(1);
    expect((await engine.call('account', { action: 'status' })).text).toContain('Dialogs: available');
    dialogs.length = 0;
    closeAtOnce = false;

    const change = await engine.call('policy', { action: 'set', kind: 'message', effect: 'ask' });
    expect(dialogs.length).toBe(1);
    expect(dialogs[0]!.mode).toBe('form');
    expect(dialogs[0]!.during).toEqual({ tool: 'policy', args: { action: 'set', kind: 'message', effect: 'ask' } });
    expect(dialogs[0]!.fields.choice?.options?.map((option) => option.value)).toEqual(['confirm', 'reject']);
    expect(change.text).toContain('nothing changed');
    expect((await engine.call('policy', { action: 'show' })).text).toContain('default message: allow');

    const read = await engine.read('status');
    expect((read.account as { loggedIn: boolean }).loggedIn).toBe(false);
    expect((await engine.read('contacts')).contacts).toEqual([]);
    expect((await engine.read('inbox')).items).toEqual([]);
    expect((await engine.read('tasks')).tasks).toEqual([]);
    engine.stop();
  }, 30_000);

  test('signing in with no way to reach the server asks about the server, opens no page, and ends by itself', async () => {
    const brain = mkdtempSync(join(homedir(), '.jarvis-peers-test-'));
    made.push(brain);
    const link = new PeerLink();
    const engine = new PeerEngine({
      path: path!, brainDataDir: brain, env: { ...process.env, COLLAB_KEYSTORE: 'file' },
      onDialog: link.dialog, onNotice: link.notice, onState: link.engineState,
    });
    link.attach(engine);
    engine.start();
    await until(() => engine.state() === 'up');
    const seen: PeerDecision[] = [];
    const pages: string[] = [];
    const started = Date.now();
    const result = await link.call('account', { action: 'login' }, {
      // A person reads it first.
      server: async (decision) => { seen.push(decision); await new Promise((resolve) => setTimeout(resolve, 500)); return { choice: 'yes' }; },
      page: async (decision) => { pages.push(decision.url ?? ''); return null; },
    }, 60_000);
    // Shapes only: which server it is, is not printed here.
    expect(seen.map((decision) => decision.kind)).toEqual(['server']);
    expect(seen[0]!.host).toMatch(/^[a-z0-9.-]+(:\d+)?$/);
    expect(pages).toEqual([]);
    expect(result.failed || !!engineErrorCode(result.text) || /fail|could not|cannot|unreachable/i.test(result.text)).toBe(true);
    expect(/^Logged in/.test(result.text)).toBe(false);
    expect(Date.now() - started).toBeLessThan(40_000);
    await link.refresh();
    expect(link.account().signedIn).toBe(false);
    console.log('[real] the engine\'s word for an unreachable server:', engineErrorCode(result.text) ?? '(none, not marked as a refusal)', '| marked failed:', result.failed, '| ms:', Date.now() - started);
    engine.stop();
  }, 70_000);
});

/**
 * Managed mode against the real engine, with hosting and the relays played by
 * a server on this machine: the engine's own sign-in, completed by the brain
 * with no browser, through to the token exchange and the device's
 * registration, which is refused once as hosting does while it removes an old
 * device. Nothing leaves this machine.
 */
describe.skipIf(!path)('the real engine, managed by hosting', () => {
  test('signs in with no browser: the page carries the device, the brain completes it, and a refused registration is tried again', async () => {
    const brain = mkdtempSync(join(homedir(), '.jarvis-peers-test-'));
    made.push(brain);
    const secret = 'c3'.repeat(32);
    const logins: { body: string; signature: string | null }[] = [];
    const registrations: number[] = [];
    let device = '';
    const jwt = `e30.${Buffer.from(JSON.stringify({ sub: 'acct-1' })).toString('base64url')}.sig`;
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(req): Promise<Response> {
        const url = new URL(req.url);
        const base = url.origin;
        if (url.pathname === '/.well-known/collab-server') {
          return Response.json({ protocolVersions: [1], issuer: base, authorizationEndpoint: `${base}/api/collab/oauth/authorize`, tokenEndpoint: `${base}/oauth/token`, jwksUri: `${base}/jwks` });
        }
        if (url.pathname === '/api/collab/instance/authorize') {
          const body = await req.text();
          logins.push({ body, signature: req.headers.get('x-jarvis-signature') });
          const asked = new URL((JSON.parse(body) as { authorizeUrl: string }).authorizeUrl);
          device = asked.searchParams.get('device_id') ?? '';
          if (!device) return Response.json({ error: 'device_id is required' }, { status: 400 });
          return Response.json({ redirect: `${asked.searchParams.get('redirect_uri')}?code=code-1&state=${encodeURIComponent(asked.searchParams.get('state') ?? '')}&iss=${encodeURIComponent(base)}` });
        }
        if (url.pathname === '/api/collab/instance/roster') return Response.json({ deviceId: device || null, orgs: [{ id: 'o', name: 'Acme' }], people: [] });
        if (url.pathname === '/oauth/token') return Response.json({ access_token: jwt, refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 3600 });
        if (url.pathname === '/v1/devices' && req.method === 'POST') {
          registrations.push(Date.now());
          if (registrations.length === 1) return Response.json({ error: { code: 'forbidden', message: 'The previous device is still being removed; try again shortly.' } }, { status: 409 });
          const sent = await req.json() as Record<string, unknown>;
          return Response.json({ deviceId: device, signingPublicKey: sent.signingPublicKey, encryptionPublicKey: sent.encryptionPublicKey, displayName: sent.displayName, supportedVersions: sent.supportedVersions, revoked: false }, { status: 201 });
        }
        return new Response('not here', { status: 503 });
      },
    });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const managed = readManagedCollab({ usejarvis_collab: {
        server_url: base, instance_id: 'i-1', authorize_url: `${base}/api/collab/oauth/authorize`, login_url: `${base}/api/collab/instance/authorize`,
        roster_url: `${base}/api/collab/instance/roster`, secret, doorbell_secret: 'd4'.repeat(32), engine_path: path!,
      } })!;
      const link = new PeerLink();
      const engine = new PeerEngine({
        path: path!, brainDataDir: brain, env: { ...process.env, COLLAB_KEYSTORE: 'keychain', COLLAB_SERVER_URL: 'https://elsewhere.invalid' }, pinned: managedEnginePins(managed),
        onDialog: link.dialog, onNotice: link.notice, onState: link.engineState,
      });
      link.attach(engine);
      const lines: string[] = [];
      const peers = new ManagedPeers({ link, config: () => managed, log: (line) => lines.push(line), loginFirstMs: 200, loginMaxMs: 400, noClock: true });
      peers.start();
      engine.start();
      await until(() => engine.state() === 'up');
      await until(() => lines.includes('[peers] signed in to the team'), 60_000);
      expect(link.account().signedIn && link.account().registered).toBe(true);
      // The page the engine asked to open went to hosting, signed, and carried the engine's own device.
      expect(logins).toHaveLength(1);
      expect(logins[0]!.signature).toBe(createHmac('sha256', secret).update(logins[0]!.body).digest('hex'));
      const page = new URL((JSON.parse(logins[0]!.body) as { authorizeUrl: string }).authorizeUrl);
      expect(`${page.origin}${page.pathname}`).toBe(`${base}/api/collab/oauth/authorize`);
      expect(device).toMatch(/^[A-Za-z0-9_-]{22}$/);
      for (const name of ['redirect_uri', 'state', 'code_challenge', 'client_id']) expect(page.searchParams.get(name)).toBeTruthy();
      // Refused once, then registered on the next try.
      expect(registrations).toHaveLength(2);
      expect(lines.filter((line) => line.includes('did not finish'))).toHaveLength(1);
      expect(lines).toContain('[peers] signed in to the team');
      // Every run of the program has the pins: the reads see the relays and the trust in vouches.
      const status = await engine.read('status');
      expect(JSON.stringify(status)).toContain(base);
      const contacts = await engine.read('contacts');
      expect(contacts.trustControlPlaneVouches).toBe(true);
      // A file keystore although the environment asked for the keychain, and the trust in vouches pinned on.
      expect(status.keystore).toEqual(expect.objectContaining({ kind: 'file' }));
      expect(status.trustControlPlaneVouches).toEqual({ on: true, pinned: true });
      peers.stop();
      engine.stop();
    } finally {
      server.stop(true);
    }
  }, 90_000);
});
