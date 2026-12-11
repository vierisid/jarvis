import { test, expect, describe, beforeEach } from 'bun:test';
import { initDatabase } from '../vault/schema.ts';
import { ContextTracker } from './context-tracker.ts';
import { SuggestionEngine } from './suggestion-engine.ts';
import { ContextGraph } from './context-graph.ts';
import { createEntity } from '../vault/entities.ts';
import { createFact } from '../vault/facts.ts';
import type { AwarenessConfig } from '../config/types.ts';
import type { AwarenessEvent, ScreenContext } from './types.ts';
import {
  createCapture,
  getCapture,
  getRecentCaptures,
  getCapturesInRange,
  getAppUsageStats,
  createSession,
  getSession,
  updateSession,
  endSession,
  getRecentSessions,
  incrementSessionCaptureCount,
  createSuggestion,
  getRecentSuggestions,
  markSuggestionDismissed,
  markSuggestionActedOn,
  getSuggestionStats,
  getSuggestionCountSince,
  activeMsFrom,
  activeMinutesFrom,
  MAX_CAPTURE_GAP_MS,
} from '../vault/awareness.ts';
import { AwarenessIntelligence } from './intelligence.ts';

const testConfig: AwarenessConfig = {
  enabled: true,
  capture_interval_ms: 5000,
  min_change_threshold: 0.02,
  cloud_vision_enabled: false,
  cloud_vision_cooldown_ms: 30000,
  cloud_vision_ambient_cooldown_ms: 900000,
  stuck_threshold_ms: 5000, // 5s for tests
  suggestion_rate_limit_ms: 100, // fast for tests
  retention: { full_hours: 1, key_moment_hours: 24 },
  struggle_grace_ms: 120000,
  struggle_cooldown_ms: 180000,
  overlay_autolaunch: false,
};

describe('Vault — Screen Captures', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('createCapture + getCapture', () => {
    const row = createCapture({
      timestamp: Date.now(),
      pixelChangePct: 0.15,
      appName: 'VS Code',
      windowTitle: 'index.ts - jarvis - Visual Studio Code',
      ocrText: 'function hello() { return "world"; }',
    });
    expect(row.id).toBeTruthy();
    expect(row.app_name).toBe('VS Code');
    expect(row.pixel_change_pct).toBe(0.15);

    const fetched = getCapture(row.id);
    expect(fetched).not.toBeNull();
    expect(fetched!.ocr_text).toContain('hello');
  });

  test('createCapture persists sidecarId for fetch_capture routing', () => {
    const row = createCapture({
      timestamp: Date.now(),
      pixelChangePct: 0.2,
      sidecarId: 'sidecar-abc-123',
      imagePath: '/home/user/.jarvis/captures/2026-05-11/12-00-00.png',
      appName: 'Terminal',
    });
    expect(row.sidecar_id).toBe('sidecar-abc-123');

    const fetched = getCapture(row.id);
    expect(fetched!.sidecar_id).toBe('sidecar-abc-123');
    expect(fetched!.image_path).toBe('/home/user/.jarvis/captures/2026-05-11/12-00-00.png');
  });

  test('createCapture without sidecarId stores null (legacy rows)', () => {
    const row = createCapture({
      timestamp: Date.now(),
      pixelChangePct: 0.1,
      appName: 'Legacy',
    });
    expect(row.sidecar_id).toBeNull();
    expect(getCapture(row.id)!.sidecar_id).toBeNull();
  });

  test('getRecentCaptures with app filter', () => {
    createCapture({ timestamp: Date.now() - 2000, pixelChangePct: 0.1, appName: 'Chrome' });
    createCapture({ timestamp: Date.now() - 1000, pixelChangePct: 0.2, appName: 'VS Code' });
    createCapture({ timestamp: Date.now(), pixelChangePct: 0.3, appName: 'Chrome' });

    const all = getRecentCaptures(10);
    expect(all.length).toBe(3);

    const chromeOnly = getRecentCaptures(10, 'Chrome');
    expect(chromeOnly.length).toBe(2);
    expect(chromeOnly.every(c => c.app_name === 'Chrome')).toBe(true);
  });

  test('getCapturesInRange', () => {
    const now = Date.now();
    createCapture({ timestamp: now - 60000, pixelChangePct: 0.1, appName: 'A' });
    createCapture({ timestamp: now - 30000, pixelChangePct: 0.2, appName: 'B' });
    createCapture({ timestamp: now, pixelChangePct: 0.3, appName: 'C' });

    const range = getCapturesInRange(now - 40000, now - 10000);
    expect(range.length).toBe(1);
    expect(range[0]!.app_name).toBe('B');
  });

  test('getAppUsageStats attributes elapsed time, not capture count', () => {
    const start = Date.now() - 60 * 60 * 1000;
    // 20 min in Chrome, then 10 min in VS Code, sampled every 30s.
    let t = start;
    for (; t < start + 20 * 60 * 1000; t += 30000) {
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'Chrome' });
    }
    for (; t < start + 30 * 60 * 1000; t += 30000) {
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'VS Code' });
    }

    const stats = getAppUsageStats(start - 1000, t);
    expect(stats.length).toBe(2);
    expect(stats[0]!.app).toBe('Chrome');
    expect(stats[0]!.minutes).toBe(20);
    expect(stats[1]!.app).toBe('VS Code');
    expect(stats[1]!.minutes).toBe(10);
    // The switch-over gap is credited to the app that was on screen when it
    // opened, so Chrome holds 20min of 29.5min measured.
    expect(stats[0]!.percentage).toBe(68);
  });

  test('getAppUsageStats is unmoved by a denser sampling rate', () => {
    const start = Date.now() - 60 * 60 * 1000;
    // Same 10 minutes of Chrome, sampled 3x more often. Counting rows would
    // report 3x the time; counting elapsed gaps reports the same 10 minutes.
    for (let t = start; t <= start + 10 * 60 * 1000; t += 10000) {
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'Chrome' });
    }

    const stats = getAppUsageStats(start - 1000, start + 11 * 60 * 1000);
    expect(stats[0]!.minutes).toBe(10);
  });

  test('activeMsFrom caps away-from-keyboard gaps', () => {
    const t0 = Date.now();
    // Two 30s gaps around a 4h absence: the absence must not count as work.
    const captures = [
      { timestamp: t0 },
      { timestamp: t0 + 30000 },
      { timestamp: t0 + 30000 + 4 * 60 * 60 * 1000 },
      { timestamp: t0 + 60000 + 4 * 60 * 60 * 1000 },
    ];
    expect(activeMsFrom(captures)).toBe(30000 + MAX_CAPTURE_GAP_MS + 30000);
    expect(activeMinutesFrom([{ timestamp: t0 }])).toBe(0);
  });
});

