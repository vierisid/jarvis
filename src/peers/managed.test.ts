import { afterEach, describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { engineEnv } from './engine-process.ts';
import { PeerLink, managedPeople } from './link.ts';
import {
  ManagedPeers, checkManagedDoorbell, managedAuthorizeMatches, managedEnginePins, managedLogin, parseManagedRoster,
  readManagedCollab, readManagedRoster, ringManagedDoorbell, setManagedDoorbell,
} from './managed.ts';
import type { ManagedCollab, ManagedRoster } from './managed.ts';
import { FakeEngine, FakeServer } from './testing/fake-engines.ts';

const SECRET = 'a1'.repeat(32);
const DOORBELL = 'b2'.repeat(32);
const ME = 'MeMeMeMeMeMeMeMeMeMeMe';
const ADA = 'AdaAdaAdaAdaAdaAdaAdaA';
const LEO = 'LeoLeoLeoLeoLeoLeoLeoL';
const GONE = 'GoneGoneGoneGoneGone_-';
const SHY = 'ShyShyShyShyShyShyShyS';

const BLOCK = {
  server_url: 'https://collab.invalid',
  instance_id: '7b0f5a8e-2a52-4c4b-9a59-1f3e3a1c9d10',
  authorize_url: 'https://app.invalid/api/collab/oauth/authorize',
  login_url: 'https://app.invalid/api/collab/instance/authorize',
  roster_url: 'https://app.invalid/api/collab/instance/roster',
  secret: SECRET,
  doorbell_secret: DOORBELL,
  engine_path: '/opt/jarvis-collab/bin/collab-claude',
};
const MANAGED = readManagedCollab({ usejarvis_collab: BLOCK })!;
const sign = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('hex');

afterEach(() => setManagedDoorbell(null));

describe('the usejarvis_collab block', () => {
  test('a whole block is managed mode', () => {
    expect(MANAGED).toEqual({
      serverUrl: BLOCK.server_url, instanceId: BLOCK.instance_id, authorizeUrl: BLOCK.authorize_url, loginUrl: BLOCK.login_url,
      rosterUrl: BLOCK.roster_url, secret: SECRET, doorbellSecret: DOORBELL, enginePath: BLOCK.engine_path,
    });
  });

  test('no block is the self-hosted path', () => {
    expect(readManagedCollab({})).toBeNull();
    expect(readManagedCollab({ usejarvis_collab: undefined })).toBeNull();
  });

  test('a partial or malformed block is no block', () => {
    for (const key of Object.keys(BLOCK)) {
      const partial: Record<string, string> = { ...BLOCK };
      delete partial[key];
      expect(readManagedCollab({ usejarvis_collab: partial })).toBeNull();
    }
    const bad = (more: Record<string, unknown>) => readManagedCollab({ usejarvis_collab: { ...BLOCK, ...more } as never });
    expect(bad({ secret: 'short' })).toBeNull();
    expect(bad({ doorbell_secret: 'z'.repeat(64) })).toBeNull();
    expect(bad({ engine_path: 'bin/collab-claude' })).toBeNull();
    expect(bad({ login_url: 'http://app.invalid/api/collab/instance/authorize' })).toBeNull();
    expect(bad({ roster_url: 'https://user:pw@app.invalid/roster' })).toBeNull();
    expect(bad({ server_url: 'not a url' })).toBeNull();
    expect(bad({ instance_id: 42 })).toBeNull();
    expect(readManagedCollab({ usejarvis_collab: [] as never })).toBeNull();
    expect(readManagedCollab({ usejarvis_collab: 'yes' as never })).toBeNull();
    // This machine itself may be reached over http: a local stack, a test.
    expect(bad({ roster_url: 'http://127.0.0.1:4000/roster' })).not.toBeNull();
  });
});

describe('the engine environment in managed mode', () => {
  test('the relays, the trust in vouches and a file keystore are pinned over the environment', () => {
    const base = { PATH: '/usr/bin', HOME: '/home/jarvis', COLLAB_SERVER_URL: 'https://elsewhere.invalid', COLLAB_KEYSTORE: 'keychain', COLLAB_TRUST_CONTROL_PLANE_VOUCHES: '0' };
    const env = engineEnv(base, '/data/peers/engine', 'linux', managedEnginePins(MANAGED));
    expect(env.COLLAB_SERVER_URL).toBe('https://collab.invalid');
    expect(env.COLLAB_TRUST_CONTROL_PLANE_VOUCHES).toBe('1');
    expect(env.COLLAB_KEYSTORE).toBe('file');
    // The POC's own forced settings stand.
    expect(env.COLLAB_DATA_DIR).toBe('/data/peers/engine');
    expect(env.COLLAB_INTERACTIVE).toBe('1');
    expect(env.COLLAB_UNATTENDED_TASKS).toBe('0');
  });

  test('only COLLAB_ names can be pinned', () => {
    const env = engineEnv({ PATH: '/usr/bin' }, '/d', 'linux', { OPENAI_API_KEY: 'sk', COLLAB_X: '1' });
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.COLLAB_X).toBe('1');
  });

  test('without pins nothing changes for the self-hosted path', () => {
    const base = { PATH: '/usr/bin', COLLAB_SERVER_URL: 'https://mine.invalid' };
    expect(engineEnv(base, '/d', 'linux', {})).toEqual(engineEnv(base, '/d', 'linux'));
    expect(engineEnv(base, '/d', 'linux').COLLAB_TRUST_CONTROL_PLANE_VOUCHES).toBeUndefined();
  });
});

