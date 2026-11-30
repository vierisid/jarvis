/**
 * Your organisation: the people whose Jarvises may talk to each other.
 *
 * The prototype (v15, "Your organisation"): Home has a row for it; a sheet
 * lists who is in it; "Tell Leo the review moved" goes to his notch and
 * "Leo saw it." comes back; "Ask Leo: Thursday or Friday?" reaches him as a
 * line he answers with one key. This file is those scenes on the real thing.
 *
 * What carries the words is the collab engine behind src/peers/link.ts. Two
 * machines are joined by a code that one reads to the other, and each then
 * names the other. So an organisation here is: a name the first of them
 * gave it, and the people this machine was joined with. There is no list
 * kept anywhere else, no admin and no invitation by mail yet.
 *
 * The rules (docs/peers/README.md states them with their numbers):
 *
 *   - Saying is approval. "Tell Leo ..." goes with a window to take it back
 *     and no question. Nothing is sent that the person did not say, except
 *     three small notes: "seen" when they pressed ok on a message, the pick
 *     when they answered a question, and the organisation's name when
 *     somebody joined. What they said about the reader is turned to the
 *     reader ("tell Leo I love him" reaches Leo as "I love you"), and the
 *     line shows the words as they will go before they do (./people-read.ts).
 *   - Any way of saying it. The fixed words below are tried first and need
 *     no model. A sentence they do not fit, and that names somebody here, is
 *     read by the model, and what it is read as is done by the same code
 *     as the fixed words: never anything of the model's own.
 *   - What another person wrote is shown, word for word, and nothing else is
 *     done with it. No model reads it and nothing runs on it.
 *   - A decision of the engine (sign in here? connect with this device?) is
 *     put on the notch as one line, and only the key pressed there answers it.
 *     One exception: whoever makes an organisation is signed in at the server
 *     their own machine runs without that line. Making it was the yes.
 *   - A pairing code is shown and typed on the notch. It is in no log, no
 *     list of what was asked, and no model sees it.
 *   - Not now is never no: a message or a question that was left alone waits
 *     in the count. One that was answered is never shown again.
 *
 * GETTING IN (src/peers/setup.ts, given as `setup`). Whoever makes an
 * organisation hosts it: "Make an organisation" starts its server on this
 * machine, and a row in Home turns it off and on. Whoever is invited gets
 * three things from the host (the address, a name, a password, shown once on
 * the host's notch) and "Join an organisation" takes the engine from that
 * address. Without `setup` the engine is one that was named by hand, at a
 * server somebody else runs, and none of that is offered.
 *
 * A REQUEST is the other thing that crosses: "Ask Leo's Pillow what changed
 * in the last deck." It is asked of the other person's Jarvis, not of the
 * person, and three things hold for it on the side that is asked:
 *
 *   - Nothing is done before the person there said yes. Their line is the
 *     engine's own question, and the request is opened only when that line
 *     is about to be shown, so that the yes is given to what is on the notch.
 *   - What is found is shown before it goes: "Send only that?". Only a yes
 *     sends it, and it sends exactly what was shown.
 *   - The work is reading and looking. Whatever would change the machine or
 *     reach somebody stops for an approval of its own (src/daemon/notch-peers.ts).
 */
import { notchAskedHow, notchSentOutcome, type NotchActionAsked, type NotchActionHow, type NotchActionKind, type NotchActions } from './actions.ts';
import type { NotchInbox } from './inbox.ts';
import type { NotchFeatureDef } from './feature.ts';
import { attachNotchPeopleFiles, isFileNote } from './people-files.ts';
import type { PeerFileFound } from './people-files.ts';
import { attachNotchPeopleTime, isTimeNote, peerTimeMinutes } from './people-time.ts';
import { attachNotchPeopleJobs, isJobNote } from './people-jobs.ts';
import { NOTCH_PEOPLE_READ_MS, WORD_NAMES, peopleIndirect, peopleNamed, peopleOtherSurname, peopleReadMessages, peopleReadParse, peopleStranger } from './people-read.ts';
import type { PeopleReading } from './people-read.ts';
import type { NotchJobChases, NotchPeopleJobs } from './people-jobs.ts';
import { chaseWhat } from './standing.ts';
import type { MailCalendarEvent } from './mail/proposer.ts';
import { NOTCH_NAME } from './name.ts';
import type { NotchBlock, NotchPart } from './protocol.ts';
import type { NotchLineExtras, NotchStage } from './stage.ts';
import { playDecidable, playSend } from './decide.ts';
import { NotchStageEnded } from './stage.ts';
import { peerLoginName } from '../peers/host.ts';
import { ENGINE_TARGET_SAID, peerServerAddress } from '../peers/install.ts';
import { PEER_READ_MS, engineErrorCode } from '../peers/link.ts';
import type { PeerDecision, PeerItem, PeerLink, PeerPerson, PeerRequest, PeerSent } from '../peers/link.ts';
import { PEER_AGENT_SENTENCE_MAX, PEER_FILE_WHAT_MAX, PEER_LOOK_APP_MAX, PEER_LOOK_WHAT_MAX, PEER_OPTIONS_MAX, PEER_OPTION_MAX, PEER_ORG_MAX, peerNoteRead, peerNoteText, peerPlain } from '../peers/notes.ts';
import type { PeerNote } from '../peers/notes.ts';
import type { PeerSetupLike, SetupHosted, SetupJoined, SetupStep } from '../peers/setup.ts';
import type { PeerRequestRow, PeerStore, PeerSentRow } from '../peers/store.ts';
import { readAs, routeByIntents, type NotchIntent } from './intents.ts';
import { NOTCH_NOT_CAUGHT } from './asks.ts';

const em = (text: string): NotchPart => ({ em: text });
const cap = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** The window in which something that is going to another person can be taken back. */
export const NOTCH_PEOPLE_FUSE_MS = 3000;
/** The longest name a person is given here. */
export const NOTCH_PEOPLE_NAME_MAX = 40;
/**
 * The most of a message that is said on one line. A longer one is opened to
 * be read: the notch shows about three lines of a sentence and fades the rest,
 * so anything that must be read whole and is longer than this goes on a sheet.
 */
export const NOTCH_PEOPLE_LINE_MAX = 140;
/** The most of the person's own words that the line shows while they go out. All of them go; the line has three lines. */
export const NOTCH_PEOPLE_GOING_MAX = 110;
/**
 * One word or one question for several people ("tell Leo and Anna I'm late"): how many it goes to at once,
 * and how long their names may be together. The line that burns before it goes names every one of them, and
 * a line fades after about three rows: more names than these would leave somebody out of sight. With many
 * names the words begin shorter, and never shorter than `NOTCH_PEOPLE_GOING_MIN`.
 */
export const NOTCH_PEOPLE_SAY_TO_MAX = 6;
/** The most letters a role may have ("customer success"). */
export const NOTCH_PEOPLE_ROLE_MAX = 30;
export const NOTCH_PEOPLE_NAMES_MAX = 100;
export const NOTCH_PEOPLE_GOING_MIN = 40;
/** The most of a message that is taken in at all. */
export const NOTCH_PEOPLE_TEXT_MAX = 2000;
/** The most that is sent as one message from the notch. */
export const NOTCH_PEOPLE_SAY_MAX = 600;
/** How long a question is out before its asker is told that no answer came. */
export const NOTCH_PEOPLE_ASK_WAIT_MS = 10 * 60_000;
/** How often what arrived is looked for when nothing announced it. */
export const NOTCH_PEOPLE_TICK_MS = 30_000;
/** How long signing in, and waiting for a code to be used, may take: a little more than the engine gives each. */
export const NOTCH_PEOPLE_SIGN_IN_MS = 6 * 60_000;
export const NOTCH_PEOPLE_CODE_MS = 12 * 60_000;
/** How long the engine has to come back with its first question before the notch stops waiting on it. */
export const NOTCH_PEOPLE_ENGINE_WAIT_MS = 20_000;
/** The most of a request that can be read here. A longer one cannot be said yes to on the notch. */
export const NOTCH_PEOPLE_REQUEST_MAX = 2000;
/** The most of an answer that is shown before it goes, and so the most that goes. */
export const NOTCH_PEOPLE_ANSWER_MAX = 4000;
/** How often an answer is looked for while a request is out. */
export const NOTCH_PEOPLE_FOLLOW_MS = 5000;
/**
 * How long a step of something that is done for somebody else stands on the
 * notch before it is taken. Esc in that time stops the whole of it.
 */
export const NOTCH_PEOPLE_STEP_MS = 5000;

/**
 * How somebody's requests are taken on this laptop. `asks`: the owner is
 * asked every time, and sees what goes. `answers`: a thing to find out is
 * answered without asking, and the owner is told after. `shows`: it is
 * begun without asking, and the owner sees the answer before it goes.
 * `never`: nothing of theirs is taken up. Only the first two are set here.
 */
export type NotchPeopleRule = 'asks' | 'answers' | 'shows' | 'never';
export const NOTCH_PEOPLE_RULE_WORDS: Record<NotchPeopleRule, string> = {
  asks: 'Asks you every time', answers: 'Gets answers without asking', shows: 'Starts without asking, and you see the answer first', never: 'Is never answered',
};
/** How long somebody is taken to be on a call after their Pillow said so, when it never says that it is over. */
export const NOTCH_PEOPLE_BUSY_MS = 3 * 3_600_000;
/** How long the engine has to say what its rule for somebody is, when a request of theirs arrives. After that the request is put to the owner. */
export const NOTCH_PEOPLE_RULE_WAIT_MS = 1500;
/** After how many requests in a row that were sent what was found the owner is offered to let that person have answers without asking. */
export const NOTCH_PEOPLE_TRUST_AFTER = 5;

/** One step of a thing that is done for somebody, as it is shown before it is taken (src/daemon/notch-peers.ts). */
export interface NotchPeopleStep {
  /** Which step it is, from one. */
  n: number;
  /** What will be done, in one line, whole. */
  say: string;
  /** The exact action, line by line. */
  exact: string[];
  /** `line`: read on one line, and taken when its time is up. `sheet`: read on a sheet, and taken on a yes. `never`: not taken. */
  way: 'line' | 'sheet' | 'never';
  why?: string;
}

/** Why a step is not taken for somebody else, as it is said. */
const NOTCH_PEOPLE_NEVER: Record<string, string> = {
  deletes: "That would delete something. I do not delete on somebody else's word.",
  pays: "That would pay for something. I do not pay on somebody else's word.",
  sends: "That would send something to somebody. I do not send on somebody else's word.",
  installs: "That would install or remove software. I do not do that on somebody else's word.",
  settings: "That would change a setting. I do not do that on somebody else's word.",
  machinery: "That would touch what keeps your organisation: its keys and its rules. I do not do that on somebody else's word.",
  unreadable: 'I cannot show that step whole here, so I do not take it.',
  too_many: 'That is more steps than I take for somebody else.',
};

export interface NotchPeopleDeps {
  inbox: NotchInbox;
  link: PeerLink;
  store: PeerStore;
  /** Where what is sent to somebody is written down, with what came of it (./actions.ts). */
  actions?: NotchActions | null;
  /** Opens a page in the person's own browser, on the machine the answer came from. False when it could not. */
  openPage(sidecarId: string | null, url: string): Promise<boolean>;
  /**
   * Does a request the person said yes to, and gives its answer as text
   * (src/daemon/notch-peers.ts). `from` is the owner's name for who asked.
   * Without it nothing can be done here, and a request that was said yes to
   * ends with a no.
   */
  work?: (request: {
    from: string;
    words: string;
    /**
     * Set for a request that asks for something to be done (peerAsksToDo),
     * after a yes that was a yes to that. Every step that changes anything
     * is put to the owner through `step` before it is taken, and `signal`
     * is their stop.
     */
    act?: { signal: AbortSignal; step(step: NotchPeopleStep): Promise<'go' | 'stop'> };
  }) => Promise<{ ok: true; answer: string } | { ok: false }>;
  /** Whether the owner is on a call now (./around.ts): what arrives is then held, and whoever sent it is told so. */
  onCall?: () => boolean;
  /**
   * The owner's chases (./standing.ts), for handing one to somebody and for
   * taking one over (./people-jobs.ts). Without it no job changes hands.
   */
  chases?: () => NotchJobChases | null;
  /**
   * The owner's agents (./agents.ts): which there are, to send one to
   * somebody, and the making of one that somebody sent and the owner took
   * on. Without it no agent is sent, and one that is offered cannot be taken.
   */
  agents?: { list(): { name: string; sentence: string }[]; take(sentence: string): boolean };
  /**
   * What the owner last circled on the screen and the notch still holds
   * (./put.ts), or null. For "send this to Leo".
   */
  look?: () => { what: string; rows: string[][]; app: string } | null;
  /** Getting in: the engine put in place, and the server for whoever makes an organisation (src/peers/setup.ts). */
  setup?: PeerSetupLike;
  /**
   * A time that is free for two people (./people-time.ts): how the owner's
   * calendar is read. Without it no time is looked for, and a comparing
   * from somebody else is answered with "no calendar here".
   */
  time?: { calendar(from: number, to: number): Promise<MailCalendarEvent[] | null>; zone?: string; waitMs?: number };
  /**
   * Files between Pillows (./people-files.ts): a folder of the brain's own
   * to keep one in while it crosses, and how one that arrived is put where
   * the person finds it. Without it no file is offered and none is taken.
   */
  files?: {
    dir: string;
    save(name: string, bytes: Uint8Array): Promise<{ place: string; name: string } | null>;
    /** Hands a file that arrived to the notch, to be held like a dropped one. True when it was taken. */
    arrived?: (file: { name: string; bytes: Uint8Array; from: string; place: string | null }) => boolean;
    /** Looks on this laptop for the files that fit some words. Null when it cannot look. */
    find?: (words: string) => Promise<PeerFileFound[] | null>;
    /** Takes one of them from its folder. */
    open?: (place: PeerFileFound['place'], name: string, dir: string) => Promise<Uint8Array | null>;
    /** One bounded question to the model: which of the files is meant. */
    think?: (messages: { role: 'system' | 'user'; content: string }[], signal?: AbortSignal) => Promise<string>;
    /** The line that is remembered about a file the owner once had read. */
    known?: (place: PeerFileFound['place'], name: string) => string | null;
    paceMs?: number; retryMs?: number;
  };
  /**
   * One bounded question to the model: what a sentence that names somebody
   * here means, and how its words read when they are said to that person
   * (./people-read.ts). Without it only the fixed words are understood, and
   * what is told goes word for word.
   */
  think?: (messages: { role: 'system' | 'user'; content: string }[], signal?: AbortSignal) => Promise<string>;
  /** How long that question may take. For tests; NOTCH_PEOPLE_READ_MS otherwise. */
  readMs?: number;
  log?: (line: string) => void;
  now?: () => number;
  /** How long the engine has to come back with its first question. For tests; NOTCH_PEOPLE_ENGINE_WAIT_MS otherwise. */
  engineWaitMs?: number;
  /** How long a step of a thing that is done stands before it is taken. For tests; NOTCH_PEOPLE_STEP_MS otherwise. */
  stepMs?: number;
  /** How long the engine has to say what its rule for a person is before a request of theirs is put to the owner. For tests; NOTCH_PEOPLE_RULE_WAIT_MS otherwise. */
  ruleWaitMs?: number;
  /** For tests: no timer of its own. `tick` is then called by hand. */
  noClock?: boolean;
}

export interface NotchPeople {
  /**
   * The names of whoever has a role, by the word said for it ("support"): for a watch on somebody's mail
   * (./standing.ts, "get the reply from support"). Empty when nobody has it.
   */
  roleNames(word: string): string[];
  /** Home's row. Null while there is nothing to say about an organisation. */
  row(): NotchBlock | null;
  /** Home's rows: that one, and the server's when this machine runs it. */
  rows(): NotchBlock[];
  /** The organisation's sheet. Comes back when it is closed. */
  open(stage: NotchStage): Promise<void>;
  /** The server's row in Home: stops it when it is on, starts it when it is off. */
  server(stage: NotchStage): Promise<void>;
  /** Words the notch acts on itself: "tell Leo ...", "ask Leo ...", "show my organisation". */
  route(text: string): { did: string; run(): void } | null;
  /** Its words, as intents of the one table (./intents.ts). `route` is the first of them that takes a sentence. */
  intents(): readonly NotchIntent[];
  /**
   * Words for somebody here that none of the fixed words fit ("can you get
   * me the logo from Leo"): read by the model, and then done as the fixed
   * words are. Null at once when the sentence names nobody here or there is
   * no model to ask; a promise of null when it is for nobody after all.
   */
  read(text: string): Promise<{ did: string; run(): void } | null> | null;
  /**
   * The same, for the one reading of a sentence the fixed words missed (./intent-read.ts), which asks about
   * the people and about everything else the sentence could be in one question, so that no sentence is read
   * by two models in a row. Gives the people the sentence names, for the question, and what the model's
   * answer comes to: the parse, the checks and the doing are the ones `read` has. Null at once when the
   * sentence names nobody here, names somebody beside them who is not here, or is an entry for the owner's
   * own calendar: then it is no word for anybody, whatever is read out of it. `id`: the intent of the table
   * that the reading is.
   */
  reads(text: string): { names: string[]; take(raw: string): { id: string; did: string; run(): void } | null } | null;
  /** The people by name, for reading back a name that was heard and is close to one of theirs. */
  names(): { name: string }[];
  /** Who a file can be sent to: nobody while files are not set up, or while nothing can go out. */
  fileTargets(): { id: string; name: string }[];
  /** Offers a file to one of them. False when that person is not there. */
  sendFile(to: string, file: { name: string; bytes: Uint8Array }): boolean;
  /** Every piece of every file that is crossing has gone. For tests. */
  filesIdle(): Promise<void>;
  /** Takes in what arrived. */
  look(): Promise<void>;
  /** Looks, and tells the person of a question that got no answer. */
  tick(): Promise<void>;
  stop(): void;
}

/** The beginning of a text, with a mark that it goes on, for a line that has no room for all of it. */
const beginning = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A name as it is kept: letters, digits, spaces and a few marks, nothing that could be taken for words to act on. */
export function peopleName(text: string): string {
  return peerPlain(text, NOTCH_PEOPLE_NAME_MAX).replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim();
}

/**
 * The answers a question carries, read off its words by rule.
 *
 *   "the review on Thursday or Friday?"     Thursday, Friday, Neither
 *   "this week or next week?"               This week, Next week, Neither
 *   "is the deck ready?"                    Yes, No
 *
 * Around the last "or", as many words are taken on its left as stand on its
 * right. A right side longer than four words is not a pair of answers: the
 * question is then one to say yes or no to.
 */
export function peopleOptions(question: string): string[] {
  const plain = question.replace(/[?.!\s]+$/, '');
  const at = plain.toLowerCase().lastIndexOf(' or ');
  if (at > 0) {
    const right = plain.slice(at + 4).trim().split(/\s+/).filter(Boolean);
    const before = plain.slice(0, at).trim().split(/\s+/).filter(Boolean);
    if (right.length >= 1 && right.length <= 4 && before.length >= right.length) {
      const left = before.slice(-right.length).join(' ').replace(/^[,;:]+|[,;:]+$/g, '');
      const options = [left, right.join(' ')].map((one) => cap(peerPlain(one, PEER_OPTION_MAX)));
      if (options.every(Boolean) && options[0]!.toLowerCase() !== options[1]!.toLowerCase()) return [...options, 'Neither'];
    }
  }
  return ['Yes', 'No'];
}

interface Addressed { person: PeerPerson; verb: string; words: string }

/** What their machine is called when something is asked of it. */
const MACHINE = '(?:jarvis|pillow|laptop|computer|machine|mac|pc)';

