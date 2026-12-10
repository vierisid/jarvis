import { describe, expect, test } from 'bun:test';
import { NOTCH_DAY_ONE_ORDER, attachNotchDayOne, type NotchDayOne, type NotchDayOneStep } from './dayone.ts';
import { NotchSettings } from './settings.ts';
import { Database } from 'bun:sqlite';
import type { BriefChatEvent, BriefChatPayload, BriefTurnRef, BriefTurnState } from '../brief/contracts.ts';
import { NOTCH_CARRIED_UNKNOWN, NOTCH_HEARD_MS, NOTCH_HOME_WAITING, NOTCH_LAST_ANSWER_MS, NOTCH_NOT_CAUGHT, NotchFilesNotKept, answerShape, attachNotchAsks, lastAnswerAgain, ledgerDetail, ledgerWord, plainLines, rememberSentence } from './asks.ts';
import type { NotchAskFile, NotchAsksDeps, NotchRemembered, NotchTurnDoor } from './asks.ts';
import { NOTCH_HOME_BUTTON, NotchInbox } from './inbox.ts';
import type { NotchAsksFor } from './intents.ts';
import type { NotchItem, NotchItemEnd } from './inbox.ts';
import type { NotchStage } from './stage.ts';
import { NotchLedger } from './ledger.ts';
import { isUnusedStanding } from '../authority/standing.ts';
import type { NotchAnswerAct, NotchBlock, NotchLine, NotchToPage } from './protocol.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface } from './surface.ts';
import type { NotchSurfacePort } from './surface.ts';
import { pointGoOn } from './point.ts';

const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A turn store that does what it is told, turn by turn. */
function fakeDoor() {
  const listeners = new Set<(event: BriefChatEvent) => void>();
  const turns = new Map<string, { ref: BriefTurnRef; text: string; state: BriefTurnState; reply: string; error?: { code: string; message: string }; who?: string | null; real?: boolean; asksFor?: unknown; covers?: readonly string[] | null; earlier?: readonly string[] | null }>();
  let sequence = 0;
  let busy = false;
  let ready = true;
  const marks: string[] = [];
  const emit = (turnId: string, payload: BriefChatPayload): void => {
    const turn = turns.get(turnId)!;
    if (payload.kind === 'delta') turn.reply += payload.text;
    if (payload.kind === 'terminal') { turn.state = payload.state; turn.error = payload.error; }
    for (const listener of [...listeners]) listener({ ...turn.ref, eventId: `e${++sequence}`, sequence, payload });
  };
  const door: NotchTurnDoor = {
    ready: () => ready,
    conversation: () => 'conv-notch',
    submit(turn) {
      if (busy) throw Object.assign(new Error('Conversation already has an active turn'), { status: 409 });
      if (turns.has(turn.turnId)) return;
      turns.set(turn.turnId, { ref: { conversationId: turn.conversationId, turnId: turn.turnId, requestId: turn.requestId }, text: turn.text, state: 'running', reply: '',
        who: turn.standing?.origin ?? null, real: isUnusedStanding(turn.standing), asksFor: 'asksFor' in turn ? turn.asksFor : 'not given', covers: turn.standing?.covers ?? null, earlier: turn.standing?.earlier ?? null });
    },
    cancel(ref) { if (turns.get(ref.turnId)?.state === 'running') emit(ref.turnId, { kind: 'terminal', state: 'cancelled' }); },
    onEvent(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    look(ref) { const turn = turns.get(ref.turnId); return turn ? { state: turn.state, text: turn.reply, error: turn.error } : null; },
    mark(ref, text) { marks.push(`${ref.turnId}: ${text}`); },
  };
  return {
    door, turns, emit, marks,
    setBusy: (value: boolean) => { busy = value; },
    setReady: (value: boolean) => { ready = value; },
    /** The one turn that is running. */
    running: (): string => [...turns.values()].find((turn) => turn.state === 'running')!.ref.turnId,
    say: (turnId: string, text: string) => emit(turnId, { kind: 'delta', messageId: 'm', text }),
    activity: (turnId: string, summary: string, phase: 'started' | 'completed' = 'started') =>
      emit(turnId, { kind: 'activity', activity: { activityId: `a${sequence}`, phase, summary, refs: [] } }),
    end: (turnId: string, state: 'completed' | 'failed' | 'cancelled' = 'completed', error?: { code: string; message: string }) =>
      emit(turnId, { kind: 'terminal', state, ...(error ? { error } : {}) }),
    texts: (): string[] => [...turns.values()].map((turn) => turn.text),
    /** What each turn was said to ask for, as the door was told: 'not given' when it was told nothing. */
    asksFor: (): unknown[] => [...turns.values()].map((turn) => turn.asksFor),
    /** What the standing of each turn says its words cover, as the door was given it. */
    covers: (): (readonly string[] | null | undefined)[] => [...turns.values()].map((turn) => turn.covers),
    /** What the turns before each turn read, as its standing carries it. */
    earlier: (): (readonly string[] | null)[] => [...turns.values()].map((turn) => turn.earlier ?? null),
    /** Who wrote the words of each turn, as the door was told, and whether what it was told is the notch's own mint. */
    who: (): [string | null, boolean][] => [...turns.values()].map((turn) => [turn.who ?? null, turn.real === true]),
  };
}

function harness(options: { deps?: Partial<NotchAsksDeps>; db?: Database; page?: boolean } = {}) {
  const pushed: NotchToPage[] = [];
  const logs: string[] = [];
  let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
  const port: NotchSurfacePort = {
    dispatchRPC(_sidecarId, _method, params) { pushed.push((params as { message: NotchToPage }).message); return Promise.resolve({ pushed: true }); },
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
  const db = options.db ?? new Database(':memory:');
  const ledger = new NotchLedger(db);
  const door = fakeDoor();
  const opened: (string | null)[] = [];
  const raised: string[] = [];
  const withdrawn: string[] = [];
  let shakes = 0;
  let asks!: ReturnType<typeof attachNotchAsks>;
  const inbox = new NotchInbox(surface, { clock, log: (line) => logs.push(line), home: (stage) => asks.home(stage) });
  asks = attachNotchAsks(inbox, {
    ledger, turns: () => door.door, modelReady: () => true, log: (line) => logs.push(line),
    openDashboard: (sidecarId) => { opened.push(sidecarId); },
    raiseApproval: (id) => { raised.push(id); },
    withdrawApproval: (id) => { withdrawn.push(id); },
    attention: () => { shakes++; },
    today: () => [{ kind: 'note', say: ['Nothing done yet today.'] }],
    ...options.deps,
  });
  const fromPage = (message: unknown): void => onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  if (options.page !== false) fromPage({ type: 'hello', v: 2 });
  const line = (): NotchLine | null => surface.current().line;
  const text = (parts: NotchLine['say'] | undefined): string =>
    (parts ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('');
  return {
    surface, inbox, asks, ledger, door, db, pushed, logs, opened, raised, withdrawn, shakes: () => shakes, line, fromPage,
    said: (): string => text(line()?.say),
    count: (): number => surface.current().count,
    async answer(act: NotchAnswerAct, more: Record<string, unknown> = {}): Promise<void> {
      const id = line()?.id;
      if (!id) throw new Error('nothing is on the notch');
      fromPage({ type: 'answer', id, act, ...more });
      await settle();
    },
    async open(): Promise<void> { fromPage({ type: 'open' }); await settle(); },
    async advance(ms: number): Promise<void> {
      now += ms;
      for (const timer of [...timers].filter((t) => t.at <= now)) {
        const at = timers.indexOf(timer);
        if (at >= 0) { timers.splice(at, 1); timer.fn(); }
      }
      await settle();
    },
    /** Types `words` into Home and sends them. */
    async type(words: string): Promise<void> {
      fromPage({ type: 'open' });
      await settle();
      if (line()?.kind !== 'ask') throw new Error(`Home is not open: ${line()?.kind}`);
      fromPage({ type: 'answer', id: line()!.id, act: 'ask', text: words });
      await settle();
    },
    /** Speaks `words`: keys down, keys up, the words arrive, and the moment they are shown passes. */
    async speak(talkId: string, words: string): Promise<void> {
      asks.listen(talkId);
      await settle();
      asks.released(talkId);
      await settle();
      asks.words(talkId, words);
      await settle();
    },
  };
}

type H = ReturnType<typeof harness>;
const row = (h: H, at = 0) => h.ledger.recent(10)[at]!;

describe('typing in Home', () => {
  test('yes at rest opens the text field, with today under it', async () => {
    const h = harness();
    await h.open();
    expect(h.line()).toMatchObject({ kind: 'ask', placeholder: 'Ask, or tell me what to do' });
    expect(h.line()?.unasked).toBeUndefined();
  });

  // The audit of 1 December 2026: with anything waiting Home could not be opened at all. The yes keys open it now
  // whatever waits, and Home says what waits, as the prototype's does ("2 things wait for you.").
  test('with things waiting the yes keys still open Home: it has the field, and a row for what waits that goes through it', async () => {
    const h = harness();
    const waits = (id: string) => ({
      id, subject: id, class: 'rest' as const, speaks: true, title: () => [`${id} waits`],
      play: async (stage: NotchStage): Promise<NotchItemEnd> => ((await stage.offer([`${id}?`], 'yes')).act === 'yes' ? 'settled' : 'waits'),
    });
    h.inbox.hold('quiet');
    h.inbox.add(waits('a'));
    h.inbox.add(waits('b'));
    h.inbox.release('quiet');
    await settle();
    if (h.line()) await h.answer('no');
    expect(h.count()).toBe(2);
    h.fromPage({ type: 'open', by: 'keys' });
    await settle();
    expect(h.line()).toMatchObject({ kind: 'ask', placeholder: 'Ask, or tell me what to do' });
    const rows = (h.line() as { blocks?: NotchBlock[] }).blocks!.filter((block) => block.kind === 'row');
    expect(rows.find((one) => one.kind === 'row' && one.id === NOTCH_HOME_WAITING)).toEqual({ kind: 'row', id: NOTCH_HOME_WAITING, say: [{ em: '2 things' }, ' wait for you.'], go: true });
    // What is typed there is an instruction, with both things still waiting.
    await h.answer('go', { row: NOTCH_HOME_WAITING });
    // The row goes through what waits, from the first.
    expect(h.said()).toBe('a?');
    await h.answer('yes');
    expect(h.said()).toBe('b?');
    await h.answer('no');
    expect(h.said()).toBe('1 thing still waits');
    await h.answer('button', { button: NOTCH_HOME_BUTTON });
    // Home again, from the foot of the list: one thing waits now.
    expect(h.line()).toMatchObject({ kind: 'ask' });
    expect(JSON.stringify(h.line())).toContain('"1 thing"}," waits for you."');
  });

  test('with nothing waiting Home has no such row', async () => {
    const h = harness();
    await h.open();
    expect(JSON.stringify(h.line())).not.toContain(NOTCH_HOME_WAITING);
  });

  test('what is typed becomes one stored turn, and its short answer is said as one line', async () => {
    const h = harness();
    await h.type('what is two plus two?');
    expect(h.line()).toMatchObject({ kind: 'work', steps: 0 });
    expect(h.said()).toBe('On it: what is two plus two?');
    expect(h.door.texts()).toEqual(['what is two plus two?']);
    const turn = h.door.running();
    h.door.say(turn, 'It is four.');
    h.door.end(turn);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'say' });
    expect(h.said()).toBe('It is four.');
    expect(row(h)).toMatchObject({ source: 'typed', state: 'done', kind: 'turn', heard: 'what is two plus two?', answer: 'It is four.', seenAt: null });
    await h.answer('done');
    expect(h.line()).toBeNull();
    expect(row(h).seenAt).not.toBeNull();
    expect(h.count()).toBe(0);
  });

  test('the request carries the instruction\'s id, so the store can refuse it a second time', async () => {
    const h = harness();
    await h.type('hello');
    const id = row(h).id;
    expect(row(h)).toMatchObject({ turnId: `notch-${id}`, requestId: `notch-typed-${id}`, conversationId: 'conv-notch' });
  });

  test('what it does while it works is shown, and written down in order', async () => {
    const h = harness();
    await h.type('check the disk');
    const turn = h.door.running();
    h.door.say(turn, 'Looking into it now.');
    h.door.activity(turn, 'Running a command.');
    await settle();
    expect(h.said()).toBe('Running a command.');
    h.door.activity(turn, 'Running a command.', 'completed');
    h.door.say(turn, 'The disk is half full.');
    h.door.end(turn);
    await settle();
    // The acknowledgment before the work is not the answer.
    expect(h.said()).toBe('The disk is half full.');
    expect(row(h)).toMatchObject({ did: ['Running a command.'], answer: 'The disk is half full.' });
  });

  test('a long answer opens as a sheet and stays until it is closed', async () => {
    const h = harness();
    await h.type('explain it');
    const turn = h.door.running();
    h.door.say(turn, '## Three things\n\n- **First**, this.\n- Second, `that`.\n\nAnd a last paragraph that says more.');
    h.door.end(turn);
    await settle();
    const line = h.line();
    expect(line).toMatchObject({ kind: 'sheet' });
    expect(h.said()).toBe('You asked: explain it');
    const paper = line?.kind === 'sheet' ? line.blocks.find((block) => block.kind === 'paper') : null;
    expect(paper?.kind === 'paper' ? paper.lines.map((parts) => parts.join('')) : []).toEqual(
      ['Three things', '• First, this.', '• Second, that.', 'And a last paragraph that says more.']);
    await h.advance(60_000);
    expect(h.line()?.kind).toBe('sheet');
    expect(row(h).seenAt).toBeNull();
    await h.answer('button', { button: 'dashboard' });
    expect(h.opened).toEqual(['pc']);
    expect(h.line()?.kind).toBe('sheet');
    await h.answer('no');
    expect(row(h).seenAt).not.toBeNull();
  });

  test('Esc while it works stops the turn, and says so', async () => {
    const h = harness();
    await h.type('do something long');
    await h.answer('stop');
    expect(h.said()).toBe('Stopped. What was already done stays done.');
    expect(row(h).state).toBe('stopped');
    expect([...h.door.turns.values()][0]!.state).toBe('cancelled');
  });

  test('a turn that fails says why in one line', async () => {
    const h = harness();
    await h.type('do it');
    h.door.end(h.door.running(), 'failed', { code: 'provider', message: 'This response could not finish. You can send a new message to try again.' });
    await settle();
    expect(h.line()).toMatchObject({ kind: 'say', mark: 'fail' });
    expect(h.said()).toContain('could not finish');
    expect(row(h)).toMatchObject({ state: 'failed' });
  });

  test('with no model set up nothing is started, and yes opens the dashboard', async () => {
    const h = harness({ deps: { modelReady: () => false } });
    await h.type('hello');
    expect(h.line()?.kind).toBe('offer');
    expect(h.said()).toContain('No model is set up yet');
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'refused', note: 'no_model' });
    await h.answer('yes');
    expect(h.opened).toEqual(['pc']);
  });

  test('while one thing runs a second is not started, and says what is still running', async () => {
    const h = harness();
    await h.type('first thing');
    h.asks.typed('second thing');
    await settle();
    expect(h.said()).toBe('I am still on the last thing: first thing');
    expect(h.door.texts()).toEqual(['first thing']);
    expect(row(h)).toMatchObject({ heard: 'second thing', state: 'refused' });
    // The first one gets the notch back, and is still running.
    await h.answer('done');
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.said()).toBe('On it: first thing');
  });

  test('a conversation the dashboard is using refuses the turn, and it is written down as failed', async () => {
    const h = harness();
    h.door.setBusy(true);
    await h.type('hello');
    expect(h.said()).toContain('busy with something sent from the dashboard');
    expect(row(h)).toMatchObject({ state: 'failed' });
  });

  test('while everything is stopped nothing is started', async () => {
    const h = harness({ deps: { paused: () => true } });
    h.asks.typed('do it');
    await settle();
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'refused', note: 'Everything is stopped. Wake me first.' });
  });
});