describe('Vault — Awareness Sessions', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('create + get + update + end session', () => {
    const session = createSession({ startedAt: Date.now(), apps: ['Chrome', 'VS Code'] });
    expect(session.id).toBeTruthy();
    expect(session.ended_at).toBeNull();

    const fetched = getSession(session.id);
    expect(fetched).not.toBeNull();
    expect(JSON.parse(fetched!.apps)).toEqual(['Chrome', 'VS Code']);

    updateSession(session.id, { topic: 'Coding session', capture_count: 10 });
    const updated = getSession(session.id);
    expect(updated!.topic).toBe('Coding session');
    expect(updated!.capture_count).toBe(10);

    endSession(session.id, 'Productive coding');
    const ended = getSession(session.id);
    expect(ended!.ended_at).not.toBeNull();
    expect(ended!.summary).toBe('Productive coding');
  });

  test('incrementSessionCaptureCount', () => {
    const session = createSession({ startedAt: Date.now() });
    incrementSessionCaptureCount(session.id);
    incrementSessionCaptureCount(session.id);
    incrementSessionCaptureCount(session.id);

    const updated = getSession(session.id);
    expect(updated!.capture_count).toBe(3);
  });

  test('getRecentSessions', () => {
    createSession({ startedAt: Date.now() - 3000 });
    createSession({ startedAt: Date.now() - 2000 });
    createSession({ startedAt: Date.now() - 1000 });

    const sessions = getRecentSessions(2);
    expect(sessions.length).toBe(2);
  });
});

describe('Vault — Awareness Suggestions', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('create + dismiss + act on suggestions', () => {
    const s = createSuggestion({
      type: 'error',
      title: 'Error in VS Code',
      body: 'TypeScript compilation error detected',
      context: { appName: 'VS Code' },
    });
    expect(s.id).toBeTruthy();
    expect(s.dismissed).toBe(0);
    expect(s.acted_on).toBe(0);

    markSuggestionDismissed(s.id);
    const recent = getRecentSuggestions(1);
    expect(recent[0]!.dismissed).toBe(1);

    const s2 = createSuggestion({ type: 'stuck', title: 'Stuck', body: 'You seem stuck' });
    markSuggestionActedOn(s2.id);
    const all = getRecentSuggestions(10);
    expect(all.find(x => x.id === s2.id)!.acted_on).toBe(1);
  });

  test('getSuggestionStats', () => {
    const now = Date.now();
    createSuggestion({ type: 'error', title: 'E1', body: 'b' });
    const s2 = createSuggestion({ type: 'stuck', title: 'E2', body: 'b' });
    markSuggestionActedOn(s2.id);

    const stats = getSuggestionStats(now - 10000, now + 10000);
    expect(stats.total).toBe(2);
    expect(stats.actedOn).toBe(1);
  });

  test('getSuggestionCountSince', () => {
    const before = Date.now() - 1000;
    createSuggestion({ type: 'general', title: 'T', body: 'B' });
    createSuggestion({ type: 'general', title: 'T2', body: 'B2' });

    expect(getSuggestionCountSince(before)).toBe(2);
    expect(getSuggestionCountSince(Date.now() + 10000)).toBe(0);
  });
});

describe('ContextTracker', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('detects context changes', () => {
    const tracker = new ContextTracker(testConfig);

    // First capture
    const r1 = tracker.processCapture('cap-1', 'some text', 'index.ts - VS Code');
    expect(r1.context.appName).toBe('VS Code');
    expect(r1.events.some(e => e.type === 'session_started')).toBe(true);

    // Same app — no context change
    const r2 = tracker.processCapture('cap-2', 'more text', 'utils.ts - VS Code');
    expect(r2.context.appName).toBe('VS Code');

    // Different app — context change
    const r3 = tracker.processCapture('cap-3', 'google.com', 'Google - Chrome');
    expect(r3.context.appName).toBe('Chrome');
    expect(r3.events.some(e => e.type === 'context_changed')).toBe(true);
  });

  test('detects errors in OCR text', () => {
    const tracker = new ContextTracker(testConfig);

    const r = tracker.processCapture('cap-1', 'Compilation error: module not found. Build failed at line 42', 'app.js - VS Code');
    expect(r.events.some(e => e.type === 'error_detected')).toBe(true);
  });

  // Review 3 B1: the strong words that end in ':' or '!' never matched, since
  // a closing \b after them needs a letter or digit next.
  for (const [word, text] of [
    ['TypeError:', 'TypeError: foo is not a function'],
    ['ReferenceError:', 'ReferenceError: bar is not defined'],
    ['SyntaxError:', 'SyntaxError: Unexpected token }'],
    ['RangeError:', 'RangeError: Maximum call size exceeded'],
    ['npm ERR!', 'npm ERR! code ELIFECYCLE'],
  ] as const) {
    test(`detects ${word} on its own`, () => {
      const tracker = new ContextTracker(testConfig);
      const r = tracker.processCapture('cap-1', `$ node app.js\n${text}\n$`, 'bash - Terminal');
      const fired = r.events.find(e => e.type === 'error_detected');
      expect(fired?.data.errorText).toBe(word);
    });
  }

  test('detects stuck state', () => {
    const tracker = new ContextTracker(testConfig);

    // First capture
    tracker.processCapture('cap-1', 'same text here', 'Page - Browser');

    // Simulate time passing (>5s with same text)
    const originalNow = Date.now;
    Date.now = () => originalNow() + 6000;

    const r2 = tracker.processCapture('cap-2', 'same text here', 'Page - Browser');
    expect(r2.events.some(e => e.type === 'stuck_detected')).toBe(true);

    Date.now = originalNow;
  });

  test('extracts app name from window title', () => {
    const tracker = new ContextTracker(testConfig);

    const r1 = tracker.processCapture('1', '', 'index.ts - Visual Studio Code');
    expect(r1.context.appName).toBe('Visual Studio Code');

    const r2 = tracker.processCapture('2', '', 'Google - Mozilla Firefox');
    expect(r2.context.appName).toBe('Mozilla Firefox');
  });

  test('uses sidecar capturedAt timestamp when provided', () => {
    const tracker = new ContextTracker(testConfig);

    const sidecarTimestamp = 1700000000000; // arbitrary past timestamp
    const r = tracker.processCapture('1', 'hello', 'win - App', sidecarTimestamp);

    expect(r.context.timestamp).toBe(sidecarTimestamp);
    // Session start should also reflect sidecar time, not Date.now().
    const sessionStart = r.events.find(e => e.type === 'session_started');
    expect(sessionStart?.timestamp).toBe(sidecarTimestamp);
  });

  test('falls back to Date.now() when capturedAt omitted', () => {
    const tracker = new ContextTracker(testConfig);

    const before = Date.now();
    const r = tracker.processCapture('1', 'hello', 'win - App');
    const after = Date.now();

    expect(r.context.timestamp).toBeGreaterThanOrEqual(before);
    expect(r.context.timestamp).toBeLessThanOrEqual(after);
  });
});

