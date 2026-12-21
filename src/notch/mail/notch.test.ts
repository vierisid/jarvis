/**
 * The mail line on the notch, with the real surface, inbox and store. The
 * mailbox and the watcher are stand-ins that say what was asked of them.
 */
import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { attachNotchActions } from '../actions.ts';
import { NotchInbox } from '../inbox.ts';
import { attachNotchLostLines, notchLostWhere, type NotchLostWhere } from '../lost.ts';
import { NOTCH_FUSE_SEEN_MS, notchRuled, parseNotchToPage, type NotchAnswerAct, type NotchBlock, type NotchLine, type NotchPart, type NotchToPage } from '../protocol.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface, type NotchSurfacePort } from '../surface.ts';
import { MAIL_WHY_DRAFT_THERE, type MailReplyPlan, type MailReplySession, type MailStep, type Mailbox } from './mailbox.ts';
import { MAIL_FUSE_MS, MAIL_SLOT_FUSE_MS, MAIL_SLOT_PAPER_COLUMNS, MAIL_SLOT_PAPER_ROWS, MAIL_STEER_KEYS_MS, MAIL_STEER_SAID_MS, attachNotchMail, mailDraftBlocks, mailPaperRows, mailSlotBlocks, mailSlotRows, mailSteer, mailToneFacts, type NotchMailDeps } from './notch.ts';
import type { NotchIntent } from '../intents.ts';
import type { MailCalendarEvent } from './proposer.ts';
import { MailStore, mailProposalId, type MailProposalRow } from './store.ts';
import { mailPerson } from './thread.ts';
import type { MailLook } from './watch.ts';

const leo = mailPerson('Leo Bianchi', 'leo@lumen.example');
const anna = mailPerson('Anna Conti', 'anna@lumen.example');
const T1 = '19a1b2c3d4e5f601';
const T2 = '19a1b2c3d4e5f602';
const AT = Date.UTC(2026, 10, 14, 9, 0);

const row = (extra: Partial<MailProposalRow> = {}): MailProposalRow => ({
  id: mailProposalId(T1, AT), thread: T1, messageAt: AT, state: 'ready', who: leo, subject: 'Deck for Thursday?', to: [leo], cc: [anna],
  draft: 'Hi Leo,\nThursday at 10:00 works for me.\nSam', time: 'Thursday at 10:00', missing: 'The deck itself.', lookFor: '', found: null, tone: '', told: '', about: '',
  model: 'm', tokensIn: 1200, tokensOut: 80, createdAt: AT + 1, updatedAt: AT + 1, sentAt: null, ...extra,
});

const settle = async (): Promise<void> => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
const text = (parts: NotchPart[] | undefined): string => (parts ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : 'word' in part ? `[${part.word.value}]` : '')).join('');
/** The quiet lines of a sheet, as text: everything but the paper and the links. */
const notes = (blocks: NotchBlock[]): string[] => blocks.flatMap((block) => (block.kind === 'note' ? [text(block.say)] : []));

