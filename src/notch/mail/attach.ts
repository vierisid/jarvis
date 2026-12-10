/**
 * The mail layer, put together: the store, the watcher on its clock, the
 * mailbox behind it, and the line on the notch.
 *
 * Every way to something goes through ../ways.ts: a connection first, when
 * one exists, and the notch's own tab in the signed-in browser when not. Today
 * no connection reads mail thread by thread, so the mailbox is the tab; the
 * calendar has both ways.
 *
 * The clock: a glance at the top of the list every minute (a new mail, or the
 * owner's own answer, is there), the last two days every five, and the whole
 * month every six hours. When the brain starts, the last two days come first,
 * so that a reply is ready within a minute, and the month right after. A look
 * through the month that was cut short (the browser was closed under it) is
 * taken again at the next minute, until one has gone through. One look at a
 * time, and none while everything is stopped.
 */
import type { Database } from 'bun:sqlite';
import type { NotchActions } from '../actions.ts';
import type { NotchInbox } from '../inbox.ts';
import type { NotchFeatureDef } from '../feature.ts';
import type { StandingLookFrom, StandingLookUnseen, StandingMail } from '../standing.ts';
import { firstWay } from '../ways.ts';
import type { MailBrowser } from './browser.ts';
import { browserCalendar } from './calendar.ts';
import { browserDriveSearch } from './drive.ts';
import { browserMailbox, type Mailbox, type MailStep } from './mailbox.ts';
import { attachNotchMail, type NotchMail, type NotchMailDeps } from './notch.ts';
import { notchOwnFirst } from '../intents.ts';
import { googlePage } from './page.ts';
import type { MailCalendarEvent, MailThink } from './proposer.ts';
import { sendMail } from './send.ts';
import { MailStore, type MailProposalRow } from './store.ts';
import { MailTabTurn } from './tab.ts';
import { mailFirstName, mailKnownPeople, type MailOwner, type MailPerson, type MailThread } from './thread.ts';
import { MAIL_RECENT_DAYS, MailWatch, type MailLook, type MailLookKind, type MailReader } from './watch.ts';
import type { NotchPart } from '../protocol.ts';

export const MAIL_GLANCE_MS = 60 * 1000;
export const MAIL_RECENT_MS = 5 * 60 * 1000;
export const MAIL_SWEEP_MS = 6 * 60 * 60 * 1000;
/** How long after the brain starts the first look is taken: the desktop app has to have connected. */
export const MAIL_FIRST_LOOK_MS = 20 * 1000;
/** How long a reading of the calendar is good for. */
const MAIL_CALENDAR_KEPT_MS = 10 * 60 * 1000;
const GMAIL = 'mail.google.com';
/**
 * After Gmail was opened for the owner to sign in, the mailbox is looked at again at these moments, counted
 * from the opening, until a look gets through: the first after 8 seconds, the last after five minutes. The
 * ordinary looks are minutes apart, and the notch went on saying "not signed in" until the next one.
 */
export const MAIL_SIGNED_IN_CHECKS_MS: readonly number[] = [8_000, 15_000, 25_000, 40_000, 60_000, 90_000, 120_000, 180_000, 240_000, 300_000];
/** What is said, once, when a look gets through after the owner was sent to sign in. */
export const MAIL_CONNECTED: NotchPart[] = [{ em: 'Gmail' }, ' is connected. I can read your mail now.'];