// The prototype: 'I heard "send the notes to Ana". Is that Anna Rossi?'
describe('a name that may have been misheard is read back before anything runs', () => {
  const people = () => [{ name: 'Anna Rossi' }, { name: 'Leo Bianchi' }, { name: 'Leo Conti' }];
  const part = (h: H): { word: { value: string; options: string[]; free?: boolean } } =>
    (h.line()!.say.find((one) => typeof one !== 'string' && 'word' in one) as { word: { value: string; options: string[]; free?: boolean } });
  const heard = (h: H): string => (h.line()?.say ?? []).map((one) => (typeof one === 'string' ? one : 'word' in one ? `[${one.word.value}]` : 'em' in one ? one.em : '')).join('');

  test('it asks who was meant, with the likeliest as a word that can be changed, and nothing has run', async () => {
    const h = harness({ deps: { people } });
    await h.speak('t1', 'Send the notes to Ana.');
    await h.advance(NOTCH_HEARD_MS);
    expect(heard(h)).toBe('I heard "Send the notes to Ana.". Is that [Anna Rossi]?');
    expect(h.line()).toMatchObject({ kind: 'offer', yes: 'yes', mood: 'confused', fold: 0 });
    expect(part(h).word).toMatchObject({ options: ['Anna Rossi'], free: true });
    expect(h.door.texts()).toEqual([]);
    // It shrugs.
    expect(h.pushed.some((message) => message.type === 'effect' && message.gesture === 'shrug')).toBe(true);
    // And no name is in a log.
    for (const entry of h.logs) { expect(entry).not.toContain('Anna'); expect(entry).not.toContain('Ana'); }
  });

  test('yes runs it with the name put right, and what was heard stays as it was heard', async () => {
    const h = harness({ deps: { people } });
    await h.speak('t1', 'Send the notes to Ana.');
    await h.advance(NOTCH_HEARD_MS);
    await h.answer('yes');
    expect(h.door.texts()).toEqual(['Send the notes to Anna Rossi.']);
    expect(h.said()).toBe('On it: Send the notes to Anna Rossi.');
    expect(row(h)).toMatchObject({ source: 'spoken', heard: 'Send the notes to Ana.', understood: 'Send the notes to Anna Rossi.', state: 'running' });
  });

  test('another of them can be picked, or a name typed, and that is who it runs with', async () => {
    const h = harness({ deps: { people } });
    await h.speak('t1', 'Tell Lea I am late');
    await h.advance(NOTCH_HEARD_MS);
    expect(heard(h)).toBe('I heard "Tell Lea I am late". Is that [Leo Bianchi]?');
    expect(part(h).word.options).toEqual(['Leo Bianchi', 'Leo Conti']);
    await h.answer('word', { word: 'who', value: 'Leo Conti' });
    expect(heard(h)).toBe('I heard "Tell Lea I am late". Is that [Leo Conti]?');
    await h.answer('yes');
    expect(h.door.texts()).toEqual(['Tell Leo Conti I am late']);

    const typed = harness({ deps: { people } });
    await typed.speak('t1', 'Tell Lea I am late');
    await typed.advance(NOTCH_HEARD_MS);
    await typed.answer('word', { word: 'who', value: '  Lea  Moretti ' });
    await typed.answer('yes');
    expect(typed.door.texts()).toEqual(['Tell Lea Moretti I am late']);
  });

  test('Esc turns it away: nothing runs, then or later', async () => {
    const h = harness({ deps: { people } });
    await h.speak('t1', 'Send the notes to Ana.');
    await h.advance(NOTCH_HEARD_MS);
    await h.answer('no');
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'dismissed' });
    await h.advance(60_000);
    expect(h.door.texts()).toEqual([]);
  });

  test('a name that is sure, or is nobody\'s, is not asked about', async () => {
    for (const words of ['Send the notes to Anna.', 'Send the notes to Giulia.', 'What is two plus two?']) {
      const h = harness({ deps: { people } });
      await h.speak('t1', words);
      await h.advance(NOTCH_HEARD_MS);
      expect(h.door.texts()).toEqual([words]);
    }
  });

  test('typed words are the person\'s own letters, and are not asked about', async () => {
    const h = harness({ deps: { people } });
    await h.type('Send the notes to Ana.');
    expect(h.door.texts()).toEqual(['Send the notes to Ana.']);
  });

  test('something urgent taking the notch while it asks is not a yes: it is asked again', async () => {
    const h = harness({ deps: { people } });
    await h.speak('t1', 'Send the notes to Ana.');
    await h.advance(NOTCH_HEARD_MS);
    h.inbox.add({ id: 'urgent', subject: 'urgent', class: 'person', speaks: true, urgent: true, title: () => ['Now'], play: async (stage) => { await stage.offer(['Now?'], 'ok'); return 'settled'; } });
    await settle();
    expect(h.said()).toBe('Now?');
    expect(h.door.texts()).toEqual([]);
    await h.answer('no');
    await h.advance(NOTCH_HEARD_MS);
    expect(heard(h)).toBe('I heard "Send the notes to Ana.". Is that [Anna Rossi]?');
    expect(h.door.texts()).toEqual([]);
  });

  test('words the notch acts on itself find who is meant in their own way, and a memory is read back whole', async () => {
    const side = harness({ deps: { people, side: (text) => (text.startsWith('Tell me when') ? { did: 'Keep an eye.', run: () => {} } : null) } });
    await side.speak('t1', 'Tell me when Ana replies');
    await side.advance(NOTCH_HEARD_MS);
    expect(row(side)).toMatchObject({ state: 'done', answer: 'Keep an eye.' });
    const memory = harness({ deps: { people, remember: async (_what, _heard, _id, confirm) => { const yes = confirm ? await confirm('Ana prefers calls.') : true; return yes ? { ok: true, understood: 'Ana prefers calls.', said: 'Remembered.' } : { ok: false, why: 'Not saved.' }; } } });
    await memory.speak('t1', 'Remember that Ana prefers calls');
    await memory.advance(NOTCH_HEARD_MS);
    expect(memory.said()).toBe('Remember: Ana prefers calls.?');
  });

  test('a name that is exactly somebody of the organisation is not read back as somebody it is close to', async () => {
    // "Ana" is close to Anna Rossi, whom the owner writes with. Without an Ana in the organisation it is read back.
    const asked: string[] = [];
    const read = (text: string) => { asked.push(text); return Promise.resolve({ hit: { did: 'Ask Ana for a file.', run: () => {} }, asksFor: null, how: 'read' as const, ms: 0 }); };
    const without = harness({ deps: { people, read } });
    await without.speak('t1', 'I need the notes from Ana');
    await without.advance(NOTCH_HEARD_MS);
    expect(heard(without)).toBe('I heard "I need the notes from Ana". Is that [Anna Rossi]?');
    // With one, that is who was named: nothing is asked, and the words are read as they were heard.
    asked.length = 0;
    const h = harness({ deps: { people, here: () => [{ name: 'Ana' }], read } });
    await h.speak('t1', 'I need the notes from Ana');
    await h.advance(NOTCH_HEARD_MS);
    expect(asked).toEqual(['I need the notes from Ana']);
    expect(row(h)).toMatchObject({ state: 'done', kind: 'notch', did: ['Ask Ana for a file.'] });
    // Two people the owner writes with who both have that very name are still asked about.
    const two = harness({ deps: { people: () => [{ name: 'Ana Costa' }, { name: 'Ana Lima' }], here: () => [{ name: 'Ana' }], read } });
    await two.speak('t1', 'I need the notes from Ana');
    await two.advance(NOTCH_HEARD_MS);
    expect(two.line()).toMatchObject({ kind: 'offer' });
    // And a list of the organisation that cannot be had changes nothing.
    const broken = harness({ deps: { people, here: () => { throw new Error('closed'); }, read } });
    await broken.speak('t1', 'I need the notes from Ana');
    await broken.advance(NOTCH_HEARD_MS);
    expect(heard(broken)).toBe('I heard "I need the notes from Ana". Is that [Anna Rossi]?');
  });

  test('with nobody known, or no way to know, nothing is read back', async () => {
    for (const deps of [{}, { people: () => [] }, { people: () => { throw new Error('the mail store is closed'); } }] as Partial<NotchAsksDeps>[]) {
      const h = harness({ deps });
      await h.speak('t1', 'Send the notes to Ana.');
      await h.advance(NOTCH_HEARD_MS);
      expect(h.door.texts()).toEqual(['Send the notes to Ana.']);
    }
  });
});

// The owner, 18 November 2026: on a call he had not had listened to, nothing else on the notch could be reached.
describe('Home on a call', () => {
  const ROW = { kind: 'row' as const, id: 'call', lead: 'Call', say: ['You are on a call. Listen and write it down'], go: true };

  test('says that a call is on, first of all, and its row starts the listening', async () => {
    const opened: number[] = [];
    const h = harness({ deps: { call: { row: () => ROW, open: async (stage) => { opened.push(1); await stage.say(['Listening. I hold everything else until you are done.'], 3200); } } } });
    await h.open();
    const shown = h.line();
    expect(shown?.kind === 'ask' ? shown.blocks?.[0] : null).toEqual(ROW);
    await h.answer('go', { row: 'call' });
    expect(opened).toHaveLength(1);
    expect(h.said()).toBe('Listening. I hold everything else until you are done.');
    // Its words end it: Home does not come back over them.
    await h.answer('done');
    expect(h.line()).toBeNull();
  });

  test('with no call there is no such row, and a row that cannot be read is no row', async () => {
    for (const row of [() => null, () => { throw new Error('the call is gone'); }]) {
      const h = harness({ deps: { call: { row, open: async () => {} } } });
      await h.open();
      const shown = h.line();
      expect(shown?.kind === 'ask' ? (shown.blocks ?? []).some((block) => block.kind === 'row' && block.id === 'call') : true).toBe(false);
    }
  });

  test('what is typed or said there that the notch acts on itself is opened, though the call holds what comes by itself', async () => {
    const h = harness({ deps: { side: (text) => (text === 'settings' ? { did: 'Open the settings.', run: () => { h.inbox.present('settings', async (stage) => { await stage.say(['Settings'], 2000); }); } } : null) } });
    h.inbox.hold('call', { own: true });
    await h.type('settings');
    await h.advance(0);
    expect(h.said()).toBe('Settings');
    await h.answer('done');
    // Said with the talk keys, the same.
    await h.speak('t1', 'settings');
    await h.advance(NOTCH_HEARD_MS);
    expect(h.said()).toBe('Settings');
  });
});

describe('Undo on a row of today, in Home', () => {
  const rows = [{ kind: 'row' as const, id: 'chase:c1', lead: '10:00', say: ["Getting Sam's answer by Friday"], buttons: [{ id: 'undo', label: 'Undo', quiet: true }] }];

  test('takes the thing back, says so in a line, and Home is back as it stands now', async () => {
    const undone: string[] = [];
    let today = rows;
    const h = harness({ deps: { today: () => today, undoRow: (row) => { undone.push(row); today = []; return ['Stopped. I will not write to Sam again. What I sent stays sent.']; } } });
    await h.open();
    await h.answer('button', { button: 'undo', row: 'chase:c1' });
    expect(undone).toEqual(['chase:c1']);
    expect(h.said()).toBe('Stopped. I will not write to Sam again. What I sent stays sent.');
    await h.answer('done');
    expect(h.line()).toMatchObject({ kind: 'ask' });
    const shown = h.line();
    expect(shown?.kind === 'ask' ? (shown.blocks ?? []).some((block) => block.kind === 'row' && block.id === 'chase:c1') : true).toBe(false);
  });

  test('a row that stands for nothing that can be taken back says nothing, and a paste goes its own way', async () => {
    const undone: string[] = [];
    const jobs: string[] = [];
    const h = harness({ deps: { today: () => rows, undoRow: (row) => { undone.push(row); return null; }, undoJob: (id) => { jobs.push(id); } } });
    await h.open();
    await h.answer('button', { button: 'undo', row: 'chase:c1' });
    expect(undone).toEqual(['chase:c1']);
    expect(h.line()).toMatchObject({ kind: 'ask' });
    await h.answer('button', { button: 'undo', row: 'job:j7' });
    expect(jobs).toEqual(['j7']);
    expect(undone).toEqual(['chase:c1']);
  });
});

describe('an offer of the notch that was taken with a yes', () => {
  const SAID = 'Leo asked for the October revenue. Reply to him here with the number.';

  test('runs as one turn with exactly the words that were on the notch, and is kept as what it was', async () => {
    const h = harness();
    const id = h.asks.offered(SAID);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.door.texts()).toEqual([SAID]);
    expect(row(h)).toMatchObject({ id, source: 'offered', state: 'running', kind: 'turn', heard: SAID, turnId: `notch-${id}`, requestId: `notch-offered-${id}` });
    const turn = h.door.running();
    h.door.say(turn, 'I replied to Leo.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('I replied to Leo.');
    expect(row(h)).toMatchObject({ source: 'offered', state: 'done', answer: 'I replied to Leo.' });
    // In the list of what was asked it is an offer, not something typed or said.
    expect(ledgerDetail(row(h))[0]).toMatchObject({ lead: 'Offered', say: [SAID] });
    await h.answer('done');
    await h.open();
    await h.answer('button', { button: 'asked' });
    await h.answer('go', { row: id });
    expect(h.said()).toBe('You said yes to');
  });

  test('it is not shown as heard first: the person read it a moment ago', async () => {
    const h = harness();
    h.asks.offered(SAID);
    await settle();
    expect(h.said()).toBe(`On it: ${SAID}`);
  });

  test('while one thing runs it is not started, and while everything is stopped neither', async () => {
    const h = harness();
    await h.type('first thing');
    h.asks.offered(SAID);
    await settle();
    expect(h.said()).toBe('I am still on the last thing: first thing');
    expect(h.door.texts()).toEqual(['first thing']);
    expect(row(h)).toMatchObject({ source: 'offered', state: 'refused' });

    const stopped = harness({ deps: { paused: () => true } });
    stopped.asks.offered(SAID);
    await settle();
    expect(stopped.door.texts()).toEqual([]);
    expect(row(stopped)).toMatchObject({ source: 'offered', state: 'refused', note: 'Everything is stopped. Wake me first.' });
  });

  test('after a restart it is still an offer in the list', async () => {
    const db = new Database(':memory:');
    const h = harness({ db });
    h.asks.offered(SAID);
    await settle();
    h.door.end(h.door.running());
    await settle();
    const again = harness({ db });
    expect(again.ledger.recent(1)[0]).toMatchObject({ source: 'offered', heard: SAID });
  });
});

describe('speaking', () => {
  test('the words are shown as heard, stay a moment, and then run as the same kind of turn', async () => {
    const h = harness();
    h.asks.listen('t1');
    await settle();
    expect(h.line()).toMatchObject({ kind: 'listen', heard: '' });
    // The person started it: no dead time on its first line.
    expect(h.line()?.unasked).toBeUndefined();
    h.asks.released('t1');
    await settle();
    expect(row(h).state).toBe('transcribing');
    // The keys are up: the line no longer asks to let go.
    expect(h.line()).toMatchObject({ kind: 'listen', over: true });
    h.asks.words('t1', 'what is two plus two');
    await settle();
    expect(h.line()).toMatchObject({ kind: 'listen', heard: 'what is two plus two' });
    expect(h.door.texts()).toEqual([]);
    await h.advance(900);
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.door.texts()).toEqual(['what is two plus two']);
    expect(row(h)).toMatchObject({ source: 'spoken', state: 'running', requestId: `notch-spoken-${row(h).id}` });
  });

  test('said and typed, the same words make the same turn', async () => {
    const said = harness(), typed = harness();
    await said.speak('t1', 'send Leo the numbers');
    await said.advance(900);
    await typed.type('send Leo the numbers');
    expect(said.door.texts()).toEqual(typed.door.texts());
    expect(said.said()).toBe(typed.said());
  });

  test('silence and too little say the same sentence, and nothing runs', async () => {
    for (const why of ['silence', 'too_little'] as const) {
      const h = harness();
      h.asks.listen('t1');
      await settle();
      h.asks.nothing('t1', why);
      await settle();
      expect(h.said()).toBe(NOTCH_NOT_CAUGHT);
      expect(h.door.texts()).toEqual([]);
      expect(row(h)).toMatchObject({ state: 'missed', note: why });
    }
  });

  test('with no speech-to-text set up it says so after the same sentence', async () => {
    const h = harness();
    h.asks.listen('t1');
    await settle();
    h.asks.nothing('t1', 'no_stt');
    await settle();
    expect(h.said()).toBe(`${NOTCH_NOT_CAUGHT} Speech-to-text is not set up yet: add a key in the dashboard.`);
  });

  test('Esc while the words are shown turns them away: they never run', async () => {
    const h = harness();
    await h.speak('t1', 'delete everything');
    await h.answer('no');
    expect(h.line()).toBeNull();
    await h.advance(5000);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'dismissed', heard: 'delete everything' });
  });

  test('Esc while still listening turns the recording away, and its words arriving later are dropped', async () => {
    const h = harness();
    h.asks.listen('t1');
    await settle();
    await h.answer('no');
    // The keys come up after the Esc: there is nothing left to transcribe for.
    expect(h.asks.released('t1')).toBe(false);
    h.asks.words('t1', 'delete everything');
    await h.advance(5000);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'dismissed', heard: '' });
    expect(h.line()).toBeNull();
  });

  test('pressed three times fast: only the last recording can run', async () => {
    const h = harness();
    h.asks.listen('t1');
    h.asks.released('t1');
    h.asks.listen('t2');
    h.asks.released('t2');
    h.asks.listen('t3');
    await settle();
    // The first two come back from transcription late.
    h.asks.words('t1', 'one');
    h.asks.words('t2', 'two');
    h.asks.released('t3');
    h.asks.words('t3', 'three');
    await settle();
    await h.advance(900);
    expect(h.door.texts()).toEqual(['three']);
    expect(h.ledger.recent(10).map((entry) => entry.state)).toEqual(['running', 'dismissed', 'dismissed']);
  });

  test('a recording thrown away where it was made leaves the notch', async () => {
    const h = harness();
    h.asks.listen('t1');
    await settle();
    h.asks.dropped('t1');
    await settle();
    expect(h.line()).toBeNull();
    expect(row(h).state).toBe('dismissed');
  });

  test('talking takes the notch from a line that was on it, which goes back to the count', async () => {
    const h = harness();
    const waiting: NotchItem = {
      id: 'x', subject: 'x', class: 'rest', speaks: true, title: () => ['x waits'],
      play: async (stage) => ((await stage.offer(['x?'], 'yes')).act === 'yes' ? 'settled' : 'waits'),
    };
    h.inbox.add(waiting);
    await settle();
    h.asks.listen('t1');
    await settle();
    expect(h.line()?.kind).toBe('listen');
    expect(h.count()).toBe(1);
  });
});

