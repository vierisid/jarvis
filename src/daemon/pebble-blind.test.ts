import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { observerPause, pebbleBlinded, pushObserverPause, pushPebbleBlinded, whileAsleep } from './pebble-blind.ts';

// #1157: the blind glyph reached only the pressed pebble, and never followed a
// settings change, so another machine's pebble showed the old state.
test('the state is pushed to every connected pebble, and a failing one does not stop the rest', async () => {
  const sent: Array<[string, unknown]> = [];
  await pushPebbleBlinded({
    connected: () => [{ id: 'a', capabilities: ['pebble'] }, { id: 'b', capabilities: ['windows'] }, { id: 'c', capabilities: ['pebble', 'windows'] }, { id: 'd', capabilities: ['pebble'] }],
    dispatchRPC: async (id, method, params) => { sent.push([id, { method, ...params }]); if (id === 'a') throw new Error('detached'); return {}; },
  }, true);
  expect(sent).toEqual([['a', { method: 'pebble.set_blinded', blinded: true }], ['c', { method: 'pebble.set_blinded', blinded: true }], ['d', { method: 'pebble.set_blinded', blinded: true }]]);
});

test('the pressed pebble is awaited, and a wedged other machine does not delay it', async () => {
  const sent: string[] = [];
  let finished = false;
  const done = pushPebbleBlinded({
    connected: () => [{ id: 'pressed', capabilities: ['pebble'] }, { id: 'wedged', capabilities: ['pebble'] }],
    dispatchRPC: async (id) => { sent.push(id); if (id === 'wedged') await new Promise(() => {}); return {}; },
  }, false, 'pressed').then(() => { finished = true; });
  await done;
  expect(finished).toBe(true);
  expect(sent).toEqual(['pressed', 'wedged']);
});

test('blinded unless awareness and desktop control are both on', () => {
  expect([pebbleBlinded(true, true), pebbleBlinded(true, false), pebbleBlinded(false, true), pebbleBlinded(false, false)]).toEqual([false, true, true, true]);
});

// #1159: the sidecar's screen and clipboard observers kept running while
// awareness or desktop control was off; the brain now pauses them at the source.
test('the observer pause: screen follows awareness and desktop, clipboard follows desktop only', () => {
  expect(observerPause(true, true)).toEqual({ screen: false, clipboard: false });
  expect(observerPause(false, true)).toEqual({ screen: true, clipboard: false });
  expect(observerPause(true, false)).toEqual({ screen: true, clipboard: true });
  expect(observerPause(false, false)).toEqual({ screen: true, clipboard: true });
});

test('the observer pause reaches every connected sidecar, or just the one that connected; an old sidecar refusing it is harmless', async () => {
  const sent: Array<[string, unknown]> = [];
  const deps = {
    connected: () => [{ id: 'old', capabilities: ['awareness'] }, { id: 'b', capabilities: ['clipboard'] }, { id: 'c', capabilities: [] }],
    dispatchRPC: async (id: string, method: string, params: Record<string, unknown>) => {
      sent.push([id, { method, ...params }]);
      if (id === 'old') throw new Error('Unknown method: observers.set_paused');
      return {};
    },
  };
  await pushObserverPause(deps, { screen: true, clipboard: false });
  expect(sent).toEqual([
    ['old', { method: 'observers.set_paused', screen: true, clipboard: false }],
    ['b', { method: 'observers.set_paused', screen: true, clipboard: false }],
    ['c', { method: 'observers.set_paused', screen: true, clipboard: false }],
  ]);
  sent.length = 0;
  await pushObserverPause(deps, { screen: false, clipboard: true }, 'b');
  expect(sent).toEqual([['b', { method: 'observers.set_paused', screen: false, clipboard: true }]]);
});

test('sleep means it sees nothing: going to sleep and waking push the pause', () => {
  // Asleep, both observers are paused whatever the switches say; awake, the switches decide.
  expect(whileAsleep({ screen: false, clipboard: false }, true)).toEqual({ screen: true, clipboard: true });
  expect(whileAsleep({ screen: false, clipboard: false }, false)).toEqual({ screen: false, clipboard: false });
  expect(whileAsleep({ screen: true, clipboard: false }, false)).toEqual({ screen: true, clipboard: false });
  const index = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  const sleep = index.slice(index.indexOf('const emergencyController = new EmergencyController();'), index.indexOf('const approvalDelivery = new ApprovalDelivery();'));
  // On every change of the pause.
  expect(sleep).toMatch(/asleepNow = \(\) => emergencyController\.getState\(\) !== 'normal';[\s\S]*emergencyController\.subscribe\(\(\) => \{[\s\S]*pushObserverPause\(pebbleBlindDeps, asleepPause\(/);
  // Before the controller is made nothing is asleep.
  expect(index).toContain('let asleepNow: () => boolean = () => false;');
});
