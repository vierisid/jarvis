import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { NOTCH_ANSWER_MAX, NotchLedger } from './ledger.ts';

function ledger() {
  let now = 1_000;
  const db = new Database(':memory:');
  return { db, ledger: new NotchLedger(db, () => now), tick: (ms = 1) => { now += ms; } };
}

describe('the ledger of what was asked on the notch', () => {
  test('a typed instruction begins as heard, a spoken one as listening', () => {
    const { ledger: l } = ledger();
    expect(l.open('a', 'typed', 'send it').state).toBe('heard');
    expect(l.open('b', 'spoken')).toMatchObject({ state: 'listening', heard: '' });
  });

  test('what came of something the notch did itself is written only on a row that is done (a bare "stop")', () => {
    const { ledger: l } = ledger();
    l.open('a', 'spoken');
    l.heard('a', 'stop');
    l.claim('a', 'notch');
    l.did('a', 'Asked to stop the work that was on the notch.');
    // Still running: not yet.
    l.cameOf('a', 'Stopped the work that was on the notch.');
    expect(l.get('a')!.did).toEqual(['Asked to stop the work that was on the notch.']);
    l.finish('a', 'done', { answer: 'Asked to stop the work that was on the notch.' });
    l.cameOf('a', 'Stopped the work that was on the notch.');
    expect(l.get('a')).toMatchObject({ did: ['Asked to stop the work that was on the notch.', 'Stopped the work that was on the notch.'], answer: 'Stopped the work that was on the notch.' });
    // A row that failed or was turned away is not written to.
    l.open('b', 'typed', 'stop');
    l.refused('b', 'Everything is stopped. Wake me first.');
    l.cameOf('b', 'Stopped the work that was on the notch.');
    expect(l.get('b')!.did).toEqual([]);
  });

  test('a row is claimed exactly once', () => {
    const { ledger: l } = ledger();
    l.open('a', 'typed', 'send it');
    expect(l.claim('a', 'turn', { conversationId: 'c', turnId: 't', requestId: 'r' })).toBe(true);
    expect(l.claim('a', 'turn', { conversationId: 'c', turnId: 't', requestId: 'r' })).toBe(false);
    expect(l.get('a')).toMatchObject({ state: 'running', kind: 'turn', turnId: 't', requestId: 'r' });
  });

  test('a recording that was turned away can never be claimed, whatever arrives after', () => {
    const { ledger: l } = ledger();
    l.open('a', 'spoken');
    expect(l.transcribing('a')).toBe(true);
    expect(l.dismiss('a')).toBe(true);
    // Its words arrive late.
    expect(l.heard('a', 'delete everything')).toBe(false);
    expect(l.claim('a', 'turn')).toBe(false);
    expect(l.get('a')).toMatchObject({ state: 'dismissed', heard: '' });
    // Dismissed while the words were already there.
    l.open('b', 'spoken');
    expect(l.heard('b', 'delete everything')).toBe(true);
    expect(l.dismiss('b')).toBe(true);
    expect(l.claim('b', 'turn')).toBe(false);
  });

  test('what is running cannot be dismissed, missed or refused', () => {
    const { ledger: l } = ledger();
    l.open('a', 'typed', 'do it');
    l.claim('a', 'turn');
    expect(l.dismiss('a')).toBe(false);
    expect(l.missed('a', 'x')).toBe(false);
    expect(l.refused('a', 'x')).toBe(false);
    expect(l.get('a')!.state).toBe('running');
  });

  test('what was done is kept in order, and the end is written once', () => {
    const { ledger: l, tick } = ledger();
    l.open('a', 'typed', 'do it');
    l.did('a', 'Too early.');
    l.claim('a', 'turn');
    l.understood('a', 'Run a command');
    l.did('a', 'Running a command.');
    l.did('a', 'Running a command.');
    l.did('a', 'Searching the web.');
    tick(50);
    expect(l.finish('a', 'done', { answer: 'All done.' })).toBe(true);
    expect(l.finish('a', 'failed', { note: 'late' })).toBe(false);
    expect(l.get('a')).toMatchObject({
      state: 'done', understood: 'Run a command', did: ['Running a command.', 'Searching the web.'], answer: 'All done.', endedAt: 1_050,
    });
    l.did('a', 'After the end.');
    expect(l.get('a')!.did).toHaveLength(2);
  });

  test('a very long answer is cut to what the ledger keeps', () => {
    const { ledger: l } = ledger();
    l.open('a', 'typed', 'write');
    l.claim('a', 'turn');
    l.finish('a', 'done', { answer: 'x'.repeat(NOTCH_ANSWER_MAX + 10) });
    expect(l.get('a')!.answer).toHaveLength(NOTCH_ANSWER_MAX);
  });

  test('unseen results are the ones that ran and were not closed', () => {
    const { ledger: l, tick } = ledger();
    for (const id of ['a', 'b', 'c', 'd']) { l.open(id, 'typed', id); tick(); }
    l.claim('a', 'turn'); l.finish('a', 'done', { answer: 'A' });
    l.claim('b', 'turn'); l.finish('b', 'failed', { note: 'no' });
    l.dismiss('c');
    l.seen('a');
    expect(l.unseen().map((row) => row.id)).toEqual(['b']);
    expect(l.unfinished().map((row) => row.id)).toEqual(['d']);
    expect(l.recent(10).map((row) => row.id)).toEqual(['d', 'c', 'b', 'a']);
  });

  test('the table survives being opened again', () => {
    const { db, ledger: l } = ledger();
    l.open('a', 'typed', 'kept');
    expect(new NotchLedger(db).get('a')?.heard).toBe('kept');
  });
});

