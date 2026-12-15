import { describe, expect, test } from 'bun:test';
import { WARN_PCT as DAEMON_WARN_PCT } from './usage-alerts.ts';
import type { HostedUsageMeter } from './hosted-usage.ts';
import { WARN_PCT as UI_WARN_PCT, type HostedMeter } from '../../ui/src/v2/rooms/usage/hosted-budget.ts';

/**
 * The daemon and the room each declare the meter's shape and its warning
 * threshold, and neither imports the other — the room is bundled for the
 * browser and must not pull daemon code in. Comments in both files say "keep
 * these in step"; this is the thing that actually makes them.
 *
 * A review found the previous attempt tautological: the room's own test
 * asserted the room's own constant, which passes at any value.
 */

describe('the daemon and the Usage room agree', () => {
  test('on the warning threshold', () => {
    // Drift here means a user gets an OS notification while the room still
    // shows a calm bar, or a bar turns amber with no notification behind it.
    expect(UI_WARN_PCT).toBe(DAEMON_WARN_PCT);
  });

  test('on the meter shape, in both directions', () => {
    // Assigning each to the other is the check: a field added, removed or
    // retyped on one side fails to compile here rather than silently rendering
    // `undefined` in the room. `satisfies` keeps this a type assertion that
    // survives the value being unused.
    const fromDaemon: HostedUsageMeter = {
      entitled: true,
      blocked: false,
      sessionPct: 10,
      weekPct: 20,
      sessionResetsAt: '2026-08-26T12:00:00.000Z',
      weekResetsAt: '2026-08-31T00:00:00.000Z',
      restricted: { reason: 'content_policy', contact: 'support@usejarvis.test' },
      sessionHours: 6,
    };
    const asRoom: HostedMeter = fromDaemon;
    const backAgain: HostedUsageMeter = asRoom;
    expect(Object.keys(backAgain).sort()).toEqual([
      'blocked',
      'entitled',
      'restricted',
      'sessionHours',
      'sessionPct',
      'sessionResetsAt',
      'weekPct',
      'weekResetsAt',
    ]);
  });

  test('on how the session window is named, in the notification and in the room', async () => {
    // The OS notification (daemon) and the room's banner and meter (UI) each
    // label the window from sessionHours; neither can import the other.
    const { bannerFor, sessionLabel: roomLabel } = await import('../../ui/src/v2/rooms/usage/hosted-budget.ts');
    const { sessionLabel: daemonLabel } = await import('./hosted-usage.ts');
    const { decideUsageAlerts } = await import('./usage-alerts.ts');
    for (const sessionHours of [1, 6, 7, 12, 24, undefined, null, 0, 25, 2.5]) {
      const meter: HostedUsageMeter = {
        entitled: true,
        blocked: false,
        sessionPct: 80,
        weekPct: 10,
        sessionResetsAt: '2026-08-26T12:00:00.000Z',
        weekResetsAt: '2026-08-31T00:00:00.000Z',
        restricted: null,
        sessionHours: sessionHours as number,
      };
      expect(roomLabel(meter)).toBe(daemonLabel(meter));
      const [alert] = decideUsageAlerts(meter, () => false);
      expect(alert?.body).toBe(bannerFor(meter)!.text);
    }
  });

  test('on what a restricted account is told, in the chat and in the room', async () => {
    // Two copies of one sentence (the room cannot import daemon code); this is
    // what keeps them from drifting apart.
    const { bannerFor } = await import('../../ui/src/v2/rooms/usage/hosted-budget.ts');
    const { restrictionCopy } = await import('../util/hosted-error.ts');
    for (const reason of ['content_policy', 'account_suspended', 'account_banned'] as const) {
      for (const contact of ['support@usejarvis.test', null, ' x\n<y> ', 'a@ex\u202Eample.test\u200B\u0007 z']) {
        const restricted = { reason, contact };
        const room = bannerFor({
          entitled: false,
          blocked: true,
          sessionPct: null,
          weekPct: 100,
          sessionResetsAt: '2026-08-26T12:00:00.000Z',
          weekResetsAt: '2026-08-31T00:00:00.000Z',
          restricted,
        });
        expect(room?.text).toBe(restrictionCopy(restricted));
      }
    }
  });
});

// #1312 follow-up: the contact now also reaches Brief chat as a failure's
// headline. Format characters (a bidi override, zero-width) would make the
// shown address read differently from the one copied, so they go too.
test('the appeal contact keeps no control or format characters', async () => {
  const { restrictionCopy } = await import('../util/hosted-error.ts');
  const copy = restrictionCopy({ reason: 'content_policy', contact: `appeals@ex\u202Eample.test\u200B\u0007 <x>` });
  expect(copy).toBe('Pillow AI is restricted on this account for a usage-policy violation. To appeal, contact appeals@example.test x.');
});