function harness(rows: MailProposalRow[], options: {
  steps?: Partial<Record<'write' | 'send' | 'discard', MailStep>>;
  /** The page takes its time to write: the step answers when this does. */
  writeWhen?: Promise<void>;
  sent?: (boolean | null)[];
  /** The page breaks off while Send is being pressed: the step throws. */
  sendThrows?: boolean;
  stillWaits?: boolean | null;
  /** Read at each asking: so that a test can change the answer while a line is up. */
  stillWaitsFrom?: (boolean | null)[];
  /** The mailbox takes its time: the answer comes when this does. */
  stillWaitsWhen?: Promise<boolean | null>;
  noMailbox?: boolean;
  /** What the mailbox says when it is asked whether a reply that may have gone did. */
  went?: boolean | null;
  look?: MailLook | null;
  /** A look (the month, say) is under way. */
  reading?: boolean;
  /** Whether Gmail is the site in front. */
  inGmail?: () => boolean;
  /** Whether the whole month has been gone through. */
  monthRead?: () => boolean;
  /** The calendar as it is when a time is about to be offered. Not given: no calendar can be asked. */
  calendar?: (from: number, to: number) => Promise<MailCalendarEvent[] | null>;
  /** What writing a reply again for the calendar as it is now gives. */
  redraftNow?: (before: MailProposalRow) => MailProposalRow | null;
  /** The replies as a brain before this one left them: the same database, after a restart. */
  db?: Database;
  /** The notch's own commands, as the table has them (../intents.ts, `notchOwnFirst`). */
  own?: NotchMailDeps['own'];
} = {}) {
  let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
  const pushed: NotchToPage[] = [];
  /** What each desktop app was told, in order. */
  const told: { to: string; message: NotchToPage }[] = [];
  const port: NotchSurfacePort = {
    dispatchRPC(sidecarId, _method, params) { const message = (params as { message: NotchToPage }).message; pushed.push(message); told.push({ to: sidecarId, message }); return Promise.resolve({}); },
    onEvent(listener) { onEvent = listener; },
    onSidecarDisconnected() {},
  };
  const timers: { fn: () => void; at: number }[] = [];
  let now = 0;
  const clock = {
    setTimeout: (fn: () => void, ms: number) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimeout: (handle: unknown) => { const at = timers.indexOf(handle as { fn: () => void; at: number }); if (at >= 0) timers.splice(at, 1); },
  };
  const surface = new NotchSurface(port, () => {}, () => now);
  const fromPage = (message: unknown, from = 'pc'): void => onEvent(from, { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  fromPage({ type: 'hello', v: 2 });
  const inbox = new NotchInbox(surface, { clock, log: () => {} });
  const db = options.db ?? new Database(':memory:');
  const store = new MailStore(db);
  for (const entry of rows) store.put(entry);

  const did: string[] = [];
  /** Each time the mailbox was asked whether a reply that may have gone did. */
  const looked: { text: string; thread: string | null; since: number }[] = [];
  const plans: MailReplyPlan[] = [];
  const sent = [...(options.sent ?? [true])];
  const mailbox: Mailbox = {
    reader: async () => null,
    write: async () => ({ ok: true }),
    search: async () => [],
    went: async (asked, since) => { did.push('went?'); looked.push({ text: asked.text, thread: asked.thread, since }); return options.went === undefined ? false : options.went; },
    reply: async (plan, work) => {
      plans.push(plan);
      const session: MailReplySession = {
        write: async () => { did.push('write'); await options.writeWhen; return options.steps?.write ?? { ok: true }; },
        send: async () => { did.push('send'); if (options.sendThrows) throw new Error('the tab went away'); return options.steps?.send ?? { ok: true }; },
        discard: async () => { did.push('discard'); return options.steps?.discard ?? { ok: true }; },
        sent: async () => { did.push('sent?'); return sent.length > 1 ? sent.shift()! : sent[0]!; },
      };
      return work(session);
    },
  };
  const redrafts: [string, { tone?: string; told?: string }][] = [];
  const held: string[] = [];
  let looks = 0;
  const asks = { still: 0 };
  const stillWaits = async (): Promise<boolean | null> =>
    options.stillWaitsWhen ? options.stillWaitsWhen : options.stillWaitsFrom ? options.stillWaitsFrom[0]! : options.stillWaits === undefined ? true : options.stillWaits;
  // What is written down of a reply that the owner said yes to (../actions.ts), in the same database.
  const actions = attachNotchActions(db, { now: () => AT + 10_000 + now, log: () => {} });
  const mail = attachNotchMail(inbox, {
    store,
    watch: {
      hold: (id) => { held.push(`hold ${id}`); },
      release: (id) => { held.push(`release ${id}`); },
      redraft: async (id, change) => {
        redrafts.push([id, change]);
        const before = store.proposal(id)!;
        if (change.tone === 'more formally' || change.told === 'cannot be written') return null;
        if (change.tone === undefined && change.told === undefined && options.redraftNow) {
          const fresh = options.redraftNow(before);
          if (fresh) store.put(fresh);
          return fresh;
        }
        const next = change.told
          ? { ...before, draft: `Hi Leo,\n${change.told}.\nSam`, time: null, missing: '', told: change.told }
          : { ...before, draft: 'Thursday 10 works. Sam', time: null, tone: change.tone ?? before.tone };
        store.put(next);
        return next;
      },
      stillWaits: async () => { asks.still++; return stillWaits(); },
      look: async () => { looks++; return options.look ?? { through: 'browser', listed: 1, read: 0, asked: 0, prepared: 0, overtaken: 0 }; },
      lastLook: () => null,
      busy: () => options.reading === true,
    },
    mailbox: () => (options.noMailbox ? null : mailbox),
    inGmail: options.inGmail,
    monthRead: options.monthRead,
    calendar: options.calendar,
    own: options.own,
    zone: 'UTC',
    actions,
    now: () => AT + 10_000 + now,
    log: () => {},
  });
  const line = (): NotchLine | null => surface.current().line;
  return {
    mail, store, inbox, did, looked, plans, redrafts, held, line, surface, asks, db, told, actions,
    /** Something a desktop app says: `from` is which one. */
    async page(from: string, message: Record<string, unknown>): Promise<void> { fromPage(message, from); await settle(); },
    looks: () => looks,
    /** The time, as the mail layer reads it. */
    at: (): number => AT + 10_000 + now,
    said: (): string => text(line()?.say),
    count: (): number => surface.current().count,
    blocks: (): NotchBlock[] => { const shown = line(); return shown?.kind === 'sheet' ? shown.blocks : []; },
    /**
     * What the person did with the line that is up, as today's page says it. When the fuse of a
     * letter runs out, that page says with it that the letter was seen (`seen`), unless a test
     * says otherwise: `seen: false` is a page that does not vouch, or one that knows of no letter.
     */
    async answer(act: NotchAnswerAct, more: Record<string, unknown> = {}): Promise<void> {
      const shown = line()!;
      const { seen, ...rest } = more;
      const vouch = act === 'done' && shown.kind === 'send' && !!shown.blocks?.length ? seen !== false : seen === true;
      fromPage({ type: 'answer', id: shown.id, act, ...rest, ...(vouch ? { seen: true } : {}) });
      await settle();
    },
    async open(): Promise<void> { fromPage({ type: 'open' }); await settle(); },
    async arrive(): Promise<void> { await mail.arrived(); await settle(); },
    async advance(ms: number): Promise<void> {
      now += ms;
      for (const timer of [...timers].filter((entry) => entry.at <= now)) {
        const at = timers.indexOf(timer);
        if (at >= 0) { timers.splice(at, 1); timer.fn(); }
      }
      await settle();
    },
  };
}

describe('the draft as it is shown', () => {
  test('who it goes to, the reply with its time as a word that can be changed, what was not known, and the tone', () => {
    const blocks = mailDraftBlocks(row({ found: [{ id: 'x'.repeat(30), name: 'Lumen deck v3', kind: 'Google Slides' }] }));
    const paper = blocks[0] as Extract<NotchBlock, { kind: 'paper' }>;
    expect(text(paper.to)).toBe('To Leo Bianchi  ·  Copy to Anna Conti  ·  Re: Deck for Thursday?');
    expect(paper.lines.map(text)).toEqual(['Hi Leo,', '[Thursday at 10:00] works for me.', 'Sam']);
    expect(paper.lines[1]![1]).toEqual({ word: { name: 'when', value: 'Thursday at 10:00', options: ['Thursday at 10:00'], label: 'Time', read: 'dayTime' } });
    expect(notes(blocks)).toEqual([
      'I did not know: The deck itself. [tell me]',
      'Found in your Drive: Lumen deck v3',
      'Not sent yet. Tone [yours]',
    ]);
    // Under it all, the one way to turn the reply down for good.
    expect(blocks.at(-1)).toEqual({ kind: 'buttons', buttons: [{ id: 'not-needed', label: 'Not needed', quiet: true }] });
    // The word beside what was not known takes a sentence, not a word.
    const missing = blocks[1] as { say: NotchPart[] };
    // The owner's own words, or one of the commonest turns with one click.
    expect(missing.say.at(-1)).toEqual({ word: { name: 'told', value: 'tell me', options: ['say no', 'say yes', 'ask for more time'], label: 'Tell Pillow', free: true, long: true } });
  });

  test('what the owner told is shown, with the one word to change it', () => {
    const told = mailDraftBlocks(row({ told: 'Central European Time', missing: 'Whether Thursday still suits Leo.' }));
    expect(notes(told)).toEqual([
      'I did not know: Whether Thursday still suits Leo.',
      'You told me: Central European Time [change]',
      'Not sent yet. Tone [yours]',
    ]);
    // The owner, 17 November 2026: a proposal came, the draft said yes to it, and there was no way to
    // turn it round. A reply that Jarvis was sure of is the one that most needs a way in: the word
    // stands under every draft.
    const sure = mailDraftBlocks(row({ missing: '' }));
    expect(notes(sure)).toEqual(['Not what you would say? [tell me]', 'Not sent yet. Tone [yours]']);
    expect((sure[1] as Extract<NotchBlock, { kind: 'note' }>).say.at(-1)).toEqual({ word: { name: 'told', value: 'tell me', options: ['say no', 'say yes', 'ask for more time'], label: 'Tell Pillow', free: true, long: true } });
    // Once, not twice: with something missing, or something told, that line carries the word.
    for (const one of [mailDraftBlocks(row()), mailDraftBlocks(row({ told: 'say no', missing: '' }))]) {
      expect(one.map((block) => JSON.stringify(block)).join('').split('"name":"told"').length - 1).toBe(1);
    }
  });

  // The owner, 15 November 2026: "I've got no context on what the thread was about ... a very small summary".
  test('what the thread is comes first, above the reply, in one line', () => {
    const blocks = mailDraftBlocks(row({ about: 'Leo wants the deck before Thursday\'s call with Northwind.', missing: '' }));
    expect(blocks[0]).toEqual({ kind: 'note', say: ['Leo wants the deck before Thursday\'s call with Northwind.'] });
    expect(blocks[1]!.kind).toBe('paper');
    expect(notes(blocks)).toEqual(['Leo wants the deck before Thursday\'s call with Northwind.', 'Not what you would say? [tell me]', 'Not sent yet. Tone [yours]']);
    // One line it stays, whatever the model wrote.
    expect(text((mailDraftBlocks(row({ about: 'x'.repeat(400) }))[0] as { say: NotchPart[] }).say).length).toBeLessThanOrEqual(180);
    // None made: the paper is first, as before.
    expect(mailDraftBlocks(row())[0]!.kind).toBe('paper');
  });

  test('the empty lines of a reply are the gaps between its paragraphs, not paragraphs of their own', () => {
    const blocks = mailDraftBlocks(row({ draft: 'Hi Leo,\n\nThursday at 10:00 works for me.\n  \nSam', missing: '' }));
    expect((blocks[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Hi Leo,', '[Thursday at 10:00] works for me.', 'Sam']);
  });

  test('a reply with no time has no lit word for one, and one with nothing missing says nothing of it', () => {
    const blocks = mailDraftBlocks(row({ time: null, missing: '' }));
    expect((blocks[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Hi Leo,', 'Thursday at 10:00 works for me.', 'Sam']);
    expect(notes(blocks)).toEqual(['Not what you would say? [tell me]', 'Not sent yet. Tone [yours]']);
  });
});

describe('a prepared reply on the notch', () => {
  test('waits in the count, and speaks up when the owner comes to Gmail', async () => {
    const h = harness([row()]);
    expect(h.count()).toBe(1);
    expect(h.line()).toBeNull();
    await h.arrive();
    expect(h.line()).toMatchObject({ kind: 'offer', yes: 'show', src: 'mail', unasked: true });
    expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
    expect(h.count()).toBe(0);
  });

  test('yes shows the draft; yes again writes it into the thread, burns the fuse, sends it, and it is gone', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send', stay: true });
    expect(h.said()).toBe('Reply to Leo');
    expect(h.did).toEqual([]);
    await h.answer('yes');
    // Into the thread first, as a draft, to the people decided on and nobody else.
    expect(h.plans).toEqual([{ thread: T1, to: ['leo@lumen.example'], cc: ['anna@lumen.example'], text: 'Hi Leo,\nThursday at 10:00 works for me.\nSam' }]);
    expect(h.did).toEqual(['write']);
    expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_FUSE_MS });
    expect(h.said()).toBe('Sending to Leo…');
    expect(h.store.proposal(row().id)!.state).toBe('ready');
    await h.answer('done');
    expect(h.did).toEqual(['write', 'send', 'sent?']);
    expect(h.said()).toBe('Sent to Leo.');
    expect(h.store.proposal(row().id)).toMatchObject({ state: 'sent', sentAt: AT + 10_000 });
    await h.answer('done');
    expect(h.line()).toBeNull();
    expect(h.count()).toBe(0);
    // The watcher was told to leave the thread alone for exactly as long as it took.
    expect(h.held).toEqual([`hold ${row().id}`, `release ${row().id}`]);
  });

  // Esc inside a fuse takes back the yes just given, and nothing else.
  test('Esc while the fuse burns: nothing is sent, no draft is left, and the reply waits again', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('undo');
    expect(h.did).toEqual(['write', 'discard']);
    expect(h.said()).toBe('Not sent. No draft is left in Gmail.');
    await h.answer('done');
    // It waits again: kept, and one step away in Home. It has been seen, so it is not in the count.
    expect(h.store.proposal(row().id)!.state).toBe('ready');
    expect(h.count()).toBe(0);
    expect(text((h.mail.homeRow() as { say: NotchPart[] }).say)).toBe('Reply to Leo is drafted');
  });

  test('a fuse nobody saw burn out sends nothing and leaves no draft', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.advance(MAIL_FUSE_MS + 2000);
    expect(h.did).toEqual(['write', 'discard']);
    expect(h.store.proposal(row().id)!.state).toBe('ready');
    // Said once, with where the reply is (owner decision B4, 30 November 2026). Nothing is sent by it.
    expect(h.said()).toBe('That did not go out. The reply is kept here.');
    expect(h.did).toEqual(['write', 'discard']);
  });

  test('a lost reply not seen is kept named; said later it says the reply is kept only while it is, and nothing of a draft it cannot see', async () => {
    const h = harness([row()], { steps: { discard: { ok: false, why: 'no bin' } } });
    const kept = spyLost(h.surface, h.inbox);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.advance(MAIL_FUSE_MS + 2000);
    await h.advance(3200 + 1500);
    expect(kept).toHaveLength(1);
    expect(text(kept[0]!.named)).toBe('Sending to Leo');
    expect(notchLostWhere(kept[0]!.where, false)).toEqual(['The draft is still in your Gmail drafts.']);
    expect(notchLostWhere(kept[0]!.where, true)).toEqual(['The reply is kept here.']);
    // Answered by hand meanwhile: nothing of where it is.
    h.store.move(row().id, 'ready', 'answered', 0);
    expect(notchLostWhere(kept[0]!.where, true)).toEqual([]);
  });

  test('a fuse nobody saw burn out whose draft could not be taken away says where the draft is', async () => {
    const h = harness([row()], { steps: { discard: { ok: false, why: 'no bin' } } });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.advance(MAIL_FUSE_MS + 2000);
    expect(h.did).toEqual(['write', 'discard']);
    expect(h.said()).toBe('That did not go out. The draft is still in your Gmail drafts.');
  });

  test('Esc on the line, or on the draft, is a no: it does not come back', async () => {
    const onLine = harness([row()]);
    await onLine.arrive();
    await onLine.answer('no');
    expect(onLine.store.proposal(row().id)!.state).toBe('declined');
    expect(onLine.count()).toBe(0);
    expect(onLine.did).toEqual([]);

    const onDraft = harness([row()]);
    await onDraft.arrive();
    await onDraft.answer('yes');
    // No other word for the key: on this draft it is the no it says it is.
    expect((onDraft.line() as { no?: string }).no).toBeUndefined();
    await onDraft.answer('no');
    expect(onDraft.store.proposal(row().id)!.state).toBe('declined');
    expect(onDraft.did).toEqual([]);
  });

  test('"Not needed" under the draft is a no in words: the reply does not come back', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('button', { button: 'not-needed' });
    expect(h.store.proposal(row().id)!.state).toBe('declined');
    expect(h.count()).toBe(0);
    expect(h.did).toEqual([]);
    expect(h.mail.homeRow()).toBeNull();
  });

  test('left alone it folds and waits in Home: not now is not no, and it does not stand in the way', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('fold');
    expect(h.store.proposal(row().id)!.state).toBe('ready');
    expect(h.count()).toBe(0);
    expect(h.mail.homeRow()).toMatchObject({ kind: 'row', id: 'mail', lead: 'Mail', go: true });
  });

  test('a new tone is a new letter: it is written again, and that is what is sent', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('word', { word: 'tone', value: 'shorter' });
    expect(h.redrafts).toEqual([[row().id, { tone: 'shorter' }]]);
    expect((h.blocks()[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Thursday 10 works. Sam']);
    expect(notes(h.blocks()).at(-1)).toBe('Not sent yet. Tone [shorter]');
    await h.answer('yes');
    expect(h.plans[0]!.text).toBe('Thursday 10 works. Sam');
  });

  // The owner's ask after his first real use, 15 November 2026: "a way for me to input ... the things you did not know".
  test('the owner says what was not known, and the reply is written again with it', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    expect(notes(h.blocks())[0]).toBe('I did not know: The deck itself. [tell me]');
    await h.answer('word', { word: 'told', value: 'The deck goes out on Friday' });
    expect(h.redrafts).toEqual([[row().id, { told: 'The deck goes out on Friday' }]]);
    expect((h.blocks()[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Hi Leo,', 'The deck goes out on Friday.', 'Sam']);
    expect(notes(h.blocks())).toEqual(['You told me: The deck goes out on Friday [change]', 'Not sent yet. Tone [yours]']);
    // And that is what is sent.
    await h.answer('yes');
    expect(h.plans[0]!.text).toBe('Hi Leo,\nThe deck goes out on Friday.\nSam');
    expect(h.store.proposal(row().id)!.told).toBe('The deck goes out on Friday');
  });

  test('the word as it stands, an empty one, or the same thing again, is not something told', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    for (const value of ['tell me', 'change', '', '   ']) await h.answer('word', { word: 'told', value });
    expect(h.redrafts).toEqual([]);
    await h.answer('word', { word: 'told', value: 'cannot be written' });
    expect(notes(h.blocks()).at(-1)).toBe('I could not write it again. This is the reply as it was. Tone [yours]');
    expect(h.store.proposal(row().id)!.told).toBe('');
  });

  test('a tone that could not be written leaves the reply as it was, and says so', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('word', { word: 'tone', value: 'more formal' });
    expect(notes(h.blocks()).at(-1)).toBe('I could not write it again. This is the reply as it was. Tone [yours]');
    // A word that is not one of the tones is not acted on.
    await h.answer('word', { word: 'tone', value: 'like a pirate' });
    expect(h.redrafts.length).toBe(1);
  });

  test('the owner\'s own time takes the place of the one proposed, in the text that is sent', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('word', { word: 'when', value: 'Friday at 15:00' });
    expect(h.store.proposal(row().id)).toMatchObject({ time: 'Friday at 15:00', draft: 'Hi Leo,\nFriday at 15:00 works for me.\nSam' });
    await h.answer('yes');
    expect(h.plans[0]!.text).toBe('Hi Leo,\nFriday at 15:00 works for me.\nSam');
  });

  test('when the page will not write it, nothing is sent, what was begun is taken away, and the reply is kept', async () => {
    const h = harness([row()], { steps: { write: { ok: false, why: 'the reply does not go to exactly the expected people' } } });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    expect(h.did).toEqual(['write', 'discard']);
    expect(h.said()).toBe('I could not put the reply in the thread, so nothing was sent. It is kept here.');
    expect(h.line()).toMatchObject({ kind: 'say', mark: 'fail' });
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });

  // The result of taking it away was not looked at: "nothing half written is left" was said of a
  // draft that was still there, and that draft then stood in the way of the next reply.
  test('when what was begun cannot be taken away either, that is said: a draft may be left in the thread', async () => {
    const h = harness([row()], { steps: { write: { ok: false, why: 'what is in the reply is not what was written' }, discard: { ok: false, why: 'no way to discard was found' } } });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    expect(h.did).toEqual(['write', 'discard']);
    expect(h.said()).toBe('I could not put the reply in the thread, so nothing was sent. A draft may be left in that thread in Gmail. The reply is kept here.');
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });

  // The hardening audit, 17 November 2026: a reply written into a thread that
  // already held a draft went out with the old words after it. Now it is not
  // written, and the draft that is there is somebody's: it is not thrown away.
  test('a thread that already holds a draft is left alone: nothing is written, nothing is thrown away', async () => {
    const h = harness([row()], { steps: { write: { ok: false, why: MAIL_WHY_DRAFT_THERE } } });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    expect(h.did).toEqual(['write']);
    expect(h.said()).toBe('There is a draft in that thread already. I left it alone, and nothing was sent.');
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });

  // README 156. Esc while the reply was being put in the thread threw away whatever reply was open there.
  test('stopped while it is being put in a thread that holds a draft: that draft is not thrown away', async () => {
    let wrote!: () => void;
    const h = harness([row()], { steps: { write: { ok: false, why: MAIL_WHY_DRAFT_THERE } }, writeWhen: new Promise<void>((resolve) => { wrote = resolve; }) });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    expect(h.said()).toBe('Putting it in the thread…');
    await h.answer('stop');
    wrote();
    await settle();
    expect(h.did).toEqual(['write']);
    expect(h.said()).toBe('Not sent. The draft that was in that thread is left as it was.');
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });

  test('when it cannot be sent, it says so and where the draft is, and is not called sent', async () => {
    const h = harness([row()], { steps: { send: { ok: false, why: 'no way to send was found', pressed: false } } });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('done');
    expect(h.said()).toBe('I could not send it. It is in your Gmail drafts.');
    expect(h.did).toEqual(['write', 'send']);
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });

  // Send was pressed and Gmail said nothing in the time it was waited for. It was called "in your
  // Gmail drafts" without the thread being asked: a reply that had gone was offered again.
  test('Send was pressed and Gmail said nothing: the thread is asked, and a reply it shows is sent', async () => {
    const h = harness([row()], { steps: { send: { ok: false, why: 'Gmail did not say it was sent', pressed: true } }, sent: [true] });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('done');
    expect(h.did).toEqual(['write', 'send', 'sent?']);
    expect(h.said()).toBe('Sent to Leo.');
    expect(h.store.proposal(row().id)!.state).toBe('sent');
  });

  test('Send was pressed, Gmail said nothing and the thread does not show it: not called sent, and not called a draft', async () => {
    for (const shows of [false, null]) {
      const h = harness([row()], { steps: { send: { ok: false, why: 'Gmail did not say it was sent', pressed: true } }, sent: [shows] });
      await h.arrive();
      await h.answer('yes');
      await h.answer('yes');
      await h.answer('done');
      await h.advance(1500);
      expect(h.said()).toBe('I pressed Send, and nothing says it went. Look in the thread before sending it again.');
      expect(h.store.proposal(row().id)!.state).toBe('ready');
    }
  });

  // The second yes on such a reply was guarded only by "the thread has not moved on", and that
  // let it through when the thread could not be read: the same reply went twice.
  describe('a reply that may have gone, and the owner says yes again', () => {
    const again = async (went: boolean | null) => {
      const h = harness([row()], { steps: { send: { ok: false, why: 'Gmail did not say it was sent', pressed: true } }, sent: [false], went });
      await h.arrive();
      await h.answer('yes');
      await h.answer('yes');
      await h.answer('done');
      await h.advance(1500);
      expect(h.said()).toBe('I pressed Send, and nothing says it went. Look in the thread before sending it again.');
      await h.answer('done');
      h.did.length = 0;
      h.inbox.present('again', (stage) => h.mail.open(stage));
      await settle();
      await h.answer('yes');
      return h;
    };

    test('the mailbox cannot say whether it went: it stops there, and nothing is written or sent', async () => {
      const h = await again(null);
      expect(h.did).toEqual(['went?']);
      expect(h.said()).toBe('I cannot see whether it went the first time, so I am not sending it again. Look in the thread first.');
      expect(h.store.proposal(row().id)!.state).toBe('ready');
    });

    test('it had gone: it is called sent, and is not sent again', async () => {
      const h = await again(true);
      expect(h.did).toEqual(['went?']);
      expect(h.looked).toEqual([{ text: row().draft, thread: row().thread, since: h.looked[0]!.since }]);
      expect(h.said()).toBe('It had gone: it is in the thread. I did not send it again.');
      expect(h.store.proposal(row().id)!.state).toBe('sent');
    });

    test('it is not there: then it is written and sent as any reply', async () => {
      const h = await again(false);
      expect(h.did.slice(0, 2)).toEqual(['went?', 'write']);
    });
  });

  // Send was pressed, and the notch was taken between the two looks at the thread. That a mail may
  // have gone was then forgotten: nothing had written it down yet, and the next yes sent it again.
  test('something takes the notch right after Send was pressed: that it may have gone is still remembered', async () => {
    const h = harness([row()], { steps: { send: { ok: false, why: 'Gmail did not say it was sent', pressed: true } }, sent: [false], went: null });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('done');
    expect(h.did).toEqual(['write', 'send', 'sent?']);
    // The thread does not show it yet, and it is about to be asked again, when something urgent takes the notch.
    h.inbox.add({ id: 'urgent', subject: 'urgent', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Now'], play: async (stage) => { await stage.offer(['Now'], 'ok'); return 'settled'; } });
    await settle();
    expect(h.said()).toBe('Now');
    // The send is over: the thread is the watcher's again (and the tab is free for the next look).
    expect(h.held).toEqual([`hold ${row().id}`, `release ${row().id}`]);
    await h.answer('yes');
    h.did.length = 0;
    h.inbox.present('again', (stage) => h.mail.open(stage));
    await settle();
    await h.answer('yes');
    // The second yes looks first, and as the mailbox cannot say, nothing is written or sent.
    expect(h.did).toEqual(['went?']);
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });

  // Gmail's word is not enough: sent means it is the last word in the thread.
  test('is called sent only when the mailbox shows it, and looks twice before saying it does not', async () => {
    const late = harness([row()], { sent: [false, true] });
    await late.arrive();
    await late.answer('yes');
    await late.answer('yes');
    await late.answer('done');
    await late.advance(1500);
    expect(late.said()).toBe('Sent to Leo.');
    expect(late.store.proposal(row().id)!.state).toBe('sent');

    const never = harness([row()], { sent: [false] });
    await never.arrive();
    await never.answer('yes');
    await never.answer('yes');
    await never.answer('done');
    await never.advance(1500);
    expect(never.said()).toBe('Gmail says it was sent, but I do not see it in the thread yet. I will look again.');
    expect(never.store.proposal(row().id)!.state).toBe('ready');
  });

  test('a thread that moved on between the draft being shown and the yes is not written in', async () => {
    const answers: (boolean | null)[] = [true];
    const h = harness([row()], { stillWaitsFrom: answers });
    await h.arrive();
    await h.answer('yes');
    // The owner answered by hand while the draft was on the notch.
    answers[0] = false;
    await h.answer('yes');
    expect(h.did).toEqual([]);
    expect(h.said()).toBe('The thread has moved on since. I did not send it.');
    await h.answer('done');
    expect(h.count()).toBe(0);
  });

  test('with no way to Gmail the reply is kept and it says why nothing was sent', async () => {
    const h = harness([row()], { noMailbox: true });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    expect(h.said()).toBe('I cannot reach Gmail from here to send it. The reply is kept.');
    expect(h.did).toEqual([]);
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });
});

// The prototype: "Anna asked to move Thursday. Offer a slot?" with three free times, and a pick sends it.
describe('a reply that offers a time, with free times from the calendar', () => {
  const HOUR = 3_600_000;
  // It is Saturday 14 November, a little after 9:00 UTC.
  const slots = [
    { at: Date.UTC(2026, 10, 16, 15, 0), minutes: 30, words: 'Monday at 15:00' },
    { at: Date.UTC(2026, 10, 17, 10, 0), minutes: 30, words: 'Tuesday at 10:00' },
    { at: Date.UTC(2026, 10, 18, 9, 30), minutes: 30, words: 'Wednesday at 9:30' },
  ];
  const offers = (extra: Partial<MailProposalRow> = {}): MailProposalRow =>
    row({ draft: 'Hi Leo,\nMonday at 15:00 would suit me.\nSam', time: 'Monday at 15:00', missing: '', slots, asked: 'to move Thursday', ...extra });
  const keys = (h: ReturnType<typeof harness>): string[] | undefined => { const shown = h.line(); return shown?.kind === 'offer' ? shown.options : undefined; };

  test('the line says who asked for what, and has the free times as its keys', async () => {
    const h = harness([offers()]);
    await h.arrive();
    expect(h.line()).toMatchObject({ kind: 'offer', src: 'mail', unasked: true });
    expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
    expect(keys(h)).toEqual(['Monday at 15:00', 'Tuesday at 10:00', 'Wednesday at 9:30']);
    expect(h.did).toEqual([]);
  });

  test('a time offered from the line asks nothing about a tone: the draft was never opened', async () => {
    const h = harness([offers({ tone: 'shorter' })]);
    await h.arrive();
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    await h.answer('done');
    expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
    await h.answer('done');
    expect(h.line()).toBeNull();
  });

  test('a pick puts that time into the reply and sends it, with the fuse, and says what was offered', async () => {
    const h = harness([offers()]);
    await h.arrive();
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    expect(h.plans).toEqual([{ thread: T1, to: ['leo@lumen.example'], cc: ['anna@lumen.example'], text: 'Hi Leo,\nTuesday at 10:00 would suit me.\nSam' }]);
    expect(h.did).toEqual(['write']);
    expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_SLOT_FUSE_MS });
    expect(h.said()).toBe('Offering Tuesday at 10:00 to Leo…');
    await h.answer('done');
    expect(h.did).toEqual(['write', 'send', 'sent?']);
    expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
    expect(h.store.proposal(row().id)).toMatchObject({ state: 'sent', time: 'Tuesday at 10:00', draft: 'Hi Leo,\nTuesday at 10:00 would suit me.\nSam' });
    await h.answer('done');
    expect(h.line()).toBeNull();
  });

  test('the first time is the one the reply names already: it goes as it was written', async () => {
    const h = harness([offers()]);
    await h.arrive();
    await h.answer('pick', { option: 'Monday at 15:00' });
    expect(h.plans[0]!.text).toBe('Hi Leo,\nMonday at 15:00 would suit me.\nSam');
    expect(h.said()).toBe('Offering Monday at 15:00 to Leo…');
  });

  test('the keys are the notch\'s words, the letter keeps its own language', async () => {
    const italian = slots.map((slot, at) => ({ ...slot, words: ['lunedì alle 15:00', 'martedì alle 10:00', 'mercoledì alle 9:30'][at]! }));
    const h = harness([offers({ draft: 'Ciao Leo,\nlunedì alle 15:00 andrebbe bene.\nSam', time: 'lunedì alle 15:00', slots: italian })]);
    await h.arrive();
    expect(keys(h)).toEqual(['Monday at 15:00', 'Tuesday at 10:00', 'Wednesday at 9:30']);
    await h.answer('pick', { option: 'Wednesday at 9:30' });
    expect(h.plans[0]!.text).toBe('Ciao Leo,\nmercoledì alle 9:30 andrebbe bene.\nSam');
    expect(h.said()).toBe('Offering Wednesday at 9:30 to Leo…');
  });

  test('outside Gmail the line names its source, and without the words for what was asked it says "for a time"', async () => {
    const h = harness([offers({ asked: '' })], { inGmail: () => false });
    h.mail.speak();
    await settle();
    expect(h.said()).toBe('In Gmail: Leo asked for a time. Offer a slot?');
  });

  test('Esc on the line is a no; left alone it waits', async () => {
    const no = harness([offers()]);
    await no.arrive();
    await no.answer('no');
    expect(no.store.proposal(row().id)!.state).toBe('declined');
    expect(no.did).toEqual([]);

    const left = harness([offers()]);
    await left.arrive();
    await left.answer('fold');
    expect(left.store.proposal(row().id)!.state).toBe('ready');
    expect(text((left.mail.homeRow() as { say: NotchPart[] }).say)).toBe('Reply to Leo is drafted');
  });

  // The owner's decision of 26 November 2026: a picked time is no longer sent unseen. The letter a
  // model wrote is on the notch, with the time lit, while a fuse of eight seconds burns on it.
  describe('the letter of a picked time is shown under its fuse', () => {
    const LETTER = 'Hi Leo,\nTuesday at 10:00 would suit me.\nSam';
    const ID = row().id;
    const picked = async (options: Parameters<typeof harness>[1] = {}, extra: Partial<MailProposalRow> = {}) => {
      const h = harness([offers(extra)], options);
      await h.arrive();
      await h.answer('pick', { option: 'Tuesday at 10:00' });
      return h;
    };
    const sends = (h: ReturnType<typeof harness>): number => h.did.filter((step) => step === 'send').length;
    const paperOf = (shown: NotchLine | null): Extract<NotchBlock, { kind: 'paper' }> | undefined =>
      (shown?.kind === 'send' ? shown.blocks : undefined)?.find((block): block is Extract<NotchBlock, { kind: 'paper' }> => block.kind === 'paper');

    test('whole, with who it goes to and the picked time lit; nothing is sent while it burns, and no key is asked for', async () => {
      const h = await picked();
      const shown = h.line();
      expect(shown).toMatchObject({ kind: 'send', ms: MAIL_SLOT_FUSE_MS, src: 'mail' });
      expect(MAIL_SLOT_FUSE_MS).toBe(8000);
      expect(h.said()).toBe('Offering Tuesday at 10:00 to Leo…');
      const paper = paperOf(shown)!;
      expect(text(paper.to)).toBe('To Leo Bianchi  ·  Copy to Anna Conti  ·  Re: Deck for Thursday?');
      expect(paper.lines).toEqual([['Hi Leo,'], [{ em: 'Tuesday at 10:00' }, ' would suit me.'], ['Sam']]);
      // What is on the paper is what is in the thread, line for line.
      expect(paper.lines.map(text).join('\n')).toBe(h.plans[0]!.text);
      expect(h.plans[0]!.text).toBe(LETTER);
      // Nothing on it can be changed or pressed: it is read, or taken back.
      expect(JSON.stringify(shown)).not.toContain('"word"');
      expect((shown as { blocks: NotchBlock[] }).blocks.every((block) => block.kind === 'paper')).toBe(true);
      // And it is a line the page can read: one it could not would be dropped there, and burn nothing.
      expect(parseNotchToPage({ type: 'patch', seq: 1, line: notchRuled(shown as NotchLine) })).not.toBeNull();
      // It is in the thread as a draft and no further, for the whole of the fuse.
      expect(h.did).toEqual(['write']);
      await h.advance(MAIL_SLOT_FUSE_MS - 1);
      expect(h.did).toEqual(['write']);
      expect(h.store.proposal(ID)!.state).toBe('ready');
      // The fuse ran out before somebody's eyes: it goes, with no further key.
      await h.answer('done');
      expect(h.did).toEqual(['write', 'send', 'sent?']);
      expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
      expect(h.store.proposal(ID)!.state).toBe('sent');
    });

    test('the time is lit once, where the letter names it, and never in who it goes to', () => {
      const blocks = mailSlotBlocks(offers({ draft: 'Monday at 15:00 works.\n\nSee you then,\nSam', subject: 'Monday at 15:00?', cc: [] }));
      expect(blocks).toEqual([{ kind: 'paper', to: ['To ', { em: 'Leo Bianchi' }, '  ·  Re: Monday at 15:00?'], lines: [[{ em: 'Monday at 15:00' }, ' works.'], ['See you then,'], ['Sam']] }]);
      // A reply with no time has nothing lit, and is still shown whole.
      expect(mailSlotBlocks(row({ time: null, draft: 'Yes.\nSam' }))[0]).toMatchObject({ lines: [['Yes.'], ['Sam']] });
    });

    test('a time picked by voice is shown the same way', async () => {
      const h = harness([offers()]);
      await h.arrive();
      const keys = h.at();
      h.inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Listening'], play: async (stage) => { await stage.offer(['Listening'], 'ok'); return 'settled'; } });
      await settle();
      const route = h.mail.route('Tuesday at ten works', { source: 'spoken', at: keys })!;
      await h.answer('yes');
      route.run();
      await settle();
      expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_SLOT_FUSE_MS });
      expect(paperOf(h.line())!.lines[1]).toEqual([{ em: 'Tuesday at 10:00' }, ' would suit me.']);
      expect(h.did).toEqual(['write']);
    });

    describe('Esc', () => {
      test('at any moment of the fuse: nothing is sent, no draft is left, and the line with the times is up again', async () => {
        for (const at of [0, 3000, MAIL_SLOT_FUSE_MS - 1]) {
          const h = await picked();
          await h.advance(at);
          await h.answer('undo');
          expect(h.did).toEqual(['write', 'discard']);
          expect(h.said()).toBe('Not sent. No draft is left in Gmail.');
          await h.answer('done');
          // Where the owner was: the same question, with the same times.
          expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
          expect(keys(h)).toEqual(['Monday at 15:00', 'Tuesday at 10:00', 'Wednesday at 9:30']);
          expect(h.store.proposal(ID)!.state).toBe('ready');
          // The thread was let go before the line came back: the watcher is not held off while it waits.
          expect(h.held).toEqual([`hold ${ID}`, `release ${ID}`]);
          expect(sends(h)).toBe(0);
        }
      });

      test('on the line that came back it is "not now": pressing Esc twice to be sure does not turn the reply down', async () => {
        const h = await picked();
        await h.answer('undo');
        await h.answer('done');
        await h.answer('no');
        expect(h.store.proposal(ID)!.state).toBe('ready');
        expect(h.line()).toBeNull();
        expect(text((h.mail.homeRow() as { say: NotchPart[] }).say)).toBe('Reply to Leo is drafted');
        expect(h.did).toEqual(['write', 'discard']);
      });

      // B13: a bare "stop" is what Esc is here too.
      test('a bare "stop" on the line that came back after a pick was taken back keeps the reply, as Esc there does', async () => {
        const h = await picked();
        await h.answer('undo');
        await h.answer('done');
        expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
        const keys = h.at();
        h.inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Listening'], play: async (stage) => { await stage.offer(['Listening'], 'ok'); return 'settled'; } });
        await settle();
        const route = h.mail.route('stop', { source: 'spoken', at: keys });
        expect(route?.did).toBe('Asked to close the reply\'s times and keep the reply.');
        await h.answer('yes');
        const came: string[] = [];
        route!.run((did) => came.push(did));
        await settle();
        expect(h.store.proposal(ID)!.state).toBe('ready');
        expect(came).toEqual(['Stopped: closed the reply\'s times; the reply is kept.']);
        expect(h.said()).toBe('Closed the reply to Leo. It is kept.');
      });

      test('on the line as it first comes it is still a no', async () => {
        const h = harness([offers()]);
        await h.arrive();
        await h.answer('no');
        expect(h.store.proposal(ID)!.state).toBe('declined');
      });

      test('from the line that came back another time can be picked, and that is the letter that is shown and sent', async () => {
        const h = await picked();
        await h.answer('undo');
        await h.answer('done');
        await h.answer('pick', { option: 'Wednesday at 9:30' });
        expect(paperOf(h.line())!.lines[1]).toEqual([{ em: 'Wednesday at 9:30' }, ' would suit me.']);
        await h.answer('done');
        expect(h.plans.map((plan) => plan.text)).toEqual([LETTER, 'Hi Leo,\nWednesday at 9:30 would suit me.\nSam']);
        expect(h.did).toEqual(['write', 'discard', 'write', 'send', 'sent?']);
        expect(h.said()).toBe('Offered Wednesday at 9:30 to Leo.');
      });

      test('while it is still being put in the thread: nothing is sent, what was written is taken away, and the line is up again', async () => {
        let written: () => void = () => {};
        const h = await picked({ writeWhen: new Promise<void>((resolve) => { written = resolve; }) });
        expect(h.said()).toBe('Putting it in the thread…');
        await h.answer('stop');
        written();
        await settle();
        expect(h.did).toEqual(['write', 'discard']);
        expect(h.said()).toBe('Not sent. No draft is left in Gmail.');
        await h.answer('done');
        expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
        expect(h.store.proposal(ID)!.state).toBe('ready');
      });

      test('when the draft cannot be taken out of Gmail again, that is what is said', async () => {
        const h = await picked({ steps: { discard: { ok: false, why: 'no bin' } } });
        await h.answer('undo');
        expect(h.said()).toBe('Not sent. The draft is still in your Gmail drafts.');
        expect(sends(h)).toBe(0);
      });

      test('after the fuse ran out it is too late, and the letter goes once', async () => {
        const h = await picked();
        const fuse = h.line()!.id;
        await h.answer('done');
        // An Esc that was on its way from another desktop when it ran out here.
        await h.page('pc', { type: 'answer', id: fuse, act: 'undo' });
        expect(sends(h)).toBe(1);
        expect(h.did).not.toContain('discard');
        expect(h.store.proposal(ID)!.state).toBe('sent');
      });
    });

    test('a fuse nobody saw burn out sends nothing, leaves no draft, and it is said that nothing went', async () => {
      const h = await picked();
      // It is waited for a little past its time, and not given up before.
      await h.advance(MAIL_SLOT_FUSE_MS + 1499);
      expect(h.did).toEqual(['write']);
      expect(h.line()).toMatchObject({ kind: 'send' });
      await h.advance(1);
      expect(h.did).toEqual(['write', 'discard']);
      // No page said a word: the notch went away. That is what is said, to whoever comes back.
      expect(h.said()).toBe('Not sent: the notch went away while the letter was up. The reply is kept.');
      expect(h.store.proposal(ID)!.state).toBe('ready');
      await h.answer('done');
      // Nobody took it back: the line does not come up again by itself.
      expect(h.line()).toBeNull();
      expect(sends(h)).toBe(0);
    });

    test('the notch is stopped in the middle of the fuse: the fuse is cut, nothing is sent, and no draft is left', async () => {
      const h = await picked();
      const fuse = h.line()!.id;
      await h.advance(4000);
      h.inbox.stop();
      await settle();
      expect(h.did).toEqual(['write', 'discard']);
      expect(h.store.proposal(ID)!.state).toBe('ready');
      expect(h.held).toEqual([`hold ${ID}`, `release ${ID}`]);
      // A page that had not heard of it and says the fuse ran out changes nothing.
      await h.page('pc', { type: 'answer', id: fuse, act: 'done' });
      await h.advance(MAIL_SLOT_FUSE_MS * 2);
      expect(sends(h)).toBe(0);
    });

    test('something urgent does not take the notch from a burning letter, and so cannot drop the pick without a word', async () => {
      const h = await picked();
      h.inbox.add({ id: 'urgent', subject: 'urgent', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Now'], play: async (stage) => { await stage.offer(['Now'], 'ok'); return 'settled'; } });
      await settle();
      expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_SLOT_FUSE_MS });
      await h.answer('done');
      expect(sends(h)).toBe(1);
    });

    test('the brain goes down in the middle of the fuse: nothing was sent, and the one that comes up sends nothing over the draft that was left', async () => {
      const before = await picked();
      await before.advance(4000);
      expect(before.did).toEqual(['write']);
      // No more of that brain runs. The next one has the same replies, and Gmail still holds the draft.
      const after = harness([], { db: before.db, steps: { write: { ok: false, why: MAIL_WHY_DRAFT_THERE, same: true } } });
      expect(after.store.proposal(ID)).toMatchObject({ state: 'ready', time: 'Tuesday at 10:00', draft: LETTER });
      await after.arrive();
      // A fuse is not carried over a restart: the question is asked again, and nothing is taken as said.
      expect(after.said()).toBe('Leo asked to move Thursday. Offer a slot?');
      await after.advance(MAIL_SLOT_FUSE_MS * 2);
      expect(after.did).toEqual([]);
      await after.answer('pick', { option: 'Tuesday at 10:00' });
      expect(after.did).toEqual(['write']);
      // It holds the very words of this reply: that is said, and it is still not touched.
      expect(after.said()).toBe('This reply is already in that thread as a draft, left from an earlier try. I left it alone, and nothing was sent. Send it there, or delete it and pick again.');
      expect(after.did).not.toContain('discard');
      expect(sends(before) + sends(after)).toBe(0);
    });

    test('a draft in the thread with other words is somebody else\'s, and is said as before', async () => {
      const h = await picked({ steps: { write: { ok: false, why: MAIL_WHY_DRAFT_THERE } } });
      expect(h.said()).toBe('There is a draft in that thread already. I left it alone, and nothing was sent.');
      expect(h.did).toEqual(['write']);
    });

    describe('with two desktops', () => {
      const two = async () => {
        const h = harness([offers()]);
        await h.page('mac', { type: 'hello', v: 2 });
        await h.arrive();
        await h.answer('pick', { option: 'Tuesday at 10:00' });
        return h;
      };

      test('both are shown the letter, from its start', async () => {
        const h = await two();
        const fuse = h.line()!.id;
        const shown = h.told.filter((entry) => entry.message.type === 'patch' && entry.message.line?.id === fuse);
        expect(shown.map((entry) => entry.to).sort()).toEqual(['mac', 'pc']);
        for (const entry of shown) expect(entry.message).toMatchObject({ line: { kind: 'send', ms: MAIL_SLOT_FUSE_MS, blocks: [{ kind: 'paper' }] } });
      });

      test('Esc on one of them takes it back, whatever the other says afterwards', async () => {
        const h = await two();
        const fuse = h.line()!.id;
        await h.page('mac', { type: 'answer', id: fuse, act: 'undo' });
        await h.page('pc', { type: 'answer', id: fuse, act: 'done', seen: true });
        expect(h.did).toEqual(['write', 'discard']);
        expect(h.store.proposal(ID)!.state).toBe('ready');
        await h.answer('done');
        expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
        expect(sends(h)).toBe(0);
      });

      test('seen to burn out on one, it goes once: the other saying so too does not send it again', async () => {
        const h = await two();
        const fuse = h.line()!.id;
        await h.page('pc', { type: 'answer', id: fuse, act: 'done', seen: true });
        await h.page('mac', { type: 'answer', id: fuse, act: 'done', seen: true });
        expect(sends(h)).toBe(1);
        expect(h.plans).toHaveLength(1);
      });

      test('one of them is an older page that draws no letter: its word that the fuse ran out sends nothing, and the other can still vouch', async () => {
        const h = await two();
        const fuse = h.line()!.id;
        await h.page('mac', { type: 'answer', id: fuse, act: 'done' });
        expect(h.did).toEqual(['write']);
        expect(h.line()).toMatchObject({ id: fuse, kind: 'send' });
        await h.page('pc', { type: 'answer', id: fuse, act: 'done', seen: true });
        expect(sends(h)).toBe(1);
      });

      test('or take it back: Esc after the older page said it ran out is still an undo', async () => {
        const h = await two();
        const fuse = h.line()!.id;
        await h.page('mac', { type: 'answer', id: fuse, act: 'done' });
        await h.page('pc', { type: 'answer', id: fuse, act: 'undo' });
        expect(h.did).toEqual(['write', 'discard']);
        expect(h.said()).toBe('Not sent. No draft is left in Gmail.');
        expect(sends(h)).toBe(0);
      });

      test('a desktop that refused the letter, or never drew it, cannot vouch for another by any word but the one', async () => {
        for (const seen of [false, 'true', 1, null, { yes: true }]) {
          const h = await two();
          const fuse = h.line()!.id;
          await h.page('mac', { type: 'answer', id: fuse, act: 'done', seen });
          await h.advance(MAIL_SLOT_FUSE_MS + 1500);
          expect([seen, sends(h)]).toEqual([seen, 0]);
          expect(h.store.proposal(ID)!.state).toBe('ready');
        }
      });
    });

    describe('a desktop that comes up in the middle of the fuse', () => {
      const stateTo = (h: ReturnType<typeof harness>, to: string) => h.told.filter((entry) => entry.to === to && entry.message.type === 'state').at(-1)!.message as Extract<NotchToPage, { type: 'state' }>;

      test('is told the letter and how much of the fuse is left, and the fuse is not started again', async () => {
        const h = await picked();
        const fuse = h.line()!.id;
        await h.advance(3000);
        await h.page('pc', { type: 'hello', v: 2 });
        const line = stateTo(h, 'pc').line!;
        expect(line).toMatchObject({ id: fuse, kind: 'send', ms: MAIL_SLOT_FUSE_MS, left: 5000 });
        expect(paperOf(line)!.lines[1]).toEqual([{ em: 'Tuesday at 10:00' }, ' would suit me.']);
        expect(parseNotchToPage(stateTo(h, 'pc'))).not.toBeNull();
        // Nothing went for the hello, and the same fuse still decides.
        expect(h.did).toEqual(['write']);
        await h.answer('done');
        expect(sends(h)).toBe(1);
      });

      test('with less left than anybody can read it in, the page does not vouch for it, and nothing is sent', async () => {
        const h = await picked();
        await h.advance(MAIL_SLOT_FUSE_MS - NOTCH_FUSE_SEEN_MS + 1);
        await h.page('mac', { type: 'hello', v: 2 });
        const line = stateTo(h, 'mac').line!;
        expect(line.kind === 'send' ? line.left : undefined).toBe(NOTCH_FUSE_SEEN_MS - 1);
        // Such a page says nothing when the time is up (ui/src/notch/surface/safety.test.ts). Nobody else does either.
        await h.advance(NOTCH_FUSE_SEEN_MS + 1500);
        expect(h.did).toEqual(['write', 'discard']);
        expect(h.said()).toBe('Not sent: the notch went away while the letter was up. The reply is kept.');
        expect(h.store.proposal(ID)!.state).toBe('ready');
      });

      test('Esc there is still an undo', async () => {
        const h = await picked();
        const fuse = h.line()!.id;
        await h.advance(MAIL_SLOT_FUSE_MS - 500);
        await h.page('mac', { type: 'hello', v: 2 });
        await h.page('mac', { type: 'answer', id: fuse, act: 'undo' });
        expect(h.did).toEqual(['write', 'discard']);
        expect(h.said()).toBe('Not sent. No draft is left in Gmail.');
      });
    });

    describe('Gmail says nothing after Send was pressed', () => {
      const silent: MailStep = { ok: false, why: 'Gmail did not say it was sent', pressed: true };
      /** The pick, the fuse seen to burn out, the press, and a thread that does not show the letter. */
      const unsure = async (went: boolean | null, steps: { send?: MailStep } = { send: silent }) => {
        const h = await picked({ steps, sent: [false], went });
        await h.advance(MAIL_SLOT_FUSE_MS);
        const pressedAt = h.at();
        await h.answer('done');
        await h.advance(1500);
        return { h, pressedAt };
      };

      test('it is "may have gone": not called sent, not called a draft, and the line does not come back to be picked again', async () => {
        const { h } = await unsure(false);
        expect(h.did).toEqual(['write', 'send', 'sent?', 'sent?']);
        expect(h.said()).toBe('I pressed Send, and nothing says it went. Look in the thread before sending it again.');
        expect(h.store.proposal(ID)!.state).toBe('ready');
        await h.answer('done');
        expect(h.line()).toBeNull();
        // Kept: it waits in Home, with the picked time in it.
        expect(text((h.mail.homeRow() as { say: NotchPart[] }).say)).toBe('Reply to Leo is drafted');
      });

      test('the thread shows it a moment later: it is sent, and called so', async () => {
        const h = await picked({ steps: { send: silent }, sent: [false, true] });
        await h.answer('done');
        await h.advance(1500);
        expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
        expect(h.store.proposal(ID)!.state).toBe('sent');
      });

      /** The second yes: the reply opened from Home, and yes on its draft. */
      const again = async (h: ReturnType<typeof harness>) => {
        await h.answer('done');
        h.did.length = 0;
        h.inbox.present('again', (stage) => h.mail.open(stage));
        await settle();
        expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send' });
        await h.answer('yes');
      };

      test('the second yes looks in the thread first, for the letter as it went and from the moment of the press', async () => {
        const { h, pressedAt } = await unsure(true);
        await again(h);
        expect(h.did).toEqual(['went?']);
        expect(h.looked).toEqual([{ text: LETTER, thread: T1, since: pressedAt }]);
        expect(h.said()).toBe('It had gone: it is in the thread. I did not send it again.');
        expect(h.store.proposal(ID)!.state).toBe('sent');
      });

      test('when the mailbox cannot say whether it went, the second yes sends nothing', async () => {
        const { h } = await unsure(null);
        await again(h);
        expect(h.did).toEqual(['went?']);
        expect(h.said()).toBe('I cannot see whether it went the first time, so I am not sending it again. Look in the thread first.');
        expect(h.store.proposal(ID)!.state).toBe('ready');
      });

      test('when it is not there, the second yes sends it as any reply, with its own fuse', async () => {
        const { h } = await unsure(false);
        await again(h);
        expect(h.did).toEqual(['went?', 'write']);
        expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_FUSE_MS });
      });

      test('Gmail said it went and the thread does not show it: that too is looked for before a second yes sends anything', async () => {
        const { h } = await unsure(null, {});
        expect(h.said()).toBe('Gmail says it was sent, but I do not see it in the thread yet. I will look again.');
        expect(h.store.proposal(ID)!.state).toBe('ready');
        await again(h);
        expect(h.did).toEqual(['went?']);
      });

      test('Send refused before it was pressed: nothing went, it says where the draft is, and no look is owed', async () => {
        const h = await picked({ steps: { send: { ok: false, why: 'the reply is not to those people', pressed: false } } });
        await h.answer('done');
        expect(h.said()).toBe('I could not send it. It is in your Gmail drafts.');
        await again(h);
        expect(h.did).toEqual(['write']);
      });
    });

    describe('a letter too long to be read under a fuse', () => {
      const lines = (count: number): string => ['Hi Leo,', 'Monday at 15:00 would suit me.', ...Array.from({ length: count - 3 }, (_, at) => `Point ${at + 1} of the agenda.`), 'Sam'].join('\n');
      /** The line above the letter that says who it goes to: with Anna in copy and this subject it is two rows of the paper. */
      const TO_ROWS = 2;

      test('rows are counted on the safe side: a long line is several, a wide sign is two columns, an empty line is none', () => {
        expect(mailPaperRows('Hi Leo,\n\nSam')).toBe(2);
        expect(mailPaperRows('x'.repeat(MAIL_SLOT_PAPER_COLUMNS))).toBe(1);
        expect(mailPaperRows('x'.repeat(MAIL_SLOT_PAPER_COLUMNS + 1))).toBe(2);
        expect(mailPaperRows('会'.repeat(MAIL_SLOT_PAPER_COLUMNS / 2 + 1))).toBe(2);
        expect(mailPaperRows(lines(MAIL_SLOT_PAPER_ROWS))).toBe(MAIL_SLOT_PAPER_ROWS);
      });

      test('the line that says who it goes to is on the paper too, and is counted: with many in copy it is rows of its own', () => {
        expect(mailSlotRows(offers({ draft: lines(5) }))).toBe(5 + TO_ROWS);
        expect(mailSlotRows(offers({ draft: lines(5), cc: [], subject: 'Hi' }))).toBe(5 + 1);
        const many = Array.from({ length: 8 }, (_, at) => mailPerson(`Person Number ${at}`, `p${at}@lumen.example`));
        expect(mailSlotRows(offers({ draft: lines(5), cc: many }))).toBeGreaterThan(5 + TO_ROWS + 1);
      });

      test('one that the paper just holds goes under the fuse', async () => {
        const h = await picked({}, { draft: lines(MAIL_SLOT_PAPER_ROWS - TO_ROWS) });
        expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_SLOT_FUSE_MS });
        expect(paperOf(h.line())!.lines).toHaveLength(MAIL_SLOT_PAPER_ROWS - TO_ROWS);
      });

      test('a short letter to many people in copy does not: the paper would not hold both', async () => {
        const many = Array.from({ length: 30 }, (_, at) => mailPerson(`Person Number ${at}`, `p${at}@lumen.example`));
        const h = await picked({}, { draft: lines(4), cc: many });
        expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send' });
        expect(h.did).toEqual([]);
      });

      test('one row more and it is opened as a draft: nothing is written or sent until its own yes, with the picked time in it', async () => {
        const h = await picked({}, { draft: lines(MAIL_SLOT_PAPER_ROWS - TO_ROWS + 1) });
        expect(h.did).toEqual([]);
        expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send', stay: true, no: 'close' });
        expect(notes(h.blocks()).at(-1)).toBe('Too long to send on a pick: read it first. Not sent yet. Tone [yours]');
        const paper = h.blocks().find((block) => block.kind === 'paper') as Extract<NotchBlock, { kind: 'paper' }>;
        expect(text(paper.lines[1])).toBe('[Tuesday at 10:00] would suit me.');
        await h.advance(MAIL_SLOT_FUSE_MS * 2);
        expect(h.did).toEqual([]);
        await h.answer('yes');
        expect(h.did).toEqual(['write']);
        expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_FUSE_MS });
        expect(h.plans[0]!.text).toContain('Tuesday at 10:00 would suit me.');
        await h.answer('done');
        expect(h.said()).toBe('Sent to Leo.');
      });

      test('Esc on that draft closes it and keeps the reply: the owner picked a time, and did not ask to be shown a draft to turn down', async () => {
        const h = await picked({}, { draft: lines(MAIL_SLOT_PAPER_ROWS + 1) });
        await h.answer('no');
        expect(h.store.proposal(ID)!.state).toBe('ready');
        expect(h.did).toEqual([]);
        // The no, in words, is still there.
        const again = await picked({}, { draft: lines(MAIL_SLOT_PAPER_ROWS + 1) });
        await again.answer('button', { button: 'not-needed' });
        expect(again.store.proposal(ID)!.state).toBe('declined');
      });
    });

    // The proof that a letter was seen is positive. A page that was loaded before the brain was
    // updated knows nothing of a letter under a fuse: it shows the bare line "Offering...", and
    // says "done" when it has burnt. That word alone used to send the letter nobody had seen.
    describe('a page that says the fuse ran out and does not vouch for the letter', () => {
      test('sends nothing: the draft is taken out of Gmail, it is said, and the letter is opened as a draft to read', async () => {
        const h = await picked();
        await h.advance(MAIL_SLOT_FUSE_MS);
        await h.answer('done', { seen: false });
        // Another desktop may still vouch or take it back: it is waited for to the end, and no longer.
        expect(h.did).toEqual(['write']);
        await h.advance(1499);
        expect(h.did).toEqual(['write']);
        await h.advance(1);
        expect(h.did).toEqual(['write', 'discard']);
        expect(h.said()).toBe('Not sent: the letter could not be shown whole. Here it is to read.');
        expect(h.store.proposal(ID)!.state).toBe('ready');
        await h.answer('done');
        // Not the line with the times again, to end the same way at every pick: the draft, which any page can show.
        expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send', stay: true, no: 'close' });
        expect(notes(h.blocks()).at(-1)).toBe('The letter could not be shown whole under its fuse, so nothing was sent. Read it here. Not sent yet. Tone [yours]');
        const paper = h.blocks().find((block) => block.kind === 'paper') as Extract<NotchBlock, { kind: 'paper' }>;
        expect(text(paper.lines[1])).toBe('[Tuesday at 10:00] would suit me.');
        expect(sends(h)).toBe(0);
        // Its own yes sends it as any reply is sent.
        await h.answer('yes');
        expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_FUSE_MS });
        await h.answer('done');
        expect(h.did).toEqual(['write', 'discard', 'write', 'send', 'sent?']);
        expect(h.store.proposal(ID)!.state).toBe('sent');
      });

      test('Esc on the draft it opened keeps the reply', async () => {
        const h = await picked();
        await h.answer('done', { seen: false });
        await h.advance(MAIL_SLOT_FUSE_MS + 1500);
        await h.answer('done');
        await h.answer('no');
        expect(h.store.proposal(ID)!.state).toBe('ready');
        expect(text((h.mail.homeRow() as { say: NotchPart[] }).say)).toBe('Reply to Leo is drafted');
      });

      test('when the draft cannot be taken out of Gmail again, that is what is said', async () => {
        const h = await picked({ steps: { discard: { ok: false, why: 'no bin' } } });
        await h.answer('done', { seen: false });
        await h.advance(MAIL_SLOT_FUSE_MS + 1500);
        expect(h.said()).toBe('Not sent: the letter could not be shown whole. The draft is still in your Gmail drafts.');
        expect(sends(h)).toBe(0);
      });

      test('a reply sent on its own yes never needed that word: only a letter does', async () => {
        const h = harness([row()]);
        await h.arrive();
        await h.answer('yes');
        await h.answer('yes');
        expect(h.line()).toMatchObject({ kind: 'send', ms: MAIL_FUSE_MS });
        expect((h.line() as { blocks?: unknown }).blocks).toBeUndefined();
        await h.answer('done');
        expect(h.store.proposal(ID)!.state).toBe('sent');
      });
    });

    test('the notch is to be in sight before the letter comes: the line that puts a pick in the thread says so, and a plain reply\'s does not', async () => {
      let written: () => void = () => {};
      const pick = await picked({ writeWhen: new Promise<void>((resolve) => { written = resolve; }) });
      expect(pick.line()).toMatchObject({ kind: 'work', asks: true });
      expect(parseNotchToPage({ type: 'patch', seq: 1, line: notchRuled(pick.line()!) })).toMatchObject({ line: { asks: true, asking: true } });
      written();

      const plain = harness([row()], { writeWhen: new Promise<void>(() => {}) });
      await plain.arrive();
      await plain.answer('yes');
      await plain.answer('yes');
      expect(plain.line()).toMatchObject({ kind: 'work' });
      expect((plain.line() as { asks?: boolean }).asks).toBeUndefined();
    });

    // That a pick was taken back is known of the reply, not of one line: whichever line offers that
    // reply when the second Esc lands, it is "not now".
    describe('after a pick was taken back', () => {
      const HOUR = 3_600_000;
      /** Times so near that, a few seconds on, fewer than two are still far enough ahead to be offered. */
      const near = (h: { at(): number }) => [
        { at: h.at() + 2 * HOUR + 4000, minutes: 30, words: 'today at 11:00' },
        { at: h.at() + 2 * HOUR + 5000, minutes: 30, words: 'today at 11:30' },
        { at: h.at() + 30 * HOUR, minutes: 30, words: 'tomorrow at 15:00' },
      ];

      test('the times have passed meanwhile and the plain line is up instead: Esc on it, and on the draft behind it, still keeps the reply', async () => {
        for (const how of ['line', 'draft'] as const) {
          const clock = harness([]);
          const h = harness([offers({ draft: 'Hi Leo,\ntoday at 11:00 would suit me.\nSam', time: 'today at 11:00', slots: near(clock) })]);
          await h.arrive();
          const first = keys(h)![0]!;
          await h.answer('pick', { option: first });
          await h.advance(6000);
          await h.answer('undo');
          await h.answer('done');
          // Two of the three are within two hours now: it cannot be written again here, so it is the plain line.
          expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
          if (how === 'draft') {
            await h.answer('yes');
            expect(h.line()).toMatchObject({ kind: 'sheet', no: 'close' });
          }
          await h.answer('no');
          expect([how, h.store.proposal(ID)!.state]).toEqual([how, 'ready']);
        }
      });

      test('a reply whose pick was never taken back is turned down by Esc on those same lines, as before', async () => {
        const h = harness([row()]);
        await h.arrive();
        await h.answer('yes');
        expect((h.line() as { no?: string }).no).toBeUndefined();
        await h.answer('no');
        expect(h.store.proposal(ID)!.state).toBe('declined');
      });
    });
  });

  test('a time that was taken since is not offered: the calendar is asked at the pick, and the others are still there', async () => {
    const asked: [number, number][] = [];
    const h = harness([offers()], { calendar: async (from, to) => { asked.push([from, to]); return [{ summary: 'Board call', start: '2026-11-17T10:00:00Z', end: '2026-11-17T11:00:00Z' }]; } });
    await h.arrive();
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    // Asked for the hours round that time, not for the month.
    expect(asked).toEqual([[Date.UTC(2026, 10, 17, 9, 0), Date.UTC(2026, 10, 17, 11, 30)]]);
    expect(h.did).toEqual([]);
    expect(h.said()).toBe('Tuesday at 10:00 has been taken since. Another?');
    expect(keys(h)).toEqual(['Monday at 15:00', 'Wednesday at 9:30']);
    await h.answer('pick', { option: 'Wednesday at 9:30' });
    expect(h.plans[0]!.text).toBe('Hi Leo,\nWednesday at 9:30 would suit me.\nSam');
    expect(h.said()).toBe('Offering Wednesday at 9:30 to Leo…');
  });

  test('when none of them is free any more it says so, and the reply is kept', async () => {
    const h = harness([offers()], { calendar: async () => [{ summary: 'Away', start: '2026-11-16T00:00:00Z', end: '2026-11-19T00:00:00Z' }] });
    await h.arrive();
    await h.answer('pick', { option: 'Monday at 15:00' });
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    expect(keys(h)).toEqual(['Wednesday at 9:30']);
    await h.answer('pick', { option: 'Wednesday at 9:30' });
    expect(h.said()).toBe('None of those times is free any more. The reply is kept.');
    expect(h.did).toEqual([]);
    expect(h.store.proposal(row().id)!.state).toBe('ready');
  });

  test('a calendar that cannot be reached is not a reason to hold the offer back', async () => {
    for (const calendar of [async () => null, async () => { throw new Error('signed out'); }]) {
      const h = harness([offers()], { calendar });
      await h.arrive();
      await h.answer('pick', { option: 'Tuesday at 10:00' });
      expect(h.said()).toBe('Offering Tuesday at 10:00 to Leo…');
    }
  });

  test('a time that has come too close is not on the keys any more', async () => {
    const h = harness([offers()]);
    // Monday, 13:30: Monday at 15:00 is less than two hours away.
    await h.advance(2 * 24 * HOUR + 4.5 * HOUR);
    await h.arrive();
    expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
    expect(keys(h)).toEqual(['Tuesday at 10:00', 'Wednesday at 9:30']);
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    expect(h.plans[0]!.text).toBe('Hi Leo,\nTuesday at 10:00 would suit me.\nSam');
  });

  test('when its times have passed the reply is written again for the calendar as it is, before the line', async () => {
    const later = [
      { at: Date.UTC(2026, 10, 19, 15, 0), minutes: 30, words: 'Thursday at 15:00' },
      { at: Date.UTC(2026, 10, 20, 10, 0), minutes: 30, words: 'Friday at 10:00' },
    ];
    const h = harness([offers()], { redraftNow: (before) => ({ ...before, draft: 'Hi Leo,\nThursday at 15:00 would suit me.\nSam', time: 'Thursday at 15:00', slots: later }) });
    // Wednesday: Monday and Tuesday are gone, and Wednesday at 9:30 with them.
    await h.advance(4 * 24 * HOUR);
    await h.arrive();
    expect(h.redrafts).toEqual([[row().id, {}]]);
    expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
    expect(keys(h)).toEqual(['Thursday at 15:00', 'Friday at 10:00']);
  });

  test('when it cannot be written again, it is the plain line, and the draft behind it', async () => {
    const h = harness([offers()], { redraftNow: () => null });
    await h.advance(4 * 24 * HOUR);
    await h.arrive();
    expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
    await h.answer('yes');
    expect(h.said()).toBe('Reply to Leo');
  });

  test('a reply that does not name its time once has the plain line: another time could not take its place', async () => {
    for (const draft of ['Hi Leo,\nMonday at 15:00, I repeat, Monday at 15:00.\nSam', 'Hi Leo,\nSome time on Monday.\nSam']) {
      const h = harness([offers({ draft })]);
      await h.arrive();
      expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
    }
    // And one that offers a single time is a reply like any other.
    const one = harness([offers({ slots: slots.slice(0, 1) })]);
    await one.arrive();
    expect(one.said()).toBe('You have not replied to Leo. I drafted a reply.');
  });

  // The prototype: "Friday at ten works", said over the line.
  test('a time said with the talk keys over the line picks it, and it is sent as a press would send it', async () => {
    const h = harness([offers()]);
    await h.arrive();
    expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
    // Nothing is routed while the line is still up: the keys have not taken it off.
    expect(h.mail.route('Tuesday at ten works', { source: 'spoken', at: h.at() })).toBeNull();
    // The talk keys take the notch.
    const keys = h.at();
    h.inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Listening'], play: async (stage) => { await stage.offer(['Listening'], 'ok'); return 'settled'; } });
    await settle();
    const route = h.mail.route('Tuesday at ten works', { source: 'spoken', at: keys });
    expect(route?.did).toBe('Offer Tuesday at 10:00.');
    expect(h.did).toEqual([]);
    await h.answer('yes');
    route!.run();
    await settle();
    expect(h.plans[0]!.text).toBe('Hi Leo,\nTuesday at 10:00 would suit me.\nSam');
    expect(h.said()).toBe('Offering Tuesday at 10:00 to Leo…');
    await h.answer('done');
    expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
    expect(h.store.proposal(row().id)!.state).toBe('sent');
    // Once: said again, it picks nothing.
    expect(h.mail.route('Monday at three', { source: 'spoken', at: keys })).toBeNull();
  });

  // Owner decision B13: a bare "stop" over the line of times is what Esc on it is, a no to the reply.
  test('a bare "stop" said with the talk keys over the line of times turns the reply down, as Esc there does', async () => {
    const h = harness([offers()]);
    await h.arrive();
    expect(h.said()).toBe('Leo asked to move Thursday. Offer a slot?');
    const keys = h.at();
    h.inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Listening'], play: async (stage) => { await stage.offer(['Listening'], 'ok'); return 'settled'; } });
    await settle();
    const route = h.mail.route('stop', { source: 'spoken', at: keys });
    expect(route?.did).toBe('Asked to turn the reply down, as Esc on its line of times does.');
    await h.answer('yes');
    const came: string[] = [];
    route!.run((did) => came.push(did));
    await settle();
    expect(h.store.proposal(row().id)!.state).toBe('declined');
    expect(h.plans).toEqual([]);
    expect(came).toEqual(['Stopped: the reply was turned down, as Esc on its line of times does.']);
    expect(h.said()).toBe('Turned down the reply to Leo. Nothing was sent.');
  });

  test('what is said over the line that names none of its times is not a pick, and neither is anything typed or said later', async () => {
    const h = harness([offers()]);
    await h.arrive();
    const keys = h.at();
    h.inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Listening'], play: async (stage) => { await stage.offer(['Listening'], 'ok'); return 'settled'; } });
    await settle();
    expect(h.mail.route('Friday at eleven', { source: 'spoken', at: keys })).toBeNull();
    expect(h.mail.route('open the Tuesday report', { source: 'spoken', at: keys })).toBeNull();
    expect(h.mail.route('Tuesday at ten', { source: 'typed', at: keys })).toBeNull();
    expect(h.mail.route('Tuesday at ten')).toBeNull();
    // Keys that went down well after the line had left.
    expect(h.mail.route('Tuesday at ten', { source: 'spoken', at: keys + MAIL_STEER_KEYS_MS + 1 })).toBeNull();
    expect(h.mail.route('Tuesday at ten', { source: 'spoken', at: keys })).not.toBeNull();
    // And not for ever.
    await h.advance(MAIL_STEER_SAID_MS);
    expect(h.mail.route('Tuesday at ten', { source: 'spoken', at: keys })).toBeNull();
  });

  test('a time picked by voice is asked of the calendar like any other, and one taken since brings the line back with the rest', async () => {
    const h = harness([offers()], { calendar: async () => [{ summary: 'Board call', start: '2026-11-17T10:00:00Z', end: '2026-11-17T11:00:00Z' }] });
    await h.arrive();
    const keys = h.at();
    h.inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Listening'], play: async (stage) => { await stage.offer(['Listening'], 'ok'); return 'settled'; } });
    await settle();
    const route = h.mail.route('Tuesday at ten', { source: 'spoken', at: keys });
    await h.answer('yes');
    route!.run();
    await settle();
    expect(h.did).toEqual([]);
    expect(h.said()).toBe('Tuesday at 10:00 has been taken since. Another?');
  });

  test('on the draft, the time is a word with the free times as its choices, and a choice changes the letter', async () => {
    const paper = mailDraftBlocks(offers())[0] as Extract<NotchBlock, { kind: 'paper' }>;
    expect(paper.lines[1]![1]).toEqual({ word: { name: 'when', value: 'Monday at 15:00', options: ['Monday at 15:00', 'Tuesday at 10:00', 'Wednesday at 9:30'], label: 'Time', read: 'dayTime' } });
    // Opened from Home, the draft is what is shown: the reply can be read before anything goes.
    const h = harness([offers()]);
    h.inbox.present('home', (stage) => h.mail.open(stage));
    await settle();
    expect(h.said()).toBe('Reply to Leo');
    await h.answer('word', { word: 'when', value: 'Wednesday at 9:30' });
    expect(h.store.proposal(row().id)).toMatchObject({ time: 'Wednesday at 9:30', draft: 'Hi Leo,\nWednesday at 9:30 would suit me.\nSam' });
    // The other times are still its choices.
    const again = (h.blocks()[0] as Extract<NotchBlock, { kind: 'paper' }>).lines[1]![1];
    expect(again).toMatchObject({ word: { value: 'Wednesday at 9:30', options: ['Monday at 15:00', 'Tuesday at 10:00', 'Wednesday at 9:30'] } });
    await h.answer('yes');
    expect(h.plans[0]!.text).toBe('Hi Leo,\nWednesday at 9:30 would suit me.\nSam');
    // Sent from the draft, it is a reply that was sent: the line is the usual one.
    expect(h.said()).toBe('Sending to Leo…');
  });

  test('a time of the owner\'s own, typed on the draft, takes the free times off the keys: the letter no longer names one of them', async () => {
    const typed = harness([offers()]);
    typed.inbox.present('home', (stage) => typed.mail.open(stage));
    await settle();
    await typed.answer('word', { word: 'when', value: 'Friday at 16:00' });
    const kept = typed.store.proposal(row().id)!;
    expect(kept).toMatchObject({ time: 'Friday at 16:00', draft: 'Hi Leo,\nFriday at 16:00 would suit me.\nSam' });
    // A reply in that state, when it speaks up: the plain line, and the draft behind it.
    const h = harness([kept]);
    await h.arrive();
    expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
  });
});

