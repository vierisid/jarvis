/**
 * A bare "stop" (owner decision B13, 1 December 2026): it stops only the job or the line that was on the notch
 * when it was said, as one Esc on that line would, and leaves everything else running. "Pause" and Esc twice
 * still stop everything. Real inbox, surface, stage, asks and said; only the turn store and the jobs are
 * stand-ins.
 */
import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { BriefChatEvent, BriefTurnRef } from '../brief/contracts.ts';
import { attachNotchAsks, type NotchTurnDoor } from './asks.ts';
import { NotchInbox, type NotchItem } from './inbox.ts';
import { resolveIntent } from './intents.ts';
import { NotchLedger } from './ledger.ts';
import { notchPauseWords } from './pause.ts';
import type { NotchLine } from './protocol.ts';
import { NOTCH_STOP_NOTHING, attachNotchSaid, stopWord } from './said.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface, type NotchSurfacePort } from './surface.ts';

const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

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
  const surface = new NotchSurface(port, (line) => logs.push(line));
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
  const said = attachNotchSaid({ inbox, line: () => surface.current().line, skip: (item) => item.startsWith('ask:'), log: (line) => logs.push(line) });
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
  return {
    inbox, ledger, turns, logs, line, text, emergency, fromPage, asks,
    async advance(ms: number): Promise<void> {
      now += ms;
      for (const timer of [...timers].filter((t) => t.at <= now)) {
        const at = timers.indexOf(timer);
        if (at >= 0) { timers.splice(at, 1); timer.fn(); }
      }
      await settle();
    },
    async speak(words: string): Promise<void> {
      const talk = `t${++talks}`;
      asks.listen(talk);
      await settle();
      asks.released(talk);
      await settle();
      asks.words(talk, words);
      await settle();
      await this.advance(0);
      await this.advance(0);
    },
    async type(words: string): Promise<void> {
      fromPage({ type: 'open' });
      await settle();
      if (line()?.kind !== 'ask') throw new Error(`Home is not open: ${line()?.kind}`);
      fromPage({ type: 'answer', id: line()!.id, act: 'ask', text: words });
      await settle();
      await this.advance(0);
      await this.advance(0);
    },
    /** What the ledger says of the last thing said or typed. */
    did: (): string[] => ledger.recent(1)[0]?.did ?? [],
    stop: () => asks.stop(),
  };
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

describe('the word', () => {
  test('a bare "stop", with a little around it, and nothing more', () => {
    for (const words of ['stop', 'Stop.', 'stop!', 'STOP', 'stop it', 'stop that', 'stop this', 'ok stop', 'no, stop', 'stop please', 'jarvis stop', 'fermati', 'basta']) expect([words, stopWord(words)]).toEqual([words, true]);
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
    // The other job had the notch first: it goes on running out of sight once the shown one comes.
    h.inbox.add(shown.item);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.text()).toContain('shown');
    await h.speak('stop');
    expect(shown.state).toEqual({ running: false, stoppedBy: 'stop' });
    expect(other.state.running).toBe(true);
    expect(h.did()).toEqual(['Stopped the work that was on the notch.']);
    expect(h.turns).toEqual([]);
    // Nothing of what was said reaches the log, only what kind of line it was.
    expect(h.logs.filter((one) => one.includes('"stop" was said'))).toEqual(['[notch] "stop" was said over a line (work): it is stopped']);
    h.stop();
  });

  test('over a fuse: what was about to go is taken back, as with one Esc', async () => {
    const h = harness();
    const went: boolean[] = [];
    h.inbox.add({
      id: 'word', subject: 'word', class: 'person', speaks: true, urgent: true, asked: true, title: () => ['To Leo'],
      play: async (stage) => { went.push(await stage.send(['Telling Leo: running late.'], 3000)); return 'settled'; },
    });
    await settle();
    expect(h.line()).toMatchObject({ kind: 'send' });
    await h.speak('stop it');
    expect(went).toEqual([false]);
    expect(h.did()).toEqual(['Stopped: took back what was about to go.']);
    h.stop();
  });

  test('over an offer: it is turned down, as with one Esc', async () => {
    const h = harness();
    const answers: string[] = [];
    h.inbox.add({
      id: 'offer', subject: 'offer', class: 'person', speaks: true, urgent: true, asked: true, title: () => ['An offer'],
      play: async (stage) => { answers.push((await stage.offer(['Every day at 9:00, send me the news.'], 'make agent', { fold: 0 })).act); return 'settled'; },
    });
    await settle();
    await h.speak('stop that');
    expect(answers).toEqual(['no']);
    expect(h.did()).toEqual(['Stopped: turned down the line that was up.']);
    h.stop();
  });

  test('a line whose own choice is "Stop it" gets that choice, as before, and is not turned down', async () => {
    const h = harness();
    const answers: string[] = [];
    h.inbox.add({
      id: 'server', subject: 'server', class: 'person', speaks: true, urgent: true, asked: true, title: () => ['The server'],
      play: async (stage) => { const got = await stage.choose(['Your server is on.'], ['Stop it', 'Leave it on'], { fold: 0 }); answers.push(`${got.act} ${got.option ?? ''}`.trim()); return 'settled'; },
    });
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

  test('what ended as the keys went down (a walk does) is not stopped twice, and no line says there was nothing', async () => {
    const h = harness();
    const shown = job('shown');
    h.inbox.add(shown.item);
    await settle();
    // Gone between the keys and the words.
    h.asks.listen('w');
    await settle();
    h.inbox.remove('shown');
    h.asks.released('w');
    await settle();
    h.asks.words('w', 'stop');
    await h.advance(0);
    await h.advance(0);
    expect(h.did()).toEqual(['What was on the notch had ended already.']);
    expect(h.text()).not.toBe(NOTCH_STOP_NOTHING);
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
