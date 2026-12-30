import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolRegistry } from '../actions/tools/registry.ts';
import { closeConnectors, type ConnectorHost } from './client.ts';
import { serveSignInFixture } from './fixture-server.ts';
import { ConnectorService } from './service.ts';
import { SignInAttempts, Account } from './sign-in.ts';
import { CONNECTOR_TOOL } from './tool.ts';

const BACK = 'http://localhost:3142/api/auth/connector/callback';
let dir: string, before: string | undefined, registry: ToolRegistry, service: ConnectorService, server: ReturnType<typeof serveSignInFixture>, host: ConnectorHost;
beforeEach(() => {
  before = process.env.JARVIS_SECRETS_DIR; dir = mkdtempSync(join(tmpdir(), 'sign-in-')); process.env.JARVIS_SECRETS_DIR = dir;
  host = { policy: 'private-allowed', localPrograms: true, ownPort: 3142 };
  registry = new ToolRegistry(); service = new ConnectorService(() => host, () => registry); server = serveSignInFixture();
});
afterEach(() => {
  closeConnectors(); server.stop();
  if (before === undefined) delete process.env.JARVIS_SECRETS_DIR; else process.env.JARVIS_SECRETS_DIR = before;
  rmSync(dir, { recursive: true, force: true });
});

const ask = async (extra: Record<string, unknown> = {}) => {
  const answer = await service.signIn({ name: 'Notes', url: server.url, ...extra }, BACK);
  if (!('authorize' in answer.body)) throw new Error(JSON.stringify(answer));
  return new URL(answer.body.authorize);
};
/** What the service does once the owner said yes: sends the browser back with a code. */
const yes = (page: URL, extra: Record<string, string> = {}) => new URLSearchParams({ code: server.allow(page), state: page.searchParams.get('state')!, ...extra });
const read = () => service.read().connectors;
const use = () => registry.execute(CONNECTOR_TOOL, { action: 'call', connector: 'Notes', tool: 'add_note', arguments: { text: 'milk' } });

test('signing in opens the page of the service, and only a yes there adds the connector', async () => {
  const page = await ask();
  expect(page.origin).toBe(new URL(server.url).origin);
  expect(page.searchParams.get('redirect_uri')).toBe(BACK);
  expect(page.searchParams.get('code_challenge_method')).toBe('S256');
  expect(read()).toEqual([]);
  expect(await service.returned(yes(page))).toEqual({ ok: true, message: 'Notes is connected.' });
  expect(read()).toMatchObject([{ name: 'Notes', transport: 'http', signedIn: true }]);
  expect(await use()).toBe('Added: milk');
  // The key is in no answer and in no plain file.
  for (const key of server.keys()) {
    expect(JSON.stringify(service.read())).not.toContain(key);
    for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file), 'latin1')).not.toContain(key);
  }
});

test('an answer counts once, and never without its own attempt', async () => {
  const page = await ask(), answer = yes(page);
  expect((await service.returned(new URLSearchParams({ code: 'x', state: 'made-up' }))).ok).toBe(false);
  expect((await service.returned(new URLSearchParams({ code: 'x' }))).ok).toBe(false);
  expect((await service.returned(answer)).ok).toBe(true);
  expect((await service.returned(answer)).message).toContain('already used');
  const refused = await ask({ name: 'Other notes' });
  expect(await service.returned(new URLSearchParams({ error: 'access_denied', state: refused.searchParams.get('state')! }))).toEqual({ ok: false, message: 'You did not allow Other notes, so nothing was connected.' });
  const mixed = await ask({ name: 'Other notes' });
  expect((await service.returned(yes(mixed, { iss: 'https://somewhere-else.example' }))).ok).toBe(false);
  expect(read()).toHaveLength(1);
  const attempts = new SignInAttempts<string>(), account = new Account(BACK);
  attempts.hold(account, 'late', 0);
  expect(attempts.take(account.attempt, 11 * 60_000)).toBeNull();
});

test('a key that ran out is renewed without asking, also by two calls at once', async () => {
  await service.returned(yes(await ask()));
  server.expire();
  expect(await Promise.all([use(), use()])).toEqual(['Added: milk', 'Added: milk']);
  closeConnectors(); server.expire();
  expect(await use()).toBe('Added: milk');
  expect(read()).toMatchObject([{ signedIn: true }]);
});

test('when the service ends the sign-in, Pillow says so, and signing in again keeps the same connector', async () => {
  await service.returned(yes(await ask()));
  const { id } = read()[0]!;
  closeConnectors(); server.revoke();
  await expect(use()).rejects.toThrow('Sign in again in Connections');
  expect(read()).toMatchObject([{ id, signedIn: false }]);
  const again = await service.signIn({ id }, BACK);
  expect((await service.returned(yes(new URL((again.body as { authorize: string }).authorize)))).ok).toBe(true);
  expect(read()).toMatchObject([{ id, signedIn: true }]);
  expect(await use()).toBe('Added: milk');
});

test('renaming keeps the sign-in, another address drops it, and removing forgets it', async () => {
  await service.returned(yes(await ask()));
  const { id } = read()[0]!;
  expect((await service.save(id, { name: 'My notes', transport: 'http', url: server.url, headers: [] })).status).toBe(200);
  expect(read()).toMatchObject([{ name: 'My notes', signedIn: true }]);
  expect((await service.save(id, { name: 'My notes', transport: 'http', url: `${server.url}?other=1`, headers: [] })).status).toBe(422);
  expect(service.remove(id)).toBe(true);
  expect((await service.save(null, { name: 'My notes', transport: 'http', url: server.url, headers: [] })).status).toBe(422);
});

test('a service without sign-in for new apps says to use a key, and one that needs none connects at once', async () => {
  server.registration = false;
  expect(await service.signIn({ name: 'Notes', url: server.url }, BACK)).toMatchObject({ status: 422, body: { kind: 'refused', error: 'Notes does not let Pillow sign in. Add it with a key instead.' } });
  server.open = true;
  expect((await service.signIn({ name: 'Notes', url: server.url }, BACK)).status).toBe(201);
  expect(read()).toMatchObject([{ name: 'Notes' }]);
  expect(read()[0]).not.toHaveProperty('signedIn');
});

test('a page that is not a web page is never handed to the browser, and a hosted Pillow asks no local server', async () => {
  server.page = 'javascript:alert(1)';
  expect((await service.signIn({ name: 'Notes', url: server.url }, BACK)).body).not.toHaveProperty('authorize');
  host = { policy: 'public-only', localPrograms: false, ownPort: 3142 };
  expect((await service.signIn({ name: 'Notes', url: server.url }, BACK)).body).toMatchObject({ kind: 'not_allowed' });
  expect((await service.signIn({ service: 'no-such-service' }, BACK)).status).toBe(400);
});
