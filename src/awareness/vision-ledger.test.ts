import { beforeEach, describe, expect, test } from 'bun:test';
import { getDb, initDatabase } from '../vault/schema.ts';
import { AwarenessIntelligence } from './intelligence.ts';
import { VisionLedger } from './vision-ledger.ts';
import type { AwarenessEvent, ScreenContext } from './types.ts';
import { Database } from 'bun:sqlite';
import { BackgroundBudget, BACKGROUND_LIMITS, setBackgroundBudget } from '../llm/background-budget.ts';
import { LLMManager } from '../llm/manager.ts';
import type { LLMOptions, LLMResponse } from '../llm/provider.ts';

const ctx = (over: Partial<ScreenContext> = {}): ScreenContext => ({
  captureId: 'c', timestamp: Date.now(), appName: 'Terminal', windowTitle: 'w',
  url: null, filePath: null, ocrText: 'text', sessionId: 's',
  isSignificantChange: true, isAppSwitch: false, ...over,
});
const ev = (type: string): AwarenessEvent => ({ type, data: {}, timestamp: Date.now() } as AwarenessEvent);
const llm = { chatTier: async () => ({ content: 'ok' }) };

// Owner decision AW1 (11 Dec 2026): a brain restart must not buy a vision
// call. The first capture after a start is always an app switch, and the
// cooldowns lived in memory, so each restart looked at the screen once.
describe('Awareness vision cooldowns survive a restart (AW1)', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('an ambient look before the restart holds the next brain back', () => {
    const before = new AwarenessIntelligence(llm as never, 30_000, 900_000, new VisionLedger(getDb));
    expect(before.claimEscalation(ctx({ isAppSwitch: true }), [])?.kind).toBe('delta');
    const after = new AwarenessIntelligence(llm as never, 30_000, 900_000, new VisionLedger(getDb));
    expect(after.claimEscalation(ctx({ isAppSwitch: true }), [])).toBeNull();
  });

  test('a signal call before the restart holds the signal cooldown', () => {
    const before = new AwarenessIntelligence(llm as never, 30_000, 900_000, new VisionLedger(getDb));
    expect(before.claimEscalation(ctx(), [ev('error_detected')])?.kind).toBe('general');
    const after = new AwarenessIntelligence(llm as never, 30_000, 900_000, new VisionLedger(getDb));
    expect(after.claimEscalation(ctx(), [ev('error_detected')])).toBeNull();
  });

  test('a call given back (no image) is not remembered', () => {
    const before = new AwarenessIntelligence(llm as never, 30_000, 900_000, new VisionLedger(getDb));
    const claim = before.claimEscalation(ctx({ isAppSwitch: true }), [])!;
    before.releaseEscalation(claim.token);
    const after = new AwarenessIntelligence(llm as never, 30_000, 900_000, new VisionLedger(getDb));
    expect(after.claimEscalation(ctx({ isAppSwitch: true }), [])?.kind).toBe('delta');
  });
});

