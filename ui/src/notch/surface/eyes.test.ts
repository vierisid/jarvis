import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { FrameFn, Frames, Timers } from './dom.ts';
import type { Shape } from './shape.ts';

// The eyes follow the pointer: every place the desktop app says (about 30 a
// second) is where they head for, and every frame they come part of the way
// there, so they glide instead of jumping now and then. (Owner, 11 Dec 2026:
// "the movement of the eyes is jerky and not fluid".)
let eyesModule: typeof import('./eyes.ts');

beforeAll(async () => {
  GlobalRegistrator.register();
  eyesModule = await import('./eyes.ts');
});
afterAll(() => GlobalRegistrator.unregister());

describe('gazeStep: the way to where the eyes look, one frame of it', () => {
  test('a frame never goes past the target, and comes nearer by a part of the way', () => {
    const { gazeStep } = eyesModule;
    for (const dt of [1, 7, 16.7, 33, 100]) {
      const next = gazeStep(0, 2, dt);
      expect(next).toBeGreaterThan(0);
      expect(next).toBeLessThanOrEqual(2);
      // A frame at 144 Hz moves only a little of the way: no jump.
      if (dt <= 7) expect(next).toBeLessThan(0.5);
    }
    expect(gazeStep(1, -1, 16)).toBeGreaterThanOrEqual(-1);
    expect(gazeStep(1, -1, 16)).toBeLessThan(1);
  });

  test('it gets there: the steps converge and end exactly on the target', () => {
    const { gazeStep } = eyesModule;
    let x = 0;
    for (let i = 0; i < 144; i++) x = gazeStep(x, 2.3, 1000 / 144);
    expect(x).toBe(2.3);
  });

  test('the same time takes it the same way at any frame rate', () => {
    const { gazeStep } = eyesModule;
    let fast = 0, slow = 0;
    for (let i = 0; i < 12; i++) fast = gazeStep(fast, 2, 1000 / 144);
    for (let i = 0; i < 5; i++) slow = gazeStep(slow, 2, 1000 / 60);
    // 12 frames at 144 Hz and 5 at 60 Hz are both 83 ms.
    expect(Math.abs(fast - slow)).toBeLessThan(0.01);
  });

  test('a long pause between frames (the window hidden) lands on the target, not past it', () => {
    expect(eyesModule.gazeStep(0, 2, 5000)).toBe(2);
    expect(eyesModule.gazeStep(1, 2, 0)).toBe(1);
    expect(eyesModule.gazeStep(1, 2, -5)).toBe(1);
  });
});

describe('the eyes follow the pointer frame by frame, and the frames stop when they are there', () => {
  let live: Set<FrameFn>, ts: number, eyesEl: HTMLElement, nin: HTMLElement;
  const frames: Frames = {
    run(fn) { live.add(fn); },
    drop(fn) { live.delete(fn); },
    inFrame: () => false,
    stop() { live.clear(); },
  };
  const timers: Timers & { clear(): void } = { after: () => 0, cancel() {}, clear() {} };
  const shape = { shapeFor() {}, shapeGesture() {} } as unknown as Shape;
  const tick = (ms = 1000 / 144): void => {
    ts += ms;
    for (const fn of [...live]) if (!fn(ts)) live.delete(fn);
  };
  const px = (): number => parseFloat(eyesEl.style.getPropertyValue('--px') || '0');
  const make = (reduce = false) => eyesModule.createEyes({ nin, eyes: eyesEl, shape, timers, frames, reduce, busy: () => false });

  beforeEach(() => {
    live = new Set(); ts = 1000;
    nin = document.createElement('div');
    nin.dataset.mood = 'idle';
    eyesEl = document.createElement('div');
    nin.append(eyesEl);
    // happy-dom has no layout: the eyes sit at 0,0.
  });

  test('every pointer place counts: two moves 33 ms apart both turn the eyes, no 140 ms wait', () => {
    const eyes = make();
    eyes.pointer(400, 0);
    for (let i = 0; i < 5; i++) tick();
    const afterFirst = px();
    expect(afterFirst).toBeGreaterThan(0);
    eyes.pointer(-400, 0);
    for (let i = 0; i < 5; i++) tick();
    // Heading the other way at once: the second place was taken although it came soon after the first.
    expect(px()).toBeLessThan(afterFirst);
  });

  test('no frame jumps: each frame moves the eyes by a small step', () => {
    const eyes = make();
    eyes.pointer(400, 0);
    let prev = px(), most = 0;
    for (let i = 0; i < 100; i++) { tick(); most = Math.max(most, Math.abs(px() - prev)); prev = px(); }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(0.5);
    expect(px()).toBeCloseTo(2.3, 2);
  });

  test('once there the frame loop ends, and a new place starts it again', () => {
    const eyes = make();
    eyes.pointer(400, 0);
    expect(live.size).toBe(1);
    for (let i = 0; i < 300 && live.size; i++) tick();
    expect(live.size).toBe(0);
    expect(px()).toBe(2.3);
    // The same place again: nothing to move, so no frames are asked for.
    eyes.pointer(400, 0);
    expect(live.size).toBe(0);
    eyes.pointer(-400, 0);
    expect(live.size).toBe(1);
  });

  test('with reduced motion the pointer is not followed and nothing runs per frame', () => {
    const eyes = make(true);
    eyes.pointer(400, 0);
    expect(live.size).toBe(0);
    expect(px()).toBe(0);
    // A look turned by the page itself goes there at once.
    eyes.glance(true);
    expect(live.size).toBe(0);
    expect(px()).toBe(-2.4);
  });

  test('a glance glides there too', () => {
    const eyes = make();
    eyes.glance(true);
    expect(live.size).toBe(1);
    // The first frame takes the time, the next moves.
    tick(); tick();
    expect(px()).toBeLessThan(0);
    expect(px()).toBeGreaterThan(-2.4);
    for (let i = 0; i < 300 && live.size; i++) tick();
    expect(px()).toBe(-2.4);
  });
});