/** Hosting, as the brain meets it: login, roster, and the engine's own door on this machine. */
function hosting(managed: ManagedCollab = MANAGED) {
  const calls: { url: string; method: string; body: string; signature: string | null }[] = [];
  const door: string[] = [];
  const state = {
    login: [] as { status: number; body: unknown }[],
    roster: { deviceId: ME, orgs: [{ id: 'org_a', name: 'Acme' }], people: [{ deviceId: ADA, name: 'Ada Lovelace', orgs: ['org_a'] }] } as unknown,
    rosterStatus: 200,
    redirectTo: null as string | null,
  };
  const get = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    const signature = new Headers(init?.headers).get('x-jarvis-signature');
    calls.push({ url, method: init?.method ?? 'GET', body, signature });
    if (url === managed.loginUrl) {
      if (signature !== sign(managed.secret, body)) return Response.json({ error: 'bad signature' }, { status: 401 });
      const next = state.login.shift();
      if (next) return Response.json(next.body, { status: next.status });
      const asked = new URL((JSON.parse(body) as { authorizeUrl: string }).authorizeUrl);
      if (!asked.searchParams.get('device_id')) return Response.json({ error: 'device_id is required' }, { status: 400 });
      const back = state.redirectTo ?? `${asked.searchParams.get('redirect_uri')}?code=c-1&state=${asked.searchParams.get('state')}&iss=${encodeURIComponent('https://collab.invalid')}`;
      return Response.json({ redirect: back });
    }
    if (url === managed.rosterUrl) {
      if (signature !== sign(managed.secret, body)) return Response.json({ error: 'bad signature' }, { status: 401 });
      return Response.json(state.roster, { status: state.rosterStatus });
    }
    if (url.startsWith('http://127.0.0.1:')) { door.push(url); return new Response('Login complete.'); }
    throw new Error(`nothing answers ${url}`);
  }) as typeof fetch;
  return { get, calls, door, state };
}

const PAGE = `${BLOCK.authorize_url}?response_type=code&client_id=collab-mcp&redirect_uri=${encodeURIComponent('http://127.0.0.1:43123/callback')}&state=s-1&device_id=${ME}`;

