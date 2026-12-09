/**
 * Esc twice on the notch is the product's own pause, and the notch shows the
 * pause whoever made it.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ApprovalManager } from '../authority/approval.ts';
import { EmergencyController, setActiveEmergencyController } from '../authority/emergency.ts';
import { CommitmentExecutor } from '../daemon/commitment-executor.ts';
import { createCommitment, findCommitments } from '../vault/commitments.ts';
import { closeDb, initDatabase } from '../vault/schema.ts';
import { NOTCH_FIXTURE_ORIGIN } from './fixtures.ts';
import type { NotchAnswerAct, NotchLine, NotchToPage } from './protocol.ts';
import { getDb } from '../vault/schema.ts';
import { notchPauseWords, pauseWord } from './pause.ts';
import { attachNotchReal } from './real.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface } from './surface.ts';
import type { NotchSurfacePort } from './surface.ts';

beforeEach(() => initDatabase(':memory:', { quiet: true }));
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  setActiveEmergencyController(null);
  closeDb();
});

const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function harness(options: { start?: 'paused' | 'killed' } = {}) {
  const controller = new EmergencyController();
  setActiveEmergencyController(controller);
  if (options.start === 'paused') controller.pause();
  if (options.start === 'killed') controller.kill();
  const executor = new CommitmentExecutor('aggressive');
  controller.subscribe((state) => executor.onEmergency(state));
  executor.onEmergency(controller.getState());
  const log: string[] = [];
  executor.setOriginRunner(NOTCH_FIXTURE_ORIGIN, () => { log.push('ran'); return 'ok'; });
  const pushed: NotchToPage[] = [];
  let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
  const port: NotchSurfacePort = {
    dispatchRPC(_sidecarId, _method, params) { pushed.push((params as { message: NotchToPage }).message); return Promise.resolve({}); },
    onEvent(listener) { onEvent = listener; },
    onSidecarDisconnected() {},
  };
  const surface = new NotchSurface(port, () => {});
  const fromPage = (message: unknown): void => onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  const approvals = new ApprovalManager();
  const real = attachNotchReal(surface, {
    approvalManager: approvals,
    approve: async () => ({ status: 'already_decided' }), deny: async () => ({ status: 'already_decided' }), withdraw: async () => ({ status: 'already_decided' }),
    emergency: controller,
    promises: { executor, kept: () => findCommitments({ status: 'completed' }) },
    lookMs: 3_600_000,
    log: () => {},
  });
  executor.start();
  cleanup.push(() => { real.stop(); executor.stop(); });
  fromPage({ type: 'hello', v: 2 });
  const line = (): NotchLine | null => surface.current().line;
  return {
    controller, executor, real, approvals, pushed, log, line, fromPage,
    said: (): string => (line()?.say ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join(''),
    count: (): number => surface.current().count,
    faces: (): string[] => pushed.flatMap((m) => ((m.type === 'patch' || m.type === 'state') && m.face ? [m.face] : [])),
    async stop(): Promise<void> { fromPage({ type: 'stop' }); await settle(); },
    async open(): Promise<void> { fromPage({ type: 'open' }); await settle(); },
    async answer(act: NotchAnswerAct): Promise<void> { fromPage({ type: 'answer', id: line()!.id, act }); await settle(); },
    async ask(): Promise<void> {
      approvals.createRequest({ agentId: 'a', agentName: 'PA', toolName: 'write_file', toolArguments: {}, actionCategory: 'write_data',
        urgency: 'normal', reason: 'Write the note', context: JSON.stringify({ intent: 'Write file' }) });
      real.approvals.sync();
      await settle();
    },
  };
}

describe('Esc twice', () => {
  test('pauses Jarvis itself, says so, and rests with its eyes closed', async () => {
    const h = harness();
    await h.stop();
    expect(h.controller.getState()).toBe('paused');
    expect(h.said()).toBe('Everything is stopped. Nothing runs until you wake me.');
    expect(h.faces()).toEqual(['closed']);
    await h.answer('done');
    expect(h.line()).toBeNull();
  });

  test('takes what was on the notch back to the count, and what arrives while stopped stays quiet', async () => {
    const h = harness();
    await h.ask();
    expect(h.line()?.kind).toBe('offer');
    await h.stop();
    await h.answer('done');
    expect(h.line()).toBeNull();
    expect(h.count()).toBe(1);
    await h.ask();
    expect(h.line()).toBeNull();
    expect(h.count()).toBe(2);
  });

  test('a yes at rest wakes it: Jarvis resumes, the eyes open, and one thing that waited speaks', async () => {
    const h = harness();
    await h.stop();
    await h.answer('done');
    await h.ask();
    await h.open();
    expect(h.controller.getState()).toBe('normal');
    expect(h.faces()).toEqual(['closed', 'idle']);
    // The approval that arrived while everything was stopped gets its say.
    expect(h.line()?.kind).toBe('offer');
    expect(h.line()?.unasked).toBe(true);
  });

  test('with nothing waiting, waking says so', async () => {
    const h = harness();
    await h.stop();
    await h.answer('done');
    await h.open();
    expect(h.said()).toBe('Awake. Going on from where things were.');
  });

  test('pressed again while stopped, it says so again and changes nothing', async () => {
    const h = harness();
    await h.stop();
    await h.answer('done');
    await h.stop();
    expect(h.controller.getState()).toBe('paused');
    expect(h.said()).toBe('Everything is stopped. Nothing runs until you wake me.');
  });
});

describe('the pause, whoever made it', () => {
  test('paused from the tray or the dashboard, the notch shows it; resumed there, it wakes', async () => {
    const h = harness();
    h.controller.pause();
    await settle();
    expect(h.said()).toBe('Everything is stopped. Nothing runs until you wake me.');
    await h.answer('done');
    h.controller.resume();
    await settle();
    expect(h.said()).toBe('Awake. Going on from where things were.');
    expect(h.faces()).toEqual(['closed', 'idle']);
  });

  test('a brain that starts paused shows closed eyes to the page that comes up, and says nothing', async () => {
    const h = harness({ start: 'paused' });
    expect(h.line()).toBeNull();
    expect(h.pushed.find((m) => m.type === 'state')).toMatchObject({ type: 'state', line: null, face: 'closed' });
    await h.open();
    expect(h.controller.getState()).toBe('normal');
  });

  test('a promise whose fuse was burning leaves, does not run while stopped, and its fuse comes back on waking', async () => {
    const h = harness();
    const c = createCommitment('Send Anna the pricing', { when_due: Date.now() - 1000, created_from: NOTCH_FIXTURE_ORIGIN });
    h.executor.checkAndAnnounce();
    await settle();
    expect(h.line()?.kind).toBe('send');
    await h.stop();
    expect(h.line()?.kind).toBe('say');
    await h.answer('done');
    await (h.executor as unknown as { fireExecution(id: string): Promise<void> }).fireExecution(c.id);
    expect(h.log).toEqual([]);
    await h.open();
    expect(h.line()?.kind).toBe('send');
    expect(h.said()).toContain('Doing what I promised: Send Anna the pricing');
  });

  test('stopped with Kill is not a pause: the notch says where it is reset, and a yes wakes nothing', async () => {
    const h = harness();
    h.controller.kill();
    await settle();
    expect(h.said()).toBe('Stopped with Kill. Reset it in the dashboard, under Authority.');
    await h.answer('done');
    await h.open();
    expect(h.controller.getState()).toBe('killed');
    expect(h.said()).toBe('Stopped with Kill. Reset it in the dashboard, under Authority.');
    await h.answer('done');
    h.controller.reset();
    await settle();
    expect(h.faces().at(-1)).toBe('idle');
  });
});

describe('pass 12: the stop is seen as well as said', () => {
  test('it shakes for the stop and zips its lip, and stretches awake when it is woken', async () => {
    const h = harness();
    const acts = (): Record<string, unknown>[] => h.pushed.filter((m) => m.type === 'effect').map(({ type: _type, seq: _seq, ...rest }) => rest);
    await h.stop();
    expect(acts()).toEqual([{ gesture: 'shake', lip: 'zip' }]);
    await h.answer('done');
    await h.open();
    expect(h.controller.getState()).toBe('normal');
    expect(acts()).toEqual([{ gesture: 'shake', lip: 'zip' }, { gesture: 'wake' }]);
  });
});

// "Pause" used to be an instruction for the assistant, typed or said: only Esc twice paused
// (docs/notch/fixes/03-intent-routing.md).
describe('"pause", typed or said', () => {
  test('the word is the whole of the sentence, in English and Italian', () => {
    for (const said of ['pause', 'Pause.', 'PAUSE!', 'pause everything', 'Jarvis, pause', 'ok pause please', 'pause yourself', 'pausa', 'Pausa tutto', 'mettiti in pausa', 'metti in pausa, per favore']) expect([said, pauseWord(said)]).toEqual([said, true]);
    for (const said of ['', 'stop', 'pause the music', 'pause the video and tell me what he said', 'pause for a second', 'do not pause', 'pauses', 'pausa pranzo', 'unpause', 'pause it', 'what does pause do?']) expect([said, pauseWord(said)]).toEqual([said, false]);
  });

  // The owner, 25 November 2026: a command has to work however it is said. "Can you pause" was held to be no
  // pause (it stood in the list above until 2 December 2026): of fourteen ordinary ways to say it eleven went to
  // the assistant, and no model reads this word (the audit of 1 December 2026). The polite words around it are
  // let in now. It is still the whole of the sentence: nothing that says what to pause.
  test('said as people say it, with polite words around it, it is still the word', () => {
    for (const said of ['can you pause', 'Could you please pause everything?', 'ok so pause', 'pause now thanks', 'I need you to pause', 'would you mind pausing', 'pause everything for now', 'hold on, pause',
      'Pillow, pause', 'um pause', 'just pause', 'pause, please', 'hey pause for me', 'per favore, pausa']) expect([said, pauseWord(said)]).toEqual([said, true]);
    for (const said of ['can you pause the video', 'could you pause the upload please', 'pause and then send it', "don't pause", 'can you not pause', 'pause for a second and think about it', 'would you pause the music for me',
      'I need you to pause the campaign', 'pause it']) expect([said, pauseWord(said)]).toEqual([said, false]);
    // The review of 7 December 2026 (C6): the speaker's own wish is not asked of the notch. "I want to pause" may be
    // about a break of his own, and it stopped everything. Asked of the notch, it is still the word.
    for (const said of ['I want to pause', 'I need to pause', "I'd like to pause", 'I would like to pause everything', 'ok I want to pause', 'I want to stop everything']) expect([said, pauseWord(said)]).toEqual([said, false]);
    for (const said of ['I want you to pause', "I'd like you to pause", 'I need you to stop everything']) expect([said, pauseWord(said)]).toEqual([said, true]);
  });

  // The owner, 3 December 2026, asked whether "stop everything" should stop everything, as "pause" does: yes.
  // Until then it went to the assistant as an instruction, and only "pause" and Esc twice stopped everything.
  test('"stop everything" is the pause, however it is said, in English and Italian; "stop" with something to stop named is not', () => {
    for (const said of ['stop everything', 'Stop everything.', 'STOP EVERYTHING!', 'stop it all', 'stop all of it', 'stop all', 'can you stop everything', 'ok stop everything now', 'Pillow, stop everything please',
      'I need you to stop everything', 'stop everything right now', 'ferma tutto', 'Ferma tutto!', 'ferma tutto adesso', 'fermati tutto', 'blocca tutto subito']) expect([said, pauseWord(said)]).toEqual([said, true]);
    for (const said of ['stop', 'stop it', 'stop that', 'stop the music', 'stop everything from syncing', 'stop everything in the queue', 'stop all the downloads', 'stop all notifications', "don't stop everything",
      'stop everything and send Leo the file', 'why did you stop everything', 'ferma tutto il resto', 'ferma la musica']) expect([said, pauseWord(said)]).toEqual([said, false]);
  });

  test('it is the control word of the table: before everything, still asked in a reply, and nothing happens until it is run', () => {
    let state: 'normal' | 'paused' = 'normal';
    const [word] = notchPauseWords({ getState: () => state, pause: () => { state = 'paused'; } }, () => {}).intents();
    expect(word).toMatchObject({ id: 'pause.all', band: 'control', act: 'none', inReply: true });
    const hit = word!.match('pause');
    expect(hit?.did).toBe('Stopped everything.');
    expect(state).toBe('normal');
    hit!.run();
    expect(state as string).toBe('paused');
    // Stopped already: it takes nothing. What is said then is turned away where it arrives.
    expect(word!.match('pause')).toBeNull();
  });

  /** The real notch with the product's own pause, something to type into, and no model at all. */
  function typing(options: { emergency?: boolean } = {}) {
    const controller = new EmergencyController();
    setActiveEmergencyController(controller);
    let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
    const port: NotchSurfacePort = { dispatchRPC: () => Promise.resolve({}), onEvent(listener) { onEvent = listener; }, onSidecarDisconnected() {} };
    const surface = new NotchSurface(port, () => {});
    const fromPage = (message: unknown): void => onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
    const submitted: string[] = [];
    const real = attachNotchReal(surface, {
      approvalManager: new ApprovalManager(),
      approve: async () => ({ status: 'already_decided' }), deny: async () => ({ status: 'already_decided' }), withdraw: async () => ({ status: 'already_decided' }),
      ...(options.emergency === false ? {} : { emergency: controller }),
      asks: {
        db: getDb(), modelReady: () => false, talkPort: { onEvent() {} }, stt: () => null,
        turns: () => ({ ready: () => true, conversation: () => 'conv-notch', submit(turn: { text: string }) { submitted.push(turn.text); }, cancel() {}, onEvent: () => () => {}, look: () => null, mark() {} }) as never,
      },
      lookMs: 3_600_000,
      log: () => {},
    });
    cleanup.push(() => real.stop());
    fromPage({ type: 'hello', v: 2 });
    const line = (): NotchLine | null => surface.current().line;
    const wait = async (): Promise<void> => { for (let round = 0; round < 4; round++) { await settle(); await new Promise((resolve) => setTimeout(resolve, 2)); } };
    return {
      controller, real, submitted, line,
      said: (): string => (line()?.say ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join(''),
      async type(words: string): Promise<void> {
        fromPage({ type: 'open' });
        await wait();
        if (line()?.kind !== 'ask') throw new Error(`Home is not open: ${line()?.kind}`);
        fromPage({ type: 'answer', id: line()!.id, act: 'ask', text: words });
        await wait();
      },
      async say(words: string): Promise<void> {
        real.asks!.listen('t1');
        await wait();
        real.asks!.released('t1');
        real.asks!.words('t1', words);
        await wait();
      },
    };
  }

  test('typed with no model set up, it pauses Jarvis itself and the notch says so', async () => {
    const h = typing();
    await h.type('pause');
    expect(h.controller.getState()).toBe('paused');
    expect(h.said()).toBe('Everything is stopped. Nothing runs until you wake me.');
    expect(h.submitted).toEqual([]);
  });

  test('said, it pauses too', async () => {
    const h = typing();
    await h.say('Pausa.');
    for (let round = 0; round < 60 && h.controller.getState() !== 'paused'; round++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.controller.getState()).toBe('paused');
  });

  test('a sentence with the word in it pauses nothing', async () => {
    const h = typing();
    await h.type('pause the music');
    expect(h.controller.getState()).toBe('normal');
  });

  test('on a notch that was given no pause, the word is an instruction like any other', async () => {
    const h = typing({ emergency: false });
    await h.type('pause');
    expect(h.controller.getState()).toBe('normal');
    // No model: it is refused as any instruction is.
    expect(h.said()).toContain('No model is set up yet');
  });
});
