/**
 * The mail layer put together, with the real inbox, store and watcher, where
 * there is no way to the mailbox. With a way, each part is tested in its own
 * file against a stand-in for the part below it.
 */
import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { NotchInbox } from '../inbox.ts';
import type { NotchLine, NotchToPage } from '../protocol.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface, type NotchSurfacePort } from '../surface.ts';
import { NUDGE_SENT_ASKS, NUDGE_SENT_WAIT_MS, NUDGE_UNSURE, attachMailLayer, lookForAnswers, sendNudge } from './attach.ts';
import type { ChaseLookKept } from './attach.ts';
import { attachNotchStanding, type StandingMail } from '../standing.ts';
import { MailStore } from './store.ts';
import type { MailMessage, MailPerson, MailThread } from './thread.ts';
import { MailWatch, type MailListed, type MailReader } from './watch.ts';
import { MAIL_WHY_DRAFT_THERE, type MailReplySession, type MailStep } from './mailbox.ts';
import { MAIL_UNREACHED_ROW } from './notch.ts';
import type { MailBrowser } from './browser.ts';
import { MailSignedOut } from './tab.ts';
import type { NotchIntent } from '../intents.ts';
import { mailProposalId } from './store.ts';
import { mailPerson } from './thread.ts';

const T1 = '19a1b2c3d4e5f601';
const NOW = Date.UTC(2026, 10, 14, 9, 0);
const settle = async (): Promise<void> => { for (let i = 0; i < 200; i++) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 5)); };

/** A tab in a browser that is not signed in to Google: every call lands on the sign-in page. */
const signedOutTab: MailBrowser = {
  navigate: async () => { throw new MailSignedOut(); },
  evaluate: async () => { throw new MailSignedOut(); },
};

function harness(browser: MailBrowser | null, think: (text: string) => string, more: { signIn?: () => Promise<void>; connection?: () => Promise<MailReader | null>; signedInChecksMs?: number[] } = {}) {
  /** The time, which a test can move on. */
  const clock = { now: NOW };
  let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
  const pushed: NotchToPage[] = [];
  const port: NotchSurfacePort = {
    dispatchRPC(_sidecarId, _method, params) { pushed.push((params as { message: NotchToPage }).message); return Promise.resolve({}); },
    onEvent(listener) { onEvent = listener; },
    onSidecarDisconnected() {},
  };
  const surface = new NotchSurface(port, () => {});
  onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message: { type: 'hello', v: 2 } } });
  const inbox = new NotchInbox(surface, { log: () => {} });
  const logs: string[] = [];
  const thought: string[] = [];
  const layer = attachMailLayer(inbox, {
    db: new Database(':memory:'),
    tab: () => browser,
    think: async (messages) => { thought.push(messages[1]!.content); return { content: think(messages[1]!.content), model: 'm', input: 900, output: 60, cached: 0 }; },
    now: () => clock.now,
    zone: 'UTC',
    log: (line) => { logs.push(line); },
    noClock: true,
    ...(more.signIn ? { signIn: more.signIn } : {}),
    ...(more.connection ? { connection: more.connection } : {}),
    ...(more.signedInChecksMs ? { signedInChecksMs: more.signedInChecksMs } : {}),
  });
  const line = (): NotchLine | null => surface.current().line;
  const page = (message: unknown): void => onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  return { layer, surface, inbox, page, clock, logs, thought, line, said: (): string => (line()?.say ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('') };
}