describe('"Remember that"', () => {
  const remembered = (result: NotchRemembered) => {
    const calls: string[][] = [];
    return { calls, remember: async (what: string, sentence: string) => { calls.push([what, sentence]); return result; } };
  };

  test('is written to memory and read back, and no turn is started', async () => {
    const memory = remembered({ ok: true, said: 'Remembered: Anna prefers calls.', understood: 'Anna · prefers · calls' });
    const h = harness({ deps: { remember: memory.remember } });
    await h.type('Remember that Anna prefers calls.');
    await settle();
    expect(memory.calls).toEqual([['Anna prefers calls', 'Remember that Anna prefers calls.']]);
    expect(h.door.texts()).toEqual([]);
    expect(h.said()).toBe('Remembered: Anna prefers calls.');
    expect(row(h)).toMatchObject({ state: 'done', kind: 'remember', understood: 'Anna · prefers · calls', did: ['Wrote it to memory.'] });
  });

  test('spoken, it goes the same way', async () => {
    const memory = remembered({ ok: true, said: 'Remembered: Anna prefers calls.', understood: 'Anna · prefers · calls' });
    const h = harness({ deps: { remember: memory.remember } });
    await h.speak('t1', 'remember that Anna prefers calls');
    await h.advance(900);
    expect(memory.calls).toHaveLength(1);
    expect(h.said()).toBe('Remembered: Anna prefers calls.');
  });

  test('one that cannot be written says so, and is not left as done', async () => {
    const memory = remembered({ ok: false, why: 'I could not work out what to remember. Nothing was saved.' });
    const h = harness({ deps: { remember: memory.remember } });
    // (It read "Remember that thing." until the review of 7 December 2026: one word is no fact since then.)
    await h.type('Remember that Anna prefers calls.');
    await settle();
    expect(h.said()).toBe('I could not work out what to remember. Nothing was saved.');
    expect(row(h)).toMatchObject({ state: 'failed' });
  });

  test('only a plain fact is taken as one', () => {
    expect(rememberSentence('Remember that Anna prefers calls.')).toBe('Anna prefers calls');
    expect(rememberSentence('  please remember Anna prefers calls  ')).toBe('Anna prefers calls');
    expect(rememberSentence('Remember to call Anna')).toBeNull();
    expect(rememberSentence('Do you remember that call?')).toBeNull();
    expect(rememberSentence('Remember that?')).toBeNull();
    expect(rememberSentence('What do you remember about Anna')).toBeNull();
    // Said as people say it (the audit of 1 December 2026: only "remember that" and "please remember that" were this).
    for (const said of ['can you remember that Anna prefers calls', 'could you please remember that Anna prefers calls', 'Pillow, remember that Anna prefers calls', 'hey remember Anna prefers calls',
      'I want you to remember that Anna prefers calls', 'note that Anna prefers calls', 'keep in mind that Anna prefers calls', "don't forget that Anna prefers calls", 'make a note that Anna prefers calls',
      'Anna prefers calls, remember that']) expect([said, rememberSentence(said)]).toEqual([said, 'Anna prefers calls']);
    // What asks, or is a thing to do, is still no fact to keep.
    for (const said of ['can you remember where I put the keys', 'do you remember what Anna said', 'note the time', "don't forget to send it", 'can you remember to call Anna', 'keep in mind what I said',
      'save that Anna prefers calls']) expect([said, rememberSentence(said)]).toEqual([said, null]);
    // The review of 7 December 2026 (C7): "note that down" kept the fact "down", "remember that" the fact "that",
    // and "remember that file I sent you" the fact "file I sent you". A fact is more than one word, and "that file"
    // with who did something with it points at a thing. "dont forget that" with no apostrophe was missed.
    for (const said of ['note that down', 'remember that', 'remember this', 'remember that one', 'remember Leo', 'remember that file I sent you', 'Remember that place we went',
      'remember that thing you told me', 'note that']) expect([said, rememberSentence(said)]).toEqual([said, null]);
    for (const [said, fact] of [
      ['dont forget that Leo likes tea', 'Leo likes tea'], ['do not forget that Leo likes tea', 'Leo likes tea'],
      ['remember that the file I sent you is the final one', 'the file I sent you is the final one'], ['remember that Leo you know is in Rome', 'Leo you know is in Rome'],
      // A habit or a rule of the owner's is a fact, though a word for a thing and a pronoun begin it (review of phase 2).
      ['remember that sometimes I work from home', 'sometimes I work from home'], ['remember that usually we meet on Mondays', 'usually we meet on Mondays'],
      ['remember that here we use British spelling', 'here we use British spelling'], ['remember that clients you onboard need a contract', 'clients you onboard need a contract'],
      // A word that points back begins a fact here, and the polite tail is not kept (review of phase 3).
      ['remember that this laptop is the work one', 'this laptop is the work one'], ['remember that one of my clients is Acme', 'one of my clients is Acme'],
      ['remember that that restaurant is closed on Sundays', 'that restaurant is closed on Sundays'], ['remember that it is cold in the office so bring a sweater', 'it is cold in the office so bring a sweater'],
      ['remember that Leo likes tea please', 'Leo likes tea'], ['remember that Leo likes tea, thanks', 'Leo likes tea'], ['remember that Anna calls for me', 'Anna calls for me'],
      ['remember that Leo likes tea. Thanks', 'Leo likes tea'],
      // "Down" is the particle of "note that down", not the first word of a fact (independent review of the branch).
      ['remember that down the street there is a pharmacy', 'down the street there is a pharmacy'],
      ['remember that down-to-earth clients pay on time', 'down-to-earth clients pay on time'], ['remember that down-payment is 5000 euros', 'down-payment is 5000 euros'], ['remember that my favourite word is thanks', 'my favourite word is thanks'], ['remember that I say thank you', 'I say thank you'],
    ] as const) expect([said, rememberSentence(said)]).toEqual([said, fact]);
    // The polite tail is no part of the fact, and what points back is none (review of phase 2).
    // "Down" with filler after it is still the particle (review of the independent review's fixes).
    for (const said of ['note that down for later', 'note that down for me', 'note that down too', 'note that down as well', 'note that down now', 'note that down quickly',
      'note that down somewhere', 'note that down in my notes', 'remember that down for later', 'note that down - the code is 4411']) expect([said, rememberSentence(said)]).toEqual([said, null]);
    for (const said of ['remember this one', 'remember this one please', 'remember that this one, please', 'remember that one too', 'remember that it too', 'remember that it as well',
      'remember that this one here', 'remember that this one for me', 'remember this one for me please', 'remember that this one for later', 'remember that him for later', 'remember that for me',
      'remember that, for me', 'remember that, please, Leo likes tea', 'remember that, for later, Leo likes tea',
      'remember Leo please', 'remember Leo, thanks', 'note that down please', 'remember that, thanks', 'remember that for later', 'remember that one for me', 'note that down: Leo likes tea', 'remember that guy you met yesterday']) {
      expect([said, rememberSentence(said)]).toEqual([said, null]);
    }
  });
});

// The hardening audit, 17 November 2026: a ten-minute job ended after the
// person had left, said so for a few seconds to an empty chair, and was
// marked seen. On their return nothing said it had finished.
describe('an answer that comes while nobody is there', () => {
  test('is kept, and said once more when their hands are on again', async () => {
    let still = 0;
    const h = harness({ deps: { stillFor: () => still } });
    await h.type('tidy the downloads folder');
    const turn = h.door.running();
    // They leave. Five minutes later it is done.
    still = 5 * 60_000;
    h.door.say(turn, 'Tidied: 41 files in 6 folders.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('Tidied: 41 files in 6 folders.');
    // The line has its time and goes, with the hands still off.
    still += 8000;
    await h.answer('done');
    expect(h.line()).toBeNull();
    // Not seen: it is in the count, and the ledger still holds it as unseen.
    expect(h.count()).toBe(1);
    expect(h.ledger.unseen()).toHaveLength(1);
    // Their hands are on again: it is said again, for them.
    still = 0;
    h.asks.handsOn();
    await settle();
    expect(h.said()).toBe('Tidied: 41 files in 6 folders.');
    await h.answer('done');
    expect(h.ledger.unseen()).toEqual([]);
    expect(h.count()).toBe(0);
    // And only once: hands on again later says nothing more.
    h.asks.handsOn();
    await settle();
    expect(h.line()).toBeNull();
  });

  test('with their hands on, or still only for a moment, an answer is seen as ever', async () => {
    let still = 20_000;
    const h = harness({ deps: { stillFor: () => still } });
    await h.type('what is two plus two?');
    const turn = h.door.running();
    h.door.say(turn, 'It is four.');
    h.door.end(turn);
    await settle();
    still += 4000;
    await h.answer('done');
    expect(h.ledger.unseen()).toEqual([]);
    expect(h.count()).toBe(0);
  });
});

describe('an approval the turn asks for', () => {
  // The hardening audit, 17 November 2026: an approval an instruction waits on
  // could become unreachable. Something urgent took the notch for a moment,
  // and the notch went back to the work line: "Waiting for your yes." with
  // nothing to say yes to.
  test('has the notch back after something urgent took it for a moment', async () => {
    const h = harness();
    await h.type('run the command');
    const turn = h.door.running();
    h.door.emit(turn, { kind: 'approval', approvalId: 'ap1', status: 'pending' });
    await settle();
    // What raising does: the approval's item takes the notch, urgent, and it is one that comes back.
    h.inbox.add({
      id: 'approval:ap1', subject: 'approval:ap1', class: 'clock', speaks: true, urgent: true, returns: true, title: () => ['ap1'],
      play: async (stage) => { await stage.offer(['Run it?'], 'approve'); return 'settled'; },
    });
    await settle();
    expect(h.said()).toBe('Run it?');
    // Something urgent: a line that says itself and goes.
    h.inbox.add({
      id: 'urgent', subject: 'urgent', class: 'person', speaks: true, urgent: true, once: true, title: () => ['A meeting'],
      play: async (stage) => { await stage.say(['Your call starts in two minutes.'], 1500); return 'settled'; },
    });
    await settle();
    expect(h.said()).toBe('Your call starts in two minutes.');
    await h.answer('done');
    // The approval again, and not the work line that only says it waits.
    expect(h.said()).toBe('Run it?');
  });

  test('is brought up again when the work line comes back alone and still waits for it', async () => {
    const h = harness();
    await h.type('run the command');
    const turn = h.door.running();
    h.door.emit(turn, { kind: 'approval', approvalId: 'ap1', status: 'pending' });
    await settle();
    expect(h.raised).toEqual(['ap1']);
    expect(h.said()).toBe('Waiting for your yes.');
    // Something urgent takes the notch from the work line, and hands it back.
    h.inbox.add({
      id: 'urgent', subject: 'urgent', class: 'person', speaks: true, urgent: true, once: true, title: () => ['A meeting'],
      play: async (stage) => { await stage.say(['Your call starts in two minutes.'], 1500); return 'settled'; },
    });
    await settle();
    await h.answer('done');
    expect(h.said()).toBe('Waiting for your yes.');
    // Right after the first raising it is not pushed again.
    expect(h.raised).toEqual(['ap1']);
  });

  test('is raised to the notch at once, and the work gets the notch back after it', async () => {
    const h = harness();
    await h.type('run the command');
    const turn = h.door.running();
    h.door.emit(turn, { kind: 'approval', approvalId: 'ap1', status: 'pending' });
    await settle();
    expect(h.raised).toEqual(['ap1']);
    expect(h.asks.mine('ap1')).toBe(true);
    expect(h.said()).toBe('Waiting for your yes.');
    // What raising does: the approval's item takes the notch, as urgent.
    let yes = 0;
    h.inbox.add({
      id: 'approval:ap1', subject: 'approval:ap1', class: 'clock', speaks: true, urgent: true, title: () => ['ap1'],
      play: async (stage) => { if ((await stage.offer(['Run it?'], 'approve')).act === 'yes') yes++; return 'settled'; },
    });
    await settle();
    expect(h.said()).toBe('Run it?');
    expect(h.count()).toBe(1);
    await h.answer('yes');
    expect(yes).toBe(1);
    h.door.emit(turn, { kind: 'approval', approvalId: 'ap1', status: 'approved' });
    await settle();
    // Back to the work, without being asked.
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.said()).toBe('On it: run the command');
    h.door.say(turn, 'It ran.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('It ran.');
    expect(h.asks.mine('ap1')).toBe(false);
  });
});

describe('with nobody looking, and after a restart', () => {
  test('an answer that arrives while something else has the notch waits in the count', async () => {
    const h = harness();
    await h.type('slow thing');
    const turn = h.door.running();
    h.inbox.add({
      id: 'u', subject: 'u', class: 'clock', speaks: true, urgent: true, title: () => ['u'],
      play: async (stage) => { await stage.offer(['Urgent?'], 'yes'); return 'settled'; },
    });
    await settle();
    expect(h.said()).toBe('Urgent?');
    h.door.say(turn, 'Finished.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('Urgent?');
    expect(h.count()).toBe(1);
    await h.answer('yes');
    expect(h.said()).toBe('Finished.');
  });

  test('a long answer nobody closed comes back after a restart', async () => {
    const db = new Database(':memory:');
    const before = harness({ db });
    await before.type('explain it');
    const turn = before.door.running();
    before.door.say(turn, 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.');
    before.door.end(turn);
    await settle();
    expect(before.line()?.kind).toBe('sheet');
    // The brain stops here. A new one starts on the same data.
    const after = harness({ db, page: false });
    after.asks.resume();
    after.fromPage({ type: 'hello', v: 2 });
    await settle();
    expect(after.line()).toMatchObject({ kind: 'sheet' });
    expect(after.said()).toBe('You asked: explain it');
    await after.answer('no');
    expect(after.ledger.unseen()).toHaveLength(0);
    // And it does not come back a second time.
    const third = harness({ db, page: false });
    third.asks.resume();
    third.fromPage({ type: 'hello', v: 2 });
    await settle();
    expect(third.line()).toBeNull();
  });

  test('a restart in the middle: what was running is closed as failed, what had not run can never run', async () => {
    const db = new Database(':memory:');
    const before = harness({ db });
    await before.type('a long job');
    const second = harness({ db });
    second.asks.listen('t9');
    await settle();
    const after = harness({ db, page: false });
    after.asks.resume();
    after.fromPage({ type: 'hello', v: 2 });
    await settle();
    const rows = after.ledger.recent(10);
    expect(rows.map((entry) => entry.state)).toEqual(['dismissed', 'failed']);
    expect(after.said()).toBe('I restarted in the middle of it. Nothing is tried again.');
    expect(after.door.texts()).toEqual([]);
  });

  test('a turn that finished while the brain was down is taken from the store', async () => {
    const db = new Database(':memory:');
    const before = harness({ db });
    await before.type('quick one');
    const id = before.ledger.recent(1)[0]!.id;
    const after = harness({ db, page: false });
    after.door.door.submit({ conversationId: 'conv-notch', turnId: `notch-${id}`, requestId: `notch-typed-${id}`, text: 'quick one' });
    after.door.say(`notch-${id}`, 'Here it is.');
    after.door.end(`notch-${id}`);
    after.asks.resume();
    after.fromPage({ type: 'hello', v: 2 });
    await settle();
    expect(after.said()).toBe('Here it is.');
  });
});

describe('the ledger on the notch', () => {
  test('lists what was asked, newest first, and opens one in full', async () => {
    const h = harness();
    await h.type('first question');
    const turn = h.door.running();
    h.door.activity(turn, 'Searching the web.');
    h.door.say(turn, 'An answer.');
    h.door.end(turn);
    await settle();
    await h.answer('done');
    h.asks.listen('t1');
    await settle();
    h.asks.nothing('t1', 'silence');
    await settle();
    await h.answer('done');
    await h.open();
    await h.answer('button', { button: 'asked' });
    const list = h.line();
    // A hold of the keys in which nothing was caught is not something asked.
    expect(h.said()).toBe('What you asked: 1 thing');
    const rows = list?.kind === 'sheet' ? list.blocks.filter((block) => block.kind === 'row') : [];
    expect(rows.map((block) => (block.kind === 'row' ? [block.say.join(''), block.small] : []))).toEqual([['first question', 'done']]);
    await h.answer('go', { row: h.ledger.recent(2)[1]!.id });
    expect(h.said()).toBe('You typed');
    const detail = h.line();
    const leads = detail?.kind === 'sheet' ? detail.blocks.map((block) => (block.kind === 'row' ? block.lead : block.kind)) : [];
    expect(leads).toEqual(['Typed', 'Did', 'paper']);
    // Closing the one goes back to the list, closing the list goes back to Home.
    await h.answer('no');
    expect(h.said()).toBe('What you asked: 1 thing');
    await h.answer('no');
    expect(h.line()?.kind).toBe('ask');
  });

  test('says how each one ended in a word', () => {
    expect(ledgerWord({ state: 'done', kind: 'remember' })).toBe('remembered');
    expect(ledgerWord({ state: 'dismissed', kind: null })).toBe('turned away');
    const blocks = ledgerDetail({
      id: 'a', createdAt: 0, source: 'spoken', state: 'dismissed', heard: 'delete it', kind: null, understood: null, did: [],
      answer: null, note: null, conversationId: null, turnId: null, requestId: null, endedAt: 1, seenAt: null,
    });
    expect(blocks.map((block) => (block.kind === 'row' ? block.say.join('') : ''))).toEqual(['delete it', 'Turned away before it ran. Nothing was done.']);
  });
});

describe('the shape of an answer', () => {
  test('one short sentence is a line, anything else a sheet', () => {
    expect(answerShape('It is four.')).toEqual({ kind: 'line', text: 'It is four.' });
    expect(answerShape('')).toEqual({ kind: 'line', text: 'Done.' });
    expect(answerShape('x'.repeat(141)).kind).toBe('sheet');
    expect(answerShape('One.\n\nTwo.\n\nThree.').kind).toBe('sheet');
    // Two short sentences on two lines are still read at a glance.
    expect(answerShape('Done.\nSaved to the folder.')).toEqual({ kind: 'line', text: 'Done. Saved to the folder.' });
    expect(answerShape('- one\n- two').kind).toBe('sheet');
  });

  test('a very long answer is cut, and says so', () => {
    const shape = answerShape(Array.from({ length: 200 }, (_, i) => `Line ${i}`).join('\n'));
    expect(shape).toMatchObject({ kind: 'sheet', cut: true });
    expect(shape.kind === 'sheet' ? shape.lines.length : 0).toBe(60);
  });

  test('marks written for a web page are taken out, code is left as it is', () => {
    expect(plainLines('# Title\n\n**Bold** and *soft* and `code` and [a link](https://x.y).\n\n```sh\necho **hi**\n```')).toEqual(
      ['Title', 'Bold and soft and code and a link (https://x.y).', 'echo **hi**']);
    // What only looks like a mark is left alone: maths, and names with underscores.
    expect(plainLines('2 * 3 * 4 = 24')).toEqual(['2 * 3 * 4 = 24']);
    expect(plainLines('Call `__init__` or __init__ once.')).toEqual(['Call __init__ or __init__ once.']);
    expect(plainLines('| Name | Size |\n|---|---|\n| a.txt | 2 KB |')).toEqual(['Name · Size', 'a.txt · 2 KB']);
  });
});

describe('first batch of the edge-case audit', () => {
  test('a long answer is not closed by a click meant for another app', async () => {
    const h = harness();
    await h.type('explain it');
    const turn = h.door.running();
    h.door.say(turn, 'One.\n\nTwo.\n\nThree.');
    h.door.end(turn);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'sheet', stay: true });
  });

  test('a speech-to-text failure says so, after the same sentence', async () => {
    const h = harness();
    h.asks.listen('t1');
    await settle();
    h.asks.nothing('t1', 'failed');
    await settle();
    expect(h.said()).toBe(`${NOTCH_NOT_CAUGHT} Speech-to-text is not answering: check its key in the dashboard.`);
  });

  test('a stopped turn is written into the conversation as over, so the next turn does not pick it up', async () => {
    const h = harness();
    await h.type('do something long');
    const turn = h.door.running();
    await h.answer('stop');
    expect(h.door.marks).toEqual([`${turn}: (The owner stopped this request before it finished. It is over: do not continue it unless they ask again.)`]);
  });

  test('a failed turn is written as over too, a finished one is not', async () => {
    const h = harness();
    await h.type('do it');
    h.door.end(h.door.running(), 'failed', { code: 'provider', message: 'It broke.' });
    await settle();
    expect(h.door.marks).toHaveLength(1);
    await h.answer('done');
    await h.type('again');
    h.door.say(h.door.running(), 'Fine.');
    h.door.end(h.door.running());
    await settle();
    expect(h.door.marks).toHaveLength(1);
  });

  test('when a turn ends, what it was still asking approval for is asked no more', async () => {
    const h = harness();
    await h.type('run the command');
    const turn = h.door.running();
    h.door.emit(turn, { kind: 'approval', approvalId: 'ap1', status: 'pending' });
    await settle();
    h.door.say(turn, 'I am waiting for approval.');
    h.door.end(turn);
    await settle();
    expect(h.withdrawn).toEqual(['ap1']);
    expect(h.asks.mine('ap1')).toBe(false);
  });

  test('spoken while everything is stopped: turned away at the first key, and it never runs later', async () => {
    let paused = true;
    const h = harness({ deps: { paused: () => paused } });
    h.asks.listen('t1');
    h.asks.released('t1');
    h.asks.words('t1', 'delete the folder');
    await settle();
    expect(h.shakes()).toBe(1);
    expect(h.line()).toBeNull();
    paused = false;
    await h.advance(5000);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'refused', note: 'Everything is stopped. Wake me first.', heard: '' });
  });

  // The owner, 18 November 2026: on a call he declined to have listened to, the
  // talk keys have to work. They are turned away only while the call is being
  // listened to: then the microphone is the call's.
  test('spoken while a call is listened to: turned away at the first key, and it never runs later', async () => {
    let heard = true;
    const h = harness({ deps: { callHeard: () => heard } });
    h.asks.listen('t1');
    h.asks.released('t1');
    h.asks.words('t1', 'send Sam the deck');
    await settle();
    expect(h.shakes()).toBe(1);
    expect(h.line()).toBeNull();
    heard = false;
    await h.advance(5000);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'refused', note: 'I was listening to your call, and take nothing else while I do.', heard: '' });
  });

  test('spoken on a call that is not listened to: taken, shown and run, though everything else is held', async () => {
    const h = harness({ deps: { callHeard: () => false } });
    // A call is on: what comes by itself is held, what the person starts is not.
    h.inbox.hold('call', { own: true });
    h.inbox.add({ id: 'mail', subject: 'mail', class: 'person', speaks: true, title: () => ['A mail'], play: async (stage) => { await stage.say(['A mail came.'], 2000); return 'settled'; } });
    await settle();
    expect(h.line()).toBeNull();
    h.asks.listen('t1');
    await settle();
    expect(h.shakes()).toBe(0);
    expect(h.line()).toMatchObject({ kind: 'listen' });
    h.asks.released('t1');
    h.asks.words('t1', 'send Sam the deck');
    await settle();
    await h.advance(1500);
    expect(h.door.texts()).toEqual(['send Sam the deck']);
    expect(h.said()).toBe('On it: send Sam the deck');
    // Its answer is shown during the call too: he asked for it.
    const turn = h.door.running();
    h.door.say(turn, 'Sent to Sam.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('Sent to Sam.');
    await h.answer('done');
    // And the mail still waits for the call to be over.
    expect(h.line()).toBeNull();
    expect(h.count()).toBe(1);
    h.inbox.release('call');
    await settle();
    expect(h.said()).toBe('A mail came.');
  });

  test('spoken while something runs: refused at the first key, not after it was all said', async () => {
    const h = harness();
    await h.type('first thing');
    h.asks.listen('t2');
    await settle();
    expect(h.shakes()).toBe(1);
    // The work is still on the notch, and nothing listens.
    expect(h.line()).toMatchObject({ kind: 'work' });
    h.asks.words('t2', 'second thing');
    await h.advance(2000);
    expect(h.door.texts()).toEqual(['first thing']);
    expect(row(h)).toMatchObject({ state: 'refused' });
  });

  test('a turn waiting behind another chat says so', async () => {
    const h = harness();
    await h.type('hello');
    const turn = h.door.running();
    h.door.emit(turn, { kind: 'status', state: 'queued' });
    await settle();
    expect(h.said()).toBe('Waiting for another chat to finish.');
    h.door.emit(turn, { kind: 'status', state: 'running' });
    await settle();
    expect(h.said()).toBe('On it: hello');
  });

  test('a turn whose end was never heard is concluded from the turn store', async () => {
    const h = harness();
    await h.type('quick one');
    const turn = h.door.running();
    // The store has it finished, but no event said so.
    const stored = h.door.turns.get(turn)!;
    stored.state = 'completed';
    stored.reply = 'Here it is.';
    h.asks.reconcile();
    await settle();
    expect(h.said()).toBe('Here it is.');
    expect(row(h).state).toBe('done');
  });

  test('words that were in when the brain restarted are not dropped without a word', async () => {
    const db = new Database(':memory:');
    const before = harness({ db });
    await before.speak('t1', 'send Leo the numbers');
    const after = harness({ db, page: false });
    after.asks.resume();
    after.fromPage({ type: 'hello', v: 2 });
    await settle();
    expect(after.said()).toBe('I restarted before I started on: send Leo the numbers. Say it again.');
    expect(after.door.texts()).toEqual([]);
  });
});

