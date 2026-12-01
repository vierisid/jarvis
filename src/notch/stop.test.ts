/**
 * A bare "stop" (owner decision B13, 1 December 2026): it stops only the job or the line that was on the notch
 * when it was said, as one Esc on that line would, and leaves everything else running. "Pause" and Esc twice
 * still stop everything. What it did is written down only once the line took it: a line that does not stop by
 * an Esc, or that had gone, is said so, and never "nothing was there" when something was.
 *
 * Real inbox, surface, stage, asks and said; the things that are stopped are small scripts like the product's
 * own (a job's work line, a fuse, a letter, an approval, a script shown with `present`).
 */
import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { BriefChatEvent, BriefTurnRef } from '../brief/contracts.ts';
import { attachNotchAsks, type NotchTurnDoor } from './asks.ts';
import { NotchInbox, type NotchItem } from './inbox.ts';
import { resolveIntent } from './intents.ts';
import { NotchLedger } from './ledger.ts';
import { NOTCH_NAME } from './name.ts';
import { notchPauseWords } from './pause.ts';
import type { NotchLine } from './protocol.ts';
import { NOTCH_SAID_KEYS_MS, NOTCH_STOP_NOTHING, attachNotchSaid, stopWord } from './said.ts';
import { NOTCH_STOP_WAIT_MS, type NotchStage } from './stage.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface, type NotchSurfacePort } from './surface.ts';

const settle = async (): Promise<void> => { for (let i = 0; i < 60; i++) await Promise.resolve(); };

function harness() {
  const logs: string[] = [];
  let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
  const port: NotchSurfacePort = {
    dispatchRPC: () => Promise.resolve({ pushed: true }),
    onEvent(listener) { onEvent = listener; },
    onSidecarDisconnected() {},
  };
  const timers: { fn: () => void; at: number }[] = [];
  let now = 0;
  const clock = {
    setTimeout: (fn: () => void, ms: number) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimeout: (handle: unknown) => { const at = timers.indexOf(handle as { fn: () => void; at: number }); if (at >= 0) timers.splice(at, 1); },
  };
  const surface = new NotchSurface(port, (line) => logs.push(line), () => now, clock);
  const db = new Database(':memory:');
  const ledger = new NotchLedger(db);
  const turns: { text: string }[] = [];
  const door: NotchTurnDoor = {
    ready: () => true,
    conversation: () => 'conv-notch',
    submit(turn) { turns.push({ text: turn.text }); },
    cancel(_ref: BriefTurnRef) {},
    onEvent(_listener: (event: BriefChatEvent) => void) { return () => {}; },
    look: () => null,
  };
  let asks!: ReturnType<typeof attachNotchAsks>;
  const inbox = new NotchInbox(surface, { clock, log: (line) => logs.push(line), home: (stage) => asks.home(stage) });
  const said = attachNotchSaid({
    inbox, line: () => surface.current().line, skip: (item) => item.startsWith('ask:'), log: (line) => logs.push(line),
    esc: (id, act) => surface.answerAsEsc(id, act),
  });
  const emergency = { state: 'normal' as 'normal' | 'paused', getState: () => emergency.state, pause: () => { emergency.state = 'paused'; } };
  const table = [...notchPauseWords(emergency, () => {}).intents(), ...said.intents()].sort((a, b) => (a.band === 'control' ? 0 : 1) - (b.band === 'control' ? 0 : 1));
  asks = attachNotchAsks(inbox, {
    ledger, turns: () => door, modelReady: () => true, heardMs: 0, log: (line) => logs.push(line),
    paused: () => emergency.state !== 'normal',
    side: (text, how) => resolveIntent(table, text, how),
    keys: () => said.keys(),
    today: () => [],
  });
  const fromPage = (message: unknown): void => onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  fromPage({ type: 'hello', v: 2 });
  const line = (): NotchLine | null => surface.current().line;
  const text = (): string => (line()?.say ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('');
  let talks = 0;
  const h = {
    inbox, ledger, turns, logs, line, text, emergency, fromPage, asks, said,
    async advance(ms: number): Promise<void> {
      now += ms;
      for (const timer of [...timers].filter((t) => t.at <= now)) {
        const at = timers.indexOf(timer);
        if (at >= 0) { timers.splice(at, 1); timer.fn(); }
      }
      await settle();
    },
    /** The keys go down over what is on the notch. */
    keys(): string {
      const talk = `t${++talks}`;
      asks.listen(talk);
      return talk;
    },
    /** The keys come up, and the words arrive. */
    async words(talk: string, words: string): Promise<void> {
      await settle();
      asks.released(talk);
      await settle();
      asks.words(talk, words);
      await settle();
      await h.advance(0);
      await h.advance(0);
    },
    async speak(words: string): Promise<void> { await h.words(h.keys(), words); },
    async type(words: string): Promise<void> {
      fromPage({ type: 'open' });
      await settle();
      if (line()?.kind !== 'ask') throw new Error(`Home is not open: ${line()?.kind}`);
      fromPage({ type: 'answer', id: line()!.id, act: 'ask', text: words });
      await settle();
      await h.advance(0);
      await h.advance(0);
    },
    /** What the ledger says of the last thing said or typed: what it was asked to do, then what came of it. */
    did: (): string[] => ledger.recent(1)[0]?.did ?? [],
    stop: () => asks.stop(),
  };
  return h;
}

/**
 * A job that runs by itself, and shows its work on the notch while it has it: like ./jobs.ts, it keeps running
 * when its line is taken off the notch, and comes back. Esc on its work line ('stop') stops it.
 */
function job(id: string) {
  const state = { running: true, stoppedBy: null as string | null };
  const item: NotchItem = {
    id, subject: id, class: 'person', speaks: true, urgent: true, asked: true,
    title: () => [`${id} at work`],
    play: async (stage) => {
      if (!state.running) return 'settled';
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: [`${id}: row ${Math.floor(Math.random() * 9)} of 9`], steps: 9, done: 2 });
      const answer = await stage.answer(line, ['stop']);
      state.running = false;
      state.stoppedBy = answer.act;
      return 'settled';
    },
  };
  return { item, state };
}