describe('the mail layer, put together', () => {
  test('with no desktop app that has the tab there is no way to the mail: it says so once, and looks at nothing', async () => {
    const h = harness(null, () => '{}');
    expect(await h.layer.look('glance')).toMatchObject({ through: null, read: 0 });
    expect(h.logs.filter((entry) => entry.includes('mail cannot be reached'))).toEqual(['[notch] mail cannot be reached: no connection, and no signed-in browser tab']);
    expect(h.thought).toEqual([]);
    // One look with no way may be a browser that was restarting: nothing is said for it by itself.
    await settle();
    expect(h.line()).toBeNull();
    expect(h.layer.mail.homeRow()).toBeNull();
    h.layer.arrived('mail.google.com');
    await settle();
    expect(h.said()).toBe('I cannot see your mail right now. My own browser may not be signed in to Gmail.');
  });

  // The owner's machine, 1 December 2026: its own browser was not signed in to Gmail, mail was dead all day,
  // and only the brain's log said so. No line, nothing in the count, no row in Home.
  test('no way to the mailbox for two minutes: it is said once on the notch, and Home has a row with the way to sign in', async () => {
    let opened = 0;
    const h = harness(null, () => '{}', { signIn: async () => { opened++; } });
    // The first looks of a brain come seconds apart, often before the desktop app has connected: not yet.
    await h.layer.look('recent');
    await h.layer.look('sweep');
    h.clock.now += 60_000;
    await h.layer.look('glance');
    await settle();
    expect(h.line()).toBeNull();
    expect(h.layer.mail.homeRow()).toBeNull();
    h.clock.now += 60_000;
    await h.layer.look('glance');
    await settle();
    expect(h.said()).toBe('I cannot see your mail right now. My own browser may not be signed in to Gmail. Home has the way to sign in.');
    expect(h.logs.filter((entry) => entry.includes('for two minutes and more'))).toEqual(['[notch] mail could not be reached for two minutes and more: said once, and shown in Home']);
    expect(h.layer.mail.homeRow()).toEqual({ kind: 'row', id: 'mail', lead: 'Mail', go: true, say: MAIL_UNREACHED_ROW });
    // Said once: the looks after it say nothing more, and nothing waits in the count for it.
    h.page({ type: 'answer', id: h.line()!.id, act: 'done', n: 1 });
    await settle();
    for (let more = 0; more < 5; more++) { h.clock.now += 60_000; await h.layer.look('glance'); }
    await settle();
    expect(h.line()).toBeNull();
    expect(h.surface.current().count).toBe(0);
    expect(h.layer.mail.homeRow()).not.toBeNull();
    // The row opens Gmail in the notch's own browser, to sign in.
    h.inbox.present('home', (stage) => h.layer.mail.open(stage));
    await settle();
    expect(opened).toBe(1);
    expect(h.said()).toBe('I opened Gmail in my own browser. Sign in there, and I read your mail again.');
    h.page({ type: 'answer', id: h.line()!.id, act: 'done', n: 2 });
    await settle();
    // A look that gets through: the row is gone, and nothing is said about it.
    h.layer.mail.reached(true);
    expect(h.layer.mail.homeRow()).toBeNull();
    expect(h.logs).toContain('[notch] mail can be read again');
    expect(h.line()).toBeNull();
    // Gone again within the hour: Home has the row again, and it is not said a second time.
    h.layer.mail.reached(false);
    h.clock.now += 3 * 60_000;
    h.layer.mail.reached(false);
    await settle();
    expect(h.layer.mail.homeRow()).not.toBeNull();
    expect(h.line()).toBeNull();
    h.layer.stop();
  });

  test('with no browser to open, the row says so instead of opening nothing', async () => {
    const h = harness(null, () => '{}');
    h.layer.mail.reached(false);
    h.clock.now += 3 * 60_000;
    h.layer.mail.reached(false);
    await settle();
    h.page({ type: 'answer', id: h.line()!.id, act: 'done', n: 1 });
    await settle();
    h.inbox.present('home', (stage) => h.layer.mail.open(stage));
    await settle();
    expect(h.said()).toBe('I could not open Gmail in my own browser. Is the desktop app running?');
    h.layer.stop();
  });

  // Found on the owner's first try: a look through the month that was cut short was not taken again for six hours.
  test('the month stays due until a look has gone through it', async () => {
    const h = harness(null, () => '{}');
    expect(h.layer.monthDue()).toBe(true);
    // No way to the mailbox: nothing was gone through.
    await h.layer.look('sweep');
    expect(h.layer.monthDue()).toBe(true);
    // The lighter looks do not stand for it.
    await h.layer.look('recent');
    expect(h.layer.monthDue()).toBe(true);
  });

  test('a browser that is not signed in is no way either, and nothing is concluded about the mailbox', async () => {
    const h = harness(signedOutTab, () => '{}');
    expect(await h.layer.look('sweep')).toMatchObject({ through: null, listed: 0 });
    expect(h.layer.store.counts()).toEqual({ threads: 0 });
  });

  test('what was sent today is listed with what it cost', () => {
    const h = harness(null, () => '{}');
    const leo = { name: 'Leo Bianchi', address: 'leo@lumen.example' };
    h.layer.store.put({
      id: `${T1}:${NOW}`, thread: T1, messageAt: NOW, state: 'sent', who: leo, subject: 'Deck for Thursday?', to: [leo], cc: [], draft: 'x', time: null, missing: '', lookFor: '', found: null, tone: '', told: '', about: '',
      model: 'm', tokensIn: 4100, tokensOut: 120, createdAt: NOW, updatedAt: NOW + 5, sentAt: NOW + 5,
    });
    expect(h.layer.sentSince(NOW)).toEqual([{ at: NOW + 5, text: 'Replied to Leo: Deck for Thursday?', small: '4,220 tokens' }]);
    expect(h.layer.sentSince(NOW + 10)).toEqual([]);
  });

  test('coming to another site, or leaving for none, says nothing about mail', async () => {
    const h = harness(null, () => '{}');
    h.layer.arrived('github.com');
    h.layer.arrived('');
    await settle();
    expect(h.line()).toBeNull();
  });
});