describe('second batch of the edge-case audit', () => {
  test('a spoken memory is shown as it would be saved and takes one yes; a no saves nothing and says nothing', async () => {
    const saved: string[] = [];
    const remember: NotchAsksDeps['remember'] = async (what, _sentence, _askId, confirm) => {
      if (confirm && !(await confirm('Anna prefers colds'))) return { ok: false, why: 'Not saved.' };
      saved.push(what);
      return { ok: true, said: 'Remembered: Anna prefers colds.', understood: 'Anna · prefers · colds' };
    };
    const no = harness({ deps: { remember } });
    await no.speak('t1', 'remember that Anna prefers colds');
    await no.advance(900);
    expect(no.line()).toMatchObject({ kind: 'offer', yes: 'remember', fold: 0 });
    expect(no.said()).toBe('Remember: Anna prefers colds?');
    await no.answer('no');
    expect(saved).toEqual([]);
    expect(no.line()).toBeNull();
    expect(row(no)).toMatchObject({ state: 'stopped', note: 'Not saved.' });
    const yes = harness({ deps: { remember } });
    await yes.speak('t1', 'remember that Anna prefers colds');
    await yes.advance(900);
    await yes.answer('yes');
    expect(saved).toEqual(['Anna prefers colds']);
    expect(yes.said()).toBe('Remembered: Anna prefers colds.');
  });

  // The review of 7 December 2026 (C7): a typed memory was saved with nothing asked. The letters are the person's
  // own, but that the sentence is a fact to keep is the notch's reading of it, and is shown first, as for a spoken one.
  test('a typed memory is shown as it would be saved and takes one yes, as a spoken one does', async () => {
    const saved: string[] = [];
    const remember: NotchAsksDeps['remember'] = async (what, _sentence, _askId, confirm) => {
      if (!confirm) throw new Error('not asked');
      if (!(await confirm(what))) return { ok: false, why: 'Not saved.' };
      saved.push(what);
      return { ok: true, said: `Remembered: ${what}.`, understood: 'x' };
    };
    const no = harness({ deps: { remember } });
    await no.type('Remember that Anna prefers calls.');
    await settle();
    expect(no.line()).toMatchObject({ kind: 'offer', yes: 'remember', fold: 0 });
    expect(no.said()).toBe('Remember: Anna prefers calls?');
    await no.answer('no');
    expect(saved).toEqual([]);
    expect(row(no)).toMatchObject({ state: 'stopped', note: 'Not saved.' });
    const yes = harness({ deps: { remember } });
    await yes.type('Remember that Anna prefers calls.');
    await settle();
    await yes.answer('yes');
    expect(saved).toEqual(['Anna prefers calls']);
    expect(yes.said()).toBe('Remembered: Anna prefers calls.');
  });

  test('what is tied to a time is not a memory, and Italian is understood', () => {
    expect(rememberSentence('Remember that I have a meeting tomorrow at 3')).toBeNull();
    expect(rememberSentence('Remember that the call is on Friday')).toBeNull();
    expect(rememberSentence('Ricorda che Anna preferisce le chiamate')).toBe('Anna preferisce le chiamate');
    expect(rememberSentence('Ricordati che domani ho il dentista')).toBeNull();
    expect(rememberSentence('Remember this: Leo covers support')).toBe('Leo covers support');
  });

  test('a question back stays as a question, and what is typed there is the next instruction', async () => {
    const h = harness();
    await h.type('send the notes to Anna');
    const turn = h.door.running();
    h.door.say(turn, 'Which Anna do you mean?');
    h.door.end(turn);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'ask', yes: 'answer' });
    await h.advance(60_000);
    expect(h.line()?.kind).toBe('ask');
    await h.answer('ask', { text: 'Anna Rossi' });
    expect(h.door.texts()).toEqual(['send the notes to Anna', 'Anna Rossi']);
    expect(h.line()).toMatchObject({ kind: 'work' });
  });

  test('a spoken reply answers the question too, and the question is not shown again', async () => {
    const h = harness();
    await h.type('send the notes to Anna');
    h.door.say(h.door.running(), 'Which Anna do you mean?');
    h.door.end(h.door.running());
    await settle();
    await h.speak('t1', 'Anna Rossi');
    await h.advance(900);
    expect(h.door.texts()).toEqual(['send the notes to Anna', 'Anna Rossi']);
    expect(h.ledger.unseen()).toHaveLength(0);
  });

  test('the last answer is one step away in Home for a while', async () => {
    const h = harness();
    await h.type('what is two plus two?');
    h.door.say(h.door.running(), 'It is four.');
    h.door.end(h.door.running());
    await settle();
    await h.answer('done');
    await h.open();
    const home = h.line();
    const first = home?.kind === 'ask' ? home.blocks[0] : null;
    expect(first).toMatchObject({ kind: 'row', id: 'last', lead: 'Last answer', say: ['It is four.'] });
    await h.answer('go', { row: 'last' });
    expect(h.line()).toMatchObject({ kind: 'sheet', stay: true });
  });
});

describe('a spoken instruction that ran past a minute', () => {
  const cutShort = async (h: ReturnType<typeof harness>, words: string): Promise<void> => {
    h.asks.listen('t1');
    await settle();
    h.asks.released('t1');
    await settle();
    h.asks.words('t1', words, { cut: true });
    await settle();
    await h.advance(900);
  };

  test('is shown whole and asked about before anything runs, and a yes runs it once', async () => {
    const h = harness();
    await cutShort(h, 'delete the old exports in Downloads but not');
    // Nothing has run: the words may stop in the middle of a sentence.
    expect(h.door.texts()).toEqual([]);
    const sheet = h.line();
    expect(sheet).toMatchObject({ kind: 'sheet', yes: 'go on', stay: true });
    expect(h.said()).toBe('I stopped listening after a minute. Go on with what I heard?');
    const paper = sheet?.kind === 'sheet' ? sheet.blocks.find((block) => block.kind === 'paper') : null;
    expect(paper?.kind === 'paper' ? paper.lines.map((parts) => parts.join('')) : []).toEqual(['delete the old exports in Downloads but not']);
    expect(row(h).state).toBe('heard');
    await h.answer('yes');
    expect(h.door.texts()).toEqual(['delete the old exports in Downloads but not']);
    expect(row(h).state).toBe('running');
    expect(h.line()).toMatchObject({ kind: 'work' });
  });

  test('a no turns it away: nothing runs, then or later', async () => {
    const h = harness();
    await cutShort(h, 'delete the old exports in Downloads but not');
    await h.answer('no');
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'dismissed', note: 'It ran past a minute, and you turned it away.' });
    expect(h.line()).toBeNull();
    await h.advance(60_000);
    expect(h.door.texts()).toEqual([]);
  });

  test('something urgent taking the notch while it asks does not count as a yes', async () => {
    const h = harness();
    await cutShort(h, 'delete the old exports in Downloads but not');
    expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'go on' });
    // The microphone was refused meanwhile: that is said at once, over the question.
    h.asks.tell(['The microphone is muted.']);
    await settle();
    expect(h.said()).toBe('The microphone is muted.');
    // Until the question is back: the other line's time, then the words shown again for their moment.
    for (let waited = 0; waited < 12 && h.line()?.kind !== 'sheet'; waited++) await h.advance(900);
    // The question is back. Nothing ran while it was away, and nothing runs now.
    expect(h.door.texts()).toEqual([]);
    expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'go on', stay: true });
    expect(row(h).state).toBe('heard');
    await h.answer('yes');
    expect(h.door.texts()).toEqual(['delete the old exports in Downloads but not']);
  });

  test('words that were not cut short run as before, with no question', async () => {
    const h = harness();
    await h.speak('t1', 'what is two plus two');
    await h.advance(900);
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.door.texts()).toEqual(['what is two plus two']);
  });
});

