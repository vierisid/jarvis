/**
 * Gmail, read in Jarvis's own browser.
 *
 * Two things are read. The list of threads a search gives, a page at a time,
 * from the list Gmail shows (page/list.js). And a thread in full, from the
 * page Gmail makes for printing it (page/threads.js): every message, who
 * wrote it, to whom, when, and its text, in a build that has changed far
 * less over the years than the mailbox's own.
 *
 * The scripts that touch the page live in ./page. This file is what stays
 * the same whatever Gmail's page looks like: going from page to page, asking
 * for threads a few at a time, and turning what the scripts answer into
 * threads (./thread.ts). Whatever the page says is checked here before it is
 * believed: a thread whose dates or people could not be read is left out and
 * counted, never guessed at.
 */
import { mailPerson, type MailMessage, type MailPerson, type MailThread } from './thread.ts';

/** Runs one of the page scripts in Gmail and gives back its answer. */
export interface GmailPage { run<T>(name: string, args?: unknown): Promise<T> }

/** One row of Gmail's list, as page/list.js answers it. */
export interface GmailRow {
  /** The thread's id: sixteen hex digits. */
  id: string;
  /** Who is shown as taking part, in Gmail's order: oldest first. */
  people: { name: string; address: string }[];
  /** How many messages Gmail says it has. */
  count: number;
  /** The owner has a draft in it. */
  draft: boolean;
  subject: string;
}

export interface GmailListed {
  /** False when the list never showed for the place asked for. */
  there: boolean;
  rows: GmailRow[];
}

/** A thread as page/threads.js answers it. */
export interface GmailRawThread {
  id: string;
  /** Why it could not be read, when it could not. */
  failed?: string;
  subject: string;
  messages: { from: string; to: string; cc: string; at: number | null; text: string; files?: unknown }[];
}

const THREAD_ID = /^[0-9a-f]{16}$/;
/** Gmail shows at most this many threads to a page, whatever the setting. */
export const GMAIL_PAGE_MOST = 100;

/** The place in Gmail that shows a search, and its further pages. */
export function gmailSearchPlace(query: string, page = 1): string {
  return `#search/${encodeURIComponent(query)}${page > 1 ? `/p${page}` : ''}`;
}

function rowOf(raw: unknown): GmailRow | null {
  const row = raw as Partial<GmailRow> | null;
  if (!row || typeof row.id !== 'string' || !THREAD_ID.test(row.id) || !Array.isArray(row.people)) return null;
  return {
    id: row.id,
    people: row.people.filter((who) => who && typeof who.address === 'string' && who.address.includes('@'))
      .map((who) => mailPerson(typeof who.name === 'string' ? who.name : '', who.address)),
    count: typeof row.count === 'number' && row.count >= 1 ? Math.floor(row.count) : 1,
    draft: row.draft === true,
    subject: typeof row.subject === 'string' ? row.subject : '',
  };
}

/**
 * Every thread a search gives, by going through its pages. It stops at a
 * page that is short of a full one, empty, or the same as the one before
 * (Gmail shows the last page again when asked for one past it).
 */
export async function gmailSearch(page: GmailPage, query: string, options: {
  pages?: number;
  each?: (page: number, rows: number) => void;
  /**
   * Wraps the showing and the reading of one page of the list, which belong
   * together: a browser that others use too must not be taken elsewhere
   * between the two.
   */
  step?: <T>(work: () => Promise<T>) => Promise<T>;
} = {}): Promise<GmailRow[]> {
  const found = new Map<string, GmailRow>();
  const step = options.step ?? (<T>(work: () => Promise<T>) => work());
  let full = 0;
  let before = '';
  for (let at = 1; at <= (options.pages ?? 60); at++) {
    const place = gmailSearchPlace(query, at);
    const not = before;
    const listed = await step(async () => {
      await page.run('go', { place });
      return page.run<GmailListed>('list', { place, not });
    });
    if (!listed.there) {
      // The first page not showing is a failure. A later one is the end of the list.
      if (at === 1) throw new Error('Gmail did not show the list for that search');
      break;
    }
    const rows = listed.rows.map(rowOf).filter((row): row is GmailRow => !!row);
    options.each?.(at, rows.length);
    const first = rows[0]?.id ?? '';
    if (rows.length === 0 || first === before) break;
    before = first;
    let fresh = 0;
    for (const row of rows) {
      if (!found.has(row.id)) fresh++;
      found.set(row.id, row);
    }
    full = Math.max(full, rows.length);
    if (fresh === 0 || rows.length < full) break;
  }
  return [...found.values()];
}

const ADDRESS = /(?:"((?:[^"\\]|\\.)*)"|([^<>,;"]*?))\s*<([^<>\s]+@[^<>\s]+)>|([^\s<>,;"]+@[^\s<>,;"]+)/g;

/** The people in a line like `Leo Bianchi <leo@x>, "Conti, Anna" <anna@y>, nora@z`. */
export function gmailPeople(line: string): MailPerson[] {
  const people: MailPerson[] = [];
  const seen = new Set<string>();
  for (const match of line.matchAll(ADDRESS)) {
    const who = mailPerson((match[1] ?? match[2] ?? '').replace(/\\(.)/g, '$1'), match[3] ?? match[4] ?? '');
    if (seen.has(who.address)) continue;
    seen.add(who.address);
    people.push(who);
  }
  return people;
}