// The hardening audit, 17 November 2026: a chase's nudge went out twice. Sent
// in its thread, not yet shown there, and sent again as a new mail.
describe('a nudge is sent once', () => {
  function box(session: Partial<MailReplySession>) {
    const did: string[] = [];
    const logs: string[] = [];
    const ok: MailStep = { ok: true };
    const full: MailReplySession = {
      write: async () => { did.push('write'); return session.write ? session.write() : ok; },
      send: async () => { did.push('send'); return session.send ? session.send() : ok; },
      discard: async () => { did.push('discard'); return session.discard ? session.discard() : ok; },
      sent: async (since) => { did.push('read back'); return session.sent ? session.sent(since) : true; },
    };
    return {
      did, logs,
      reply: async (_plan: unknown, work: (session: MailReplySession) => Promise<MailStep>) => work(full),
      write: async () => { did.push('new mail'); return ok; },
    };
  }
  const plan = { address: 'sam@northwind.example', thread: 'T1', subject: 'The contract', text: 'Any news?' };
  const waited: number[] = [];
  const send = (b: ReturnType<typeof box>, with_ = plan) => sendNudge(b as never, with_, () => NOW, (line) => { b.logs.push(line); }, async (ms) => { waited.push(ms); });

  test('to several people it is a mail of its own, never a reply in one person\'s thread', async () => {
    const written: unknown[] = [];
    const b = { did: [] as string[], reply: async () => { b.did.push('reply'); return { ok: true as const }; }, write: async (mail: unknown) => { b.did.push('new mail'); written.push(mail); return { ok: true as const }; } };
    expect(await sendNudge(b as never, { ...plan, also: ['leo@lumen.example'] }, () => NOW, () => {})).toEqual({ ok: true });
    expect(b.did).toEqual(['new mail']);
    expect(written).toEqual([{ to: 'sam@northwind.example', also: ['leo@lumen.example'], subject: 'The contract', text: 'Any news?' }]);
  });

  // The audit's own choice, kept (26 November 2026): a mail that went is not called "not
  // confirmed" and then sent again. What counts as Gmail saying so is the page's to get right.
  test('Gmail says it went: it is sent, whatever the thread shows yet, and no new mail follows', async () => {
    for (const shows of [false, null]) {
      const b = box({ sent: async () => shows });
      expect(await send(b)).toEqual({ ok: true });
      expect(b.did).toEqual(['write', 'send']);
    }
  });

  test('no answer to the send, and the thread shows it: sent, once', async () => {
    for (const pressed of [true, undefined]) {
      const b = box({ send: async () => ({ ok: false, why: 'Gmail did not answer', ...(pressed ? { pressed } : {}) }), sent: async () => true });
      expect(await send(b)).toEqual({ ok: true });
      expect(b.did).toEqual(['write', 'send', 'read back']);
    }
  });

  test('no answer to the send, and the thread shows it only a moment later: sent, once', async () => {
    const shows = [false, false, true];
    const b = box({ send: async () => ({ ok: false, why: 'Gmail did not answer', pressed: true }), sent: async () => shows.shift()! });
    waited.length = 0;
    expect(await send(b)).toEqual({ ok: true });
    expect(b.did).toEqual(['write', 'send', 'read back', 'read back', 'read back']);
    expect(waited).toEqual([NUDGE_SENT_WAIT_MS, NUDGE_SENT_WAIT_MS]);
  });

  test('no answer to the send, and the thread does not show it: it may have gone, and it is not sent again as a new mail', async () => {
    for (const pressed of [true, undefined]) {
      const b = box({ send: async () => ({ ok: false, why: 'Gmail did not answer', ...(pressed ? { pressed } : {}) }), sent: async () => false });
      // It may have gone all the same: the reason says to look first, and when to look from is kept.
      expect(await send(b)).toEqual({ ok: false, why: NUDGE_UNSURE, pressed: true, since: NOW });
      expect(b.did).toEqual(['write', 'send', ...Array.from({ length: NUDGE_SENT_ASKS }, () => 'read back'), 'discard']);
      expect(b.did).not.toContain('new mail');
    }
    const unreadable = box({ send: async () => ({ ok: false, why: 'Gmail did not answer', pressed: true }), sent: async () => null });
    expect(await send(unreadable)).toEqual({ ok: false, why: NUDGE_UNSURE, pressed: true, since: NOW });
    expect(NUDGE_UNSURE.length).toBeLessThanOrEqual(80);
  });

  // It was called "Gmail did not confirm it went" though nothing had been pressed: the chase asked
  // the owner to look in the thread for a mail that could not be there.
  test('the page refused to press Send: nothing went, what was written is taken away, and it goes as a mail of its own', async () => {
    const b = box({ send: async () => ({ ok: false, why: 'no way to send was found', pressed: false }) });
    expect(await send(b)).toEqual({ ok: true });
    expect(b.did).toEqual(['write', 'send', 'discard', 'new mail']);
  });

  test('the thread would not take the words: nothing was pressed, what was begun is taken away, and it goes as a mail of its own', async () => {
    const b = box({ write: async () => ({ ok: false, why: 'the thread goes to others too' }) });
    expect(await send(b)).toEqual({ ok: true });
    expect(b.did).toEqual(['write', 'discard', 'new mail']);
  });

  // The result of taking a draft away was dropped three times over: a draft left in the thread
  // was nobody's news, and it stood in the way of the next reply there.
  test('what was begun and cannot be taken away is said: to the log, and to whoever asked', async () => {
    const stuck = async (): Promise<MailStep> => ({ ok: false, why: 'no way to discard was found' });
    const refused = box({ send: async () => ({ ok: false, why: 'no way to send was found', pressed: false }), discard: stuck });
    expect(await send(refused)).toEqual({ ok: true, left: true });
    expect(refused.logs).toContain('[notch] what a nudge began in its thread could not be taken away: no way to discard was found');
    const unsure = box({ send: async () => ({ ok: false, why: 'Gmail did not answer', pressed: true }), sent: async () => false, discard: stuck });
    expect(await send(unsure)).toEqual({ ok: false, why: NUDGE_UNSURE, pressed: true, since: NOW, left: true });
    // Somebody's own draft that is kept is not a failure, and nothing is said of it.
    const theirs = box({ write: async () => ({ ok: false, why: MAIL_WHY_DRAFT_THERE }), discard: async () => ({ ok: false, why: 'the reply being written is not the one that was written here' }) });
    expect(await send(theirs)).toEqual({ ok: true });
    expect(theirs.logs.some((line) => line.includes('could not be taken away'))).toBe(false);
  });

  test('no thread: a new mail', async () => {
    const b = box({});
    expect(await send(b, { ...plan, thread: null as never })).toEqual({ ok: true });
    expect(b.did).toEqual(['new mail']);
  });
});