describe('SuggestionEngine', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('generates error suggestion', async () => {
    const engine = new SuggestionEngine(0); // no rate limit for test

    const context: ScreenContext = {
      captureId: 'cap-1',
      timestamp: Date.now(),
      appName: 'VS Code',
      windowTitle: 'test.ts - VS Code',
      url: null,
      filePath: null,
      ocrText: 'TypeError: undefined',
      sessionId: 'sess-1',
      isSignificantChange: false,
      isAppSwitch: false,
    };

    const events: AwarenessEvent[] = [{
      type: 'error_detected',
      data: { errorText: 'TypeError', errorContext: 'undefined is not a function', appName: 'VS Code' },
      timestamp: Date.now(),
    }];

    const suggestion = await engine.evaluate(context, events);
    expect(suggestion).not.toBeNull();
    expect(suggestion!.type).toBe('error');
    expect(suggestion!.title).toContain('VS Code');
  });

  test('deduplicates suggestions', async () => {
    const engine = new SuggestionEngine(0);

    const context: ScreenContext = {
      captureId: 'cap-1',
      timestamp: Date.now(),
      appName: 'VS Code',
      windowTitle: 'test.ts - VS Code',
      url: null,
      filePath: null,
      ocrText: 'error',
      sessionId: 'sess-1',
      isSignificantChange: false,
      isAppSwitch: false,
    };

    const events: AwarenessEvent[] = [{
      type: 'error_detected',
      data: { errorText: 'error', errorContext: 'some error', appName: 'VS Code' },
      timestamp: Date.now(),
    }];

    const s1 = await engine.evaluate(context, events);
    expect(s1).not.toBeNull();

    // Same suggestion should be deduped
    const s2 = await engine.evaluate(context, events);
    expect(s2).toBeNull();
  });

  test('knowledge suggestion body is readable prose, not the recall prompt format', async () => {
    const entity = createEntity('project', 'Phoenix');
    createFact(entity.id, 'status', 'in review', { source: 'llm_extraction', confidence: 0.7,
      sourceRef: 'conversation:1', quote: 'Phoenix is in review', basis: 'reported' });
    const engine = new SuggestionEngine(0);

    const context: ScreenContext = {
      captureId: 'cap-knowledge',
      timestamp: Date.now(),
      appName: 'VS Code',
      windowTitle: 'Phoenix roadmap',
      url: null,
      filePath: null,
      ocrText: 'roadmap',
      sessionId: 'sess-knowledge',
      isSignificantChange: false,
      isAppSwitch: false,
    };

    const events: AwarenessEvent[] = [{
      type: 'context_changed',
      schemaVersion: 1,
      data: { fromApp: 'Mail', fromWindow: 'Inbox', toApp: 'VS Code', toWindow: 'Phoenix roadmap' },
      timestamp: Date.now(),
    }];

    const suggestion = await engine.evaluate(context, events);
    expect(suggestion?.type).toBe('knowledge');
    expect(suggestion!.body).toContain('status: in review (reported)');
    // Provenance JSON, source refs and raw quotes belong in a prompt, not here.
    expect(suggestion!.body).not.toContain('binding_eligible');
    expect(suggestion!.body).not.toContain('conversation:1');
  });
});

describe('ContextGraph', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('creates app entity for new apps', () => {
    const graph = new ContextGraph();
    const { searchEntitiesByName } = require('../vault/entities.ts');

    const context: ScreenContext = {
      captureId: 'cap-1',
      timestamp: Date.now(),
      appName: 'Visual Studio Code',
      windowTitle: 'test.ts - Visual Studio Code',
      url: null,
      filePath: null,
      ocrText: 'some code here',
      sessionId: 'sess-1',
      isSignificantChange: false,
      isAppSwitch: false,
    };

    graph.linkCaptureToEntities(context);

    const entities = searchEntitiesByName('Visual Studio Code');
    expect(entities.length).toBeGreaterThan(0);
    expect(entities[0].type).toBe('tool');
  });
});

