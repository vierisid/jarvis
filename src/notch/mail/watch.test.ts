import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { MailThought } from './proposer.ts';
import { MailStore, mailProposalId } from './store.ts';
import { MailSignedOut } from './tab.ts';
import { mailKnownPeople, mailPerson, type MailMessage, type MailPerson, type MailThread } from './thread.ts';
import { MAIL_KNOWN_BACKFILL_BUDGET_MS, MAIL_KNOWN_BACKFILL_DAYS, MAIL_KNOWN_BACKFILL_PAGES, MAIL_KNOWN_BACKFILL_READ, MailWatch, mailCandidate, mailSignature, type MailListed, type MailReader } from './watch.ts';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 14, 9, 0);
const me = mailPerson('Sam Rossi', 'sam@northwind.example');
const owner = new Set([me.address]);
const leo = mailPerson('Leo Bianchi', 'leo@lumen.example');
const anna = mailPerson('Anna Conti', 'anna@lumen.example');
const robot = mailPerson('Lumen', 'no-reply@lumen.example');

const message = (from: MailPerson, hoursAgo: number, text = 'Does Thursday at 10 work?', extra: Partial<MailMessage> = {}): MailMessage =>
  ({ from, to: [from === me ? leo : me], cc: [], at: NOW - hoursAgo * HOUR, text, ...extra });
const thread = (id: string, messages: MailMessage[]): MailThread => ({ id, subject: `Subject of ${id}`, messages });
const listed = (item: MailThread, extra: Partial<MailListed> = {}): MailListed => ({
  id: item.id, subject: item.subject, count: item.messages.length, draft: false,
  people: [...new Map(item.messages.map((entry) => [entry.from.address, entry.from])).values()].sort((a, b) =>
    item.messages.findLastIndex((entry) => entry.from.address === a.address) - item.messages.findLastIndex((entry) => entry.from.address === b.address)),
  ...extra,
});

const T1 = '19a1b2c3d4e5f601';
const T2 = '19a1b2c3d4e5f602';

