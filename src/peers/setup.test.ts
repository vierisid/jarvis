import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineState } from './engine.ts';
import { engineDataDir } from './engine-process.ts';
import { PeerLink } from './link.ts';
import type { ManagedCollab } from './managed.ts';
import { PeerSetup } from './setup.ts';
import type { SetupEngine } from './setup.ts';

const env = { PATH: process.env.PATH, HOME: '/brain/home' };
const BUNDLED = '/opt/jarvis/1.0.0/src/peers/connector/main.ts';

/** An engine that comes up a moment after it is started, and notes what was started. */
function engines() {
  const started: string[] = [];
  const stopped: string[] = [];
  /** When set, how long a stopped engine's program takes to end. */
  const ending: { ms: number | null } = { ms: null };
  const make = (path: string): SetupEngine => {
    let state: EngineState = 'stopped';
    return {
      state: () => state,
      start() { started.push(path); state = 'starting'; setTimeout(() => { if (state === 'starting') state = 'up'; }, 30); },
      stop() { stopped.push(path); state = 'stopped'; return ending.ms === null ? undefined : new Promise<void>((resolve) => setTimeout(resolve, ending.ms!)); },
      call: async () => ({ text: '', failed: false }),
      read: async () => ({ account: { loggedIn: false } }),
    };
  };
  return { started, stopped, ending, make };
}

describe('managed by hosting', () => {
  const managed = {
    serverUrl: 'https://collab.invalid', instanceId: 'i-1', authorizeUrl: 'https://app.invalid/api/collab/oauth/authorize',
    loginUrl: 'https://app.invalid/api/collab/instance/authorize', rosterUrl: 'https://app.invalid/api/collab/instance/roster',
    secret: 'a'.repeat(64), doorbellSecret: 'b'.repeat(64), enginePath: '/opt/jarvis-collab/bin/collab-claude',
  };
  function managedSetup(more: { bundled?: string; at?: ManagedCollab } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'peers-setup-'));
    const pins: (Record<string, string> | undefined)[] = [];
    const kept = engines();
    const asked: string[] = [];
    const link = new PeerLink();
    const made = new PeerSetup({
      brainDataDir: dir, link, env: { ...env, COLLAB_SERVER_URL: 'https://stray.invalid' },
      ...(more.bundled ? { bundled: more.bundled } : {}),
      makeEngine: (path, _given, pinned) => { pins.push(pinned); return kept.make(path); },
      // Hosting is not reached in this test: the roster answers with an error.
      managed: { at: more.at ?? managed, now: () => more.at ?? managed, more: { noClock: true, fetch: (async (url: string) => { asked.push(String(url)); return Response.json({ error: 'x' }, { status: 503 }); }) as unknown as typeof fetch } },
    });
    return { dir, made, link, pins, asked, ...kept };
  }

  test('the engine is the one on the host, started with the pins, and the link names people from the roster', () => {
    const { made, link, started, pins } = managedSetup();
    expect(link.isManaged()).toBe(true);
    made.start();
    expect(started).toEqual(['/opt/jarvis-collab/bin/collab-claude']);
    expect(pins).toEqual([{ COLLAB_SERVER_URL: 'https://collab.invalid', COLLAB_TRUST_CONTROL_PLANE_VOUCHES: '1', COLLAB_KEYSTORE: 'file' }]);
    made.stop();
  });

  test('with no engine named, the one that comes with Jarvis; with neither, none', () => {
    const at = { ...managed, enginePath: null };
    const bundled = managedSetup({ at, bundled: BUNDLED });
    bundled.made.start();
    expect(bundled.started).toEqual([BUNDLED]);
    expect(bundled.asked.filter((url) => !url.includes('/api/collab/instance/roster'))).toEqual([]);
    bundled.made.stop();
    const neither = managedSetup({ at });
    neither.made.start();
    expect(neither.started).toEqual([]);
    neither.made.stop();
  });

  test('a named engine wins over the one that comes with Jarvis', () => {
    const { made, started } = managedSetup({ bundled: BUNDLED });
    made.start();
    expect(started).toEqual(['/opt/jarvis-collab/bin/collab-claude']);
    made.stop();
  });

  test('nothing is downloaded or put in place here', () => {
    const { made, dir, asked } = managedSetup();
    made.start();
    expect(asked.filter((url) => !url.includes('/api/collab/instance/roster'))).toEqual([]);
    expect(existsSync(join(dir, 'peers', 'bin'))).toBe(false);
    made.stop();
  });

  test('a new device: the engine is stopped, its folder set aside with one old copy kept, and started again', async () => {
    const { made, dir, started, stopped } = managedSetup();
    made.start();
    const folder = engineDataDir(dir);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'keys'), 'first');
    mkdirSync(`${folder}.retired-older`, { recursive: true });
    mkdirSync(`${folder}.left-kept`, { recursive: true });
    expect(await made.newDevice()).toBe(true);
    expect(stopped).toEqual(['/opt/jarvis-collab/bin/collab-claude']);
    expect(started).toEqual(['/opt/jarvis-collab/bin/collab-claude', '/opt/jarvis-collab/bin/collab-claude']);
    expect(existsSync(folder)).toBe(false);
    const retired = readdirSync(join(dir, 'peers')).filter((one) => one.startsWith('engine.retired-'));
    expect(retired).toHaveLength(1);
    expect(retired[0]).not.toBe('engine.retired-older');
    expect(readFileSync(join(dir, 'peers', retired[0]!, 'keys'), 'utf8')).toBe('first');
    // What another way set aside is not touched.
    expect(existsSync(`${folder}.left-kept`)).toBe(true);
    made.stop();
  });

  test('a new device: the old engine has ended before its folder is moved and a new one starts', async () => {
    const { made, dir, started, ending } = managedSetup();
    made.start();
    const folder = engineDataDir(dir);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'keys'), 'first');
    ending.ms = 80;
    const renewing = made.newDevice();
    await new Promise((resolve) => setTimeout(resolve, 30));
    // The old one is still ending: its folder is where it was, and no new engine was started beside it.
    expect(readFileSync(join(folder, 'keys'), 'utf8')).toBe('first');
    expect(started).toHaveLength(1);
    expect(await renewing).toBe(true);
    expect(existsSync(folder)).toBe(false);
    expect(started).toHaveLength(2);
    made.stop();
  });
});