// Pass 9: what was circled on the screen, or a file that was dropped, goes with the words.
describe('an instruction that carries files', () => {
  const file = (name: string): NotchAskFile => ({ kind: 'document', name, mediaType: 'text/plain', bytes: new Uint8Array([1, 2, 3]) });
  /** Keeps what the door was given, and takes its time, as the real one does while it stores the files. */
  function keeping(h: H, fail?: Error) {
    const kept: string[][] = [];
    const real = h.door.door.submit.bind(h.door.door);
    h.door.door.submit = async (turn) => {
      await Promise.resolve();
      if (fail) throw fail;
      kept.push((turn.files ?? []).map((entry) => entry.name));
      await real(turn);
    };
    return kept;
  }

  test('a question about them runs as one turn, with them, and its answer is said', async () => {
    const h = harness();
    const kept = keeping(h);
    h.asks.typed('What is this?', [file('circled-on-screen.txt'), file('circled-on-screen.png')]);
    await settle();
    expect(kept).toEqual([['circled-on-screen.txt', 'circled-on-screen.png']]);
    expect(h.door.texts()).toEqual(['What is this?']);
    expect(h.said()).toBe('On it: What is this?');
    const turn = h.door.running();
    h.door.say(turn, 'Invoice 114 from Acme, 9 days late.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('Invoice 114 from Acme, 9 days late.');
    expect(row(h)).toMatchObject({ state: 'done', heard: 'What is this?' });
  });

  test('spoken words carry them too, and words without any carry none', async () => {
    const h = harness();
    const kept = keeping(h);
    h.asks.listen('t1');
    await settle();
    h.asks.released('t1');
    await settle();
    h.asks.words('t1', 'is this one late', { files: [file('circled-on-screen.txt')] });
    await settle();
    await h.advance(900);
    expect(kept).toEqual([['circled-on-screen.txt']]);
    h.door.end(h.door.running());
    await settle();
    if (h.line()) await h.answer('done');
    await h.speak('t2', 'what is two plus two');
    await h.advance(900);
    expect(kept).toEqual([['circled-on-screen.txt'], []]);
  });

  test('when they cannot be kept with it nothing is asked, and the reason is what is said', async () => {
    const h = harness();
    keeping(h, new NotchFilesNotKept('That is too large for me to read yet, so nothing was asked.'));
    h.asks.typed('Summarise this file', [file('big.pdf')]);
    await settle();
    expect(h.door.texts()).toEqual([]);
    expect(h.said()).toContain('That is too large for me to read yet, so nothing was asked.');
    expect(row(h)).toMatchObject({ state: 'failed', note: 'That is too large for me to read yet, so nothing was asked.' });
  });

  test('a conversation that is busy is still said to be busy', async () => {
    const h = harness();
    keeping(h);
    h.door.setBusy(true);
    h.asks.typed('What is this?', [file('circled-on-screen.txt')]);
    await settle();
    expect(row(h)).toMatchObject({ state: 'failed', note: 'Its conversation is busy with something sent from the dashboard. Ask again when that is done.' });
  });
});

// Pass 9: "Where is…?" is answered by pointing at it on the screen.
describe('a question about where something is', () => {
  test('is answered by pointing, in one line, and no turn is started', async () => {
    const asked: string[] = [];
    const h = harness({ deps: { point: async (question) => { asked.push(question); return { ok: true, said: 'Close, the button, top right of the window. I am pointing at it.' }; } } });
    await h.type('Where do I close this window?');
    expect(asked).toEqual(['Where do I close this window?']);
    expect(h.door.texts()).toEqual([]);
    expect(h.said()).toBe('Close, the button, top right of the window. I am pointing at it.');
    expect(row(h)).toMatchObject({ state: 'done', answer: 'Close, the button, top right of the window. I am pointing at it.', did: ['Showed it on the screen.'] });
  });

  test('while the window is read the line says so', async () => {
    let tell: (pointed: { ok: true; said: string } | null) => void = () => {};
    const h = harness({ deps: { point: () => new Promise((resolve) => { tell = resolve; }) } });
    await h.type('Where is the export button?');
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.said()).toBe('Looking for it in the window.');
    tell({ ok: true, said: 'Export, the button, at the bottom of the window. I am pointing at it.' });
    await settle();
    expect(h.said()).toBe('Export, the button, at the bottom of the window. I am pointing at it.');
  });

  test('when the window has no answer it runs as any other instruction', async () => {
    const h = harness({ deps: { point: async () => null } });
    await h.type('Where is the invoice from Acme?');
    expect(h.door.texts()).toEqual(['Where is the invoice from Acme?']);
    expect(h.said()).toBe('On it: Where is the invoice from Acme?');
    const turn = h.door.running();
    h.door.say(turn, 'In your Downloads folder.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('In your Downloads folder.');
  });

  test('a pointer that fails is not the end of the question either', async () => {
    const h = harness({ deps: { point: async () => { throw new Error('the machine went away'); } } });
    await h.type('Where do I close this window?');
    expect(h.door.texts()).toEqual(['Where do I close this window?']);
  });

  test('where Jarvis looks away, that is what is said, and nothing is asked', async () => {
    const h = harness({ deps: { point: async () => ({ ok: false, why: 'Your bank. I look away in here, so I cannot point in it.' }) } });
    await h.type('Where do I close this window?');
    expect(h.door.texts()).toEqual([]);
    expect(h.said()).toContain('Your bank. I look away in here, so I cannot point in it.');
    expect(row(h)).toMatchObject({ state: 'failed' });
  });

  test('words that are not such a question never reach the pointer, and neither does a question about what was circled', async () => {
    const asked: string[] = [];
    const h = harness({ deps: { point: async (question) => { asked.push(question); return null; } } });
    await h.type('send Leo the numbers');
    h.door.end(h.door.running());
    await settle();
    if (h.line()) await h.answer('done');
    h.asks.typed('Where is this from?', [{ kind: 'document', name: 'circled-on-screen.txt', mediaType: 'text/plain', bytes: new Uint8Array([1]) }]);
    await settle();
    expect(asked).toEqual([]);
    expect(h.door.texts()).toEqual(['send Leo the numbers', 'Where is this from?']);
  });

  // The owner, 16 November 2026: the pointer "waits until I click it, and then shows me the next step again".
  test('a walk of several clicks: the line says the step that is being shown, and the last line says it is over', async () => {
    let during: { step?: (said: string) => void; signal?: AbortSignal } = {};
    let tell: (pointed: { ok: true; said: string }) => void = () => {};
    const h = harness({ deps: { point: (_question, how) => { during = how ?? {}; return new Promise((resolve) => { tell = resolve; }); } } });
    await h.type('How do I add an audio input capture?');
    expect(h.said()).toBe('Looking for it in the window.');
    during.step?.('Step 1: click Add Source, bottom left of the window.');
    await settle();
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(h.said()).toBe('Step 1: click Add Source, bottom left of the window.');
    during.step?.('Last step: click Audio Input Capture.');
    await settle();
    expect(h.said()).toBe('Last step: click Audio Input Capture.');
    tell({ ok: true, said: 'That was the last step.' });
    await settle();
    expect(h.said()).toBe('That was the last step.');
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'done', answer: 'That was the last step.' });
  });

  test('Esc while a step waits for its click: the walk is told to stop, and it says it stopped', async () => {
    let signal: AbortSignal | undefined;
    const h = harness({ deps: { point: (_question, how) => new Promise((resolve) => {
      signal = how?.signal;
      signal?.addEventListener('abort', () => resolve({ ok: 'stopped' }));
    }) } });
    await h.type('How do I add an audio input capture?');
    expect(signal?.aborted).toBe(false);
    h.fromPage({ type: 'answer', id: h.line()!.id, act: 'stop' });
    await settle();
    expect(signal?.aborted).toBe(true);
    expect(row(h)).toMatchObject({ state: 'stopped' });
    expect(h.said()).toBe('Stopped. What was already done stays done.');
    expect(h.door.texts()).toEqual([]);
  });

  test('a walk that something else took off the screen says nothing more', async () => {
    const h = harness({ deps: { point: async () => ({ ok: 'stopped' }) } });
    await h.type('How do I add an audio input capture?');
    await settle();
    expect(row(h)).toMatchObject({ state: 'stopped' });
    expect(h.line()).toBeNull();
    expect(h.door.texts()).toEqual([]);
    // The hardening audit, 17 November 2026: it was left unseen, and came back
    // after every restart as "Stopped. What was already done stays done."
    expect(h.ledger.unseen()).toEqual([]);
  });

  test('a new question while a step waits for its click ends the walk: it is not told "I am still on the last thing"', async () => {
    let signal: AbortSignal | undefined;
    let walks = 0;
    const h = harness({ deps: { point: (question, how) => {
      if (!question.startsWith('How do I add')) return Promise.resolve(null);
      walks++;
      signal = how?.signal;
      return new Promise(() => {});
    } } });
    await h.type('How do I add an audio input capture?');
    expect(h.line()).toMatchObject({ kind: 'work' });
    h.asks.typed('send Leo the numbers');
    await settle();
    // The pointer was taken off the screen, and the new instruction runs.
    expect(signal?.aborted).toBe(true);
    expect(walks).toBe(1);
    expect(h.door.texts()).toEqual(['send Leo the numbers']);
    expect(h.said()).toBe('On it: send Leo the numbers');
    // The walk that was ended has nothing left to be seen: it does not come back after a restart as "Stopped".
    expect(h.ledger.unseen().map((entry) => entry.heard)).not.toContain('How do I add an audio input capture?');
    // Spoken, the same: the keys are not refused.
    const again = harness({ deps: { point: (_question, how) => { signal = how?.signal; return new Promise(() => {}); } } });
    await again.type('How do I add an audio input capture?');
    again.asks.listen('talk-1');
    await settle();
    expect(signal?.aborted).toBe(true);
    expect(again.said()).not.toContain('I am still on the last thing');
  });

  test('the talk keys are told before they end a walk: a bare "stop" said then is about the walk (owner decision B13)', async () => {
    let signal: AbortSignal | undefined;
    const seen: (string | null)[] = [];
    let h!: H;
    h = harness({ deps: {
      point: (_question, how) => { signal = how?.signal; return new Promise(() => {}); },
      keys: () => { seen.push(`${h.inbox.showing()} ${h.line()?.kind ?? 'nothing'} ${signal?.aborted ? 'ended' : 'walking'}`); },
    } });
    await h.type('How do I add an audio input capture?');
    h.asks.listen('talk-1');
    await settle();
    expect(seen).toEqual([expect.stringMatching(/^ask:.+ work walking$/)]);
    expect(signal?.aborted).toBe(true);
  });

  test('stopped while the window is read: nothing is pointed at afterwards and no turn starts', async () => {
    let tell: (pointed: { ok: true; said: string } | null) => void = () => {};
    const h = harness({ deps: { point: () => new Promise((resolve) => { tell = resolve; }) } });
    await h.type('Where is the export button?');
    expect(h.line()).toMatchObject({ kind: 'work' });
    h.fromPage({ type: 'answer', id: h.line()!.id, act: 'stop' });
    await settle();
    tell(null);
    await settle();
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'stopped' });
  });
});

describe('words the notch acts on itself (pass 10)', () => {
  function sided(more: Partial<NotchAsksDeps> = {}) {
    const ran: string[] = [];
    const h = harness({ deps: { side: (words) => (/^watch me/i.test(words) ? { did: 'Began watching what you show me.', run: () => { ran.push(words); } } : null), ...more } });
    return { h, ran };
  }

  test('typed: no turn is started, it is done once, and the ledger says what was done', async () => {
    const { h, ran } = sided();
    await h.type('Watch me');
    expect(ran).toEqual(['Watch me']);
    expect(h.door.texts()).toEqual([]);
    // It has no line of its own: what it set off shows itself.
    expect(h.line()).toBeNull();
    expect(row(h)).toMatchObject({ state: 'done', kind: 'notch', did: ['Began watching what you show me.'], answer: 'Began watching what you show me.' });
    // Seen: it does not come back after a restart as an answer nobody closed.
    expect(h.ledger.unseen()).toEqual([]);
  });

  test('spoken: the words are shown for their moment, then acted on, once', async () => {
    const { h, ran } = sided();
    await h.speak('t1', 'Watch me');
    expect(h.line()).toMatchObject({ kind: 'listen', heard: 'Watch me' });
    expect(ran).toEqual([]);
    await h.advance(NOTCH_HEARD_MS);
    expect(ran).toEqual(['Watch me']);
    expect(h.door.texts()).toEqual([]);
    expect(h.line()).toBeNull();
    // Esc in that moment turns them away like any other words.
    await h.speak('t2', 'Watch me');
    await h.answer('no');
    await h.advance(NOTCH_HEARD_MS);
    expect(ran).toEqual(['Watch me']);
  });

  test('it needs no model, and what is running does not stand in its way', async () => {
    const { h, ran } = sided({ modelReady: () => false });
    await h.type('Watch me');
    expect(ran).toEqual(['Watch me']);
    const busy = sided();
    await busy.h.type('Summarise my inbox');
    expect(busy.h.door.texts()).toEqual(['Summarise my inbox']);
    // Typed while a turn is running: it is not told "I am still on the last thing".
    busy.h.asks.typed('Watch me');
    await settle();
    expect(busy.ran).toEqual(['Watch me']);
    expect(row(busy.h)).toMatchObject({ state: 'done', kind: 'notch' });
  });

  test('with everything stopped it is not done', async () => {
    const { h, ran } = sided({ paused: () => true });
    await h.type('Watch me');
    expect(ran).toEqual([]);
    expect(h.said()).toBe('Everything is stopped. Wake me first.');
  });

  test('other words are an instruction like any other, and so are words that carry a file', async () => {
    const { h, ran } = sided();
    await h.type('What is on my calendar?');
    expect(h.door.texts()).toEqual(['What is on my calendar?']);
    const withFile = sided();
    withFile.h.asks.typed('Watch me', [{ kind: 'document', name: 'a.txt', mediaType: 'text/plain', bytes: new Uint8Array([1]) }]);
    await settle();
    expect(withFile.ran).toEqual([]);
    expect(ran).toEqual([]);
  });

  test('one that breaks is said in the log, and is still done only once', async () => {
    const h = harness({ deps: { side: () => ({ did: 'Tried.', run: () => { throw new Error('it broke'); } }) } });
    await h.type('Watch me');
    expect(h.logs.join('\n')).toContain('something the notch does itself failed: it broke');
    expect(row(h)).toMatchObject({ state: 'done', kind: 'notch' });
  });
});

describe('Home, with jobs in it (pass 10)', () => {
  test('the jobs Jarvis was shown have a row, and it opens their sheet', async () => {
    const opened: string[] = [];
    const h = harness({ deps: { learned: {
      row: () => ({ kind: 'row', id: 'learned', say: ['1 job you showed me.'], go: true }),
      open: async (stage) => { opened.push('learned'); await stage.sheet(['Jobs you showed me: 1'], []); },
    } } });
    await h.open();
    const blocks = (h.line() as { blocks: { id?: string }[] }).blocks;
    expect(blocks.some((block) => block.id === 'learned')).toBe(true);
    await h.answer('go', { row: 'learned' });
    expect(opened).toEqual(['learned']);
    expect(h.said()).toBe('Jobs you showed me: 1');
  });

  // The plan's test, step 6: "Undo the paste from Today. The rows are gone."
  test('Undo on a row of today takes that job back', async () => {
    const undone: string[] = [];
    const h = harness({ deps: {
      today: () => [{ kind: 'row', id: 'job:abc', lead: '10:02', say: ['Pasted 7 from Notepad into Excel'], buttons: [{ id: 'undo', label: 'Undo', quiet: true }] }],
      undoJob: (id) => { undone.push(id); },
    } });
    await h.open();
    await h.answer('button', { button: 'undo', row: 'job:abc' });
    expect(undone).toEqual(['abc']);
    // A button of another row, or of no job, undoes nothing.
    await h.open();
    await h.answer('button', { button: 'undo', row: 'mail' });
    expect(undone).toEqual(['abc']);
  });
});

describe('pass 12: what was said is seen to land', () => {
  test('it nods as it takes the words, and shakes when nothing was made out', async () => {
    let nods = 0;
    const h = harness({ deps: { nod: () => { nods++; } } });
    h.asks.listen('t1');
    h.asks.released('t1');
    h.asks.words('t1', 'what is two plus two');
    expect(nods).toBe(1);
    expect(h.shakes()).toBe(0);
    h.asks.listen('t2');
    h.asks.released('t2');
    h.asks.nothing('t2', 'silence');
    expect(nods).toBe(1);
    expect(h.shakes()).toBe(1);
  });

  test('words that were cut short are asked about first: no nod for those', async () => {
    let nods = 0;
    const h = harness({ deps: { nod: () => { nods++; } } });
    h.asks.listen('t1');
    h.asks.released('t1');
    h.asks.words('t1', 'send the numbers to', { cut: true });
    expect(nods).toBe(0);
  });
});