describe('signing in without a browser', () => {
  test('only hosting\'s own page is hosting\'s page', () => {
    expect(managedAuthorizeMatches(MANAGED, PAGE)).toBe(true);
    expect(managedAuthorizeMatches(MANAGED, 'https://app.invalid/api/collab/oauth/authorize')).toBe(true);
    expect(managedAuthorizeMatches(MANAGED, 'https://app.invalid/api/collab/oauth/authorize/')).toBe(false);
    expect(managedAuthorizeMatches(MANAGED, 'https://app.invalid/api/collab/oauth/other?x=1')).toBe(false);
    expect(managedAuthorizeMatches(MANAGED, 'https://evil.invalid/api/collab/oauth/authorize')).toBe(false);
    expect(managedAuthorizeMatches(MANAGED, 'http://app.invalid/api/collab/oauth/authorize')).toBe(false);
    expect(managedAuthorizeMatches(MANAGED, 'https://app.invalid:8443/api/collab/oauth/authorize')).toBe(false);
    expect(managedAuthorizeMatches(MANAGED, 'https://u:p@app.invalid/api/collab/oauth/authorize')).toBe(false);
    expect(managedAuthorizeMatches(MANAGED, 'nonsense')).toBe(false);
  });

  test('another page is never sent anywhere', async () => {
    const { get, calls } = hosting();
    expect(await managedLogin(MANAGED, 'https://collab.invalid/authorize?state=1', { fetch: get })).toEqual({ ok: false, why: 'not_ours' });
    expect(await managedLogin(MANAGED, 'https://evil.invalid/api/collab/oauth/authorize?state=1', { fetch: get })).toEqual({ ok: false, why: 'not_ours' });
    expect(calls).toEqual([]);
  });

  test('hosting\'s page goes to login_url, signed over the exact bytes, and the way back is knocked on', async () => {
    const { get, calls, door } = hosting();
    const at = Date.parse('2026-11-27T10:00:00.000Z');
    expect(await managedLogin(MANAGED, PAGE, { fetch: get, now: () => at })).toEqual({ ok: true });
    expect(calls[0]!.url).toBe(BLOCK.login_url);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.body).toBe(JSON.stringify({ instanceId: BLOCK.instance_id, at: '2026-11-27T10:00:00.000Z', authorizeUrl: PAGE }));
    expect(calls[0]!.signature).toBe(sign(SECRET, calls[0]!.body));
    expect(door).toEqual([`http://127.0.0.1:43123/callback?code=c-1&state=s-1&iss=${encodeURIComponent('https://collab.invalid')}`]);
  });

  test('a refusal is said, with hosting\'s word for it, and nothing is knocked on', async () => {
    const { get, door, state } = hosting();
    state.login.push({ status: 409, body: { error: 'The previous device is still being removed; try again shortly.' } });
    expect(await managedLogin(MANAGED, PAGE, { fetch: get })).toEqual({ ok: false, why: 'refused', status: 409, error: 'The previous device is still being removed; try again shortly.' });
    expect(door).toEqual([]);
  });

  test('a way back that is not the engine\'s own door on this machine is not followed', async () => {
    for (const redirect of [
      'https://evil.invalid/callback?code=c&state=s-1',
      'http://10.0.0.5:43123/callback?code=c&state=s-1',
      'http://127.0.0.1:9999/callback?code=c&state=s-1',
      'http://127.0.0.1:43123/elsewhere?code=c&state=s-1',
      'http://127.0.0.1:43123/callback?code=c&state=other',
    ]) {
      const { get, door, state } = hosting();
      state.redirectTo = redirect;
      expect(await managedLogin(MANAGED, PAGE, { fetch: get })).toEqual({ ok: false, why: 'bad_answer' });
      expect(door).toEqual([]);
    }
  });

  test('hosting that does not answer is said as such', async () => {
    const down = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    expect(await managedLogin(MANAGED, PAGE, { fetch: down })).toEqual({ ok: false, why: 'unreachable' });
  });
});