describe('AwarenessIntelligence — escalation gate', () => {
  const ctx = (over: Partial<ScreenContext> = {}): ScreenContext => ({
    captureId: 'cap-1',
    timestamp: Date.now(),
    appName: 'Chrome',
    windowTitle: 'Some page — Chrome',
    url: null,
    filePath: null,
    ocrText: 'a screen with plenty of text on it',
    sessionId: 'sess-1',
    isSignificantChange: false,
    isAppSwitch: false,
    ...over,
  });

  const ev = (type: 'struggle_detected' | 'error_detected' | 'stuck_detected'): AwarenessEvent => ({ type, data: {}, timestamp: Date.now() });

  // No LLM calls happen in claimEscalation, so the manager is never touched.
  const intel = (cooldownMs: number, ambientMs: number) =>
    new AwarenessIntelligence(null as never, cooldownMs, ambientMs);

  test('a quiet capture never escalates', () => {
    const i = intel(0, 0);
    expect(i.claimEscalation(ctx(), [])).toBeNull();
  });

  test('a window title change alone never escalates', () => {
    // isSignificantChange is true for title-only churn (browser tabs, editor
    // files). That used to be enough to bill a vision call every cooldown.
    const i = intel(0, 0);
    expect(i.claimEscalation(ctx({ isSignificantChange: true }), [])).toBeNull();
  });

  test('short OCR alone never escalates', () => {
    const i = intel(0, 0);
    expect(i.claimEscalation(ctx({ ocrText: '' }), [])).toBeNull();
  });

  test('local signals escalate and pick the matching analysis', () => {
    expect(intel(0, 0).claimEscalation(ctx(), [ev('struggle_detected')])?.kind).toBe('struggle');
    expect(intel(0, 0).claimEscalation(ctx(), [ev('error_detected')])?.kind).toBe('general');
    expect(intel(0, 0).claimEscalation(ctx(), [ev('stuck_detected')])?.kind).toBe('general');
    expect(
      intel(0, 0).claimEscalation(ctx({ isAppSwitch: true }), [ev('error_detected')])?.kind
    ).toBe('delta');
  });

  test('an app switch escalates ambiently, then is silenced by its own cooldown', () => {
    const i = intel(0, 60_000);
    expect(i.claimEscalation(ctx({ isAppSwitch: true }), [])?.kind).toBe('delta');
    expect(i.claimEscalation(ctx({ isAppSwitch: true }), [])).toBeNull();
  });

  test('a claim stamps the cooldown immediately, before any analysis runs', () => {
    // The service awaits an image fetch between claiming and calling. Two
    // captures racing through that gap must not both bill.
    const i = intel(60_000, 60_000);
    expect(i.claimEscalation(ctx(), [ev('error_detected')])?.kind).toBe('general');
    expect(i.claimEscalation(ctx(), [ev('error_detected')])).toBeNull();
  });

  test('an ambient claim also holds off signal escalations', () => {
    const i = intel(60_000, 900_000);
    expect(i.claimEscalation(ctx({ isAppSwitch: true }), [])?.kind).toBe('delta');
    expect(i.claimEscalation(ctx(), [ev('struggle_detected')])).toBeNull();
  });

  test('cloud vision disabled (Infinity cooldown) never escalates', () => {
    const i = intel(Infinity, Infinity);
    expect(i.claimEscalation(ctx({ isAppSwitch: true }), [ev('struggle_detected')])).toBeNull();
  });

  test('releasing an unused claim frees the cooldown again', () => {
    // The screenshot fetch can fail after the claim (sidecar gone, file
    // pruned). Nothing was billed, so the next real signal must not be eaten.
    const i = intel(60_000, 900_000);
    const first = i.claimEscalation(ctx(), [ev('error_detected')]);
    expect(first?.kind).toBe('general');
    i.releaseEscalation(first!.token);
    expect(i.claimEscalation(ctx(), [ev('error_detected')])?.kind).toBe('general');
  });

  test('releasing restores the ambient cooldown too, and only once', () => {
    const i = intel(0, 900_000);
    const first = i.claimEscalation(ctx({ isAppSwitch: true }), []);
    expect(first?.kind).toBe('delta');
    i.releaseEscalation(first!.token);
    i.releaseEscalation(first!.token); // second release is a no-op, not a second rollback
    expect(i.claimEscalation(ctx({ isAppSwitch: true }), [])?.kind).toBe('delta');
    expect(i.claimEscalation(ctx({ isAppSwitch: true }), [])).toBeNull();
  });

  test('a stale release cannot reopen a newer claim', () => {
    // Captures are processed concurrently: a slow fetch can fail long after a
    // later capture has claimed and is mid-call. Rolling the cooldown back
    // there would let a third capture bill inside the same window.
    const i = intel(60_000, 900_000);
    const stale = i.claimEscalation(ctx(), [ev('error_detected')]);
    expect(stale?.kind).toBe('general');
    i.releaseEscalation(stale!.token); // its fetch failed, cooldown handed back
    const current = i.claimEscalation(ctx(), [ev('error_detected')]);
    expect(current?.kind).toBe('general');

    // The stale token must no longer own anything.
    i.releaseEscalation(stale!.token);
    expect(i.claimEscalation(ctx(), [ev('error_detected')])).toBeNull();
  });

  test('a low tier that cannot see falls back to medium, then stays there', async () => {
    const calls: string[] = [];
    const llm = {
      chatTier: async (tier: string) => {
        calls.push(tier);
        if (tier === 'low') throw new Error('400 model does not support image input');
        return { content: 'a description of the screen' };
      },
    };
    const i = new AwarenessIntelligence(llm as never, 0, 0);

    expect(await i.analyzeGeneral('aGk=', ctx())).toBe('a description of the screen');
    expect(calls).toEqual(['low', 'medium']);

    // The tier is sticky — no second doomed low-tier attempt.
    expect(await i.analyzeGeneral('aGk=', ctx())).toBe('a description of the screen');
    expect(calls).toEqual(['low', 'medium', 'medium']);
  });

  test('a vision failure on both tiers degrades to an empty analysis', async () => {
    const llm = { chatTier: async () => { throw new Error('upstream down'); } };
    const i = new AwarenessIntelligence(llm as never, 0, 0);
    expect(await i.analyzeGeneral('aGk=', ctx())).toBe('');
  });
});

describe('ContextTracker — redundant captures', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('flags a repeat capture with identical OCR text as redundant', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();

    const first = tracker.processCapture('c1', 'the same screen text', 'Notes — Bear', t0);
    expect(first.isRedundant).toBe(false); // first capture in a window

    const second = tracker.processCapture('c2', 'the same screen text', 'Notes — Bear', t0 + 1000);
    expect(second.isRedundant).toBe(true);

    const changed = tracker.processCapture('c3', 'now it says something else', 'Notes — Bear', t0 + 2000);
    expect(changed.isRedundant).toBe(false);
  });

  test('a window change is never redundant', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();

    tracker.processCapture('c1', 'identical text', 'Notes — Bear', t0);
    const switched = tracker.processCapture('c2', 'identical text', 'index.ts — Visual Studio Code', t0 + 1000);
    expect(switched.isRedundant).toBe(false);
    expect(switched.context.isAppSwitch).toBe(true);
  });

  test('isAppSwitch ignores title-only churn', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();

    tracker.processCapture('c1', 'first tab', 'Docs — Google Chrome', t0);
    const retitled = tracker.processCapture('c2', 'second tab', 'Mail — Google Chrome', t0 + 1000);
    expect(retitled.context.isSignificantChange).toBe(true);
    expect(retitled.context.isAppSwitch).toBe(false);
  });
});