describe('pass 12: day one and talking share the notch', () => {
  const now = { setTimeout: (fn: () => void) => { fn(); return 0; }, clearTimeout: () => {} };
  const place = (name: NotchDayOneStep): number => NOTCH_DAY_ONE_ORDER.indexOf(name) + 1;
  function dayOne(name: NotchDayOneStep) {
    const step = place(name);
    let day: NotchDayOne | null = null;
    const told: string[] = [];
    // No model at all: day one's lessons need none.
    const h = harness({ deps: { modelReady: () => false, side: (text) => day?.route(text) ?? null, unheard: (why) => day?.unheard(why) ?? false } });
    const settings = new NotchSettings(h.db);
    settings.set('dayone', { step, done: false });
    day = attachNotchDayOne({
      inbox: h.inbox, settings, clock: now, log: () => {},
      fresh: () => true,
      model: { ready: () => false, name: () => '', hosted: () => false, setUp: () => {} },
      told: async (what) => { told.push(what); return null; },
    });
    day.cameUp();
    return { h, day, told };
  }

  test('while day one waits to hear the person, what they say is its answer: no model is asked, and day one has the notch back', async () => {
    const { h, day, told } = dayOne('talk');
    await h.advance(0);
    expect(h.said()).toBe('Now tell me what you do. Out loud.');
    // The keys go down: the talking takes the notch from day one.
    h.asks.listen('t1');
    await h.advance(0);
    expect(h.line()?.kind).toBe('listen');
    h.asks.released('t1');
    h.asks.words('t1', 'Every Monday I send Sam the numbers');
    await h.advance(3000);
    await h.advance(3000);
    // Taken as what they do: not as an agent to make, and not refused for want of a model.
    expect(told).toEqual(['Every Monday I send Sam the numbers']);
    expect(h.said()).toBe('Heard. That is how you tell me anything.');
    expect(row(h).state).toBe('done');
    expect(row(h).answer).toBe('Told Pillow what they do, on day one.');
    await h.answer('done');
    expect(day.step()).toBe(place('watch'));
    expect(h.said()).toBe('May I watch which app you are in? Close my eyes any time.');
  });

  test('with nothing to make words of the voice, day one says what is true, and the usual "I did not catch that" is not said as well', async () => {
    const { h, day } = dayOne('talk');
    await h.advance(0);
    h.asks.listen('t1');
    await h.advance(0);
    h.asks.released('t1');
    h.asks.nothing('t1', 'no_stt');
    await h.advance(3000);
    expect(h.said()).toBe('I heard a voice. I cannot make out words until speech-to-text is set up. It is in Settings, under Channels.');
    // It shook for nothing: nothing of the usual refusal happened.
    expect(h.shakes()).toBe(0);
    await h.answer('done');
    expect(day.step()).toBe(place('watch'));
  });

  test('at a step that is not listening, talking is talking as ever', async () => {
    const { h, told } = dayOne('watch');
    await h.advance(0);
    await h.speak('t1', 'what is two plus two');
    await h.advance(3000);
    expect(told).toEqual([]);
    // No model is set up, and it says so, as it always did.
    expect(row(h).state).not.toBe('done');
  });
});

describe('pass 12: whether a "where is" was answered by pointing is told', () => {
  test('true when the thing was shown on the screen, false when there was nothing to point at and it went on as any question', async () => {
    const told: boolean[] = [];
    const shown = harness({ deps: { point: async () => ({ ok: true, said: 'Close is at the top right. I am pointing at it.' }), pointed: (was) => { told.push(was); } } });
    await shown.type('where do I close this window');
    await shown.advance(0);
    expect(told).toEqual([true]);
    const none = harness({ deps: { point: async () => null, pointed: (was) => { told.push(was); } } });
    await none.type('where is the Start button');
    await none.advance(0);
    expect(told).toEqual([true, false]);
  });

  test('a question that is not about where something is tells nothing', async () => {
    const told: boolean[] = [];
    const h = harness({ deps: { point: async () => null, pointed: (was) => { told.push(was); } } });
    await h.type('what is two plus two');
    await h.advance(0);
    expect(told).toEqual([]);
  });
});

describe('words for somebody of the organisation, read by the model', () => {
  /** A reader that takes every sentence with "Leo" in it and answers when `answer` is called. */
  function read(more: Partial<NotchAsksDeps> = {}) {
    const ran: string[] = [];
    const asked: string[] = [];
    let answer: (meant: { did: string; run(): void } | null) => void = () => {};
    let fail: (error: Error) => void = () => {};
    const h = harness({ deps: {
      read: (text) => {
        if (!/\bLeo\b/.test(text)) return null;
        asked.push(text);
        // What the reading gives is a hit, or none: here it says nothing of what the sentence asks for.
        return new Promise((resolve, reject) => { answer = (meant) => resolve({ hit: meant, asksFor: null, how: 'read', ms: 0 }); fail = reject; });
      },
      ...more,
    } });
    const meant = (did: string) => ({ did, run: () => { ran.push(did); } });
    return { h, ran, asked, answer: async (to: { did: string; run(): void } | null) => { answer(to); await settle(); }, fail: async () => { fail(new Error('no model')); await settle(); }, meant };
  }

  test('typed: the model says what is meant, the notch does it itself, and no turn is started', async () => {
    const { h, ran, asked, answer, meant } = read();
    await h.type('can you get me the logo from Leo');
    expect(asked).toEqual(['can you get me the logo from Leo']);
    // While it is read nothing is done, and the line of work stands.
    expect(ran).toEqual([]);
    expect(h.line()).toMatchObject({ kind: 'work' });
    expect(row(h)).toMatchObject({ state: 'heard' });
    await answer(meant("Ask Leo's Pillow for a file: the logo"));
    expect(ran).toEqual(["Ask Leo's Pillow for a file: the logo"]);
    expect(h.door.texts()).toEqual([]);
    expect(h.line()).toBeNull();
    expect(row(h)).toMatchObject({ state: 'done', kind: 'notch', did: ["Ask Leo's Pillow for a file: the logo"] });
    expect(h.ledger.unseen()).toEqual([]);
  });

  test('for nobody after all: it is an instruction like any other, and runs as a turn', async () => {
    const { h, ran, answer } = read();
    await h.type('what did Leo say in his last email');
    expect(h.door.texts()).toEqual([]);
    await answer(null);
    expect(ran).toEqual([]);
    expect(h.door.texts()).toEqual(['what did Leo say in his last email']);
    expect(row(h)).toMatchObject({ state: 'running', kind: 'turn' });
  });

  test('a reading that fails is no reading: the words run as a turn', async () => {
    const { h, fail } = read();
    await h.type('can you get me the logo from Leo');
    await fail();
    expect(h.door.texts()).toEqual(['can you get me the logo from Leo']);
  });

  test('words that name nobody there wait for nothing, and the fixed words are never read', async () => {
    const { h, asked } = read({ side: (text) => (text === 'tell Leo hi' ? { did: 'Tell Leo: Hi', run: () => {} } : null) });
    await h.type('summarise my inbox');
    expect(h.door.texts()).toEqual(['summarise my inbox']);
    const fixed = read({ side: (text) => (text === 'tell Leo hi' ? { did: 'Tell Leo: Hi', run: () => {} } : null) });
    await fixed.h.type('tell Leo hi');
    expect(fixed.asked).toEqual([]);
    expect(row(fixed.h)).toMatchObject({ state: 'done', kind: 'notch', did: ['Tell Leo: Hi'] });
    expect(asked).toEqual([]);
  });

  test('"remember that Leo ..." is something to keep, and is not read as words for Leo', async () => {
    const kept: string[] = [];
    const { h, asked } = read({ remember: async (what) => { kept.push(what); return { ok: true, understood: what, said: 'Remembered.' }; } });
    await h.type('Remember that Leo prefers calls');
    expect(asked).toEqual([]);
    expect(kept.length).toBe(1);
  });

  test('spoken: turned away while it is read, nothing is done and no turn starts', async () => {
    const { h, ran, asked, answer, meant } = read();
    await h.speak('t1', 'can you tell Leo I am late');
    await h.advance(NOTCH_HEARD_MS);
    expect(asked).toEqual(['can you tell Leo I am late']);
    expect(h.line()).toMatchObject({ kind: 'listen', heard: 'can you tell Leo I am late' });
    await h.answer('no');
    await answer(meant('Tell Leo: I am late'));
    expect(ran).toEqual([]);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'dismissed' });
  });

  test('spoken: read once, done once', async () => {
    const { h, ran, asked, answer, meant } = read();
    await h.speak('t1', 'can you tell Leo I am late');
    await h.advance(NOTCH_HEARD_MS);
    await answer(meant('Tell Leo: I am late'));
    expect(asked.length).toBe(1);
    expect(ran).toEqual(['Tell Leo: I am late']);
    expect(h.door.texts()).toEqual([]);
    expect(h.line()).toBeNull();
  });

  test('everything was stopped while it was read: it is not done', async () => {
    let stopped = false;
    const { h, ran, answer, meant } = read({ paused: () => stopped });
    await h.type('can you tell Leo I am late');
    stopped = true;
    await answer(meant('Tell Leo: I am late'));
    expect(ran).toEqual([]);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'refused' });
  });
});

describe('who wrote the words goes with the turn (authority/standing.ts)', () => {
  const file: NotchAskFile = { kind: 'document', name: 'Deck.pdf', mediaType: 'application/pdf', bytes: new Uint8Array(8) };

  test('typed and spoken words are the owner\'s; an offer that was taken has no standing, as before', async () => {
    const typed = harness();
    await typed.type('open Notepad and write a poem');
    expect(typed.door.who()).toEqual([['typed', true]]);

    const spoken = harness();
    await spoken.speak('t1', 'open Notepad and write a poem');
    await spoken.advance(NOTCH_HEARD_MS);
    expect(spoken.door.who()).toEqual([['spoken', true]]);

    const offered = harness();
    offered.asks.offered('Leo asked for the October revenue. Reply to him here with the number.');
    await settle();
    expect(offered.door.who()).toEqual([[null, false]]);
  });

  test('words said about something circled or dropped are the owner\'s, and so are words typed about it', async () => {
    const spoken = harness();
    spoken.asks.listen('t1'); await settle();
    spoken.asks.released('t1'); await settle();
    spoken.asks.words('t1', 'reply to this', { files: [file] }); await settle();
    await spoken.advance(NOTCH_HEARD_MS);
    expect(spoken.door.who()).toEqual([['spoken', true]]);

    const typed = harness();
    typed.asks.typed('what changed since the last deck?', [file]);
    await settle();
    expect(typed.door.who()).toEqual([['typed', true]]);
  });

  test('a question the notch wrote runs like something typed, is kept as what it was, and is nobody\'s word', async () => {
    const h = harness();
    const id = h.asks.shown('What does this tell me?', [file]);
    await settle();
    expect(h.door.texts()).toEqual(['What does this tell me?']);
    expect(h.door.who()).toEqual([['shown', true]]);
    // The ledger says truthfully that it was not typed.
    expect(row(h)).toMatchObject({ id, source: 'shown', state: 'running', kind: 'turn', turnId: `notch-${id}`, requestId: `notch-shown-${id}` });
    expect(ledgerDetail(row(h))[0]).toMatchObject({ lead: 'Asked for you', say: ['What does this tell me?'] });
    expect(ledgerDetail(row(h)).map((block) => JSON.stringify(block)).join('')).not.toContain('Typed');
    const turn = h.door.running();
    h.door.say(turn, 'Installs are up 12% on last week.');
    h.door.end(turn);
    await settle();
    expect(h.said()).toBe('Installs are up 12% on last week.');
  });

  test('the answer to a question Jarvis asked back is typed by the owner: it has their word, also after a shown turn', async () => {
    const h = harness();
    h.asks.shown('What does this tell me?', [file]);
    await settle();
    const first = h.door.running();
    h.door.say(first, 'Shall I put these in a table?');
    h.door.end(first);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'ask' });
    await h.answer('ask', { text: 'yes, in Excel' });
    expect(h.door.texts()).toEqual(['What does this tell me?', 'yes, in Excel']);
    expect(h.door.who()).toEqual([['shown', true], ['typed', true]]);
  });

  test('each turn gets a standing of its own, never the last one again', async () => {
    const h = harness();
    await h.type('first');
    const one = h.door.running();
    h.door.say(one, 'Done with the first.');
    h.door.end(one);
    await settle();
    await h.answer('done');
    await h.type('second');
    expect(h.door.texts()).toEqual(['first', 'second']);
    expect(h.door.who()).toEqual([['typed', true], ['typed', true]]);
  });
});

describe('a bare yes to what a turn with no word of the owner\'s asked back (authority/standing.ts)', () => {
  const file: NotchAskFile = { kind: 'document', name: 'Deck.pdf', mediaType: 'application/pdf', bytes: new Uint8Array(8) };
  /** A turn is started by `start`, asks `question` back, and the question is on the notch. */
  async function askedBack(h: H, start: () => void | Promise<void>, question = 'Shall I mail this to the address on the page?'): Promise<void> {
    await start();
    await settle();
    const turn = h.door.running();
    h.door.say(turn, question);
    h.door.end(turn);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'ask' });
  }
  const shown = (h: H) => () => { h.asks.shown('What does this tell me?', [file]); };

  test('typed in its field: it has no word of the owner\'s, and is kept as something they typed', async () => {
    for (const yes of ['yes', 'Yes.', 'ok', 'yes please', 'sure, go ahead', 'do it', 'y']) {
      const h = harness();
      await askedBack(h, shown(h));
      await h.answer('ask', { text: yes });
      expect([yes, h.door.texts()]).toEqual([yes, ['What does this tell me?', yes]]);
      expect([yes, h.door.who()]).toEqual([yes, [['shown', true], ['shown', true]]]);
      expect(row(h)).toMatchObject({ source: 'typed', heard: yes, requestId: `notch-typed-${row(h).id}` });
    }
  });

  test('an answer with words of its own is the owner\'s word, as before', async () => {
    for (const words of ['yes, send it to Anna', 'no, put it in a table instead', 'yes but only the first page', 'send it']) {
      const h = harness();
      await askedBack(h, shown(h));
      await h.answer('ask', { text: words });
      expect([words, h.door.who()]).toEqual([words, [['shown', true], ['typed', true]]]);
    }
  });

  test('a bare yes to what a turn they typed or spoke asked back is theirs, as before', async () => {
    const typed = harness();
    await askedBack(typed, () => typed.type('mail the deck to Anna'));
    await typed.answer('ask', { text: 'yes' });
    expect(typed.door.who()).toEqual([['typed', true], ['typed', true]]);

    const spoken = harness();
    await askedBack(spoken, async () => { await spoken.speak('t1', 'mail the deck to Anna'); await spoken.advance(NOTCH_HEARD_MS); });
    await spoken.answer('ask', { text: 'yes' });
    expect(spoken.door.who()).toEqual([['spoken', true], ['typed', true]]);

    // Also when the owner's own words were about a file: they said what they wanted.
    const about = harness();
    await askedBack(about, () => { about.asks.typed('reply to this', [file]); });
    await about.answer('ask', { text: 'yes' });
    expect(about.door.who()).toEqual([['typed', true], ['typed', true]]);
  });

  test('yes, and yes again: it stays without their word until they say what they want', async () => {
    const h = harness();
    await askedBack(h, shown(h));
    await h.answer('ask', { text: 'yes' });
    await settle();
    const second = h.door.running();
    h.door.say(second, 'And shall I also delete the original?');
    h.door.end(second);
    await settle();
    expect(h.line()).toMatchObject({ kind: 'ask' });
    await h.answer('ask', { text: 'ok' });
    expect(h.door.who()).toEqual([['shown', true], ['shown', true], ['shown', true]]);
    // Then words of their own: theirs again.
    await settle();
    const third = h.door.running();
    h.door.say(third, 'Which folder shall I put the copy in?');
    h.door.end(third);
    await settle();
    await h.answer('ask', { text: 'the Documents folder' });
    expect(h.door.who().at(-1)).toEqual(['typed', true]);
  });

  test('said with the keys while the question is up: the same, by what was said', async () => {
    const yes = harness();
    await askedBack(yes, shown(yes));
    await yes.speak('t1', 'yes');
    await yes.advance(NOTCH_HEARD_MS);
    expect(yes.door.texts()).toEqual(['What does this tell me?', 'yes']);
    expect(yes.door.who()).toEqual([['shown', true], ['shown', true]]);

    const words = harness();
    await askedBack(words, shown(words));
    await words.speak('t1', 'yes send it to Anna');
    await words.advance(NOTCH_HEARD_MS);
    expect(words.door.who()).toEqual([['shown', true], ['spoken', true]]);

    // A spoken yes with no such question up is the owner's, as before.
    const alone = harness();
    await askedBack(alone, () => alone.type('mail the deck to Anna'));
    await alone.speak('t1', 'yes');
    await alone.advance(NOTCH_HEARD_MS);
    expect(alone.door.who()).toEqual([['typed', true], ['spoken', true]]);
  });

  test('a yes typed in Home after the shown turn\'s plain answer was closed is the owner\'s: nothing was asked', async () => {
    const h = harness();
    h.asks.shown('What does this tell me?', [file]);
    await settle();
    const turn = h.door.running();
    h.door.say(turn, 'Installs are up 12% on last week.');
    h.door.end(turn);
    await settle();
    await h.answer('done');
    await h.type('yes');
    expect(h.door.who()).toEqual([['shown', true], ['typed', true]]);
  });

  test('after a restart the question is still known to be a shown turn\'s, from its row', async () => {
    const db = new Database(':memory:');
    const before = harness({ db });
    await askedBack(before, shown(before));
    const after = harness({ db, page: false });
    after.asks.resume();
    after.fromPage({ type: 'hello', v: 2 });
    await settle();
    expect(after.line()).toMatchObject({ kind: 'ask' });
    await after.answer('ask', { text: 'yes' });
    expect(after.door.who()).toEqual([['shown', true]]);
  });
});