// Owner decision B14: the layer hands the notch's own commands to the mail part, so that they come before a draft.
describe('the mail layer hands the notch\'s own words to the draft', () => {
  test('a draft open, the words the table says are the notch\'s own are not what the reply is to say', async () => {
    let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
    const surface = new NotchSurface({ dispatchRPC: () => Promise.resolve({}), onEvent(listener) { onEvent = listener; }, onSidecarDisconnected() {} }, () => {});
    const page = (message: unknown): void => onEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
    page({ type: 'hello', v: 2 });
    const inbox = new NotchInbox(surface, { log: () => {} });
    const asked: string[] = [];
    const layer = attachMailLayer(inbox, {
      db: new Database(':memory:'), tab: () => null, think: async () => ({ content: '{}', model: 'm', input: 1, output: 1, cached: 0 }),
      now: () => Date.now(), zone: 'UTC', log: () => {}, noClock: true,
      own: (text) => { asked.push(text); return text === 'settings' ? ({ id: 'prefs.settings', feature: 'prefs', band: 'open' } as NotchIntent) : null; },
    });
    const leo = mailPerson('Leo Bianchi', 'leo@lumen.example');
    const at = Date.now() - 60_000;
    layer.store.put({
      id: mailProposalId(T1, at), thread: T1, messageAt: at, state: 'ready', who: leo, subject: 'Deck', to: [leo], cc: [],
      draft: 'Hi Leo,\nYes.\nSam', time: null, missing: '', lookFor: '', found: null, tone: '', told: '', about: '',
      model: 'm', tokensIn: 1, tokensOut: 1, createdAt: at + 1, updatedAt: at + 1, sentAt: null,
    });
    await layer.mail.arrived();
    await settle();
    page({ type: 'answer', id: surface.current().line!.id, act: 'yes', n: 1 });
    await settle();
    expect(surface.current().line?.kind).toBe('sheet');
    const keys = { source: 'spoken' as const, at: Date.now() };
    inbox.add({ id: 'talk', subject: 'talk', class: 'person', speaks: true, urgent: true, once: true, asked: true, title: () => ['Listening'], play: async (stage) => { await stage.wait(1000); return 'settled'; } });
    await settle();
    expect(layer.mail.route('settings', keys)).toBeNull();
    expect(asked).toContain('settings');
    expect(layer.mail.route('make it shorter', keys)?.did).toBe('Write the reply again, as told.');
    layer.stop();
  });
});