/** A thing that plays as an item, with a script of its own. */
const thing = (id: string, play: (stage: NotchStage) => Promise<'settled' | 'waits'>): NotchItem =>
  ({ id, subject: id, class: 'person', speaks: true, urgent: true, asked: true, title: () => [id], play });

describe('the word', () => {
  test('a bare "stop", with a little around it, and nothing more', () => {
    for (const words of ['stop', 'Stop.', 'stop!', 'STOP', 'stop it', 'stop that', 'stop this', 'ok stop', 'hey stop', 'no, stop', 'stop please', 'jarvis stop', `${NOTCH_NAME} stop`, `stop ${NOTCH_NAME.toLowerCase()}`, 'fermati', 'basta']) expect([words, stopWord(words)]).toEqual([words, true]);
    for (const words of ['stop sending me those emails', 'stop the music', 'stop everything', 'pause', 'stop it now and tell me why', 'stopwatch', 'don\'t stop', 'stop the timer', 'stops']) expect([words, stopWord(words)]).toEqual([words, false]);
  });
});

describe('a bare "stop" said over what is on the notch', () => {
  test('over a job at work: that job stops, as with one Esc, and another that runs keeps running', async () => {
    const h = harness();
    const other = job('other');
    const shown = job('shown');
    h.inbox.add(other.item);
    await settle();
    h.inbox.add(shown.item);
    await settle();
    expect(h.text()).toContain('shown');
    await h.speak('stop');
    expect(shown.state).toEqual({ running: false, stoppedBy: 'stop' });
    expect(other.state.running).toBe(true);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Stopped the work that was on the notch.']);
    expect(h.turns).toEqual([]);
    // Nothing of what was said reaches the log, only what kind of line it was.
    expect(h.logs.filter((one) => one.includes('"stop" was said'))).toEqual(['[notch] "stop" was said over a line (work): it took the stop']);
    h.stop();
  });

  test('over a fuse that burns (stage.fuse): taken back at once, before it runs out, and a page that says it ran out later is too late', async () => {
    const h = harness();
    const went: string[] = [];
    h.inbox.add(thing('word', async (stage) => { went.push(await stage.fuse(['Telling Leo: running late.'], 3000)); return 'settled'; }));
    await settle();
    const fuse = h.line();
    expect(fuse).toMatchObject({ kind: 'send' });
    // The fuse burns: nothing takes the notch from it, the listening neither. The words are done all the same.
    await h.speak('stop');
    expect(went).toEqual(['undo']);
    expect(h.did()).toEqual(['Asked to take back what was about to go.', 'Stopped: took back what was about to go.']);
    // The page had it still burning, and says it ran out: that is late, and nothing goes.
    h.fromPage({ type: 'answer', id: fuse!.id, act: 'done', n: 9 });
    await settle();
    expect(went).toEqual(['undo']);
    h.stop();
  });

  test('over a letter under its fuse, shown with present: taken back, nothing goes', async () => {
    const h = harness();
    const went: string[] = [];
    h.inbox.present('people-file', async (stage) => { went.push(await stage.letter(['Sending Leo the deck.'], 3000, [{ kind: 'note', say: ['deck.pdf'] }])); });
    await settle();
    expect(h.line()).toMatchObject({ kind: 'send' });
    await h.speak('stop it');
    expect(went).toEqual(['undo']);
    expect(h.did()).toEqual(['Asked to take back what was about to go.', 'Stopped: took back what was about to go.']);
    h.stop();
  });

  test('a fuse that ran out while the words were said is not claimed: "too late" is said', async () => {
    const h = harness();
    const went: string[] = [];
    h.inbox.add(thing('word', async (stage) => { went.push(await stage.fuse(['Telling Leo: running late.'], 3000)); return 'settled'; }));
    await settle();
    const fuse = h.line()!;
    const talk = h.keys();
    await settle();
    h.fromPage({ type: 'answer', id: fuse.id, act: 'done', n: 1 });
    await settle();
    expect(went).toEqual(['done']);
    await h.words(talk, 'stop');
    expect(h.did()).toEqual(['Asked to take back what was about to go.', 'Could not stop: the fuse had already ended.']);
    expect(h.text()).toBe('Too late: the fuse on "Telling Leo: running late." had already ended.');
    h.stop();
  });

  test('a page that said the fuse ran out a moment before the words: the line is still up, held, and nothing is taken back', async () => {
    const h = harness();
    const went: string[] = [];
    let sending = true;
    h.inbox.add(thing('word', async (stage) => {
      went.push(await stage.fuse(['Telling Leo: running late.'], 3000));
      // It goes out now: the line stays up, answered, while it is sent.
      await stage.wait(5000);
      sending = false;
      return 'settled';
    }));
    await settle();
    const fuse = h.line()!;
    const talk = h.keys();
    await settle();
    h.asks.released(talk);
    await settle();
    // The page says the fuse ran out, and the words arrive in the same moment: the fuse still counts as burning.
    h.fromPage({ type: 'answer', id: fuse.id, act: 'done', n: 1 });
    h.asks.words(talk, 'stop');
    await settle();
    await h.advance(0);
    expect(went).toEqual(['done']);
    expect(sending).toBe(true);
    expect(h.did()).toEqual(['Asked to take back what was about to go.', 'Could not stop: the fuse had already ended.']);
    h.stop();
  });

  test('over an offer: it is turned down, as with one Esc', async () => {
    const h = harness();
    const answers: string[] = [];
    h.inbox.add(thing('offer', async (stage) => { answers.push((await stage.offer(['Every day at 9:00, send me the news.'], 'make agent', { fold: 0 })).act); return 'settled'; }));
    await settle();
    await h.speak('stop that');
    expect(answers).toEqual(['no']);
    expect(h.did()).toEqual(['Asked to turn down the line that was up.', 'Stopped: turned down the line that was up.']);
    h.stop();
  });

  test('over an approval: it is a no, as Esc is, and nothing is approved', async () => {
    const h = harness();
    const answers: string[] = [];
    let approved = false;
    h.inbox.add(thing('approval:1', async (stage) => {
      const got = await stage.sheet(['May I run this command?'], [{ kind: 'code', text: 'rm -rf build' } as never], { yes: 'approve' });
      answers.push(got.act);
      if (got.act === 'yes') approved = true;
      return 'settled';
    }));
    await settle();
    expect(h.line()).toMatchObject({ kind: 'sheet' });
    await h.speak('stop');
    expect(answers).toEqual(['no']);
    expect(approved).toBe(false);
    expect(h.did()).toEqual(['Asked to close the sheet that was up.', 'Stopped: closed the sheet that was up.']);
    h.stop();
  });

  test('over a draft-like sheet with a send key: a no, and nothing is sent', async () => {
    const h = harness();
    const answers: string[] = [];
    let sent = false;
    h.inbox.add(thing('draft', async (stage) => {
      const got = await stage.sheet(['Reply to Leo'], [{ kind: 'paper', lines: [['Hi Leo, yes.']] }], { yes: 'send' });
      answers.push(got.act);
      if (got.act === 'yes') sent = true;
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    expect(answers).toEqual(['no']);
    expect(sent).toBe(false);
    h.stop();
  });

  test('a line whose own choice is "Stop it" gets that choice, as before, and is not turned down', async () => {
    const h = harness();
    const answers: string[] = [];
    h.inbox.add(thing('server', async (stage) => { const got = await stage.choose(['Your server is on.'], ['Stop it', 'Leave it on'], { fold: 0 }); answers.push(`${got.act} ${got.option ?? ''}`.trim()); return 'settled'; }));
    await settle();
    await h.speak('stop it');
    expect(answers).toEqual(['pick Stop it']);
    expect(h.did()).toEqual(['Picked "Stop it" on the line that was up.']);
    h.stop();
  });

  test('more than the word is an instruction: nothing is stopped', async () => {
    const h = harness();
    const shown = job('shown');
    h.inbox.add(shown.item);
    await settle();
    await h.speak('stop sending me those emails');
    expect(shown.state.running).toBe(true);
    expect(h.turns.map((one) => one.text)).toEqual(['stop sending me those emails']);
    h.stop();
  });
});

describe('a bare "stop" that does not stop: said so, never claimed', () => {
  test('work whose script never asks for an Esc: nothing is claimed while it runs, and when its line goes it is said the stop was not taken', async () => {
    const h = harness();
    let running = true;
    h.inbox.add(thing('looking', async (stage) => {
      stage.put({ id: stage.id(), kind: 'work', say: ['Looking them up in your mail...'], steps: 0, done: 0 });
      await stage.wait(30_000);
      running = false;
      stage.put({ id: stage.id(), kind: 'say', say: ['Found two of them.'], ms: 2000 });
      await stage.wait(2000);
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    // Nothing is known yet: nothing is said, nothing is claimed.
    expect(running).toBe(true);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.']);
    await h.advance(30_000);
    expect(running).toBe(false);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: its line did not take the stop.']);
    expect(h.logs.some((one) => one.includes('stopped nothing: deaf'))).toBe(true);
    h.stop();
  });

  test('a line that asks for its Esc only after waiting on something still takes the stop: there is no time limit', async () => {
    const h = harness();
    let stopped = false;
    let ready!: () => void;
    let round = 0;
    h.inbox.add(thing('slow', async (stage) => {
      round++;
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Working on it...'], steps: 0, done: 0 });
      // Brought back by the stop, it first waits on something of its own before it asks.
      if (round > 1) await new Promise<void>((resolve) => { ready = resolve; });
      await stage.answer(line, ['stop']);
      stopped = true;
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    for (let hop = 0; hop < 5; hop++) await h.advance(1000);
    expect(stopped).toBe(false);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.']);
    ready();
    await settle();
    expect(stopped).toBe(true);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Stopped the work that was on the notch.']);
    h.stop();
  });

  test('a line that neither asks nor goes is not waited on for ever: after a minute it is said not to have taken the stop', async () => {
    const h = harness();
    h.inbox.add(thing('stuck', async (stage) => {
      stage.put({ id: stage.id(), kind: 'work', say: ['Waiting on the server...'], steps: 0, done: 0 });
      await new Promise(() => {});
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    await h.advance(NOTCH_STOP_WAIT_MS - 1000);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.']);
    await h.advance(1000);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: its line did not take the stop.']);
    h.stop();
  });

  test('a thing that ends before it shows its line again: "ended before I got to it", not "did not take it"', async () => {
    const h = harness();
    let round = 0;
    h.inbox.add(thing('brief', async (stage) => {
      round++;
      if (round > 1) return 'settled';
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Working on it...'], steps: 0, done: 0 });
      await stage.answer(line, ['stop']);
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: it ended first.']);
    expect(h.text()).toBe('"Working on it..." ended before I got to it: nothing was stopped.');
    h.stop();
  });

  test('a stop whose line is taken off again by the talk keys before it asked is said to be interrupted', async () => {
    const h = harness();
    let round = 0;
    h.inbox.add(thing('slow', async (stage) => {
      round++;
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Working on it...'], steps: 0, done: 0 });
      if (round > 1) await new Promise<void>(() => {});
      await stage.answer(line, ['stop']);
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.']);
    // The keys again, over the line that was brought back: it is taken off before it asked for the stop.
    h.keys();
    await settle();
    const rows = h.ledger.recent(2);
    expect(rows[1]!.did).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: something else took the notch before it took the stop.']);
    h.stop();
  });

  test('whoever is told what came of a stop cannot break the stage: it ends, and the line still has its answer', async () => {
    const h = harness();
    const got: string[] = [];
    h.inbox.add(thing('took', async (stage) => {
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Working on it...'], steps: 0, done: 0 });
      got.push((await stage.answer(line, ['stop'])).act);
      return 'settled';
    }));
    await settle();
    const throws = (): void => { throw new Error('told badly'); };
    // Taken: the answer still arrives.
    expect(h.inbox.replay('took', 'work|*', [{ act: 'stop' }], throws)).toBe(false);
    h.inbox.remove('took');
    h.inbox.add(thing('took2', async (stage) => {
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Working on it...'], steps: 0, done: 0 });
      got.push((await stage.answer(line, ['stop'])).act);
      return 'settled';
    }));
    await settle();
    // Brought back with a stop by hand, as said.ts does, with a teller that throws.
    const talk = h.keys();
    await settle();
    h.asks.dropped(talk);
    await h.advance(0);
    expect(h.inbox.replay('took2', 'work|*', [{ act: 'stop' }], throws)).toBe(true);
    await settle();
    expect(got).toEqual(['stop']);
    // Not taken, and the stage is stopped: its stopping does not throw.
    let round = 0;
    h.inbox.add(thing('never', async (stage) => {
      round++;
      if (round > 1) await new Promise(() => {});
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Working on it...'], steps: 0, done: 0 });
      await stage.answer(line, ['stop']);
      return 'settled';
    }));
    await settle();
    const talk2 = h.keys();
    await settle();
    h.asks.dropped(talk2);
    await h.advance(0);
    expect(h.inbox.replay('never', 'work|*', [{ act: 'stop' }], throws)).toBe(true);
    await settle();
    expect(() => h.inbox.stop()).not.toThrow();
    h.stop();
  });

  test('a notch switched off while a stop waits for its line puts nothing on it on its way down', async () => {
    const h = harness();
    let round = 0;
    h.inbox.add(thing('later', async (stage) => {
      round++;
      if (round > 1) await stage.wait(10_000);
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Working on it...'], steps: 0, done: 0 });
      await stage.answer(line, ['stop']);
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    expect(h.inbox.showing()).toBe('later');
    h.inbox.stop();
    await settle();
    expect(h.line()).toBeNull();
    expect(h.inbox.showing()).toBeNull();
    h.stop();
  });

  test('work on which Esc only leaves the line (a file being sent): not written down as stopped', async () => {
    const h = harness();
    let left = false;
    h.inbox.add(thing('file', async (stage) => {
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: ['Sending Leo that one file...'], steps: 0, done: 0 });
      stage.leaves(line);
      await stage.answer(line, ['stop', 'no']);
      left = true;
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    expect(left).toBe(true);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: it only left the notch, and goes on.']);
    expect(h.text()).toBe('"Sending Leo that one file..." left the notch and goes on: it does not stop from the notch. "Pause" stops everything.');
    h.stop();
  });

  test('work shown with present: the talk keys took it off, and it is said so, never "nothing on the notch"', async () => {
    const h = harness();
    h.inbox.present('agents', async (stage) => {
      stage.put({ id: stage.id(), kind: 'work', say: ['Building it. This can take a couple of minutes.'], steps: 0, done: 0 });
      await stage.wait(120_000);
    });
    await settle();
    await h.speak('stop');
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: it left the notch when the talk keys went down, and goes on.']);
    expect(h.text()).toContain('"Building it. This can take a couple of minutes." left the notch when you spoke');
    expect(h.text()).not.toBe(NOTCH_STOP_NOTHING);
    h.stop();
  });

  test('a stop over work A is not given to a later work line B of the same thing', async () => {
    const h = harness();
    const stops: string[] = [];
    let round = 0;
    h.inbox.add(thing('two', async (stage) => {
      round++;
      // Brought back, it first says something, and then shows other work.
      if (round > 1) await stage.say(['Moving on to the next part.'], 10);
      const line = stage.id();
      stage.put({ id: line, kind: 'work', say: [round === 1 ? 'Part A' : 'Part B'], steps: 0, done: 0 });
      const got = await stage.answer(line, ['stop']);
      stops.push(`${round} ${got.act}`);
      return 'settled';
    }));
    await settle();
    await h.speak('stop');
    await h.advance(20);
    expect(stops).toEqual([]);
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: it had moved on.']);
    h.stop();
  });

  test('what ended between the keys and the words (a walk does) is said to have ended, and nothing more', async () => {
    const h = harness();
    const shown = job('shown');
    h.inbox.add(shown.item);
    await settle();
    const talk = h.keys();
    await settle();
    h.inbox.remove('shown');
    await h.words(talk, 'stop');
    expect(h.did()).toEqual(['Asked to stop the work that was on the notch.', 'Could not stop: it had ended already.']);
    expect(h.text()).toMatch(/^"shown: row \d of 9" had ended already: nothing more to stop\.$/);
    h.stop();
  });
});

describe('which line a "stop" is about', () => {
  test('typed, it is never about the line the talk keys were last pressed over, even a moment later', async () => {
    const h = harness();
    const shown = job('shown');
    h.inbox.add(shown.item);
    await settle();
    // The keys go down over the job and are let go with nothing said: the job comes back.
    const talk = h.keys();
    await settle();
    h.asks.dropped(talk);
    await h.advance(0);
    // Typed a moment later (the job's line is up, so a stand-in types into nothing: the words come as typed).
    h.asks.typed('stop');
    await h.advance(0);
    await h.advance(0);
    expect(shown.state.running).toBe(true);
    expect(h.did()).toEqual(['Nothing was on the notch to stop.']);
    h.stop();
  });

  test('spoken, only with the keys that were pressed over the line: not more than 3 s apart', () => {
    const h = harness();
    const intent = h.said.intents().find((one) => one.id === 'said.stop')!;
    const lines: NotchLine[] = [{ id: 'w', kind: 'work', say: ['Part A'], steps: 0, done: 0 }];
    // A said line made by hand: an item on the notch with a work line.
    const inbox = { showing: () => 'job', replay: () => true, onNotch: () => ({ item: 'job' }) };
    const said = attachNotchSaid({ inbox, line: () => lines[0]!, now: () => 1000, log: () => {} });
    said.keys();
    const stop = said.intents().find((one) => one.id === 'said.stop')!;
    expect(stop.match('stop', { source: 'spoken', at: 1000 + NOTCH_SAID_KEYS_MS })?.did).toBe('Asked to stop the work that was on the notch.');
    expect(stop.match('stop', { source: 'spoken', at: 1000 + NOTCH_SAID_KEYS_MS + 1 })?.did).toBe('Nothing was on the notch to stop.');
    expect(stop.match('stop', { source: 'typed', at: 1000 })?.did).toBe('Nothing was on the notch to stop.');
    expect(intent.id).toBe('said.stop');
  });

  test('once a stop is done, the line is forgotten: what is said next over it is not about it', () => {
    const replays: string[] = [];
    const offer: NotchLine = { id: 'o', kind: 'offer', say: ['Every day at 9:00, send me the news.'], yes: 'make agent' };
    const inbox = { showing: () => 'offer', replay: (id: string) => { replays.push(id); return true; }, onNotch: () => ({ item: 'offer' }) };
    const said = attachNotchSaid({ inbox, line: () => null, now: () => 1000, log: () => {} });
    let up: NotchLine | null = offer;
    const keyed = attachNotchSaid({ inbox, line: () => up, now: () => 1000, log: () => {} });
    keyed.keys();
    up = null;
    const [, answer, stop] = keyed.intents();
    const how = { source: 'spoken' as const, at: 1000 };
    stop!.match('stop', how)!.run();
    expect(replays).toEqual(['offer']);
    // "not now" would have answered the offer: after the stop it is about nothing.
    expect(answer!.match('not now', how)).toBeNull();
    expect(stop!.match('stop', how)?.did).toBe('Nothing was on the notch to stop.');
    expect(said.intents().length).toBe(3);
  });

  test('a fuse still on the notch that will not take the Esc (a page already said it ran out) is "too late", never "taken back"', () => {
    const fuse: NotchLine = { id: 'f', kind: 'send', say: ['Telling Leo: running late.'], ms: 3000 };
    const told: string[] = [];
    const asked: string[] = [];
    const said = attachNotchSaid({
      inbox: { showing: () => 'word', replay: () => true, onNotch: () => ({ item: 'word' }), add: (item) => { told.push(String(item.title()[0])); } },
      line: () => fuse, now: () => 1000, log: () => {},
      esc: (id, act) => { asked.push(`${id} ${act}`); return false; },
    });
    said.keys();
    const stop = said.intents().find((one) => one.id === 'said.stop')!;
    const came: string[] = [];
    stop.match('stop', { source: 'spoken', at: 1000 })!.run((did) => came.push(did));
    expect(asked).toEqual(['f undo']);
    expect(came).toEqual(['Could not stop: the fuse had already ended.']);
    expect(told).toEqual(['Too late: the fuse on "Telling Leo: running late." had already ended.']);
  });

  test('the Esc on the notch is given only to the very line the keys were pressed over: another line of the same kind is not touched', () => {
    const captured: NotchLine = { id: 'o1', kind: 'offer', say: ['Every day at 9:00, send me the news.'], yes: 'make agent' };
    const other: NotchLine = { id: 'o2', kind: 'offer', say: ['Every day at 9:00, send me the news.'], yes: 'make agent' };
    let up = captured;
    const escs: string[] = [];
    const replays: string[] = [];
    const said = attachNotchSaid({
      inbox: { showing: () => 'offer', replay: (id) => { replays.push(id); return true; }, onNotch: () => ({ item: 'offer' }), has: () => true, add: () => {} },
      line: () => up, now: () => 1000, log: () => {},
      esc: (id, act) => { escs.push(`${id} ${act}`); return true; },
    });
    said.keys();
    up = other;
    const stop = said.intents().find((one) => one.id === 'said.stop')!;
    stop.match('stop', { source: 'spoken', at: 1000 })!.run();
    expect(escs).toEqual([]);
    expect(replays).toEqual(['offer']);
  });

  test('a line other than a fuse that took the Esc on the notch is not said to be "taken back"', () => {
    const offer: NotchLine = { id: 'o1', kind: 'offer', say: ['Every day at 9:00, send me the news.'], yes: 'make agent' };
    const said = attachNotchSaid({
      inbox: { showing: () => 'offer', replay: () => true, onNotch: () => ({ item: 'offer' }), add: () => {} },
      line: () => offer, now: () => 1000, log: () => {},
      esc: () => true,
    });
    said.keys();
    const came: string[] = [];
    said.intents().find((one) => one.id === 'said.stop')!.match('stop', { source: 'spoken', at: 1000 })!.run((did) => came.push(did));
    expect(came).toEqual(['Gave the line on the notch the Esc.']);
  });

  test('keys refused while an instruction runs are not told the line: the one the keys before them were pressed over still counts', async () => {
    const h = harness();
    await h.type('summarise my week');
    expect(h.turns.map((one) => one.text)).toEqual(['summarise my week']);
    let told = 0;
    const keys = h.said.keys.bind(h.said);
    h.said.keys = () => { told++; keys(); };
    const refused = h.asks.listen('refused');
    await settle();
    expect(h.ledger.get(refused)?.state).toBe('refused');
    expect(told).toBe(0);
    h.stop();
  });
});

describe('a bare "stop" with nothing on the notch', () => {
  test('said at rest: one line says so, and nothing is stopped', async () => {
    const h = harness();
    await h.speak('stop');
    expect(h.did()).toEqual(['Nothing was on the notch to stop.']);
    expect(h.text()).toBe(NOTCH_STOP_NOTHING);
    expect(h.turns).toEqual([]);
    h.stop();
  });

  test('typed into Home: Home is all that is on the notch, so it says so, and stops nothing', async () => {
    const h = harness();
    await h.type('stop');
    expect(h.did()).toEqual(['Nothing was on the notch to stop.']);
    expect(h.text()).toBe(NOTCH_STOP_NOTHING);
    expect(h.turns).toEqual([]);
    h.stop();
  });

  test('"pause" still stops everything, and "stop" then is turned away like anything else', async () => {
    const h = harness();
    await h.type('pause');
    expect(h.emergency.state).toBe('paused');
    await h.speak('stop');
    expect(h.ledger.recent(1)[0]).toMatchObject({ state: 'refused' });
    h.stop();
  });
});

describe('the brain\'s own Esc on the notch (surface.answerAsEsc)', () => {
  function surfaceUp(line: NotchLine) {
    let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
    const surface = new NotchSurface({ dispatchRPC: () => Promise.resolve({ pushed: true }), onEvent(listener) { onEvent = listener; }, onSidecarDisconnected() {} }, () => {});
    onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message: { type: 'hello', v: 2 } } });
    const heard: string[] = [];
    surface.onAnswer((answer) => heard.push(`${answer.id} ${answer.act}`));
    surface.show(line);
    const page = (message: unknown): void => onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
    return { surface, heard, page };
  }
  const fuse: NotchLine = { id: 'f', kind: 'send', say: ['Telling Leo.'], ms: 3000 };

  test('only the line that is up, by its name', () => {
    const s = surfaceUp(fuse);
    expect(s.surface.answerAsEsc('g', 'undo')).toBe(false);
    expect(s.heard).toEqual([]);
    expect(s.surface.answerAsEsc('f', 'undo')).toBe(true);
    expect(s.heard).toEqual(['f undo']);
  });

  test('not a line another answer already holds: a fuse a page said ran out stays gone out', () => {
    const s = surfaceUp(fuse);
    s.page({ type: 'answer', id: 'f', act: 'done', n: 1 });
    expect(s.heard).toEqual(['f done']);
    expect(s.surface.answerAsEsc('f', 'undo')).toBe(false);
    expect(s.heard).toEqual(['f done']);
    // And once taken back, not twice.
    const t = surfaceUp(fuse);
    expect(t.surface.answerAsEsc('f', 'undo')).toBe(true);
    expect(t.surface.answerAsEsc('f', 'undo')).toBe(false);
    expect(t.heard).toEqual(['f undo']);
  });

  test('not an answer the line does not take', () => {
    const s = surfaceUp({ id: 'r', kind: 'say', say: ['Done.'], ms: 2000 });
    expect(s.surface.answerAsEsc('r', 'stop')).toBe(false);
    expect(s.heard).toEqual([]);
  });
});