// Owner decision AW3 (11 Dec 2026): a daily cap on awareness vision calls,
// counted in the database, so awareness cannot use up the background budget
// that knowledge extraction and the rest share. Local signals go on.
describe('Awareness vision has a daily cap (AW3)', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('past the cap no vision call is granted, after a restart too, and it is said once', () => {
    const logged: string[] = [];
    const prev = console.log;
    console.log = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
    try {
      const i = new AwarenessIntelligence(llm as never, 0, 0, new VisionLedger(getDb), 2);
      expect(i.claimEscalation(ctx(), [ev('error_detected')])).not.toBeNull();
      expect(i.claimEscalation(ctx(), [ev('error_detected')])).not.toBeNull();
      expect(i.claimEscalation(ctx(), [ev('error_detected')])).toBeNull();
      expect(i.claimEscalation(ctx({ isAppSwitch: true }), [])).toBeNull();
      const after = new AwarenessIntelligence(llm as never, 0, 0, new VisionLedger(getDb), 2);
      expect(after.claimEscalation(ctx(), [ev('error_detected')])).toBeNull();
    } finally {
      console.log = prev;
    }
    expect(logged.filter(l => l.includes('cloud_vision_daily_cap'))).toHaveLength(2); // once per brain
  });

  test('calls older than a day do not count', () => {
    const ledger = new VisionLedger(getDb);
    ledger.record(Date.now() - 25 * 3_600_000, 'signal');
    ledger.record(Date.now() - 25 * 3_600_000, 'signal');
    const i = new AwarenessIntelligence(llm as never, 0, 0, ledger, 2);
    expect(i.claimEscalation(ctx(), [ev('error_detected')])).not.toBeNull();
  });

  test('a call given back does not count', () => {
    const i = new AwarenessIntelligence(llm as never, 0, 0, new VisionLedger(getDb), 1);
    i.releaseEscalation(i.claimEscalation(ctx(), [ev('error_detected')])!.token);
    expect(i.claimEscalation(ctx(), [ev('error_detected')])).not.toBeNull();
  });

  test('the default leaves room for the rest of the background work', async () => {
    const { DEFAULT_CONFIG } = await import('../config/types.ts');
    expect(DEFAULT_CONFIG.awareness?.cloud_vision_daily_cap).toBe(30);
  });

  // Review 7 V1: the cap counts calls sent, not calls the background budget
  // refused, nor ones stopped before they went (awareness off, aborted).
  test('a call refused before it was sent does not count', async () => {
    const { BackgroundThrottled } = await import('../llm/background-budget.ts');
    const { AwarenessHeldError } = await import('./history-guard.ts');
    for (const refusal of [
      new BackgroundThrottled('foreground_busy', null),
      new AwarenessHeldError(),
      Object.assign(new Error('aborted'), { name: 'AbortError' }),
    ]) {
      initDatabase(':memory:');
      const refusing = { chatTier: async () => { throw refusal; } };
      const ledger = new VisionLedger(getDb);
      const i = new AwarenessIntelligence(refusing as never, 0, 0, ledger, 1);
      const claim = i.claimEscalation(ctx(), [ev('error_detected')])!;
      expect(await i.analyzeGeneral('aGk=', ctx(), claim.token)).toBe('');
      expect(ledger.countSince(0)).toBe(0);
      expect(i.claimEscalation(ctx(), [ev('error_detected')])).not.toBeNull();
    }
  });

  test('a call that was sent and failed still counts', async () => {
    const { LLMProviderError } = await import('../llm/provider.ts');
    const failing = { chatTier: async () => { throw new LLMProviderError('500 internal error', 'server'); } };
    const ledger = new VisionLedger(getDb);
    const i = new AwarenessIntelligence(failing as never, 0, 0, ledger, 1);
    const claim = i.claimEscalation(ctx(), [ev('error_detected')])!;
    await i.analyzeGeneral('aGk=', ctx(), claim.token);
    expect(ledger.countSince(0)).toBe(1);
  });
});

// Review 7 V7/V8: rows the ledger keeps, and a ledger that cannot be made.
describe('Vision ledger rows', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('rows older than 48 hours are pruned on the next record', () => {
    const ledger = new VisionLedger(getDb);
    ledger.record(Date.now() - 49 * 3_600_000, 'signal');
    ledger.record(Date.now(), 'signal');
    expect(getDb().query('SELECT COUNT(*) AS n FROM awareness_vision_calls').get()).toEqual({ n: 1 });
  });

  test('a row stamped in the future (a clock that was ahead) neither holds the cooldown nor counts, and is pruned', () => {
    const ledger = new VisionLedger(getDb);
    ledger.record(Date.now() + 3_600_000, 'ambient');
    const i = new AwarenessIntelligence(llm as never, 30_000, 900_000, ledger, 1);
    expect(i.claimEscalation(ctx({ isAppSwitch: true }), [])?.kind).toBe('delta');
    expect(getDb().query('SELECT COUNT(*) AS n FROM awareness_vision_calls WHERE at > ?').get(Date.now() + 60_000)).toEqual({ n: 0 });
  });

  test('a ledger that cannot be made is said once; a database not open yet is not', async () => {
    const { visionLedger } = await import('./service.ts');
    const logged: string[] = [];
    const prev = console.error;
    console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
    try {
      const broken = () => { throw new Error('SQLITE_BUSY: database is locked'); };
      expect(visionLedger(broken as never)).toBeNull();
      expect(visionLedger(broken as never)).toBeNull();
      expect(visionLedger((() => { throw new Error('Database not initialized. Call initDatabase() first.'); }) as never)).toBeNull();
    } finally {
      console.error = prev;
    }
    expect(logged.filter(l => l.includes('SQLITE_BUSY'))).toHaveLength(1);
    expect(logged.filter(l => l.includes('not initialized'))).toHaveLength(0);
  });
});