/** A mailbox, a model and a store, with what each was asked. */
function world(threads: MailThread[], options: { answer?: (text: string) => string | Error; rows?: (item: MailThread) => Partial<MailListed>; signedOut?: boolean; calendar?: boolean } = {}) {
  const box = new Map(threads.map((item) => [item.id, item]));
  const store = new MailStore(new Database(':memory:'));
  const asked = { lists: [] as number[], reads: [] as string[][], thinks: [] as string[], calendar: 0, files: [] as string[], changed: 0 };
  let now = NOW;
  const reader: MailReader = {
    owner: async () => me.address,
    list: async (days, pages) => { asked.lists.push(pages ? -pages : days); return [...box.values()].map((item) => listed(item, options.rows?.(item))); },
    read: async (rows) => { asked.reads.push(rows.map((row) => row.id)); return rows.flatMap((row) => { const item = box.get(row.id); return item ? [item] : []; }); },
  };
  const reply = (fields: Record<string, unknown> = {}) => JSON.stringify({ needs_reply: true, why: 'Asked for a time.', reply: 'Hi Leo,\nThursday at 10:00 works.\nSam', missing: '', time: 'Thursday at 10:00', look_for: '', about: 'Leo asks if Thursday at 10 works.', ...fields });
  const watch = new MailWatch({
    reader: async () => (options.signedOut ? null : { reader, through: 'browser' }),
    store,
    think: async (messages): Promise<MailThought> => {
      const text = messages[1]!.content;
      asked.thinks.push(text);
      const answer = options.answer?.(text) ?? reply();
      if (answer instanceof Error) throw answer;
      return { content: answer, model: 'test-model', input: 1000, output: 50, cached: 200 };
    },
    calendar: options.calendar === false ? undefined : async () => { asked.calendar++; return [{ summary: 'Board call', start: '2026-11-19T10:00:00Z', end: '2026-11-19T11:00:00Z' }]; },
    files: async (words) => { asked.files.push(words); return [{ id: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345', name: 'Lumen deck v3', kind: 'Google Slides' }]; },
    changed: () => { asked.changed++; },
    now: () => now,
    zone: 'UTC',
    log: () => {},
  });
  return { watch, store, asked, box, reply, later: (ms: number) => { now += ms; } };
}

describe('what the list alone can rule out', () => {
  test('a thread is read when the one shown last is a person who is not the owner', () => {
    const item = thread(T1, [message(me, 48), message(leo, 24)]);
    expect(mailCandidate(listed(item), owner)).toBe(true);
    expect(mailCandidate(listed(thread(T1, [message(leo, 48), message(me, 24)])), owner)).toBe(false);
    expect(mailCandidate(listed(thread(T1, [message(robot, 24)])), owner)).toBe(false);
    expect(mailCandidate(listed(item, { draft: true }), owner)).toBe(false);
    // Filed away by Gmail: a person only when the owner has been writing with them.
    expect(mailCandidate(listed(thread(T1, [message(leo, 24)]), { filed: 'forums' }), owner)).toBe(false);
    expect(mailCandidate(listed(item, { filed: 'forums' }), owner)).toBe(true);
    expect(mailCandidate(listed(thread(T1, [message(leo, 24)]), { filed: 'updates' }), owner)).toBe(true);
  });

  test('the signature changes when a message is added, when another person writes last, and when a draft appears', () => {
    const item = listed(thread(T1, [message(me, 48), message(leo, 24)]));
    expect(mailSignature(item)).toBe('2|leo@lumen.example|');
    expect(mailSignature({ ...item, count: 3 })).not.toBe(mailSignature(item));
    expect(mailSignature({ ...item, draft: true })).not.toBe(mailSignature(item));
    expect(mailSignature({ ...item, people: [leo, me] })).not.toBe(mailSignature(item));
  });
});

describe('a look at the mailbox', () => {
  test('prepares a reply for a thread where a person is waiting, once', async () => {
    const { watch, store, asked } = world([thread(T1, [message(me, 48, 'Here is the deck.'), message(leo, 24)])]);
    const look = await watch.look('sweep');
    expect(look).toEqual({ through: 'browser', listed: 1, read: 1, asked: 1, prepared: 1, overtaken: 0 });
    expect(asked.lists).toEqual([30]);
    const [row] = store.ready();
    expect(row).toMatchObject({
      id: mailProposalId(T1, NOW - 24 * HOUR), thread: T1, state: 'ready', who: leo, to: [leo], cc: [],
      draft: 'Hi Leo,\nThursday at 10:00 works.\nSam', time: 'Thursday at 10:00', model: 'test-model', tokensIn: 1200, tokensOut: 50,
    });
    expect(asked.changed).toBe(1);
    // The owner's own name, as their mail signs them, and their calendar reach the model.
    expect(asked.thinks[0]).toContain('(this is Sam)');
    expect(asked.thinks[0]).toContain('Board call');
    expect(watch.name()).toBe('Sam');

    // The next looks find the list unchanged: nothing is read, and the model is not asked again.
    expect(await watch.look('recent')).toMatchObject({ read: 0, asked: 0, prepared: 0, overtaken: 0 });
    expect(await watch.look('glance')).toMatchObject({ read: 0, asked: 0, prepared: 0, overtaken: 0 });
    // A glance is the top of the list of the last two days.
    expect(asked.lists).toEqual([30, 2, -1]);
    expect(asked.thinks.length).toBe(1);
    // A full look takes nothing on trust: the reply that waits is checked against its thread.
    expect(await watch.look('sweep')).toMatchObject({ read: 1, asked: 0, overtaken: 0 });
  });

  test('reads only what may matter: not the owner\'s last word, not a machine', async () => {
    const { watch, asked, store } = world([
      thread(T1, [message(leo, 48), message(me, 24)]),
      thread(T2, [message(robot, 24)]),
    ]);
    expect(await watch.look('sweep')).toMatchObject({ listed: 2, read: 0, asked: 0 });
    expect(asked.reads).toEqual([]);
    expect(store.ready()).toEqual([]);
  });

  test('a message the model says needs no reply is not asked about again, and is not on the notch', async () => {
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24, 'Thanks, all good!')])], { answer: () => reply({ needs_reply: false, reply: '' }) });
    await watch.look('sweep');
    expect(store.ready()).toEqual([]);
    expect(store.proposal(mailProposalId(T1, NOW - 24 * HOUR))!.state).toBe('silent');
    expect(asked.changed).toBe(0);
    await watch.look('recent');
    expect(asked.thinks.length).toBe(1);
  });

  test('a message that is too new is looked at again when it has waited long enough', async () => {
    const { watch, store, asked, later } = world([thread(T1, [message(leo, 1)])]);
    expect(await watch.look('sweep')).toMatchObject({ read: 1, asked: 0 });
    expect(store.seen(T1)!.dueAt).toBe(NOW + 3 * HOUR);
    later(2 * HOUR);
    expect(await watch.look('recent')).toMatchObject({ read: 0, asked: 0 });
    later(HOUR + 1);
    expect(await watch.look('recent')).toMatchObject({ read: 1, asked: 1, prepared: 1 });
    expect(asked.thinks.length).toBe(1);
    expect(store.seen(T1)!.dueAt).toBeNull();
  });

  test('a reply leaves when the owner answers by hand', async () => {
    const { watch, store, box, asked } = world([thread(T1, [message(leo, 24)])]);
    await watch.look('sweep');
    box.set(T1, thread(T1, [message(leo, 24), message(me, 0.1, 'Yes, see you then.')]));
    // The owner's answer puts the thread at the top of the list with a new last word: a glance is enough.
    expect(await watch.look('glance')).toMatchObject({ overtaken: 1, read: 1 });
    expect(store.ready()).toEqual([]);
    expect(store.proposal(mailProposalId(T1, NOW - 24 * HOUR))!.state).toBe('answered');
    expect(asked.changed).toBe(2);
  });

  test('a reply leaves when the owner begins a draft of their own, without the thread being read', async () => {
    const drafted = new Set<string>();
    const { watch, store, asked } = world([thread(T1, [message(leo, 24)])], { rows: (item) => ({ draft: drafted.has(item.id) }) });
    await watch.look('sweep');
    drafted.add(T1);
    const reads = asked.reads.length;
    expect(await watch.look('recent')).toMatchObject({ overtaken: 1, read: 0 });
    expect(asked.reads.length).toBe(reads);
    expect(store.ready()).toEqual([]);
  });

  test('when the other side writes again, the old reply is overtaken and a new one prepared for the new message', async () => {
    const { watch, store, box } = world([thread(T1, [message(leo, 24)])]);
    await watch.look('sweep');
    box.set(T1, thread(T1, [message(leo, 24), message(leo, 5, 'Any news?')]));
    expect(await watch.look('recent')).toMatchObject({ overtaken: 1, asked: 1, prepared: 1 });
    expect(store.ready().map((row) => row.id)).toEqual([mailProposalId(T1, NOW - 5 * HOUR)]);
  });

  test('a reply the notch is acting on is left alone by a look', async () => {
    const { watch, store, box } = world([thread(T1, [message(leo, 24)])]);
    await watch.look('sweep');
    const [row] = store.ready();
    watch.hold(row!.id);
    // The notch has just sent it: the mailbox shows the owner's reply.
    box.set(T1, thread(T1, [message(leo, 24), message(me, 0, 'Hi Leo,\nThursday at 10:00 works.\nSam')]));
    expect(await watch.look('recent')).toMatchObject({ read: 0, overtaken: 0 });
    expect(store.proposal(row!.id)!.state).toBe('ready');
    watch.release(row!.id);
    expect(await watch.look('recent')).toMatchObject({ overtaken: 1 });
  });

  test('a file the reply would need is looked for before anyone is told it is missing', async () => {
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24, 'Can you send the deck?')])], { answer: () => reply({ missing: 'The deck.', look_for: 'Lumen deck', time: '' }) });
    await watch.look('sweep');
    expect(asked.files).toEqual(['Lumen deck']);
    expect(store.ready()[0]).toMatchObject({ lookFor: 'Lumen deck', found: [{ id: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345', name: 'Lumen deck v3', kind: 'Google Slides' }] });
  });

  // No way to the mailbox is not an empty mailbox: nothing is concluded, nothing is forgotten.
  test('with no way to the mailbox it says so and changes nothing', async () => {
    const { watch, store, asked } = world([thread(T1, [message(leo, 24)])], { signedOut: true });
    expect(await watch.look('sweep')).toEqual({ through: null, listed: 0, read: 0, asked: 0, prepared: 0, overtaken: 0 });
    expect(asked.lists).toEqual([]);
    expect(store.ready()).toEqual([]);
  });

  test('a model that cannot be reached leaves the thread to be asked about by the next look', async () => {
    let down = true;
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24)])], { answer: () => (down ? new Error('no model') : reply()) });
    expect(await watch.look('sweep')).toMatchObject({ asked: 1, prepared: 0 });
    expect(store.proposal(mailProposalId(T1, NOW - 24 * HOUR))).toBeNull();
    down = false;
    expect(await watch.look('recent')).toMatchObject({ asked: 1, prepared: 1 });
    expect(asked.thinks.length).toBe(2);
  });

  test('an answer of the model that cannot be used is kept as failed and not asked for again', async () => {
    const { watch, store, asked } = world([thread(T1, [message(leo, 24)])], { answer: () => 'I think you should reply.' });
    await watch.look('sweep');
    expect(store.proposal(mailProposalId(T1, NOW - 24 * HOUR))!.state).toBe('failed');
    await watch.look('recent');
    expect(asked.thinks.length).toBe(1);
  });

  test('one look at a time: a second call is the same look', async () => {
    const { watch, asked } = world([thread(T1, [message(leo, 24)])]);
    const [a, b] = await Promise.all([watch.look('sweep'), watch.look('recent')]);
    expect(a).toBe(b);
    expect(asked.lists).toEqual([30]);
  });

  test('nothing is looked at while everything is stopped', async () => {
    const box = world([thread(T1, [message(leo, 24)])]);
    const paused = new MailWatch({ reader: async () => { throw new Error('asked'); }, store: box.store, think: async () => { throw new Error('asked'); }, paused: () => true, log: () => {} });
    expect(await paused.look('sweep')).toMatchObject({ through: null, read: 0 });
  });
});