describe('the roster', () => {
  test('is read signed, and checked entry by entry', async () => {
    const { get, calls, state } = hosting();
    state.roster = {
      deviceId: ME,
      orgs: [{ id: 'org_a', name: 'Acme' }, { id: 'org_b', name: 'Globex\u202e' }, { id: '', name: 'Nameless' }],
      people: [
        { deviceId: ADA, name: 'Ada <b>Lovelace</b>\u200b', orgs: ['org_a', 'org_b', 'org_x', 7] },
        { deviceId: 'short', name: 'Bad device' },
        { deviceId: LEO, name: '' },
        { deviceId: ADA, name: 'Ada again' },
      ],
    };
    const read = await readManagedRoster(MANAGED, { fetch: get, now: () => 0 });
    expect(read).toEqual({ ok: true, roster: { deviceId: ME, orgs: [{ id: 'org_a', name: 'Acme' }, { id: 'org_b', name: 'Globex' }], people: [{ deviceId: ADA, name: 'Ada bLovelaceb', orgs: ['org_a', 'org_b'] }] } });
    expect(calls[0]!.body).toBe(JSON.stringify({ instanceId: BLOCK.instance_id, at: new Date(0).toISOString() }));
    expect(calls[0]!.signature).toBe(sign(SECRET, calls[0]!.body));
  });

  test('a roster that is not one, or a refusal, is no roster', async () => {
    expect(parseManagedRoster(null)).toBeNull();
    expect(parseManagedRoster({ people: [] })).toBeNull();
    expect(parseManagedRoster({ deviceId: null, orgs: [], people: [] })).toEqual({ deviceId: null, orgs: [], people: [] });
    const { get, state } = hosting();
    state.rosterStatus = 404;
    state.roster = { error: 'not found' };
    expect(await readManagedRoster(MANAGED, { fetch: get })).toEqual({ ok: false, why: 'refused', status: 404, error: 'not found' });
  });

  test('is read from a real server on this machine', async () => {
    const seen: { body: string; signature: string | null }[] = [];
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(req) {
        seen.push({ body: await req.text(), signature: req.headers.get('x-jarvis-signature') });
        return Response.json({ deviceId: null, orgs: [{ id: 'o', name: 'Acme' }], people: [{ deviceId: ADA, name: 'Ada', orgs: ['o'] }] });
      },
    });
    try {
      const local = readManagedCollab({ usejarvis_collab: { ...BLOCK, roster_url: `http://127.0.0.1:${server.port}/api/collab/instance/roster` } })!;
      const read = await readManagedRoster(local);
      expect(read.ok && read.roster.people).toEqual([{ deviceId: ADA, name: 'Ada', orgs: ['o'] }]);
      expect(seen[0]!.signature).toBe(sign(SECRET, seen[0]!.body));
    } finally {
      server.stop(true);
    }
  });
});

describe('naming the team', () => {
  const roster: ManagedRoster = {
    deviceId: ME,
    orgs: [{ id: 'org_a', name: 'Acme' }, { id: 'org_b', name: 'Globex' }],
    people: [
      { deviceId: ADA, name: 'Ada Lovelace', orgs: ['org_a', 'org_b'] },
      { deviceId: LEO, name: 'Ada Lovelace', orgs: ['org_b'] },
      { deviceId: GONE, name: 'Gone Person', orgs: ['org_a'] },
    ],
  };
  const contact = (deviceId: string, more: Record<string, unknown> = {}) => ({ deviceId, localName: null, ownDevice: null, trust: 'vouched', status: 'active', statusReason: null, ...more });

  test('vouched contacts are named by the roster, with their organisations, and two of one name are told apart', () => {
    expect(managedPeople({ contacts: [contact(ADA), contact(LEO)] }, roster)).toEqual([
      { id: ADA, name: 'Ada Lovelace', own: false, trust: 'vouched', orgs: ['Acme', 'Globex'] },
      { id: LEO, name: 'Ada Lovelace 2', own: false, trust: 'vouched', orgs: ['Globex'] },
    ]);
  });

  test('the engine decides who is reachable: removed, no longer listed and unverified contacts are hidden', () => {
    const people = managedPeople({ contacts: [
      contact(ADA),
      contact(GONE, { status: 'removed', statusReason: 'server_missing', trust: 'removed_by_peer' }),
      contact(LEO, { status: 'unverified', trust: 'unverified' }),
    ] }, roster);
    expect(people.map((one) => one.id)).toEqual([ADA]);
  });

  test('a contact nobody named is nobody here, and the roster names nobody the engine does not hold', () => {
    expect(managedPeople({ contacts: [contact(SHY)] }, roster)).toEqual([]);
    expect(managedPeople({ contacts: [] }, roster)).toEqual([]);
    // One the owner connected by a code before keeps the name they typed.
    expect(managedPeople({ contacts: [contact(SHY, { localName: 'Sam', trust: 'verified' })] }, roster)).toEqual([{ id: SHY, name: 'Sam', own: false, trust: 'verified' }]);
  });
});