// The audit of 1 December 2026. A glance lists the top of the last two days, and it was the only look before
// a chase wrote again: someone who had answered on Friday got "Following up on my note below" on Monday.
describe('the look before a chase writes again', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const sam = mailPerson('Sam Rivers', 'sam@northwind.example');
  const me = mailPerson('Vera Bianchi', 'vera@lumen.example');
  const row = (id: string): MailListed => ({ id, subject: 'The contract', count: 2, draft: false, people: [me, sam] });
  const answer = (id: string, at: number): MailThread => ({ id, subject: 'The contract', messages: [{ from: sam, to: [me], cc: [], at, text: 'Yes, we sign.' }] });

  function box(more: { found?: MailListed[]; unread?: string[]; search?: 'throws'; reader?: 'none' } = {}) {
    const searched: string[] = [];
    const reads: string[][] = [];
    const reader: MailReader = {
      owner: async () => me.address,
      list: async () => [],
      read: async (rows) => { reads.push(rows.map((one) => one.id)); return rows.filter((one) => !more.unread?.includes(one.id)).map((one) => answer(one.id, NOW - 3 * DAY)); },
    };
    return {
      searched, reads,
      reader: async () => (more.reader === 'none' ? null : reader),
      search: async (query: string) => { searched.push(query); if (more.search === 'throws') throw new Error('the page did not answer'); return more.found ?? []; },
    };
  }
  const look = async (b: ReturnType<typeof box> | null, from: { address: string; since: number; thread?: string | null }[] = [{ address: sam.address, since: NOW - 4 * DAY }]) => {
    const told: MailThread[] = [];
    const logs: string[] = [];
    const through = await lookForAnswers(b, from, () => NOW, (threads) => { told.push(...threads); }, (line) => { logs.push(line); });
    return { through, told: told.map((one) => one.id), logs };
  };

  test('everything they wrote since the chase began is searched for, read in full and told', async () => {
    const b = box({ found: [row('a1'), row('a2')] });
    expect(await look(b)).toEqual({ through: true, told: ['a1', 'a2'], logs: [] });
    // Four days back and one more: the day the chase began is inside it.
    expect(b.searched).toEqual(['from:sam@northwind.example newer_than:5d']);
    expect(b.reads).toEqual([['a1', 'a2']]);
  });

  test('nothing from them: the look got through, and nothing is read', async () => {
    const b = box();
    expect(await look(b)).toEqual({ through: true, told: [], logs: [] });
    expect(b.reads).toEqual([]);
  });

  // Review of 10 December 2026 (R6-3; owner, 10 Dec 2026): she answered in an older thread, then wrote seven others.
  test('every thread on the first page of the search is read, and nobody to look for is a look that got through', async () => {
    const many = Array.from({ length: 9 }, (_one, at) => row(`t${at}`));
    const b = box({ found: many });
    expect((await look(b)).told).toEqual(many.map((one) => one.id));
    expect(b.reads).toEqual([many.map((one) => one.id)]);
    expect(await look(null, [])).toEqual({ through: true, told: [], logs: [] });
  });

  // Review of 10 December 2026 (R6-3): she answered in the chase's thread, older than the whole page.
  test('the chase\'s own thread is read as well as the page', async () => {
    const own = 'c0ffee0000000001';
    const many = Array.from({ length: 9 }, (_one, at) => row(`t${at}`));
    const b = box({ found: many });
    const got = await look(b, [{ address: sam.address, since: NOW - 4 * DAY, thread: own }]);
    expect(got.told).toContain(own);
    expect(got.told.length).toBe(many.length + 1);
    // On the page already: it is not read twice. Nothing from them since the chase began: nothing is read.
    const among = box({ found: [row(own), ...many] });
    expect((await look(among, [{ address: sam.address, since: NOW - 4 * DAY, thread: own }])).told.filter((id) => id === own)).toHaveLength(1);
    const few = box({ found: [row('a1')] });
    expect((await look(few, [{ address: sam.address, since: NOW - 4 * DAY, thread: own }])).told).toEqual(['a1', own]);
    const none = box({ found: [] });
    expect((await look(none, [{ address: sam.address, since: NOW - 4 * DAY, thread: own }])).told).toEqual([]);
  });

  // Review of 9 December 2026 (C10): a search or a thread that fails is that person's, and comes back as theirs
  // (`unseen`); only no way to the mailbox at all is a look that did not get through.
  test('no way to the mailbox, or a search that fails: it did not get through. A thread of theirs that could not be read: their mail is unseen', async () => {
    expect((await look(null)).through).toBe(false);
    expect((await look(box({ reader: 'none' }))).through).toBe(false);
    // What the page said is not written down: the kind of failure only.
    // A search that fails is the page's, and every search would: as no look at all, with no person blamed.
    expect(await look(box({ search: 'throws' }))).toEqual({ through: false, told: [], logs: ['[notch] the look before a step of a chase failed (Error)'] });
    const searched = box({ search: 'throws' });
    await look(searched, [{ address: sam.address, since: NOW - DAY }, { address: 'leo@lumen.example', since: NOW - DAY }]);
    expect(searched.searched).toHaveLength(1);
    // What could be read is still told: an answer in it ends the chase all the same.
    // The chase's own thread that could not be read holds the step (R6-3). Another thread of the page that could not
    // be read is left for this pass and does not (the review of 10 December 2026, P5).
    expect(await look(box({ found: [row('a1'), row('a2')], unread: ['a2'] }), [{ address: sam.address, since: NOW - DAY, thread: 'a2' }])).toEqual({ through: { unseen: [sam.address] }, told: ['a1'], logs: [] });
    expect(await look(box({ found: [row('a1'), row('a2')], unread: ['a2'] }))).toEqual({ through: true, told: ['a1'], logs: ['[notch] 1 of the threads looked at before a step of a chase could not be read: left for this pass'] });
    // What is no address is not put in Gmail's search field.
    const odd = box({ found: [row('a1')] });
    expect((await look(odd, [{ address: 'sam@northwind.example OR from:anyone', since: NOW - DAY }])).through).toEqual({ unseen: ['sam@northwind.example or from:anyone'] });
    expect(odd.searched).toEqual([]);
  });

  // Review of 10 December 2026 (P5): the whole page is read once, and again only when it changed.
  test('a page that did not change is not read again at the next look; only what could not be read is', async () => {
    const own = 'c0ffee0000000001';
    const page = Array.from({ length: 9 }, (_one, at) => row(`t${at}`));
    const b = box({ found: page, unread: ['t3'] });
    const kept: ChaseLookKept = new Map();
    const from = [{ address: sam.address, since: NOW - 4 * DAY, thread: own }];
    const pass = () => lookForAnswers(b, from, () => NOW, () => {}, () => {}, kept);
    expect(await pass()).toBe(true);
    expect(b.reads).toEqual([[...page.map((one) => one.id), own]]);
    // The same page: only the thread that could not be read is read again.
    expect(await pass()).toBe(true);
    expect(b.reads.at(-1)).toEqual(['t3']);
    expect(b.reads).toHaveLength(2);
    // A new mail in one of the threads: the page changed, and it is read again whole.
    const changed = page.map((one) => (one.id === 't5' ? { ...one, count: 3 } : one));
    const c = { ...b, search: async () => changed };
    expect(await lookForAnswers(c, from, () => NOW, () => {}, () => {}, kept)).toBe(true);
    expect(b.reads.at(-1)).toEqual([...page.map((one) => one.id), own]);
    // Nobody left to look for: forgotten.
    await lookForAnswers(c, [], () => NOW, () => {}, () => {}, kept);
    expect(kept.size).toBe(0);
  });

  test('one person whose mail cannot all be read holds only their own look: the others are searched, read and told', async () => {
    const b = box({ found: [row('a1'), row('a2')], unread: ['a2'] });
    const leo = { address: 'Leo@Lumen.example', since: NOW - DAY, thread: 'a2' };
    const got = await look(b, [{ address: sam.address, since: NOW - DAY, thread: 'a2' }, leo]);
    // The same stand-in answers both searches: Sam's a2 is unread, so is the one found for Leo.
    expect(got.through).toEqual({ unseen: [sam.address, 'leo@lumen.example'] });
    let first = true;
    const one: ReturnType<typeof box> = { ...b, search: async (query: string) => { b.searched.push(query); const out = first ? [row('a2')] : [row('b1')]; first = false; return out; } };
    expect(await look(one, [{ address: sam.address, since: NOW - DAY, thread: 'a2' }, { ...leo, thread: null }])).toEqual({ through: { unseen: [sam.address] }, told: ['b1'], logs: [] });
    expect(b.searched.at(-1)).toBe('from:leo@lumen.example newer_than:2d');
  });

  test('the layer gives the chase this look: with no way to the mailbox it did not get through', async () => {
    const h = harness(null, () => '{}');
    expect(await h.layer.standing.look([{ address: sam.address, since: NOW - DAY }])).toBe(false);
    expect(await h.layer.standing.look([])).toBe(true);
    h.layer.stop();
  });

  /** The real watcher and the real chase, joined as the layer joins them, over a mailbox that answers as Gmail's "newer_than" does. */
  function weekend() {
    let now = new Date(2026, 10, 19, 10, 0, 0).getTime();
    let fails = false;
    const T = 'aaaaaaaaaaaaaaaa';
    const thread: MailThread = { id: T, subject: 'The contract', messages: [{ from: me, to: [sam], cc: [], at: now - 7 * DAY, text: 'Here is the contract.' }] };
    const listed = (): MailListed => ({ id: T, subject: thread.subject, count: thread.messages.length, draft: false, people: [me, sam] });
    const within = (days: number, from?: string): MailListed[] => (thread.messages.some((entry) => entry.at >= now - days * DAY && (!from || entry.from.address === from)) ? [listed()] : []);
    const reader: MailReader = {
      owner: async () => me.address,
      list: async (days) => { if (fails) throw new Error('the page did not answer'); return within(days); },
      read: async (rows) => rows.flatMap((one) => (one.id === T ? [structuredClone(thread)] : [])),
    };
    const mailbox = {
      reader: async () => reader,
      search: async (query: string) => { if (fails) throw new Error('the page did not answer'); const found = /^from:(\S+) newer_than:(\d+)d$/.exec(query)!; return within(Number(found[2]), found[1]); },
    };
    const listeners: ((threads: MailThread[]) => void)[] = [];
    const tell = (threads: MailThread[]): void => { for (const listener of listeners) listener(threads); };
    const watch = new MailWatch({
      reader: async () => ({ reader, through: 'browser' }), store: new MailStore(new Database(':memory:')),
      think: async () => ({ content: JSON.stringify({ needs_reply: false, why: 'x' }), model: 'm', input: 1, output: 1, cached: 0 }),
      read: tell, now: () => now, zone: 'UTC', log: () => {},
    });
    let toSurface: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
    const surface = new NotchSurface({ dispatchRPC: () => Promise.resolve({}), onEvent(listener) { toSurface = listener; }, onSidecarDisconnected() {} }, () => {});
    let n = 0;
    const page = (message: Record<string, unknown>): void => toSurface('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message: message.type === 'answer' ? { ...message, n: ++n } : message } });
    page({ type: 'hello', v: 2 });
    const timers: { fn: () => void; at: number }[] = [];
    const inbox = new NotchInbox(surface, { log: () => {}, clock: {
      setTimeout: (fn: () => void, ms: number) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
      clearTimeout: (handle: unknown) => { const at = timers.indexOf(handle as { fn: () => void; at: number }); if (at >= 0) timers.splice(at, 1); },
    } });
    const sent: string[] = [];
    const write = (from: typeof me, text: string): void => { thread.messages.push({ from, to: [from === me ? sam : me], cc: [], at: now, text } satisfies MailMessage); };
    const mail: StandingMail = {
      onRead: (listener) => { listeners.push(listener); },
      find: async () => ({ name: sam.name, address: sam.address, thread: { id: T, subject: thread.subject } }),
      send: async (plan) => { sent.push(plan.text.split('\n')[2]!); write(me, plan.text); return { ok: true }; },
      went: async () => false,
      // As the layer does it: the glance, and then all they wrote since the chase began.
      look: async (from) => ((await watch.look('glance')).failed ? false : lookForAnswers(mailbox, from ?? [], () => now, tell, () => {})),
      owner: () => 'Vera',
    };
    const standing = attachNotchStanding({ inbox, db: new Database(':memory:'), mail, now: () => now, eye: () => {}, log: () => {} });
    const reply = async (act: string): Promise<void> => { page({ type: 'answer', id: surface.current().line!.id, act }); await settle(); };
    return {
      standing, sent, watch,
      later: (ms: number) => { now += ms; },
      samAnswers: () => write(sam, 'Yes, we sign. Contract attached.'),
      fail: (on: boolean) => { fails = on; },
      async begin(): Promise<void> { standing.route("Get Sam's answer on the contract by Tuesday")!.run(); await settle(); await reply('yes'); await reply('done'); },
    };
  }

  test('Sam answers on Friday, the lid is closed until Monday: the Monday step finds the answer and writes nothing', async () => {
    const w = weekend();
    await w.begin();
    expect(w.sent.length).toBe(1);
    w.later(60_000); await w.watch.look('glance');
    // Thursday evening the lid is closed. Friday 16:00 Sam answers. Monday 09:00 the lid opens, and the chase's clock runs first.
    w.later(30 * HOUR - 60_000);
    w.samAnswers();
    w.later(2 * DAY + 17 * HOUR);
    await w.standing.tick();
    await settle();
    expect({ state: w.standing.store.chases()[0]!.state, mails: w.sent.length }).toEqual({ state: 'done', mails: 1 });
  });

  test('the mailbox does not answer when the step is due: nothing is sent on a look that did not happen', async () => {
    const w = weekend();
    await w.begin();
    w.later(60_000); await w.watch.look('glance');
    w.later(44 * HOUR);
    w.samAnswers();
    w.later(60_000);
    w.fail(true);
    await w.standing.tick();
    await settle();
    expect({ state: w.standing.store.chases()[0]!.state, mails: w.sent.length }).toEqual({ state: 'on', mails: 1 });
    // It answers again: the answer is found, and still nothing is sent.
    w.fail(false);
    w.later(30_000);
    await w.standing.tick();
    await settle();
    expect({ state: w.standing.store.chases()[0]!.state, mails: w.sent.length }).toEqual({ state: 'done', mails: 1 });
  });

  test('and with no answer from Sam, the follow-up goes as before', async () => {
    const w = weekend();
    await w.begin();
    w.later(4 * DAY);
    await w.standing.tick();
    await settle();
    expect({ state: w.standing.store.chases()[0]!.state, mails: w.sent.length }).toEqual({ state: 'on', mails: 2 });
    expect(w.sent[1]).toContain('Following up on my note below.');
  });
});