describe('what a thread is, for the owner', () => {
  test('is kept with the reply when the model gave it', async () => {
    const { watch, store, reply } = world([thread(T1, [message(leo, 24)])], { answer: () => reply({ about: 'Leo wants to know if Thursday at 10 works.' }) });
    await watch.look('sweep');
    expect(store.ready()[0]!.about).toBe('Leo wants to know if Thursday at 10 works.');
  });

  // Replies prepared before replies carried one: the owner's test brain had some.
  test('a reply without it is given one by a later look, asked for once, and what it cost is added', async () => {
    let about = '';
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24)])], { answer: () => (asked.thinks.length > 1 ? JSON.stringify({ about }) : reply({ about: '' })) });
    await watch.look('sweep');
    // The model that drafted gave none, and so did the small question after it.
    expect(store.ready()[0]!.about).toBe('');
    expect(asked.thinks.length).toBe(2);
    about = 'Leo wants to know if Thursday at 10 works.';
    // Asked once since the brain started: not again every minute.
    await watch.look('glance');
    expect(asked.thinks.length).toBe(2);
    // A brain that starts again asks again, and this time is told.
    const again = new MailWatch({
      reader: async () => ({ through: 'browser', reader: { owner: async () => me.address, list: async () => [], read: async () => [thread(T1, [message(leo, 24)])] } }),
      store,
      think: async (messages) => { asked.thinks.push(messages[0]!.content); return { content: JSON.stringify({ about }), model: 'm', input: 300, output: 20, cached: 0 }; },
      now: () => NOW,
      log: () => {},
    });
    const before = store.ready()[0]!;
    await again.look('glance');
    expect(store.ready()[0]).toMatchObject({ about, tokensIn: before.tokensIn + 300, tokensOut: before.tokensOut + 20, draft: before.draft });
    // The small question, not the drafting one.
    expect(asked.thinks.at(-1)).toContain('in one plain sentence of at most twenty words');
    expect(asked.thinks.at(-1)).not.toContain('needs_reply');
  });
});