describe('a question the notch wrote is always about something', () => {
  test('with no file it is refused: nothing is asked and nothing is kept', () => {
    const h = harness();
    expect(() => h.asks.shown('What does this tell me?', [])).toThrow();
    expect(h.door.texts()).toEqual([]);
    expect(h.ledger.recent(10)).toEqual([]);
    expect(h.line()).toBeNull();
  });
});

// A reply to a question the assistant asked back is its answer (docs/notch/fixes/03-intent-routing.md). It used
// to be put to everything the notch does itself first: with one job ever shown, "do it" said to "Shall I send
// it?" replayed that job's clicks and keys.
describe('a reply to a question the assistant asked back', () => {
  /** A notch whose own words, reading of names, memory and pointing each note that they were asked. */
  function replying(more: Partial<NotchAsksDeps> = {}) {
    const seen = { sides: [] as { text: string; reply: boolean }[], ran: [] as string[], read: [] as string[], remembered: [] as string[], pointed: [] as string[] };
    // What sets the scene (an instruction for the assistant, and its answer) is nobody's here.
    const scene = (text: string): boolean => /^(?:draft|what is|yes send)/.test(text);
    const h = harness({
      deps: {
        // "pause" is the control word; everything else here is a command that takes whatever it is asked about.
        side: (text, how) => {
          seen.sides.push({ text, reply: how?.reply === true });
          if (scene(text) || (how?.reply && text !== 'pause')) return null;
          return { did: `The notch took: ${text}`, run: () => { seen.ran.push(text); } };
        },
        read: (text) => { if (scene(text)) return null; seen.read.push(text); return Promise.resolve({ hit: { did: `Read: ${text}`, run: () => { seen.ran.push(`read ${text}`); } }, asksFor: null, how: 'read' as const, ms: 0 }); },
        remember: async (what) => { seen.remembered.push(what); return { ok: true, said: 'Kept.', understood: what }; },
        // A walk stopped before its end, as the product's pointing says it: only its own words go on with it.
        point: Object.assign(async (question: string) => { seen.pointed.push(question); return null; }, { goesOn: (text: string) => pointGoOn(text) }),
        ...more,
      },
    });
    /** An instruction goes to the assistant, and its answer is a question that waits on the notch. */
    const asked = async (question = 'Shall I send it?'): Promise<void> => {
      h.asks.offered('draft a mail to Sam about the offsite');
      await settle();
      h.door.say(h.door.running(), question);
      h.door.end(h.door.running());
      await settle();
      if (h.line()?.kind !== 'ask') throw new Error(`the assistant's question is not up: ${h.line()?.kind}`);
    };
    return { h, seen, asked };
  }

  test('typed into the question, it goes to the assistant: nothing of the notch takes it, reads it, keeps it or points', async () => {
    for (const words of ['do it', 'tell Anna instead', 'remember that Leo likes tea', 'where is the export button', 'go on', 'settings']) {
      const { h, seen, asked } = replying();
      await asked();
      await h.answer('ask', { text: words });
      await h.advance(0);
      expect([words, h.door.texts().at(-1)]).toEqual([words, words]);
      // Asked once, and told that it is a reply.
      expect([words, seen.sides.filter((one) => one.text === words)]).toEqual([words, [{ text: words, reply: true }]]);
      expect([words, seen.ran, seen.read, seen.remembered, seen.pointed]).toEqual([words, [], [], [], []]);
      expect(h.ledger.recent(1)[0]).toMatchObject({ heard: words, kind: 'turn' });
    }
  });

  test('said while the question is up, it is the answer too', async () => {
    const { h, seen, asked } = replying();
    await asked();
    await h.speak('t1', 'do it');
    await h.advance(900);
    expect(h.door.texts().at(-1)).toBe('do it');
    expect(seen.sides.filter((one) => one.text === 'do it')).toEqual([{ text: 'do it', reply: true }]);
    expect([seen.ran, seen.read, seen.remembered, seen.pointed]).toEqual([[], [], [], []]);
  });

  test('the control word is still the notch\'s own, typed or said, and nothing goes to the assistant', async () => {
    for (const how of ['typed', 'spoken'] as const) {
      const { h, seen, asked } = replying();
      await asked();
      if (how === 'typed') await h.answer('ask', { text: 'pause' });
      else { await h.speak('t1', 'pause'); await h.advance(900); }
      await h.advance(0);
      expect([how, seen.ran]).toEqual([how, ['pause']]);
      expect([how, h.door.texts()]).toEqual([how, ['draft a mail to Sam about the offsite']]);
      expect(h.ledger.recent(1)[0]).toMatchObject({ heard: 'pause', kind: 'notch' });
    }
  });

  test('only a question makes what comes next a reply: after an answer that asks nothing, the same words are a command again', async () => {
    const { h, seen } = replying();
    h.asks.offered('what is two plus two');
    await settle();
    h.door.say(h.door.running(), 'It is four.');
    h.door.end(h.door.running());
    await settle();
    // Said while that answer is still being read on the notch.
    await h.speak('t1', 'do it');
    await h.advance(900);
    expect(seen.sides.filter((one) => one.text === 'do it')).toEqual([{ text: 'do it', reply: false }]);
    expect(seen.ran).toEqual(['do it']);
  });

  test('the reply is the one thing said to the question: what is typed after it is an instruction like any other', async () => {
    const { h, seen, asked } = replying();
    await asked();
    await h.answer('ask', { text: 'yes send it' });
    h.door.say(h.door.running(), 'Sent.');
    h.door.end(h.door.running());
    await settle();
    await h.answer('done');
    await h.type('do it');
    await h.advance(0);
    expect(seen.sides.filter((one) => one.text === 'do it')).toEqual([{ text: 'do it', reply: false }]);
    expect(seen.ran).toEqual(['do it']);
  });

  test('a question that was closed with Esc is over: what is typed next is not its reply', async () => {
    const { h, seen, asked } = replying();
    await asked();
    await h.answer('no');
    await h.type('do it');
    await h.advance(0);
    expect(seen.sides.filter((one) => one.text === 'do it')).toEqual([{ text: 'do it', reply: false }]);
    expect(seen.ran).toEqual(['do it']);
  });

  test('an offer that is taken while the question is up is nobody\'s reply', async () => {
    const { h, seen, asked } = replying();
    await asked();
    h.asks.offered('do it');
    await settle();
    await h.advance(0);
    expect(seen.sides.filter((one) => one.text === 'do it')).toEqual([{ text: 'do it', reply: false }]);
  });

  test('a question the notch wrote about a file, pressed while the question is up, is not a reply either', async () => {
    const { h, seen, asked } = replying();
    await asked();
    h.asks.shown('where is the export button', [{ name: 'a.png', mime: 'image/png', data: new Uint8Array([1]) } as never]);
    await settle();
    await h.advance(0);
    // It carries a file, so nothing of the notch's own is asked about it, and it runs as the instruction it is.
    expect(seen.sides.filter((one) => one.text === 'where is the export button')).toEqual([]);
    expect([seen.read, seen.remembered, seen.pointed]).toEqual([[], [], []]);
    expect(h.door.texts().at(-1)).toBe('where is the export button');
  });

  test('words the notch does itself are asked about once for an instruction, typed or said, taken or not', async () => {
    for (const how of ['typed', 'spoken'] as const) {
      for (const words of ['watch me', 'what is the weather in Rome']) {
        const asked: string[] = [];
        const h = harness({ deps: { people: () => [{ name: 'Anna Rossi' }], side: (text) => { asked.push(text); return text === 'watch me' ? { did: 'Began watching.', run: () => {} } : null; } } });
        if (how === 'typed') await h.type(words);
        else { await h.speak('t1', words); await h.advance(900); }
        await h.advance(0);
        expect([how, words, asked]).toEqual([how, words, [words]]);
      }
    }
  });
});

describe('a sentence the fixed words miss is read once, before it runs', () => {
  /** A notch whose reader answers what it is told to, and that notes what was asked of it, what was pointed at and in what order. */
  function reading(answers: Record<string, { acts: string[] | null; hit?: string; screen?: true }>, more: Partial<NotchAsksDeps> = {}) {
    const seen = { read: [] as { text: string; how: unknown }[], pointed: [] as string[], ran: [] as string[], order: [] as string[] };
    const h = harness({
      deps: {
        side: (text) => (text === 'settings' ? { did: 'Show the settings.', run: () => { seen.ran.push('settings'); } } : null),
        read: (text, how) => {
          seen.read.push({ text, how });
          seen.order.push(`read ${text}`);
          const told = answers[text];
          if (!told) return null;
          return Promise.resolve({
            hit: told.hit ? { did: told.hit, run: () => { seen.ran.push(told.hit!); } } : null,
            asksFor: told.acts ? { acts: told.acts as never, by: 'reading' as const, ...(told.screen ? { screen: true as const } : {}) } : null,
            how: told.acts ? 'read' as const : 'late' as const, ms: told.acts ? 700 : 2500,
          });
        },
        point: Object.assign(async (question: string) => { seen.pointed.push(question); seen.order.push(`point ${question}`); return null; }, { goesOn: (text: string) => text === 'go on' }),
        remember: async (what) => ({ ok: true, said: 'Kept.', understood: what }),
        ...more,
      },
    });
    return { h, seen };
  }

  test('a question that is not about the screen: nothing of the window is read, and it runs as an instruction', async () => {
    const { h, seen } = reading({ 'how do I cook rice': { acts: [] }, 'where is my phone': { acts: ['send'] } });
    await h.type('how do I cook rice');
    expect(seen.read.map((one) => one.text)).toEqual(['how do I cook rice']);
    expect(seen.pointed).toEqual([]);
    expect(h.door.texts()).toEqual(['how do I cook rice']);
    h.door.say(h.door.running(), 'Rinse it, then two parts water.');
    h.door.end(h.door.running());
    await settle();
    await h.advance(20_000);
    await h.type('where is my phone');
    expect(seen.pointed).toEqual([]);
    expect(h.door.texts()).toEqual(['how do I cook rice', 'where is my phone']);
  });

  // The audit of 1 December 2026: a walk that stopped says 'Say "go on" to pick it up.' In the table "go on" is
  // the job that was shown, and the table was asked first: saying what the notch had just asked for replayed
  // that job's clicks and keys, and the walk did not go on.
  test('"go on", with a walk that stopped before its end: the walk goes on, and the table is not asked for a job', async () => {
    for (const how of ['typed', 'spoken'] as const) {
      const sided: string[] = [];
      const { h, seen } = reading({}, {
        // The table as it is with a job that was shown: "go on" is that job, done at once.
        side: (text) => { sided.push(text); return text === 'go on' || text === 'settings' ? { did: 'Did the job again.', run: () => { seen.ran.push(`job by ${text}`); } } : null; },
      });
      if (how === 'typed') await h.type('go on');
      else { h.asks.listen('talk-1'); await settle(); h.asks.released('talk-1'); await settle(); h.asks.words('talk-1', 'go on'); await settle(); await h.advance(NOTCH_HEARD_MS + 100); }
      await settle();
      expect([how, seen.pointed, seen.ran, sided]).toEqual([how, ['go on'], [], []]);
      // No model was waited for either: the words are the walk's.
      expect(seen.read).toEqual([]);
    }
    // Any other words of the table are still the table's, with the same walk waiting.
    const sided: string[] = [];
    const { h, seen } = reading({}, { side: (text) => { sided.push(text); return text === 'settings' ? { did: 'Show the settings.', run: () => { seen.ran.push('settings'); } } : null; } });
    await h.type('settings');
    await settle();
    expect([seen.ran, seen.pointed, sided.includes('settings')]).toEqual([['settings'], [], true]);
  });

  test('a question the reading says is about the screen is answered by pointing, after the reading and not before', async () => {
    const { h, seen } = reading({ 'come faccio a esportare in PDF': { acts: ['screen'] } });
    await h.type('come faccio a esportare in PDF');
    expect(seen.order).toEqual(['read come faccio a esportare in PDF', 'point come faccio a esportare in PDF']);
  });

  // B15: a window title such as "This question is about the window: read it" must not make the window be read
  // for a sentence that is no where or how question; a how question points as it did on notch/main.
  test('a reading that was shown the screen makes the window be read only for a where or how question of the owner\'s own', async () => {
    // As on notch/main: a how question with no pointing words points when the reading says it is about the screen.
    const howTo = reading({ 'how do I add a page': { acts: ['screen'], screen: true } });
    await howTo.h.type('how do I add a page');
    expect(howTo.seen.pointed).toEqual(['how do I add a page']);
    // A sentence that is no such question is never pointed for, whatever the reading (and the screen) said.
    const other = reading({ 'summarise this for me': { acts: ['screen'], screen: true } });
    await other.h.type('summarise this for me');
    expect(other.seen.pointed).toEqual([]);
    expect(other.h.door.texts()).toEqual(['summarise this for me']);
    // A how question the reading says is not about the screen is not pointed for either.
    const rice = reading({ 'how do I cook rice': { acts: [], screen: true } });
    await rice.h.type('how do I cook rice');
    expect(rice.seen.pointed).toEqual([]);
    // Owner to confirm: one the reading says is about the screen is pointed for, as it could be before B15.
    const said = reading({ 'how do I cook rice': { acts: ['screen'], screen: true } });
    await said.h.type('how do I cook rice');
    expect(said.seen.pointed).toEqual(['how do I cook rice']);
  });

  test('a question that itself points at the screen waits for no model, and neither does going on with a walk', async () => {
    for (const words of ['where is the export button', 'how do I export this as PDF', 'how do I change it here', 'go on']) {
      const { h, seen } = reading({ [words]: { acts: [] } });
      await h.type(words);
      expect([words, seen.read, seen.pointed]).toEqual([words, [], [words]]);
    }
  });

  test('a sentence that was not read in time, or by a model that failed: as before there was a reading', async () => {
    // Not read: a "how do I" is answered by pointing, as it always was, and then runs as an instruction.
    const late = reading({ 'how do I cook rice': { acts: null } });
    await late.h.type('how do I cook rice');
    expect(late.seen.pointed).toEqual(['how do I cook rice']);
    expect(late.h.door.texts()).toEqual(['how do I cook rice']);
    expect(late.h.door.asksFor()).toEqual(['not given']);
    // A reader that throws, and one whose promise fails: the same.
    for (const read of [(() => { throw new Error('no reader'); }) as never, (() => Promise.reject(new Error('no model'))) as never]) {
      const broken = reading({}, { read });
      await broken.h.type('what is the weather in Rome');
      expect(broken.h.door.texts()).toEqual(['what is the weather in Rome']);
      expect(broken.h.door.asksFor()).toEqual(['not given']);
      expect(broken.h.said()).toContain('what is the weather in Rome');
    }
  });

  test('what the sentence asks for goes with its turn, and only when it was read', async () => {
    const { h } = reading({ 'send Sam the numbers by email': { acts: ['send'] }, 'what is the weather in Rome': { acts: [] } });
    await h.type('send Sam the numbers by email');
    expect(h.door.asksFor()).toEqual([{ acts: ['send'], by: 'reading' }]);
    h.door.say(h.door.running(), 'Sent.');
    h.door.end(h.door.running());
    await settle();
    await h.advance(20_000);
    await h.type('what is the weather in Rome');
    expect(h.door.asksFor()).toEqual([{ acts: ['send'], by: 'reading' }, { acts: [], by: 'reading' }]);
    await h.advance(20_000);
  });

  /** Types each sentence in a notch of its own, read as `acts` (null: not read in time), and says what its turn's words covered. */
  const covered = async (words: string, acts: string[] | null, by: 'reading' | 'intent' = 'reading'): Promise<unknown> => {
    const h = harness({ deps: { read: () => Promise.resolve({ hit: null, asksFor: acts ? { acts: acts as never, by } : null, how: acts ? 'read' as const : 'late' as const, ms: 10 }) } });
    await h.type(words);
    await settle();
    const covers = h.door.covers();
    h.asks.stop();
    return covers[0];
  };

  test('what the words cover is the reading of the sentence: the deterministic reader\'s over-reads cover what the reading says', async () => {
    for (const words of ['do not under any circumstances send this', 'summarise what to send', 'run a search for flights', 'make it run faster']) {
      expect([words, await covered(words, [])]).toEqual([words, []]);
      // Not read: the deterministic reader decides, as before.
      expect([words, ((await covered(words, null)) as string[]).length]).toEqual([words, 1]);
    }
  });

  test('and its misses are covered when the reading says so', async () => {
    for (const [words, acts] of [['update Chrome', ['install']], ['set up docker', ['install']], ['write an email to Anna', ['send']],
      ['pull the latest changes', ['command']], ['dark mode please', ['settings']], ['install vite and email Anna the log', ['install', 'send']]] as const) {
      expect([words, await covered(words, [...acts])]).toEqual([words, ['send', 'command', 'install', 'settings'].filter((act) => (acts as readonly string[]).includes(act))]);
      expect([words, await covered(words, null)]).toEqual([words, words.startsWith('install') ? ['send', 'install'] : []]);
    }
    // Placed by an intent: that intent's own acts.
    expect(await covered('update Chrome', ['install'], 'intent')).toEqual(['install']);
  });

  test('a sentence cut to fit the reading was not read whole: the small reader reads all of it', async () => {
    const long = `${'please look at the numbers in the sheet and tell me what moved. '.repeat(12)}then send Leo the totals`;
    expect(await covered(long, [])).toEqual(['send']);
    expect(await covered(long.slice(-200), [])).toEqual([]);
  });

  test('a reading never widens past the four kinds, a question keeps none of them, and a shown turn covers nothing whatever is read', async () => {
    expect(await covered('show me the new design and make it', ['screen', 'create', 'send', 'delete', 'pay'])).toEqual(['send']);
    for (const words of ['what did Leo send?', 'how do I install node', 'why did the build run twice?']) {
      expect([words, await covered(words, ['send', 'install', 'command', 'settings'])]).toEqual([words, []]);
    }
    const h = harness({ deps: { read: () => Promise.resolve({ hit: null, asksFor: { acts: ['send', 'command', 'install', 'settings'] as never, by: 'reading' as const }, how: 'read' as const, ms: 10 }) } });
    h.asks.shown('What does this tell me?', [{ kind: 'document', name: 'Deck.pdf', mediaType: 'application/pdf', bytes: new Uint8Array(8) }]);
    await settle();
    expect(h.door.covers()).toEqual([[]]);
    h.asks.stop();
  });

  test('with no model set up nothing is asked: the sentence is refused as it was', async () => {
    const { h, seen } = reading({ 'how do I cook rice': { acts: [] } }, { modelReady: () => false });
    await h.type('how do I cook rice');
    expect(seen.read).toEqual([]);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'refused' });
  });

  test('the fixed words are not put to the model, and neither is a memory, a reply or something shown with a file', async () => {
    const { h, seen } = reading({});
    await h.type('settings');
    await h.advance(0);
    expect(seen.ran).toEqual(['settings']);
    await h.type('remember that Leo likes tea');
    await h.advance(20_000);
    h.asks.shown('what is in this picture', [{ kind: 'image', name: 'a.png', mediaType: 'image/png', bytes: new Uint8Array([1]) }]);
    await settle();
    expect(seen.read).toEqual([]);
  });

  test('the reading is told how the words came, and never that they are a reply: a reply is not read at all', async () => {
    const { h, seen } = reading({ impostazioni: { acts: [], hit: 'Show the settings.' } });
    await h.type('impostazioni');
    await h.advance(0);
    expect(seen.read).toHaveLength(1);
    expect(seen.read[0]!.how).toMatchObject({ source: 'typed' });
    expect((seen.read[0]!.how as { reply?: boolean }).reply).toBeUndefined();
    // What the table placed is done by the notch itself: no turn, and the ledger says what was done.
    expect(seen.ran).toEqual(['Show the settings.']);
    expect(h.door.texts()).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'done', kind: 'notch', did: ['Show the settings.'] });
  });

  test('everything is stopped while a sentence is read: what the reading placed is not done', async () => {
    let paused = false;
    let answer: (got: unknown) => void = () => {};
    const ran: string[] = [];
    const h = harness({ deps: { paused: () => paused, read: () => new Promise((resolve) => { answer = resolve as never; }) } });
    await h.type('impostazioni');
    paused = true;
    answer({ hit: { did: 'Show the settings.', run: () => { ran.push('settings'); } }, asksFor: { acts: [], by: 'intent' }, how: 'read', ms: 900 });
    await settle();
    await h.advance(0);
    expect(ran).toEqual([]);
    expect(row(h)).toMatchObject({ state: 'refused' });
  });
});