describe('the doorbell', () => {
  const at = Date.parse('2026-11-27T10:00:00.000Z');
  const body = JSON.stringify({ event: 'roster_changed', at: '2026-11-27T10:00:00.000Z' });

  test('a good ring is taken', () => {
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, body), at)).toBe('ok');
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, body), at + 4 * 60_000)).toBe('ok');
  });

  test('a bad signature is not, whatever its shape', () => {
    expect(checkManagedDoorbell(DOORBELL, body, null, at)).toBe('bad_signature');
    expect(checkManagedDoorbell(DOORBELL, body, sign(SECRET, body), at)).toBe('bad_signature');
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, `${body} `), at)).toBe('bad_signature');
    expect(checkManagedDoorbell(DOORBELL, body, '\u00e9'.repeat(64), at)).toBe('bad_signature');
  });

  test('an old or a future ring is stale, and another body is a bad one', () => {
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, body), at + 6 * 60_000)).toBe('stale');
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, body), at - 6 * 60_000)).toBe('stale');
    const other = JSON.stringify({ event: 'something_else', at: '2026-11-27T10:00:00.000Z' });
    expect(checkManagedDoorbell(DOORBELL, other, sign(DOORBELL, other), at)).toBe('bad_body');
    expect(checkManagedDoorbell(DOORBELL, 'not json', sign(DOORBELL, 'not json'), at)).toBe('bad_body');
    const noAt = JSON.stringify({ event: 'roster_changed' });
    expect(checkManagedDoorbell(DOORBELL, noAt, sign(DOORBELL, noAt), at)).toBe('bad_body');
  });

  test('rings whoever listens, and says when nobody does', () => {
    expect(ringManagedDoorbell()).toBe(false);
    let rung = 0;
    setManagedDoorbell(() => { rung++; });
    expect(ringManagedDoorbell()).toBe(true);
    expect(rung).toBe(1);
  });
});