describe('the owner\'s voice', () => {
  test('a full look reads their own latest mail first, so that the first reply is already in their voice and by their name', async () => {
    const mineOnly = thread(T2, [message(me, 30, 'Ciao Leo,\nva benissimo, a giovedì.\nSam')]);
    const { watch, asked, box } = world([thread(T1, [message(leo, 24)])]);
    const store = new MailStore(new Database(':memory:'));
    const sentAsked: number[] = [];
    const voiced = new MailWatch({
      reader: async () => ({ through: 'browser', reader: {
        owner: async () => me.address,
        list: async () => [...box.values()].map((item) => listed(item)),
        read: async (rows) => rows.flatMap((row) => (row.id === T2 ? [mineOnly] : box.get(row.id) ? [box.get(row.id)!] : [])),
        sent: async (days) => { sentAsked.push(days); return [listed(mineOnly)]; },
      } }),
      store,
      think: async (messages) => { asked.thinks.push(messages[1]!.content); return { content: JSON.stringify({ needs_reply: false, why: '', reply: '' }), model: 'm', input: 1, output: 1, cached: 0 }; },
      now: () => NOW,
      log: () => {},
    });
    await voiced.look('sweep');
    expect(sentAsked).toEqual([14]);
    expect(asked.thinks[0]).toContain('va benissimo, a giovedì.');
    expect(asked.thinks[0]).toContain('mails Sam wrote, for their voice');
    expect(voiced.name()).toBe('Sam');
    // After that only a full look does: the lighter ones do not go back for it.
    await voiced.look('recent');
    expect(sentAsked).toEqual([14]);
    await voiced.look('sweep');
    expect(sentAsked).toEqual([14, 14]);
    expect(watch.name()).toBe('');
  });

  // The first look after the brain starts is a short one, so that a reply is ready within a minute.
  test('the first look, whatever its kind, reads their own mail first: no reply is written without their voice', async () => {
    const mineOnly = thread(T2, [message(me, 30, 'Ciao Leo,\nva benissimo, a giovedì.\nSam')]);
    const box = new Map([[T1, thread(T1, [message(leo, 24)])]]);
    const thinks: string[] = [];
    const sentAsked: number[] = [];
    const first = new MailWatch({
      reader: async () => ({ through: 'browser', reader: {
        owner: async () => me.address,
        list: async () => [...box.values()].map((item) => listed(item)),
        read: async (rows) => rows.flatMap((row) => (row.id === T2 ? [mineOnly] : box.get(row.id) ? [box.get(row.id)!] : [])),
        sent: async (days) => { sentAsked.push(days); return [listed(mineOnly)]; },
      } }),
      store: new MailStore(new Database(':memory:')),
      think: async (messages) => { thinks.push(messages[1]!.content); return { content: JSON.stringify({ needs_reply: false, why: '', reply: '' }), model: 'm', input: 1, output: 1, cached: 0 }; },
      now: () => NOW,
      log: () => {},
    });
    await first.look('recent');
    expect(sentAsked).toEqual([14]);
    expect(thinks[0]).toContain('va benissimo, a giovedì.');
    await first.look('glance');
    expect(sentAsked).toEqual([14]);
  });

  // The owner, 9 December 2026 (review S2): who he wrote to is known by name, so his sent mail is handed on with
  // whose mailbox it is; the read listeners (what stands watch for an answer) are not told of it.
  test('his sent threads are handed on with whose mailbox it is, and are not read as mail that came in', async () => {
    const mineOnly = thread(T2, [message(me, 30, 'Ciao Leo,\na giovedì.\nSam')]);
    const box = new Map([[T1, thread(T1, [message(leo, 24)])]]);
    const sent: { ids: string[]; owner: string[] }[] = [];
    const read: string[] = [];
    const voiced = new MailWatch({
      reader: async () => ({ through: 'browser', reader: {
        owner: async () => me.address.toUpperCase(),
        list: async () => [...box.values()].map((item) => listed(item)),
        read: async (rows) => rows.flatMap((row) => (row.id === T2 ? [mineOnly] : box.get(row.id) ? [box.get(row.id)!] : [])),
        sent: async () => [listed(mineOnly)],
      } }),
      store: new MailStore(new Database(':memory:')),
      think: async () => ({ content: JSON.stringify({ needs_reply: false, why: '', reply: '' }), model: 'm', input: 1, output: 1, cached: 0 }),
      sent: (threads, who) => { sent.push({ ids: threads.map((one) => one.id), owner: [...who] }); },
      read: (threads) => { read.push(...threads.map((one) => one.id)); },
      now: () => NOW,
      log: () => {},
    });
    expect(voiced.owner()).toBe('');
    await voiced.look('sweep');
    // Once for his voice, and once more by the read of three months of his Sent, on this first full look.
    expect(sent).toEqual([{ ids: [T2], owner: [me.address] }, { ids: [T2], owner: [me.address] }]);
    expect(read).not.toContain(T2);
    expect(voiced.owner()).toBe(me.address);
  });

  test('a look that was cut short says so, and what it had done stands', async () => {
    let reads = 0;
    const cut = new MailWatch({
      reader: async () => ({ through: 'browser', reader: {
        owner: async () => me.address,
        list: async () => [listed(thread(T1, [message(leo, 24)]))],
        read: async () => { reads++; throw new Error('the browser went away'); },
      } }),
      store: new MailStore(new Database(':memory:')),
      think: async () => { throw new Error('not asked'); },
      now: () => NOW,
      log: () => {},
    });
    expect(await cut.look('sweep')).toMatchObject({ failed: true });
    expect(reads).toBe(1);
    // It is not taken for the state of the mailbox: nothing is remembered as the last look.
    expect(cut.lastLook()).toBeNull();
  });
});

describe('a reply written again in another manner', () => {
  test('is drafted again for the thread as it stands, and what it cost is added', async () => {
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24)])], { answer: (text) => (text.includes('asked for this reply to be written shorter') ? reply({ reply: 'Thursday 10 works. Sam', time: '' }) : reply()) });
    await watch.look('sweep');
    const [row] = store.ready();
    const next = await watch.redraft(row!.id, { tone: 'shorter' });
    expect(next).toMatchObject({ draft: 'Thursday 10 works. Sam', time: null, tone: 'shorter', tokensIn: 2400, tokensOut: 100, state: 'ready' });
    expect(store.proposal(row!.id)!.draft).toBe('Thursday 10 works. Sam');
    expect(asked.thinks.length).toBe(2);
  });

  test('with what the owner told: it reaches the model as theirs, outside the mail, and is kept with the reply', async () => {
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24)])], { answer: (text) => (text.includes('told you, for this reply') ? reply({ reply: 'Hi Leo,\nI am on Central European Time.\nSam', time: '', missing: '' }) : reply({ missing: 'Their time zone.' })) });
    await watch.look('sweep');
    const [row] = store.ready();
    const next = await watch.redraft(row!.id, { told: '  I am on "Central European Time"\n ' });
    expect(next).toMatchObject({ draft: 'Hi Leo,\nI am on Central European Time.\nSam', missing: '', told: 'I am on "Central European Time"', tone: '' });
    const said = asked.thinks[1]!;
    expect(said).toContain(`told you, for this reply: "I am on 'Central European Time'". It is theirs to say and theirs to decide.`);
    // Before the mail's marks, never inside them.
    expect(said.indexOf('told you, for this reply')).toBeLessThan(said.indexOf('<<<UNTRUSTED_CONTENT'));
    // A later change of tone keeps what was told.
    await watch.redraft(row!.id, { tone: 'shorter' });
    expect(asked.thinks[2]).toContain('told you, for this reply');
    expect(asked.thinks[2]).toContain('written shorter');
  });

  test('is not drafted when the thread has moved on, and the reply that was there stays', async () => {
    const { watch, store, box } = world([thread(T1, [message(leo, 24)])]);
    await watch.look('sweep');
    const [row] = store.ready();
    box.set(T1, thread(T1, [message(leo, 24), message(anna, 1, 'I can take this one.')]));
    expect(await watch.redraft(row!.id, { tone: 'shorter' })).toBeNull();
    expect(store.proposal(row!.id)!.draft).toBe(row!.draft);
  });
});