// Review 7b X2: a vision call counts once any request left for a provider,
// even when a later retry or failover is refused by the background budget.
// It is released only when nothing at all was sent.
describe('A vision call counts once a request went out (X2)', () => {
  beforeEach(() => initDatabase(':memory:'));

  async function managerWith(chat: (options: LLMOptions | undefined, budget: BackgroundBudget) => Promise<LLMResponse>) {
    const db = new Database(':memory:');
    const budget = new BackgroundBudget(() => db, BACKGROUND_LIMITS);
    setBackgroundBudget(budget);
    const m = new LLMManager();
    m.registerProvider({
      name: 'fixture', chat: (_messages: unknown, options?: LLMOptions) => chat(options, budget),
      stream: async function* () { /* unused */ }, listModels: async () => [],
    } as never);
    m.setTierMap({ low: { provider: 'fixture' }, medium: { provider: 'fixture' } });
    return { m, budget };
  }

  test('a retry the budget refused after a first transport keeps the call counted', async () => {
    const { m } = await managerWith(async (options, budget) => {
      // The first transport went out and failed; the retry is refused (a foreground turn began).
      budget.foregroundStarted();
      options!.reserveRetry!(options!);
      throw new Error('unreachable');
    });
    try {
      const ledger = new VisionLedger(getDb);
      const i = new AwarenessIntelligence(m, 0, 0, ledger, 5);
      const claim = i.claimEscalation(ctx(), [ev('error_detected')])!;
      expect(await i.analyzeGeneral('aGk=', ctx(), claim.token)).toBe('');
      expect(ledger.countSince(0)).toBe(1);
    } finally { setBackgroundBudget(null); }
  });

  test('a call the budget refused before any transport is released', async () => {
    let calls = 0;
    const { m, budget } = await managerWith(async () => {
      calls++;
      return { content: 'ok', tool_calls: [], model: 'f', finish_reason: 'stop', usage: { input_tokens: 1, output_tokens: 1 } };
    });
    try {
      const ledger = new VisionLedger(getDb);
      const i = new AwarenessIntelligence(m, 0, 0, ledger, 5);
      const claim = i.claimEscalation(ctx(), [ev('error_detected')])!;
      const done = budget.foregroundStarted();
      expect(await i.analyzeGeneral('aGk=', ctx(), claim.token)).toBe('');
      done();
      expect(calls).toBe(0);
      expect(ledger.countSince(0)).toBe(0);
    } finally { setBackgroundBudget(null); }
  });
});

// Review 7b X3: the per-claim stamps do not pile up, and a release deletes
// only its own row even when a row id was reused.
describe('Vision claims settle (X3)', () => {
  beforeEach(() => initDatabase(':memory:'));

  test('a call that was sent leaves no stamp behind', async () => {
    const i = new AwarenessIntelligence(llm as never, 0, 0, new VisionLedger(getDb), 100);
    for (let n = 0; n < 5; n++) {
      const claim = i.claimEscalation(ctx(), [ev('error_detected')])!;
      await i.analyzeGeneral('aGk=', ctx(), claim.token);
    }
    expect((i as unknown as { claimStamps: Map<number, unknown> }).claimStamps.size).toBe(0);
  });

  test('a release deletes only the row it stamped, not a later one that reused its id', () => {
    const ledger = new VisionLedger(getDb);
    const at = Date.now() - 1000;
    const first = ledger.record(at, 'signal');
    // The row went (a clock step back pruned it as "future") and its id was reused.
    getDb().run('DELETE FROM awareness_vision_calls WHERE id = ?', [first]);
    const second = ledger.record(Date.now(), 'signal');
    expect(second).toBe(first);
    ledger.release(first, at);
    expect(ledger.countSince(0)).toBe(1);
  });
});
