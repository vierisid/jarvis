import { beforeEach, describe, expect, test } from 'bun:test';
import { initDatabase } from '../vault/schema.ts';
import { ContextTracker } from './context-tracker.ts';
import type { AwarenessConfig } from '../config/types.ts';

const config: AwarenessConfig = {
  enabled: true, capture_interval_ms: 15000, min_change_threshold: 0.02,
  cloud_vision_enabled: false, cloud_vision_cooldown_ms: 30000,
  cloud_vision_ambient_cooldown_ms: 900000, stuck_threshold_ms: 300000,
  suggestion_rate_limit_ms: 60000, retention: { full_hours: 24, key_moment_hours: 72 },
  struggle_grace_ms: 120000, struggle_cooldown_ms: 180000, overlay_autolaunch: false,
};

/** Milliseconds processCapture takes on `text`, the best of three. */
function timed(text: string): { ms: number; errors: number } {
  let best = Infinity, errors = 0;
  for (let n = 0; n < 3; n++) {
    const tracker = new ContextTracker(config);
    const t = performance.now();
    const { events } = tracker.processCapture('c', text, 'less - Terminal');
    best = Math.min(best, performance.now() - t);
    errors = events.filter(e => e.type === 'error_detected').length;
  }
  return { ms: best, errors };
}

const lines = (line: (n: number) => string, bytes: number) => {
  const out: string[] = [];
  let size = 0;
  for (let n = 0; size < bytes; n++) { const l = line(n); out.push(l); size += l.length + 1; }
  return out.join('\n');
};

// Review 7b X1: the stack-frame confirmation backtracked polynomially on a
// long token after "at " that had no ":line" (a URL, a path, a dotted name):
// 0.6 to 14 s of blocked event loop per capture on ordinary 100 KB screens.
// Error detection is now linear in the text. 50 ms is far above what it
// takes (a few ms) and far below what it took.
describe('error detection is linear in the screen text (review 7b X1)', () => {
  beforeEach(() => initDatabase(':memory:'));

  const cases: Array<[string, string]> = [
    ['a log viewer with long URLs', lines(n => `2026-12-11 10:00:${String(n % 60).padStart(2, '0')} ERROR request failed at https://api.example.com/v1/users/12345/orders/${'abc/'.repeat(8)}ghi?x=1&y=2 status=ok`, 100_000)],
    ['120-char lines of a path after "at"', lines(() => `error at ${'a/'.repeat(55)}`, 100_000)],
    ['300-char lines of a path after "at"', lines(() => `error at ${'a/'.repeat(145)}`, 100_000)],
    ['300-char lines of a dotted name after "at"', lines(() => `error at ${'a.'.repeat(145)}`, 100_000)],
    ['300-char lines of plain tokens after "at"', lines(() => `error at ${'aaaa '.repeat(58)}`, 100_000)],
    ['300-char lines of weak words only', lines(() => 'error '.repeat(50), 100_000)],
    ['one unbroken 100 KB line', `error at ${'a/'.repeat(50_000)}`],
    ['one unbroken 100 KB line of weak words', 'error '.repeat(17_000)],
  ];
  for (const [name, text] of cases) {
    test(`${name}: under 50 ms`, () => {
      expect(timed(text).ms).toBeLessThan(50);
    });
  }

  test('a log viewer line with a real frame below it is still an error', () => {
    const text = lines(n => `2026-12-11 10:00:${String(n % 60).padStart(2, '0')} INFO request at https://api.example.com/v1/${'abc/'.repeat(8)}`, 50_000)
      + '\nrequest failed\nat handle (/srv/app/routes.js:12:3)';
    const r = timed(text);
    expect(r.errors).toBe(1);
    expect(r.ms).toBeLessThan(50);
  });
});