export interface NotchMailLayerDeps {
  db: Database;
  /** The notch's own command or thing to open that some words are (./notch.ts, `own`). */
  own?: NotchMailDeps['own'];
  /** The notch's own tab in a connected desktop app, or null when no desktop app has one. */
  tab(): MailBrowser | null;
  /** Opens Gmail in the notch's own browser, in view, for the owner to sign in (./notch.ts, `signIn`). */
  signIn?: () => Promise<void>;
  /** When the mailbox is looked at again after that, counted from the opening. Given by a test; otherwise `MAIL_SIGNED_IN_CHECKS_MS`. */
  signedInChecksMs?: readonly number[];
  /** The mailbox through a connection, when one that reads threads exists. */
  connection?(): Promise<MailReader | null>;
  /** The calendar through a connection: null when none is connected. */
  connectedCalendar?(from: number, to: number): Promise<MailCalendarEvent[] | null>;
  /** One call to the brain's model, counted as the mail layer's. */
  think: MailThink;
  paused?(): boolean;
  /** Where what goes out is written down (../actions.ts). */
  actions?: NotchActions | null;
  /** Whether a model is set up: without one nothing is looked at. */
  modelReady?(): boolean;
  zone?: string;
  /** A shorter wait than the rule's four hours, on a test brain. */
  waitMs?: number;
  now?: () => number;
  log?: (line: string) => void;
  /** Given by tests: no clock is started, and looks are asked for by hand. */
  noClock?: boolean;
}

export interface NotchMailLayer {
  store: MailStore;
  watch: MailWatch;
  mail: NotchMail;
  /** The site in front has changed: the one the person has come to, or "" when they have left for no site. */
  arrived(site: string): void;
  /** What was sent today, for the list of what was done. */
  sentSince(since: number): { at: number; text: string; small: string }[];
  /** One look now, of a kind. */
  look(kind: MailLookKind): ReturnType<MailWatch['look']>;
  /** Whether the month still has to be gone through. */
  monthDue(): boolean;
  /** Whether the mailbox can be read now, by any way: Jarvis's own browser is signed in, or a connection reads it. Nothing is read. */
  reached(): Promise<boolean>;
  /**
   * Opens Gmail in the notch's own browser for the owner to sign in, and then looks again soon and again
   * (`MAIL_SIGNED_IN_CHECKS_MS`) until the mailbox can be read, and says so once. Absent where there is no way
   * to open it.
   */
  signIn?: () => Promise<void>;
  /** The owner's calendar between two moments, by whichever way reaches it, or null. */
  calendar(from: number, to: number): Promise<MailCalendarEvent[] | null>;
  /** What an eye and a chase need of the mailbox (../standing.ts). */
  standing: StandingMail;
  stop(): void;
}

const tokens = (row: MailProposalRow): string => `${(row.tokensIn + row.tokensOut).toLocaleString('en-GB')} tokens`;

/** A name for an address nobody has given one to: what stands before the @, as a name is written. */
const nameOfAddress = (address: string): string => {
  const local = (address.split('@')[0] ?? '').split(/[._+-]/)[0] ?? '';
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : address;
};

/** Whether a person in a thread is the one a name asks for: a whole word of their name, or how their address begins. */
const mailNamed = (person: MailPerson, asked: string): boolean => {
  const words = person.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return asked.split(/\s+/).every((part) => words.includes(part)) || person.address.split('@')[0] === asked.replace(/\s+/g, '.');
};

/**
 * Sends one nudge: in its thread when it has one, as a new mail when it has
 * none or when the thread would not take the words.
 *
 * Once Send was pressed in the thread the nudge may be on its way whatever is
 * read afterwards, and it is never sent a second time as a new mail. It used
 * to be: the thread does not show a mail for a moment after it is sent, that
 * read as "not sent", and the same nudge went out again as a mail of its own
 * (the hardening audit, 17 November 2026).
 *
 * Gmail saying, after the press, that it went is taken for it, as that audit
 * settled: a mail that went must not be called "not confirmed" and then be
 * sent again. What was wrong (the review of 26 November 2026) was what
 * counted as Gmail saying so: the words anywhere on the page, or the reply
 * closing. The page answers for that now (./page/reply.js). When Gmail says
 * nothing, the thread is asked, a few times, because it takes a moment to
 * show a mail. And a send the page refused before it pressed anything was
 * called "may have gone": it had not, and it is said as it is.
 */
