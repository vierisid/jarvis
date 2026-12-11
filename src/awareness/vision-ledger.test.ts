import { beforeEach, describe, expect, test } from 'bun:test';
import { getDb, initDatabase } from '../vault/schema.ts';
import { AwarenessIntelligence } from './intelligence.ts';
import { VisionLedger } from './vision-ledger.ts';
import type { AwarenessEvent, ScreenContext } from './types.ts';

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