// The prototype: after a reply went in a tone the owner chose, "Always use a short tone with Marco?"
describe('a manner the owner chose becomes how that person is written to', () => {
  /** A reply goes out in the tone the owner turned its draft to. */
  const sentIn = async (h: ReturnType<typeof harness>, tone: string | null): Promise<void> => {
    await h.arrive();
    await h.answer('yes');
    if (tone) await h.answer('word', { word: 'tone', value: tone });
    await h.answer('yes');
    await h.answer('done');
    expect(h.said()).toBe('Sent to Leo.');
    await h.answer('done');
  };

  test('after the reply went it asks once, and a yes is kept for that person', async () => {
    const h = harness([row()]);
    await sentIn(h, 'shorter');
    expect(h.line()).toMatchObject({ kind: 'offer', yes: 'yes', src: 'mail' });
    expect(h.said()).toBe('Always use a short tone with Leo?');
    expect(h.store.tone(leo.address)).toBe('');
    await h.answer('yes');
    expect(h.said()).toBe('Remembered.');
    expect(h.store.tone(leo.address)).toBe('shorter');
    expect(h.store.tones()).toMatchObject([{ address: 'leo@lumen.example', name: 'Leo Bianchi', tone: 'shorter' }]);
    await h.answer('done');
    expect(h.line()).toBeNull();
    // The reply itself went before the question, and is sent whatever is answered.
    expect(h.store.proposal(row().id)!.state).toBe('sent');
  });

  test('each manner has its own word in the question', async () => {
    const h = harness([row()]);
    await sentIn(h, 'warmer');
    expect(h.said()).toBe('Always use a warm tone with Leo?');
  });

  test('a no is not asked again for that person and that manner; left alone, it may be asked the next time', async () => {
    const no = harness([row()]);
    await sentIn(no, 'shorter');
    await no.answer('no');
    expect(no.store.tone(leo.address)).toBe('');
    expect(no.store.toneAsked(leo.address)).toBe('shorter');
    // The next reply to Leo that goes shorter: no question.
    const later = row({ id: mailProposalId(T2, AT + 5000), thread: T2, messageAt: AT + 5000 });
    no.store.put(later);
    no.mail.sync();
    await sentIn(no, 'shorter');
    expect(no.line()).toBeNull();

    const left = harness([row()]);
    await sentIn(left, 'shorter');
    await left.answer('fold');
    expect(left.store.toneAsked(leo.address)).toBe('');
  });

  test('a reply that went as the owner writes, or in the manner that already stands, asks nothing', async () => {
    const own = harness([row()]);
    await sentIn(own, null);
    expect(own.line()).toBeNull();
    // Prepared in the manner that stands for Leo, and sent as it was.
    const stands = harness([row({ tone: 'shorter' })]);
    stands.store.setTone(leo, 'shorter', AT);
    await sentIn(stands, null);
    expect(stands.line()).toBeNull();
    // Turned to another manner on its draft: that one is asked about, and takes the place of the first.
    const other = harness([row({ tone: 'shorter' })]);
    other.store.setTone(leo, 'shorter', AT);
    await sentIn(other, 'warmer');
    expect(other.said()).toBe('Always use a warm tone with Leo?');
    await other.answer('yes');
    expect(other.store.tone(leo.address)).toBe('more warmly');
  });

  test('how people are written to stands in Memory, each as one thing that can be forgotten', () => {
    const tones = [
      { address: 'leo@lumen.example', name: 'Leo Bianchi', tone: 'shorter', at: 2 },
      { address: 'anna@lumen.example', name: '', tone: 'more formally', at: 1 },
      { address: 'x@lumen.example', name: 'X', tone: 'like a pirate', at: 0 },
    ];
    expect(mailToneFacts(tones)).toEqual([
      { id: 'tone:leo@lumen.example', about: 'Leo Bianchi', text: 'gets short replies', source: 'you said so on the notch' },
      { id: 'tone:anna@lumen.example', about: 'anna@lumen.example', text: 'gets formal replies', source: 'you said so on the notch' },
    ]);
    expect(mailToneFacts(tones, 'leo').map((one) => one.id)).toEqual(['tone:leo@lumen.example']);
    expect(mailToneFacts(tones, ' ANNA ').map((one) => one.id)).toEqual(['tone:anna@lumen.example']);
    expect(mailToneFacts(tones, 'sam')).toEqual([]);
  });
});