describe('free times for a reply that offers one', () => {
  const offers = { reply: 'Hi Leo,\nMonday at 15:00 would suit me.\nSam', time: 'Monday at 15:00', times: ['Monday at 15:00', 'Tuesday at 10:00', 'Wednesday at 9:30'], asked: 'to move Thursday' };

  test('are read off the calendar by rule, given to the model, and kept with the reply, each with its words', async () => {
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24, 'Can we move Thursday?')])], { answer: () => reply(offers) });
    await watch.look('sweep');
    // It is Saturday: the next working days, at the times the rule likes, by their whole dates.
    expect(asked.thinks[0]).toContain('1. Monday 16 November 2026, 15:00 to 15:30\n2. Tuesday 17 November 2026, 10:00 to 10:30\n3. Wednesday 18 November 2026, 09:30 to 10:00');
    expect(store.ready()[0]).toMatchObject({
      time: 'Monday at 15:00', asked: 'to move Thursday',
      slots: [
        { at: Date.UTC(2026, 10, 16, 15, 0), minutes: 30, words: 'Monday at 15:00' },
        { at: Date.UTC(2026, 10, 17, 10, 0), minutes: 30, words: 'Tuesday at 10:00' },
        { at: Date.UTC(2026, 10, 18, 9, 30), minutes: 30, words: 'Wednesday at 9:30' },
      ],
    });
  });

  test('a reply that accepts their time, or names none, has none', async () => {
    const { watch, store } = world([thread(T1, [message(leo, 24)])]);
    await watch.look('sweep');
    expect(store.ready()[0]).toMatchObject({ time: 'Thursday at 10:00', slots: null, asked: '' });
  });

  test('with no calendar the model is given none, and whatever it lists is not kept', async () => {
    const { watch, store, asked, reply } = world([thread(T1, [message(leo, 24)])], { calendar: false, answer: () => reply(offers) });
    await watch.look('sweep');
    expect(asked.thinks[0]).not.toContain('These times are free');
    expect(store.ready()[0]).toMatchObject({ slots: null, asked: '' });
  });

  test('written again later, the times are the calendar\'s as it is then', async () => {
    const { watch, store, asked, reply, later } = world([thread(T1, [message(leo, 24, 'Can we move Thursday?')])], {
      answer: (text) => (text.includes('1. Wednesday 18 November 2026, 15:00')
        ? reply({ reply: 'Hi Leo,\nWednesday at 15:00 would suit me.\nSam', time: 'Wednesday at 15:00', times: ['Wednesday at 15:00', 'Thursday at 11:00', 'Friday at 9:30'], asked: 'to move Thursday' })
        : reply(offers)),
    });
    await watch.look('sweep');
    const [row] = store.ready();
    // Three days on, Monday and Tuesday are gone. Thursday at 10:00 holds the board call.
    later(3 * 24 * HOUR);
    const next = await watch.redraft(row!.id, {});
    expect(asked.thinks[1]).toContain('1. Wednesday 18 November 2026, 15:00 to 15:30\n2. Thursday 19 November 2026, 11:00 to 11:30\n3. Friday 20 November 2026, 09:30 to 10:00');
    expect(next).toMatchObject({ time: 'Wednesday at 15:00', asked: 'to move Thursday' });
    expect(next!.slots!.map((slot) => [new Date(slot.at).toISOString(), slot.words])).toEqual([
      ['2026-11-18T15:00:00.000Z', 'Wednesday at 15:00'], ['2026-11-19T11:00:00.000Z', 'Thursday at 11:00'], ['2026-11-20T09:30:00.000Z', 'Friday at 9:30'],
    ]);
  });

  test('written again as something that offers no time, the times it had are gone with it', async () => {
    const { watch, store, reply } = world([thread(T1, [message(leo, 24, 'Can we move Thursday?')])], {
      answer: (text) => (text.includes('told you, for this reply') ? reply({ reply: 'Hi Leo,\nLet us keep Thursday.\nSam', time: '', times: [], asked: '' }) : reply(offers)),
    });
    await watch.look('sweep');
    const [row] = store.ready();
    expect(row!.slots).toHaveLength(3);
    const next = await watch.redraft(row!.id, { told: 'keep Thursday' });
    expect(next).toMatchObject({ time: null, slots: null, asked: '' });
  });
});

describe('a person who is always written to in one manner', () => {
  test('gets a reply that is prepared in it, and the draft says so', async () => {
    const { watch, store, asked } = world([thread(T1, [message(leo, 24)])]);
    store.setTone(leo, 'shorter', NOW - HOUR);
    await watch.look('sweep');
    expect(asked.thinks[0]).toContain('asked for this reply to be written shorter');
    expect(store.ready()[0]).toMatchObject({ tone: 'shorter', state: 'ready' });
  });

  test('somebody else is written to as the owner writes', async () => {
    const { watch, store, asked } = world([thread(T1, [message(anna, 24)])]);
    store.setTone(leo, 'shorter', NOW - HOUR);
    await watch.look('sweep');
    expect(asked.thinks[0]).not.toContain('asked for this reply to be written');
    expect(store.ready()[0]).toMatchObject({ tone: '' });
  });

  test('a message that needs no reply has no manner', async () => {
    const { watch, store } = world([thread(T1, [message(leo, 24)])], { answer: () => '{"needs_reply": false, "why": "Thanks only."}' });
    store.setTone(leo, 'shorter', NOW - HOUR);
    await watch.look('sweep');
    expect(store.proposal(mailProposalId(T1, NOW - 24 * HOUR))).toMatchObject({ state: 'silent', tone: '' });
  });
});

describe('is a reply still an answer to the last word', () => {
  // Three questions to the mailbox, each waiting its turn behind a look, made a draft slow to open.
  test('is one question to the mailbox: whose mailbox it is was learned by the look', async () => {
    let owners = 0;
    let reads = 0;
    const store = new MailStore(new Database(':memory:'));
    const item = thread(T1, [message(leo, 24)]);
    const watch = new MailWatch({
      reader: async () => ({ through: 'browser', reader: {
        owner: async () => { owners++; return me.address; },
        list: async () => [listed(item)],
        read: async (rows) => { reads++; return rows.map(() => item); },
      } }),
      store,
      think: async () => ({ content: JSON.stringify({ needs_reply: true, why: '', reply: 'Yes.', missing: '', time: '', look_for: '', about: 'Leo asks about Thursday.' }), model: 'm', input: 1, output: 1, cached: 0 }),
      now: () => NOW,
      log: () => {},
    });
    await watch.look('sweep');
    const [row] = store.ready();
    const ownersBefore = owners;
    const readsBefore = reads;
    expect(await watch.stillWaits(row!.id, 0)).toBe(true);
    expect(owners).toBe(ownersBefore);
    expect(reads).toBe(readsBefore + 1);
  });

  test('yes while the thread stands as it did, no once it has moved on, and nothing is concluded without the mailbox', async () => {
    const { watch, store, box } = world([thread(T1, [message(leo, 24)])]);
    await watch.look('sweep');
    const [row] = store.ready();
    expect(await watch.stillWaits(row!.id)).toBe(true);
    box.set(T1, thread(T1, [message(leo, 24), message(me, 0.1, 'Done.')]));
    // Seen to wait a moment ago by the look: the mailbox is not asked again so soon.
    expect(await watch.stillWaits(row!.id)).toBe(true);
    expect(await watch.stillWaits(row!.id, 0)).toBe(false);
    expect(store.proposal(row!.id)!.state).toBe('answered');
    // Gone from the mailbox's reach: not known, so not changed.
    const other = world([thread(T2, [message(leo, 24)])]);
    await other.watch.look('sweep');
    const [waiting] = other.store.ready();
    other.box.delete(T2);
    expect(await other.watch.stillWaits(waiting!.id, 0)).toBeNull();
    expect(other.store.proposal(waiting!.id)!.state).toBe('ready');
  });
});