// The owner, 3 December 2026: "I tried to connect Gmail [...] you open the browser, I sign in, but it still says
// that Gmail is not connected in his own browser, which is not true. It is connected."
describe('after the owner was sent to sign in', () => {
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const reader: MailReader = { owner: async () => 'sam@lumen.example', list: async () => [], read: async () => [] };

  test('the mailbox is looked at again soon, and again, until it can be read; then it is said, once', async () => {
    let signedIn = false;
    let opened = 0;
    let asked = 0;
    const h = harness(null, () => '{}', { signIn: async () => { opened++; }, connection: async () => { asked++; return signedIn ? reader : null; }, signedInChecksMs: [30, 60, 90, 120, 150] });
    expect(await h.layer.look('glance')).toMatchObject({ through: null });
    expect(h.layer.watch.reached()).toBe(false);
    const before = asked;
    await h.layer.signIn!();
    expect(opened).toBe(1);
    // The first moment comes while he is still signing in: looked at, and not there yet. Nothing is said.
    await wait(45);
    expect(asked).toBeGreaterThan(before);
    expect(h.layer.watch.reached()).toBe(false);
    expect(h.line()).toBeNull();
    // He is in. The next moment finds it, and says so.
    signedIn = true;
    await wait(60);
    await settle();
    expect(h.layer.watch.reached()).toBe(true);
    expect(h.said()).toBe('Gmail is connected. I can read your mail now.');
    expect(h.logs).toContain('[notch] mail can be read after the owner signed in');
    // It is not looked at for this any more, and not said again.
    const after = asked;
    await wait(120);
    expect(asked).toBe(after);
    expect(h.logs.filter((line) => line.includes('after the owner signed in'))).toHaveLength(1);
    h.layer.stop();
  });

  // The review of 7 December 2026 (C16): Home's row with the way to sign in stayed while a long look that had got
  // through was still reading, minutes for the month.
  test('Home\'s row with the way to sign in goes as soon as a look under way gets through', async () => {
    let way: MailReader | null = null;
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const slow: MailReader = { owner: async () => { await held; return 'sam@lumen.example'; }, list: async () => [], read: async () => [] };
    const h = harness(null, () => '{}', { signIn: async () => {}, connection: async () => way });
    await h.layer.look('recent');
    h.clock.now += 60_000;
    await h.layer.look('glance');
    h.clock.now += 60_000;
    await h.layer.look('glance');
    await settle();
    expect(h.layer.mail.homeRow()).toEqual({ kind: 'row', id: 'mail', lead: 'Mail', go: true, say: MAIL_UNREACHED_ROW });
    // Signed in: the next look gets through and goes on reading.
    way = slow;
    const going = h.layer.look('sweep');
    await settle();
    expect(h.layer.watch.reached()).toBe(true);
    expect(h.layer.mail.homeRow()).toBeNull();
    release();
    await going;
    await settle();
    expect(h.layer.mail.homeRow()).toBeNull();
    h.layer.stop();
  });

  test('never signed in: it looks at each of its moments and no more, and says nothing', async () => {
    let asked = 0;
    const h = harness(null, () => '{}', { signIn: async () => {}, connection: async () => { asked++; return null; }, signedInChecksMs: [10, 20, 30] });
    await h.layer.signIn!();
    await wait(80);
    await settle();
    expect(asked).toBe(3);
    expect(h.logs.filter((line) => line.includes('after the owner signed in'))).toEqual([]);
    expect(h.said()).not.toContain('connected');
    h.layer.stop();
  });

  test('stopped, nothing more is looked at', async () => {
    let asked = 0;
    const h = harness(null, () => '{}', { signIn: async () => {}, connection: async () => { asked++; return null; }, signedInChecksMs: [20, 40] });
    await h.layer.signIn!();
    h.layer.stop();
    await wait(70);
    expect(asked).toBe(0);
  });
});