describe('coming to Gmail', () => {
  test('each reply speaks up by itself once, the newest first, and one that is on the notch is left as it is', async () => {
    const older = row({ id: mailProposalId(T2, AT - 1000), thread: T2, messageAt: AT - 1000, who: anna });
    const h = harness([row(), older]);
    // Mail is one thing in the count, however many replies wait in it.
    expect(h.count()).toBe(1);
    await h.arrive();
    expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
    const shown = h.line()!.id;
    await h.arrive();
    expect(h.line()!.id).toBe(shown);
    await h.answer('fold');
    await h.arrive();
    expect(h.said()).toBe('You have not replied to Anna. I drafted a reply.');
    // It is on the notch, and nothing else waits behind it.
    expect(h.count()).toBe(0);
    await h.answer('fold');
    expect(h.count()).toBe(0);
    await h.arrive();
    expect(h.line()).toBeNull();
    // Both seen: neither is in the count, and both are kept.
    expect(h.store.ready().length).toBe(2);
    expect(text((h.mail.homeRow() as { say: NotchPart[] }).say)).toBe('2 replies drafted, waiting for your word');
  });

  test('with nobody waiting it says so, truthfully, and not again each time', async () => {
    const h = harness([]);
    await h.arrive();
    expect(h.looks()).toBe(1);
    expect(h.said()).toBe('Nobody in your mail is waiting for a reply.');
    await h.answer('done');
    await h.arrive();
    expect(h.line()).toBeNull();
  });

  // Found on the owner's first try, 15 November 2026: Gmail was open, the month was still being read, and
  // the notch said nothing at all. It says that it is reading, once, and what came of it when it has read.
  test('while the mailbox is still being read it does not wait for that: it says so, once, and is owed an answer', async () => {
    const empty = harness([], { reading: true });
    expect(await empty.mail.arrived()).toBe('reading');
    await settle();
    expect(empty.looks()).toBe(0);
    expect(empty.said()).toBe('I am reading your mail. One moment.');
    await empty.answer('done');
    expect(await empty.mail.arrived()).toBe('reading');
    await settle();
    expect(empty.line()).toBeNull();
    // What is ready already speaks, reading or not.
    const some = harness([row()], { reading: true });
    expect(await some.mail.arrived()).toBe('spoke');
    await settle();
    expect(some.looks()).toBe(0);
    expect(some.said()).toBe('You have not replied to Leo. I drafted a reply.');
  });

  // The first look is the last two days. That nobody is waiting is not known until the month has been read.
  test('"nobody is waiting" is kept for when the whole month has been read', async () => {
    let monthRead = false;
    const h = harness([], { monthRead: () => monthRead });
    expect(await h.mail.arrived()).toBe('reading');
    await settle();
    expect(h.said()).toBe('I am reading your mail. One moment.');
    await h.answer('done');
    monthRead = true;
    expect(await h.mail.arrived()).toBe('said');
    await settle();
    expect(h.said()).toBe('Nobody in your mail is waiting for a reply.');
  });

  test('a mailbox that cannot be reached is said to be so, whether or not the month was read', async () => {
    const h = harness([], { monthRead: () => false, look: { through: null, listed: 0, read: 0, asked: 0, prepared: 0, overtaken: 0 } });
    expect(await h.mail.arrived()).toBe('said');
    await settle();
    expect(h.said()).toBe('I cannot see your mail right now. My own browser may not be signed in to Gmail.');
  });

  test('when the mail cannot be seen, that is what it says', async () => {
    const h = harness([], { look: { through: null, listed: 0, read: 0, asked: 0, prepared: 0, overtaken: 0 } });
    await h.arrive();
    expect(h.said()).toBe('I cannot see your mail right now. My own browser may not be signed in to Gmail.');
  });
});

