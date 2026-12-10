import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { engineEnv } from './engine-process.ts';
import { PeerLink, managedPeople } from './link.ts';
import {
  MANAGED_DEVICE_GONE, MANAGED_LOGIN_MS, ManagedPeers, checkManagedDoorbell, forgetManagedRings, jittered, managedAuthorizeMatches, managedEnginePins, managedLogin,
  managedNameKey, managedNamesClash, parseManagedRoster, readManagedCollab, readManagedRoster, ringManagedDoorbell, setManagedDoorbell,
} from './managed.ts';
import { deviceTag } from './link.ts';
import type { ManagedCollab, ManagedRoster } from './managed.ts';
import { FakeEngine, FakeServer } from './testing/fake-engines.ts';
import { notFoundFile } from './setup.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

beforeEach(() => forgetManagedRings());
afterEach(() => setManagedDoorbell(null));

describe('the usejarvis_collab block', () => {
  test('a whole block is managed mode', () => {
    expect(MANAGED).toEqual({
      serverUrl: BLOCK.server_url, instanceId: BLOCK.instance_id, authorizeUrl: BLOCK.authorize_url, loginUrl: BLOCK.login_url,
      rosterUrl: BLOCK.roster_url, secret: SECRET, doorbellSecret: DOORBELL, enginePath: BLOCK.engine_path,
    });
  });

  test('with no engine_path the engine is the one that comes with Jarvis; an empty one is no block', () => {
    const { engine_path: _named, ...rest } = BLOCK;
    expect(readManagedCollab({ usejarvis_collab: rest })?.enginePath).toBeNull();
    expect(readManagedCollab({ usejarvis_collab: { ...rest, engine_path: '' } })).toBeNull();
  });

  test('no block is the self-hosted path', () => {
    expect(readManagedCollab({})).toBeNull();
    expect(readManagedCollab({ usejarvis_collab: undefined })).toBeNull();
  });

  test('a partial or malformed block is no block', () => {
    for (const key of Object.keys(BLOCK)) {
      if (key === 'engine_path') continue;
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

describe('waits and limits', () => {
  test('each wait is moved by up to a quarter either way', () => {
    expect(jittered(1000, () => 0)).toBe(750);
    expect(jittered(1000, () => 1)).toBe(1250);
    expect(jittered(1000, () => 0.5)).toBe(1000);
  });

  test('one sign-in is given longer than the engine gives its own login (five minutes)', () => {
    expect(MANAGED_LOGIN_MS).toBeGreaterThan(5 * 60_000);
  });
});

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

  test('a page without exactly one door and one state is not the engine\'s, and nothing is sent', async () => {
    const door = encodeURIComponent('http://127.0.0.1:43123/callback');
    for (const page of [
      `${BLOCK.authorize_url}?response_type=code&state=s-1&device_id=${ME}`,
      `${BLOCK.authorize_url}?response_type=code&redirect_uri=${door}&device_id=${ME}`,
      `${BLOCK.authorize_url}?redirect_uri=${door}&redirect_uri=${door}&state=s-1`,
      `${BLOCK.authorize_url}?redirect_uri=${door}&state=s-1&state=s-2`,
      `${BLOCK.authorize_url}?redirect_uri=${door}&state=`,
      `${BLOCK.authorize_url}?redirect_uri=${encodeURIComponent('http://127.0.0.1/callback')}&state=s-1`,
      `${BLOCK.authorize_url}?redirect_uri=${encodeURIComponent('http://localhost:43123/callback')}&state=s-1`,
      `${BLOCK.authorize_url}?redirect_uri=${encodeURIComponent('http://127.0.0.1:43123/callback?x=1')}&state=s-1`,
      `${BLOCK.authorize_url}?redirect_uri=${encodeURIComponent('https://evil.invalid/callback')}&state=s-1`,
    ]) {
      const { get, calls } = hosting();
      expect(await managedLogin(MANAGED, page, { fetch: get })).toEqual({ ok: false, why: 'not_ours' });
      expect(calls).toEqual([]);
    }
  });

  test('an answer or a roster too large is not read whole', async () => {
    const big = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === BLOCK.login_url) return new Response(JSON.stringify({ redirect: 'http://127.0.0.1:43123/callback?state=s-1', pad: 'x'.repeat(20_000) }));
      if (url === BLOCK.roster_url) return new Response(JSON.stringify({ deviceId: null, orgs: [], people: [], pad: 'x'.repeat(1024 * 1024 + 10) }));
      throw new Error('knocked');
    }) as typeof fetch;
    expect(await managedLogin(MANAGED, PAGE, { fetch: big })).toEqual({ ok: false, why: 'bad_answer' });
    expect(await readManagedRoster(MANAGED, { fetch: big })).toEqual({ ok: false, why: 'bad_answer' });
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

  test('vouched contacts are named by the roster, with their organisations', () => {
    expect(managedPeople({ contacts: [contact(ADA), contact(GONE)] }, roster)).toEqual([
      { id: ADA, name: 'Ada Lovelace', own: false, trust: 'vouched', orgs: ['Acme', 'Globex'] },
      { id: GONE, name: 'Gone Person', own: false, trust: 'vouched', orgs: ['Acme'] },
    ]);
  });

  test('two of one name both lose the bare name: told apart by an organisation only they are in, else by a device mark', () => {
    const people = managedPeople({ contacts: [contact(ADA), contact(LEO)] }, roster);
    // Ada is in Acme and Globex, Leo's Ada only in Globex: Acme tells her apart; nothing tells the other apart but the device.
    expect(people).toEqual([
      { id: ADA, name: 'Ada Lovelace (Acme)', called: 'Ada Lovelace', own: false, trust: 'vouched', orgs: ['Acme', 'Globex'] },
      { id: LEO, name: `Ada Lovelace (#${deviceTag(LEO)})`, called: 'Ada Lovelace', own: false, trust: 'vouched', orgs: ['Globex'] },
    ]);
    expect(people.some((one) => one.name === 'Ada Lovelace')).toBe(false);
    // The same whatever order the engine lists them in.
    const reversed = managedPeople({ contacts: [contact(LEO), contact(ADA)] }, roster);
    expect(reversed.map((one) => [one.id, one.name]).sort()).toEqual(people.map((one) => [one.id, one.name]).sort());
    expect(deviceTag(LEO)).toMatch(/^[0-9a-f]{4}$/);
  });

  test('a name that is the first word of another\'s clashes with it: "Ada" does not catch what is meant for "Ada Lovelace"', () => {
    const mallory: ManagedRoster = { ...roster, people: [{ deviceId: ADA, name: 'Ada Lovelace', orgs: ['org_a'] }, { deviceId: SHY, name: 'Ada', orgs: ['org_a'] }] };
    const people = managedPeople({ contacts: [contact(ADA), contact(SHY)] }, mallory);
    expect(people.map((one) => one.name)).toEqual([`Ada Lovelace (#${deviceTag(ADA)})`, `Ada (#${deviceTag(SHY)})`]);
    expect(people.map((one) => one.called)).toEqual(['Ada Lovelace', 'Ada']);
  });

  test('look-alike letters from other scripts and fullwidth forms clash with the Latin name', () => {
    expect(managedNameKey('\u0410da Lovelace')).toBe('ada lovelace');
    expect(managedNameKey('\uff21\uff44\uff41 Lovelace')).toBe('ada lovelace');
    expect(managedNameKey('\u0391d\u03b1 L\u043evel\u0430ce')).toBe('ada lovelace');
    expect(managedNameKey('Ad\u00e1 Lovelace')).toBe('ada lovelace');
    expect(managedNamesClash('Ada Lovelace', '\u0410da  Lovelace')).toBe(true);
    expect(managedNamesClash('Ada Lovelace', 'Ada Byron')).toBe(false);
    expect(managedNamesClash('Leo', 'Leonard')).toBe(false);
    const cyrillic: ManagedRoster = { ...roster, people: [{ deviceId: ADA, name: 'Ada Lovelace', orgs: [] }, { deviceId: SHY, name: '\u0410da Lovelace', orgs: [] }] };
    expect(managedPeople({ contacts: [contact(ADA), contact(SHY)] }, cyrillic).every((one) => one.name.includes('(#'))).toBe(true);
    // Fullwidth letters are made the letters they stand for before anything else.
    expect(parseManagedRoster({ deviceId: null, orgs: [], people: [{ deviceId: SHY, name: '\uff21\uff44\uff41', orgs: [] }] })!.people[0]!.name).toBe('Ada');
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
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, body), at + 4 * 60_000)).toBe('ok');
  });

  test('the same signed ring twice is taken once, and an older one not at all', () => {
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, body), at)).toBe('ok');
    expect(checkManagedDoorbell(DOORBELL, body, sign(DOORBELL, body), at)).toBe('replayed');
    const older = JSON.stringify({ event: 'roster_changed', at: '2026-11-27T09:59:00.000Z' });
    expect(checkManagedDoorbell(DOORBELL, older, sign(DOORBELL, older), at)).toBe('replayed');
    const newer = JSON.stringify({ event: 'roster_changed', at: '2026-11-27T10:00:00.001Z' });
    expect(checkManagedDoorbell(DOORBELL, newer, sign(DOORBELL, newer), at)).toBe('ok');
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
function brain(more: { refuse?: number; config?: () => ManagedCollab; ringGapMs?: number; loginHardMaxMs?: number; login404SoftMs?: number; notFound?: { get(): number | null; set(at: number | null): void }; newDevice?: () => Promise<boolean> } = {}) {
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
  const peers = new ManagedPeers({
    link, config: more.config ?? (() => MANAGED), fetch: host.get, log: (line) => lines.push(line), loginFirstMs: 20, loginMaxMs: 80, noClock: true,
    ringGapMs: more.ringGapMs ?? 0, loginHardMaxMs: more.loginHardMaxMs ?? 200, random: () => 0.5,
    ...(more.newDevice ? { newDevice: more.newDevice } : {}), ...(more.login404SoftMs !== undefined ? { login404SoftMs: more.login404SoftMs } : {}), ...(more.notFound ? { notFound: more.notFound } : {}),
  });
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

  test('sends no page that is not hosting\'s', async () => {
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

  test('answers no sign-in question for another server: no page is asked for, nothing is posted, and it is warned once', async () => {
    // The engine's server is collab.invalid; this instance's relays are somewhere else.
    const elsewhere = readManagedCollab({ usejarvis_collab: { ...BLOCK, server_url: 'https://relays.invalid' } })!;
    const { engine, host, link, peers, lines } = brain({ config: () => elsewhere, loginHardMaxMs: 100 });
    peers.start();
    link.engineState('up');
    await until(() => lines.filter((line) => line.includes('did not finish')).length >= 3, 8000);
    expect(engine.pages).toEqual([]);
    expect(host.calls.filter((call) => call.url === BLOCK.login_url || call.url.startsWith('http://127.0.0.1'))).toEqual([]);
    expect(link.account().signedIn).toBe(false);
    expect(lines.filter((line) => line.includes('WARNING'))).toHaveLength(1);
    expect(lines.some((line) => line.includes('(another server)'))).toBe(true);
    peers.stop();
  });

  test('a refusal that waiting will not mend backs off to the long ceiling and warns once; a 409 does not', async () => {
    const { host, link, peers, lines } = brain();
    for (let n = 0; n < 6; n++) host.state.login.push({ status: 403, body: { error: 'instance suspended' } });
    peers.start();
    link.engineState('up');
    await until(() => lines.filter((line) => line.includes('did not finish')).length >= 3, 8000);
    expect(lines.filter((line) => line.includes('WARNING'))).toHaveLength(1);
    expect(lines.find((line) => line.includes('WARNING'))).toContain('refused 403: instance suspended');
    peers.stop();
    const soft = brain({ refuse: 1 });
    soft.peers.start();
    soft.link.engineState('up');
    await until(() => soft.link.account().registered, 8000);
    expect(soft.lines.some((line) => line.includes('WARNING'))).toBe(false);
    soft.peers.stop();
  });

  // Review of 10 December 2026 (R5-2; owner, 10 Dec 2026): hosting answers 404 "no active instance" while the
  // instance it started is not yet active. For the first half hour that is waited out at the normal pace.
  test('a 404 in the first half hour is tried again at the normal pace, and after it as a refusal waiting will not mend', async () => {
    const early = brain();
    for (let n = 0; n < 3; n++) early.host.state.login.push({ status: 404, body: { error: 'no active instance' } });
    early.peers.start();
    early.link.engineState('up');
    await until(() => early.link.account().signedIn && early.link.account().registered, 8000);
    expect(early.lines.filter((line) => line.includes('did not finish'))).toHaveLength(3);
    expect(early.lines.some((line) => line.includes('WARNING'))).toBe(false);
    early.peers.stop();
    const late = brain({ login404SoftMs: 0 });
    for (let n = 0; n < 6; n++) late.host.state.login.push({ status: 404, body: { error: 'no active instance' } });
    late.peers.start();
    late.link.engineState('up');
    await until(() => late.lines.some((line) => line.includes('WARNING')), 8000);
    expect(late.lines.find((line) => line.includes('WARNING'))).toContain('refused 404: no active instance');
    late.peers.stop();
  });

  /** When each sign-in began and ended, as the engine was asked for it. */
  const timed = (link: PeerLink): { began: number; ended: number }[] => {
    const tries: { began: number; ended: number }[] = [];
    const call = link.call.bind(link);
    link.call = (async (...args: Parameters<PeerLink['call']>) => {
      if (args[0] !== 'account') return call(...args);
      const one = { began: Date.now(), ended: 0 };
      tries.push(one);
      try { return await call(...args); } finally { one.ended = Date.now(); }
    }) as PeerLink['call'];
    return tries;
  };
  const gaps = (tries: { began: number; ended: number }[]): number[] => tries.slice(1).map((one, at) => one.began - tries[at]!.ended);

  // Review of 10 December 2026 (P6, P7): the half hour is counted from the first 404 since the last sign-in, kept
  // across restarts, and the pace is the normal one inside it and the slow one after it.
  test('the half hour of 404s is counted from the first one, across a restart; inside it the pace is the normal one, after it the slow one', async () => {
    let kept: number | null = null;
    const notFound = { get: () => kept, set: (at: number | null) => { kept = at; } };
    // Inside: 20 ms, then 40, as any sign-in that did not finish, and the first 404 is kept.
    const early = brain({ notFound });
    const earlyTries = timed(early.link);
    for (let n = 0; n < 2; n++) early.host.state.login.push({ status: 404, body: { error: 'no active instance' } });
    early.peers.start();
    early.link.engineState('up');
    await until(() => earlyTries.length >= 3, 8000);
    const inside = gaps(earlyTries);
    expect(inside[0]!).toBeLessThan(60);
    expect(inside[1]!).toBeLessThan(75);
    await until(() => early.link.account().signedIn && early.link.account().registered, 8000);
    // Signed in: forgotten.
    expect(kept).toBeNull();
    early.peers.stop();
    // A brain started again, whose first 404 came 31 minutes ago in an earlier run: slow at once, and warned.
    kept = Date.now() - 31 * 60_000;
    const late = brain({ notFound });
    const lateTries = timed(late.link);
    for (let n = 0; n < 3; n++) late.host.state.login.push({ status: 404, body: { error: 'no active instance' } });
    late.peers.start();
    late.link.engineState('up');
    await until(() => lateTries.length >= 2, 8000);
    // The long wait: loginMaxMs (80 ms) at once.
    expect(gaps(lateTries)[0]!).toBeGreaterThanOrEqual(75);
    expect(late.lines.filter((line) => line.includes('WARNING'))).toHaveLength(1);
    late.peers.stop();
  });

  test('the first 404 is kept in a file beside the engine\'s folder, and cleared', () => {
    const dir = mkdtempSync(join(tmpdir(), 'managed-404-'));
    try {
      const file = notFoundFile(dir);
      expect(file.get()).toBeNull();
      file.set(1_800_000_000_000);
      expect(notFoundFile(dir).get()).toBe(1_800_000_000_000);
      file.set(null);
      expect(notFoundFile(dir).get()).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a device hosting no longer takes is set aside once, and the new one signs in', async () => {
    let resets = 0;
    const made = brain({ newDevice: async () => { resets++; made.engine.signedIn = false; return true; } });
    const { host, link, peers, lines } = made;
    host.state.login.push({ status: 409, body: { error: MANAGED_DEVICE_GONE } });
    peers.start();
    link.engineState('up');
    await until(() => link.account().signedIn && link.account().registered, 8000);
    expect(resets).toBe(1);
    expect(host.calls.filter((call) => call.url === BLOCK.login_url)).toHaveLength(2);
    expect(lines.some((line) => line.includes('no longer usable'))).toBe(true);
    expect(lines.some((line) => line.includes('WARNING'))).toBe(false);
    peers.stop();
  });

  test('a second "no longer usable" within the hour sets nothing aside again, and waits like a refusal that waiting will not mend', async () => {
    let resets = 0;
    const made = brain({ newDevice: async () => { resets++; return true; } });
    const { host, link, peers, lines } = made;
    for (let n = 0; n < 4; n++) host.state.login.push({ status: 409, body: { error: MANAGED_DEVICE_GONE } });
    peers.start();
    link.engineState('up');
    await until(() => lines.some((line) => line.includes('WARNING')), 8000);
    await until(() => lines.filter((line) => line.includes('did not finish')).length >= 2, 8000);
    expect(resets).toBe(1);
    expect(lines.filter((line) => line.includes('WARNING'))).toHaveLength(1);
    peers.stop();
  });

  test('a 409 with other words, or another status with these words, never sets the device aside', async () => {
    for (const answer of [{ status: 409, body: { error: 'The previous device is still being removed; try again shortly.' } }, { status: 403, body: { error: MANAGED_DEVICE_GONE } }]) {
      let resets = 0;
      const { host, link, peers } = brain({ newDevice: async () => { resets++; return true; } });
      host.state.login.push(answer);
      peers.start();
      link.engineState('up');
      await until(() => link.account().signedIn, 8000);
      expect(resets).toBe(0);
      peers.stop();
    }
  });

  test('a second page that comes while the first is being handed over is not sent', async () => {
    const { engine, host, link, peers } = brain();
    engine.doublePage = true;
    peers.start();
    link.engineState('up');
    await until(() => link.account().signedIn);
    expect(host.calls.filter((call) => call.url === BLOCK.login_url)).toHaveLength(1);
    expect(host.door).toHaveLength(1);
    peers.stop();
  });

  test('a secret rotated by SIGHUP while a sign-in runs signs the page with the new one', async () => {
    const rotated = readManagedCollab({ usejarvis_collab: { ...BLOCK, secret: 'e5'.repeat(32) } })!;
    let current = MANAGED;
    const { engine, host, link, peers } = brain({ config: () => current });
    const ask = link.dialog;
    // The rotation lands between the engine's question about the server and its page.
    engine.dialog = async (dialog) => { if (dialog.mode === 'form') current = rotated; return ask(dialog); };
    const verify = host.get;
    const seen: { body: string; signature: string | null }[] = [];
    const get = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === BLOCK.login_url) seen.push({ body: String(init?.body), signature: new Headers(init?.headers).get('x-jarvis-signature') });
      return verify(input, init);
    }) as typeof fetch;
    (peers as unknown as { options: { fetch: typeof fetch } }).options.fetch = get;
    peers.start();
    link.engineState('up');
    await until(() => seen.length === 1);
    expect(seen[0]!.signature).toBe(sign(rotated.secret, seen[0]!.body));
    peers.stop();
  });

  test('after it stops, nothing is knocked on and the doorbell is not its own any more', async () => {
    const { link, peers } = brain();
    peers.start();
    expect(ringManagedDoorbell()).toBe(true);
    peers.stop();
    expect(ringManagedDoorbell()).toBe(false);
    const { get, calls, door } = hosting();
    const stopped = new AbortController();
    stopped.abort();
    expect(await managedLogin(MANAGED, PAGE, { fetch: get, signal: stopped.signal })).toEqual({ ok: false, why: 'callback' });
    expect(calls).toEqual([]);
    expect(door).toEqual([]);
    void link;
  });

  test('many rings at once make at most two reads and two syncs, apart by the gap', async () => {
    const { engine, host, link, peers } = brain({ ringGapMs: 60 });
    peers.start();
    link.engineState('up');
    await until(() => link.people().length === 1);
    const syncs = engine.syncs;
    const reads = host.calls.filter((call) => call.url === BLOCK.roster_url).length;
    const began = Date.now();
    await Promise.all(Array.from({ length: 25 }, () => peers.ring()));
    // The second run may still be under way when the first ring's promise settles.
    await until(() => !(peers as unknown as { ringing: unknown }).ringing);
    expect(engine.syncs - syncs).toBeLessThanOrEqual(2);
    expect(engine.syncs - syncs).toBeGreaterThanOrEqual(1);
    expect(host.calls.filter((call) => call.url === BLOCK.roster_url).length - reads).toBeLessThanOrEqual(2);
    if (engine.syncs - syncs === 2) expect(Date.now() - began).toBeGreaterThanOrEqual(55);
    peers.stop();
  });

  test('an answer to an older roster read never lands after a newer one', async () => {
    const { host, link, peers } = brain();
    let release: () => void = () => {};
    const slow = new Promise<void>((resolve) => { release = resolve; });
    let n = 0;
    const base = host.get;
    (peers as unknown as { options: { fetch: typeof fetch } }).options.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) !== BLOCK.roster_url) return base(input, init);
      const mine = ++n;
      if (mine === 1) { await slow; return Response.json({ deviceId: ME, orgs: [{ id: 'old', name: 'Old Org' }], people: [] }); }
      return Response.json({ deviceId: ME, orgs: [{ id: 'new', name: 'New Org' }], people: [] });
    }) as typeof fetch;
    link.manage();
    const first = peers.roster();
    const second = peers.roster();
    expect(await second).toBe(true);
    release();
    expect(await first).toBe(false);
    expect(link.teams()).toEqual(['New Org']);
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