describe('SuggestionEngine — break nudge', () => {
  beforeEach(() => initDatabase(':memory:'));

  const quietContext = (): ScreenContext => ({
    captureId: 'cap-break',
    timestamp: Date.now(),
    appName: 'Figma',
    windowTitle: 'Untitled — Figma',
    url: null,
    filePath: null,
    ocrText: 'a canvas with some shapes on it',
    sessionId: 'sess-break',
    isSignificantChange: false,
    isAppSwitch: false,
  });

  test('fires after 90 minutes of activity regardless of capture rate', async () => {
    const now = Date.now();
    // 90 minutes sampled every 30s — far fewer rows than the old count
    // threshold (700) expected, but the same 90 minutes of elapsed work.
    for (let t = now - 90 * 60 * 1000; t <= now; t += 30000) {
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'Figma' });
    }

    const engine = new SuggestionEngine(0);
    const suggestion = await engine.evaluate(quietContext(), []);
    expect(suggestion).not.toBeNull();
    expect(suggestion!.type).toBe('break');
    expect(suggestion!.context!.minutesActive).toBeGreaterThanOrEqual(70);
  });

  test('does not fire for a short stretch of work', async () => {
    const now = Date.now();
    for (let t = now - 20 * 60 * 1000; t <= now; t += 30000) {
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'Figma' });
    }

    const engine = new SuggestionEngine(0);
    expect(await engine.evaluate(quietContext(), [])).toBeNull();
  });

  test('still fires for a reader whose screen goes static in stretches', async () => {
    const now = Date.now();
    // 90 minutes at the desk, but three 5-minute stretches of a static screen
    // send no captures at all. Each is credited only MAX_CAPTURE_GAP_MS, so
    // ~12 minutes of real desk time is uncountable — the threshold has to
    // leave room for that or the nudge never reaches anyone who reads.
    const start = now - 90 * 60 * 1000;
    const staticFrom = [20, 45, 70].map(m => start + m * 60 * 1000);
    const isStatic = (t: number) => staticFrom.some(s => t > s && t < s + 5 * 60 * 1000);
    for (let t = start; t <= now; t += 30000) {
      if (isStatic(t)) continue;
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'Preview' });
    }

    const engine = new SuggestionEngine(0);
    const suggestion = await engine.evaluate(quietContext(), []);
    expect(suggestion).not.toBeNull();
    expect(suggestion!.type).toBe('break');
    // Pins the scenario: countable time really is short of the 90 it spans.
    expect(suggestion!.context!.minutesActive as number).toBeLessThan(80);
  });

  test('does not count an idle stretch as work', async () => {
    const now = Date.now();
    // Two brief bursts three hours apart: elapsed wall-clock is long, actual
    // time at the machine is not.
    for (let t = now - 3 * 60 * 60 * 1000; t <= now - 3 * 60 * 60 * 1000 + 60000; t += 30000) {
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'Figma' });
    }
    for (let t = now - 60000; t <= now; t += 30000) {
      createCapture({ timestamp: t, pixelChangePct: 0.1, appName: 'Figma' });
    }

    const engine = new SuggestionEngine(0);
    expect(await engine.evaluate(quietContext(), [])).toBeNull();
  });
});

describe('Vision tier downgrade is only for a real refusal', () => {
  const ctx = (): ScreenContext => ({
    captureId: 'c', timestamp: Date.now(), appName: 'Chrome', windowTitle: 'w',
    url: null, filePath: null, ocrText: 'text', sessionId: 's',
    isSignificantChange: false, isAppSwitch: false,
  });

  test('a transient failure does not abandon the low tier', async () => {
    const { LLMProviderError } = require('../llm/provider.ts');
    const calls: string[] = [];
    let failNext = true;
    const llm = {
      chatTier: async (tier: string) => {
        calls.push(tier);
        if (failNext) {
          failNext = false;
          throw new LLMProviderError('429 rate limit exceeded', 'rate_limit');
        }
        return { content: 'ok' };
      },
    };
    const i = new AwarenessIntelligence(llm as never, 0, 0);

    // The blip degrades this one call...
    expect(await i.analyzeGeneral('aGk=', ctx())).toBe('');
    // ...but must not hand every future call to the expensive tier.
    expect(await i.analyzeGeneral('aGk=', ctx())).toBe('ok');
    expect(calls).toEqual(['low', 'low']);
  });

  test('a 500 does not abandon the low tier either', async () => {
    const { LLMProviderError } = require('../llm/provider.ts');
    const calls: string[] = [];
    const llm = {
      chatTier: async (tier: string) => {
        calls.push(tier);
        throw new LLMProviderError('500 internal error', 'server');
      },
    };
    const i = new AwarenessIntelligence(llm as never, 0, 0);
    await i.analyzeGeneral('aGk=', ctx());
    await i.analyzeGeneral('aGk=', ctx());
    expect(calls).toEqual(['low', 'low']);
  });
});