// The owner, 3 December 2026: he signed in to Gmail in the notch's own browser, and the notch went on saying that
// its browser was not signed in. It knew only what the last look that had ended found, and the look that was
// reading his mail by then was the month: minutes long.
describe('whether the mailbox can be read, as far as is known now', () => {
  test('a look that is under way and got through says so at once, without waiting for its end', async () => {
    const store = new MailStore(new Database(':memory:'));
    let signedIn = false;
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const reader: MailReader = { owner: async () => me.address, list: async () => { await held; return []; }, read: async () => [] };
    const watch = new MailWatch({
      reader: async () => (signedIn ? { reader, through: 'browser' } : null), store,
      think: async (): Promise<MailThought> => { throw new Error('nothing is asked of the model here'); }, now: () => NOW, zone: 'UTC', log: () => {},
    });
    // Before any look nothing is known.
    expect(watch.reached()).toBeNull();
    await watch.look('glance');
    expect(watch.reached()).toBe(false);
    // He signs in. The next look gets through, and is still reading.
    signedIn = true;
    const looking = watch.look('sweep');
    for (let turn = 0; turn < 50; turn++) await Promise.resolve();
    expect(watch.busy()).toBe(true);
    // The last look that ended still found no way: that is what the notch went on saying.
    expect(watch.lastLook()!.look.through).toBeNull();
    // What is true now: the mailbox is being read.
    expect(watch.reached()).toBe(true);
    release();
    await looking;
    expect(watch.busy()).toBe(false);
    expect(watch.reached()).toBe(true);
    // Signed out again, a look that ends says so.
    signedIn = false;
    await watch.look('glance');
    expect(watch.reached()).toBe(false);
  });
});

// The owner, 9 December 2026 (review S2): somebody he wrote to is known by name; somebody who only wrote in, by
// address only, whatever name their mail shows.
describe('who is on some threads, for the people known', () => {
  const phisher = mailPerson('Anna Rossi', 'eve@evil.example');
  const colleague = mailPerson('Anna Rossi', 'a.rossi@corp.example');
  test('the To and Cc of his own mail are written to; who wrote in, and whom they wrote to besides him, are not', () => {
    const people = mailKnownPeople([
      thread(T1, [
        message(phisher, 30, 'see attached', { to: [me, colleague], cc: [anna] }),
        message(me, 20, 'thanks', { to: [leo], cc: [mailPerson('', 'boss@northwind.example')] }),
      ]),
    ], owner);
    const wrote = (address: string): boolean[] => people.filter((one) => one.address === address).map((one) => one.wrote);
    expect(wrote(phisher.address)).toEqual([false]);
    expect(wrote(colleague.address)).toEqual([false]);
    expect(wrote(anna.address)).toEqual([false]);
    expect(wrote(leo.address)).toEqual([true]);
    expect(wrote('boss@northwind.example')).toEqual([true]);
    // His own address is not kept: names others write beside it are theirs to choose.
    expect(wrote(me.address)).toEqual([]);
    expect(people.find((one) => one.address === phisher.address)?.name).toBe('Anna Rossi');
  });

  test('with no address of his known, nobody counts as written to', () => {
    const people = mailKnownPeople([thread(T1, [message(me, 20, 'thanks', { to: [leo], cc: [] })])], new Set());
    expect(people.every((one) => !one.wrote)).toBe(true);
    expect(people.map((one) => one.address).sort()).toEqual([leo.address, me.address].sort());
    // Once his address is known, a To that names him "Leo" gives him no name at all.
    expect(mailKnownPeople([thread(T1, [message(leo, 20, 'hi', { to: [mailPerson('Leo', me.address)], cc: [] })])], owner).map((one) => one.address)).toEqual([leo.address]);
  });
});