/** Why a nudge is called not sent when Send was pressed and nothing confirmed it. Short: the notch shows 80 signs of it. */
export const NUDGE_UNSURE = 'Gmail did not confirm it went. Look in the thread before trying again';
/** How often the thread is asked whether it shows the nudge, and how long between two askings. */
export const NUDGE_SENT_ASKS = 3;
export const NUDGE_SENT_WAIT_MS = 1500;

export async function sendNudge(
  box: Pick<Mailbox, 'reply' | 'write'>,
  plan: { address: string; also?: string[]; thread: string | null; subject: string; text: string },
  now: () => number,
  log: (line: string) => void,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<MailStep> {
  const also = plan.also ?? [];
  // To several people it is a mail of its own: a thread has its own people, and they are not these.
  if (plan.thread && also.length === 0) {
    // The one way a mail is sent in a thread (./send.ts). A nudge is nobody's draft to keep: what
    // did not go is taken away again, and Gmail's word that it went is enough.
    const end = await sendMail(box, { thread: plan.thread, to: [plan.address], cc: [], text: plan.text }, { trust: 'gmail', leftover: 'discard', asks: NUDGE_SENT_ASKS, waitMs: NUDGE_SENT_WAIT_MS, wait: sleep, now });
    if (end.state === 'sent') return { ok: true };
    /** What was begun in the thread could not be taken away again: a draft may be left there. */
    const left = end.draft === 'left';
    if (left) log(`[notch] what a nudge began in its thread could not be taken away: ${end.leftWhy ?? ''}`);
    // Send was pressed and nothing says it went: it may have. That is said, and it is not sent again.
    if (end.state === 'unsure') return { ok: false, why: NUDGE_UNSURE, pressed: true, since: end.since, ...(left ? { left } : {}) };
    // The thread would not take it (it goes to others too, or it has moved on): a mail of its own, then.
    log('[notch] a nudge could not be written in its thread, so it goes as a new mail');
    // It goes as a mail of its own, and whoever asked is told when a draft was left in the thread.
    const alone = await box.write({ to: plan.address, subject: plan.subject, text: plan.text });
    return left ? { ...alone, left } : alone;
  }
  return box.write({ to: plan.address, ...(also.length > 0 ? { also } : {}), subject: plan.subject, text: plan.text });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the look before a chase's step has read, by address: the page it read it from, and the threads read whole. */
export type ChaseLookKept = Map<string, { sig: string; ok: Set<string> }>;

/**
 * Before a chase writes again: everything each person wrote since their
 * chase began is searched for, and every thread on the first page of that
 * search and the chase's own thread are read in full, and told as any reading is,
 * so that an answer ends the chase. A glance lists the top of the last two
 * days: an answer older than that (the lid was closed over a weekend) was
 * not in it, and the follow-up went to someone who had answered three days
 * before (the audit of 1 December 2026).
 *
 * False when it could not be done at all: no way to the mailbox. Where it
 * could not be done for some of them (an address that cannot be searched, a
 * thread of theirs that could not be read),
 * their addresses come back in `unseen`: nothing is known about their answer,
 * and their step waits. Everybody else's was looked at, and goes on (review
 * of 9 December 2026: one person whose mail could not be read held every due
 * chase, each with a reason that was not true of it).
 */
export async function lookForAnswers(box: Pick<Mailbox, 'reader' | 'search'> | null, from: readonly StandingLookFrom[], now: () => number, read: (threads: MailThread[]) => void, log: (line: string) => void, kept?: ChaseLookKept): Promise<boolean | StandingLookUnseen> {
  // Who is no longer looked for is forgotten.
  if (kept) for (const address of [...kept.keys()]) if (!from.some((one) => one.address.trim().toLowerCase() === address)) kept.delete(address);
  if (from.length === 0) return true;
  let reader: MailReader | null = null;
  try { reader = (await box?.reader()) ?? null; } catch (error) {
    log(`[notch] the look before a step of a chase failed (${error instanceof Error ? error.name : 'error'})`);
    return false;
  }
  if (!box || !reader) return false;
  const unseen: string[] = [];
  for (const one of from) {
    const address = one.address.trim().toLowerCase();
    // Only what is an address goes into the search: it is put in Gmail's own search field.
    if (!/^[^\s@(){}"]+@[^\s@(){}"]+$/.test(address)) { unseen.push(address); continue; }
    try {
      const days = Math.max(1, Math.ceil((now() - one.since) / DAY_MS) + 1);
      const found = await box.search(`from:${address} newer_than:${days}d`, 1);
      // The whole first page, not the newest few: an answer may be older than the threads they wrote after it
      // (owner, 10 Dec 2026).
      const rows = [...found];
      if (rows.length === 0) continue;
      // An answer in the chase's own thread may be older than the whole page (the review of 10 December 2026).
      // That thread is read as well.
      if (one.thread && !rows.some((row) => row.id === one.thread)) {
        rows.push({ id: one.thread, people: [], count: 0, draft: false, subject: '' });
      }
      // The page as it stands: its threads, how many mails each holds and who wrote last. While it stays the same,
      // what was read of it is not read again at the next tick (the review of 10 December 2026, P5): only what
      // could not be read yet.
      const sig = `${one.thread ?? ''}|${found.map((row) => `${row.id}:${row.count}:${row.people.at(-1)?.address ?? ''}`).join(',')}`;
      let was = kept?.get(address);
      if (!was || was.sig !== sig) { was = { sig, ok: new Set() }; kept?.set(address, was); }
      const ok = was.ok;
      const fresh = rows.filter((row) => !ok.has(row.id));
      if (fresh.length === 0) continue;
      const threads = await reader.read(fresh);
      read(threads);
      for (const thread of threads) ok.add(thread.id);
      const missed = fresh.filter((row) => !ok.has(row.id));
      // The chase's own thread could not be read: whether they answered in it is not known, and their step waits
      // (the rule since 10 December 2026, R6-3). Another thread of the page that could not be read is left for this
      // pass, and read again at the next: it does not hold the step (the review of 10 December 2026, P5).
      if (missed.some((row) => row.id === one.thread)) unseen.push(address);
      else if (missed.length > 0) log(`[notch] ${missed.length} of the threads looked at before a step of a chase could not be read: left for this pass`);
    } catch (error) {
      // A search or a reading that fails is the mailbox's, not this person's: the page that answers one search
      // answers them all. As a look that did not get through (the review of 9 December 2026). The kind of
      // failure only: what a page said is not written down.
      log(`[notch] the look before a step of a chase failed (${error instanceof Error ? error.name : 'error'})`);
      return false;
    }
  }
  if (unseen.length === 0) return true;
  return { unseen };
}

export function attachMailLayer(inbox: NotchInbox, deps: NotchMailLayerDeps): NotchMailLayer {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line: string) => console.log(line));
  const store = new MailStore(deps.db);
  const turn = new MailTabTurn();
  /** What the looks before chases' steps read, so that a page that did not change is not read again. */
  const chaseLooked: ChaseLookKept = new Map();
  const page = () => { const browser = deps.tab(); return browser ? googlePage(browser) : null; };
  const mailbox = (): Mailbox | null => { const tab = page(); return tab ? browserMailbox(tab, turn, { now }) : null; };

  let calendarKept: { at: number; from: number; to: number; events: MailCalendarEvent[] | null } | null = null;
  const calendar = async (from: number, to: number): Promise<MailCalendarEvent[] | null> => {
    if (calendarKept && now() - calendarKept.at < MAIL_CALENDAR_KEPT_MS && calendarKept.from <= from && calendarKept.to >= to) return calendarKept.events;
    const reached = await firstWay<MailCalendarEvent[]>([
      { name: 'connection', get: async () => (await deps.connectedCalendar?.(from, to)) ?? null },
      { name: 'browser', get: async () => { const tab = page(); return tab ? (await turn.take(() => browserCalendar(tab, from, to)))?.events ?? null : null; } },
    ]);
    for (const way of reached.tried) if (way.why === 'failed') log(`[notch] the calendar could not be read through the ${way.name}: ${way.reason}`);
    calendarKept = { at: now(), from, to, events: reached.value };
    return reached.value;
  };

  let mail: NotchMail | null = null;
  /** Whether Gmail is the site in front: there a reply speaks up as soon as it is prepared, not only on arrival. */
  let inGmail = false;
  /**
   * Whether the first look through the month is over. What it finds is mail that had been lying there, and
   * speaks only in Gmail. A reply prepared after it is to a mail that has just come, and speaks from anywhere.
   */
  let sweptOnce = false;
  /** Whether the owner, in Gmail, was told to wait for a look that was under way: they are owed its result. */
  let owed = false;
  const speak = (): void => {
    void mail?.arrived().then(
      (came) => { owed = came === 'reading'; },
      (error) => log(`[notch] mail on arrival failed: ${error instanceof Error ? error.message : String(error)}`),
    );
  };
  const readListeners: ((threads: MailThread[]) => void)[] = [];
  // Who is on a thread that was read (store.ts, `know`): names and addresses only. Somebody the owner wrote to is
  // known by name; somebody who only wrote in, by address only (the owner, 9 December 2026: a mail that shows
  // "Anna Rossi" beside an address of its own choosing must not make "send Anna the report" go there). Who he
  // wrote to is taken from his Sent alone (`sent`): in a thread that came in, a mail that says it is from him
  // may be forged, so there nobody counts as written to.
  const knowFrom = (threads: readonly MailThread[], owner: MailOwner): void => {
    try { store.know(mailKnownPeople(threads, owner), now()); } catch (error) { log(`[notch] who is on the threads that were read could not be kept: ${error instanceof Error ? error.name : 'error'}`); }
  };
  readListeners.push((threads) => { knowFrom(threads, new Set()); });
  const watch = new MailWatch({
    store,
    think: deps.think,
    reader: async () => {
      const reached = await firstWay<MailReader>([
        { name: 'connection', get: async () => (await deps.connection?.()) ?? null },
        { name: 'browser', get: async () => (await mailbox()?.reader()) ?? null },
      ]);
      for (const way of reached.tried) if (way.why === 'failed') log(`[notch] the mailbox could not be reached through the ${way.name}: ${way.reason}`);
      return reached.value ? { reader: reached.value, through: reached.through } : null;
    },
    calendar,
    files: async (words) => { const tab = page(); return tab ? turn.take(() => browserDriveSearch(tab, words, { most: 4 })) : null; },
    changed: () => { mail?.sync(); if (inGmail) speak(); else if (sweptOnce) mail?.speak(); },
    read: (threads) => { for (const listener of readListeners) listener(threads); },
    sent: knowFrom,
    paused: deps.paused,
    modelReady: deps.modelReady,
    now,
    zone: deps.zone,
    waitMs: deps.waitMs,
    log,
  });
  // The owner is sent to sign in: from then on the mailbox is looked at again soon, and again, until it can be
  // read, and then it is said. (His report of 3 December 2026: he signed in, and the notch went on saying that
  // its browser was not signed in. The next look was minutes away, and then it read the month before it knew.)
  let checking = 0;
  const checkTimers = new Set<ReturnType<typeof setTimeout>>();
  const afterSignIn = (): void => {
    const run = ++checking;
    const moments = deps.signedInChecksMs ?? MAIL_SIGNED_IN_CHECKS_MS;
    const step = (at: number): void => {
      if (run !== checking || at >= moments.length) return;
      const timer = setTimeout(() => {
        checkTimers.delete(timer);
        void (async () => {
          if (run !== checking) return;
          // A look that is under way is the one that is waited for; one that got through says so at once.
          if (watch.reached() !== true) { try { await lookNow('glance'); } catch { /* the next moment tries again */ } }
          if (run !== checking) return;
          if (watch.reached() === true) {
            checking++;
            log('[notch] mail can be read after the owner signed in');
            inbox.remove('mail-unreached');
            inbox.add({
              id: 'mail-connected', subject: 'mail-connected', class: 'rest', speaks: true, once: true,
              title: () => MAIL_CONNECTED,
              play: async (stage) => { await stage.say(MAIL_CONNECTED, 3600, { mark: 'check', src: 'mail' }); return 'settled'; },
            });
            return;
          }
          step(at + 1);
        })();
      }, Math.max(0, moments[at]! - (at > 0 ? moments[at - 1]! : 0)));
      (timer as { unref?: () => void }).unref?.();
      checkTimers.add(timer);
    };
    step(0);
  };
  const signIn = deps.signIn ? async (): Promise<void> => { await deps.signIn!(); afterSignIn(); } : undefined;
  let lookNow: (kind: MailLookKind) => Promise<MailLook> = (kind) => watch.look(kind);
  mail = attachNotchMail(inbox, { store, watch, mailbox, inGmail: () => inGmail, monthRead: () => sweptOnce, calendar, zone: deps.zone, actions: deps.actions, own: deps.own, signIn, now, log });

  const timers: ReturnType<typeof setInterval>[] = [];
  let first: ReturnType<typeof setTimeout> | null = null;
  const said = { through: undefined as string | null | undefined };
  /** Whether the month still has to be gone through: at the start, every six hours, and for as long as a look through it was cut short. */
  let monthDue = true;
  const look = async (kind: MailLookKind) => {
    const result = await watch.look(kind);
    if (kind === 'sweep' && result.through && !result.failed) { sweptOnce = true; monthDue = false; }
    // The owner came to Gmail while this look was under way and was told to wait: now they are told.
    if (owed && inGmail) speak();
    // Said when it changes, not every minute: which way the mail is reached, or that there is none.
    if (result.through !== said.through && !deps.paused?.() && deps.modelReady?.() !== false) {
      said.through = result.through;
      log(result.through ? `[notch] mail is read through the ${result.through}` : '[notch] mail cannot be reached: no connection, and no signed-in browser tab');
    }
    if (result.prepared || result.overtaken) log(`[notch] mail, ${kind}: ${result.read} threads read, ${result.prepared} replies prepared, ${result.overtaken} left`);
    // A look that found no way, or one: said on the notch after two with none (./notch.ts, `reached`). Not a
    // look that was not made (everything stopped, no model), and not one that broke off.
    if (!deps.paused?.() && deps.modelReady?.() !== false && !result.failed) mail?.reached(result.through !== null);
    return result;
  };
  lookNow = look;
  if (!deps.noClock) {
    // The last two days first: a reply to what came lately is ready within a minute. Then the month.
    first = setTimeout(() => { void look('recent').then(() => look('sweep')); }, MAIL_FIRST_LOOK_MS);
    first.unref?.();
    let ticks = 0;
    let tickedAt = now();
    const every = setInterval(() => {
      ticks++;
      // The laptop slept for longer than the short looks reach back: the month is gone through again.
      if (now() - tickedAt > MAIL_RECENT_DAYS * DAY_MS) monthDue = true;
      tickedAt = now();
      if (ticks % Math.round(MAIL_SWEEP_MS / MAIL_GLANCE_MS) === 0) monthDue = true;
      const recent = ticks % Math.round(MAIL_RECENT_MS / MAIL_GLANCE_MS) === 0;
      // A look that is under way is the one that is waited for: asking again while the month is read changes nothing.
      void look(monthDue && !watch.busy() ? 'sweep' : recent ? 'recent' : 'glance');
    }, MAIL_GLANCE_MS);
    every.unref?.();
    timers.push(every);
  }

  return {
    store,
    watch,
    mail,
    arrived: (site) => { inGmail = site === GMAIL; if (inGmail) speak(); else owed = false; },
    sentSince: (since) => store.sentSince(since).map((row) => ({
      at: row.sentAt ?? row.updatedAt,
      text: `Replied to ${mailFirstName(row.who)}: ${row.subject}`,
      small: tokens(row),
    })),
    look,
    ...(signIn ? { signIn } : {}),
    monthDue: () => monthDue,
    async reached() {
      try {
        if (await deps.connection?.()) return true;
        return (await mailbox()?.reader()) != null;
      } catch { return false; }
    },
    calendar,
    standing: {
      onRead: (listener) => { readListeners.push(listener); },
      ...(signIn ? { signIn } : {}),
      owner: () => mailFirstName({ name: watch.name(), address: '' }),
      look: async (from) => {
        const top = await look('glance');
        if (top.failed) return false;
        return lookForAnswers(mailbox(), from ?? [], now, (threads) => { for (const listener of readListeners) listener(threads); }, log, chaseLooked);
      },
      async find(who) {
        const box = mailbox();
        const reader = await box?.reader();
        if (!box || !reader) throw new Error('the mailbox cannot be reached');
        const owner = (await reader.owner()).toLowerCase();
        const asked = who.trim().toLowerCase();
        const byAddress = asked.includes('@');
        // The newest thread with them, written by either side: a nudge goes where the talk already is.
        const rows = await box.search(byAddress ? `{from:${asked} to:${asked}} newer_than:90d` : `{from:(${asked}) to:(${asked})} newer_than:90d`, 1);
        for (const row of rows) {
          const them = row.people.find((person) => person.address && person.address !== owner
            && (byAddress ? person.address === asked : mailNamed(person, asked)));
          if (them) return { name: them.name || nameOfAddress(them.address), address: them.address, thread: { id: row.id, subject: row.subject } };
        }
        // An address nobody has written from yet can still be written to. A name with no mail behind it cannot.
        return byAddress ? { name: nameOfAddress(asked), address: asked, thread: null } : null;
      },
      async send(plan) {
        const box = mailbox();
        if (!box) return { ok: false, why: 'the mailbox cannot be reached', pressed: false };
        return sendNudge(box, plan, now, log);
      },
      async went(plan, since) {
        const box = mailbox();
        if (!box) return null;
        // In its thread when it had one, and in Sent too: a nudge the thread would not take went as a mail of its own.
        const inThread = plan.thread ? await box.went({ to: plan.address, thread: plan.thread, subject: plan.subject, text: plan.text }, since) : false;
        if (inThread === true) return true;
        const inSent = await box.went({ to: plan.address, thread: null, subject: plan.subject, text: plan.text }, since);
        return inSent === true ? true : inThread === null || inSent === null ? null : false;
      },
    },
    stop: () => { if (first) clearTimeout(first); for (const timer of timers) clearInterval(timer); checking++; for (const timer of checkTimers) clearTimeout(timer); checkTimers.clear(); },
  };
}

/**
 * Mail (pass 7) as a feature of the notch (./feature.ts): Jarvis looks at the mailbox by itself, prepares a
 * reply where a person is waiting, and puts it on the notch. Its words are the prepared replies' own. Absent on
 * a brain that was not given the mailbox.
 */
export function notchMailFeature(given: (Omit<NotchMailLayerDeps, 'paused' | 'log' | 'actions'> & { actions?: NotchActions | null }) | undefined): NotchFeatureDef<'mail'> {
  return {
    id: 'mail',
    make(ctx) {
      if (!given) return null;
      // With a draft open the notch's own commands come first (owner decision B14): the table is asked when the
      // words come, as it stands then.
      const api = attachMailLayer(ctx.inbox, { ...given, paused: () => ctx.paused(), log: ctx.log, own: (text, how) => notchOwnFirst(ctx.all.intents(), text, how) });
      return { api, intents: () => api.mail.intents(), stop: () => api.stop() };
    },
  };
}