async function until(done: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('waited too long');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A managed brain's link and engine, with hosting in front of them. */
function brain(more: { refuse?: number } = {}) {
  const server = new FakeServer();
  server.authorizeUrl = BLOCK.authorize_url;
  const engine = new FakeEngine(server, ME, 'me');
  const host = hosting();
  // The engine's sign-in finishes when its door was knocked on.
  engine.browser = async () => host.door.length > 0;
  engine.refuseRegistration = more.refuse ?? 0;
  engine.contacts.set(ADA, { deviceId: ADA, localName: null, ownDevice: null, serverDisplayName: 'ada-laptop', createdAt: 0, trust: 'vouched' });
  const lines: string[] = [];
  const link = new PeerLink({ readMs: 0 });
  link.attach(engine);
  engine.dialog = link.dialog;
  const peers = new ManagedPeers({ link, config: () => MANAGED, fetch: host.get, log: (line) => lines.push(line), loginFirstMs: 20, loginMaxMs: 80, noClock: true });
  return { server, engine, host, link, peers, lines };
}

describe('a managed brain', () => {
  test('signs itself in at start, with no browser and no person, and names its team', async () => {
    const { engine, host, link, peers, lines } = brain();
    peers.start();
    link.engineState('up');
    await until(() => link.account().signedIn && link.people().length > 0);
    expect(engine.signedIn).toBe(true);
    // The page the engine asked to open went to hosting, and carried the engine's device.
    expect(engine.pages).toHaveLength(1);
    expect(new URL(engine.pages[0]!).searchParams.get('device_id')).toBe(ME);
    const login = host.calls.find((call) => call.url === BLOCK.login_url)!;
    expect(JSON.parse(login.body).authorizeUrl).toBe(engine.pages[0]);
    expect(link.people()).toEqual([{ id: ADA, name: 'Ada Lovelace', own: false, trust: 'vouched', orgs: ['Acme'] }]);
    expect(link.teams()).toEqual(['Acme']);
    expect(lines).toContain('[peers] signed in to the team');
    peers.stop();
  });

  test('tries again, later each time, while hosting still removes an old device', async () => {
    const { engine, link, peers, lines } = brain({ refuse: 2 });
    const tries: { began: number; ended: number }[] = [];
    const call = link.call.bind(link);
    link.call = (async (...args: Parameters<PeerLink['call']>) => {
      if (args[0] !== 'account') return call(...args);
      const one = { began: Date.now(), ended: 0 };
      tries.push(one);
      try { return await call(...args); } finally { one.ended = Date.now(); }
    }) as PeerLink['call'];
    peers.start();
    link.engineState('up');
    await until(() => link.account().signedIn && link.account().registered, 10_000);
    expect(engine.unregistered).toBe(false);
    expect(tries).toHaveLength(3);
    // 20 ms, then 40: it waits longer each time.
    const first = tries[1]!.began - tries[0]!.ended;
    const second = tries[2]!.began - tries[1]!.ended;
    expect(first).toBeGreaterThanOrEqual(15);
    expect(second).toBeGreaterThanOrEqual(35);
    expect(second).toBeGreaterThan(first);
    expect(lines.filter((line) => line.includes('did not finish'))).toHaveLength(2);
    expect(lines.some((line) => line.includes('auth_registration_refused'))).toBe(true);
    peers.stop();
  });

  test('signs in again when the engine says it is signed out', async () => {
    const { engine, host, link, peers } = brain();
    peers.start();
    link.engineState('up');
    await until(() => link.account().signedIn);
    // The 90-day sign-in: the engine's tokens are gone.
    engine.signedIn = false;
    host.door.length = 0;
    await link.refresh();
    await until(() => link.account().signedIn && host.door.length === 1);
    expect(engine.pages).toHaveLength(2);
    peers.stop();
  });

  test('answers no sign-in question for another server, and sends no other page', async () => {
    const { server, engine, host, link, peers } = brain();
    server.authorizeUrl = 'https://evil.invalid/api/collab/oauth/authorize';
    peers.start();
    link.engineState('up');
    await until(() => engine.pages.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(link.account().signedIn).toBe(false);
    expect(host.calls.some((call) => call.url === BLOCK.login_url)).toBe(false);
    peers.stop();
  });

  test('the doorbell reads the roster again and has the engine sync its contacts', async () => {
    const { engine, host, link, peers } = brain();
    peers.start();
    link.engineState('up');
    await until(() => link.people().length === 1);
    engine.contacts.set(LEO, { deviceId: LEO, localName: null, ownDevice: null, serverDisplayName: 'leo', createdAt: 0, trust: 'vouched' });
    (host.state.roster as ManagedRoster).people.push({ deviceId: LEO, name: 'Leo Rossi', orgs: ['org_a'] });
    const syncs = engine.syncs;
    await peers.ring();
    expect(engine.syncs).toBe(syncs + 1);
    expect(link.people().map((one) => one.name)).toEqual(['Ada Lovelace', 'Leo Rossi']);
    // Removed in the dashboard: the engine no longer lists Ada as reachable.
    engine.contacts.set(ADA, { ...engine.contacts.get(ADA)!, status: 'removed', statusReason: 'server_missing' });
    await peers.ring();
    expect(link.people().map((one) => one.name)).toEqual(['Leo Rossi']);
    peers.stop();
  });

  test('a roster that cannot be read leaves the last one standing', async () => {
    const { host, link, peers, lines } = brain();
    peers.start();
    link.engineState('up');
    await until(() => link.people().length === 1);
    host.state.rosterStatus = 500;
    host.state.roster = { error: 'down' };
    expect(await peers.roster()).toBe(false);
    expect(link.people().map((one) => one.name)).toEqual(['Ada Lovelace']);
    expect(lines.some((line) => line.includes('roster could not be read (refused 500: down)'))).toBe(true);
    peers.stop();
  });
});