describe('Awareness vision sends a compact screenshot', () => {
  const ctx = (): ScreenContext => ({
    captureId: 'c', timestamp: Date.now(), appName: 'Terminal', windowTitle: 'w',
    url: null, filePath: null, ocrText: 'text', sessionId: 's',
    isSignificantChange: false, isAppSwitch: false,
  });

  // Windows test, 11 Dec 2026: each awareness vision call carried the full
  // PNG capture, about 1.5 MB of request (and over 2 MB, refused as
  // request_size, for a busier screen), so 11 calls used up the 16 MB of the
  // day's background budget. It goes as the daemon's compact screenshot does
  // (SCREENSHOT_COMPACT: at most 1600 wide, JPEG).
  test('every analysis sends the capture downscaled as JPEG', async () => {
    const { encodePng, noiseRgbRows } = await import('../actions/app-control/fixtures/png.ts');
    const { decodePng } = await import('../actions/app-control/image-compact.ts');
    const png = encodePng(3200, 300, 2, 8, noiseRgbRows(3200, 300));
    const base64 = Buffer.from(png).toString('base64');
    const sent: Array<{ media_type: string; data: string }> = [];
    const llm = {
      chatTier: async (_tier: string, _sub: string, messages: Array<{ content: Array<{ type: string; source?: { media_type: string; data: string } }> }>) => {
        for (const b of messages[0]!.content) if (b.type === 'image') sent.push(b.source!);
        return { content: 'ok' };
      },
    };
    const i = new AwarenessIntelligence(llm as never, 0, 0);
    await i.analyzeGeneral(base64, ctx());
    await i.analyzeDelta(base64, ctx(), null);
    await i.analyzeStruggle(base64, ctx(), 'terminal', [], 'text');
    expect(sent).toHaveLength(3);
    for (const image of sent) {
      expect(image.media_type).toBe('image/jpeg');
      const jpeg = Buffer.from(image.data, 'base64');
      // SOF0: height at +5, width at +7 (big-endian).
      const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
      expect(jpeg.readUInt16BE(sof + 7)).toBe(1600);
      expect(jpeg.readUInt16BE(sof + 5)).toBe(150);
    }
    expect((await decodePng(png)).width).toBe(3200);
  });

  // Review W7: on flat, text-like content JPEG can be bigger than the PNG, and
  // then compacting would spend more of the budget, not less.
  test('a small flat capture whose JPEG would be bigger goes as the PNG', async () => {
    const { encodePng } = await import('../actions/app-control/fixtures/png.ts');
    const w = 1280, h = 720;
    const rows = Array.from({ length: h }, (_, y) => {
      const row = new Uint8Array(w * 3).fill(255);
      for (let x = 0; x < w; x++) if (y % 18 < 12 && x % 9 < 6 && (x * 7 + y * 3) % 4 === 0) row.fill(0, x * 3, x * 3 + 3);
      return row;
    });
    const png = Buffer.from(encodePng(w, h, 2, 8, rows)).toString('base64');
    const sent: Array<{ media_type: string; data: string }> = [];
    const llm = {
      chatTier: async (_tier: string, _sub: string, messages: Array<{ content: Array<{ type: string; source?: { media_type: string; data: string } }> }>) => {
        for (const b of messages[0]!.content) if (b.type === 'image') sent.push(b.source!);
        return { content: 'ok' };
      },
    };
    await new AwarenessIntelligence(llm as never, 0, 0).analyzeGeneral(png, ctx());
    expect(sent[0]!.media_type).toBe('image/png');
    expect(sent[0]!.data).toBe(png);
  });

  test('which image goes: the smaller, unless the original is over what a request may carry', async () => {
    const { pickScreenImage } = await import('./intelligence.ts');
    const small = { width: 1280, height: 720 };
    expect(pickScreenImage('p'.repeat(1000), 'j'.repeat(500), small)).toBe('jpeg');
    expect(pickScreenImage('p'.repeat(500), 'j'.repeat(1000), small)).toBe('original');
    // Over the 2 MB a background request may be: the compacted one, even if larger.
    expect(pickScreenImage('p'.repeat(2_100_000), 'j'.repeat(2_200_000), small)).toBe('jpeg');
    // A side over what providers take: the compacted one.
    expect(pickScreenImage('p'.repeat(500), 'j'.repeat(1000), { width: 9000, height: 100 })).toBe('jpeg');
  });

  test('a capture that cannot be compacted still goes as it is', async () => {
    const sent: string[] = [];
    const llm = {
      chatTier: async (_tier: string, _sub: string, messages: Array<{ content: Array<{ type: string; source?: { media_type: string } }> }>) => {
        for (const b of messages[0]!.content) if (b.type === 'image') sent.push(b.source!.media_type);
        return { content: 'ok' };
      },
    };
    const i = new AwarenessIntelligence(llm as never, 0, 0);
    expect(await i.analyzeGeneral('aGk=', ctx())).toBe('ok');
    expect(sent).toEqual(['image/png']);
  });
});