// The review of 7 December 2026 (C12): what the turns before one read went with it from the last 21 instructions of
// any kind and any conversation, so a turn of this conversation could fall out behind the others.
describe('the turns of one conversation, for what they read', () => {
  test('only turns of that conversation count, at most as many as asked, none older than asked, never the one that asks', () => {
    const { ledger: l, tick } = ledger();
    let n = 0;
    const turn = (conversation: string): string => {
      const id = `t${++n}`;
      l.open(id, 'typed', `words ${id}`);
      l.claim(id, 'turn', { conversationId: conversation, turnId: `turn-${id}`, requestId: `r-${id}` });
      l.finish(id, 'done', { answer: 'ok' });
      tick(1000);
      return id;
    };
    const other = (kind: 'remember' | 'notch'): void => {
      const id = `o${++n}`;
      l.open(id, 'typed', `words ${id}`);
      l.claim(id, kind);
      l.finish(id, 'done', { answer: 'ok' });
      tick(1000);
    };
    const oldest = turn('c1');
    const mine = Array.from({ length: 19 }, () => turn('c1'));
    // Many of another conversation, and many that were no turn: they push nothing of c1 out.
    for (let i = 0; i < 30; i++) { turn('c2'); other(i % 2 ? 'remember' : 'notch'); }
    const asking = turn('c1');
    const got = l.turnsOf('c1', 0, 20, asking).map((row) => row.id);
    expect(got).toEqual([...mine].reverse().concat(oldest));
    // At most as many as asked: the oldest is the one left out.
    expect(l.turnsOf('c1', 0, 19, asking).map((row) => row.id)).toEqual([...mine].reverse());
    // The one that asks is not among them; without it named, it is the newest.
    expect(l.turnsOf('c1', 0, 20).map((row) => row.id)[0]).toBe(asking);
    // None made before `since`: the boundary is kept.
    const first = l.get(oldest)!.createdAt;
    expect(l.turnsOf('c1', first, 50, asking).map((row) => row.id)).toContain(oldest);
    expect(l.turnsOf('c1', first + 1, 50, asking).map((row) => row.id)).not.toContain(oldest);
    expect(l.turnsOf('c3', 0, 50)).toEqual([]);
  });
});