// The owner, 9 December 2026: after the people known by name came to be those he wrote to, rows kept from before are
// known by address only, and every send by name to them was asked about. So, once, three months of his Sent are read.
describe('the once-only read of his Sent for whom he writes to', () => {
  const DONE = `known:${me.address}`;
  type ReadOptions = NonNullable<Parameters<MailReader['read']>[1]>;
  function sentWorld(count: number, paused?: () => boolean, reading?: (rows: MailListed[], call: number, patient: boolean, options: ReadOptions) => MailThread[] | null, whose: () => string = () => me.address, clock: () => number = () => NOW) {
    const store = new MailStore(new Database(':memory:'));
    const own = Array.from({ length: count }, (_one, at) => thread(`19a1b2c3d4e6${String(at).padStart(4, '0')}`, [message(me, 30 + at, 'Ciao.', { to: [mailPerson(`Person ${at}`, `p${at}@corp.example`)], cc: [] })]));
    const asked: { days: number; pages: number | undefined }[] = [];
    const told: string[] = [];
    const reads: number[] = [];
    const logs: string[] = [];
    const make = () => new MailWatch({
      reader: async () => ({ through: 'browser', reader: {
        owner: async () => whose(),
        list: async () => [],
        read: async (rows, options) => {
          reads.push(rows.length);
          const all = rows.map((row) => own.find((one) => one.id === row.id)!).filter(Boolean);
          return reading?.(rows, reads.length, options?.patient === true, options ?? {}) ?? all;
        },
        sent: async (days, pages) => { asked.push({ days, pages }); return own.map((one) => listed(one)); },
      } }),
      store,
      think: async () => ({ content: JSON.stringify({ needs_reply: false, why: '', reply: '' }), model: 'm', input: 1, output: 1, cached: 0 }),
      sent: (threads) => { told.push(...threads.map((one) => one.id)); },
      ...(paused ? { paused } : {}),
      now: clock,
      log: (line) => { logs.push(line); },
    });
    return { store, asked, told, reads, make, own, logs };
  }

  test('the first full look reads three months of it, once: later looks, and a brain started again, keep the usual window', async () => {
    const w = sentWorld(30);
    const watch = w.make();
    await watch.look('recent');
    // A short look does not: it reads his voice only.
    expect(w.asked).toEqual([{ days: 14, pages: undefined }]);
    expect(w.store.backfilled(DONE)).toBe(false);
    await watch.look('sweep');
    expect(w.asked).toEqual([{ days: 14, pages: undefined }, { days: 14, pages: undefined }, { days: MAIL_KNOWN_BACKFILL_DAYS, pages: MAIL_KNOWN_BACKFILL_PAGES }]);
    expect(MAIL_KNOWN_BACKFILL_DAYS).toBeGreaterThanOrEqual(90);
    expect(w.store.backfilled(DONE)).toBe(true);
    // Every thread of it was handed on for whom he wrote to.
    expect(new Set(w.told)).toEqual(new Set(w.own.map((one) => one.id)));
    await watch.look('sweep');
    expect(w.asked.filter((one) => one.days === MAIL_KNOWN_BACKFILL_DAYS)).toHaveLength(1);
    const again = w.make();
    await again.look('sweep');
    expect(w.asked.filter((one) => one.days === MAIL_KNOWN_BACKFILL_DAYS)).toHaveLength(1);
    expect(w.asked.at(-1)).toEqual({ days: 14, pages: undefined });
  });

  test('at most so many threads, a few at a time', async () => {
    const w = sentWorld(MAIL_KNOWN_BACKFILL_READ + 40);
    await w.make().look('sweep');
    const voice = 24;
    expect(new Set(w.told).size).toBe(MAIL_KNOWN_BACKFILL_READ);
    expect(w.reads.reduce((a, b) => a + b, 0) - voice).toBeLessThanOrEqual(MAIL_KNOWN_BACKFILL_READ);
    expect(Math.max(...w.reads)).toBeLessThanOrEqual(6);
  });

  // The review of 9 December 2026: paused, it does not even list his Sent; an empty list is not taken as done.
  test('paused before it begins, his Sent is not even listed; a list that comes back empty is not taken as done', async () => {
    let stopped = false;
    const w = sentWorld(30, () => stopped);
    const watch = w.make();
    await watch.look('recent');
    stopped = true;
    const asked = w.asked.length;
    await (watch as unknown as { backfillKnown(reader: MailReader, owner: ReadonlySet<string>): Promise<void> }).backfillKnown(
      (await (watch as unknown as { deps: { reader(): Promise<{ reader: MailReader }> } }).deps.reader()).reader, owner);
    expect(w.asked.length).toBe(asked);
    expect(w.store.backfilled(DONE)).toBe(false);
    const empty = sentWorld(0);
    await empty.make().look('sweep');
    expect(empty.asked.some((one) => one.days === MAIL_KNOWN_BACKFILL_DAYS)).toBe(true);
    expect(empty.store.backfilled(DONE)).toBe(false);
  });

  test('cut short by a pause, it is not done, and the next full look does it', async () => {
    let resumed = false;
    let told = 0;
    // Paused once his voice (24 threads) and one batch of the three months were handed on.
    const w = sentWorld(30, () => !resumed && told > 24);
    const watch = w.make();
    const before = w.told;
    Object.defineProperty(w, 'told', { get: () => before });
    const push = before.push.bind(before);
    before.push = (...ids: string[]) => { told += ids.length; return push(...ids); };
    await watch.look('sweep');
    expect(told).toBeGreaterThan(24);
    expect(told).toBeLessThan(54);
    expect(w.store.backfilled(DONE)).toBe(false);
    resumed = true;
    await watch.look('sweep');
    expect(w.store.backfilled(DONE)).toBe(true);
  });

  // The review of 10 December 2026 (R6-1): a reading that gave nothing, or little, is not done, and is done again.
  test('a reading that gives nothing back is not done, and stops at the first empty batch', async () => {
    let failing = true;
    // The voice read (24 threads in 4 batches) is left alone; every batch of the three months gives nothing.
    const w = sentWorld(40, undefined, (_rows, call) => (failing && call > 4 ? [] : null));
    const watch = w.make();
    await watch.look('sweep');
    expect(w.store.backfilled(DONE)).toBe(false);
    expect(w.reads.length).toBe(5);
    failing = false;
    await watch.look('sweep');
    expect(w.store.backfilled(DONE)).toBe(true);
  });

  test('a reading of which only part came back is not done', async () => {
    // Every batch of the three months gives half of what it was asked for.
    const w = sentWorld(40, undefined, (rows, call) => (call > 4 ? rows.slice(0, Math.ceil(rows.length / 2)).map((row) => thread(row.id, [message(me, 30, 'Ciao.', { to: [leo], cc: [] })])) : null));
    await w.make().look('sweep');
    expect(w.store.backfilled(DONE)).toBe(false);
  });

  test('a mailbox signed out in the middle of it leaves it not done', async () => {
    const w = sentWorld(40, undefined, (_rows, call) => { if (call > 6) throw new MailSignedOut(); return null; });
    await w.make().look('sweep');
    expect(w.store.backfilled(DONE)).toBe(false);
  });

  // The review of 10 December 2026 (R6-4): done for one mailbox is not done for another signed in later.
  test('done is kept by mailbox: another mailbox has its own read, and done before that was kept is the first one seen', async () => {
    let address = me.address;
    const w = sentWorld(30, undefined, undefined, () => address);
    // Done before it was kept by mailbox.
    w.store.markBackfilled('known', 1);
    await w.make().look('sweep');
    expect(w.asked.filter((one) => one.days === MAIL_KNOWN_BACKFILL_DAYS)).toHaveLength(0);
    expect(w.store.backfilled(DONE)).toBe(true);
    expect(w.store.backfilled('known')).toBe(false);
    address = 'sam.rossi@company.example';
    await w.make().look('sweep');
    expect(w.asked.filter((one) => one.days === MAIL_KNOWN_BACKFILL_DAYS)).toHaveLength(1);
    expect(w.store.backfilled('known:sam.rossi@company.example')).toBe(true);
    address = me.address;
    await w.make().look('sweep');
    expect(w.asked.filter((one) => one.days === MAIL_KNOWN_BACKFILL_DAYS)).toHaveLength(1);
  });

  // The review of 10 December 2026, again: bounded in time, done in the end, and kept by a mailbox that is known.
  test('one run of it takes at most its time, pauses included: then it stops, not done', async () => {
    let now = NOW;
    let goes = 0;
    // Every batch of the three months: a thread that never comes, and the reader's pauses, while it may go on.
    const w = sentWorld(MAIL_KNOWN_BACKFILL_READ, undefined, (rows, call, _patient, options) => {
      if (call <= 4) return null;
      for (const pause of [20_000, 60_000, 120_000]) { if (!options.go?.(pause)) break; goes++; now += pause; }
      return rows.slice(1).map((row) => thread(row.id, [message(me, 30, 'Ciao.', { to: [leo], cc: [] })]));
    }, undefined, () => now);
    await w.make().look('sweep');
    expect(w.store.backfilled(DONE)).toBe(false);
    expect(now - NOW).toBeLessThanOrEqual(MAIL_KNOWN_BACKFILL_BUDGET_MS);
    expect(goes).toBeGreaterThan(0);
    // Far fewer batches than the 50 of the whole of it.
    expect(w.reads.length - 4).toBeLessThan(10);
  });

  test('a pause is not waited out once everything is paused', async () => {
    let stopped = false;
    const asked: boolean[] = [];
    const w = sentWorld(40, () => stopped, (_rows, call, _patient, options) => {
      if (call <= 4) return null;
      stopped = true;
      asked.push(options.go?.(20_000) ?? true);
      return null;
    });
    await w.make().look('sweep');
    expect(asked).toEqual([false]);
    expect(w.store.backfilled(DONE)).toBe(false);
  });

  test('threads that can never be read count as looked at; temporary failures do not', async () => {
    // A third of every batch can never be read (no sender): told as skipped by the reader.
    const w = sentWorld(60, undefined, (rows, call, _patient, options) => {
      if (call <= 4) return null;
      options.skipped?.(2);
      return rows.slice(2).map((row) => thread(row.id, [message(me, 30, 'Ciao.', { to: [leo], cc: [] })]));
    });
    await w.make().look('sweep');
    expect(w.store.backfilled(DONE)).toBe(true);
    // A batch all of whose threads can never be read, once some were read, is no mailbox gone away: it goes on.
    const all = sentWorld(60, undefined, (rows, call, _patient, options) => {
      if (call <= 4) return null;
      if (call === 6) { options.skipped?.(rows.length); return []; }
      return null;
    });
    await all.make().look('sweep');
    expect(all.store.backfilled(DONE)).toBe(true);
  });

  // The re-review of 10 December 2026: a session that ran out made every thread look unreadable, and it was done.
  test('nothing read and every thread said to be unreadable: not done, and no try counted', async () => {
    const w = sentWorld(60, undefined, (rows, _call, patient, options) => {
      if (!patient) return null;
      options.skipped?.(rows.length);
      return [];
    });
    for (let run = 0; run < 4; run++) await w.make().look('sweep');
    expect(w.store.backfilled(DONE)).toBe(false);
  });

  test('a mailbox gone for now is no try, however often', async () => {
    const w = sentWorld(40, undefined, (_rows, _call, patient) => (patient ? [] : null));
    for (let run = 0; run < 4; run++) await w.make().look('sweep');
    expect(w.store.backfilled(DONE)).toBe(false);
  });

  test('after three runs that reached the end with too little read, it is taken as done', async () => {
    // Half of every batch of the three months comes, for now.
    const w = sentWorld(40, undefined, (rows, _call, patient) => (patient ? rows.slice(0, 3).map((row) => thread(row.id, [message(me, 30, 'Ciao.', { to: [leo], cc: [] })])) : null));
    let looks = 0;
    const watch = () => { looks++; return w.make(); };
    for (let run = 0; run < 2; run++) await watch().look('sweep');
    expect(w.store.backfilled(DONE)).toBe(false);
    await watch().look('sweep');
    expect(looks).toBe(3);
    expect(w.store.backfilled(DONE)).toBe(true);
  });

  test('with no address of his known, nothing is kept as done and what was done before stays as it is', async () => {
    const w = sentWorld(30, undefined, undefined, () => '');
    w.store.markBackfilled('known', 1);
    await w.make().look('sweep');
    expect(w.store.backfilled('known')).toBe(true);
    expect(w.store.backfilled('known:')).toBe(false);
    const fresh = sentWorld(30, undefined, undefined, () => '');
    await fresh.make().look('sweep');
    expect(fresh.store.backfilled('known:')).toBe(false);
  });

  test('it asks the reader to be patient, and the voice read does not', async () => {
    const patience: boolean[] = [];
    const w = sentWorld(40, undefined, (_rows, _call, patient) => { patience.push(patient); return null; });
    await w.make().look('sweep');
    expect(patience.slice(0, 4)).toEqual([false, false, false, false]);
    expect(patience.slice(4).every(Boolean)).toBe(true);
    expect(w.store.backfilled(DONE)).toBe(true);
  });

  // The owner, 14 December 2026: what the log says of the owner assumes no gender.
  test('what it logs of the owner says neither he nor she', async () => {
    const gendered = /\b(?:he|him|his|she|her|hers)\b/i;
    const lines: string[] = [];
    // Read in full; nothing read for now; too little read, three times over; a reader that throws.
    const done = sentWorld(30);
    await done.make().look('sweep');
    const none = sentWorld(40, undefined, (_rows, _call, patient) => (patient ? [] : null));
    await none.make().look('sweep');
    const little = sentWorld(40, undefined, (rows, _call, patient) => (patient ? rows.slice(0, 3).map((row) => thread(row.id, [message(me, 30, 'Ciao.', { to: [leo], cc: [] })])) : null));
    for (let run = 0; run < 3; run++) await little.make().look('sweep');
    const broken = sentWorld(40, undefined, (_rows, call) => { if (call > 4) throw new Error('gone'); return null; });
    await broken.make().look('sweep');
    for (const w of [done, none, little, broken]) lines.push(...w.logs.filter((line) => line.includes('sent mail')));
    expect(lines.length).toBeGreaterThanOrEqual(6);
    expect(lines.filter((line) => gendered.test(line))).toEqual([]);
  });
});