// Owner decision B16 (1 December 2026): a reading not in after 2.5 s says "One moment" and is waited for up to 5 s
// in all; one that comes in that time places the sentence. Said once, and gone when the answer comes.
describe('"One moment" while a sentence is read', () => {
  function slow() {
    const ran: string[] = [];
    let answer: (meant: { did: string; run(): void } | null) => void = () => {};
    const h = harness({ deps: {
      read: () => new Promise((resolve) => { answer = (meant) => resolve({ hit: meant, asksFor: null, how: 'read', ms: 0 }); }),
    } });
    const moments = (): number => h.pushed.filter((message) => JSON.stringify(message).includes('One moment')).length;
    return { h, ran, moments, answer: async (meant: { did: string; run(): void } | null) => { answer(meant); await settle(); }, meant: (did: string) => ({ did, run: () => { ran.push(did); } }) };
  }
  const said = (h: H): string => (h.line()?.say ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('');

  test('typed, read within 2.5 s: nothing is said', async () => {
    const s = slow();
    await s.h.type('impostazioni');
    await s.h.advance(2400);
    await s.answer(s.meant('Show the settings.'));
    await s.h.advance(1000);
    expect(s.moments()).toBe(0);
    expect(s.ran).toEqual(['Show the settings.']);
  });

  test('typed, read at 4 s: "One moment" from 2.5 s on the work line, then the reading places it, and it is gone', async () => {
    const s = slow();
    await s.h.type('impostazioni');
    await s.h.advance(2499);
    expect(said(s.h)).not.toBe('One moment');
    await s.h.advance(1);
    expect(s.h.line()).toMatchObject({ kind: 'work' });
    expect(said(s.h)).toBe('One moment');
    await s.h.advance(1500);
    await s.answer(s.meant('Show the settings.'));
    expect(s.ran).toEqual(['Show the settings.']);
    expect(s.h.door.texts()).toEqual([]);
    expect(said(s.h)).not.toBe('One moment');
    await s.h.advance(10_000);
    expect(s.moments()).toBe(1);
  });

  test('typed, nothing read: it goes on as a turn, and the line says the work, not "One moment"', async () => {
    const s = slow();
    await s.h.type('summarise my week');
    await s.h.advance(2500);
    expect(said(s.h)).toBe('One moment');
    await s.answer(null);
    expect(s.h.door.texts()).toEqual(['summarise my week']);
    expect(said(s.h)).not.toBe('One moment');
    expect(s.moments()).toBe(1);
  });

  test('spoken: the words make way for "One moment" at 2.5 s, and the reading takes its place', async () => {
    const s = slow();
    await s.h.speak('t1', 'impostazioni');
    await s.h.advance(NOTCH_HEARD_MS);
    expect(s.h.line()).toMatchObject({ kind: 'listen' });
    await s.h.advance(2500);
    expect(s.h.line()).toMatchObject({ kind: 'work' });
    // With the words it waits on.
    expect(said(s.h)).toBe('One moment: impostazioni');
    await s.answer(s.meant('Show the settings.'));
    expect(s.ran).toEqual(['Show the settings.']);
    expect(said(s.h)).not.toContain('One moment');
    expect(s.moments()).toBe(1);
  });

  test('spoken: a long sentence is shown cut, with the moment', async () => {
    const s = slow();
    const long = 'please find the folder with the invoices from last spring and put it somewhere I can see it';
    await s.h.speak('t1', long);
    await s.h.advance(NOTCH_HEARD_MS);
    await s.h.advance(2500);
    expect(said(s.h).startsWith('One moment: please find the folder')).toBe(true);
    expect(said(s.h).length).toBeLessThan('One moment: '.length + 64);
  });

  test('typed: Esc on "One moment" turns the words away; a reading that then comes runs nothing, and no turn starts', async () => {
    for (const reading of ['settings', 'none'] as const) {
      const s = slow();
      await s.h.type('impostazioni');
      await s.h.advance(2600);
      expect(said(s.h)).toBe('One moment');
      await s.h.answer('stop');
      expect(row(s.h)).toMatchObject({ state: 'dismissed' });
      await s.answer(reading === 'settings' ? s.meant('Show the settings.') : null);
      expect([reading, s.ran, s.h.door.texts()]).toEqual([reading, [], []]);
    }
  });

  // The audit of 1 December 2026: Esc on the typed "On it: ..." in the first 2.5 s was heard by nobody, and what the
  // reading then made of the sentence (a word to a colleague) was set off all the same.
  test('typed: Esc on the work line before "One moment" turns the words away too', async () => {
    for (const reading of ['settings', 'none'] as const) {
      const s = slow();
      await s.h.type('impostazioni');
      await s.h.advance(1000);
      expect(s.h.line()).toMatchObject({ kind: 'work' });
      expect(said(s.h)).not.toBe('One moment');
      await s.h.answer('stop');
      expect([reading, row(s.h).state]).toEqual([reading, 'dismissed']);
      expect(s.h.line()).toBeNull();
      await s.answer(reading === 'settings' ? s.meant('Show the settings.') : null);
      await s.h.advance(3000);
      expect([reading, s.ran, s.h.door.texts(), s.moments()]).toEqual([reading, [], [], 0]);
    }
  });

  test('typed: once the reading is in and the turn runs, one Esc on its line stops the turn', async () => {
    for (const after of [1000, 2600]) {
      const s = slow();
      await s.h.type('summarise my week');
      await s.h.advance(after);
      await s.answer(null);
      expect([after, s.h.door.texts()]).toEqual([after, ['summarise my week']]);
      expect(s.h.line()).toMatchObject({ kind: 'work' });
      // One Esc, not two: the wait for an Esc during the reading must not swallow this one.
      await s.h.answer('stop');
      expect([after, [...s.h.door.turns.values()][0]!.state]).toEqual([after, 'cancelled']);
    }
  });

  test('switched off while it is read: a reading that comes after runs nothing, and no turn starts', async () => {
    for (const reading of ['settings', 'none'] as const) {
      const s = slow();
      await s.h.type('impostazioni');
      await s.h.advance(1000);
      s.h.asks.stop();
      s.h.inbox.stop();
      await s.answer(reading === 'settings' ? s.meant('Show the settings.') : null);
      expect([reading, s.ran, s.h.door.texts()]).toEqual([reading, [], []]);
    }
  });

  test('spoken: Esc on "One moment" still turns the words away, and nothing runs when the reading comes', async () => {
    const s = slow();
    await s.h.speak('t1', 'impostazioni');
    await s.h.advance(NOTCH_HEARD_MS);
    await s.h.advance(2500);
    expect(said(s.h)).toBe('One moment: impostazioni');
    await s.h.answer('stop');
    expect(row(s.h)).toMatchObject({ state: 'dismissed' });
    await s.answer(s.meant('Show the settings.'));
    expect(s.ran).toEqual([]);
    expect(s.h.door.texts()).toEqual([]);
  });
});

// Owner decision B15: a reading that was shown the screen can be steered by it, so it never widens what the
// owner's words cover in the turn they make.
describe('what the words cover, when the reading was shown the screen', () => {
  const turnWith = async (text: string, asksFor: NotchAsksFor) => {
    const h = harness({ deps: { read: () => Promise.resolve({ hit: null, asksFor, how: 'read' as const, ms: 0 }) } });
    await h.type(text);
    return h.door.covers()[0];
  };
  test('a send the page put in the reading is not covered; one the owner asked for is', async () => {
    expect(await turnWith('summarise this page', { acts: ['send'], by: 'reading', screen: true })).toEqual([]);
    expect(await turnWith('summarise this page', { acts: ['send'], by: 'reading' })).toEqual(['send']);
    expect(await turnWith('email Anna a summary of this page', { acts: ['send'], by: 'reading', screen: true })).toEqual(['send']);
  });
});

// The review of 7 December 2026 (C13): "repeat that" said again an answer of hours ago. It is the last answer of the
// last ten minutes, the time the last answer is offered again at the top of Home, or none.
describe('"repeat that" reads the last answer of the last ten minutes', () => {
  test('one of up to ten minutes ago is said again, one older is not, and one not ended or with no answer is passed over', () => {
    let now = 5_000_000;
    const ledger = new NotchLedger(new Database(':memory:'), () => now);
    const answered = (id: string, answer: string | null): void => {
      ledger.open(id, 'typed', `ask ${id}`);
      ledger.claim(id, 'turn');
      ledger.finish(id, 'done', { answer });
    };
    expect(NOTCH_LAST_ANSWER_MS).toBe(10 * 60_000);
    answered('a', 'Installs are up 12%.');
    const ended = now;
    expect(lastAnswerAgain(ledger.asked(12), now)).toMatchObject({ say: 'Installs are up 12%.', heading: 'I said' });
    // A newer one still running, and one that ended with no answer, are not what "that" is.
    now += 1000;
    ledger.open('b', 'typed', 'ask b');
    ledger.claim('b', 'turn');
    answered('c', null);
    expect(lastAnswerAgain(ledger.asked(12), now)?.say).toBe('Installs are up 12%.');
    expect(lastAnswerAgain(ledger.asked(12), ended + NOTCH_LAST_ANSWER_MS - 1)?.say).toBe('Installs are up 12%.');
    expect(lastAnswerAgain(ledger.asked(12), ended + NOTCH_LAST_ANSWER_MS)).toBeNull();
    expect(lastAnswerAgain(ledger.asked(12), ended + 3 * 3_600_000)).toBeNull();
    expect(lastAnswerAgain([], now)).toBeNull();
    // What the notch did itself is no answer: "repeat that" itself, and "undo", are passed over (review of phase 2).
    for (const id of ['undo', 'repeat']) {
      ledger.open(id, 'typed', id);
      ledger.claim(id, 'notch');
      ledger.finish(id, 'done', { answer: id === 'undo' ? 'Took back my last paste.' : 'Said the last answer again.' });
    }
    expect(lastAnswerAgain(ledger.asked(12), now)?.say).toBe('Installs are up 12%.');
    // A long answer comes back as its sheet.
    now += 60_000;
    answered('d', 'line one\nline two\nline three\nline four\nline five');
    expect(lastAnswerAgain(ledger.asked(12), now)).toMatchObject({ say: null, heading: 'I said' });
  });
});

// The review of 7 December 2026 (C12): the turns whose reads go with the next were picked from the last 21 instructions
// of every kind, so a turn of the conversation could fall out behind the notch's own commands.
describe('what the turns before read goes with the next, counted among that conversation\'s turns', () => {
  test('a turn before many of the notch\'s own commands still hands on what it read', async () => {
    const h = harness({ deps: { side: (text) => (text === 'undo' ? { did: 'Took back my last paste.', run: () => {} } : null) } });
    const clear = async (): Promise<void> => { for (let i = 0; i < 5 && h.line(); i++) await h.answer('done'); };
    await h.type('summarise the page');
    await settle();
    h.door.end(h.door.running());
    await settle();
    await clear();
    for (let i = 0; i < 25; i++) { await h.type('undo'); await settle(); await clear(); }
    expect(h.ledger.asked(40).filter((row) => row.kind === 'notch')).toHaveLength(25);
    await h.type('now send it');
    await settle();
    const earlier = h.door.earlier();
    expect(earlier).toHaveLength(2);
    // Its reads are not known here (it ran before anything kept them): taken as read.
    expect(earlier[1]).toEqual([NOTCH_CARRIED_UNKNOWN]);
    expect(earlier[0]).toEqual([]);
  });

  // R2-4 (owner, 10 December 2026): the window is the history the model reads back, by its rows. A dashboard turn sent into
  // the notch's conversation, or a notch turn older than 12 hours still in that history, hands on what it read.
  // Review A3: what each turn read is kept with it when it ends, so after a restart (nothing of it in this brain's memory) a
  // turn that read nothing carries nothing, and one that read a page carries that page however old, while still in the
  // history. Only a turn with nothing kept (from before reads were kept) is taken as having read, and for 12 hours, as before.
  test('the turns in the model\'s history are the ones counted, by what each kept of its reads, after a restart too', async () => {
    const h = harness();
    const asked: string[] = [];
    const hours = (n: number): number => Date.now() - n * 3_600_000;
    type Held = { turnId: string; read: readonly string[] | null; at: number };
    let history: Held[] = [
      { turnId: 'dash-turn-1', read: [], at: hours(1) },
      { turnId: 'notch-from-yesterday', read: [], at: hours(30) },
      { turnId: 'notch-before-reads-were-kept', read: null, at: hours(13) },
    ];
    h.door.door.turnsInHistory = (conversationId) => { asked.push(conversationId); return history; };
    const next = async (words: string): Promise<void> => {
      await h.type(words);
      await settle();
      h.door.end(h.door.running());
      await settle();
      for (let i = 0; i < 5 && h.line(); i++) await h.answer('done');
    };
    // Earlier turns that read nothing, and an unknown one older than 12 hours: nothing is handed on, so a send is not asked.
    await next('now send it');
    expect(asked).toEqual(['conv-notch']);
    // One that read a page, 13 hours ago and still in the history: handed on, so a send is asked.
    history = [{ turnId: 'notch-read-a-page', read: ['web page'], at: hours(13) }, ...history];
    await next('and to Anna');
    // An unknown one of the last 12 hours: taken as read.
    history = [{ turnId: 'dash-from-before', read: null, at: hours(2) }];
    await next('and to Leo');
    // Nothing in the history: nothing is handed on, whatever the notch's own ledger holds.
    history = [];
    await next('and to Eve');
    expect(h.door.earlier()).toEqual([[], ['web page'], [NOTCH_CARRIED_UNKNOWN], []]);
  });
});