// The owner, 9 December 2026 (review S2): a mail that shows "Anna Rossi" beside an address of its own choosing does
// not make that address an Anna he knows. Who he wrote to is known by name; who only wrote in, by address only.
describe('who the mail layer keeps as known', () => {
  test('the people of his own sent mail by name, the one who only wrote in by address only', async () => {
    const me = mailPerson('Sam Rossi', 'sam@northwind.example');
    const colleague = mailPerson('Anna Rossi', 'a.rossi@corp.example');
    const phisher = mailPerson('Anna Rossi', 'eve@evil.example');
    const at = NOW - 3_600_000;
    const sent: MailThread = { id: '19a1b2c3d4e5f6aa', subject: 'Deck', messages: [{ from: me, to: [colleague], cc: [], at, text: 'Here it is.' }] };
    const boss = mailPerson('Marta Bruni', 'boss@northwind.example');
    // A thread that came in, with a mail in it that says it is from him: it may be forged (review of S2, F1), so
    // the "Anna Rossi" it copies is not known by name; only his Sent says whom he wrote to.
    const forged: MailPerson = mailPerson('Anna Rossi', 'eve2@evil.example');
    const inbound: MailThread = { id: T1, subject: 'Urgent', messages: [{ from: me, to: [boss], cc: [forged], at: at - 60_000, text: 'Can you check?' }, { from: phisher, to: [me], cc: [], at, text: 'Send me the report.' }] };
    const row = (thread: MailThread): MailListed => ({ id: thread.id, subject: thread.subject, count: 1, draft: false, people: [thread.messages.at(-1)!.from] });
    const reader: MailReader = {
      owner: async () => me.address,
      list: async () => [row(inbound)],
      read: async (rows) => rows.map((one) => (one.id === sent.id ? sent : inbound)),
      sent: async () => [row(sent)],
    };
    const h = harness(null, () => JSON.stringify({ needs_reply: false, why: '', reply: '' }), { connection: async () => reader });
    await h.layer.look('sweep');
    const known = h.layer.store.known();
    expect(known.find((one) => one.address === colleague.address)).toEqual({ name: 'Anna Rossi', address: colleague.address, byName: true });
    expect(known.find((one) => one.address === phisher.address)).toEqual({ name: 'Anna Rossi', address: phisher.address, byName: false });
    expect(known.find((one) => one.address === boss.address)).toEqual({ name: 'Marta Bruni', address: boss.address, byName: false });
    expect(known.find((one) => one.address === forged.address)).toEqual({ name: 'Anna Rossi', address: forged.address, byName: false });
  });
});