// Pass 8: a reply to a mail that has just come speaks from anywhere, always with its source.
describe('from anywhere', () => {
  test('outside Gmail the line names its source; in Gmail the place itself does', async () => {
    let inGmail = false;
    const h = harness([row()], { inGmail: () => inGmail });
    h.mail.speak();
    await settle();
    expect(h.said()).toBe('In Gmail: you have not replied to Leo. I drafted a reply.');
    expect(h.line()).toMatchObject({ kind: 'offer', src: 'mail', unasked: true });
    expect((h.line()!.say[0] as { em: string }).em).toBe('In Gmail:');
    await h.answer('fold');
    inGmail = true;
    h.store.put(row({ id: mailProposalId(T2, AT), thread: T2 }));
    h.mail.speak();
    await settle();
    expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
  });

  test('several at once, outside Gmail, are one line with the source in front', async () => {
    const other = row({ id: mailProposalId(T2, AT - 1000), thread: T2, messageAt: AT - 1000, who: anna });
    const h = harness([row(), other], { inGmail: () => false });
    await h.open();
    expect(h.said()).toBe('In Gmail: 2 people are waiting for a reply. I drafted them.');
  });

  test('speaking does not take the notch from what is on it, and does not use up the reply\'s one say', async () => {
    const h = harness([row()], { inGmail: () => false });
    h.inbox.present('other', async (stage) => { await stage.say(['Something else.'], 5000); });
    await settle();
    h.mail.speak();
    await settle();
    expect(h.said()).toBe('Something else.');
    await h.answer('done');
    h.mail.speak();
    await settle();
    expect(h.said()).toBe('In Gmail: you have not replied to Leo. I drafted a reply.');
  });

  test('replies another line has told of do not each speak up after it, and wait in Home', async () => {
    const other = row({ id: mailProposalId(T2, AT - 1000), thread: T2, messageAt: AT - 1000, who: anna, createdAt: AT - 500 });
    const h = harness([row(), other], { inGmail: () => false });
    expect(h.mail.newSince(AT)).toBe(1);
    expect(h.mail.newSince(AT - 1000)).toBe(2);
    h.mail.told();
    await settle();
    expect(h.count()).toBe(0);
    expect(h.mail.newSince(AT - 1000)).toBe(0);
    h.mail.speak();
    await settle();
    expect(h.line()).toBeNull();
    expect(text((h.mail.homeRow() as { say: NotchPart[] }).say)).toBe('2 replies drafted, waiting for your word');
  });
});