/**
 * Who a message is from, out of the From line of the print view: the address in the angle brackets that end it,
 * which is the real one. A name shown before it is the sender's to choose, and may itself hold "<someone@x>": the
 * first address in the line would be that one (the review of 10 December 2026). A line that does not end in an
 * address, and holds more than one, gives nobody.
 */
export function gmailSender(line: string): MailPerson | undefined {
  const text = line.trim();
  const end = /<([^<>\s]+@[^<>\s]+)>$/.exec(text);
  if (end) return mailPerson(text.slice(0, end.index).replace(/<[^<>]*>/g, ' ').replace(/\\(.)/g, '$1').replace(/\s+/g, ' '), end[1]!);
  const people = gmailPeople(text);
  return people.length === 1 ? people[0] : undefined;
}

/** Where the quoted history under a reply begins, in the ways mail programs write it. */
const QUOTED = [
  /^[ \t]*On .{6,200}wrote:[ \t]*$/m,
  /^[ \t]*On .{6,120}\n.{0,120}wrote:[ \t]*$/m,
  /^[ \t]*Il (?:giorno )?.{6,200}ha scritto:[ \t]*$/m,
  /^[ \t]*Le .{6,200}a écrit\s*:[ \t]*$/m,
  /^[ \t]*Am .{6,200}schrieb.{0,80}:[ \t]*$/m,
  /^[ \t]*El .{6,200}escribió:[ \t]*$/m,
  /^[ \t]*-{2,} ?(?:Original Message|Messaggio originale|Ursprüngliche Nachricht|Message d'origine) ?-{2,}[ \t]*$/im,
  /^[ \t]*(?:From|Da|Von|De):[ \t].{1,200}\n[ \t]*(?:Sent|Inviato|Gesendet|Envoyé|Date|Data):[ \t]/m,
  /^_{20,}[ \t]*$/m,
];

/**
 * A message without the history quoted under it. A reply carries every
 * earlier message again; the thread already has them, and a model reading
 * the same text five times reads it worse.
 */
export function gmailOwnText(text: string): string {
  let cut = text.replace(/\r\n?/g, '\n');
  for (const mark of QUOTED) {
    const at = cut.search(mark);
    // Never down to nothing: a message that begins with such a line keeps its text.
    if (at > 0 && cut.slice(0, at).trim()) cut = cut.slice(0, at);
  }
  // Lines quoted with ">" at the very end are history too.
  const lines = cut.split('\n');
  while (lines.length > 1 && /^\s*(?:>.*)?$/.test(lines.at(-1)!)) lines.pop();
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The longest address of a link that is shown whole. A longer one is shown as its site and the start of its path. */
export const GMAIL_LINK_MAX = 200;
const LINK = /[ \t]?\u27E6(https?:\/\/[^\s\u27E7]*)\u27E7/g;

/**
 * The links of a message, as the model reads them. The page leaves each
 * link's address beside its words, between marks; here it becomes
 * "book a time here <https://cal.example/leo>".
 *
 * Without this a link is only its words, and a reply asks for the very thing
 * the message gave: seen in the study on 15 November 2026, where drafts asked
 * for a calendar link that was in the mail, behind the word "here".
 */
export function gmailLinks(text: string): string {
  return text.replace(LINK, (_whole, raw: string, at: number, all: string) => {
    let url: URL;
    try {
      url = new URL(raw);
      // Google's own stop in front of a link: the link is what it leads to.
      if (url.hostname === 'www.google.com' && url.pathname === '/url') url = new URL(url.searchParams.get('q') ?? url.searchParams.get('url') ?? '');
    } catch {
      return '';
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    // Words that already show where the link goes are the link: it is not said twice.
    const word = (all.slice(Math.max(0, at - 400), at).split('\n').at(-1) ?? '').trim().split(/\s+/).at(-1) ?? '';
    if (word.toLowerCase().includes(url.hostname.replace(/^www\./, '').toLowerCase())) return '';
    const shown = url.href.length <= GMAIL_LINK_MAX ? url.href : `${url.origin}${url.pathname.slice(0, 80)}...`;
    return ` <${shown}>`;
  });
}

/** The names of the files that came with a message, as the page gave them, checked. */
function gmailFiles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((name) => (typeof name === 'string' && name.trim() ? [name.replace(/\s+/g, ' ').trim().slice(0, 120)] : [])).slice(0, 12);
}

/** A thread from what the page answered, or the reason it cannot be trusted. */
export function gmailThread(raw: GmailRawThread, row?: Pick<GmailRow, 'draft' | 'subject'>): MailThread | { failed: string } {
  if (raw.failed) return { failed: raw.failed };
  if (!THREAD_ID.test(raw.id)) return { failed: 'no thread id' };
  if (!Array.isArray(raw.messages) || raw.messages.length === 0) return { failed: 'no messages' };
  const messages: MailMessage[] = [];
  for (const message of raw.messages) {
    const from = gmailSender(String(message.from ?? ''));
    if (!from) return { failed: 'a message with no sender' };
    if (typeof message.at !== 'number' || !Number.isFinite(message.at) || message.at < Date.UTC(2004, 3, 1)) return { failed: 'a message with no date' };
    messages.push({
      from,
      to: gmailPeople(String(message.to ?? '')),
      cc: gmailPeople(String(message.cc ?? '')),
      at: message.at,
      text: gmailOwnText(gmailLinks(String(message.text ?? ''))),
      ...(gmailFiles(message.files).length ? { files: gmailFiles(message.files) } : {}),
    });
  }
  // Gmail prints them oldest first. If that is ever not so, order is not guessed at.
  for (let at = 1; at < messages.length; at++) {
    if (messages[at]!.at < messages[at - 1]!.at - 60_000) return { failed: 'messages out of order' };
  }
  return { id: raw.id, subject: (raw.subject || row?.subject || '').trim(), messages, ...(row?.draft ? { draft: true } : {}) };
}

/**
 * Failures that say nothing about the thread: Gmail was asked too much or
 * too fast and answered with a page that has no mail in it, or not at all.
 * Seen on 14 November 2026: after some 450 threads read as fast as they
 * would come, Gmail answered 200 with an empty print page for most of the
 * next thousand, and the same threads read without fault minutes later.
 */
const PASSING = /^(?:no messages in the print page|could not be fetched|the page did not answer|not in the answer|not a page|status (?:429|5\d\d))$/;

/**
 * Whether a thread failed for a reason of its own, in a print page that was really received: no sender, no date,
 * no messages, no thread id, out of order. Asked again it fails again. Anything else (a page that did not come, a
 * page sent elsewhere because the session ran out, any status but 200) says something of the mailbox, not of the
 * thread (the review of 10 December 2026).
 */
const UNREADABLE = /^(?:a message with no sender|a message with no date|no messages|no thread id|messages out of order)$/;
export const gmailUnreadable = (why: string): boolean => UNREADABLE.test(why);

/** How long to leave Gmail alone before asking again for what it did not give, round by round. */
export const GMAIL_RETRY_PAUSES_MS = [20_000, 60_000, 120_000];

/**
 * Threads in full, asked for a few at a time: each one is a page Gmail has
 * to make, and one answer has to come back within the desktop app's patience.
 * What Gmail did not give because it was asked too fast is asked for again,
 * after a pause, and a thread is counted as not read only when that is over.
 */
export async function gmailThreads(
  page: GmailPage,
  rows: Pick<GmailRow, 'id' | 'draft' | 'subject'>[],
  options: {
    batch?: number;
    each?: (done: number, of: number) => void;
    /** Threads as they are read, a batch at a time: so that a long reading can be kept as it goes. */
    got?: (threads: MailThread[]) => void | Promise<void>;
    pauses?: number[];
    /** Asked before each pause, with its length: false, and what is still missing stays missing. */
    go?: (pauseMs: number) => boolean;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<{ threads: MailThread[]; failed: Record<string, number> }> {
  const threads: MailThread[] = [];
  const batch = Math.max(1, options.batch ?? 6);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let done = 0;

  /** One pass over some rows. Gives back the ones that failed, with why. */
  const pass = async (wanted: typeof rows, count: boolean): Promise<Map<string, string>> => {
    const failed = new Map<string, string>();
    for (let at = 0; at < wanted.length; at += batch) {
      const asked = wanted.slice(at, at + batch);
      let answered: GmailRawThread[];
      try {
        answered = await page.run<GmailRawThread[]>('threads', { ids: asked.map((row) => row.id) });
      } catch {
        // One bad batch is not the end of the reading.
        answered = asked.map((row) => ({ id: row.id, failed: 'the page did not answer', subject: '', messages: [] }));
      }
      const read: MailThread[] = [];
      for (const row of asked) {
        const raw = Array.isArray(answered) ? answered.find((entry) => entry && entry.id === row.id) : undefined;
        const thread = raw ? gmailThread(raw, row) : { failed: 'not in the answer' };
        if ('failed' in thread) failed.set(row.id, thread.failed);
        else read.push(thread);
      }
      threads.push(...read);
      if (read.length) await options.got?.(read);
      if (count) { done = Math.min(at + batch, wanted.length); options.each?.(done, rows.length); }
    }
    return failed;
  };

  let failed = await pass(rows, true);
  for (const pause of options.pauses ?? GMAIL_RETRY_PAUSES_MS) {
    const again = rows.filter((row) => PASSING.test(failed.get(row.id) ?? ''));
    if (again.length === 0) break;
    if (options.go && !options.go(pause)) break;
    await sleep(pause);
    const still = await pass(again, false);
    for (const row of again) {
      const why = still.get(row.id);
      if (why) failed.set(row.id, why); else failed.delete(row.id);
    }
    options.each?.(rows.length - failed.size, rows.length);
  }
  const counted: Record<string, number> = {};
  for (const why of failed.values()) counted[why] = (counted[why] ?? 0) + 1;
  return { threads, failed: counted };
}