/** Text for a sheet: line by line, each made readable, cut to `max` in all. */
/** How a request begins when it asks for something to be found out, not done. */
const PEER_KNOW = /^(?:what|which|who|whom|whose|when|where|why|how|is|are|was|were|am|do|does|did|has|have|had|can|could|will|would|should|may|might|whether|if|tell|say|find|look|check|see|verify|confirm|summari[sz]e|sum|list|show|give|get|fetch|read|count|compare|explain|describe|search|name|report|review|let|any|anything)\b/i;
/** Words that only lead up to it. */
const PEER_POLITE = /^(?:(?:please|kindly|hey|hi|ok|okay|can you|could you|would you|will you|i need you to|i want you to|i would like you to|i'd like you to)[,\s]+)+/i;

/**
 * Whether a request from somebody asks for a thing to be DONE on this
 * laptop ("restart the server", "export October payouts from Revenue
 * 2026") and not for a thing to be found out ("what changed in the last
 * deck"). It decides what the owner is asked and what the work may do, so
 * it is decided here, by rule, from the words the owner is shown, and never
 * by a model and never by the one who asks.
 *
 * A request that begins as a question, or ends with a question mark, is
 * never a thing to do: one that is taken for a question by mistake can only
 * read, which is the safe way to be wrong.
 */
export function peerAsksToDo(words: string): boolean {
  const said = words.trim().replace(/\s+/g, ' ').replace(PEER_POLITE, '');
  if (!said || /[?][\s"')\]]*$/.test(said)) return false;
  return !PEER_KNOW.test(said);
}

export function peopleLines(text: string, max: number): string[] {
  const lines: string[] = [];
  let left = max;
  for (const raw of text.split(/\r?\n/)) {
    const line = peerPlain(raw, left);
    if (!line) { if (lines.length && lines[lines.length - 1] !== '') lines.push(''); continue; }
    lines.push(line);
    left -= line.length + 1;
    if (left <= 0) break;
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function attachNotchPeople(deps: NotchPeopleDeps): NotchPeople {
  const { inbox, link, store } = deps;
  const setup = deps.setup ?? null;
  /**
   * Managed mode (src/peers/managed.ts): the team is kept by hosting. Nothing
   * is made, joined, invited, left or removed here, and the brain signs itself
   * in. Telling, asking, requests, files and every question about them are as
   * they are.
   */
  const managed = setup?.managed?.() ?? false;
  /** What the team is called, in managed mode: its organisations, by name. */
  const teamName = (): string => {
    const names = link.teams();
    return names.length ? names.join(', ') : 'Your team';
  };
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => { /* quiet */ });
  const engineWait = deps.engineWaitMs ?? NOTCH_PEOPLE_ENGINE_WAIT_MS;
  let looking: Promise<void> | null = null;
  let again = false;
  let refreshedAt = 0;
  /** Where each waiting arrival came from: an item is read again from the engine after a restart, never from here. */
  const timer = deps.noClock ? null : setInterval(() => { void tick(); }, NOTCH_PEOPLE_TICK_MS);
  (timer as { unref?: () => void } | null)?.unref?.();

  const person = (id: string): PeerPerson | null => link.people().find((one) => one.id === id) ?? null;
  const orgName = (): string | null => store.org();
  const others = (): PeerPerson[] => link.people();

  /**
   * Something that is on its way to the engine and usually takes no time.
   * When it takes longer than a moment, the notch says so, so that it is not
   * blank while a script still has it.
   */
  async function meanwhile<T>(stage: NotchStage, say: NotchPart[], going: Promise<T>): Promise<T> {
    let done = false;
    void stage.wait(400).then(() => { if (!done) stage.put({ id: stage.id(), kind: 'say', say, ms: 60_000, mood: 'work' }); }, () => { /* the stage ended */ });
    try { return await going; } finally { done = true; }
  }

  function sorry(sent: Extract<PeerSent, { ok: false }>): NotchPart[] {
    if (sent.why === 'signed_out') return managed ? ['I am not signed in to your team right now. I am signing in again. It was not sent.'] : ['You are signed out. Open your organisation in Home and sign in. It was not sent.'];
    if (sent.why === 'offline') return ['I have no line to the others now. It was not sent.'];
    // Handed to the line, and the line broke: it is not known, and is not called "not sent".
    if (sent.why === 'unknown') return ['The line broke while it went. I do not know whether it arrived.'];
    // The engine checks everything that goes to somebody whose request is open here, and this was not let through.
    if (sent.why === 'withheld') return ['Not sent: something they asked of me is still open here.'];
    if (sent.why === 'down') return ['I cannot reach the others now. It was not sent.'];
    return ['That could not be sent.'];
  }

  /** A time that is free for two people. Always there: without a calendar it says so, to the owner and to the one who asks. */
  /**
   * Something sent to somebody under a fuse that was seen to burn out, written down with what came of it
   * (./actions.ts). The line under the fuse is what the owner had before them. What they said or typed
   * started it, unless `how` says it was a pick. Never the words that went.
   */
  async function sendOn<T extends { ok: boolean; why?: string }>(
    stage: NotchStage,
    line: { say: NotchPart[]; extras?: NotchLineExtras; back: NotchPart[]; kind: NotchActionKind; to: string; what: string; how?: NotchActionHow },
    going: () => Promise<T>,
  ): Promise<T | null> {
    // The road after a yes (./decide.ts): the fuse, the send, and the one entry of what came of it.
    return playSend(stage, {
      say: line.say, ms: NOTCH_PEOPLE_FUSE_MS, extras: line.extras ?? { mood: 'work' }, back: line.back,
      kind: line.kind, what: line.what, target: line.to, ...(line.how ? { how: line.how } : {}),
      go: () => meanwhile(stage, ['Sending…'], going()),
    }, deps);
  }

  const times = attachNotchPeopleTime({
    inbox, link, store, person, log, now, actions: deps.actions,
    calendar: (from, to) => (deps.time ? deps.time.calendar(from, to) : Promise.resolve(null)),
    open: (url) => deps.openPage(null, url),
    news: (id, say, more) => news(id, say, say, { person: true, ms: 4600, ...(more?.who ? { who: more.who } : {}) }),
    ...(deps.time?.zone ? { zone: deps.time.zone } : {}), ...(deps.time?.waitMs !== undefined ? { waitMs: deps.time.waitMs } : {}),
  });

  /**
   * Jobs that change hands. The chases part is made after this one, so it is
   * asked for when it is first needed, and the jobs part is made then.
   */
  let jobsMade: NotchPeopleJobs | null = null;
  const jobs = (): NotchPeopleJobs | null => {
    if (jobsMade) return jobsMade;
    const chases = deps.chases?.() ?? null;
    if (!chases) return null;
    jobsMade = attachNotchPeopleJobs({ inbox, link, store, chases, person, log, now, actions: deps.actions, news: (id, say, more) => news(id, say, say, { person: true, ms: 4600, ...(more?.who ? { who: more.who } : {}) }) });
    return jobsMade;
  };

  /** Files, when this brain was given somewhere to keep and to put them. */
  const files = deps.files ? attachNotchPeopleFiles({
    inbox, link, store, dir: deps.files.dir, save: deps.files.save, person, log, now, actions: deps.actions,
    ...(deps.files.arrived ? { arrived: deps.files.arrived } : {}), ...(deps.files.find ? { find: deps.files.find } : {}), ...(deps.files.open ? { open: deps.files.open } : {}),
    ...(deps.files.think ? { think: deps.files.think } : {}), ...(deps.files.known ? { known: deps.files.known } : {}),
    news: (id, say, more) => news(id, say, say, { person: true, ms: 4200, ...(more?.who ? { who: more.who } : {}) }),
    ...(deps.files.paceMs !== undefined ? { paceMs: deps.files.paceMs } : {}), ...(deps.files.retryMs !== undefined ? { retryMs: deps.files.retryMs } : {}),
  }) : null;

  // --- signing in and connecting ---

  const hostOf = (address: string | null | undefined): string => { try { return new URL(address ?? '').host; } catch { return ''; } };
  /** A tunnel that puts a page of its own in front of a browser the first time it is visited. */
  const tunnelled = (address: string | null | undefined): boolean => /\.ngrok(-free)?\.(app|dev|io)$/i.test(hostOf(address).replace(/:\d+$/, ''));

  /**
   * Waiting on the engine, in view.
   *
   * A script that waits on the engine with nothing on the notch would leave
   * the notch blank and deaf: a tap goes to the script, which shows nothing.
   * So while the engine is waited on there is a line that says what for; Esc
   * on that line stops the waiting; and the engine has a fixed time to come
   * back with its first question. After a stop or that time the flow is
   * over: whatever the engine asks later is closed, unanswered.
   */
  function watch(stage: NotchStage) {
    let reached = false;
    let over = false;
    let wake: (why: 'stop' | 'late') => void = () => { /* nobody waits yet */ };
    const gone = new Promise<'stop' | 'late'>((resolve) => { wake = resolve; });
    return {
      gone,
      over: (): boolean => over || stage.ended(),
      /** The engine came back with something for the person. */
      reached(): void { reached = true; },
      /** A line that says what is waited for. Esc on it stops the waiting. */
      line(say: NotchPart[], mood: 'work' | 'look' = 'work'): void {
        const id = stage.id();
        stage.put({ id, kind: 'work', say, steps: 0, done: 0, mood });
        // Something else took the notch: the flow is over too, and what the engine asks later is closed.
        void stage.answer(id, ['stop', 'no']).then(() => { over = true; wake('stop'); }, () => { if (stage.ended()) over = true; });
      },
      /** Gives the engine this long to come back with its first question. */
      within(ms: number): void {
        void stage.wait(ms).then(() => { if (!reached && !over) { over = true; wake('late'); } }, () => { over = true; });
      },
    };
  }

  /** Signs in at the engine's server. True when signed in at the end. */
  async function signIn(stage: NotchStage): Promise<boolean> {
    if (link.account().signedIn) return true;
    let opened: boolean | null = null;
    let agreed = false;
    const waiting = watch(stage);
    waiting.line(['Reaching the server…']);
    waiting.within(engineWait);
    const call = link.call('account', { action: 'login' }, {
      server: async (decision) => {
        waiting.reached();
        if (waiting.over()) return null;
        const answer = await stage.offer(['Sign in at ', em(decision.host ?? 'the server'), '? What you send the others goes through it, sealed. It cannot be changed later.'], 'sign in');
        agreed = answer.act === 'yes';
        if (agreed) waiting.line(['Opening the sign-in page…']);
        return agreed ? { choice: 'yes' } : null;
      },
      page: async (decision) => {
        waiting.reached();
        if (waiting.over()) return null;
        opened = decision.url ? await deps.openPage(stage.from(), decision.url) : false;
        if (!opened) return null;
        waiting.line(tunnelled(decision.url) ? ['Sign in on the page I opened. The tunnel may ask you to press "Visit Site" first. I wait here.'] : ['Sign in on the page I opened. I wait here.']);
        return {};
      },
    }, NOTCH_PEOPLE_SIGN_IN_MS).then((result) => result.text, () => '');
    const text = await Promise.race([call, waiting.gone]);
    await link.refresh();
    if (link.account().signedIn || (text !== 'stop' && text !== 'late' && /^(Logged in:|Already logged in)/.test(text))) {
      await stage.say(['Signed in.'], 1600, { mark: 'check' });
      return true;
    }
    if (text === 'stop') await stage.say(opened ? ['I stopped waiting. If you finish on the page, you are signed in all the same.'] : ['Stopped. Nothing was signed in.'], 3400);
    else if (text === 'late') await stage.say(['I could not reach the server. Try again in a moment.'], 3200, { mood: 'sorry' });
    else if (opened === false) await stage.say(['I could not open the sign-in page on this machine.'], 3200, { mood: 'sorry' });
    else if (opened) await stage.say(['That did not sign in. Try again from Home.'], 3200, { mood: 'sorry' });
    // Said yes, and no page ever came: the server did not answer.
    else if (agreed) await stage.say(['I could not reach the server. Try again in a moment.'], 3200, { mood: 'sorry' });
    return false;
  }

  type Waiting = ReturnType<typeof watch>;

  /** "Connect with this device? Name them." The name the person types is the only name the device ever has here. */
  function nameThem(stage: NotchStage, named: { name: string; reached?: boolean }, waiting: Waiting) {
    return async (decision: PeerDecision): Promise<Record<string, unknown> | null> => {
      waiting.reached();
      if (waiting.over()) return null;
      named.reached = true;
      let say: NotchPart[] = ['The code matched. Name them.'];
      for (;;) {
        const id = stage.id();
        stage.put({
          id, kind: 'ask', say, placeholder: 'Their name, for example Leo', yes: 'connect', focus: true, stay: true, mood: 'look',
          blocks: [{ kind: 'note', say: decision.device ? ['The keys of that laptop were checked with the code. Its number begins ', em(decision.device.slice(0, 8)), '.'] : ['The keys of that laptop were checked with the code.'] }],
        });
        const answer = await stage.answer(id, ['ask', 'no']);
        if (answer.act !== 'ask') return { choice: 'reject' };
        const name = peopleName(answer.text ?? '');
        if (!name) { say = ['A name first. What do you call them?']; continue; }
        if (others().some((one) => one.name.toLowerCase() === name.toLowerCase() && one.id !== decision.device)) { say = ['You already call someone ', em(name), '. Another name.']; continue; }
        named.name = name;
        // The other side names this machine too, in its own time: said, and Esc stops the waiting.
        waiting.line(['Connecting with ', em(name), '…']);
        return { choice: 'accept', localName: name };
      }
    };
  }

  function ownDevice(stage: NotchStage, named: { name: string }, waiting: Waiting) {
    return async (): Promise<Record<string, unknown> | null> => {
      if (waiting.over()) return null;
      const answer = await stage.choose(['Is that another laptop of your own?'], ['Yes, mine', 'No']);
      if (answer.act !== 'pick') return null;
      waiting.line(['Connecting with ', em(named.name || 'it'), '…']);
      return answer.index === 0 ? { choice: 'own_device', label: named.name || 'My laptop' } : { choice: 'not_own_device' };
    };
  }

  /** What the engine said at the end of connecting, as a line. True when two machines are joined. */
  async function connected(stage: NotchStage, text: string, named: { name: string }, opener: boolean): Promise<boolean> {
    if (!/^Connected with\b/.test(text)) {
      if (/^The user did not enter a code/.test(text)) return false;
      const code = engineErrorCode(text);
      // The engine's own word for why, and nothing else of what it said: so that a failed connecting can be understood afterwards.
      log(`[notch] connecting ended without a connection (${code ?? 'no reason given'})`);
      if (code === 'not_connected' || code === 'not_logged_in') await stage.say(['I have no line to the server now. Try again in a moment.'], 3200, { mood: 'sorry' });
      else await stage.say(opener ? ['That did not connect. Make a new code and try again.'] : ['That did not connect. Ask for a new code and try again.'], 3600, { mood: 'sorry' });
      return false;
    }
    await link.refresh();
    const org = orgName();
    const name = named.name;
    // The organisation's name is the first thing to cross.
    const joined = others().find((one) => one.name === name);
    if (opener && org && joined) void link.tell(joined.id, peerNoteText(`Organisation: ${org}`, { kind: 'org', name: org }));
    await stage.say(opener && org ? [em(name), ' joined ', em(org), `. Your ${NOTCH_NAME}s can talk now.`] : ['Connected with ', em(name), `. Your ${NOTCH_NAME}s can talk now.`], 4000, { mood: 'proud', mark: 'check' });
    return true;
  }

  /** Makes a code for somebody to type, and waits until they did. */
  async function invite(stage: NotchStage): Promise<void> {
    if (!(await signIn(stage))) return;
    let code: string | null = null;
    const making = watch(stage);
    making.line(['Making a code…']);
    making.within(engineWait);
    const made = await Promise.race([
      link.call('connect', { action: 'open' }, { code_shown: async (decision) => { making.reached(); if (making.over()) return null; code = decision.code ?? null; return { choice: 'done' }; } }, 60_000).then((result) => result.text, () => ''),
      making.gone,
    ]);
    if (made === 'stop') { try { await link.call('connect', { action: 'cancel' }, {}, 15_000); } catch { /* it closes by itself */ } await stage.say(['Stopped. No code is open.'], 2400); return; }
    if (!code) {
      const why = made === 'late' ? 'not_connected' : engineErrorCode(made);
      await stage.say(why === 'not_connected' || why === 'not_logged_in' ? ['I have no line to the server now. Try again in a moment.'] : ['I could not make a code now.'], 3200, { mood: 'sorry' });
      return;
    }
    const named: { name: string; reached?: boolean } = { name: '' };
    const waiting = watch(stage);
    // Reached from the start: a code may be read out for as long as its window is open.
    waiting.reached();
    waiting.line(['Read them this code: ', em(code), '. They open their organisation and choose "Join with a code".'], 'look');
    const wait = link.call('connect', { action: 'wait' }, { connect: nameThem(stage, named, waiting), own_device: ownDevice(stage, named, waiting) }, NOTCH_PEOPLE_CODE_MS).then((result) => result.text, () => '');
    // Something else took the notch while the code was open: the window is closed with it. A code nobody can
    // be asked about must not stay usable.
    let ended = false;
    void stage.wait(NOTCH_PEOPLE_CODE_MS).then(() => { /* the window ran out by itself */ }, () => {
      if (ended) return;
      void link.call('connect', { action: 'cancel' }, {}, 15_000).catch(() => { /* it closes by itself */ });
      // Said when the notch is free again: somebody may be about to read that code out.
      news('people:code-closed', ['The code I showed is closed.'], ['Something else came up, so the code I showed is closed. Invite again when you are ready.'], { ms: 4200 });
    });
    const outcome = await Promise.race([wait, waiting.gone]);
    ended = true;
    if (outcome === 'stop' || outcome === 'late') {
      // The window is closed: nobody can use the code any more.
      try { await link.call('connect', { action: 'cancel' }, {}, 15_000); } catch { /* it closes by itself in ten minutes */ }
      await stage.say(named.reached ? ['I stopped waiting. Nothing was connected.'] : ['The code is closed. Nobody can use it now.'], 2600);
      return;
    }
    if (!named.reached && !/^Connected with\b/.test(outcome)) { await stage.say(['Nobody used the code. It is closed now.'], 3000); return; }
    await connected(stage, outcome, named, true);
  }

  /** Types the code somebody read out. */
  async function join(stage: NotchStage): Promise<void> {
    if (!(await signIn(stage))) return;
    const named = { name: '' };
    const waiting = watch(stage);
    waiting.line(['One moment…']);
    waiting.within(engineWait);
    const text = await Promise.race([
      link.call('connect', { action: 'code' }, {
        code_wanted: async () => {
          waiting.reached();
          if (waiting.over()) return null;
          const id = stage.id();
          stage.put({ id, kind: 'ask', say: ['Type the code they read to you.'], placeholder: 'like sam#12-3456', yes: 'join', focus: true, stay: true, mood: 'listen', blocks: [] });
          const answer = await stage.answer(id, ['ask', 'no']);
          const typed = answer.act === 'ask' ? (answer.text ?? '').trim() : '';
          if (!typed) return null;
          waiting.line(['Checking the code with their laptop…']);
          return { code: typed };
        },
        connect: nameThem(stage, named, waiting),
        own_device: ownDevice(stage, named, waiting),
      }, NOTCH_PEOPLE_CODE_MS).then((result) => result.text, () => ''),
      waiting.gone,
    ]);
    if (text === 'stop') { await stage.say(['I stopped waiting. Nothing was connected.'], 2600); return; }
    if (text === 'late') { await stage.say(['I have no line to the server now. Try again in a moment.'], 3200, { mood: 'sorry' }); return; }
    await connected(stage, text, named, false);
  }

  // --- getting in: making one here, joining one from its address ---

  /** Why the server, or the engine that goes with it, did not start. */
  function hostSorry(failed: Extract<SetupHosted, { ok: false }>): NotchPart[] {
    if (failed.why === 'address') return ['That address did not work for a tunnel. Try again with the one in your ngrok dashboard.'];
    if (failed.why === 'tools') return ['I cannot start the server: ', em(failed.missing ?? 'a program it needs'), ' is not installed on this laptop.'];
    if (failed.why === 'busy') return ['Something else already answers where the server would. Is another one running on this laptop?'];
    if (failed.why === 'tunnel') {
      // The tunnel program's own reason, by its number. The account's name is its own word, made readable.
      const account = failed.account ? peerPlain(failed.account, 40) : '';
      if (failed.code === '320') return account
        ? ['That address belongs to another ngrok account. ngrok on this laptop is signed in as ', em(account), '. Sign it in with the right authtoken and try again.']
        : ['That address belongs to another ngrok account than the one ngrok on this laptop is signed in to. Sign it in with the right authtoken and try again.'];
      if (failed.code === '108') return ['Another ngrok is already running on your account. Close it and try again.'];
      if (failed.code === '334') return ['That address already has a tunnel open somewhere else. Close that one and try again.'];
      if (failed.code === '105' || failed.code === '107' || failed.code === '4018') return ['ngrok on this laptop is not signed in to an account. Add your authtoken and try again.'];
      return failed.code ? ['ngrok would not open the tunnel at that address. It says ', em(`ERR_NGROK_${failed.code}`), '.'] : ['The tunnel did not come up at that address. Is ngrok signed in on this laptop?'];
    }
    if (failed.why === 'build') return ['The server is on, but I could not build the engine for this laptop.'];
    if (failed.why === 'engine') return ['The server is on, but the engine did not start on this laptop.'];
    if (failed.why === 'system') return ['There is no engine for this kind of machine yet.'];
    return ['I could not start the server.'];
  }

  function joinSorry(failed: Extract<SetupJoined, { ok: false }>): NotchPart[] {
    if (failed.why === 'no_build') return ['Their server has no engine for this kind of laptop yet. It is being built: try again in a few minutes.'];
    if (failed.why === 'system') return ['There is no engine for this kind of machine yet.'];
    if (failed.why === 'bad') return ['What came from that address is not the engine. Check the address with whoever made the organisation.'];
    if (failed.why === 'disk') return ['I could not put the engine on this laptop.'];
    if (failed.why === 'engine') return ['The engine did not start on this laptop.'];
    return ['I could not reach that address.'];
  }

  /**
   * The engine on this machine may still be signed in somewhere else: at the
   * server of an organisation it was in before. An engine has one server for
   * good, so the old one has to be left before the new one can be entered.
   * Leaving sets its keys and its people aside. That is asked, once.
   */
  async function elsewhere(stage: NotchStage, address: string): Promise<'clear' | 'stay' | 'failed'> {
    if (!setup) return 'clear';
    await link.refresh();
    const account = link.account();
    if (!account.signedIn || !account.server || account.server.toLowerCase() === hostOf(address).toLowerCase()) return 'clear';
    const answer = await stage.choose(['This laptop is still in an organisation at ', em(account.server), '. Leave it for this one? Its people here are set aside, not deleted.'], ['Leave it', 'Stay']);
    if (answer.act !== 'pick' || answer.index !== 0) return 'stay';
    if (!(await meanwhile(stage, ['Leaving…'], setup.fresh()))) return 'failed';
    // Who is signed in is read again before anything goes on: the engine that runs now knows nobody.
    await link.refresh();
    return 'clear';
  }

  /**
   * Signs in at the server this machine itself runs. No question and no
   * page: making the organisation was the yes, the server named must be this
   * machine's own, and the account is one that was made here a moment ago.
   */
  async function signInAsHost(stage: NotchStage, name: string): Promise<boolean> {
    if (!setup) return false;
    if (link.account().signedIn) return true;
    const mine = hostOf(setup.hosting().address);
    const login = peerLoginName(name);
    if (!login || !mine) return false;
    const made = await setup.myAccount(name);
    if (!made.ok) return false;
    const text = await link.call('account', { action: 'login' }, {
      server: async (decision) => {
        if ((decision.host ?? '').toLowerCase() !== mine.toLowerCase()) return null;
        // No key answers this, so no key can have come too soon. The link takes no yes before a line could have been read: it waits that long.
        // A stage that ended in that time gives no yes: the sign-in is not answered for a script that is gone.
        try { await stage.wait(PEER_READ_MS + 100); } catch { return null; }
        return { choice: 'yes' };
      },
      page: async (decision) => (decision.url && (await setup.signIn(decision.url, login, made.password)) ? {} : null),
    }, NOTCH_PEOPLE_SIGN_IN_MS).then((result) => result.text, () => '');
    await link.refresh();
    return link.account().signedIn || /^(Logged in:|Already logged in)/.test(text);
  }

  /** Starts the server, and the engine with it, in view. `org`: it is being made now, under that name. */
  async function startHosting(stage: NotchStage, more: { org?: string; me: string; domain?: string }): Promise<boolean> {
    if (!setup) return false;
    const waiting = watch(stage);
    waiting.reached();
    const lines: Record<SetupStep, NotchPart[]> = {
      server: ['Starting your server and its tunnel…'],
      build: ['Building the engine for this laptop. The first time takes a minute…'],
      engine: ['Starting the engine…'],
    };
    const hosted = await Promise.race([setup.host(more.domain, (step) => { if (!waiting.over()) waiting.line(lines[step]); }), waiting.gone]);
    if (hosted === 'stop' || hosted === 'late') {
      // Stopped by the person: whatever came up goes down again.
      void setup.stopHost();
      if (!stage.ended()) await stage.say(['Stopped. The server is off.'], 2600);
      return false;
    }
    if (!hosted.ok) { await stage.say(hostSorry(hosted), 9000, { mood: 'sorry' }); return false; }
    const other = await elsewhere(stage, hosted.address);
    if (other !== 'clear') {
      void setup.stopHost();
      await stage.say(other === 'stay' ? ['Nothing changed. The new server is off again.'] : ['I could not leave the other organisation. The new server is off again.'], 3400, other === 'stay' ? {} : { mood: 'sorry' });
      return false;
    }
    if (!link.account().signedIn) {
      const signed = await meanwhile(stage, ['Signing you in…'], signInAsHost(stage, more.me));
      if (!signed) { await stage.say(['The server is on, but I could not sign you in at it. Open your organisation and try again.'], 4600, { mood: 'sorry' }); return false; }
    }
    if (more.org) store.setOrg(more.org);
    inbox.refresh();
    await stage.say(more.org ? [em(more.org), ' is made. Its server is on, at ', em(hostOf(hosted.address)), '.'] : ['Your server is on.'], 3600, { mood: 'proud', mark: 'check' });
    return true;
  }

  /** Asks for one thing to be typed, until it checks or the person leaves. */
  async function typed<T>(stage: NotchStage, first: NotchPart[], more: { placeholder: string; yes: string; note: NotchPart[]; again: NotchPart[] }, check: (text: string) => T | null): Promise<T | null> {
    let say = first;
    for (;;) {
      const id = stage.id();
      stage.put({ id, kind: 'ask', say, placeholder: more.placeholder, yes: more.yes, focus: true, stay: true, mood: 'look', blocks: [{ kind: 'note', say: more.note }] });
      const answer = await stage.answer(id, ['ask', 'no']);
      if (answer.act !== 'ask') return null;
      const got = check(answer.text ?? '');
      if (got !== null) return got;
      say = more.again;
    }
  }

  /** A tunnel's address, as it is typed by the one who hosts: reached safely, at its usual door. */
  const tunnelAddress = (text: string): string | null => {
    const address = peerServerAddress(text);
    return address && address.startsWith('https://') && !new URL(address).port ? address : null;
  };

  /** "Make an organisation": this machine becomes its host. */
  async function make(stage: NotchStage, name: string): Promise<boolean> {
    if (!setup) return false;
    const me = setup.myName() ?? await typed(stage, ['Your name in ', em(name)], {
      placeholder: 'for example Sam', yes: 'next',
      note: ['It is what the others see you as, and what their pairing codes begin with.'],
      again: ['A name with letters in it. Your name in ', em(name), '?'],
    }, (text) => { const one = peopleName(text); return one && peerLoginName(one) ? one : null; });
    if (!me) return false;
    let domain: string | undefined;
    if (!setup.hosting().address) {
      const address = await typed(stage, ['The address of your tunnel'], {
        placeholder: 'for example name.ngrok-free.app', yes: 'start',
        note: ['The server runs on this laptop, and the others reach it through your ngrok tunnel. Its address is in the ngrok dashboard, under Domains. It stays the address of this organisation.'],
        again: ['That is not an address like ', em('name.ngrok-free.app'), '. Again.'],
      }, tunnelAddress);
      if (!address) return false;
      domain = address;
    }
    return startHosting(stage, { org: name, me, ...(domain ? { domain } : {}) });
  }

  /** "Join an organisation", on a machine with no engine yet: its address, and its engine for this machine. */
  async function arrive(stage: NotchStage): Promise<boolean> {
    if (!setup) return false;
    let say: NotchPart[] = ['Join an organisation'];
    for (;;) {
      const address = await typed(stage, say, {
        placeholder: 'Its address, for example name.ngrok-free.app', yes: 'join',
        note: ['Whoever made it gives you three things: its address, your name there, and a password.'],
        again: ['That is not an address like ', em('name.ngrok-free.app'), '. Again.'],
      }, peerServerAddress);
      if (!address) return false;
      const waiting = watch(stage);
      waiting.reached();
      waiting.line(['Getting the engine from ', em(hostOf(address)), '…']);
      const joined = await Promise.race([setup.join(address), waiting.gone]);
      if (joined === 'stop' || joined === 'late') { if (!stage.ended()) await stage.say(['Stopped.'], 2000); return false; }
      if (!joined.ok) {
        // Not reached: most often a letter of the address, or a server that is off. It can be typed again.
        if (joined.why === 'unreachable') { say = ['I could not reach ', em(hostOf(address)), '. Is their server on? The address again.']; continue; }
        await stage.say(joinSorry(joined), 4600, { mood: 'sorry' });
        return false;
      }
      const other = await elsewhere(stage, address);
      if (other !== 'clear') { await stage.say(other === 'stay' ? ['Nothing changed.'] : ['I could not leave the other organisation.'], 2800, other === 'stay' ? {} : { mood: 'sorry' }); return false; }
      // The name of an organisation that was left here before is not this one's: theirs arrives when the two are joined.
      store.setMeta('org', null);
      inbox.refresh();
      return true;
    }
  }

  /**
   * The host invites: an account is made for the person, and the three
   * things they need are shown once. The password is on the notch and
   * nowhere else: in no log, in no list, and it is not kept.
   */
  async function inviteAsHost(stage: NotchStage): Promise<void> {
    if (!setup) return;
    const hosting = setup.hosting();
    if (hosting.state !== 'on' || !hosting.address) { await stage.say(['Your server is off. Start it first: nobody can join while it is off.'], 3600, { mood: 'sorry' }); return; }
    let name = '';
    let password = '';
    let say: NotchPart[] = ['Who do you invite?'];
    for (;;) {
      const one = await typed(stage, say, {
        placeholder: 'Their name, for example Leo', yes: 'invite',
        note: ['I make them a name and a password at your server. You give them those, and they join.'],
        again: ['A name with letters in it. Who do you invite?'],
      }, (text) => { const got = peopleName(text); return got && peerLoginName(got) ? got : null; });
      if (!one) return;
      const made = await meanwhile(stage, ['Making their account…'], setup.account(one));
      if (made.ok) { name = one; password = made.password; break; }
      if (made.why !== 'taken') { await stage.say(['I could not make the account now.'], 3200, { mood: 'sorry' }); return; }
      // They are in already: a laptop that was set up anew, most often. A new password lets them in again, and
      // the old one stops working. Or it is somebody else of the same name.
      const again = await stage.choose(['Someone called ', em(one), ' is in this organisation already. Give them a new password?'], ['New password', 'Another name']);
      if (again.act !== 'pick') return;
      if (again.index === 0) {
        const fresh = await meanwhile(stage, ['Making a new password…'], setup.newPassword(one));
        if (!fresh.ok) { await stage.say(['I could not make a new password now.'], 3200, { mood: 'sorry' }); return; }
        name = one; password = fresh.password; break;
      }
      say = ['Another name, then. Who do you invite?'];
    }
    const ready = setup.built();
    const id = stage.id();
    stage.put({
      id, kind: 'sheet', say: ['For ', em(name), ': three things'], mood: 'look', stay: true, no: 'close',
      blocks: [
        { kind: 'row', lead: '1', say: [em(hostOf(hosting.address))], small: 'The address.' },
        { kind: 'row', lead: '2', say: [em(peerLoginName(name) ?? name)], small: 'Their name there.' },
        { kind: 'row', lead: '3', say: [em(password)], small: 'Their password. Shown this once: I do not keep it.' },
        { kind: 'note', say: [`On their ${NOTCH_NAME}: Home, "Join an organisation", then the address. They sign in with the name and the password. When they have, make the code here.`] },
        // Which kinds of laptop can join now: the others' engines are still being built.
        ...(ready.length < 5 ? [{ kind: 'note' as const, say: [ready.length ? `They can join now from: ${ready.map((one) => ENGINE_TARGET_SAID[one]).join(', ')}. The engines for the other kinds of laptop are still being built.` : 'The engines for the other kinds of laptop are still being built. Give it a few minutes.'] }] : []),
        { kind: 'buttons', buttons: [{ id: 'code', label: 'They are in: make the code' }] },
      ],
    });
    const answer = await stage.answer(id, ['button', 'no', 'yes']);
    if (answer.act === 'button' && answer.button === 'code') await invite(stage);
  }

  /** The server's row in Home. */
  async function server(stage: NotchStage): Promise<void> {
    if (!setup) return;
    const hosting = setup.hosting();
    if (!hosting.address) return;
    if (hosting.state === 'starting') { await stage.say(['Your server is starting.'], 2400); return; }
    if (hosting.state === 'off') { await startHosting(stage, { me: setup.myName() ?? '' }); return; }
    const answer = await stage.choose(['Your server is on, at ', em(hostOf(hosting.address)), '. While it is off, nobody in ', em(orgName() ?? 'your organisation'), ' reaches anybody.'], ['Stop it', 'Leave it on']);
    if (answer.act !== 'pick' || answer.index !== 0) return;
    await meanwhile(stage, ['Stopping the server…'], setup.stopHost());
    inbox.refresh();
    await stage.say(['The server is off.'], 2400, { mark: 'check' });
  }

  /**
   * Takes somebody out of the organisation. It takes something away, so it
   * is asked: the question is the engine's own, put on the notch, and only
   * when it is about this very laptop. After it the two connect with a new
   * code before anything crosses again. Needed for a laptop that was set up
   * anew: its old self stays listed, and would be told things nobody gets.
   */
  async function removePerson(stage: NotchStage, who: PeerPerson): Promise<void> {
    const waiting = watch(stage);
    waiting.line(['One moment…']);
    waiting.within(engineWait);
    let said: boolean | null = null;
    const text = await Promise.race([
      link.call('contacts', { action: 'remove', contact: who.id }, {
        confirm: async (decision) => {
          waiting.reached();
          if (waiting.over()) return null;
          if (!/^collab: remove this contact\?/.test(decision.message) || !decision.message.includes(who.id)) return null;
          const answer = await stage.choose(['Remove ', em(who.name), ' from your organisation? To talk again you connect with a new code.'], ['Remove', 'Keep'], { who: who.name });
          if (answer.act !== 'pick') return null;
          said = answer.index === 0;
          if (said) waiting.line(['Removing ', em(who.name), '…']);
          return { choice: said ? 'yes' : 'no' };
        },
      }, 60_000).then((result) => result.text, () => ''),
      waiting.gone,
    ]);
    await link.refresh();
    inbox.refresh();
    if (said && !others().some((one) => one.id === who.id)) { await stage.say([em(who.name), ' is no longer in your organisation.'], 3000, { mark: 'check' }); return; }
    // Kept, stopped, or the question never came to be answered and the engine says nothing changed: nothing to add.
    if (said === false || text === 'stop' || stage.ended() || /^The user kept the contact/.test(text)) return;
    await stage.say(['I could not remove ', em(who.name), ' now.'], 3000, { mood: 'sorry' });
  }

  // --- the rule per person ---

  /**
   * How somebody's requests are taken on this laptop, as the engine keeps it
   * for tasks from that contact. Read from the engine each time: it is the
   * engine that lets a request through or asks, and what is shown here must
   * be what it does. A rule that cannot be read counts as "asks".
   */
  async function ruleOf(who: PeerPerson): Promise<NotchPeopleRule> {
    const text = await link.call('policy', { action: 'show', contact: who.id }, {}, 8000).then((result) => result.text, () => '');
    const found = /^- task: (allow|ask|deny)(?:, (result checked by the user|result sent without check))?/m.exec(text);
    if (!found || found[1] === 'ask') return 'asks';
    if (found[1] === 'deny') return 'never';
    return found[2] === 'result sent without check' ? 'answers' : 'shows';
  }

  /** How many requests in a row somebody was sent what was found. Back to nought with every no. */
  const streak = (id: string, to?: number): number => {
    if (to !== undefined) store.setMeta(`streak:${id}`, to > 0 ? String(to) : null);
    return Number(store.meta(`streak:${id}`) ?? '0') || 0;
  };

  /**
   * Changes the rule for one person. The engine keeps it, and asks before
   * it changes: that question is put on the notch, once, in these words,
   * and only the owner's own answer goes back. `why` is said first when it
   * is Pillow that proposes it. True: changed. False: the owner said no.
   * Null: nothing was decided.
   */
  async function setRule(stage: NotchStage, who: PeerPerson, to: 'answers' | 'asks', why: NotchPart[] = []): Promise<boolean | null> {
    const waiting = watch(stage);
    waiting.line(['One moment…']);
    waiting.within(engineWait);
    let said: boolean | null = null;
    const args = to === 'answers' ? { action: 'set', contact: who.id, kind: 'task', effect: 'allow', resultCheck: false } : { action: 'remove', contact: who.id, kind: 'task' };
    const text = await Promise.race([
      link.call('policy', args, {
        rule: async (decision) => {
          waiting.reached();
          if (waiting.over()) return null;
          // Only the change that was asked for, for this person. Any other question about a rule is closed.
          if (!/^collab: change a permission\?/.test(decision.message) || !(decision.message.includes(who.id) || decision.message.includes(who.name))) return null;
          const answer = to === 'answers'
            ? await stage.choose([...why, 'Let ', em(who.name), ' have answers from this laptop without asking you? I tell you after each one. Files, and anything done here: I still ask.'], ['Without asking', 'Keep asking me'], { who: who.name, mood: 'look' })
            : await stage.choose(['Ask you every time again, before ', em(who.name), ' gets an answer?'], ['Ask me every time', 'Leave it'], { who: who.name, mood: 'look' });
          if (answer.act !== 'pick') return null;
          said = answer.index === 0;
          if (said) waiting.line(['One moment…']);
          return { choice: said ? 'confirm' : 'reject' };
        },
      }, 60_000).then((result) => result.text, () => ''),
      waiting.gone,
    ]);
    if (said && /^Applied after the user confirmed\b/.test(text)) {
      streak(who.id, 0);
      log(`[peers] the rule for one person was changed: ${to}`);
      await stage.say(to === 'answers' ? [em(who.name), ' now gets answers without asking. I tell you after each one. Files, and anything done here: I still ask.'] : ['I ask you every time again, before ', em(who.name), ' gets anything.'], 4200, { mark: 'check', who: who.name });
      return true;
    }
    if (said === false) { await stage.say(to === 'answers' ? ['I keep asking you, every time.'] : ['Left as it is.'], 2400, { who: who.name }); return false; }
    // It was that already: said as it is.
    if (/^Nothing to change\b/.test(text)) { await stage.say(to === 'answers' ? [em(who.name), ' gets answers without asking already.'] : ['I ask you every time for ', em(who.name), ' already.'], 2800, { who: who.name }); return true; }
    if (said && !stage.ended()) await stage.say(['I could not change that now.'], 3000, { mood: 'sorry' });
    return null;
  }

  /** Leaving: the one thing here that is asked twice, because it takes something away. */
  async function leave(stage: NotchStage): Promise<boolean> {
    if (!setup) return false;
    const org = orgName();
    const hosts = !!setup.hosting().address;
    const answer = await stage.choose(
      hosts ? ['Leave ', em(org ?? 'this organisation'), '? Its server stops, and the people in it are set aside on this laptop.'] : ['Leave ', em(org ?? 'this organisation'), '? The people in it are set aside on this laptop. To come back you join again.'],
      ['Leave', 'Stay']);
    if (answer.act !== 'pick' || answer.index !== 0) return false;
    if (!(await meanwhile(stage, ['Leaving…'], setup.leave()))) { await stage.say(['I could not leave now.'], 3000, { mood: 'sorry' }); return false; }
    store.setMeta('org', null);
    await link.refresh();
    inbox.refresh();
    await stage.say(['Left. Nothing goes out and nothing comes in.'], 3000, { mark: 'check' });
    return true;
  }

  // --- the sheet ---

  /** Home's row, in managed mode. */
  function managedRow(): NotchBlock | null {
    const account = link.account();
    const people = others();
    const team = teamName();
    if (account.engine !== 'up') return { kind: 'row', id: 'people', say: [em(team), ': not reachable right now.'] };
    if (!account.signedIn || !account.registered) return { kind: 'row', id: 'people', say: [em(team), ': signing in…'] };
    if (!people.length) return { kind: 'row', id: 'people', say: [em(team), ': nobody else here yet. Your team is set up in your dashboard, under Teams.'], go: true };
    return { kind: 'row', id: 'people', say: [em(team), ': you and ', em(people.map((one) => one.name).join(', ')), '.'], go: true };
  }

  function row(): NotchBlock | null {
    if (managed) return managedRow();
    const account = link.account();
    const people = others();
    const org = orgName();
    const start = `${setup && !setup.canHost() ? 'Join' : 'Make'} an organisation, so your ${NOTCH_NAME}s can talk.`;
    // No engine on this machine yet: one comes with making an organisation, or with joining one.
    if (setup && !setup.engineReady()) return { kind: 'row', id: 'people', say: [start], go: true };
    if (account.engine !== 'up') return org ? { kind: 'row', id: 'people', say: [em(org), ': not reachable right now.'] } : null;
    if (!people.length) return { kind: 'row', id: 'people', say: org && setup ? [em(org), ': only you so far. Invite someone.'] : [start], go: true };
    return { kind: 'row', id: 'people', say: [em(org ?? 'Your organisation'), ': you and ', em(people.map((one) => one.name).join(', ')), '.'], go: true };
  }

  function rows(): NotchBlock[] {
    const main = row();
    const hosting = setup?.hosting();
    // The server's own row, for whoever hosts: it is theirs to turn off and on.
    const mine: NotchBlock | null = !hosting?.address || !orgName() ? null
      : hosting.state === 'on' ? { kind: 'row', id: 'people-server', say: ['Your server is ', em('on'), '.'], go: true }
        : hosting.state === 'starting' ? { kind: 'row', id: 'people-server', say: ['Your server is starting…'] }
          : { kind: 'row', id: 'people-server', say: ['Your server is ', em('off'), '. Start it?'], go: true };
    return [...(main ? [main] : []), ...(mine ? [mine] : [])];
  }

  /**
   * The team's sheet, in managed mode: who is here, and how each of them is
   * taken. No making, joining, inviting, removing, leaving or signing in: who
   * is in the team is set in the hosting dashboard, and the brain signs itself in.
   */
  async function openManaged(stage: NotchStage): Promise<void> {
    for (;;) {
      const account = link.account();
      const people = others();
      if (account.engine !== 'up') { await stage.say(['I cannot reach your team right now.'], 2600, { mood: 'sorry' }); return; }
      const signedIn = account.signedIn && account.registered;
      const rules = signedIn ? await Promise.all(people.map((one) => (one.own ? Promise.resolve<NotchPeopleRule>('asks') : ruleOf(one)))) : people.map((): NotchPeopleRule => 'asks');
      const id = stage.id();
      stage.put({
        id, kind: 'sheet', say: [em(teamName()), ', your team'], mood: 'look',
        blocks: [
          { kind: 'row', lead: 'You', say: ['This Jarvis'], small: 'You say yes or no to what is asked of it.' },
          ...people.map((one, at): NotchBlock => ({ kind: 'row', lead: one.name.charAt(0).toUpperCase(), say: [one.name],
            small: `${one.own ? 'Your own.' : onACall(one.id) ? `On a call. Their ${NOTCH_NAME} holds things for them.` : one.orgs?.length ? `In ${one.orgs.join(', ')}.` : 'In your team.'} ${one.own ? '' : `${NOTCH_PEOPLE_RULE_WORDS[rules[at] ?? 'asks']}.`}`.trim(),
            ...(one.own || !signedIn ? {} : { buttons: [{ id: `rule${at}`, label: rules[at] === 'asks' ? 'Answer without asking' : 'Ask me every time', quiet: true }] }) })),
          ...(jobs()?.rows() ?? []).map((row, at): NotchBlock => ({ kind: 'row', lead: row.dir === 'out' ? `To ${row.with}` : `From ${row.with}`, say: [cap(row.what)], small: row.small,
            ...(row.dir === 'out' && row.state === 'taken' ? { buttons: [{ id: `jobback${at}`, label: 'Ask for it back', quiet: true }] } : {}) })),
          ...(signedIn ? [] : [{ kind: 'note' as const, say: ['Signing in to your team. Nothing goes out and nothing comes in until then.'] }]),
          { kind: 'note', say: [people.length ? 'Who is in your team is set in your dashboard, under Teams.' : 'Nobody else is here yet. Your team is set up in your dashboard, under Teams.'] },
        ],
      });
      const answer = await stage.answer(id, ['button', 'no', 'yes']);
      if (answer.act !== 'button') return;
      const wanted = /^jobback(\d+)$/.exec(answer.button ?? '')?.[1];
      const row = wanted !== undefined ? jobs()?.rows()[Number(wanted)] : undefined;
      if (row) { jobs()!.askBack(row.id); return; }
      const ruled = /^rule(\d+)$/.exec(answer.button ?? '')?.[1];
      if (ruled !== undefined && people[Number(ruled)]) { await setRule(stage, people[Number(ruled)]!, rules[Number(ruled)] === 'asks' ? 'answers' : 'asks'); continue; }
      return;
    }
  }

  async function open(stage: NotchStage): Promise<void> {
    if (managed) { await openManaged(stage); return; }
    for (;;) {
      const account = link.account();
      const people = others();
      const org = orgName();
      const noEngine = !!setup && !setup.engineReady();
      if (!noEngine && account.engine !== 'up') { await stage.say(['I cannot reach the others right now.'], 2600, { mood: 'sorry' }); return; }
      if (noEngine || (!org && !people.length)) {
        // A machine that cannot run a server has one way in.
        if (setup && !setup.canHost()) {
          if (noEngine && !(await arrive(stage))) return;
          await join(stage);
          if (!others().length) return;
          continue;
        }
        const id = stage.id();
        stage.put({
          id, kind: 'ask', say: ['Make an organisation'], placeholder: 'Name it, for example Northwind', yes: 'make', focus: true, mood: 'look',
          blocks: [
            { kind: 'note', say: [setup ? `An organisation is the people whose ${NOTCH_NAME}s may talk to each other. Its server runs on this laptop, and you choose when it is on.` : `An organisation is the people whose ${NOTCH_NAME}s may talk to each other.`] },
            { kind: 'buttons', buttons: [{ id: 'join', label: setup ? 'Join one' : 'Join one with a code' }] },
          ],
        });
        const answer = await stage.answer(id, ['ask', 'button', 'no']);
        if (answer.act === 'button' && answer.button === 'join') {
          if (noEngine && !(await arrive(stage))) return;
          await join(stage);
          if (!others().length) return;
          continue;
        }
        if (answer.act !== 'ask') return;
        const name = peerPlain(answer.text ?? '', PEER_ORG_MAX);
        if (!name) continue;
        if (setup) { if (!(await make(stage, name))) return; continue; }
        store.setOrg(name);
        if (!(await signIn(stage))) return;
        continue;
      }
      const hosting = setup?.hosting();
      const hosts = !!hosting?.address;
      // How each of them is taken, as the engine has it now.
      const rules = account.signedIn ? await Promise.all(people.map((one) => (one.own ? Promise.resolve<NotchPeopleRule>('asks') : ruleOf(one)))) : people.map((): NotchPeopleRule => 'asks');
      const id = stage.id();
      stage.put({
        id, kind: 'sheet', say: org ? [em(org), ', your organisation'] : ['Your organisation'], mood: 'look',
        blocks: [
          { kind: 'row', lead: 'You', say: ['This laptop'], small: 'You say yes or no to what is asked of it.' },
          ...people.map((one, at): NotchBlock => ({ kind: 'row', lead: one.name.charAt(0).toUpperCase(), say: [one.name], small: one.own ? 'Your own laptop.' : `${roleOf(one) ? `${cap(roleOf(one))}. ` : ''}${onACall(one.id) ? `On a call. Their ${NOTCH_NAME} holds things for them.` : 'Connected by a code.'} ${NOTCH_PEOPLE_RULE_WORDS[rules[at] ?? 'asks']}.`,
            buttons: [
              // The rule is a word, and the button says what it would become.
              ...(one.own || !account.signedIn ? [] : [{ id: `rule${at}`, label: rules[at] === 'asks' ? 'Answer without asking' : 'Ask me every time', quiet: true }]),
              { id: `remove${at}`, label: 'Remove', quiet: true },
            ] })),
          // Who has what: a job that is with somebody, and one that was taken from somebody.
          ...(jobs()?.rows() ?? []).map((row, at): NotchBlock => ({ kind: 'row', lead: row.dir === 'out' ? `To ${row.with}` : `From ${row.with}`, say: [cap(row.what)], small: row.small,
            ...(row.dir === 'out' && row.state === 'taken' ? { buttons: [{ id: `jobback${at}`, label: 'Ask for it back', quiet: true }] } : {}) })),
          ...(hosts ? [{ kind: 'row' as const, lead: 'S', say: ['Its server, on this laptop'], small: hosting!.state === 'on' ? `On, at ${hostOf(hosting!.address)}.` : hosting!.state === 'starting' ? 'Starting.' : 'Off. Nobody reaches anybody until it is on.' }] : []),
          ...(account.signedIn ? [] : [{ kind: 'note' as const, say: ['You are signed out. Nothing goes out and nothing comes in until you sign in.'] }]),
          // How a role is given: by saying it. Shown while somebody here has none.
          ...(people.some((one) => !one.own && !roleOf(one)) ? [{ kind: 'note' as const, say: ['Give somebody a role by saying it: ', em(`${people.find((one) => !one.own && !roleOf(one))!.name.split(' ')[0]} is support`), '. After that, "tell support" goes to them.'] }] : []),
          { kind: 'buttons', buttons: [
            ...(account.signedIn ? [] : [{ id: 'signin', label: 'Sign in' }]),
            { id: 'invite', label: 'Invite someone' },
            { id: 'join', label: 'Join with a code' },
            ...(hosts && hosting!.state !== 'starting' ? [{ id: 'server', label: hosting!.state === 'on' ? 'Stop the server' : 'Start the server' }] : []),
            ...(setup ? [{ id: 'leave', label: 'Leave' }] : []),
          ] },
        ],
      });
      const answer = await stage.answer(id, ['button', 'no', 'yes']);
      if (answer.act !== 'button') return;
      if (answer.button === 'signin') {
        if (hosts && hosting!.state === 'on') {
          if (!(await meanwhile(stage, ['Signing you in…'], signInAsHost(stage, setup!.myName() ?? '')))) await stage.say(['I could not sign you in at your server.'], 3200, { mood: 'sorry' });
        } else await signIn(stage);
        continue;
      }
      if (answer.button === 'invite') { if (hosts) await inviteAsHost(stage); else await invite(stage); continue; }
      if (answer.button === 'join') { await join(stage); continue; }
      if (answer.button === 'server') { await server(stage); continue; }
      const wanted = /^jobback(\d+)$/.exec(answer.button ?? '')?.[1];
      const row = wanted !== undefined ? jobs()?.rows()[Number(wanted)] : undefined;
      if (row) { jobs()!.askBack(row.id); return; }
      const ruled = /^rule(\d+)$/.exec(answer.button ?? '')?.[1];
      if (ruled !== undefined && people[Number(ruled)]) { await setRule(stage, people[Number(ruled)]!, rules[Number(ruled)] === 'asks' ? 'answers' : 'asks'); continue; }
      const out = /^remove(\d+)$/.exec(answer.button ?? '')?.[1];
      if (out !== undefined && people[Number(out)]) { await removePerson(stage, people[Number(out)]!); continue; }
      if (answer.button === 'leave') { if (await leave(stage)) return; continue; }
      return;
    }
  }

  // --- telling and asking ---

  /** "Message Leo on Slack ...", "ask Leo by email ...": another way to reach them was named. Not this one. */
  const OTHER_WAY = /^(?:on|by|via|in|over|through|per)\s+(?:slack|e-?mail|mail|whatsapp|telegram|teams|discord|sms|text|phone|linkedin|signal|imessage|messenger|a call)\b/i;

  /** Whose name stands after "tell", and what follows it. */
  function addressed(text: string): Addressed | null {
    const said = text.trim().replace(/\s+/g, ' ');
    // The longest name first, so that "Leo Rossi" is not taken for "Leo" and the rest for words.
    const people = others().slice().sort((a, b) => b.name.length - a.name.length);
    for (const one of people) {
      const first = one.name.split(' ')[0]!;
      const alone = people.filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) {
        const found = new RegExp(`^(?:(?:please|ok|okay|hey|jarvis|pillow|can you|could you|would you)[,\\s]+)*(tell|message|ping|ask)\\s+${escaped(name)}(?![\\p{L}\\p{N}'\u2019])([\\s,:]*)(.*)$`, 'iu').exec(said);
        if (!found) continue;
        const words = found[3]!.replace(/^that\s+/i, '').trim();
        // "Tell Leo and Anna ...", "tell Leo, Anna and Sam ...": more than one person is meant, and it is not
        // sent to the first of them with the others' names in it. When every one of them is somebody here it
        // was already taken as a word for all of them (`addressedAll`); here somebody in the list is not.
        if (/^(?:and|or|&|\+)(?:\s|$)/i.test(words)) return null;
        if (found[2]!.includes(',') && /^\p{Lu}[\p{L}'\u2019-]*\s*(?:,|(?:and|or)\b|&)/u.test(words)) return null;
        if (OTHER_WAY.test(words)) return null;
        return { person: one, verb: found[1]!.toLowerCase(), words };
      }
    }
    return null;
  }

  /** "Leo and Anna", "Leo, Anna and Dana": several people, as they are said. On a line, and in plain words. */
  const listed = (people: readonly PeerPerson[]): NotchPart[] => people.flatMap((one, at): NotchPart[] => [...(at === 0 ? [] : [at === people.length - 1 ? ' and ' : ', ']), em(one.name)]);
  const namesOf = (people: readonly PeerPerson[]): string => listed(people).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('');
  /** "Leo's and Anna's": whose Pillow something waits for. */
  const owned = (people: readonly PeerPerson[]): NotchPart[] => people.flatMap((one, at): NotchPart[] => [...(at === 0 ? [] : [at === people.length - 1 ? ' and ' : ', ']), em(`${one.name}'s`)]);

  /**
   * Several people after "tell" or "ask", and what follows them:
   *
   *   "tell Leo and Anna I'm late"          "ask Leo, Anna and Dana if Thursday works"
   *   "message both Leo and Anna hi"        "tell Leo & Anna that the review moved"
   *
   * A list ends in "and" or "&" before its last name: a comma alone is a
   * breath ("tell Leo, Anna is late" is a word to Leo about Anna). Every
   * name in it is somebody here, or it is no list and goes to nobody: "tell
   * Leo and Bob hi". Nor with "or" for "and". Somebody named twice is one
   * person. Until 3 December 2026 no sentence for several was a word to
   * anybody (the owner: "Anna goes to both, so we need to make it so that
   * Pillow can communicate to multiple").
   */
  function addressedAll(text: string): { people: PeerPerson[]; verb: string; words: string } | null {
    const said = text.trim().replace(/\s+/g, ' ');
    const all = others();
    // Every way a person here is said, the longest first: a whole name, and a first name that only one of them has.
    const ways: { name: string; person: PeerPerson }[] = [];
    for (const one of all) {
      const first = one.name.split(' ')[0]!;
      const alone = all.filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) ways.push({ name, person: one });
    }
    if (ways.length < 2) return null;
    ways.sort((a, b) => b.name.length - a.name.length);
    const them = `(?:${ways.map((way) => escaped(way.name)).join('|')})(?![\\p{L}\\p{N}'\u2019])`;
    const and = '(?:(?:\\s*,)?\\s+and\\s+|\\s*[&+]\\s*)';
    const list = `${them}(?:\\s*,\\s*${them})*(?:${and}${them})+`;
    const found = new RegExp(`^(?:(?:please|ok|okay|hey|jarvis|pillow|can you|could you|would you)[,\\s]+)*(tell|message|ping|ask)\\s+(?:both\\s+)?(${list})([\\s,:]*)(.*)$`, 'iu').exec(said);
    if (!found) return null;
    const people: PeerPerson[] = [];
    for (const hit of found[2]!.matchAll(new RegExp(them, 'giu'))) {
      const one = ways.find((way) => way.name.toLowerCase() === hit[0].toLowerCase())?.person;
      if (one && !people.some((other) => other.id === one.id)) people.push(one);
    }
    const words = found[4]!.replace(/^that\s+/i, '').trim();
    // The list goes on with somebody who is nobody here ("tell Leo and Anna and Bob hi"): it goes to nobody.
    if (/^(?:and|or|&|\+)(?:\s|$)/i.test(words)) return null;
    if (found[3]!.includes(',') && /^\p{Lu}[\p{L}'\u2019-]*\s*(?:,|(?:and|or)\b|&)/u.test(words)) return null;
    if (OTHER_WAY.test(words)) return null;
    return people.length > 0 ? { people, verb: found[1]!.toLowerCase(), words } : null;
  }

  /** How much of the words the line for several shows: every name is in it, so with many names the words begin shorter. */
  const goingRoom = (tos: readonly PeerPerson[]): number => Math.max(NOTCH_PEOPLE_GOING_MIN, Math.min(NOTCH_PEOPLE_GOING_MAX, NOTCH_PEOPLE_GOING_MAX + NOTCH_PEOPLE_NAME_MAX - namesOf(tos).length));
  /** More people, or longer names, than one line can name before it goes. */
  const tooMany = (tos: readonly PeerPerson[]): boolean => tos.length > NOTCH_PEOPLE_SAY_TO_MAX || namesOf(tos).length > NOTCH_PEOPLE_NAMES_MAX;
  const sayTooMany = (): void => {
    inbox.present('people-what', (stage) => stage.say([`That is more people than I can name on one line: ${NOTCH_PEOPLE_SAY_TO_MAX} is the most. Say it for fewer of them. Nothing was sent.`], 4600, { mood: 'confused' }));
  };

  type Reached = { to: PeerPerson; sent: Extract<PeerSent, { ok: true }> };
  type Missed = { to: PeerPerson; sent: Extract<PeerSent, { ok: false }> };

  /**
   * One thing sent to several people under one fuse: the line names all of
   * them, and taking it back takes it back for all, since nothing has gone
   * to anybody before the line is out. Then it goes to each as something of
   * their own, one after the other, and each sending is written down by
   * itself with what came of it (./actions.ts): one person's can fail where
   * another's went. `kept`: called for each one it reached, at once, so that
   * what was sent is known here whatever becomes of the notch meanwhile.
   * Null when nothing went: taken back, or nobody saw the fuse burn out.
   */
  async function sendAll(
    stage: NotchStage,
    tos: readonly PeerPerson[],
    line: { say: NotchPart[]; back: NotchPart[]; kind: NotchActionKind; what(to: PeerPerson): string; kept(to: PeerPerson, id: string): void },
    going: (to: PeerPerson) => Promise<PeerSent>,
  ): Promise<{ reached: Reached[]; missed: Missed[] } | null> {
    const played = await playDecidable<never, { reached: Reached[]; missed: Missed[] }>(stage, {
      asked: { seen: 'line', how: 'said' },
      fuse: { say: line.say, ms: NOTCH_PEOPLE_FUSE_MS, extras: { mood: 'work' } },
      act: async () => {
        const reached: Reached[] = [];
        const missed: Missed[] = [];
        await meanwhile(stage, ['Sending…'], (async () => {
          for (const to of tos) {
            // A send that breaks is not known to have failed: it is not called "not sent".
            const sent = await going(to).catch((): PeerSent => ({ ok: false, why: 'unknown' }));
            deps.actions?.record({ kind: line.kind, what: line.what(to), target: to.name, asked: { seen: 'line', how: 'said', fuseMs: NOTCH_PEOPLE_FUSE_MS }, outcome: notchSentOutcome(sent) });
            if (sent.ok) { line.kept(to, sent.id); reached.push({ to, sent }); } else missed.push({ to, sent });
          }
        })());
        // Nothing for the road to write: each sending was written down above, by itself.
        return { outcome: null, result: { reached, missed } };
      },
      entry: (outcome, asked) => ({ kind: line.kind, what: line.what(tos[0]!), target: namesOf(tos), asked, outcome }),
    }, deps);
    if (played.took === 'undo') { await stage.say(line.back, 2000); return null; }
    return played.took === 'acted' ? played.result : null;
  }

  /**
   * The line after something went to several: whom it reached, where it
   * still waits, and whom it did not reach. Never "sent" for somebody it did
   * not reach, and never "not sent" for somebody it may have reached.
   */
  async function sayAll(stage: NotchStage, done: string, then: string, went: { reached: Reached[]; missed: Missed[] }): Promise<void> {
    const { reached, missed } = went;
    // It reached nobody, and for one reason: that reason is said, as for one person.
    if (reached.length === 0 && missed.every((one) => one.sent.why === missed[0]!.sent.why)) { await stage.say(sorry(missed[0]!.sent), 3400, { mood: 'sorry' }); return; }
    const waits = reached.filter((one) => !one.sent.delivered).map((one) => one.to);
    const unknown = missed.filter((one) => one.sent.why === 'unknown').map((one) => one.to);
    const not = missed.filter((one) => one.sent.why !== 'unknown').map((one) => one.to);
    const say: NotchPart[] = [
      ...(reached.length > 0 ? [`${done} `, ...listed(reached.map((one) => one.to)), '.'] : []),
      ...(waits.length > 0 ? [' It waits until ', ...owned(waits), ` ${NOTCH_NAME} is on.`] : []),
      ...(not.length > 0 ? [reached.length > 0 ? ' It did not go to ' : 'It did not go to ', ...listed(not), '.'] : []),
      ...(unknown.length > 0 ? [reached.length + not.length > 0 ? ' I do not know whether it reached ' : 'I do not know whether it reached ', ...listed(unknown), '.'] : []),
      ...(missed.length === 0 && waits.length === 0 ? [` ${then}`] : []),
    ];
    await stage.say(say, missed.length > 0 ? 4600 : waits.length > 0 ? 3800 : 2800, missed.length > 0 ? { mood: 'sorry' } : { mark: 'check' });
  }

  /**
   * One word for several people: "tell Leo and Anna I'm late". One line
   * names all of them and shows the words, with one moment to take it back.
   * Each of them then reads it as a word of their own, from the owner: they
   * are not told who else it went to, as with a file for several.
   */
  function tellAll(tos: PeerPerson[], words: string): void {
    inbox.present('people-tell', async (stage) => {
      const room = goingRoom(tos);
      const went = await sendAll(stage, tos, {
        say: ['Telling ', ...listed(tos), ': ', beginning(words, room), ...(words.length > room || /[.!?…]$/.test(words) ? [] : ['…'])],
        back: ['Taken back. Nothing was sent.'], kind: 'people_tell', what: (to) => `Message to ${to.name}`,
        kept: (to, id) => { store.sent({ id, to: to.id, kind: 'tell', words }); },
      }, (to) => link.tell(to.id, words));
      if (went) await sayAll(stage, 'Sent to', 'I will tell you when it is seen.', went);
    });
  }

  /** One question for several people: "ask Leo and Anna if Thursday works". Each answers by themselves, and each answer is told as it comes. */
  function askAll(tos: PeerPerson[], asked: string): void {
    const question = /[?]$/.test(asked) ? asked : `${asked.replace(/[.!\s]+$/, '')}?`;
    const options = peopleOptions(question).slice(0, PEER_OPTIONS_MAX);
    inbox.present('people-ask', async (stage) => {
      const went = await sendAll(stage, tos, {
        say: ['Asking ', ...listed(tos), ': ', beginning(question, goingRoom(tos)), ' Answers: ', em(options.join(', ')), '.'],
        back: ['Taken back. Nothing was asked.'], kind: 'people_ask', what: (to) => `Question to ${to.name}`,
        kept: (to, id) => { store.sent({ id, to: to.id, kind: 'ask', words: question, options }); },
      }, (to) => link.tell(to.id, peerNoteText(question, { kind: 'ask', options })));
      if (went) await sayAll(stage, 'Asked', 'I will tell you each answer.', went);
    });
  }

  function tell(to: PeerPerson, words: string): void {
    inbox.present('people-tell', async (stage) => {
      // Their own words: all of them go, and the line shows where they begin.
      // The dots say that it is on its way. Words that end a sentence themselves ("How are you?", "Call me.") stand as they are.
      // Nobody saw the line burn: what nobody may have seen does not go out.
      const sent = await sendOn(stage, {
        say: ['Telling ', em(to.name), ': ', beginning(words, NOTCH_PEOPLE_GOING_MAX), ...(words.length > NOTCH_PEOPLE_GOING_MAX || /[.!?…]$/.test(words) ? [] : ['…'])],
        back: ['Taken back. Nothing was sent.'], kind: 'people_tell', to: to.name, what: `Message to ${to.name}`,
      }, () => link.tell(to.id, words));
      if (!sent) return;
      if (!sent.ok) { await stage.say(sorry(sent), 3400, { mood: 'sorry' }); return; }
      store.sent({ id: sent.id, to: to.id, kind: 'tell', words });
      await stage.say(sent.delivered ? ['Sent to ', em(to.name), '. I will tell you when it is seen.'] : ['Sent. It waits until ', em(`${to.name}'s`), ` ${NOTCH_NAME} is on.`], 2800, { mark: 'check' });
    });
  }

  function ask(to: PeerPerson, asked: string, firstId?: string): void {
    const question = /[?]$/.test(asked) ? asked : `${asked.replace(/[.!\s]+$/, '')}?`;
    const options = peopleOptions(question).slice(0, PEER_OPTIONS_MAX);
    inbox.present('people-ask', async (stage) => {
      const sent = await sendOn(stage, {
        say: ['Asking ', em(to.name), ': ', beginning(question, NOTCH_PEOPLE_GOING_MAX), ' Answers: ', em(options.join(', ')), '.'],
        back: ['Taken back. Nothing was asked.'], kind: 'people_ask', to: to.name, what: `Question to ${to.name}`,
      }, () => link.tell(to.id, peerNoteText(question, { kind: 'ask', options })));
      if (!sent) return;
      if (!sent.ok) { await stage.say(sorry(sent), 3400, { mood: 'sorry' }); return; }
      store.sent({ id: sent.id, to: to.id, kind: 'ask', words: question, options, ...(firstId ? { again: firstId } : {}) });
      await stage.say(firstId ? ['Asked again.'] : sent.delivered ? ['Asked ', em(to.name), '. I will tell you the answer.'] : ['Asked. It waits until ', em(`${to.name}'s`), ` ${NOTCH_NAME} is on.`], 2800, { mark: 'check' });
    });
  }

  /** Words that only lead up to what is said. */
  const LEAD = "(?:(?:please|ok|okay|hey|jarvis|pillow|can you|could you|would you|will you|i want you to|i need you to|i would like you to|i'd like you to)[,\\s]+)*";
  /** Verbs that ask for a thing to be brought here, and verbs that ask for it to be handed to me. */
  const BRING = '(?:get|fetch|grab|retrieve|bring|download|pull|copy|find)';
  const HAND = '(?:send|give|share|forward|pass|show)';
  /** A word that says the thing is a file. Needed when no laptop is named: "get the deck from Leo". */
  const FILE_WORD = /\b(?:files?|decks?|slides|presentations?|documents?|docs?|pdfs?|spreadsheets?|sheets?|numbers|reports?|contracts?|invoices?|pictures?|photos?|images?|screenshots?|recordings?|videos?|drafts?|proposals?|budgets?|notes|exports?)\b|\.[a-z0-9]{2,5}$/i;
  /** What somebody is asked "for" that is no file: "ask Leo's Pillow for an update". */
  const NO_FILE = /^(?:(?:an?|some|the|his|her|their|your)\s+)?(?:help|advice|feedback|update|answer|opinion|thoughts|views?|status|summary|time|permission|access|input|review|approval|confirmation|eta|hand|favou?r)\b/i;

  /** Verbs that hand a thing of one's own to somebody. */
  const GIVE = '(?:send|give|share|forward|pass|hand)';
  /** What is sent to somebody and is no file: a word, a mail, a link, a number, money. */
  const NO_GIFT = /^(?:(?:an?|the|my|some|this|that|our|his|her|their)\s+)?(?:(?:quick|short|calendar|meeting|zoom|meet|teams|new|little)\s+)?(?:e-?mails?|mails?|messages?|texts?|sms|dm|notes?\s+(?:that|saying|to say|about)|reminders?|invites?|invitations?|links?|urls?|regards|love|thanks|thank you|word|call|ring|hand|hug|heads[- ]up|update|nudge|ping|hello|hi|greetings|apolog(?:y|ies)|congratulations|congrats|answer|reply|news|address|(?:phone\s+)?number\b(?!s)|phone|password|passcode|code|pin|login|credentials|key|token|access|location|details|info|information|dates?|time|price|money|payment|cash|[$€£]|\d+(?:[.,]\d+)?\s*(?:dollars?|euros?|pounds?|bucks|usd|eur|gbp|k\b))/i;
  /** The same, where the word that says so comes last: "the wifi password", "my phone number", "the door code". */
  const NO_GIFT_LAST = /\b(?:password|passcode|number|address|code|pin|login|credentials|location|link|url|invite|invitation|message|e-?mail|mail|regards|details|info)$/i;
  /** Verbs that are said of files more than of anything else. With the others the thing itself has to be named as a file. */
  const GIVE_FILE = /^(?:send|share|forward)$/i;

  /**
   * A file of the owner's own that is to go to somebody: to whom, and which
   * one, in their words.
   *
   *   "send Leo the deck"                    "send the deck to Leo"
   *   "share the Acme contract with Leo"     "give Leo's Pillow budget.xlsx"
   *   "send Leo and Anna the deck"           "send the deck to Leo, Anna and Sam"
   *
   * Several people are each offered the same file. Every one of them has to
   * be somebody here: with a name that is not, it goes to nobody.
   *
   * Not what is no file: "send Leo my regards", "give Leo a call", "send
   * Leo my number", a mail, a message, a link, money, or another way to
   * reach them. With "send", "share" and "forward" anything else is taken
   * for a file ("send Leo the tax return"); with "give", "pass" and "hand"
   * only what is named as one.
   */
  function handed(text: string): { people: PeerPerson[]; file: string } | null {
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
    const people = others().slice().sort((a, b) => b.name.length - a.name.length);
    // Every way a person here is said, the longest first: a whole name, and a first name that only one of them has.
    const ways: { name: string; person: PeerPerson }[] = [];
    for (const one of people) {
      const first = one.name.split(' ')[0]!;
      const alone = people.filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) ways.push({ name, person: one });
    }
    if (ways.length === 0) return null;
    ways.sort((a, b) => b.name.length - a.name.length);
    // Them, or their laptop: "Leo", "Leo's Pillow", "Leos laptop".
    const them = `(?<![\\p{L}\\p{N}])(?:${ways.map((way) => escaped(way.name)).join('|')})(?:(?:'s|’s|s|')?\\s+${MACHINE})?(?![\\p{L}\\p{N}'’])`;
    // One of them, or several: "Leo and Anna", "Leo, Anna and Sam", "to Leo and to Anna".
    const list = `(?:both\\s+)?${them}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+(?:and|&)\\s+)(?:(?:to|with)\\s+)?${them})*`;
    const who = (names: string): PeerPerson[] => {
      const found: PeerPerson[] = [];
      for (const match of names.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(${ways.map((way) => escaped(way.name)).join('|')})(?:(?:'s|’s|s|')?\\s+${MACHINE})?(?![\\p{L}\\p{N}'’])`, 'giu'))) {
        const one = ways.find((way) => way.name.toLowerCase() === match[1]!.toLowerCase())?.person;
        if (one && !found.includes(one)) found.push(one);
      }
      return found;
    };
    const first = new RegExp(`^${LEAD}(${GIVE})\\s+(${list})\\s+(.+)$`, 'iu').exec(said);
    const last = new RegExp(`^${LEAD}(${GIVE})\\s+(.+?)\\s+(?:to|with)\\s+(${list})$`, 'iu').exec(said);
    for (const found of [first ? { verb: first[1]!, names: first[2]!, what: first[3]! } : null, last ? { verb: last[1]!, names: last[3]!, what: last[2]! } : null]) {
      const what = found?.what.replace(/\s+(?:for me|please)$/i, '').trim();
      if (!found || !what) continue;
      // "Send Leo and Bob the deck", "send Leo or Anna the deck": somebody is meant who is not here, or only
      // one of them is. It does not go to the ones that happened to be known.
      if (/^(?:and|or|&|\+|,)(?:\s|$)/i.test(what) || /\s(?:and|or|&)$/i.test(what)) return null;
      // "By email", "on Slack": another way to reach them was named. Not this one.
      if (/\b(?:by|via|on|over|through|per|in)\s+(?:slack|e-?mail|mail|whatsapp|telegram|teams|discord|sms|text|linkedin|signal|imessage|messenger)\b/i.test(what)) return null;
      // A file on somebody else's laptop is not one of the owner's own.
      if (new RegExp(`(?:'s|’s|s)?\\s+${MACHINE}(?![\\p{L}\\p{N}])`, 'iu').test(what) && people.some((other) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(other.name.split(' ')[0]!)}(?:'s|’s|s|')?\\s+${MACHINE}(?![\\p{L}\\p{N}])`, 'iu').test(what))) return null;
      // A name that ends as a file's does is a file, whatever it begins with. Otherwise: not a thing that is
      // no file, and either named as a file or said with a verb that is said of files ("send Leo the tax
      // return"). "Give Leo a hand" and "pass Leo the word" stay what they are.
      const named = /\.[a-z0-9]{2,5}$/i.test(what);
      if (!named && (NO_GIFT.test(what) || NO_GIFT_LAST.test(what) || /^(?:it|this|that|these|those|them|one)$/i.test(what) || !(GIVE_FILE.test(found.verb) || FILE_WORD.test(what)))) continue;
      const to = who(found.names);
      if (to.length > 0) return { people: to, file: what };
    }
    return null;
  }

  // --- a job that changes hands ---

  /**
   * "Hand Dana's answer to Leo", "give this chase to Leo", "ask Leo for
   * Dana's answer back". It hands over what was named, and never picks a
   * job that was not meant: with several under way and none named, it asks.
   */
  function jobSaid(text: string): { did: string; run(): void } | null {
    const mine = jobs();
    if (!mine) return null;
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(new RegExp(`^${LEAD}`, 'iu'), '');
    for (const one of others().slice().sort((a, b) => b.name.length - a.name.length)) {
      const firstName = one.name.split(' ')[0]!;
      const alone = others().filter((other) => other.name.split(' ')[0]!.toLowerCase() === firstName.toLowerCase()).length === 1;
      for (const name of alone && firstName !== one.name ? [one.name, firstName] : [one.name]) {
        const them = `${escaped(name)}(?:(?:'s|’s|s|')?\\s+${MACHINE})?`;
        // Asking for it back.
        const back = new RegExp(`^(?:ask\\s+${them}\\s+for\\s+(.+?)\\s+back|(?:get|take)\\s+(.+?)\\s+back\\s+from\\s+${them})$`, 'iu').exec(said);
        if (back) {
          const what = (back[1] ?? back[2] ?? '').toLowerCase();
          const with_ = mine.rows().filter((row) => row.dir === 'out' && row.state === 'taken' && row.with === one.name);
          const meant = with_.filter((row) => row.what.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.length > 2 && !/^(?:the|answer|reply|signature)$/.test(word) && what.includes(word)));
          const row = meant.length === 1 ? meant[0]! : with_.length === 1 && /^(?:it|this|that|the job|the chase|my job)$/.test(what) ? with_[0]! : null;
          if (row) return { did: `Ask ${one.name} for a job back: ${row.what}`, run: () => mine.askBack(row.id) };
          return { did: 'Say what is with them.', run: () => { inbox.present('people-job', (stage) => stage.say(with_.length ? ['Which one? ', em(one.name), ' has ', em(with_.map((each) => each.what).join(', ')), '.'] : [em(one.name), ' has nothing of yours.'], 3600, { mood: 'confused' })); } };
        }
        // Handing one over. Only said with "hand", or with a word that says it is a job: "give Leo the deck" is a file.
        const over = new RegExp(`^(hand|hand over|pass|give|delegate)\\s+(.+?)\\s+(?:over\\s+)?to\\s+${them}$`, 'iu').exec(said) ?? new RegExp(`^(hand|give|delegate)\\s+${them}\\s+(.+)$`, 'iu').exec(said);
        if (!over) continue;
        const what = over[2]!.toLowerCase().replace(/\s+over$/, '');
        const vague = /^(?:it|this|that|this one|that one|the job|the chase|my job|my chase|this job|this chase)$/.test(what);
        const live = mine.mine();
        const named = live.filter((chase) => { const words = `${chase.name} ${chase.about}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 && !/^(?:the|and|for|with|from|about|this|that|our|his|her|their)$/.test(word)); return words.some((word) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(word)}(?![\\p{L}\\p{N}])`, 'iu').test(what)); });
        // "Hand" says a job. With any other verb the words must: otherwise it is a file, a word or an agent.
        if (!/^hand/i.test(over[1]!) && !/\b(?:job|chase)\b/.test(what) && !(named.length === 1 && /\b(?:answer|reply|signature)\b/.test(what))) continue;
        const chase = named.length === 1 ? named[0]! : vague && live.length === 1 ? live[0]! : null;
        if (chase) return { did: `Hand ${one.name} a job: ${chaseWhat(chase)}`, run: () => mine.hand(one, chase) };
        // Nothing of the kind is named, and nothing says it is a job: it may be a file or an agent that is handed over.
        if (!vague && named.length === 0 && !/\b(?:job|chase)\b/.test(what)) continue;
        return { did: 'Say which job is meant.', run: () => { inbox.present('people-job', (stage) => stage.say(live.length ? ['Hand over what? Name it: ', em(live.map((each) => chaseWhat(each)).join(', ')), '.'] : ['Nothing is under way that I could hand over.'], 4000, { mood: 'confused' })); } };
      }
    }
    return null;
  }

  // --- an agent, sent to somebody ---

  /**
   * "Send Tony to Leo", "share my agent Tony with Leo": one of the owner's
   * agents, by its name, and for whom. `none`: an agent was asked for by a
   * name that is none of theirs, and this is what to say. Null when the
   * words are about no agent.
   */
  function agentShared(text: string): { person: PeerPerson; agent?: { name: string; sentence: string }; none?: NotchPart[] } | null {
    if (!deps.agents) return null;
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(new RegExp(`^${LEAD}`, 'iu'), '');
    const verb = '(?:send|share|give|forward|pass|hand)';
    for (const one of others().slice().sort((a, b) => b.name.length - a.name.length)) {
      const first = one.name.split(' ')[0]!;
      const alone = others().filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) {
        const them = `${escaped(name)}(?:(?:'s|’s|s|')?\\s+${MACHINE})?`;
        const found = new RegExp(`^${verb}\\s+${them}\\s+((?:my|the)\\s+agent\\s+)?(.+)$`, 'iu').exec(said) ?? new RegExp(`^${verb}\\s+((?:my|the)\\s+agent\\s+)?(.+?)\\s+(?:to|with)\\s+${them}$`, 'iu').exec(said);
        if (!found) continue;
        const called = found[2]!.trim().replace(/^(?:called|named)\s+/i, '');
        const mine = deps.agents.list();
        const agent = mine.find((each) => each.name.toLowerCase() === called.toLowerCase());
        if (agent) return { person: one, agent };
        // Only when an agent was asked for in so many words: anything else under that name may be a file.
        if (!found[1]) return null;
        return { person: one, none: mine.length ? ['You have no agent called ', em(cap(called)), '. You have ', em(mine.map((each) => each.name).join(', ')), '.'] : ['You have no agent to send yet.'] };
      }
    }
    return null;
  }

  /**
   * Sends somebody one of the owner's agents: its name and the sentence it
   * was made from, and nothing else. Not how it was built here, not what it
   * has run, and not what it is trusted with: taken on, it is built anew on
   * their laptop and asks them first.
   */
  function shareAgent(to: PeerPerson, agent: { name: string; sentence: string }): void {
    inbox.present('people-agent', async (stage) => {
      const sentence = peerPlain(agent.sentence, PEER_AGENT_SENTENCE_MAX + 1);
      if (sentence.length > PEER_AGENT_SENTENCE_MAX) { await stage.say([em(agent.name), ' is made from a sentence too long to send. Say it to ', em(to.name), ' instead.'], 3800, { mood: 'sorry' }); return; }
      const id = crypto.randomUUID();
      // The sentence is for a contact who is not on a Pillow: they read it, and can say it to their own assistant.
      const sent = await sendOn(stage, {
        say: ['Sending ', em(agent.name), ' to ', em(to.name), ': ', beginning(sentence, 80), ...(sentence.length > 80 ? [] : ['…'])],
        back: ['Taken back. Nothing was sent.'], kind: 'people_agent', to: to.name, what: `Agent ${agent.name} sent to ${to.name}`,
      }, () => link.tell(to.id, peerNoteText(`An agent of mine, ${agent.name}: ${sentence}`, { kind: 'agent', id, name: agent.name, sentence })));
      if (!sent) return;
      if (!sent.ok) { await stage.say(sorry(sent), 3400, { mood: 'sorry' }); return; }
      store.setMeta(`agent-out:${id}`, JSON.stringify({ peer: to.id, name: agent.name }));
      await stage.say(sent.delivered ? ['Sent to ', em(to.name), '. I will tell you whether ', em(to.name), ' takes ', agent.name, ' on.'] : ['Sent. It waits until ', em(`${to.name}'s`), ` ${NOTCH_NAME} is on.`], 3000, { mark: 'check' });
    });
  }

  /** "Sam sends you Tony: Every Monday at 9:00, send Sam the numbers. Take Tony on?" */
  function agentOffered(item: PeerItem, from: PeerPerson, note: { id: string; name: string; sentence: string }): void {
    if (inbox.has(`people:agent:${note.id}`)) return;
    const sentence = /[.?!…]$/.test(note.sentence) ? note.sentence : `${note.sentence}.`;
    const says: NotchPart[] = [em(from.name), ' sends you ', em(note.name), ': ', sentence, ' Take ', note.name, ' on?'];
    inbox.add({
      id: `people:agent:${note.id}`, subject: `people:agent:${note.id}`, class: 'person', speaks: true,
      title: () => [em(from.name), ' sends you an agent: ', note.name],
      check: () => store.got(item.id)?.done !== true,
      play: async (stage) => {
        let yes: boolean;
        /** What the owner had before them when they said whether to take it on, and how they said it. */
        let asked: NotchActionAsked = { seen: 'line', how: 'pick' };
        // What it will do is read whole before it is taken on: on the line when it fits, on a sheet when it does not.
        if (says.map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('').length <= NOTCH_PEOPLE_LINE_MAX + 40) {
          const picked = await stage.choose(says, ['Take it on', 'Not now'], { who: from.name, mood: 'look' });
          if (picked.act !== 'pick' || typeof picked.index !== 'number') return 'waits';
          yes = picked.index === 0;
          asked = { seen: 'line', how: notchAskedHow(stage, 'pick') };
        } else {
          const first = await stage.offer([em(from.name), ' sends you an agent, ', em(note.name), '. Read what it does?'], 'read', { who: from.name, mood: 'look' });
          if (first.act !== 'yes') return 'waits';
          const id = stage.id();
          stage.put({ id, kind: 'sheet', say: [em(note.name), ', from ', em(from.name), `. Take ${note.name} on?`], who: from.name, mood: 'look', stay: true, no: 'not now', yes: 'take on', whole: true,
            blocks: [{ kind: 'paper', lines: [[sentence]] }, { kind: 'buttons', buttons: [{ id: 'no', label: 'Not now' }] }] });
          const answer = await stage.answer(id, ['yes', 'no', 'button']);
          if (answer.act === 'no') return 'waits';
          yes = answer.act === 'yes';
          asked = { seen: 'sheet', how: notchAskedHow(stage) };
        }
        // One that cannot be made here is not said yes to: the other side is told no.
        const can = yes && !!deps.agents;
        const told = await link.tell(item.from, peerNoteText(can ? `Yes, I took ${note.name} on.` : 'Not now.', { kind: can ? 'agent-yes' : 'agent-no', of: note.id }), { replyTo: item.id });
        // The yes that went to them in the owner's name (a no takes nothing on, and is not written down).
        if (can) deps.actions?.record({ kind: 'people_agent_yes', ref: `agent-in:${note.id}`, what: `Told ${from.name} you took their agent ${note.name} on`, target: from.name, asked, outcome: notchSentOutcome(told) });
        if (!told.ok) { await stage.say(['I could not tell ', em(from.name), ' now. It waits for you.'], 3200, { mood: 'sorry' }); return 'waits'; }
        store.done(item.id);
        void link.seen(item.id);
        if (!yes) { await stage.say(['Told ', em(from.name), ' not now.'], 2400, { who: from.name }); return 'settled'; }
        if (!can) { await stage.say(['I cannot make agents on this laptop. Told ', em(from.name), ' not now.'], 3600, { mood: 'sorry', who: from.name }); return 'settled'; }
        // Built here, anew, from the sentence that was just read: with its own name, and on the first rung.
        await stage.say(['Told ', em(from.name), '. I build it here now. It asks you first, like every new agent.'], 3400, { mark: 'check', who: from.name });
        if (!deps.agents!.take(note.sentence)) await stage.say(['I could not make an agent from that sentence.'], 3200, { mood: 'sorry' });
        return 'settled';
      },
    });
  }

  /** How an agent that was sent was taken. */
  function agentAnswered(id: string, yes: boolean, from: PeerPerson): void {
    let sent: { peer?: unknown; name?: unknown } | null = null;
    try { sent = JSON.parse(store.meta(`agent-out:${id}`) ?? 'null') as { peer?: unknown; name?: unknown } | null; } catch { sent = null; }
    // An answer to an offer that was not made to this person is nothing.
    if (!sent || sent.peer !== from.id || typeof sent.name !== 'string') return;
    store.setMeta(`agent-out:${id}`, null);
    const say: NotchPart[] = yes ? [em(from.name), ' took ', em(sent.name), ' on. On ', em(`${from.name}'s`), ' laptop it asks first, like every new agent.'] : [em(from.name), ' passed on ', em(sent.name), ' for now.'];
    news(`people:agent-end:${id}`, say, say, { person: true, who: from.name, ms: 4400 });
  }

  /** "Send this to Leo", "show Leo what I circled": the thing the notch still holds from the screen, and for whom. */
  function showed(text: string): PeerPerson | null {
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(new RegExp(`^${LEAD}`, 'iu'), '');
    const it = "(?:this|that|it|these|those|them|what i (?:just )?(?:circled|showed you|marked)|what i am showing you|the thing i (?:just )?circled)";
    const verb = '(?:send|show|share|forward|give|pass)';
    for (const one of others().slice().sort((a, b) => b.name.length - a.name.length)) {
      const first = one.name.split(' ')[0]!;
      const alone = others().filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) {
        const them = `${escaped(name)}(?:(?:'s|’s|s|')?\\s+${MACHINE})?`;
        if (new RegExp(`^${verb}\\s+${them}\\s+${it}$`, 'iu').test(said) || new RegExp(`^${verb}\\s+${it}\\s+(?:to|with)\\s+${them}$`, 'iu').test(said)) return one;
      }
    }
    return null;
  }

  /**
   * Shows somebody what the owner circled: what was read there, row by row,
   * with a few words for what it is and the program it was in. Words only:
   * no picture of the screen goes. It goes with the moment to take it back,
   * and the owner hears when it was seen.
   */
  function sendLook(to: PeerPerson): void {
    const held = deps.look?.() ?? null;
    inbox.present('people-look', async (stage) => {
      if (!held) { await stage.say(['Show me the thing first. Circle it, then say send this to ', em(to.name), '.'], 3800, { mood: 'confused' }); return; }
      // As it was read, row by row, every cell cleaned: what cannot be seen does not travel.
      const text = held.rows.map((cells) => cells.map((cell) => peerPlain(cell, NOTCH_PEOPLE_TEXT_MAX)).filter(Boolean).join(' | ')).filter(Boolean).join('\n');
      const what = peerPlain(held.what, PEER_LOOK_WHAT_MAX);
      const app = peerPlain(held.app, PEER_LOOK_APP_MAX);
      // What goes is what was read, whole. Too much to be read on the other notch is not cut: it is said.
      if (!text || !what) { await stage.say(['I could not read what you circled. Show me again.'], 3400, { mood: 'sorry' }); return; }
      if (text.length > NOTCH_PEOPLE_TEXT_MAX) { await stage.say(['That is more than I can show ', em(to.name), ' in one go. Circle less of it.'], 3800, { mood: 'sorry' }); return; }
      const sent = await sendOn(stage, {
        say: ['Showing ', em(to.name), ' what you circled', ...(app ? [' in ', app] : []), ': ', em(what), '…'],
        back: ['Taken back. Nothing was sent.'], kind: 'people_share', to: to.name, what: `Showed ${to.name} what was circled${app ? ` in ${app}` : ''}`,
      }, () => link.tell(to.id, peerNoteText(text, { kind: 'look', what, app })));
      if (!sent) return;
      if (!sent.ok) { await stage.say(sorry(sent), 3400, { mood: 'sorry' }); return; }
      store.sent({ id: sent.id, to: to.id, kind: 'tell', words: what });
      await stage.say(sent.delivered ? ['Sent to ', em(to.name), '. I will tell you when it is seen.'] : ['Sent. It waits until ', em(`${to.name}'s`), ` ${NOTCH_NAME} is on.`], 2800, { mark: 'check' });
    });
  }

  /** The rule for one person, when it is said: whose, and what it is to be. */
  // --- roles ---

  /**
   * A role for each person of the organisation. The owner, 3 December 2026: "Every person in the organization
   * probably should have a role, right? [...] when I say, 'get the reply from support', then it knows the
   * support is" whoever it is. It had started chasing a name it did not know.
   *
   * A role is a word or two the owner gives somebody on this machine ("support", "design", "customer
   * success"). It is his own name for what they do: it is kept here (`role:<id>`) and told to nobody. Said
   * where a name would stand, it is that person: "tell support the server is down", "send the deck to
   * design", "get the reply from support". Two people with one role are both meant.
   */
  const roleOf = (one: PeerPerson): string => store.meta(`role:${one.id}`) ?? '';
  const withRole = (word: string): PeerPerson[] => {
    const low = word.trim().toLowerCase().replace(/^(?:the|our|my)\s+/, '').replace(/\s+(?:team|people|person|guys?|folks|lead|contact|desk)$/, '');
    return low ? others().filter((one) => roleOf(one).toLowerCase() === low) : [];
  };
  /** Words that are no role: they stand where a name would for other reasons, or name everybody. */
  const NOT_A_ROLE = new Set(['it', 'me', 'him', 'her', 'them', 'us', 'you', 'this', 'that', 'these', 'those', 'everyone', 'everybody', 'all', 'team', 'nobody', 'one', 'here', 'there', 'late', 'busy', 'out', 'in', 'away', 'back', 'ready', 'right', 'wrong', 'sick', 'off', 'on',
    'everything', 'anything', 'nothing', 'something', 'stuff', 'things']);
  /**
   * A time at the end: "Leo handles it today" says what Leo does today, and gives no role. Only at the end, or all
   * of it: "weekend support" and "morning shift" are roles.
   */
  const ROLE_TIME = /(?:^|\s)(?:today|tonight|tomorrow|now|yesterday|this (?:week|month|morning|afternoon|evening)|next week|this|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/;
  /**
   * Where somebody is, never what they do (the owner, 9 December 2026: "Leo is in the office", "Anna is on
   * reception" had set a role). A place word is no role however it is said, with the word "role" too.
   */
  const ROLE_PLACE = /^(?:(?:at|in|on|from|the|our|my|front|back|head|home|main|ground|top|first|second)\s+)*(?:offices?|reception|desks?|home|buildings?|downstairs|upstairs|lobby|warehouses?|kitchen|floors?|sites?|hq|headquarters|outside|inside|abroad|garage|basement|canteen|meeting rooms?|rooms?)(?:\s+(?:downstairs|upstairs|outside|inside|here|there))?$/;
  /**
   * What somebody is in charge of that is a role, after "handles", "is in charge of", "is responsible for": the
   * roles people have (`ROLE_KNOWN`), and the work of an office ("Leo handles invoices"). Anything else ("Leo
   * handles drinks", "Leo is responsible for the delay") says something about Leo, and needs the word "role" to be
   * one (the reviews of 9 December 2026).
   */
  const CHARGE_WORK = '(?:invoices|invoicing|refunds|returns|orders|payments|accounts|accounts payable|accounts receivable|contracts|hiring|onboarding|complaints|customer complaints|customers|clients|bookings|scheduling|purchasing|inventory|deliveries|suppliers|vendors|support tickets|tickets|expenses|taxes|bookkeeping)';
  /** Roles that are set by a plain "Leo is support": the ones people have. Any other word needs "role" said ("Leo's role is field tech"). */
  const ROLE_KNOWN = '(?:customer support|customer success|customer service|support|success|sales|design|designer|finance|accounting|accountant|bookkeeping|legal|lawyer|marketing|engineering|engineer|developer|development|dev|product|ops|operations|hr|recruiting|admin|assistant|ceo|cto|cfo|coo|founder|intern|manager|pm|qa|testing|billing|payroll|security|data|research|content|social|pr|press|partnerships|procurement|logistics|shipping)';
  /** The roles that are also a department somebody is in: "Leo is in sales". */
  const ROLE_DEPARTMENT = /^(?:sales|marketing|finance|hr|engineering|legal|operations|ops|product|design|support|accounting|research|procurement|logistics|recruiting|customer success|customer support|customer service|partnerships|content|billing|shipping|bookkeeping|payroll)$/i;
  const ROLE_TAIL = '(?:\\s+(?:team|people|person|guys?|folks|lead|contact|desk))?';
  /** A role as it is kept: lower case, one space between words, no article. Null when it is none. */
  const roleWord = (text: string): string | null => {
    const role = peerPlain(text, NOTCH_PEOPLE_ROLE_MAX + 1).toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:the|our|my|a|an)\s+/, '').replace(/\s+(?:person|guy|lead|contact)$/, '').replace(/\s+/g, ' ').trim();
    if (role.length < 2 || role.length > NOTCH_PEOPLE_ROLE_MAX || !/^[\p{L}\p{N}][\p{L}\p{N} &/-]*$/u.test(role) || NOT_A_ROLE.has(role)) return null;
    if (ROLE_PLACE.test(role) || ROLE_TIME.test(role) || NOT_A_ROLE.has(role.split(' ')[0]!)) return null;
    // A role that is somebody's name here would make the name mean two people.
    if (others().some((one) => one.name.toLowerCase() === role || one.name.split(' ')[0]!.toLowerCase() === role)) return null;
    return role;
  };
  /**
   * A role given to somebody, or taken away (`role` empty):
   *
   *   "Leo's role is support"       "the role of Leo is field tech"      "give Leo the role of design"
   *   "Leo is support"              "Leo is our designer"                "Leo does sales"
   *   "make Leo our accountant"     "Leo has no role"                    "remove Leo's role"
   *
   * With the word "role" any word or two is one, and so after "handles", "is in charge of", "is responsible for"
   * ("Leo handles invoices"). Otherwise only the roles people have (`ROLE_KNOWN`): "Leo is late" and "Leo is the
   * best" say something about Leo, and are an instruction like any other. Where somebody is, or what they do
   * today, is never a role (the owner, 9 December 2026): "Leo is in the office", "Anna is on reception", "Leo is
   * the admin today".
   */
  function roleSaid(text: string): { person: PeerPerson; role: string } | null {
    // "Leo is support now", as the line that set it says it back: the "now" is no part of the role.
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(new RegExp(`^${LEAD}`, 'iu'), '').replace(/,?\s+now$/i, '');
    for (const one of others().slice().sort((a, b) => b.name.length - a.name.length)) {
      const first = one.name.split(' ')[0]!;
      const alone = others().filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) {
        const them = escaped(name);
        if (new RegExp(`^(?:${them} has no role|(?:remove|clear|forget|delete) ${them}(?:'s|’s) role|${them}(?:'s|’s) role is (?:none|nothing))$`, 'iu').test(said)) return { person: one, role: '' };
        const named = new RegExp(`^(?:${them}(?:'s|’s) role is|the role of ${them} is|(?:set|make|change) ${them}(?:'s|’s) role (?:to|as)|give ${them} the role(?: of)?|${them} has the role(?: of)?)\\s+(.+)$`, 'iu').exec(said);
        if (named) { const role = roleWord(named[1]!); return role ? { person: one, role } : null; }
        const plain = new RegExp(`^(?:${them} (?:is|does|handles|runs|leads|covers|is in|is on|works in|works on|is in charge of|is responsible for)|make ${them}|set ${them} as)\\s+((?:(?:our|the|my)\\s+)?${ROLE_KNOWN}${ROLE_TAIL})$`, 'iu').exec(said);
        // "Leo is on call": the on-call duty is his role.
        if (new RegExp(`^${them} is on call$`, 'iu').test(said)) return { person: one, role: 'on call' };
        if (plain) {
          // "Leo is on support" (on call for it) and "Leo is on the support team" are roles; "Leo is on payroll" is
          // somebody paid (the reviews of 9 December 2026).
          if (new RegExp(`^${them} is on `, 'iu').test(said) && /^(?:(?:our|the|my)\s+)?payroll$/i.test(plain[1]!)) return null;
          // "Leo is in sales" is a department; "Leo is in testing" or "in security" may be where he is, or what is
          // happening to him: "is in" only with a department (`ROLE_DEPARTMENT`).
          if (new RegExp(`^${them} (?:is in|works in) `, 'iu').test(said) && !ROLE_DEPARTMENT.test(plain[1]!.replace(/^(?:our|the|my)\s+/i, '').replace(/\s+(?:team|people|folks|guys?)$/i, ''))) return null;
          const role = roleWord(plain[1]!.replace(/\s+(?:team|people|folks|desk|guys?)$/i, ''));
          return role ? { person: one, role } : null;
        }
        // "Leo handles invoices": what somebody is in charge of is a role, when it is a role people have or the
        // work of an office (`CHARGE_WORK`), with no article before it ("Leo handles the meeting" is one meeting).
        const charge = new RegExp(`^${them} (?:handles|is in charge of|is responsible for)\\s+(${ROLE_KNOWN}|${CHARGE_WORK})$`, 'iu').exec(said);
        if (charge) {
          const role = roleWord(charge[1]!);
          return role ? { person: one, role } : null;
        }
      }
    }
    return null;
  }
  /**
   * Gives the role, or takes it away. A role he already gave is replaced only after one question (the owner, 9
   * December 2026: an everyday sentence had overwritten a role without a word): it is a question about his own
   * list, put to him, and anything but the first pick keeps the role there was.
   */
  function setRole(who: PeerPerson, role: string): void {
    const was = roleOf(who);
    const keep = (): void => {
      store.setMeta(`role:${who.id}`, role || null);
      inbox.refresh();
      // That a role was set, never which or whose.
      log(`[notch] a role was ${role ? 'given to' : 'taken from'} somebody of the organisation`);
    };
    const said = (): NotchPart[] => (role
      ? [em(who.name), ' is ', em(role), ' now. Say "tell ', role, ' …" and it goes to ', em(who.name), '.']
      : was ? [em(who.name), ' has no role now.'] : [em(who.name), ' had no role.']);
    // A new role, the same one again, or none: at once.
    if (!role || !was || was.toLowerCase() === role.toLowerCase()) {
      keep();
      inbox.present('people-role', (stage) => stage.say(said(), 4200, { mark: 'check', who: who.name }));
      return;
    }
    inbox.present('people-role', async (stage) => {
      const answer = await stage.choose([em(who.name), ' is ', em(was), '. Make ', em(who.name), ' ', em(role), ' instead?'], [`Make it ${role}`, `Keep ${was}`], { who: who.name });
      // Anything but the first pick: the role there is stays.
      if (answer.act !== 'pick' || answer.index !== 0) return;
      // Changed meanwhile, by another sentence: nothing is done, and that is said.
      const now = roleOf(who);
      if (now !== was) {
        await stage.say(now ? [em(who.name), ' is ', em(now), ' now. Nothing changed.'] : [em(who.name), ' has no role now. Nothing changed.'], 3600, { who: who.name });
        return;
      }
      keep();
      await stage.say(said(), 4200, { mark: 'check', who: who.name });
    });
  }

  /**
   * A sentence with a role where a name would stand, with the names put there: "tell support the server is
   * down" is "tell Leo the server is down", and with two people of that role "tell Leo and Anna ...". Only
   * where the role is who something goes to or comes from (the owner's review, 9 December 2026: "send data to
   * Anna" went to whoever is data):
   *
   *   - right after a verb that speaks to a person ("tell", "ask", "remind"), when what follows can follow a name;
   *   - right after a verb that hands something over ("send", "give", "forward", "show") only when the thing
   *     comes next ("send support the deck"): in "send data to Anna" the role word is the thing;
   *   - after "to", "from" or "with" at the end of what is said, only where the sentence before it hands
   *     something over ("send it to sales"), asks for something ("get the reply from support") or wants a time
   *     ("find a time with support"). "Moving the reports to data today" is left as it was.
   *
   * So "send design files to Leo", "I want to support the team" and "ask Leo for support" are left as they are.
   * The names go in as they are: a "$" in a name is not read as a pattern.
   */
  function withRoles(text: string): string {
    const roles = [...new Set(others().map((one) => roleOf(one).toLowerCase()).filter(Boolean))].sort((a, b) => b.length - a.length);
    if (roles.length === 0) return text;
    const after = "(?=\\s*(?:$|[,.:;!?]|\\s(?:the|a|an|my|our|this|that|these|those|his|her|their|its|i|i'm|i’m|we|he|she|they|it|if|whether|to|about|for|when|what|how|why|where|who|hi|hello|thanks|yes|no|please|and|is|are|was|know|see|have|\\d+)\\b))";
    const thingNext = "(?=\\s+(?:the|a|an|my|our|this|that|these|those|his|her|their|its|some|all|both|hi|hello|thanks|\\d+)\\b)";
    const ends = '(?=\\s*(?:$|[,.;:!?]|\\s(?:and|then|please|now|today|tomorrow|tonight|by|on|before|at|this|next)\\b))';
    /** What has to come before "to", "from" and "with" in the same sentence for the role after it to be a person. */
    // What has to open the clause the preposition is in, for the role after it to be a person: a verb that hands
    // something over ("send it to sales"), one that asks for something ("get the reply from support"); for "with",
    // a time wanted anywhere in it ("find a time with support"). The clause begins after the last comma, "and",
    // "then", or "tell Leo to": in "tell Leo to move the reports to data" it is "move the reports", which hands
    // nothing over (the review of 9 December 2026).
    const opens: Record<string, RegExp> = {
      to: /^(?:send|forward|give|show|pass|hand|share|mail|email|e-mail|write|reply|introduce|message|text|ping)\b/iu,
      from: /^(?:get|fetch|grab|bring|pull|request|chase|hear|wait)\b/iu,
    };
    const timeWith = /\b(?:time|times|slot|slots|meeting|call|sync|chat|catch[- ]?up|minutes?|mins?|hour|meet|talk|speak|share|check|book|schedule|arrange)\b/iu;
    const clauseOf = (before: string): string => {
      const cut = before.split(/[.;!?,]|\b(?:and|then|but|so)\b|\b(?:tell|ask|remind|let|get|want|need|like)\s+(?:\S+\s+)?to\b/iu).pop() ?? '';
      return cut.trim().replace(new RegExp(`^${LEAD}`, 'iu'), '').replace(/^(?:just|also|now|then)\s+/iu, '');
    };
    const licensed = (how: string, clause: string): boolean => {
      if (how === 'with') return timeWith.test(clause);
      // Spoken of rather than sent: "write a note about switching to data", "get away from research". A verb in
      // -ing right before the word ("we are moving to"), not a thing that ends so ("the meeting notes to",
      // "the pricing to", "send pricing to").
      const last = clause.split(/\s+/).at(-1) ?? '';
      if (/\b(?:about|away)\b/iu.test(clause.split(/\s+/).slice(1).join(' '))) return false;
      const words = clause.split(/\s+/);
      if (/\p{L}{3,}ing$/iu.test(last) && !/thing$/iu.test(last) && words.length > 2
        && !/^(?:the|a|an|my|our|your|this|that|these|those|his|her|their|its|some|all|every|each|new|latest|last)$/iu.test(words.at(-2) ?? '')) return false;
      return opens[how]!.test(clause);
    };
    let said = text;
    for (const role of roles) {
      const them = namesOf(withRole(role));
      const word = `(?:(?:the|our|my)\\s+)?${escaped(role)}${ROLE_TAIL}(?![\\p{L}\\p{N}'’-])`;
      said = said.replace(new RegExp(`(\\b(?:tell|ask|message|ping|remind|let|chase)\\s+)${word}${after}`, 'giu'), (_all, verb: string) => `${verb}${them}`);
      said = said.replace(new RegExp(`(\\b(?:send|give|forward|show)\\s+)${word}${thingNext}`, 'giu'), (_all, verb: string) => `${verb}${them}`);
      said = said.replace(new RegExp(`(\\b(to|from|with)\\s+)${word}${ends}`, 'giu'), (all: string, lead: string, how: string, at: number, whole: string) => {
        return licensed(how.toLowerCase(), clauseOf(whole.slice(0, at))) ? `${lead}${them}` : all;
      });
    }
    return said;
  }

  function ruled(text: string): { person: PeerPerson; to: 'answers' | 'asks' } | null {
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(new RegExp(`^${LEAD}`, 'iu'), '');
    for (const one of others().slice().sort((a, b) => b.name.length - a.name.length)) {
      const first = one.name.split(' ')[0]!;
      const alone = others().filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) {
        const them = `${escaped(name)}(?:(?:'s|’s|s|')?\\s+${MACHINE})?`;
        const answers = [`(?:let|allow)\\s+${them}\\s+(?:have|get)\\s+answers\\s+without\\s+asking(?:\\s+me)?`, `answer\\s+${them}(?:(?:'s|’s)\\s+questions)?\\s+(?:yourself|by yourself|without\\s+asking(?:\\s+me)?)`,
          `(?:do not|don't|stop)\\s+ask(?:ing)?\\s+me\\s+(?:for|about|before\\s+(?:you\\s+)?answer(?:ing)?)\\s+${them}`];
        const asks = [`(?:always\\s+)?ask\\s+me\\s+(?:every\\s+time\\s+)?(?:for|about|before\\s+(?:you\\s+)?answer(?:ing)?)\\s+${them}(?:\\s+every\\s+time)?`, `${them}\\s+(?:asks|should ask|must ask)\\s+(?:me\\s+)?every\\s+time`];
        if (answers.some((one) => new RegExp(`^${one}$`, 'iu').test(said))) return { person: one, to: 'answers' };
        if (asks.some((one) => new RegExp(`^${one}$`, 'iu').test(said))) return { person: one, to: 'asks' };
      }
    }
    return null;
  }

  /** The words for a time that is wanted: "a slot", "30 minutes", "a call". */
  const TIME_WORD = '(?:times?|slots?|meeting|call|catch[- ]?up|sync|chat|minutes?|mins?|hour|half an hour)';
  /** A verb that wants one: "find", "book", "set up", "I need", "can I have". */
  const TIME_WANTS = "(?:find|get|book|schedule|set\\s*up|arrange|plan|organi[sz]e|fix|grab|need|want|(?:would|['’]d)\\s+like|(?:(?:can|could|may)\\s+(?:i|we)|let['’]?s|let\\s+us|(?:want|need|like)\\s+to)\\s+have)";
  /** What cannot stand between that verb and the time: it makes the time one there already is ("my", "the"), or the verb's thing something else ("the notes from"). */
  const TIME_NOT_NEW = '(?:the|my|our|your|his|her|their|its|that|this|these|those|to|from|of|for|in|into|on|at|about|after|before|during|with|and|or|not|no|if|when|what|how|why|who)';
  /** "Find a time", "get me 30 minutes", "book a quick call": a time that is asked for, as a new one. */
  const TIME_WANTED = `\\b${TIME_WANTS}(?:\\s+(?:me|us))?(?:\\s+(?!${TIME_NOT_NEW}\\b)[\\p{L}\\p{N}'’-]+){0,3}?\\s+${TIME_WORD}\\b`;
  /** How one person is named in a sentence: by the whole name, and by the first when nobody else here has it. */
  const calledAs = (one: PeerPerson, people: readonly PeerPerson[]): string[] => {
    const first = one.name.split(' ')[0]!;
    const alone = people.filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
    return (alone && first !== one.name ? [one.name, first] : [one.name]).map((name) => `(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}'’])`);
  };
  /** Who is named together with somebody in a sentence: "Leo and Anna", "Anna, Leo and Sam", "Leo & Anna". */
  const namedWith = (said: string, one: PeerPerson): PeerPerson[] => {
    const all = others();
    const join = '\\s*(?:,\\s*(?:(?:and|or)\\s+)?|\\s(?:and|or)\\s+|&|\\+)\\s*';
    return all.filter((other) => other.id !== one.id && calledAs(one, all).some((a) => calledAs(other, all).some((b) => new RegExp(`${a}${join}${b}|${b}${join}${a}`, 'iu').test(said))));
  };
  /** "My meeting with Leo", "the 3 pm call with Leo", "tomorrow's sync with Leo": a meeting with them that there already is. */
  const meetingThereIs = (said: string, one: PeerPerson): boolean => calledAs(one, others()).some((them) =>
    new RegExp(`\\b(?:the|my|our|your|that|this|his|her|their|(?:today|tonight|tomorrow|yesterday|(?:mon|tues|wednes|thurs|fri|satur|sun)day|week|month)['’]s)\\s+(?:[\\p{L}\\p{N}:.-]+\\s+){0,2}?(?:meeting|call|catch[- ]?up|sync|chat|appointment|1:1|one[- ]on[- ]one)\\s+with\\s+${them}`, 'iu').test(said));

  /**
   * The part of a sentence that says whom it is for, before what they are told begins: after "tell", "ask",
   * "message", "ping", "remind" the names and what joins them ("tell Leo as well as Anna ..."); otherwise up to
   * "know", "hear", "that", "if", "whether" or a colon ("I need Leo and also Anna to know ...").
   */
  const addresseeSlot = (said: string): string => {
    const all = others();
    const names = all.flatMap((one) => calledAs(one, all));
    // The first verb that goes to a person with a name right after it, wherever the sentence begins ("ok so tell
    // Leo ...", "email Leo ...").
    const join = '(?:\\s*,|\\s*&|\\s+(?:and|or|plus|also|too|both|as well as|as well|along with|together with)(?![\\p{L}]))*\\s*';
    const run = new RegExp(`^(?:both\\s+)?(?:(?:${names.join('|') || '(?!)'})${join})+`, 'iu');
    // Not a verb inside the words: "let Leo know I will email Anna too" (the review of 9 December 2026). Only one
    // before where the words begin ("know", "hear", "that", "if", "whether", a colon).
    // Where the words begin: the first marker after the first name ("if you can, tell Leo and also Anna ..." begins
    // its words after the names, not at "if").
    const firstName = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join('|') || '(?!)'})`, 'iu').exec(said);
    const after = firstName ? firstName.index : 0;
    const marker = /\b(?:know|hear|that|if|whether)\b|:/iu.exec(said.slice(after));
    const content = marker ? { index: after + marker.index } : null;
    for (const lead of said.matchAll(/(?<![\p{L}\p{N}])(?:tell|ask|message|ping|remind|chase|let|send|email|e-mail|mail|forward|give|show|text|dm|write|say)\s+/giu)) {
      if (content && lead.index >= content.index) break;
      const end = lead.index + lead[0].length;
      const names_ = run.exec(said.slice(end));
      // From the verb: a name in a clause before it ("if Anna also comes, tell Leo ...") is in the words.
      if (names_) return said.slice(lead.index, end + names_[0].length);
    }
    // No verb: from the last clause before where the words begin that has a name in it, not a clause of its own
    // before it ("if Anna also comes, I need Leo to know ...").
    const upTo = said.slice(0, content ? content.index : said.length);
    const clauses = upTo.split(/(?<=[,;])/u);
    const named = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join('|') || '(?!)'})`, 'iu');
    let at = clauses.length - 1;
    while (at > 0 && !named.test(clauses[at]!)) at -= 1;
    return clauses.slice(at).join('');
  };
  /**
   * "Leo and also Anna", "Leo as well as Anna", "Leo, Anna too": somebody who is added to the ones a word is for.
   * Only in the place that says whom it is for (`addresseeSlot`): a name in what they are told is not somebody it
   * is for, whatever stands beside it. "Let Leo know I met Anna and Dana too" is for Leo (the owner's review, 9
   * December 2026, C11).
   */
  /**
   * Somebody added at the very end, after a comma, once the words are said: "let Leo know I am late, Anna too",
   * "..., and also Anna", "..., Anna as well." (the owner, 9 December 2026: his examples of 3 December stand). Only
   * at the end and after a comma: "let Leo know I met Anna and Dana too" and "let Leo know Anna, Dana too, were
   * late" are words about them. `at`: where the addition begins, so that it is not sent as part of the words.
   */
  const trailingAddition = (said: string): { person: PeerPerson; at: number } | null => {
    const all = others();
    for (const one of all) {
      for (const them of calledAs(one, all)) {
        const found = new RegExp(`\\s*,\\s*(?:and\\s+)?(?:(?:also\\s+)(?:to\\s+)?(${them})|(${them})\\s*,?\\s+(?:too|as well|also))\\s*[.!?]*\\s*$`, 'iu').exec(said);
        if (!found) continue;
        // A name that is also a word ("Will", "May", "Bill") is a name only with its capital, as `peopleNamed`
        // reads it: "..., will too" is words (the review of 9 December 2026).
        const written = found[1] ?? found[2] ?? '';
        if (WORD_NAMES.has(written.toLowerCase()) && !/^\p{Lu}/u.test(written)) continue;
        return { person: one, at: found.index };
      }
    }
    return null;
  };
  /**
   * Everybody added at the end, one after the other ("..., Anna too, Dana too"), and where the additions begin.
   * Null when nobody is.
   */
  const additionsAtEnd = (said: string): { people: PeerPerson[]; at: number } | null => {
    const people: PeerPerson[] = [];
    let rest = said;
    for (let found = trailingAddition(rest); found; found = trailingAddition(rest)) {
      if (!people.some((one) => one.id === found!.person.id)) people.unshift(found.person);
      rest = rest.slice(0, found.at);
    }
    return people.length > 0 ? { people, at: rest.length } : null;
  };
  /**
   * Somebody added at the end by a first name of somebody here, and not as anybody here: a whole name nobody here
   * has ("..., Anna Bianchi too" when the Anna here is Anna Rossi), 'other'; or a first name two people here have,
   * 'unclear'. Null otherwise: a word that is nobody's name ("..., London too", "..., Bob too") stays in the
   * words, as before (the reviews of 9 December 2026).
   */
  const unknownAddition = (said: string): 'other' | 'unclear' | null => {
    const rest = beforeAdditions(said);
    const name = "\\p{Lu}[\\p{L}'’-]*(?:\\s+\\p{Lu}[\\p{L}'’-]*)?";
    const found = new RegExp(`,\\s*(?:and\\s+)?(?:also\\s+(?:to\\s+)?(${name})|(${name})\\s*,?\\s+(?:too|as well|also))\\s*[.!?]*\\s*$`, 'u').exec(rest);
    const who = (found?.[1] ?? found?.[2] ?? '').trim();
    if (!who) return null;
    const first = who.split(/\s+/)[0]!.toLowerCase();
    const sharing = others().filter((one) => one.name.split(' ')[0]!.toLowerCase() === first);
    if (sharing.length > 1) return 'unclear';
    return sharing.length === 1 && who.includes(' ') ? 'other' : null;
  };
  /** The sentence before what was added at its end: what names are read in, and what the words come from. */
  const beforeAdditions = (said: string): string => { const added = additionsAtEnd(said); return added ? said.slice(0, added.at) : said; };
  /** The words without the additions at their end that are for these people: "I am late, Anna too" is "I am late". */
  const withoutAddition = (words: string, added: readonly PeerPerson[]): string => {
    // However the model wrote it: after a comma, a full stop, a semicolon, a dash or in brackets ("I am late. Anna
    // too.", "I am late (Anna too)").
    const all = others();
    const names = added.flatMap((one) => calledAs(one, all));
    if (names.length === 0) return words.trim();
    const them = `(?:${names.join('|')})`;
    // A dash only with a space before it ("Jo-Anna" is a name), a run of marks taken whole ("I am late -- Anna too"),
    // and one class at the end: no backtracking through long runs of spaces (the review of 9 December 2026).
    const tail = new RegExp(`(?:^|(?:\\s*[,.;(]|\\s+[\\-–—])[\\s,.;(\\-–—]*(?:and\\s+)?|\\s+and\\s+(?=also\\s))(?:(?:also\\s+)(?:to\\s+)?${them}|${them}\\s*,?\\s+(?:too|as well|also))[\\s).!?]*$`, 'iu');
    // A separator is needed: "I miss Anna too" is words. Words that are only the addition are none.
    // No more than is ever taken in: the search stays short whatever the model wrote.
    let rest = words.slice(0, NOTCH_PEOPLE_TEXT_MAX).trimEnd();
    for (let cut = tail.exec(rest); cut && rest; cut = tail.exec(rest)) rest = rest.slice(0, cut.index).trimEnd();
    return rest.trim();
  };
  const addedIn = (said: string, one: PeerPerson): boolean => {
    if (additionsAtEnd(said)?.people.some((each) => each.id === one.id)) return true;
    const all = others();
    const slot = addresseeSlot(beforeAdditions(said));
    const rest = all.filter((other) => other.id !== one.id).flatMap((other) => calledAs(other, all));
    return calledAs(one, all).some((them) =>
      new RegExp(`${them}\\s*,?\\s+(?:too|as well|also)(?![\\p{L}])|\\b(?:and\\s+)?also\\s+(?:(?:to|for)\\s+)?${them}`, 'iu').test(slot)
      || (rest.length > 0 && new RegExp(`(?:${rest.join('|')})\\s*,?\\s+(?:as well as|along with|together with|plus|and also)\\s+(?:(?:to|for)\\s+)?${them}`, 'iu').test(slot)));
  };
  /**
   * Whether a word that was read as for several is for each of them: they
   * stand in one list ("Leo and Anna", "Leo, Anna and Dana"), or are added
   * to it by a word ("... and Dana too", "also Dana"). Somebody who is only
   * spoken of in the words ("let Leo know that Anna lost her keys", "tell
   * Leo that Anna and Dana are late") is not somebody they are for. So: the
   * people fall into lists, and all lists but one have to be added.
   */
  const forEachOf = (said: string, people: readonly PeerPerson[]): boolean => {
    const top = new Map<string, string>(people.map((one) => [one.id, one.id]));
    const of = (id: string): string => { let at = id; while (top.get(at) !== at) at = top.get(at)!; return at; };
    // Lists are read before what was added at the end: "I met Dana, Anna too" does not put Dana beside Anna.
    const head = beforeAdditions(said);
    for (const one of people) for (const other of namedWith(head, one)) if (top.has(other.id)) top.set(of(other.id), of(one.id));
    const lists = new Set(people.map((one) => of(one.id)));
    let plain = 0;
    for (const list of lists) if (!people.some((one) => of(one.id) === list && addedIn(said, one))) plain += 1;
    return plain <= 1;
  };
  /**
   * Whether somebody is named in a list with a first name that several
   * people here have, and that is not said as a whole name: "Leo and Anna",
   * with Anna Rossi and Anna Bianchi here. Which of them is meant is not
   * known, so the sentence is for neither, and not for the other alone.
   */
  const besideUnclear = (said: string, one: PeerPerson): boolean => {
    const all = others();
    const join = '\\s*(?:,\\s*(?:(?:and|or)\\s+)?|\\s(?:and|or)\\s+|&|\\+)\\s*';
    const firsts = new Map<string, string[]>();
    for (const each of all) {
      const [first, ...rest] = each.name.split(' ');
      firsts.set(first!.toLowerCase(), [...(firsts.get(first!.toLowerCase()) ?? []), rest.join(' ')]);
    }
    for (const [first, rests] of firsts) {
      if (rests.length < 2) continue;
      const whole = rests.filter((rest) => rest.length > 0).map(escaped);
      const bare = `(?<![\\p{L}\\p{N}])${escaped(first)}(?![\\p{L}\\p{N}'’])${whole.length ? `(?!\\s+(?:${whole.join('|')})(?![\\p{L}\\p{N}]))` : ''}`;
      if (calledAs(one, all).some((them) => new RegExp(`${them}${join}${bare}|${bare}${join}${them}`, 'iu').test(said))) return true;
    }
    return false;
  };

  /**
   * A time that is wanted with somebody: with whom, and for how long.
   *
   *   "find a time with Leo"                "find 30 minutes with Leo this week"
   *   "when are Leo and I both free"        "set up a meeting with Leo"
   *   "book an hour with Leo"               "get a slot with Leo"
   *
   * Only a sentence that asks for a time to be found: a verb that wants one
   * and then the time, as a new one ("a slot", "30 minutes", "an hour").
   * The owner's free times go to the other machine on this, so a sentence
   * that only has "meeting", "call" or "chat" and "with Leo" in it is not
   * enough: "cancel my meeting with Leo tomorrow", "I have a call with Leo
   * at 3, what should I prepare", "what did I discuss in the call with Sam"
   * and "paste the link into the chat with Leo" each began a comparing of
   * calendars (the audit of 1 December 2026). Those are for the assistant.
   *
   * Not a word to Leo ("ask Leo when he is free" is a question for Leo), and
   * not more than one person. And not an entry for the owner's own calendar:
   * "put a meeting with Sam on my calendar for Friday" asks for something to
   * be written down here, at a time the owner already has, and nothing of it
   * is for Sam's machine. It used to start a comparing of the two calendars.
   */
  function timed(text: string): { person: PeerPerson; minutes: number } | null {
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
    if (/^(?:(?:please|ok|okay|hey|jarvis|pillow)[,\s]+)*(?:tell|ask|message|ping|send|give|share|forward)\b/i.test(said)) return null;
    if (calendarEntry(said)) return null;
    const people = others().slice().sort((a, b) => b.name.length - a.name.length);
    // A question about a time ("did you find a time with Leo", "how do I book a call with Leo") and a time that is not wanted ("don't book a call with Leo") ask for none.
    const asksForNone = /^(?:(?:please|ok|okay|hey|jarvis|pillow|so|and|but)[,\s]+)*(?:did|do|does|have|has|had|was|were|is|are|am|what|why|who|whom|whose|which|how|where)\b/i.test(said) || /\b(?:don['’]?t|do\s+not|never|not|no\s+need)\b/i.test(said);
    for (const one of people) {
      for (const them of calledAs(one, people)) {
        const withThem = !asksForNone && (new RegExp(`${TIME_WANTED}.*\\bwith\\s+${them}`, 'iu').test(said) || new RegExp(`\\bwith\\s+${them}\\b.*${TIME_WANTED}`, 'iu').test(said));
        const bothFree = new RegExp(`\\bwhen\\s+(?:are|am|is|can|could)\\b.*${them}.*\\b(?:free|meet|available)\\b`, 'iu').test(said);
        if (!withThem && !bothFree) continue;
        // A meeting with them that there already is: the sentence is about that one.
        if (meetingThereIs(said, one)) return null;
        // "A time with Leo and Anna": more than one person. Not found between two.
        if (new RegExp(`${them}\\s*(?:,|and\\b|&)\\s*(?!I\\b)\\p{Lu}`, 'u').test(said) || new RegExp(`\\p{Lu}[\\p{L}'’-]*\\s*(?:,|and\\b|&)\\s*${them}`, 'u').test(said.replace(/^when\s+(?:are|can|could)\s+/i, '').replace(/\b(?:I|me)\b/g, ''))) return null;
        return { person: one, minutes: peerTimeMinutes(said) };
      }
    }
    return null;
  }

  /** What is wanted, when words ask for a thing to be brought: "get me the Q3 numbers" gives "the Q3 numbers". */
  function brought(words: string): string | null {
    const found = new RegExp(`^${LEAD}(?:${BRING}(?:\\s+(?:me|us))?|${HAND}\\s+(?:me|us)|i\\s+(?:need|want)|i(?:'d| would)\\s+like)\\s+(.+)$`, 'iu').exec(words);
    if (!found) return null;
    const what = found[1]!.replace(/\s+(?:for me|to me|please)$/i, '').trim();
    // "Find out why ...", "get it restarted": a thing to do there, not a thing to bring here.
    if (!what || /^(?:out|what|how|why|when|where|whether|if|who|that|to|it)\b/i.test(what)) return null;
    return what;
  }

  /**
   * What is asked of somebody's laptop, or of their Pillow: whose, what, and
   * whether a file is asked for.
   *
   *   "ask Leo's Pillow what changed in the last deck"     something to do there
   *   "restart the server on Leo's laptop"                 something to do there
   *   "get me the Q3 numbers from Leo's laptop"            a file: "the Q3 numbers"
   *   "ask Leo's Pillow for the latest deck"               a file: "the latest deck"
   *   "can you go on Leos pc and fetch budget.xlsx"        a file: "budget.xlsx"
   *
   * Their laptop may be named anywhere in the sentence, and as speech is
   * written down: "Leos laptop", "Leo laptop". The owner, 22 November 2026:
   * "if i ask can you perform a certyain action in someone elses pillow it
   * fails to understand".
   */
  function requested(text: string): { person: PeerPerson; words: string; file: string | null } | null {
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
    const people = others().slice().sort((a, b) => b.name.length - a.name.length);
    for (const one of people) {
      const first = one.name.split(' ')[0]!;
      const alone = people.filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) {
        const theirs = `(?<![\\p{L}\\p{N}])${escaped(name)}(?:'s|’s|s|')?\\s+${MACHINE}(?![\\p{L}\\p{N}])`;
        const found = new RegExp(`^(.*?)(?:\\b(?:from|on|in|at|off|of|to|into|onto|inside|through|via|using|with)\\s+)?${theirs}(.*)$`, 'iu').exec(said);
        if (!found) continue;
        let before = found[1]!.trim().replace(/[,;:]+$/, '').trim().replace(new RegExp(`^${LEAD}`, 'iu'), '').trim();
        let after = found[2]!.trim().replace(/^[,;:]+/, '').trim();
        // What stands before it and only points at the laptop is not part of what is asked.
        if (/^(?:ask|tell|have|get|make|let|go|look|check|search|open|log|hop|jump|connect|use|i want|i need|i'd like|i would like)?(?:\s+(?:on|in|at|into|to|onto))?$/i.test(before)) before = '';
        const askedFor = !before && /^for\s+/i.test(after);
        after = after.replace(/^(?:(?:and|then|to|please|for)\b[,\s]*)+/i, '').trim();
        const words = [before, after].filter(Boolean).join(' ').trim();
        const file = askedFor ? (NO_FILE.test(after) ? null : after) : brought(words);
        return { person: one, words, file };
      }
    }
    return null;
  }

  /** "Get the deck from Leo", "ask Leo to send me the Q3 numbers": a file of theirs, with no laptop named. */
  function fromPerson(text: string): { person: PeerPerson; file: string } | null {
    const said = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
    const people = others().slice().sort((a, b) => b.name.length - a.name.length);
    for (const one of people) {
      const first = one.name.split(' ')[0]!;
      const alone = people.filter((other) => other.name.split(' ')[0]!.toLowerCase() === first.toLowerCase()).length === 1;
      for (const name of alone && first !== one.name ? [one.name, first] : [one.name]) {
        const them = `(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}'’])`;
        const found = new RegExp(`^${LEAD}${BRING}(?:\\s+(?:me|us))?\\s+(.+?)\\s+from\\s+${them}$`, 'iu').exec(said)
          ?? new RegExp(`^${LEAD}ask\\s+${them}\\s+(?:for|to\\s+(?:send|give|share|forward|pass)\\s+(?:me|us))\\s+(.+)$`, 'iu').exec(said);
        const what = found?.[1]?.replace(/\s+(?:for me|to me|with me|please)$/i, '').trim();
        // Only when the thing is named as a file: "ask Leo for his view" is a word to Leo.
        if (what && FILE_WORD.test(what)) return { person: one, file: what };
      }
    }
    return null;
  }

  function request(to: PeerPerson, words: string): void {
    const theirs = `${to.name}'s ${NOTCH_NAME}`;
    inbox.present('people-request', async (stage) => {
      const shown = beginning(words, NOTCH_PEOPLE_GOING_MAX);
      // A thing to be done there: they say yes to it, and then see every step of it on their own screen.
      const sent = await sendOn(stage, {
        say: ['Asking ', em(theirs), ': ', /[.?!…]$/.test(shown) ? shown : `${shown}.`, ' ', em(to.name), peerAsksToDo(words) ? ' must say yes there, and watches.' : ' must say yes there.'],
        back: ['Taken back. Nothing was asked.'], kind: 'people_request', to: to.name, what: `Request to ${theirs}`,
      }, () => link.ask(to.id, words.slice(0, 120), words));
      if (!sent) return;
      if (!sent.ok) { await stage.say(sorry(sent), 3400, { mood: 'sorry' }); return; }
      store.request({ id: sent.id, dir: 'out', peer: to.id, words });
      following();
      await stage.say(sent.delivered ? ['Asked ', em(theirs), '. I will tell you what comes back.'] : ['Asked. It waits until ', em(`${to.name}'s`), ` ${NOTCH_NAME} is on.`], 2800, { mark: 'check' });
    });
  }

  /** "Put a meeting with Sam on my calendar", "add the call with Leo to my calendar": something to write down here. */
  const calendarEntry = (text: string): boolean =>
    /^(?:(?:please|ok|okay|hey|jarvis|pillow|can you|could you)[,\s]+)*(?:put|add|enter|write|note|log|mark|block|pencil)\b.*\b(?:on|to|in|into)\s+(?:my|the|our)\s+(?:calendar|agenda|diary)\b/i.test(text.trim().replace(/\s+/g, ' '));

  type Hit = { did: string; run(): void };
  /** One of the things this part does, as an intent of the one table. Every send here is shown under a fuse that can be taken back. */
  const sends = (id: string, says: string, examples: string[], match: (text: string) => Hit | null, over?: string[]): NotchIntent =>
    ({ id: `people.${id}`, feature: 'people', says, band: 'command', act: 'send', first: 'fuse', examples, match, ...(over ? { over } : {}) });
  const intents: NotchIntent[] = [{
    id: 'people.org', feature: 'people', says: 'open the organisation', band: 'open', act: 'none', first: 'acts',
    examples: ['my organisation', 'invite someone'],
    read: readAs('my organisation'),
    match(text) {
      const said = text.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
      if (/^(?:(?:please|ok|okay|hey|jarvis|pillow)[,\s]+)*(?:(?:make|create|start|set up|show|open)(?: me)? (?:an|my|our|the) organi[sz]ation|(?:my|our) organi[sz]ation|invite (?:someone|somebody)(?: to (?:my|our|the) organi[sz]ation)?|connect (?:with|to) (?:someone|somebody|another (?:jarvis|pillow))|join (?:an|the) organi[sz]ation)$/.test(said)) {
        return { did: 'Open the organisation.', run: () => { inbox.present('people', (stage) => open(stage)); } };
      }
      return null;
    },
  },
  // A job that changes hands: "hand Dana's answer to Leo", "ask Leo for it back".
  sends('job', 'hand a job that is under way to somebody, or ask for it back', ["hand Dana's answer to Leo", 'ask Leo for it back'], (text) => jobSaid(text)),
  // An agent of the owner's own, sent to somebody: "send Tony to Leo". Before a file is looked for under that name.
  sends('agent', 'send somebody one of my agents', ['send Tony to Leo'], (text) => {
    const agent = agentShared(text);
    if (!agent) return null;
    if (agent.agent) { const one = agent.agent; return { did: `Send ${agent.person.name} the agent ${one.name}.`, run: () => shareAgent(agent.person, one) }; }
    return { did: 'Say which agents there are.', run: () => { inbox.present('people-agent', (stage) => stage.say(agent.none!, 3800, { mood: 'confused' })); } };
  // "Send Tony to Leo" also reads as a file called Tony: an agent of that name is asked first.
  }, ['people.give']),
  // What was circled on the screen, shown to somebody: "send this to Leo".
  sends('show', 'show somebody what was circled on the screen', ['send this to Leo'], (text) => {
    const seen = showed(text);
    return seen ? { did: `Show ${seen.name} what was circled.`, run: () => sendLook(seen) } : null;
  }),
  {
    // A role for somebody, said: "Leo is support", "Leo's role is field tech", "Leo has no role". It is the
    // owner's own name for what they do, kept on this machine and told to nobody: set at once, and said.
    id: 'people.role', feature: 'people', says: 'give somebody of the organisation a role, or take it away', band: 'command', act: 'none', first: 'acts',
    examples: ['Leo is support', "Anna's role is design"],
    match(text) {
      const role = roleSaid(text);
      if (!role) return null;
      return { did: role.role ? `Give ${role.person.name} a role.` : `Take ${role.person.name}'s role away.`, run: () => setRole(role.person, role.role) };
    },
  }, {
    // The rule for one person, said: "let Leo have answers without asking", "ask me every time for Leo".
    // The engine asks about the change, and that question is the line.
    id: 'people.rule', feature: 'people', says: 'change what one person may have without my being asked', band: 'command', act: 'settings', first: 'yes',
    examples: ['let Leo have answers without asking', 'ask me every time for Leo'],
    match(text) {
      const rule = ruled(text);
      if (!rule) return null;
      return {
        did: rule.to === 'answers' ? `Let ${rule.person.name} have answers without asking.` : `Ask me every time for ${rule.person.name}.`,
        run: () => { inbox.present('people-rule', async (stage) => { await setRule(stage, rule.person, rule.to); }); },
      };
    },
  },
  // A time with somebody: the two calendars are compared, and neither person sees the other's.
  {
    ...sends('time', 'find a time with somebody by comparing the two calendars', ['find a time with Sam for 30 minutes', 'book an hour with Leo'], (text) => {
      const when = timed(text);
      return when ? { did: `Find a time with ${when.person.name}: ${when.minutes} minutes`, run: () => times.find(when.person, when.minutes) } : null;
    }),
    never: ['put a meeting with Sam on my calendar for Friday', 'add the call with Leo to my calendar',
      // A meeting there already is, or one that is only spoken of: nothing asks for a time (the audit of 1 December 2026).
      'cancel my meeting with Leo tomorrow', 'I have a call with Leo at 3, what should I prepare', 'how long was my meeting with Sam yesterday',
      'draft an agenda for the meeting with Anna', 'what did I discuss in the call with Sam', 'paste the link into the chat with Leo'],
  },
  // A file of the owner's own that is to go to somebody: found here, and offered as a dropped one is.
  { ...sends('give', 'send somebody a file of mine', ['send Leo the deck'], (text) => {
    const mine = files ? handed(text) : null;
    if (!mine) return null;
    const file = peerPlain(mine.file, PEER_FILE_WHAT_MAX);
    // "Leo", "Leo and Anna", "Leo, Anna and Sam".
    const names = mine.people.map((one) => one.name);
    const to = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]!;
    return file ? { did: `Send ${to} a file of mine: ${file}`, run: () => files!.give(mine.people, file) } : null;
  // The file is found and offered, as one that was dropped is: it goes on a yes.
  }), first: 'yes' },
  // What is asked of their Jarvis, or of their laptop, is a request: not a word to the person.
  sends('request', "ask somebody's Jarvis for something, or for a file of theirs", ["get me the budget from Leo's laptop"], (text) => {
    const wanted = requested(text);
    if (!wanted) return null;
    const theirs = `${wanted.person.name}'s ${NOTCH_NAME}`;
    // A file of theirs: their Pillow looks for it, and they say there whether it goes.
    const file = wanted.file && files ? peerPlain(wanted.file, PEER_FILE_WHAT_MAX) : '';
    if (file) return { did: `Ask ${theirs} for a file: ${file}`, run: () => files!.want(wanted.person, file) };
    const asked = cap(peerPlain(wanted.words, NOTCH_PEOPLE_SAY_MAX));
    if (!asked) return { did: `Ask ${theirs} something.`, run: () => { inbox.present('people-what', (stage) => stage.say(['Ask ', em(theirs), ' what? Say it after the name.'], 3200, { mood: 'confused' })); } };
    return { did: `Ask ${theirs}: ${asked}`, run: () => request(wanted.person, asked) };
  }),
  sends('file', 'ask somebody for a file of theirs', ['ask Leo for the deck'], (text) => {
    const theirs = files ? fromPerson(text) : null;
    if (!theirs) return null;
    const file = peerPlain(theirs.file, PEER_FILE_WHAT_MAX);
    return file ? { did: `Ask ${theirs.person.name}'s ${NOTCH_NAME} for a file: ${file}`, run: () => files!.want(theirs.person, file) } : null;
  // "Ask Leo for the deck" also reads as a question for Leo: a file that is named is asked for as a file.
  }, ['people.say']),
  sends('say', 'tell somebody something, or ask them something', ["tell Anna I'm late", 'ask Leo if he is coming'], (text) => said(text), ['said.answer']),
  ];
  /**
   * The same intents, each asked with the roles in the sentence turned into the names of who has them
   * (`withRoles`): "tell support the server is down" is then a word to Leo, by the same code as with his name.
   * Not the two that are about the organisation itself, which read the sentence as it was said.
   */
  const AS_SAID = new Set(['people.org', 'people.role']);
  // "Tell Leo Rossi hi", and the only Leo here is Leo Bianchi: a whole name that is nobody here is not taken for
  // Leo by his first name (the owner's review, 9 December 2026, C18). Nothing goes, and what was said is said
  // not to have been caught, so that the owner knows (the review of 9 December 2026: it went to nothing, unsaid).
  const notCaught: Hit = {
    did: 'Say that it was not caught.',
    run: () => { inbox.present('people-unclear', (stage) => stage.say([NOTCH_NOT_CAUGHT, ' That name is nobody in your organisation.'], 3600, { mood: 'confused' })); },
  };
  const byRoles: NotchIntent[] = intents.map((intent) => (AS_SAID.has(intent.id) ? intent : {
    ...intent,
    match: (text, how) => {
      const hit = intent.match(withRoles(text), how);
      return hit && peopleOtherSurname(text, others()) ? notCaught : hit;
    },
  }));
  const route = (text: string): Hit | null => routeByIntents(byRoles, text);

  /**
   * Managed mode: a name that more than one person here can be taken for.
   * Their names are chosen by themselves, so "tell Ada ..." with an "Ada" and
   * an "Ada Lovelace" here, or with two called "Ada Lovelace", does not go to
   * either by itself: the owner is asked which one (`said`). Also for a first
   * name that two people share, which the fixed words never resolve.
   */
  function ambiguous(text: string): { called: string; people: PeerPerson[]; verb: string; words: string } | null {
    if (!managed) return null;
    const said = text.trim().replace(/\s+/g, ' ');
    const people = others();
    const ways = new Map<string, PeerPerson[]>();
    const add = (way: string, one: PeerPerson): void => {
      const key = way.toLowerCase();
      const list = ways.get(key) ?? [];
      if (!list.includes(one)) list.push(one);
      ways.set(key, list);
    };
    for (const one of people) {
      const called = one.called ?? one.name;
      add(called, one);
      const first = called.split(' ')[0]!;
      if (first && first !== called) add(first, one);
    }
    for (const one of people) {
      // "Ada" is somebody's whole name and the first word of another's: both are meant by it.
      const called = (one.called ?? one.name).toLowerCase();
      for (const other of people) if (other !== one && (other.called ?? other.name).toLowerCase().startsWith(`${called} `)) add(called, other);
    }
    const unclear = [...ways.entries()].filter(([, list]) => list.length > 1 || list.some((one) => one.called)).sort((a, b) => b[0].length - a[0].length);
    for (const [way, list] of unclear) {
      const found = new RegExp(`^(?:(?:please|ok|okay|hey|jarvis|pillow|can you|could you|would you)[,\\s]+)*(tell|message|ping|ask)\\s+${escaped(way)}(?![\\p{L}\\p{N}'\u2019(])[\\s,:]*(.*)$`, 'iu').exec(said);
      if (!found) continue;
      const words = found[2]!.replace(/^that\s+/i, '').trim();
      if (/^(?:and|or|&|\+)(?:\s|$)/i.test(words)) return null;
      const shown = list[0]!.called ?? list[0]!.name;
      return { called: shown.toLowerCase() === way ? shown : cap(way), people: list, verb: found[1]!.toLowerCase(), words };
    }
    return null;
  }

  /** A word to somebody, or a question for them: "tell Anna I'm late", "ask Leo if he is coming". */
  function said(text: string): Hit | null {
    // "Tell Leo I am late, Anna too": who is added at the end is one of them, and not in the words. The names and
    // the words are read in what comes before it.
    const unknown = unknownAddition(text);
    if (unknown === 'unclear') { log('[notch] a sentence adds at its end a first name that several people here have: not taken'); return null; }
    if (unknown === 'other' && (addressedAll(beforeAdditions(text)) ?? addressed(beforeAdditions(text)))) return notCaught;
    const adds = additionsAtEnd(text);
    if (adds) {
      const base = text.slice(0, adds.at);
      const head = addressedAll(base);
      const to = head ?? (() => { const one = addressed(base); return one ? { people: [one.person], verb: one.verb, words: one.words } : null; })();
      if (to) {
        const people = [...to.people, ...adds.people.filter((one) => !to.people.some((each) => each.id === one.id))];
        if (people.length > 1) return saidAll(text, { people, verb: to.verb, words: to.words });
      }
    }
    const all = addressedAll(text);
    // "Ask Leo and Anna for the deck": a file of theirs, asked of several. That is not a word to them, and asking
    // several for a file is not built: it is for nobody here, and runs as an instruction like any other.
    if (all && all.people.length > 1 && files && all.verb === 'ask' && /^for\s/i.test(all.words) && !NO_FILE.test(all.words.replace(/^for\s+/i, ''))) return null;
    if (all && all.people.length > 1) return saidAll(text, all);
    // "Tell Leo and Leo hi": somebody named twice is one person.
    const to = all ? { person: all.people[0]!, verb: all.verb, words: all.words } : addressed(text);
    if (!to) {
      const which = ambiguous(text);
      if (!which) return null;
      return {
        did: `Ask which ${which.called} is meant.`,
        run: () => {
          inbox.present('people-which', async (stage) => {
            const answer = await stage.choose(['More than one person here can be called ', em(which.called), '. Which one?'], [...which.people.map((one) => one.name), 'None of them']);
            const chosen = answer.act === 'pick' ? which.people[answer.index ?? -1] : undefined;
            if (!chosen) { await stage.say(['Nothing was sent.'], 2000); return; }
            // Once this line is gone: the same road as if the whole name had been said.
            const then = saidTo({ person: chosen, verb: which.verb, words: which.words }, text);
            if (then) inbox.after(() => { inbox.own(() => { then.run(); }); });
          });
        },
      };
    }
    return saidTo(to, text);
  }

  function saidTo(to: Addressed, text: string): Hit | null {
    if (/^['\u2019]s\b/i.test(to.words)) return null;
    const words = cap(peerPlain(to.words, NOTCH_PEOPLE_SAY_MAX));
    if (!words) {
      return { did: `Tell ${to.person.name} something.`, run: () => { inbox.present('people-what', (stage) => stage.say([cap(to.verb), ' ', em(to.person.name), ' what? Say it after the name.'], 3200, { mood: 'confused' })); } };
    }
    const literal = to.verb === 'ask' || /\sor\s/i.test(words)
      ? { did: `Ask ${to.person.name}: ${words}`, run: () => ask(to.person, words) }
      : { did: `Tell ${to.person.name}: ${words}`, run: () => tell(to.person, words) };
    // Words about the reader, not to them ("tell Leo I love him", "ask Leo if he is coming"): turned to the
    // reader before they go, when there is a model to ask. Without one they go as they were said.
    if (deps.think && peopleIndirect(to.verb, to.words)) return { did: literal.did, run: () => turned(text, to.person, literal) };
    return literal;
  }

  /** The same for several: "tell Leo and Anna I'm late", "ask Leo, Anna and Dana if Thursday works". */
  function saidAll(text: string, to: { people: PeerPerson[]; verb: string; words: string }): Hit {
    const them = namesOf(to.people);
    const words = cap(peerPlain(to.words, NOTCH_PEOPLE_SAY_MAX));
    if (!words) {
      return { did: `Tell ${them} something.`, run: () => { inbox.present('people-what', (stage) => stage.say([cap(to.verb), ' ', ...listed(to.people), ' what? Say it after the names.'], 3200, { mood: 'confused' })); } };
    }
    const asks = to.verb === 'ask' || /\sor\s/i.test(words);
    const did = `${asks ? 'Ask' : 'Tell'} ${them}: ${words}`;
    // More of them than one line can name: nothing goes, and it says why.
    if (tooMany(to.people)) return { did, run: sayTooMany };
    const literal = { did, run: asks ? () => askAll(to.people, words) : () => tellAll(to.people, words) };
    // Words about the readers ("tell Leo and Anna I miss them", "ask Leo and Anna if they are coming"): turned to them first.
    if (deps.think && peopleIndirect(to.verb, to.words)) return { did, run: () => turned(text, to.people, literal) };
    return literal;
  }

  // --- a sentence read by the model (./people-read.ts) ---

  const readMs = deps.readMs ?? NOTCH_PEOPLE_READ_MS;

  /**
   * The model's reading of a sentence, with the people it was given: the
   * ones the sentence names, and nobody else, so that what is read can go to
   * nobody who was not named. `must`: the ones the fixed words already found
   * in it. Null when there is no reading to be had: no model, no answer in
   * time, or an answer that is none of the forms.
   */
  async function reading(text: string, must: readonly PeerPerson[] = []): Promise<{ read: PeopleReading; list: PeerPerson[] } | null> {
    const think = deps.think;
    const all = others();
    const named = peopleNamed(text, all);
    const list = all.filter((one, at) => named.includes(at) || must.some((each) => each.id === one.id));
    if (!think || list.length === 0) return null;
    // "Send Leo and Bob the deck", and Bob is nobody here: it goes to all who were named or to nobody.
    if (peopleStranger(text, all) || peopleOtherSurname(text, all)) { log('[notch] a sentence about somebody names somebody else as well, who is not here: not read'); return null; }
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => { stop.abort(); resolve(null); }, readMs); });
    try {
      const raw = await Promise.race([think(peopleReadMessages(text, list), stop.signal), late]);
      if (raw === null) { log('[notch] a sentence about somebody was not read by the model in time'); return null; }
      const read = peopleReadParse(raw, list.length, text);
      // Which form it is, never the words: what somebody is told is in no log.
      log(`[notch] a sentence about somebody was read by the model as: ${read ? read.kind : 'nothing it can be'}`);
      return read ? { read, list } : null;
    } catch (error) {
      // The kind of error only: what a provider says is not written down.
      log(`[notch] the model could not read a sentence about somebody (${error instanceof Error ? error.name : 'error'})`);
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * What a reading comes to: one of the things the fixed words do, done by
   * the same code, with the same line and the same moment to take it back.
   * Null: it is for nobody here.
   */
  function act(got: { read: PeopleReading; list: PeerPerson[] }, text?: string): { did: string; run(): void } | null {
    const { read } = got;
    if (read.kind === 'none') return null;
    // Somebody who left the organisation while the model read is nobody.
    const people = read.to.map((at) => got.list[at]).filter((one): one is PeerPerson => !!one && others().some((other) => other.id === one.id));
    if (people.length === 0 || people.length !== read.to.length) return null;
    // "Tell Leo and Anna I'm late", and a model that answers for Leo: a reading for fewer people than were named
    // together goes to nobody. It went to Leo alone, and nothing said that Anna was told nothing.
    // Somebody added at the end is one of those it is for: a reading without them goes to nobody either.
    const added = text === undefined ? null : additionsAtEnd(text);
    // Somebody added at the end, and also the one it was said to: a reading without either goes to nobody.
    if (added && (added.people.some((each) => !people.some((got) => got.id === each.id)) || people.every((got) => added.people.some((each) => each.id === got.id)))) {
      log('[notch] a sentence about several people was read by the model as for fewer of them: not taken');
      return null;
    }
    if (text !== undefined && unknownAddition(text)) {
      log('[notch] a sentence adds at its end somebody who is nobody here by that name: not taken');
      return null;
    }
    const head = text === undefined ? undefined : beforeAdditions(text);
    if (head !== undefined && people.some((each) => namedWith(head, each).some((other) => !people.some((got) => got.id === other.id)))) {
      log('[notch] a sentence about several people was read by the model as for fewer of them: not taken');
      return null;
    }
    // "Tell Leo and Anna hi", and two people here are called Anna: which of them is not known, and it does
    // not go to Leo alone either.
    if (head !== undefined && people.some((each) => besideUnclear(head, each))) {
      log('[notch] a sentence names somebody beside a first name that several people here have: not taken');
      return null;
    }
    const one = people[0]!;
    const theirs = `${one.name}'s ${NOTCH_NAME}`;
    if (read.kind === 'tell' || read.kind === 'ask') {
      const words = cap(peerPlain(withoutAddition(read.words, added?.people ?? []), NOTCH_PEOPLE_SAY_MAX));
      if (!words) return null;
      if (people.length > 1) {
        // The model may add somebody the words are only about ("let Leo know that Anna lost her keys", read as
        // for both): what is for several goes only when each of them stands in the sentence as somebody it is for.
        if (text !== undefined && !forEachOf(text, people)) {
          log('[notch] a sentence was read by the model as for several, and one of them is only spoken of: not taken');
          return null;
        }
        // Named in the order the owner said them, whatever order the model gave them back in.
        const at = (each: PeerPerson): number => (text === undefined ? 0 : Math.min(...calledAs(each, others()).map((them) => { const found = new RegExp(them, 'iu').exec(text); return found ? found.index : text.length; })));
        const said = people.slice().sort((a, b) => at(a) - at(b));
        const did = `${read.kind === 'ask' ? 'Ask' : 'Tell'} ${namesOf(said)}: ${words}`;
        if (tooMany(said)) return { did, run: sayTooMany };
        return { did, run: read.kind === 'ask' ? () => askAll(said, words) : () => tellAll(said, words) };
      }
      return read.kind === 'ask' ? { did: `Ask ${one.name}: ${words}`, run: () => ask(one, words) } : { did: `Tell ${one.name}: ${words}`, run: () => tell(one, words) };
    }
    if (read.kind === 'do') {
      const asked = cap(peerPlain(read.words, NOTCH_PEOPLE_SAY_MAX));
      return asked ? { did: `Ask ${theirs}: ${asked}`, run: () => request(one, asked) } : null;
    }
    if (read.kind === 'file-from' || read.kind === 'file-to') {
      const file = peerPlain(read.what, PEER_FILE_WHAT_MAX);
      if (!files || !file) return null;
      if (read.kind === 'file-from') return { did: `Ask ${theirs} for a file: ${file}`, run: () => files.want(one, file) };
      const names = people.map((each) => each.name);
      const to = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]!;
      return { did: `Send ${to} a file of mine: ${file}`, run: () => files.give(people, file) };
    }
    if (read.kind === 'time') {
      // A meeting with them that there already is, and no time asked for beside it ("move my call with Leo", "what
      // was said in the meeting with Leo"): no time to find, whatever the model made of it. The owner's free
      // times would go to the other machine on it.
      if (text !== undefined && meetingThereIs(text, one) && !new RegExp(TIME_WANTED, 'iu').test(text)) {
        log('[notch] a sentence read as a time to find is about a meeting there already is: not taken');
        return null;
      }
      // Half an hour or an hour, as when it is said in the fixed words: those are the lengths the two Pillows compare.
      const minutes = peerTimeMinutes(`${read.minutes} minutes`);
      return { did: `Find a time with ${one.name}: ${minutes} minutes`, run: () => times.find(one, minutes) };
    }
    return { did: `Show ${one.name} what was circled.`, run: () => sendLook(one) };
  }

  /** The intent of the table that each kind of reading is: the thing the fixed words do, by its name there. */
  const READ_AS: Record<Exclude<PeopleReading['kind'], 'none'>, string> = {
    tell: 'people.say', ask: 'people.say', do: 'people.request', 'file-from': 'people.file', 'file-to': 'people.give', time: 'people.time', look: 'people.show',
  };

  function reads(said: string): { names: string[]; take(raw: string): { id: string; did: string; run(): void } | null } | null {
    // A role where a name would stand is that person's name, for the reading too.
    const text = withRoles(said);
    if (calendarEntry(text)) return null;
    const all = others();
    const named = peopleNamed(text, all);
    if (all.length === 0 || named.length === 0) return null;
    // "Send Leo and Bob the deck", and Bob is nobody here: it goes to all who were named or to nobody.
    if (peopleStranger(text, all) || peopleOtherSurname(text, all)) { log('[notch] a sentence about somebody names somebody else as well, who is not here: not read as a word for anybody'); return null; }
    const list = all.filter((_one, at) => named.includes(at));
    return {
      names: list.map((one) => one.name),
      take(raw) {
        const read = peopleReadParse(raw, list.length, text);
        // Which form it is, never the words: what somebody is told is in no log.
        log(`[notch] a sentence about somebody was read by the model as: ${read ? read.kind : 'nothing it can be'}`);
        if (!read || read.kind === 'none') return null;
        const hit = act({ read, list }, text);
        return hit ? { id: READ_AS[read.kind], did: hit.did, run: hit.run } : null;
      },
    };
  }

  /**
   * Words for somebody here that none of the fixed words fit: "can you get
   * me the logo from Leo", "hey, I need Leo to know I am late". Null at once
   * when the sentence names nobody here, so that a sentence about anything
   * else waits for nothing. Asked only where there is no reader of every
   * sentence (./intent-read.ts): where there is one, the same question is
   * part of that one (`reads`), and this is not asked as well.
   */
  function read(said: string): Promise<{ did: string; run(): void } | null> | null {
    if (!deps.think) return null;
    const text = withRoles(said);
    // An entry for the owner's own calendar is not a time to find with somebody: the model is not asked what
    // it makes of it, because one of its answers is a comparing of calendars.
    if (calendarEntry(text)) return null;
    const all = others();
    if (all.length === 0 || peopleNamed(text, all).length === 0) return null;
    return reading(text).then((got) => (got ? act(got, text) : null));
  }

  /**
   * A word or a question that the fixed words found, whose words are about
   * the reader: the model turns them to the reader, and then they go as any
   * word does, shown first. When it cannot be asked, is slow, or makes
   * something else of the sentence, they go as they were said.
   */
  function turned(text: string, to: PeerPerson | PeerPerson[], literal: { did: string; run(): void }): void {
    const tos = Array.isArray(to) ? to : [to];
    inbox.present('people-read', async (stage) => {
      // Until the model has turned the words nothing was started, and Esc on "One moment…" turns the message
      // away. It was a line that only said so: Esc took the line off, and the message went all the same (the
      // audit of 1 December 2026). A line of work, as the reading of any sentence shows: Esc on it is a stop.
      // A stage that ends meanwhile (something urgent took the notch) is no Esc: the message goes afterwards.
      const going = reading(text, tos).then((read) => ({ read }));
      let first: { read: Awaited<ReturnType<typeof reading>> } | 'slow' | 'esc' | 'ended' = await Promise.race([going, stage.wait(400).then(() => 'slow' as const, () => 'ended' as const)]);
      if (first === 'slow') {
        const id = stage.id();
        stage.put({ id, kind: 'work', say: ['One moment…'], steps: 0, done: 0, mood: 'work' });
        first = await Promise.race([going, stage.answer(id, ['stop']).then(() => 'esc' as const, () => 'ended' as const)]);
        if (first === 'esc') { log('[notch] a word for somebody was turned away while its words were read'); return; }
      }
      const got = (typeof first === 'object' ? first : await going).read;
      // A word, a question, or a file of theirs, and for the one who was named: nothing else the model made of it
      // is taken. For several it is a word or a question, and for exactly the ones who were named: no fewer, no more.
      const kinds = tos.length === 1 ? ['tell', 'ask', 'file-from'] : ['tell', 'ask'];
      const fits = got && got.read.kind !== 'none' && kinds.includes(got.read.kind) && got.read.to.length === tos.length && got.read.to.every((at) => tos.some((each) => each.id === got.list[at]?.id));
      // Named in the order the owner said them, whatever order the model gave them back in.
      // What was added at the end is not in the words, turned or not (the review of 9 December 2026).
      const tail = additionsAtEnd(text)?.people ?? [];
      const read = fits && got.read.kind !== 'none' && (got.read.kind === 'tell' || got.read.kind === 'ask') ? { ...got.read, words: withoutAddition(got.read.words, tail) } : got?.read;
      const meant = fits && read && read.kind !== 'none' ? act({ read: { ...read, to: tos.map((each) => got.list.findIndex((one) => one.id === each.id)) }, list: got.list }) : null;
      inbox.after(() => { inbox.own(() => { (meant ?? literal).run(); }); });
    });
  }

  // --- what arrives ---

  /** News that is said once: somebody saw it, somebody answered, somebody joined. */
  function news(id: string, title: NotchPart[], say: NotchPart[], more: { person?: boolean; who?: string; ms?: number } = {}): void {
    inbox.add({
      id, subject: id, class: more.person ? 'person' : 'rest', speaks: true, once: true,
      title: () => title,
      play: async (stage) => { await stage.say(say, more.ms ?? 3200, { mark: 'check', ...(more.who ? { who: more.who } : {}) }); return 'settled'; },
    });
  }

  function message(item: PeerItem, from: PeerPerson, words: string, look?: { what: string; app: string }): void {
    const shown = peerPlain(words, NOTCH_PEOPLE_TEXT_MAX);
    // Something off their screen: said as that, and kept row by row as it was read there.
    const rows = look ? peopleLines(words, NOTCH_PEOPLE_TEXT_MAX) : [];
    const shows: NotchPart[] = look ? [em(from.name), ' shows you ', em(look.what), ...(look.app ? [' from ', look.app] : [])] : [];
    inbox.add({
      id: `people:${item.id}`, subject: `people:${item.id}`, class: 'person', speaks: true,
      title: () => (look ? shows : [em(from.name), ': ', shown.length > 60 ? `${shown.slice(0, 59)}…` : shown]),
      check: () => store.got(item.id)?.done !== true,
      play: async (stage) => {
        if (look && (rows.length > 1 || shown.length > NOTCH_PEOPLE_LINE_MAX)) {
          const first = await stage.offer([...shows, '. Look at it?'], 'look', { who: from.name, mood: 'look' });
          if (first.act !== 'yes') return 'waits';
          await stage.sheet(shows, [{ kind: 'paper', lines: rows.map((row) => [row]) }], { who: from.name });
        } else if (look) {
          const answer = await stage.offer([...shows, ': ', shown], 'ok', { who: from.name, mood: 'look' });
          if (answer.act !== 'yes') return 'waits';
        } else if (shown.length > NOTCH_PEOPLE_LINE_MAX) {
          const first = await stage.offer([em(from.name), ' wrote to you. Read it?'], 'read', { who: from.name, mood: 'look' });
          if (first.act !== 'yes') return 'waits';
          await stage.sheet([em(from.name)], [{ kind: 'paper', lines: [[shown]] }], { who: from.name });
        } else {
          const answer = await stage.offer([em(from.name), ': ', shown], 'ok', { who: from.name, mood: 'look' });
          if (answer.act !== 'yes') return 'waits';
        }
        store.done(item.id);
        // "Seen" goes back because they pressed ok on it. It is the only thing that goes.
        void link.tell(item.from, peerNoteText('Seen.', { kind: 'seen' }), { replyTo: item.id });
        void link.seen(item.id);
        await stage.say(['Seen.'], 900, { who: from.name });
        return 'settled';
      },
    });
  }

  function question(item: PeerItem, from: PeerPerson, words: string, options: string[]): void {
    const shown = peerPlain(words, NOTCH_PEOPLE_TEXT_MAX);
    inbox.add({
      id: `people:${item.id}`, subject: `people:${item.id}`, class: 'person', speaks: true,
      title: () => [em(from.name), ' asks: ', shown.length > 60 ? `${shown.slice(0, 59)}…` : shown],
      check: () => store.got(item.id)?.done !== true,
      play: async (stage) => {
        let pick: string | undefined;
        if (shown.length > NOTCH_PEOPLE_LINE_MAX) {
          // Too long for a line, which would fade its end away: a question is answered only when all of it can be read.
          const first = await stage.offer([em(from.name), ' asks you something. Read it?'], 'read', { who: from.name, mood: 'look' });
          if (first.act !== 'yes') return 'waits';
          const id = stage.id();
          stage.put({
            id, kind: 'sheet', say: [em(from.name), ' asks'], who: from.name, mood: 'look', stay: true, no: 'not now',
            blocks: [{ kind: 'paper', lines: [[shown]] }, { kind: 'buttons', buttons: options.map((label, at) => ({ id: `pick${at}`, label })) }],
          });
          const answer = await stage.answer(id, ['button', 'no']);
          const at = answer.act === 'button' ? /^pick(\d)$/.exec(answer.button ?? '')?.[1] : undefined;
          pick = at !== undefined ? options[Number(at)] : undefined;
        } else {
          const answer = await stage.choose([em(from.name), ' asks: ', shown], options, { who: from.name, mood: 'look' });
          pick = answer.act === 'pick' && typeof answer.index === 'number' ? options[answer.index] : undefined;
        }
        if (!pick) return 'waits';
        // It goes to another person, so it has the window to take it back, like anything that does: a pick
        // can be a slip of the hand, and one said aloud can be a word that was never said.
        const chosen = pick;
        // The pick was made on the line with their question.
        const sent = await sendOn(stage, {
          say: ['Telling ', em(from.name), ': ', em(chosen), '…'], extras: { mood: 'work', who: from.name },
          back: ['Taken back. Nothing was sent.'], kind: 'people_answer', to: from.name, what: `Answer to a question from ${from.name}`, how: 'pick',
        }, () => link.tell(item.from, peerNoteText(chosen, { kind: 'answer', pick: chosen }), { replyTo: item.id }));
        if (!sent) return 'waits';
        if (!sent.ok) { await stage.say(['I could not tell ', em(from.name), ' now. It waits for you.'], 3200, { mood: 'sorry' }); return 'waits'; }
        store.done(item.id);
        void link.seen(item.id);
        await stage.say(['Told ', em(from.name), ': ', em(pick), '.'], 2600, { mark: 'check', who: from.name });
        return 'settled';
      },
    });
  }

  /** Something that was sent got an answer of its own kind. `replyTo` names it. */
  function answered(item: PeerItem, from: PeerPerson, note: PeerNote): void {
    const sent = item.replyTo ? store.sentTo(item.replyTo, item.from) : null;
    if (note.kind === 'seen') {
      if (sent && store.mark(sent.id, 'seen') && sent.kind === 'tell') news(`people:seen:${sent.id}`, [em(from.name), ' saw it.'], [em(from.name), ' saw it.'], { who: from.name, ms: 2400 });
      return;
    }
    if (note.kind === 'answer') {
      // Only one of the answers that were offered is an answer. Anything else is somebody else's words.
      const pick = sent?.kind === 'ask' ? sent.options.find((one) => one.toLowerCase() === note.pick.toLowerCase()) : undefined;
      if (!sent || !pick || !store.mark(sent.id, 'answered', pick)) return;
      inbox.remove(`people:late:${sent.id}`);
      const say: NotchPart[] = pick === 'Neither' ? [em(from.name), ': neither works.'] : [em(from.name), ' says ', em(pick), '.'];
      news(`people:answer:${sent.id}`, say, say, { person: true, who: from.name, ms: 4200 });
      return;
    }
    if (note.kind === 'back') {
      // Their question is taken back: it leaves, whether it was on the notch or in the count. Only the one
      // who asked it can take it back: the id must be of something that came from them.
      // An asking for a file that is taken back leaves the same way.
      if (files?.unwant(note.of, from)) return;
      if (store.gotFrom(note.of) !== item.from || store.got(note.of)?.done) return;
      store.done(note.of);
      void link.seen(note.of);
      if (inbox.remove(`people:${note.of}`)) news(`people:back:${note.of}`, [em(from.name), ' took it back.'], [em(from.name), ' took it back.'], { who: from.name, ms: 2400 });
      return;
    }
    // The name of the organisation they were joined into. Taken when this machine has none; said by nothing:
    // "Connected with ..." was the line for it, and Home shows the name from now on.
    if (note.kind === 'org' && !orgName()) { store.setOrg(note.name); inbox.refresh(); }
  }

  // --- a request: what is asked of this machine ---

  /** The work on requests that were said yes to, by the request's id. Gone with the brain: a request cannot outlive it. */
  const working = new Map<string, Promise<void>>();
  /** The requests whose item is on the notch right now. */
  const onNotch = new Set<string>();

  /**
   * Whether a question of the engine's is about somebody else than the one whose line would answer it. The
   * link gives a question to the newest call that names its kind, and a question can come late: Sam's
   * request, slow to open, was put to the line that asked about Anna's, and the yes given to Anna's words
   * began Sam's with no question (the audit of 1 December 2026). Such a question is closed unanswered, which
   * leaves what it was about waiting. One that names no device is taken as before.
   */
  const aboutSomebodyElse = (decision: PeerDecision | undefined, from: PeerPerson): boolean => {
    if (decision && !decision.device) log('[notch] a question of the engine named no device in a line of its own: taken as before');
    if (!decision?.device || decision.device === from.id) return false;
    log('[notch] a question of the engine was about somebody else than the line that would answer it: closed unanswered');
    return true;
  };

  /** "Sam asks me: ... Do it here?" The answer to the engine's own question about the request. */
  function approve(stage: NotchStage, from: PeerPerson, row: PeerRequestRow, waiting: Waiting) {
    return async (decision?: PeerDecision): Promise<Record<string, unknown> | null> => {
      if (aboutSomebodyElse(decision, from)) return null;
      waiting.reached();
      if (waiting.over()) return null;
      const whole = row.words.length <= NOTCH_PEOPLE_REQUEST_MAX;
      const words = peerPlain(row.words, NOTCH_PEOPLE_REQUEST_MAX);
      if (words.length <= NOTCH_PEOPLE_LINE_MAX && whole) {
        // A thing to do is asked about as one: this yes is a yes to an action, with every step shown before it is taken.
        const answer = await stage.choose([em(from.name), ' asks me: ', /[.?!]$/.test(words) ? words : `${words}.`, peerAsksToDo(row.words) ? ' Do it, where you can watch?' : ' Do it here?'], ['Do it', 'No'], { who: from.name, mood: 'look' });
        if (answer.act !== 'pick') return null;
        waiting.line(['One moment…']);
        return answer.index === 0 ? { choice: 'allow_once', resultCheck: true } : { choice: 'decline' };
      }
      const first = await stage.offer([em(from.name), ' asks me for something. Read it?'], 'read', { who: from.name, mood: 'look' });
      if (first.act !== 'yes') return null;
      const id = stage.id();
      // What cannot be read whole is not offered for a yes: only the no is there.
      stage.put({
        id, kind: 'sheet', say: [em(from.name), ' asks me'], who: from.name, mood: 'look', stay: true, no: 'not now', ...(whole ? { yes: 'do it', whole: true } : {}),
        blocks: [
          { kind: 'paper', lines: peopleLines(row.words, NOTCH_PEOPLE_REQUEST_MAX).map((line) => [line]) },
          ...(whole ? [] : [{ kind: 'note' as const, say: ['It goes on, and I cannot show the rest here. So I cannot do it from here.'] }]),
          ...(whole && peerAsksToDo(row.words) ? [{ kind: 'note' as const, say: ['It is a thing to do on this laptop. I show you every step before I take it, and Esc stops it.'] }] : []),
          { kind: 'buttons', buttons: [{ id: 'no', label: 'Say no' }] },
        ],
      });
      const answer = await stage.answer(id, ['yes', 'no', 'button']);
      const said = answer.act === 'yes' && whole ? { choice: 'allow_once', resultCheck: true } : answer.act === 'button' && answer.button === 'no' ? { choice: 'decline' } : null;
      if (said) waiting.line(['One moment…']);
      return said;
    };
  }

  /** "For Sam: ... Send only that?" The answer to the engine's own question about what is about to leave. */
  function sendOnly(stage: NotchStage, from: PeerPerson, answer: string, waiting: Waiting, shown?: (asked: NotchActionAsked) => void) {
    return async (decision?: PeerDecision): Promise<Record<string, unknown> | null> => {
      if (aboutSomebodyElse(decision, from)) return null;
      waiting.reached();
      if (waiting.over()) return null;
      const lines = answer.split('\n');
      if (lines.length === 1 && answer.length <= NOTCH_PEOPLE_LINE_MAX) {
        const said = await stage.choose(['For ', em(from.name), ': ', answer, ' Send only that?'], ['Send it', 'No'], { who: from.name, mood: 'look' });
        if (said.act !== 'pick') return null;
        waiting.line(['One moment…']);
        if (said.index === 0) shown?.({ seen: 'line', how: notchAskedHow(stage, 'pick') });
        return said.index === 0 ? { choice: 'send' } : { choice: 'cancel' };
      }
      const first = await stage.offer(['I have the answer for ', em(from.name), '. Read it before it goes?'], 'read', { who: from.name, mood: 'look' });
      if (first.act !== 'yes') return null;
      const id = stage.id();
      stage.put({
        id, kind: 'sheet', say: ['For ', em(from.name), '. Send only that?'], who: from.name, mood: 'look', stay: true, no: 'not now', yes: 'send', whole: true,
        blocks: [{ kind: 'paper', lines: lines.map((line) => [line]) }, { kind: 'buttons', buttons: [{ id: 'no', label: 'Do not send' }] }],
      });
      const said = await stage.answer(id, ['yes', 'no', 'button']);
      const chosen = said.act === 'yes' ? { choice: 'send' } : said.act === 'button' && said.button === 'no' ? { choice: 'cancel' } : null;
      if (chosen) waiting.line(['One moment…']);
      if (said.act === 'yes') shown?.({ seen: 'sheet', how: notchAskedHow(stage) });
      return chosen;
    };
  }

  /** The stop of each thing that is being done for somebody. */
  const stops = new Map<string, AbortController>();
  /** The steps of it that wait to be shown, the next first. */
  const stepsOf = new Map<string, { step: NotchPeopleStep; settle(said: 'go' | 'stop'): void }[]>();
  /** Wakes the line of a thing that is being done when a step arrives for it. */
  const stepWakers = new Map<string, () => void>();
  /** How many steps of it were taken. */
  const takenOf = new Map<string, number>();
  /** " 2 steps had been taken." Nothing when none was. */
  const taken = (id: string): string => { const n = takenOf.get(id) ?? 0; return n === 0 ? '' : ` ${n} step${n === 1 ? ' had' : 's had'} been taken.`; };

  /**
   * One step, put to the owner before it is taken. On one line it stands
   * for five seconds and is then taken: the owner said yes to the thing
   * being done, and watches. Esc in that time stops the whole of it. What
   * does not fit a line is read on a sheet, and taken only on a yes.
   * `lost`: nobody saw it, so it was neither taken nor stopped.
   */
  async function showStep(stage: NotchStage, from: PeerPerson, step: NotchPeopleStep): Promise<'go' | 'stop' | 'lost'> {
    if (step.way === 'line' && step.say.length <= NOTCH_PEOPLE_LINE_MAX) {
      const went = await stage.fuse(['For ', em(from.name), `, step ${step.n}: `, step.say, '…'], deps.stepMs ?? NOTCH_PEOPLE_STEP_MS, { mood: 'work', who: from.name });
      return went === 'undo' ? 'stop' : went === 'lost' ? 'lost' : 'go';
    }
    const id = stage.id();
    stage.put({
      id, kind: 'sheet', say: ['For ', em(from.name), `, step ${step.n}. Take it?`], who: from.name, mood: 'look', stay: true, no: 'stop', yes: 'take it', whole: true,
      blocks: [
        { kind: 'paper', lines: step.exact.map((line) => [line]) },
        { kind: 'note', say: ['Above is exactly what will be done.'] },
        { kind: 'buttons', buttons: [{ id: 'stop', label: 'Stop it' }] },
      ],
    });
    try {
      const answer = await stage.answer(id, ['yes', 'no', 'button']);
      return answer.act === 'yes' ? 'go' : 'stop';
    } catch { return 'lost'; }
  }

  /** Begins the work on a request that was said yes to. */
  function begin(row: PeerRequestRow, from: PeerPerson): void {
    const doing = peerAsksToDo(row.words);
    // A thing to do can be stopped, and each of its steps waits here until the owner has seen it.
    const stop = doing ? new AbortController() : null;
    if (stop) stops.set(row.id, stop);
    const act = stop ? {
      signal: stop.signal,
      step: (step: NotchPeopleStep): Promise<'go' | 'stop'> => new Promise((resolve) => {
        if (stop.signal.aborted) { resolve('stop'); return; }
        stepsOf.set(row.id, [...(stepsOf.get(row.id) ?? []), { step, settle: resolve }]);
        stepWakers.get(row.id)?.();
        // Its line left the notch meanwhile: it comes back, so that the step is seen before it is taken.
        if (!onNotch.has(row.id)) asked(row.id);
      }),
    } : null;
    const job = (async () => {
      let done: { ok: true; answer: string } | { ok: false } = { ok: false };
      try { if (deps.work) done = await deps.work({ from: from.name, words: row.words, ...(act ? { act } : {}) }); } catch { done = { ok: false }; }
      // Whatever still waits to be shown is not taken: the work that asked for it is over.
      for (const waiting of stepsOf.get(row.id) ?? []) waiting.settle('stop');
      stepsOf.delete(row.id);
      stops.delete(row.id);
      // What goes is what is shown, so it is made into what can be shown here and now: readable lines, cut to size.
      const answer = done.ok ? peopleLines(done.answer, NOTCH_PEOPLE_ANSWER_MAX).join('\n') : '';
      // It was stopped, or taken back, while it was being found: it has ended, and what was found goes nowhere.
      if (answer && !store.requestState(row.id, 'ready', answer)) return;
      if (!answer && store.requestState(row.id, 'no')) {
        void link.refuse(row.id);
        if (!onNotch.has(row.id)) {
          news(`people:could-not:${row.id}`, doing ? ['I could not do what ', em(from.name), ' asked.'] : ['I could not find what ', em(from.name), ' asked for.'],
            doing ? ['I could not do what ', em(from.name), ' asked. ', em(from.name), ' is told no.', taken(row.id)] : ['I could not find what ', em(from.name), ' asked for. ', em(from.name), ' gets nothing back.'], { who: from.name });
        }
      }
      // Its line left the notch meanwhile: it comes back with what was found.
      if (answer && !onNotch.has(row.id)) asked(row.id);
    })();
    working.set(row.id, job);
  }

  /** The requests that are being answered alone, by the owner's rule for who asked. */
  const answering = new Set<string>();

  /**
   * A request that arrived. It is put to the owner, unless the owner said,
   * for this person, that a thing to find out is answered without asking
   * (the engine's rule, ruleOf). A thing to do, a request too long to be
   * read whole, and a machine that cannot do requests are always put to the
   * owner, whatever the rule.
   */
  function requestArrived(taskId: string): void {
    // Being answered alone already: it is not put on the notch beside that.
    if (answering.has(taskId)) return;
    const row = store.requestOf(taskId);
    const from = row ? person(row.peer) : null;
    if (!row || !from || row.dir !== 'in' || row.state !== 'new' || !deps.work || peerAsksToDo(row.words) || row.words.length > NOTCH_PEOPLE_REQUEST_MAX) { asked(taskId); return; }
    answering.add(taskId);
    const job = (async () => {
      try {
        // The engine usually says at once what its rule is. When it does not, the request is put to the owner
        // as any other, and is not answered alone: a request never waits unseen for a slow engine.
        const rule = await Promise.race([ruleOf(from), new Promise<null>((resolve) => { const timer = setTimeout(() => resolve(null), deps.ruleWaitMs ?? NOTCH_PEOPLE_RULE_WAIT_MS); (timer as { unref?: () => void }).unref?.(); })]);
        if (rule === 'answers') await alone(taskId, row, from);
        else { answering.delete(taskId); working.delete(taskId); asked(taskId); }
      } catch { answering.delete(taskId); working.delete(taskId); asked(taskId); } finally { answering.delete(taskId); working.delete(taskId); }
    })();
    working.set(taskId, job);
  }

  /** Answers a request without asking, and tells the owner after. Whatever does not go as the rule says is put to the owner. */
  async function alone(taskId: string, row: PeerRequestRow, from: PeerPerson): Promise<void> {
    const ended = (): void => { if (row.item) { store.done(row.item); void link.seen(row.item); } };
    // The engine lets it through by its own rule, so no question is expected. One that comes all the same has
    // nobody to answer it and is closed: the request then waits for the owner like any other.
    const opened = await link.open(taskId, {});
    if (opened === 'gone' || opened === 'declined') { store.requestState(taskId, 'no'); ended(); return; }
    if (opened !== 'running') { later(taskId); return; }
    if (!store.requestState(taskId, 'working')) return;
    let done: { ok: true; answer: string } | { ok: false } = { ok: false };
    try { done = await deps.work!({ from: from.name, words: row.words }); } catch { done = { ok: false }; }
    const answer = done.ok ? peopleLines(done.answer, NOTCH_PEOPLE_ANSWER_MAX).join('\n') : '';
    if (!answer) {
      if (store.requestState(taskId, 'no')) {
        void link.refuse(taskId);
        ended();
        news(`people:could-not:${taskId}`, ['I could not find what ', em(from.name), ' asked for.'], ['I could not find what ', em(from.name), ' asked for. ', em(from.name), ' gets nothing back.'], { who: from.name });
      }
      return;
    }
    // Taken back while it was being found: it has ended, and what was found goes nowhere.
    if (!store.requestState(taskId, 'ready', answer)) return;
    const finished = await link.finish(taskId, answer, {});
    if (finished === 'sent') {
      store.requestState(taskId, 'done');
      ended();
      // It went in the owner's name by their rule for this person, with nobody asked just then. Never the words.
      deps.actions?.record({ kind: 'people_request_answer', ref: `request:${taskId}`, what: `Answered a request from ${from.name}, by your rule for them`, target: from.name, asked: { seen: 'nothing', how: 'system' }, outcome: 'done' });
      log('[peers] a request was answered without asking, by the owner\'s rule for that person');
      toldAfter(taskId, from, row.words, answer);
      return;
    }
    if (finished === 'gone') { store.requestState(taskId, 'no'); ended(); return; }
    // The engine asked about the answer after all, or it could not go: the owner decides it, on the notch.
    later(taskId);
  }

  /** Puts a request on the notch once the work that is answering it alone has let go of it. */
  function later(taskId: string): void {
    const timer = setTimeout(() => { if (!answering.has(taskId)) asked(taskId); }, 0);
    (timer as { unref?: () => void }).unref?.();
  }

  /** "I answered Sam by myself: ... Read what went?" What left without a question is shown after, whole, with the way back. */
  function toldAfter(taskId: string, from: PeerPerson, words: string, answer: string): void {
    const key = `alone:${taskId}`;
    store.take(key, from.id);
    const asking = peerPlain(words, 61);
    inbox.add({
      id: `people:${key}`, subject: `people:${key}`, class: 'person', speaks: true,
      title: () => ['I answered ', em(from.name), ' by myself.'],
      check: () => store.got(key)?.done !== true,
      play: async (stage) => {
        const first = await stage.offer(['I answered ', em(from.name), ' by myself: ', asking.length > 60 ? `${asking.slice(0, 59)}…` : asking, /[.?!…]$/.test(asking) ? '' : '.', ' Read what went?'], 'read', { who: from.name, mood: 'look' });
        store.done(key);
        if (first.act !== 'yes') return 'settled';
        const id = stage.id();
        stage.put({
          id, kind: 'sheet', say: ['What ', em(from.name), ' got'], who: from.name, mood: 'look', stay: true, no: 'close',
          blocks: [
            { kind: 'note', say: [em(from.name), ' asked: ', peerPlain(words, 300)] },
            { kind: 'paper', lines: answer.split('\n').map((line) => [line]) },
            { kind: 'buttons', buttons: [{ id: 'asks', label: 'Ask me every time again' }] },
          ],
        });
        const said = await stage.answer(id, ['button', 'no', 'yes']).catch(() => null);
        if (said?.act === 'button' && said.button === 'asks') await setRule(stage, from, 'asks');
        return 'settled';
      },
    });
  }

  /** The item for a request that arrived. It plays from wherever the request stands. */
  function asked(taskId: string): void {
    const first = store.requestOf(taskId);
    const from = first ? person(first.peer) : null;
    if (!first || !from || first.dir !== 'in') return;
    const short = (text: string): string => { const plain = peerPlain(text, 61); return plain.length > 60 ? `${plain.slice(0, 59)}…` : plain; };
    inbox.add({
      id: `people:req:${taskId}`, subject: `people:req:${taskId}`, class: 'person', speaks: true,
      title: () => {
        const row = store.requestOf(taskId);
        return row?.state === 'ready' ? ['The answer for ', em(from.name), ' is ready.'] : row?.state === 'working' ? (peerAsksToDo(first.words) ? ['Doing what ', em(from.name), ' asked.'] : ['Finding the answer for ', em(from.name), '.']) : [em(from.name), ' asks me: ', short(first.words)];
      },
      check: () => { const row = store.requestOf(taskId); return !!row && row.state !== 'done' && row.state !== 'no'; },
      play: async (stage) => {
        onNotch.add(taskId);
        try {
          const ended = (): void => { if (first.item) { store.done(first.item); void link.seen(first.item); } };
          let row = store.requestOf(taskId);
          if (!row) return 'settled';
          if (row.state === 'new') {
            // The engine lets this person's requests through without its question (the owner's rule). What is
            // still asked about, a thing to do above all, is then asked about here, before anything begins.
            // The notch says that it waits, and for how long at the most, before the engine is asked anything.
            const waiting = watch(stage);
            waiting.line(['Opening what ', em(from.name), ' asks…']);
            waiting.within(engineWait);
            const rule = await Promise.race([ruleOf(from), waiting.gone]);
            if (rule === 'stop') return 'waits';
            if (rule === 'late') { await stage.say(['I cannot take that up right now. It waits for you.'], 3000, { mood: 'sorry' }); return 'waits'; }
            if (rule === 'answers' || rule === 'shows') {
              const said = await approve(stage, from, row, waiting)();
              if (!said) return 'waits';
              if (said.choice === 'decline') {
                store.requestState(taskId, 'no'); ended(); streak(from.id, 0); void link.refuse(taskId);
                await stage.say(['Told ', em(from.name), ' no. Nothing was touched.'], 3000, { who: from.name });
                return 'settled';
              }
            }
            const opened = await Promise.race([link.open(taskId, { request: approve(stage, from, row, waiting) }), waiting.gone]);
            // Esc while it opens is not now. What the engine asks later is closed, and the request stays to be opened again.
            if (opened === 'closed' || opened === 'stop') return 'waits';
            if (opened === 'failed' || opened === 'late') { await stage.say(['I cannot take that up right now. It waits for you.'], 3000, { mood: 'sorry' }); return 'waits'; }
            if (opened === 'gone') { store.requestState(taskId, 'no'); ended(); await stage.say([em(from.name), ' took it back.'], 2400, { who: from.name }); return 'settled'; }
            if (opened === 'declined') { store.requestState(taskId, 'no'); ended(); streak(from.id, 0); await stage.say(['Told ', em(from.name), ' no. Nothing was touched.'], 3000, { who: from.name }); return 'settled'; }
            store.requestState(taskId, 'working');
            begin(row, from);
          }
          row = store.requestOf(taskId);
          if (row?.state === 'working') {
            const job = working.get(taskId);
            if (!job) {
              // The brain was started anew in the middle of it: nothing is being done, and its hold on the request went with it.
              store.requestState(taskId, 'no'); ended();
              // Whether the other side could be told depends on whether the engine was started anew too.
              const told = await link.refuse(taskId);
              await stage.say(told ? ['I was stopped in the middle of what ', em(from.name), ' asked. I told ', em(from.name), ' no.'] : ['I was stopped in the middle of what ', em(from.name), ' asked. Nothing was sent.'], 3600, { mood: 'sorry' });
              return 'settled';
            }
            const doing = peerAsksToDo(row.words);
            /** Stopped by the person, or at a step that is never taken: no further step, and nothing of it is sent, whatever comes later. */
            const stopIt = async (never?: NotchPeopleStep): Promise<'settled'> => {
              stops.get(taskId)?.abort();
              streak(from.id, 0);
              for (const waiting of stepsOf.get(taskId) ?? []) waiting.settle('stop');
              stepsOf.delete(taskId);
              store.requestState(taskId, 'no'); ended(); void link.refuse(taskId);
              const before = !doing ? ' Nothing left this laptop.' : taken(taskId) || ' Nothing was touched.';
              takenOf.delete(taskId);
              await stage.say(never ? [NOTCH_PEOPLE_NEVER[never.why ?? ''] ?? 'That is a step I do not take for somebody else.', ' Told ', em(from.name), ' no.', before] : ['Stopped. Told ', em(from.name), ' no.', before],
                never ? 5600 : 3200, { who: from.name, ...(never ? { mood: 'sorry' as const } : {}) });
              return 'settled';
            };
            for (;;) {
              const waitId = stage.id();
              const n = takenOf.get(taskId) ?? 0;
              stage.put({
                id: waitId, kind: 'work', mood: 'work', who: from.name, steps: 0, done: 0,
                say: doing ? ['Doing it for ', em(from.name), n === 0 ? '…' : `. ${n} step${n === 1 ? '' : 's'} taken…`] : ['Finding the answer for ', em(from.name), '…'],
              });
              const stopped = stage.answer(waitId, ['stop', 'no']).then(() => 'stop' as const, () => 'left' as const);
              const stepped = new Promise<'step'>((resolve) => { if ((stepsOf.get(taskId) ?? []).length > 0) resolve('step'); else stepWakers.set(taskId, () => resolve('step')); });
              const how = await Promise.race([job.then(() => 'found' as const), stopped, stepped]);
              stepWakers.delete(taskId);
              if (how === 'left') return 'waits';
              if (how === 'stop') return stopIt();
              if (how === 'found') break;
              const next = (stepsOf.get(taskId) ?? [])[0];
              if (!next) continue;
              if (next.step.way === 'never') return stopIt(next.step);
              const said = await showStep(stage, from, next.step);
              // Nobody saw it: it is neither taken nor stopped. It waits with its line.
              if (said === 'lost') return 'waits';
              stepsOf.set(taskId, (stepsOf.get(taskId) ?? []).filter((one) => one !== next));
              if (said === 'stop') { next.settle('stop'); return stopIt(); }
              takenOf.set(taskId, n + 1);
              next.settle('go');
            }
          }
          row = store.requestOf(taskId);
          if (row?.state === 'no') {
            ended();
            await stage.say(peerAsksToDo(row.words) ? ['I could not do that. ', em(from.name), ' is told no.', taken(taskId)] : ['I could not find that. ', em(from.name), ' gets nothing back.'], 3200, { mood: 'sorry', who: from.name });
            takenOf.delete(taskId);
            return 'settled';
          }
          if (row?.state !== 'ready' || !row.answer) return 'settled';
          // By the owner's rule the engine sends this person's answers without its question. What reached the
          // notch all the same (a thing that was done, above all) is shown here before it goes.
          const sending = watch(stage);
          sending.line(['Getting it ready for ', em(from.name), '…']);
          sending.within(engineWait);
          const ruleNow = await Promise.race([ruleOf(from), sending.gone]);
          if (ruleNow === 'stop') return 'waits';
          if (ruleNow === 'late') { await stage.say(['I could not send it now. It waits for you.'], 3000, { mood: 'sorry' }); return 'waits'; }
          /** What the owner had before them when the answer was let go: nothing, when the rule sent it without a question. */
          let shown: NotchActionAsked = { seen: 'nothing', how: 'system' };
          const seen = (asked: NotchActionAsked): void => { shown = asked; };
          if (ruleNow === 'answers') {
            const said = await sendOnly(stage, from, row.answer, sending, seen)();
            if (!said) return 'waits';
            if (said.choice !== 'send') {
              store.requestState(taskId, 'no'); ended(); streak(from.id, 0); void link.refuse(taskId);
              await stage.say(['Told ', em(from.name), ' no. Nothing left this laptop.'], 3000, { who: from.name });
              return 'settled';
            }
          }
          const finished = await Promise.race([link.finish(taskId, row.answer, { result: sendOnly(stage, from, row.answer, sending, seen) }), sending.gone]);
          /** What came of the answer, written down (./actions.ts). Never its words. */
          const noted = (outcome: 'done' | 'not_done'): void => {
            deps.actions?.record({ kind: 'people_request_answer', ref: `request:${taskId}`, what: `Answered a request from ${from.name}`, target: from.name, asked: shown, outcome });
          };
          if (finished === 'sent') noted('done');
          // A yes to the answer that stood, and it did not go: that is written too. With no yes, nothing was decided.
          else if (shown.how !== 'system' && finished !== 'closed' && finished !== 'stop') noted('not_done');
          if (finished === 'closed' || finished === 'stop') return 'waits';
          if (finished === 'failed' || finished === 'late') { await stage.say(['I could not send it now. It waits for you.'], 3000, { mood: 'sorry' }); return 'waits'; }
          if (finished === 'sent') {
            store.requestState(taskId, 'done'); ended(); takenOf.delete(taskId);
            await stage.say(peerAsksToDo(row.words) ? ['Done. Told ', em(from.name), '. Only that left this laptop.'] : ['Sent. Only that left this laptop.'], 3200, { mark: 'check', who: from.name });
            // After five in a row that were sent as they were found: the offer to let this person have answers
            // without asking. Offered once. A no to it is an answer, and it is not offered again.
            if (!peerAsksToDo(row.words)) {
              const run = streak(from.id, streak(from.id) + 1);
              if (run >= NOTCH_PEOPLE_TRUST_AFTER && store.meta(`trust-no:${from.id}`) === null && (await ruleOf(from)) === 'asks') {
                const set = await setRule(stage, from, 'answers', [`That is ${run} times in a row you sent `, em(from.name), ' what I found. ']);
                if (set === false) store.setMeta(`trust-no:${from.id}`, '1');
              }
            }
            return 'settled';
          }
          store.requestState(taskId, 'no');
          ended();
          if (finished === 'gone') { await stage.say([em(from.name), ' took it back. Nothing was sent.'], 2800, { who: from.name }); return 'settled'; }
          // The engine was started anew since the yes: it does not hold the request any more, and nothing can be sent for it.
          if (finished === 'lost') { await stage.say(['I lost hold of what ', em(from.name), ' asked when I was started anew. Nothing was sent.'], 3600, { mood: 'sorry', who: from.name }); return 'settled'; }
          // Kept back, or closed too often to be asked again: the other side is told no, with nothing of this machine's.
          streak(from.id, 0);
          void link.refuse(taskId);
          await stage.say(['Told ', em(from.name), ' no. Nothing left this laptop.'], 3000, { who: from.name });
          return 'settled';
        } finally {
          onNotch.delete(taskId);
        }
      },
    });
  }

  // --- a request: what this machine asked ---

  /** The answer to something this machine asked: said, or opened to be read. */
  function answer(row: PeerRequestRow, from: PeerPerson): void {
    const theirs = `${from.name}'s ${NOTCH_NAME}`;
    const key = `answer:${row.id}`;
    const did = peerAsksToDo(row.words);
    store.take(key, row.peer);
    inbox.add({
      id: `people:${key}`, subject: `people:${key}`, class: 'person', speaks: true,
      title: () => (did ? ['Done on ', em(`${from.name}'s laptop`), '.'] : [em(theirs), ' answered.']),
      check: () => store.got(key)?.done !== true,
      play: async (stage) => {
        const lines = peopleLines(row.answer ?? '', NOTCH_PEOPLE_ANSWER_MAX);
        if (lines.length === 1 && lines[0]!.length <= NOTCH_PEOPLE_LINE_MAX) {
          // A thing that was done there, with their yes and in front of them.
          const said = await stage.offer(did ? ['Done on ', em(`${from.name}'s laptop`), ': ', lines[0]!] : [em(theirs), ': ', lines[0]!], 'ok', { who: from.name, mood: 'look' });
          if (said.act !== 'yes') return 'waits';
        } else {
          const first = await stage.offer(did ? ['It is done on ', em(`${from.name}'s laptop`), '. Read what was done?'] : [em(theirs), ' answered. Read it?'], 'read', { who: from.name, mood: 'look' });
          if (first.act !== 'yes') return 'waits';
          await stage.sheet([em(theirs)], [{ kind: 'note', say: ['You asked: ', peerPlain(row.words, 200)] }, { kind: 'paper', lines: lines.map((line) => [line]) }], { who: from.name });
        }
        store.done(key);
        return 'settled';
      },
    });
  }

  /** Looks at what became of what this machine asked. */
  async function follow(): Promise<void> {
    const open = store.openRequests('out');
    if (!open.length || link.account().engine !== 'up') return;
    let all: PeerRequest[];
    try { all = await link.requests(); } catch { return; }
    for (const row of open) {
      const from = person(row.peer);
      const end = all.find((one) => one.id === row.id && one.dir === 'out' && one.peer === row.peer)?.end ?? null;
      if (!from) continue;
      if (!end) {
        if (row.nudgedAt === null && now() - row.at >= NOTCH_PEOPLE_ASK_WAIT_MS) unanswered(row, from);
        continue;
      }
      inbox.remove(`people:late:${row.id}`);
      if (end.how === 'answered') {
        // What they wrote is kept as text and shown as text. Nothing is done with it.
        if (store.requestState(row.id, 'done', end.text.slice(0, NOTCH_PEOPLE_ANSWER_MAX * 2))) answer(store.requestOf(row.id)!, from);
        continue;
      }
      if (!store.requestState(row.id, 'no') || end.how === 'cancelled') continue;
      const theirs = `${from.name}'s`;
      const say: NotchPart[] = end.how === 'expired' ? [em(from.name), ' did not answer in time. It is closed.']
        : end.how === 'failed' && end.said ? [em(`${theirs} ${NOTCH_NAME}`), ' could not do it.']
          : end.how === 'declined' ? (peerAsksToDo(row.words) ? [em(from.name), ' said no. Nothing was touched on ', em(theirs), ' laptop.'] : [em(from.name), ' said no. Nothing left ', em(theirs), ' laptop.'])
            // A thing to do that was taken up and did not end: stopped there, or not possible. Something may have been done.
            : peerAsksToDo(row.words) ? ['It was not finished on ', em(theirs), ' laptop. Ask ', em(from.name), ' what was done.']
              // It was taken up and nothing was sent: kept back there, or not found. This machine cannot tell which.
              : ['Nothing came back from ', em(`${theirs} ${NOTCH_NAME}`), '. Nothing left ', em(theirs), ' laptop.'];
      news(`people:end:${row.id}`, say, say, { person: true, who: from.name, ms: 4200 });
    }
  }

  /** A request that is out too long: its asker is told once. */
  function unanswered(row: PeerRequestRow, to: PeerPerson): void {
    store.requestNudged(row.id);
    inbox.add({
      id: `people:late:${row.id}`, subject: `people:late:${row.id}`, class: 'rest', speaks: true,
      title: () => [em(to.name), ' has not answered.'],
      check: () => { const kept = store.requestOf(row.id); return !!kept && kept.state === 'new'; },
      play: async (stage) => {
        const said = await stage.choose([em(to.name), ' has not answered. Wait, or take it back?'], ['Wait', 'Take it back'], { who: to.name });
        if (said.act !== 'pick') return 'waits';
        if (said.index === 0) { await stage.say(['It waits. I will tell you what comes back.'], 3000); return 'settled'; }
        if (!(await link.takeBack(row.id))) { await stage.say(['I could not take it back now.'], 3000, { mood: 'sorry' }); return 'waits'; }
        store.requestState(row.id, 'no');
        await stage.say(['Taken back. ', em(to.name), ' will not be asked.'], 2800);
        return 'settled';
      },
    });
  }

  /** While something is out, its answer is looked for often: nothing announces it. */
  let followTimer: ReturnType<typeof setTimeout> | null = null;
  function following(): void {
    if (deps.noClock || followTimer) return;
    followTimer = setTimeout(() => {
      followTimer = null;
      void follow().finally(() => { if (store.openRequests('out').length) following(); });
    }, NOTCH_PEOPLE_FOLLOW_MS);
    (followTimer as { unref?: () => void }).unref?.();
  }

  /** Who was told, during this call, that the owner is on one. Each once, and each again when it is over. */
  const toldBusy = new Set<string>();
  /** Who is on a call, as their own Pillow said, and until when that is believed without another word. */
  const busyUntil = new Map<string, number>();
  const onACall = (id: string): boolean => (busyUntil.get(id) ?? 0) > now();

  /**
   * Something for the owner arrived while they are on a call. It is held,
   * as everything is then. Whoever sent it is told, once for the call, so
   * that the silence is not taken for an answer: "Leo is on a call. Leo's
   * Pillow holds it until Leo is free."
   */
  function heldForACall(item: PeerItem, from: PeerPerson): void {
    if (!deps.onCall?.() || toldBusy.has(from.id)) return;
    toldBusy.add(from.id);
    // The sentence is for a contact who is not on a Pillow.
    void link.tell(from.id, peerNoteText(`I am on a call. My ${NOTCH_NAME} holds this until I am free.`, { kind: 'busy', why: 'call' }), { replyTo: item.id });
    log('[peers] somebody was told that the owner is on a call');
  }

  /** The call is over: whoever was told of it is told that too. */
  function callOver(): void {
    if (toldBusy.size === 0 || deps.onCall?.()) return;
    for (const id of toldBusy) void link.tell(id, peerNoteText('I am off the call.', { kind: 'free' }));
    toldBusy.clear();
  }

  /** What arrives for the owner to see or answer, and is therefore held on a call. Not what the Pillows settle between themselves. */
  const forTheOwner = (item: PeerItem): boolean => {
    if (item.kind === 'task_request') return true;
    if (item.kind !== 'message') return false;
    const kind = peerNoteRead(item.text).note?.kind;
    return kind === undefined || kind === 'ask' || kind === 'look' || kind === 'file' || kind === 'file-want' || kind === 'time-want' || kind === 'agent' || kind === 'job' || kind === 'job-back';
  };

  async function lookNow(): Promise<void> {
    if (link.account().engine !== 'up' || !link.account().signedIn) return;
    let items: PeerItem[];
    try { items = await link.unread(); } catch { log('[notch] what arrived from the others could not be read'); return; }
    for (const item of items) {
      // What belongs to something this machine asked (a result, a no, a note of progress) is read with the
      // request itself (`follow`). Here it is only marked as taken in, so that it is not listed for ever.
      if (item.kind !== 'message' && item.kind !== 'task_request' && item.kind !== 'task_cancel') { void link.seen(item.id); continue; }
      const known = store.got(item.id);
      if (known?.done) { void link.seen(item.id); continue; }
      if (known && (inbox.has(`people:${item.id}`) || (item.task !== null && inbox.has(`people:req:${item.task}`)))) continue;
      let from = person(item.from);
      if (!from && now() - refreshedAt > NOTCH_PEOPLE_TICK_MS) { refreshedAt = now(); await link.refresh(); from = person(item.from); }
      // From a device that has no name here: not somebody the owner connected with. Left where it is.
      if (!from) continue;
      store.take(item.id, item.from);
      if (forTheOwner(item)) heldForACall(item, from);
      if (item.kind === 'task_cancel') {
        // They took their request back: it leaves, wherever it stood. Work that is under way sends nothing.
        const row = item.task ? store.requestOf(item.task) : null;
        if (row && row.dir === 'in' && row.peer === item.from && store.requestState(row.id, 'no')) {
          if (inbox.remove(`people:req:${row.id}`) || working.has(row.id)) news(`people:back:${row.id}`, [em(from.name), ' took it back.'], [em(from.name), ' took it back.'], { who: from.name, ms: 2400 });
          if (row.item) store.done(row.item);
        }
        store.done(item.id);
        void link.seen(item.id);
        continue;
      }
      if (item.kind === 'task_request') {
        if (!item.task) { store.done(item.id); continue; }
        // Kept as what can be read, line by line: the words that are shown are the words that are worked on.
        // One longer than can be read here is kept a little past the limit, so that it is known to be too long.
        store.request({ id: item.task, dir: 'in', peer: item.from, words: peopleLines(item.text, NOTCH_PEOPLE_REQUEST_MAX + 200).join('\n'), item: item.id });
        requestArrived(item.task);
        continue;
      }
      const { words, note } = peerNoteRead(item.text);
      if (isJobNote(note)) {
        const mine = jobs();
        // A laptop that keeps no chases can take none: a job that is offered is read as words, the rest is let go.
        if (mine) await mine.note(item, from, note);
        else if (note.kind === 'job') message(item, from, words);
        else { store.done(item.id); void link.seen(item.id); }
        continue;
      }
      if (isTimeNote(note)) {
        // A time that is asked for, and already on the notch or in the count, is not put there twice.
        if (note.kind !== 'time-want' || !inbox.has(`people:time-want:${note.id}`)) await times.note(item, from, note, words);
        continue;
      }
      if (isFileNote(note)) {
        if (files) {
          // An offer that is already on the notch, or in the count, is not put there twice.
          if (note.kind !== 'file' || !inbox.has(`people:file:${note.id}`)) await files.note(item, from, note, words);
          // Pieces come many at a time, and more than one look takes in: looked again until none is left.
          if (note.kind === 'file-part') again = true;
        } else if (note.kind === 'file') message(item, from, words);
        else { store.done(item.id); void link.seen(item.id); }
        continue;
      }
      if (note?.kind === 'busy' || note?.kind === 'free') {
        store.done(item.id);
        void link.seen(item.id);
        if (note.kind === 'free') { busyUntil.delete(from.id); continue; }
        // Said once for a call, however many things were sent during it.
        const told = onACall(from.id);
        busyUntil.set(from.id, now() + NOTCH_PEOPLE_BUSY_MS);
        if (!told) {
          const say: NotchPart[] = [em(from.name), ' is on a call. ', em(`${from.name}'s`), ` ${NOTCH_NAME} holds it until `, em(from.name), ' is free.'];
          news(`people:busy:${item.id}`, say, say, { person: true, who: from.name, ms: 3600 });
        }
        continue;
      }
      if (note?.kind === 'look') { message(item, from, words, note); continue; }
      if (note?.kind === 'agent') { agentOffered(item, from, note); continue; }
      if (note?.kind === 'agent-yes' || note?.kind === 'agent-no') { agentAnswered(note.of, note.kind === 'agent-yes', from); store.done(item.id); void link.seen(item.id); continue; }
      if (note && note.kind !== 'ask') {
        answered(item, from, note);
        store.done(item.id);
        void link.seen(item.id);
      } else if (note) question(item, from, words, note.options);
      else message(item, from, words);
    }
  }

  function look(): Promise<void> {
    if (looking) { again = true; return looking; }
    looking = (async () => {
      try {
        do { again = false; await lookNow(); } while (again);
      } finally { looking = null; }
    })();
    return looking;
  }

  /** A question that is out too long: its asker is told once, and says what becomes of it. */
  function late(sent: PeerSentRow): void {
    const to = person(sent.to);
    if (!to) return;
    store.nudged(sent.id);
    inbox.add({
      id: `people:late:${sent.id}`, subject: `people:late:${sent.id}`, class: 'rest', speaks: true,
      title: () => [em(to.name), ' has not answered.'],
      check: () => { const row = store.sentTo(sent.id, sent.to); return !!row && (row.state === 'sent' || row.state === 'seen'); },
      play: async (stage) => {
        const answer = await stage.choose([em(to.name), ' has not answered. Ask again, or take it back?'], ['Ask again', 'Wait', 'Take it back'], { who: to.name });
        if (answer.act !== 'pick') return 'waits';
        if (answer.index === 0) { inbox.after(() => ask(to, sent.words, sent.id)); return 'settled'; }
        if (answer.index === 1) { await stage.say(['It waits. I will tell you when ', em(to.name), ' answers.'], 3000); return 'settled'; }
        // Every sending of the question is taken back: it may have been asked again.
        let back: PeerSent = { ok: false, why: 'refused' };
        for (const id of store.sendings(sent.id)) {
          const one = await link.tell(to.id, peerNoteText('Taken back.', { kind: 'back', of: id }));
          if (one.ok || !back.ok) back = one;
        }
        if (!back.ok) { await stage.say(sorry(back), 3200, { mood: 'sorry' }); return 'waits'; }
        store.mark(sent.id, 'back');
        await stage.say(['Taken back. ', em(to.name), ' will not be asked.'], 2800);
        return 'settled';
      },
    });
  }

  async function tick(): Promise<void> {
    await look();
    await follow();
    for (const sent of store.unanswered(now() - NOTCH_PEOPLE_ASK_WAIT_MS)) late(sent);
    // An asking for a file that is out as long is said the same way.
    files?.late(now() - NOTCH_PEOPLE_ASK_WAIT_MS);
    callOver();
    // A job that was taken here and has ended is told to whoever gave it.
    await jobs()?.tick().catch(() => { /* told at the next look */ });
  }

  if (store.openRequests('out').length) following();
  /** After the brain was started anew: what waited for the person waits again, once the people are known. */
  let restored = false;
  function restore(): void {
    if (restored || !others().length) return;
    restored = true;
    for (const row of store.openRequests('in')) if (row.state !== 'new') asked(row.id);
    files?.restore();
    for (const key of store.waiting()) {
      if (!key.startsWith('answer:')) continue;
      const row = store.requestOf(key.slice('answer:'.length));
      const from = row ? person(row.peer) : null;
      if (row && from && row.state === 'done') answer(row, from);
    }
  }
  link.onArrival(() => { void look(); });
  link.onChange(() => { restore(); inbox.refresh(); void look(); });
  // The server went on or off: Home's row for it says so.
  setup?.onChange(() => { inbox.refresh(); });

  return {
    row, rows, open, server, route, intents: () => byRoles, read, reads, look, tick,
    roleNames: (word) => withRole(word).map((one) => one.name),
    names: () => others().map((one) => ({ name: one.name })),
    fileTargets: () => (files && link.account().engine === 'up' && link.account().signedIn ? others().map((one) => ({ id: one.id, name: one.name })) : []),
    sendFile(to, file) { const one = person(to); if (!files || !one) return false; files.send(one, file); return true; },
    filesIdle: () => files?.idle() ?? Promise.resolve(),
    stop() { if (timer) clearInterval(timer); if (followTimer) clearTimeout(followTimer); },
  };
}

/** What the organisation is made from, of the product (./real.ts, `NotchRealDeps['peers']`). */
export interface NotchPeopleGiven extends Pick<NotchPeopleDeps, 'link' | 'store' | 'openPage' | 'work' | 'setup' | 'think'> {
  files?: Omit<NonNullable<NotchPeopleDeps['files']>, 'arrived'>;
  noClock?: boolean;
  actions?: NotchActions | null;
}

/**
 * The organisation, the people whose Jarvises this one may talk to (./people.ts), as a feature of the notch
 * (./feature.ts): its words, its rows in Home, and its own clock. Only with the engine's switch on. What it
 * leans on is made after it, and asked for when it is needed.
 */
export function notchPeopleFeature(given: NotchPeopleGiven | undefined): NotchFeatureDef<'people'> {
  return {
    id: 'people',
    wants: ['mail', 'around', 'standing', 'agents', 'put', 'drop'],
    make(ctx) {
      if (!given) return null;
      const api = attachNotchPeople({
        inbox: ctx.inbox, link: given.link, store: given.store, openPage: given.openPage, log: ctx.log, actions: given.actions,
        ...(given.work ? { work: given.work } : {}),
        ...(given.setup ? { setup: given.setup } : {}),
        ...(given.think ? { think: given.think } : {}),
        // A time that is free for two people: the owner's calendar, read the way the mail layer reads it.
        time: { calendar: (from: number, to: number) => { const mail = ctx.use('mail'); return mail ? mail.calendar(from, to) : Promise.resolve(null); } },
        // On a call what arrives is held, and whoever sent it is told.
        onCall: () => ctx.use('around')?.onCall() ?? false,
        // The owner's chases, for a job that changes hands.
        chases: () => ctx.use('standing'),
        // The owner's agents, to send one to somebody, and to make one that somebody sent and the owner took on.
        agents: { list: () => ctx.use('agents')?.list() ?? [], take: (sentence: string) => ctx.use('agents')?.take(sentence) ?? false },
        // What was last circled and is still held, for "send this to Leo".
        look: () => { const held = ctx.use('put')?.held() ?? null; return held ? { what: held.what, rows: held.rows, app: held.app } : null; },
        // A file that arrived is held by the notch like one that was dropped on it, with the same card.
        ...(given.files ? { files: { ...given.files, arrived: (file: { name: string; bytes: Uint8Array; from: string; place: string | null }) => ctx.use('drop')?.arrived(file) ?? false } } : {}),
        ...(given.noClock ? { noClock: true } : {}),
      });
      return {
        api,
        intents: () => api.intents(),
        homeRows: () => api.rows(),
        open: async (stage, row) => {
          if (row === 'people') await api.open(stage);
          else if (row === 'people-server') await api.server(stage);
          else return false;
          return true;
        },
        stop: () => api.stop(),
      };
    },
  };
}
