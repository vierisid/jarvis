import { afterEach, describe, expect, test } from 'bun:test';
import { createSounds } from './sounds.ts';

// The review of 10 December 2026 (R8-3): a context a webview starts suspended played nothing, ever.

/** An AudioContext that starts suspended, as a webview whose window was never in front may make it. */
class Suspended {
  static made: Suspended[] = [];
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  resumes = 0;
  currentTime = 0;
  destination = {};
  constructor() { Suspended.made.push(this); }
  resume(): Promise<void> { this.resumes++; this.state = 'running'; return Promise.resolve(); }
  close(): Promise<void> { this.state = 'closed'; return Promise.resolve(); }
  createOscillator() { return { type: 'sine', frequency: { value: 0 }, connect: (to: unknown) => to, start() {}, stop() {} }; }
  createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (to: unknown) => to }; }
}

const had = (globalThis as { window?: unknown }).window;
afterEach(() => { (globalThis as { window?: unknown }).window = had; Suspended.made = []; });

function page(): Map<string, () => void> {
  const listeners = new Map<string, () => void>();
  (globalThis as { window?: unknown }).window = {
    AudioContext: Suspended,
    addEventListener: (name: string, fn: () => void) => { listeners.set(name, fn); },
    removeEventListener: (name: string) => { listeners.delete(name); },
  };
  return listeners;
}

describe('the sounds', () => {
  test('a context that starts suspended is woken on the first sound', () => {
    page();
    const sounds = createSounds();
    sounds.set(true);
    sounds.sfx('done');
    expect(Suspended.made).toHaveLength(1);
    expect(Suspended.made[0]!.resumes).toBe(1);
    expect(Suspended.made[0]!.state).toBe('running');
  });

  test('suspended again, it is woken by the next sound, or by the person pressing on the page', () => {
    const listeners = page();
    const sounds = createSounds();
    sounds.set(true);
    sounds.sfx('yes');
    const ctx = Suspended.made[0]!;
    ctx.state = 'suspended';
    listeners.get('pointerdown')?.();
    expect(ctx.resumes).toBe(2);
    ctx.state = 'suspended';
    sounds.sfx('yes');
    expect(ctx.resumes).toBe(3);
    sounds.stop();
    expect(listeners.size).toBe(0);
  });

  test('off, nothing is made', () => {
    page();
    createSounds().sfx('done');
    expect(Suspended.made).toHaveLength(0);
  });
});