describe('several replies waiting', () => {
  const older = row({ id: mailProposalId(T2, AT - 1000), thread: T2, messageAt: AT - 1000, who: anna, subject: 'Invoice 114', cc: [], to: [anna], draft: 'Hi Anna,\nPaid today.\nSam', time: null, missing: '' });

  // A month of unanswered mail must never stand between the owner and the rest of the notch.
  test('are one line when the owner comes to the notch, and a list of who and what behind it', async () => {
    const h = harness([row(), older]);
    await h.open();
    expect(h.said()).toBe('2 people are waiting for a reply. I drafted them.');
    expect(h.line()).toMatchObject({ kind: 'offer', yes: 'show', src: 'mail' });
    await h.answer('yes');
    expect(h.said()).toBe('2 replies wait');
    expect(h.blocks()).toEqual([
      { kind: 'row', id: T1, lead: 'Leo', say: ['Deck for Thursday?'], go: true },
      { kind: 'row', id: T2, lead: 'Anna', say: ['Invoice 114'], go: true },
    ]);
  });

  test('a row opens its reply at the draft, and the list comes back with what is left', async () => {
    const h = harness([row(), older]);
    await h.open();
    await h.answer('yes');
    await h.answer('go', { row: T2 });
    expect(h.said()).toBe('Reply to Anna');
    expect((h.blocks()[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Hi Anna,', 'Paid today.', 'Sam']);
    await h.answer('yes');
    await h.answer('done');
    expect(h.plans).toEqual([{ thread: T2, to: ['anna@lumen.example'], cc: [], text: 'Hi Anna,\nPaid today.\nSam' }]);
    expect(h.said()).toBe('Sent to Anna.');
    await h.answer('done');
    expect(h.said()).toBe('1 reply waits');
    expect(h.blocks().map((block) => (block as { id?: string }).id)).toEqual([T1]);
    // Esc on a draft opened from the list closes the draft. The reply is kept, and the list is back.
    // Found on the owner's first evening with it (15 November 2026): ten replies were turned down in
    // eleven minutes, by the key that everywhere else means "back".
    await h.answer('go', { row: T1 });
    expect(h.said()).toBe('Reply to Leo');
    // The key says what it does here: it is not the "no" of a reply that was offered.
    expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send', stay: true, no: 'back' });
    await h.answer('no');
    expect(h.store.proposal(row().id)!.state).toBe('ready');
    expect(h.said()).toBe('1 reply waits');
    // Turning it down is said in words, on the draft, and is a no to that reply only.
    await h.answer('go', { row: T1 });
    await h.answer('button', { button: 'not-needed' });
    expect(h.store.proposal(row().id)!.state).toBe('declined');
    expect(h.store.proposal(older.id)!.state).toBe('sent');
    // Both are dealt with, and the round they were opened in ends on its last word.
    expect(h.said()).toBe('That is everything.');
    await h.answer('done');
    expect(h.line()).toBeNull();
    expect(h.count()).toBe(0);
  });

  test('a row says what its thread is when that is known, and its subject when it is not', async () => {
    const h = harness([row({ about: 'Leo wants the deck before Thursday\'s call.' }), older]);
    await h.open();
    await h.answer('yes');
    // The row begins with the name, so the sentence does not say it twice.
    expect(h.blocks()).toEqual([
      { kind: 'row', id: T1, lead: 'Leo', say: ['wants the deck before Thursday\'s call.'], go: true },
      { kind: 'row', id: T2, lead: 'Anna', say: ['Invoice 114'], go: true },
    ]);
    // A sentence that begins with somebody else is left whole.
    const other = harness([row({ about: 'The Lumen team asks for the deck.' }), older]);
    await other.open();
    await other.answer('yes');
    expect(text((other.blocks()[0] as { say: NotchPart[] }).say)).toBe('The Lumen team asks for the deck.');
  });

  // The owner, 15 November 2026: "when I click it for Jarvis to show me the draft, it takes so long".
  // Measured on their brain: the mailbox was asked three things first, each behind a look through the month.
  test('a draft the owner asks for is up at once: the mailbox is asked behind it, not before it', async () => {
    let tell: (still: boolean | null) => void = () => {};
    const h = harness([row(), older], { stillWaitsWhen: new Promise((resolve) => { tell = resolve; }) });
    await h.open();
    await h.answer('yes');
    await h.answer('go', { row: T2 });
    // The mailbox has said nothing yet, and the draft is there.
    expect(h.asks.still).toBe(1);
    expect(h.said()).toBe('Reply to Anna');
    expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send' });
    // It answers: the thread still waits. Nothing changes on the notch.
    tell(true);
    await settle();
    expect(h.said()).toBe('Reply to Anna');
    expect(h.store.proposal(older.id)!.state).toBe('ready');
  });

  test('when the mailbox then says the thread moved on, the draft is taken away with the reason, and the list is back', async () => {
    let tell: (still: boolean | null) => void = () => {};
    const h = harness([row(), older], { stillWaitsWhen: new Promise((resolve) => { tell = resolve; }) });
    await h.open();
    await h.answer('yes');
    await h.answer('go', { row: T2 });
    expect(h.said()).toBe('Reply to Anna');
    tell(false);
    await settle();
    expect(h.said()).toBe('The thread has moved on since. This reply is no longer needed.');
    expect(h.store.proposal(older.id)!.state).toBe('answered');
    expect(h.did).toEqual([]);
    await h.answer('done');
    expect(h.said()).toBe('1 reply waits');
    expect(h.blocks().map((block) => (block as { id?: string }).id)).toEqual([T1]);
  });

  test('a mailbox that cannot say is not a reason to take a draft away', async () => {
    const h = harness([row(), older], { stillWaits: null });
    await h.open();
    await h.answer('yes');
    await h.answer('go', { row: T2 });
    expect(h.said()).toBe('Reply to Anna');
    expect(h.store.proposal(older.id)!.state).toBe('ready');
  });

  test('Esc on the line about them all, or on the list, turns nobody\'s reply down, and they wait in Home', async () => {
    const h = harness([row(), older]);
    await h.open();
    await h.answer('no');
    expect(h.store.ready().length).toBe(2);
    // Seen: out of the count, so that the next tap on the resting notch is the text field.
    expect(h.count()).toBe(0);
    // (This inbox is not told of Home. In the product, replies that wait there keep the round from saying it was everything.)
    if (h.line()) await h.answer('done');
    expect(h.line()).toBeNull();
    // From Home's row: the list. Esc on it closes it.
    h.inbox.present('home', (stage) => h.mail.open(stage));
    await settle();
    expect(h.said()).toBe('2 replies wait');
    await h.answer('no');
    expect(h.store.ready().length).toBe(2);
    expect(h.line()).toBeNull();
  });

  test('Home has one row for them, and it opens the reply when one waits and the list when several do', async () => {
    const none = harness([]);
    expect(none.mail.homeRow()).toBeNull();
    const one = harness([row()]);
    one.inbox.present('home', (stage) => one.mail.open(stage));
    await settle();
    expect(one.said()).toBe('Reply to Leo');
    expect(one.line()).toMatchObject({ kind: 'sheet', yes: 'send', no: 'close' });
    // Opened from Home, it has been seen: it is not also in the count. Esc closes it, and it is kept.
    await one.answer('no');
    expect(one.count()).toBe(0);
    expect(one.store.proposal(row().id)!.state).toBe('ready');
    expect(one.line()).toBeNull();
    const two = harness([row(), older]);
    two.inbox.present('home', (stage) => two.mail.open(stage));
    await settle();
    expect(two.said()).toBe('2 replies wait');
  });

  test('a reply prepared after the others were seen is the only one in the count, and the only one its line is about', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('fold');
    expect(h.count()).toBe(0);
    h.store.put(older);
    h.mail.sync();
    await settle();
    expect(h.count()).toBe(1);
    await h.open();
    expect(h.said()).toBe('You have not replied to Anna. I drafted a reply.');
    await h.answer('fold');
    expect(h.count()).toBe(0);
    expect(text((h.mail.homeRow() as { say: NotchPart[] }).say)).toBe('2 replies drafted, waiting for your word');
  });

  test('with one reply waiting the owner gets the line about it, not a list of one', async () => {
    const h = harness([row()]);
    await h.open();
    expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
  });
});

describe('keeping the notch in line with the replies that wait', () => {
  test('mail leaves the count without a word when the last reply is answered elsewhere, and is back when one waits again', async () => {
    const h = harness([row()]);
    expect(h.count()).toBe(1);
    h.store.move(row().id, 'ready', 'answered', AT + 5);
    h.mail.sync();
    await settle();
    expect(h.count()).toBe(0);
    h.store.put(row({ id: mailProposalId(T2, AT), thread: T2 }));
    h.mail.sync();
    await settle();
    expect(h.count()).toBe(1);
    expect(h.line()).toBeNull();
  });

  test('a newer message in the same thread takes the place of the old reply: one reply per thread', async () => {
    const h = harness([row()]);
    h.store.move(row().id, 'ready', 'answered', AT + 5);
    h.store.put(row({ id: mailProposalId(T1, AT + 3_600_000), messageAt: AT + 3_600_000, draft: 'Hi Leo,\nSorry for the wait.\nSam', time: null }));
    h.mail.sync();
    await settle();
    expect(h.count()).toBe(1);
    await h.open();
    await h.answer('yes');
    expect((h.blocks()[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Hi Leo,', 'Sorry for the wait.', 'Sam']);
  });

  test('a reply that is no longer an answer to the last word does not speak up by itself', async () => {
    // Nobody is waiting on the notch: the mailbox is asked first, and nothing is said and then taken back.
    const h = harness([row()], { stillWaits: false });
    await h.arrive();
    expect(h.asks.still).toBe(1);
    expect(h.line()).toBeNull();
    expect(h.did).toEqual([]);
  });

  test('when the owner came for it, it is not left on the notch either: they are told the thread moved on', async () => {
    const h = harness([row()], { stillWaits: false });
    await h.open();
    expect(h.said()).toBe('The thread has moved on since. This reply is no longer needed.');
    expect(h.store.proposal(row().id)!.state).toBe('answered');
    expect(h.did).toEqual([]);
    await h.answer('done');
    expect(h.count()).toBe(0);
    expect(h.mail.homeRow()).toBeNull();
  });

  test('after the last reply was sent from the notch, a new one is counted again', async () => {
    const h = harness([row()]);
    await h.open();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('done');
    await h.answer('done');
    expect(h.count()).toBe(0);
    h.store.put(row({ id: mailProposalId(T2, AT), thread: T2 }));
    h.mail.sync();
    await settle();
    expect(h.count()).toBe(1);
  });
});

// The owner, 17 November 2026: "I received like a proposal by email, and I
// don't want to accept that proposal, but the draft was a draft that would
// accept the proposal. So I want a way for me to steer the draft, and that's
// very important."
/** The notch's own words as the table has them, for the draft to ask (B14): a stand-in that knows a few. */
const tableLike = (asked: string[]) => (text: string): NotchIntent | null => {
  asked.push(text);
  if (/^tell (Anna|Leo|Vera|Marta) /i.test(text)) return { id: 'people.say', feature: 'people', band: 'command' } as NotchIntent;
  if (/^undo\b/i.test(text)) return { id: 'teach.undo', feature: 'teach', band: 'command' } as NotchIntent;
  if (/^watch me$|show you how/i.test(text)) return { id: 'teach.watch', feature: 'teach', band: 'command' } as NotchIntent;
  return ['settings', 'day one'].includes(text) ? ({ id: 'x', feature: 'prefs', band: 'open' } as NotchIntent) : null;
};

describe('the owner steers what a reply says', () => {
  /** A reply Jarvis was sure of: nothing missing, nothing told. It says yes. */
  const sure = (): MailProposalRow => row({ missing: '', time: null, draft: 'Hi Leo,\nHappy to go ahead with the proposal.\nSam' });
  /**
   * Something else takes the notch, as the talk keys do: the draft goes back
   * to waiting. Comes back with how the words then said came: spoken, with
   * the keys that went down at that moment.
   */
  const takenAway = async (h: ReturnType<typeof harness>): Promise<{ source: 'spoken'; at: number }> => {
    const keys = { source: 'spoken' as const, at: h.at() };
    h.inbox.add({
      id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, once: true, asked: true,
      title: () => ['Listening'],
      play: async (stage) => { await stage.say(['Listening'], 800); return 'settled'; },
    });
    await h.advance(4000);
    return keys;
  };

  test('one click turns it round: "say no" writes the reply again as a no, and that is what is sent', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    expect(notes(h.blocks())).toEqual(['Not what you would say? [tell me]', 'Not sent yet. Tone [yours]']);
    await h.answer('word', { word: 'told', value: 'say no' });
    expect(h.redrafts).toEqual([[sure().id, { told: 'say no' }]]);
    expect(notes(h.blocks())).toEqual(['You told me: say no [change]', 'Not sent yet. Tone [yours]']);
    expect((h.blocks()[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Hi Leo,', 'say no.', 'Sam']);
    // Turned again, in their own words this time.
    await h.answer('word', { word: 'told', value: 'Decline, but ask to talk again in January' });
    expect(h.redrafts.at(-1)).toEqual([sure().id, { told: 'Decline, but ask to talk again in January' }]);
    await h.answer('yes');
    expect(h.plans[0]!.text).toBe('Hi Leo,\nDecline, but ask to talk again in January.\nSam');
  });

  test('said with the talk keys while the draft is open: it is written again with that, and comes back up', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    expect(h.said()).toBe('Reply to Leo');
    // The keys are held: the draft leaves the notch for the listening.
    const keys = await takenAway(h);
    const route = h.mail.route('Decline it, we are full until January.', keys);
    expect(route?.did).toBe('Write the reply again, as told.');
    // Routing changes nothing by itself: it is asked twice for one sentence.
    expect(h.redrafts).toEqual([]);
    route!.run();
    await h.advance(0);
    expect(h.redrafts).toEqual([[sure().id, { told: 'Decline it, we are full until January.' }]]);
    // The draft is back, written again, and says what it was told.
    expect(h.said()).toBe('Reply to Leo');
    expect(notes(h.blocks())).toEqual(['You told me: Decline it, we are full until January. [change]', 'Not sent yet. Tone [yours]']);
    // Nothing was sent by saying it.
    expect(h.plans).toEqual([]);
    await h.answer('yes');
    expect(h.plans[0]!.text).toBe('Hi Leo,\nDecline it, we are full until January..\nSam');
  });

  // Owner decision B13 (1 December 2026): a bare "stop" does to the draft what one Esc on it does.
  test('a bare "stop" said over an offered reply\'s draft is Esc on it: the reply is turned down, nothing is sent, and it is said', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    expect(h.line()).toMatchObject({ kind: 'sheet', yes: 'send' });
    expect((h.line() as { no?: string }).no).toBeUndefined();
    const keys = await takenAway(h);
    // Not words for the reply ("stop it" was, before): the stop is a control word, and stands before them.
    expect(h.mail.intents().filter((one) => one.match('stop it', keys) !== null).map((one) => `${one.id} ${one.band}`)).toEqual(['mail.stop control', 'mail.steer up']);
    const route = h.mail.route('stop', keys);
    expect(route?.did).toBe('Asked to turn the reply down, as Esc on its draft does.');
    expect(h.store.proposal(sure().id)!.state).toBe('ready');
    const came: string[] = [];
    route!.run((did) => came.push(did));
    await h.advance(0);
    expect(h.store.proposal(sure().id)!.state).toBe('declined');
    expect(h.plans).toEqual([]);
    expect(h.redrafts).toEqual([]);
    expect(came).toEqual(['Stopped: the reply was turned down, as Esc on its draft does.']);
    expect(h.said()).toBe('Turned down the reply to Leo. Nothing was sent.');
    // In hand no more.
    expect(h.mail.route('stop', keys)).toBeNull();
  });

  test('a bare "stop" said over the line that offers the draft turns the reply down, as Esc there does', async () => {
    const h = harness([sure()]);
    await h.arrive();
    expect(h.said()).toBe('You have not replied to Leo. I drafted a reply.');
    const keys = await takenAway(h);
    const route = h.mail.route('stop', keys);
    expect(route?.did).toBe('Asked to turn the reply down, as Esc on the line that offers it does.');
    const came: string[] = [];
    route!.run((did) => came.push(did));
    await h.advance(0);
    expect(h.store.proposal(sure().id)!.state).toBe('declined');
    expect(came).toEqual(['Stopped: the reply was turned down, as Esc on the line that offers it does.']);
    expect(h.said()).toBe('Turned down the reply to Leo. Nothing was sent.');
  });

  // Round 3 of the review: an urgent line (an approval) took the notch from the reply, and two seconds later the
  // keys went down over that approval. "Stop" is about the approval, not the reply.
  test('a bare "stop" with keys pressed after something else took a reply\'s line off is not about the reply', async () => {
    const urgent = (h: ReturnType<typeof harness>): void => {
      h.inbox.add({ id: 'approval', subject: 'approval', class: 'person', speaks: true, urgent: true, asked: true, title: () => ['May I?'], play: async (stage) => { await stage.offer(['May I run this command?'], 'approve', { fold: 0 }); return 'settled'; } });
    };
    // The line that offers the draft.
    const offer = harness([sure()]);
    await offer.arrive();
    expect(offer.said()).toBe('You have not replied to Leo. I drafted a reply.');
    urgent(offer);
    await settle();
    await offer.advance(2000);
    expect(offer.mail.route('stop', { source: 'spoken', at: offer.at() })).toBeNull();
    // The draft.
    const draft = harness([sure()]);
    await draft.arrive();
    await draft.answer('yes');
    urgent(draft);
    await settle();
    await draft.advance(2000);
    expect(draft.mail.route('stop', { source: 'spoken', at: draft.at() })).toBeNull();
    expect(draft.store.proposal(sure().id)!.state).toBe('ready');
    // The keys that took it off, a moment before it left: about the reply.
    const took = harness([sure()]);
    await took.arrive();
    const keys = took.at();
    urgent(took);
    await settle();
    expect(took.mail.route('stop', { source: 'spoken', at: keys })).not.toBeNull();
  });

  test('a bare "stop" is about the reply only when said with the keys that took it off: typed, or with later keys, it is not', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    const keys = await takenAway(h);
    expect(h.mail.route('stop', { source: 'typed', at: keys.at })).toBeNull();
    expect(h.mail.route('stop')).toBeNull();
    expect(h.mail.route('stop', { source: 'spoken', at: h.at() + MAIL_STEER_KEYS_MS + 1 })).toBeNull();
    expect(h.mail.route('stop', keys)).not.toBeNull();
  });

  test('a reply answered elsewhere before the stop ran is not turned down again, and that is said', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    const keys = await takenAway(h);
    const route = h.mail.route('stop', keys)!;
    h.store.move(sure().id, 'ready', 'sent', h.at());
    const came: string[] = [];
    route.run((did) => came.push(did));
    await h.advance(0);
    expect(h.store.proposal(sure().id)!.state).toBe('sent');
    expect(came).toEqual(['Could not stop: the reply had been answered already.']);
    expect(h.said()).toBe('That reply had been answered already: nothing was changed.');
  });

  test('a bare "stop" said over a draft opened from the list closes it and keeps the reply, as Esc there does', async () => {
    const other = row({ id: mailProposalId(T2, AT - 1000), thread: T2, messageAt: AT - 1000, who: anna, subject: 'Invoice 114', cc: [], to: [anna], draft: 'Hi Anna,\nPaid today.\nSam', time: null, missing: '' });
    const h = harness([sure(), other]);
    await h.open();
    await h.answer('yes');
    await h.answer('go', { row: T1 });
    expect(h.line()).toMatchObject({ kind: 'sheet', no: 'back' });
    const keys = await takenAway(h);
    const route = h.mail.route('stop', keys);
    expect(route?.did).toBe('Asked to close the reply\'s draft and keep the reply.');
    const came: string[] = [];
    route!.run((did) => came.push(did));
    await h.advance(0);
    expect(h.store.proposal(sure().id)!.state).toBe('ready');
    expect(h.plans).toEqual([]);
    expect(came).toEqual(['Stopped: closed the reply\'s draft; the reply is kept.']);
    expect(h.said()).toBe('Closed the reply to Leo. It is kept.');
  });

  // Owner decision B14 (1 December 2026): with a draft open the notch's own commands, what it opens, and
  // "open ..." come first; the rest still edits the draft.
  test('with a draft open, the notch\'s own words and "open ..." are not what the reply is to say; the rest is', async () => {
    const asked: string[] = [];
    const h = harness([sure()], { own: tableLike(asked) });
    await h.arrive();
    await h.answer('yes');
    const keys = await takenAway(h);
    for (const words of ['settings', 'undo', 'Undo.', 'day one', 'watch me', 'open Slack', 'please open the Q3 deck', "tell Vera I'm late"]) expect([words, h.mail.route(words, keys)]).toEqual([words, null]);
    // The reply is to Leo, with Anna in Cc: a word for either is what the reply is to say, as before. So is
    // "undo that", "I'll show you how it works", how the reply opens, and anything else.
    for (const words of ["tell Leo I'm late", "tell Anna I'm late", 'undo that', "I'll show you how it works on Thursday", 'open with a thank you for the deck', 'open by saying sorry for the delay', 'decline it, we are full until January', 'remind me at 5', 'openly say no']) {
      expect([words, h.mail.route(words, keys)?.did]).toEqual([words, 'Write the reply again, as told.']);
    }
    expect(asked).toContain('settings');
  });

  test('"tell X": X is somebody the reply is to when X wrote it, is in its To or Cc, or is the first part of one of their addresses', async () => {
    const marta = mailPerson('Marta Neri', 'marta@lumen.example');
    const leonardo = mailPerson('Leonardo Rossi', 'leo.rossi@lumen.example');
    // Leo wrote, and the reply goes to Marta: a word for Leo or Marta is the reply's, for Vera it is not.
    const sent = harness([sure()].map((one) => ({ ...one, to: [marta], cc: [] })), { own: tableLike([]) });
    await sent.arrive();
    await sent.answer('yes');
    const keys = await takenAway(sent);
    expect(sent.mail.route("tell Leo I'm late", keys)?.did).toBe('Write the reply again, as told.');
    expect(sent.mail.route("tell Marta I'm late", keys)?.did).toBe('Write the reply again, as told.');
    expect(sent.mail.route("tell Anna I'm late", keys)).toBeNull();
    // Leonardo wrote from leo.rossi@: "tell Leo" is about him.
    const named = harness([sure()].map((one) => ({ ...one, who: leonardo, to: [leonardo], cc: [] })), { own: tableLike([]) });
    await named.arrive();
    await named.answer('yes');
    const keys2 = await takenAway(named);
    expect(named.mail.route("tell Leo I'm running late", keys2)?.did).toBe('Write the reply again, as told.');
    expect(named.mail.route("tell Anna I'm running late", keys2)).toBeNull();
  });

  test('without the table (a notch built without it) the draft takes those words, as before', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    const keys = await takenAway(h);
    expect(h.mail.route('settings', keys)?.did).toBe('Write the reply again, as told.');
    // "Open ..." too: with no table nothing is taken out of the draft.
    expect(h.mail.route('open Slack', keys)?.did).toBe('Write the reply again, as told.');
  });

  test('"tell X" does not take a name out of an address part that names nobody (team@, info@, hi@)', async () => {
    const team = mailPerson('Lumen', 'team@lumen.example');
    const h = harness([sure()].map((one) => ({ ...one, who: team, to: [team], cc: [] })), { own: (text) => (/^tell /i.test(text) ? ({ id: 'people.say', feature: 'people', band: 'command' } as NotchIntent) : null) });
    await h.arrive();
    await h.answer('yes');
    const keys = await takenAway(h);
    // "Team" is no colleague of the reply's, so the word goes to the team of the organisation, not into the reply.
    expect(h.mail.route("tell team I'm late", keys)).toBeNull();
    expect(h.mail.route("tell Lumen I'm late", keys)?.did).toBe('Write the reply again, as told.');
  });

  test('what is said is about the draft only while it is open, or was a moment ago', async () => {
    const h = harness([sure()]);
    // No draft is open: the same words are an instruction like any other.
    expect(h.mail.route('Decline it, we are full until January')).toBeNull();
    await h.arrive();
    // The line that offers the draft is not the draft.
    expect(h.mail.route('Decline it')).toBeNull();
    await h.answer('yes');
    // Open: it is.
    expect(h.mail.route('Decline it')).not.toBeNull();
    const keys = await takenAway(h);
    await h.advance(MAIL_STEER_SAID_MS - 10_000);
    expect(h.mail.route('Decline it', keys)).not.toBeNull();
    await h.advance(20_000);
    // Long after: it is not.
    expect(h.mail.route('Decline it', keys)).toBeNull();
  });

  // The hardening audit, 17 November 2026: for 45 seconds after a draft left
  // the notch, anything said or typed was taken as what that reply should
  // say. "Open the Q3 deck" never opened the deck.
  test('a draft that left the notch is meant only by what was said with the keys that took it off', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    const keys = await takenAway(h);
    // Typed a moment later: an instruction like any other.
    expect(h.mail.route('Open the Q3 deck', { source: 'typed', at: h.at() })).toBeNull();
    // Said with keys that went down well after the draft had gone: the same.
    expect(h.mail.route('Open the Q3 deck', { source: 'spoken', at: h.at() + MAIL_STEER_KEYS_MS + 1 })).toBeNull();
    // Nothing known about how the words came: not taken.
    expect(h.mail.route('Open the Q3 deck')).toBeNull();
    // Said with the keys that took it off: what the reply is to say.
    expect(h.mail.route('Decline it', keys)).not.toBeNull();
  });

  test('a draft the owner closed, sent or turned down is in hand no more', async () => {
    const closed = harness([sure()]);
    await closed.arrive();
    await closed.answer('yes');
    await closed.answer('no');
    expect(closed.mail.route('Decline it')).toBeNull();

    const sent = harness([sure()]);
    await sent.arrive();
    await sent.answer('yes');
    await sent.answer('yes');
    await sent.advance(MAIL_FUSE_MS + 3000);
    expect(sent.mail.route('Decline it')).toBeNull();
  });

  test('a question is not what a reply is to say, and neither is a bare yes or no', () => {
    for (const steer of ['Decline it', 'say no, politely', 'Tell him we are full until January', 'make it shorter and ask for the price', 'accept, but only from March', 'no thanks, not this year']) {
      expect(mailSteer(steer)).toBe(true);
    }
    for (const not of ['What did he ask for?', 'who is Leo', 'How much was it', 'Is this the proposal from Lumen', 'yes', 'No.', 'ok', 'send it', 'stop', 'never mind', 'thanks', '', '   ']) {
      expect(mailSteer(not)).toBe(false);
    }
  });

  test('when it cannot be written again, the reply stays as it was and says so', async () => {
    const h = harness([sure()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('word', { word: 'told', value: 'cannot be written' });
    expect(notes(h.blocks())).toEqual(['Not what you would say? [tell me]', 'I could not write it again. This is the reply as it was. Tone [yours]']);
    expect((h.blocks()[0] as Extract<NotchBlock, { kind: 'paper' }>).lines.map(text)).toEqual(['Hi Leo,', 'Happy to go ahead with the proposal.', 'Sam']);
  });
});

// Fix 05, the owner's decision of 26 November 2026: every reply that goes out from the notch leaves one
// entry in the list of what was done, with what the owner had before them and how they said yes. Nothing
// listed what went out in the owner's name.
describe('what is written down of a reply (the list of what the notch did)', () => {
  const slots = [
    { at: Date.UTC(2026, 10, 16, 15, 0), minutes: 30, words: 'Monday at 15:00' },
    { at: Date.UTC(2026, 10, 17, 10, 0), minutes: 30, words: 'Tuesday at 10:00' },
  ];
  const offers = (): MailProposalRow => row({ draft: 'Hi Leo,\nMonday at 15:00 would suit me.\nSam', time: 'Monday at 15:00', missing: '', slots, asked: 'to move Thursday' });
  const entries = (h: ReturnType<typeof harness>) => h.actions.since(0);

  test('a reply that went is one entry: who, about what, the draft on a sheet, the yes key, a fuse of five seconds, done', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    // Nothing is written at the yes: what came of it is not known yet.
    expect(entries(h)).toEqual([]);
    await h.answer('done');
    expect(h.said()).toBe('Sent to Leo.');
    expect(entries(h)).toHaveLength(1);
    expect(entries(h)[0]).toMatchObject({
      kind: 'mail_reply', outcome: 'done', what: 'Reply to Leo: Deck for Thursday?', target: 'leo@lumen.example',
      seen: 'sheet', how: 'key', fuseMs: MAIL_FUSE_MS, ref: `mail:${row().id}`,
    });
    // Never the words of the mail, in any column.
    const stored = JSON.stringify(h.db.query('SELECT * FROM notch_actions').all());
    expect(stored).not.toContain('works for me');
    expect(stored).not.toContain('Hi Leo');
  });

  test('Esc in the fuse is the yes taken back: nothing was done, and nothing is written', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('undo');
    expect(h.said()).toBe('Not sent. No draft is left in Gmail.');
    expect(entries(h)).toEqual([]);
  });

  test('a fuse nobody saw burn out decided nothing: nothing is written', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.advance(MAIL_FUSE_MS + 2000);
    expect(h.did).toEqual(['write', 'discard']);
    expect(entries(h)).toEqual([]);
  });

  test('the notch is taken in the middle of the fuse: nothing went, and nothing is written', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    expect(h.line()).toMatchObject({ kind: 'send' });
    // Everything is stopped (Esc twice, or the brain going down): the stage ends under the fuse.
    h.inbox.stop();
    await settle();
    expect(h.did).toEqual(['write', 'discard']);
    expect(entries(h)).toEqual([]);
  });

  // Fix 05, step 10: the thread was kept from the watcher, and the line that follows threw on the ended
  // stage before the part that lets it go. No mail of that thread was read until a restart.
  test('the notch is stopped while the thread is asked a last time: nothing is written, and the thread is let go', async () => {
    let tell: (still: boolean | null) => void = () => {};
    const options: { stillWaitsWhen?: Promise<boolean | null> } = {};
    const h = harness([row()], options);
    await h.arrive();
    await h.answer('yes');
    // The last ask of the thread, after the yes on the draft, is the one that is slow to answer.
    options.stillWaitsWhen = new Promise((resolve) => { tell = resolve; });
    await h.answer('yes');
    expect(h.held).toEqual([]);
    h.inbox.stop();
    tell(true);
    await settle();
    expect(h.did).toEqual([]);
    expect(h.held.filter((one) => one.startsWith('hold')).length).toBe(h.held.filter((one) => one.startsWith('release')).length);
    expect(entries(h)).toEqual([]);
  });

  test('the yes stood and the page would not press Send: one entry, not done', async () => {
    const h = harness([row()], { steps: { send: { ok: false, why: 'no Send button', pressed: false } } });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('done');
    expect(h.said()).toBe('I could not send it. It is in your Gmail drafts.');
    expect(entries(h)).toHaveLength(1);
    expect(entries(h)[0]).toMatchObject({ kind: 'mail_reply', outcome: 'not_done', how: 'key' });
    // Nothing that was not done is a row of what was done.
    expect(h.actions.today(0)).toEqual([]);
  });

  test('the page breaks off while Send is pressed: it may have gone, and that is the one entry', async () => {
    const h = harness([row()], { sendThrows: true });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    expect(entries(h)).toEqual([]);
    await h.answer('done');
    await settle();
    expect(h.did).toContain('send');
    expect(entries(h)).toHaveLength(1);
    expect(entries(h)[0]).toMatchObject({ kind: 'mail_reply', outcome: 'unsure', seen: 'sheet', how: 'key', fuseMs: MAIL_FUSE_MS });
  });

  test('the notch is stopped after Send was pressed, between two looks: it may have gone, and that is the one entry', async () => {
    const h = harness([row()], { sent: [false, false, false] });
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    await h.answer('done');
    await settle();
    expect(entries(h)).toEqual([]);
    h.inbox.stop();
    await settle();
    expect(entries(h)).toMatchObject([{ kind: 'mail_reply', outcome: 'unsure' }]);
  });

  describe('a reply that may have gone', () => {
    const unsure = async (went: boolean | null) => {
      const h = harness([row()], { steps: { send: { ok: false, why: 'Gmail did not say it was sent', pressed: true } }, sent: [false], went });
      await h.arrive();
      await h.answer('yes');
      await h.answer('yes');
      await h.answer('done');
      await h.advance(1500);
      expect(h.said()).toBe('I pressed Send, and nothing says it went. Look in the thread before sending it again.');
      return h;
    };
    const again = async (h: Awaited<ReturnType<typeof unsure>>) => {
      await h.answer('done');
      h.inbox.present('again', (stage) => h.mail.open(stage));
      await settle();
      await h.answer('yes');
    };

    test('is one entry that says so, and a row of Today that says so', async () => {
      const h = await unsure(null);
      expect(entries(h)).toHaveLength(1);
      expect(entries(h)[0]).toMatchObject({ kind: 'mail_reply', outcome: 'unsure', seen: 'sheet', fuseMs: MAIL_FUSE_MS });
      expect(h.actions.today(0)).toEqual([{ id: `action:${entries(h)[0]!.id}`, at: entries(h)[0]!.at, text: 'Reply to Leo: Deck for Thursday?', small: 'may have gone', undo: false, unsure: 'gone' }]);
    });

    test('found in the thread at the next yes: the same entry says done, and there is no second one', async () => {
      const h = await unsure(true);
      const first = entries(h)[0]!;
      await again(h);
      expect(h.said()).toBe('It had gone: it is in the thread. I did not send it again.');
      expect(entries(h)).toHaveLength(1);
      expect(entries(h)[0]).toMatchObject({ id: first.id, outcome: 'done', at: first.at, seen: 'sheet', how: 'key' });
      // It went: the mail layer's own row says so, and this list adds no second row.
      expect(h.actions.today(0)).toEqual([]);
    });

    test('found at the next yes when its entry had not been written: it is written then, once, as done', async () => {
      const h = await unsure(true);
      h.db.run('DELETE FROM notch_actions');
      await again(h);
      expect(h.said()).toBe('It had gone: it is in the thread. I did not send it again.');
      expect(entries(h)).toMatchObject([{ kind: 'mail_reply', outcome: 'done', ref: `mail:${row().id}`, what: 'Reply to Leo: Deck for Thursday?' }]);
    });

    test('the mailbox cannot say: nothing is sent, and the entry still says it may have gone', async () => {
      const h = await unsure(null);
      await again(h);
      expect(entries(h)).toHaveLength(1);
      expect(entries(h)[0]!.outcome).toBe('unsure');
    });
  });

  test('a picked time is one entry of its own kind: the letter under a fuse of eight seconds, by a pick', async () => {
    const h = harness([offers()]);
    await h.arrive();
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    expect(entries(h)).toEqual([]);
    await h.answer('done');
    expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
    expect(entries(h)).toHaveLength(1);
    expect(entries(h)[0]).toMatchObject({ kind: 'mail_slot', outcome: 'done', what: 'Offer of Tuesday at 10:00 to Leo: Deck for Thursday?', seen: 'letter', how: 'pick', fuseMs: MAIL_SLOT_FUSE_MS });
  });

  test('Esc on the letter writes nothing, and the time picked after it is the one entry', async () => {
    const h = harness([offers()]);
    await h.arrive();
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    await h.answer('undo');
    expect(h.said()).toBe('Not sent. No draft is left in Gmail.');
    await h.answer('done');
    expect(entries(h)).toEqual([]);
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    await h.answer('done');
    expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
    expect(entries(h)).toHaveLength(1);
    expect(entries(h)[0]).toMatchObject({ kind: 'mail_slot', outcome: 'done', seen: 'letter', how: 'pick' });
  });

  test('a letter the page did not vouch for does not go, and nothing is written', async () => {
    const h = harness([offers()]);
    await h.arrive();
    await h.answer('pick', { option: 'Tuesday at 10:00' });
    await h.answer('done', { seen: false });
    await h.advance(MAIL_SLOT_FUSE_MS + 2000);
    expect(h.did).toEqual(['write', 'discard']);
    expect(entries(h)).toEqual([]);
  });

  test('a time said with the talk keys is written down as said', async () => {
    const h = harness([offers()]);
    await h.arrive();
    const keys = h.at();
    h.inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, asked: true, once: true, title: () => ['Listening'], play: async (stage) => { await stage.offer(['Listening'], 'ok'); return 'settled'; } });
    await settle();
    const route = h.mail.route('Tuesday at ten works', { source: 'spoken', at: keys });
    await h.answer('yes');
    route!.run();
    await settle();
    await h.answer('done');
    expect(h.said()).toBe('Offered Tuesday at 10:00 to Leo.');
    expect(entries(h)).toHaveLength(1);
    expect(entries(h)[0]).toMatchObject({ kind: 'mail_slot', outcome: 'done', seen: 'letter', how: 'said' });
  });

  test('a list that cannot be written to does not keep the reply from going, or from being called sent', async () => {
    const h = harness([row()]);
    await h.arrive();
    await h.answer('yes');
    await h.answer('yes');
    h.db.run('DROP TABLE notch_actions');
    await h.answer('done');
    expect(h.did).toEqual(['write', 'send', 'sent?']);
    expect(h.said()).toBe('Sent to Leo.');
    expect(h.store.proposal(row().id)!.state).toBe('sent');
  });
});

/** Records what a lost fuse's line hands the keeper when no page said it showed it (./lost.ts), in place of keeping it. */
function spyLost(surface: NotchSurface, inbox: NotchInbox): { where: NotchLostWhere; named: NotchPart[] }[] {
  const kept: { where: NotchLostWhere; named: NotchPart[] }[] = [];
  const keeper = attachNotchLostLines(surface, inbox, async () => true);
  keeper.keep = (where, _extras, named = []) => { kept.push({ where, named }); };
  return kept;
}