describe('ContextTracker — stuck fires once per episode', () => {
  beforeEach(() => initDatabase(':memory:'));

  const stuckConfig = { ...testConfig, stuck_threshold_ms: 1000 };

  test('a motionless window does not re-fire stuck on every capture', () => {
    const tracker = new ContextTracker(stuckConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', 'frozen text', 'Player — VLC', t0);

    const stuckCounts: number[] = [];
    for (let n = 1; n <= 6; n++) {
      const { events } = tracker.processCapture(`c${n + 1}`, 'frozen text', 'Player — VLC', t0 + n * 2000);
      stuckCounts.push(events.filter(e => e.type === 'stuck_detected').length);
    }

    // Exactly one stuck event across the whole stall. Re-firing would mean a
    // billed vision call every cooldown for as long as the window is up.
    expect(stuckCounts.reduce((a, b) => a + b, 0)).toBe(1);
  });

  test('a new stall after activity is a new episode', () => {
    const tracker = new ContextTracker(stuckConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', 'frozen text', 'Player — VLC', t0);
    tracker.processCapture('c2', 'frozen text', 'Player — VLC', t0 + 2000); // fires

    // The user does something.
    tracker.processCapture('c3', 'the user typed something', 'Player — VLC', t0 + 4000);

    // Then stalls again — that is a fresh episode and must be reported.
    const { events } = tracker.processCapture('c4', 'the user typed something', 'Player — VLC', t0 + 6000);
    expect(events.some(e => e.type === 'stuck_detected')).toBe(true);
  });
});

describe('ContextTracker - an error on screen fires once', () => {
  beforeEach(() => initDatabase(':memory:'));

  const terminal = (error: string, tail = '') =>
    `$ bun test\n${error}\n    at run (src/app.ts:12:5)\n${tail}`;

  // Windows test, 11 Dec 2026: a terminal with one failure on it stayed in
  // front, and error_detected came back every 30 s for as long as it did. Each
  // one is a vision call with a full screenshot, which used up the day's
  // background budget in about 20 minutes.
  test('the same error still on screen does not fire again, however long it stays', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    let fired = 0;
    for (let n = 0; n < 12; n++) {
      const { events } = tracker.processCapture(`c${n}`, terminal('Error: x is undefined'), 'bash - Terminal', t0 + n * 45_000);
      fired += events.filter(e => e.type === 'error_detected').length;
    }
    expect(fired).toBe(1);
  });

  test('a different error is a new one', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', terminal('Error: x is undefined'), 'bash - Terminal', t0);
    const { events } = tracker.processCapture('c2', terminal('Error: y is not defined'), 'bash - Terminal', t0 + 45_000);
    expect(events.some(e => e.type === 'error_detected')).toBe(true);
  });

  test('an error that went away and came back is a new one', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', terminal('Error: x is undefined'), 'bash - Terminal', t0);
    tracker.processCapture('c2', '$ clear\n$ bun test\n12 pass', 'bash - Terminal', t0 + 15_000);
    const { events } = tracker.processCapture('c3', terminal('Error: x is undefined'), 'bash - Terminal', t0 + 45_000);
    expect(events.some(e => e.type === 'error_detected')).toBe(true);
  });

  test('a capture whose text could not be read does not end the error', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', terminal('Error: x is undefined'), 'bash - Terminal', t0);
    tracker.processCapture('c2', '', 'bash - Terminal', t0 + 15_000);
    const { events } = tracker.processCapture('c3', terminal('Error: x is undefined'), 'bash - Terminal', t0 + 45_000);
    expect(events.some(e => e.type === 'error_detected')).toBe(false);
  });

  // Owner decision AW2 (11 Dec 2026): in the Windows test a mail subject with
  // "error" in it, on a screen with a clock elsewhere ("at ... 15:58"), was
  // taken for an error. A weak word needs its confirmation next to it.
  test('a weak error word with its confirmation far away on the screen is not an error', () => {
    const tracker = new ContextTracker(testConfig);
    const screen = 'Inbox\nSoluzione apt qbittorrent error dietpi\nPromotions\nSocial\nUpdates\nmeeting at noon, 15:58';
    const r = tracker.processCapture('c1', screen, 'Inbox - Mail');
    expect(r.events.some(e => e.type === 'error_detected')).toBe(false);
  });

  test('a weak error word with its confirmation on the next line is an error', () => {
    const tracker = new ContextTracker(testConfig);
    const r = tracker.processCapture('c1', 'Inbox\nrequest failed\n    at run (src/app.ts:12:5)\nPromotions', 'bash - Terminal');
    expect(r.events.some(e => e.type === 'error_detected')).toBe(true);
  });

  test('a weak error word with its confirmation on the same line or the line before is an error', () => {
    for (const screen of ['$ make\nbuild error, exit code 2\n$', '$ make\nexit code 2\nbuild error\n$']) {
      const r = new ContextTracker(testConfig).processCapture('c1', screen, 'bash - Terminal');
      expect(r.events.some(e => e.type === 'error_detected')).toBe(true);
    }
  });

  // Review 3 B2: strong and weak error lines are one set per capture.
  test('a new weak error below a strong one fires', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    const strong = 'TypeError: foo is not a function\nat run (src/a.ts:1:1)';
    tracker.processCapture('c1', strong, 'bash - Terminal', t0);
    const { events } = tracker.processCapture('c2', `${strong}\n$ retry\nrequest failed\nat go (src/b.ts:3:1)`, 'bash - Terminal', t0 + 45_000);
    const fired = events.filter(e => e.type === 'error_detected');
    expect(fired.map(e => e.data.errorText)).toEqual(['failed']);
  });

  test('an old weak error does not fire again when the strong one above it scrolls away', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    const weak = 'request failed\nat go (src/b.ts:3:1)';
    tracker.processCapture('c1', `TypeError: foo is not a function\nat run (src/a.ts:1:1)\n${weak}`, 'bash - Terminal', t0);
    const { events } = tracker.processCapture('c2', `$ ls\n${weak}`, 'bash - Terminal', t0 + 45_000);
    expect(events.some(e => e.type === 'error_detected')).toBe(false);
  });

  // Review 7 V2: real runners put the stack frame several lines below the
  // message. bun test output as OCR gives it (indentation gone, so the caret
  // line is a bare '^'), and a Node error the terminal soft-wrapped.
  test('bun test output with the frame lines below the message is an error', () => {
    const screen = [
      'src/x.test.ts:', '1 | import { test, expect } from \'bun:test\';', '2 | test(\'adds\', () => {',
      '3 | expect(1 + 1).toEqual(3);', '^', 'error: expect(received).toEqual(expected)',
      'Expected: 3', 'Received: 2', 'at <anonymous> (/home/dev/x/src/x.test.ts:3:17)',
      '(fail) adds [0.21ms]', '0 pass', '1 fail',
    ].join('\n');
    const r = new ContextTracker(testConfig).processCapture('c1', screen, 'bash - Terminal');
    expect(r.events.some(e => e.type === 'error_detected')).toBe(true);
  });

  test('a soft-wrapped Node error with its frames lines below is an error', () => {
    const screen = [
      '$ node server.js',
      'Error: connect to the database at db.internal port 5432 was refused because the',
      'server is not accepting connections right now, please check',
      'the configuration',
      'at Socket.connect (/home/dev/app/node_modules/pg/lib/conn.js:88:10)',
      'at main (/home/dev/app/server.js:12:3)',
    ].join('\n');
    const r = new ContextTracker(testConfig).processCapture('c1', screen, 'bash - Terminal');
    expect(r.events.some(e => e.type === 'error_detected')).toBe(true);
  });

  // Review 7 V3: in a mail list "failed" confirmed itself, and "that ... 15:58"
  // or "Chat 15:58" passed for a stack frame.
  // Review 7b X4: no confirmation may be the weak word's own text, and a
  // capital FAIL confirms only within 3 lines.
  // CI on the stack (awareness-delivery-policy F11 R1): review 7 V3 made FAIL
  // capitals-only, so a lowercase "failed" no longer confirmed another weak
  // word on its line. "failed" may not confirm itself, but it does confirm a
  // weak word that labels the same line ("Error: ...").
  test('a terminal line with Error and failed on it is an error', () => {
    const r = new ContextTracker(testConfig).processCapture('c1', 'Error: connection failed while compiling synthetic project', 'Build', Date.now(),
      { appName: 'Terminal' });
    expect(r.events.filter(e => e.type === 'error_detected').map(e => e.data.errorText)).toEqual(['Error']);
  });

  test('a lowercase failed confirms a line label on its own line only', () => {
    const r = new ContextTracker(testConfig).processCapture('c1', 'Error: invoice 42\nAnna 08:01\nsync failed again', 'Inbox - Mail');
    expect(r.events.some(e => e.type === 'error_detected')).toBe(false);
  });

  test('a weak word inside a confirming phrase does not confirm itself', () => {
    for (const [screen, title] of [
      ['#general\nMarco: tried to open the shared folder, permission denied lol\nAnna: :(', 'general - Slack'],
      ['Inbox\nRe: compilation failed on my laptop too\nPromotions', 'Inbox - Mail'],
    ] as const) {
      const r = new ContextTracker(testConfig).processCapture('c1', screen, title);
      expect(r.events.filter(e => e.type === 'error_detected').map(e => e.data.errorText)).toEqual([]);
    }
  });

  // Review 7b X5: `throw ` marks source code, not an error on screen.
  test('source code with throw near an error word is not an error', () => {
    const code = [
      'try {', 'await save(doc);', '} catch (error) {', 'console.error(\'save failed\', error);',
      'throw new SaveError(\'could not save\');', '}',
    ].join('\n');
    const r = new ContextTracker(testConfig).processCapture('c1', code, 'store.ts - Visual Studio Code');
    expect(r.events.some(e => e.type === 'error_detected')).toBe(false);
  });

  test('a capital FAIL confirms within 3 lines, not further', () => {
    const near = 'we hit a timeout on the vendor API again\nok\nCI is red, FAIL on main';
    const far = 'we hit a timeout on the vendor API again\nok\nlooking\nstill\nCI is red, FAIL on main';
    expect(new ContextTracker(testConfig).processCapture('c1', near, 'dev - Slack').events.some(e => e.type === 'error_detected')).toBe(true);
    expect(new ContextTracker(testConfig).processCapture('c1', far, 'dev - Slack').events.some(e => e.type === 'error_detected')).toBe(false);
  });

  test('mail list rows are not errors', () => {
    const rows = [
      'Mail Delivery Subsystem\nMail delivery failed: returning message to sender\nyesterday',
      'PayPal\nYour payment failed\n14:02',
      'Kuroi\nqbittorrent error on dietpi\nLooks like that package broke 15:58',
      'Sync error report\nTeam Chat 15:58',
      'Inbox\nSoluzione apt qbittorrent error dietpi\nmeeting at noon, 15:58\nOnline 5 people',
    ];
    for (const row of [...rows, rows.join('\n')]) {
      const r = new ContextTracker(testConfig).processCapture('c1', `Inbox\n${row}\nPromotions`, 'Inbox - Mail');
      expect(r.events.filter(e => e.type === 'error_detected').map(e => e.data.errorContext)).toEqual([]);
    }
  });

  // Review W4: a rerun that fails differently prints its error below the
  // first one, which stays in the scrollback.
  test('a new error below an old one still on screen fires', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', terminal('Error: x is undefined'), 'bash - Terminal', t0);
    const both = `${terminal('Error: x is undefined')}\n${terminal('Error: y is not defined')}`;
    const second = tracker.processCapture('c2', both, 'bash - Terminal', t0 + 45_000);
    const fired = second.events.filter(e => e.type === 'error_detected');
    expect(fired).toHaveLength(1);
    expect(String(fired[0]!.data.errorContext)).toContain('y is not defined');
    const third = tracker.processCapture('c3', both, 'bash - Terminal', t0 + 90_000);
    expect(third.events.some(e => e.type === 'error_detected')).toBe(false);
  });

  // Review W5: terminals retitle themselves with the running command.
  test('the error goes away in the same app even when the title changed', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', terminal('Error: x is undefined'), 'bun test - Terminal', t0);
    tracker.processCapture('c2', '$ clear\n$ ls\nsrc package.json', 'bash - Terminal', t0 + 15_000);
    const { events } = tracker.processCapture('c3', terminal('Error: x is undefined'), 'bun test - Terminal', t0 + 60_000);
    expect(events.some(e => e.type === 'error_detected')).toBe(true);
  });

  // Review W6: OCR reads a digit or a letter differently from one capture to
  // the next.
  test('OCR jitter in the digits or spacing of the line is not a new error', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', 'Error: request failed after 3 tries\n    at run (src/app.ts:12:5)', 'bash - Terminal', t0);
    const { events } = tracker.processCapture('c2', 'Error:  request  failed after 8 tries\n    at run (src/app.ts:12:5)', 'bash - Terminal', t0 + 45_000);
    expect(events.some(e => e.type === 'error_detected')).toBe(false);
  });

  test('what changes elsewhere on the screen does not make it a new error', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    let fired = 0;
    for (let n = 0; n < 6; n++) {
      const screen = `${terminal('Error: x is undefined')}\nspinner ${'|/-\\'[n % 4]} ${n * 15}s elapsed\n${'other line '.repeat(n)}`;
      const { events } = tracker.processCapture(`c${n}`, screen, 'bash - Terminal', t0 + n * 45_000);
      fired += events.filter(e => e.type === 'error_detected').length;
    }
    expect(fired).toBe(1);
  });

  test('looking at another window and back is not a new error', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    tracker.processCapture('c1', terminal('Error: x is undefined'), 'bash - Terminal', t0);
    tracker.processCapture('c2', 'Inbox (3) - Mail', 'Inbox - Mail', t0 + 15_000);
    const { events } = tracker.processCapture('c3', terminal('Error: x is undefined'), 'bash - Terminal', t0 + 60_000);
    expect(events.some(e => e.type === 'error_detected')).toBe(false);
  });
});

describe('ContextTracker — redundancy uses the full OCR text', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('content changing under a long static header is not redundant', () => {
    const tracker = new ContextTracker(testConfig);
    const t0 = Date.now();
    // 2500 characters of unchanging chrome — a file tree, a nav bar, a header.
    const chrome = 'sidebar item '.repeat(200);
    expect(chrome.length).toBeGreaterThan(2000);

    tracker.processCapture('c1', chrome + 'first page of the document', 'Docs — Editor', t0);
    const next = tracker.processCapture('c2', chrome + 'a completely different page', 'Docs — Editor', t0 + 1000);

    // Hashing only the first 2000 chars would call this redundant and drop the
    // body out of the entity graph and observation log.
    expect(next.isRedundant).toBe(false);
  });
});
