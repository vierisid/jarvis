/**
 * The one table of what a sentence can mean to the notch itself.
 *
 * Every part of the notch that has words of its own ("watch me", "tell Leo
 * ...", "settings") hands over a list of intents, and this file decides which
 * of them takes a sentence. Nothing else decides it: the notch asks here once
 * for each instruction (./asks.ts keeps the answer on the instruction), and
 * so does the corpus of what every sentence means (./intents-corpus.test.ts).
 *
 * An intent is one thing the fixed words can do. Its `match` is the fast
 * path: the part's own regexes, with no model and no waiting. A sentence
 * that no intent matches is an instruction for the assistant like any other.
 *
 * ## What kind of act an intent is (`act`)
 *
 * This is what the owner's words cover when they fit the intent, and it is
 * the field that the question "did the owner ask for this?" is answered
 * from (docs/notch/README.md, rules 44 and 261). It names the strongest
 * thing the intent can lead to, not what it does on a quiet day:
 *
 *   none      Shows, opens or notes something on the notch itself. Nothing
 *             leaves this machine, nothing in another window changes, and
 *             nothing is left standing. Opening the settings sheet is here
 *             (opening is not changing).
 *   answer    Answers a line that is up on the notch: its yes, its no, a
 *             choice, a new value for one of its words. What that does is
 *             the line's own, and is not known from the words: whoever
 *             reads this field has to ask what the line was about. A yes
 *             to "make agent" creates, a yes to a mail's line sends.
 *   screen    Works in the owner's own windows: the pointer, clicks, keys,
 *             a paste, or taking a paste back.
 *   send      Something goes to another person or another machine: a word,
 *             a question, a file, an agent, a job, a mail, the free times of
 *             a calendar.
 *   create    Makes a standing thing: an agent, a chase, a job that was
 *             shown, an eye that is kept on somebody's mail.
 *   command   Runs a program or a shell command. No fixed word does this
 *             today. It is here so that a reading of a sentence (the next
 *             step) and the owner's-word check have one closed set.
 *   install   Installs or removes software. No fixed word does this today.
 *   settings  Changes how Jarvis itself behaves from now on: a rule for one
 *             person, a switch.
 *
 * An instruction that no intent took has no act here: what its words cover
 * is for whoever reads the sentence to say, and until somebody does they
 * cover nothing.
 *
 * ## Whether it acts at once (`first`)
 *
 *   'acts'    its run does the thing with nothing asked.
 *   'yes'     its run shows a line that waits for a yes: nothing happens
 *             without one.
 *   'fuse'    its run shows a line under a fuse: it can be taken back while
 *             the fuse burns, and goes by itself when it has burnt.
 *
 * The rule, held by a test over the table: an intent whose act is screen,
 * send or create shows a line first ('yes' or 'fuse'), unless it names the
 * live context that its words are about (`live`): the thing that is held,
 * the job that was just shown, the paste that was just made. Words alone
 * never set the hands to work. One intent is let off, and says why
 * (`alone`): an eye is kept at once, as it always was.
 *
 * ## Order (`band`, `over`)
 *
 * The table is asked from the top, and the first intent that matches takes
 * the sentence. No model settles it. The order is declared:
 *
 *   1. control   a word that stops everything ("pause")
 *   2. up        an answer to what is up on the notch now, or was a moment
 *                ago: day one waiting to hear the person, a draft, a line
 *                that takes a yes, a showing that waits for "done"
 *   3. command   something to do
 *   4. open      something of the notch's own to open
 *   5. said      what was said over a line that was up, when it is none of
 *                the above: a no, a choice, a new value for a word
 *
 * Inside a band the order is the order the parts are handed over in, and
 * inside a part the order of its list. A plain yes said over an offer
 * ("do it", "go ahead") stands with what is up, so it is the yes to that
 * offer, also when a job was once shown that "do it" could mean
 * (docs/notch/README.md, rule 206). Everything else that is said over a
 * line is asked last: "undo", "watch me" and "tell Anna" keep their own
 * meaning also when a choice on the line happens to read the same.
 *
 * When a sentence can be matched by two intents, the one that takes it says
 * so: `over` names the intents it is taken from. A test over the corpus
 * holds that no sentence there is matched twice without it, so a new intent
 * cannot quietly take, or lose, somebody else's words.
 *
 * ## Words that are not an intent (`never`)
 *
 * Sentences that look like the intent and are not: "do it by email" is not
 * the job that was shown. A test holds that the fast path of the intent
 * does not take them. They are also what a reading of a sentence (the next
 * step) is shown as "none of these".
 *
 * ## A reply (`inReply`)
 *
 * When the assistant has asked something back and the person answers, what
 * they say is the answer: it goes to the assistant, and no intent takes it.
 * "Do it", said to "Shall I send it?", is not the job that was shown. Only
 * an intent marked `inReply` is still asked: "pause", which pauses whatever
 * is on the notch, and "undo", which takes back the notch's last paste.
 *
 * ## A sentence the fixed words miss (`read`, `NotchAsksFor`)
 *
 * The fixed words are English, with a little Italian, and they are exact.
 * A sentence that none of them fits is read once by a small model
 * (./intent-read.ts), which may say that it is one of the intents here, in
 * other words or another language: "impostazioni", "tienimi d'occhio la
 * risposta di Sam". The model proposes and this table disposes. An intent
 * can be read only when it says how (`read`): from what the model filled in
 * (`slots`) it gives the fixed words that say the same thing, and those
 * words are then put to the table like any sentence. So a reading passes
 * every check a fixed match does, because it is one: the order of the
 * bands, the state the intent needs, the reply rule, the line or the fuse
 * before anything goes. An intent without `read` is only ever its fixed
 * words: the control word, an answer to what is up, anything that sets the
 * hands to work at once on a thing that is held or was just pasted.
 *
 * For a sentence that no intent takes, the same reading says what kinds of
 * act the sentence asks for (`NotchAsksFor`): that is the answer to "what do
 * the owner's words cover" for an instruction, and it goes with the turn
 * (./asks.ts, `asksFor`). When the sentence was not read (no model, too
 * slow, an answer that is none) there is no such answer, and the words
 * cover nothing, as before.
 */

/** What kind of act an intent is. See the top of this file. */
export type NotchIntentAct = 'none' | 'answer' | 'screen' | 'send' | 'create' | 'command' | 'install' | 'settings';

/** The acts that need a line first, or a live context that the words are about. */
export const NOTCH_INTENT_ACTS_GUARDED: readonly NotchIntentAct[] = ['screen', 'send', 'create', 'command', 'install'];

/**
 * Where an intent stands among the others:
 *   control   a word that stops or wakes everything
 *   up        an answer to what is up on the notch now, or was a moment ago
 *   command   something to do
 *   open      something of the notch's own to open
 *   said      what was said over a line that was up, and is none of the above
 */
export type NotchIntentBand = 'control' | 'up' | 'command' | 'open' | 'said';

/** The bands, in the order they are asked in. */
export const NOTCH_INTENT_BANDS: readonly NotchIntentBand[] = ['control', 'up', 'command', 'open', 'said'];

/**
 * How some words came: typed or spoken, and when the typing was sent or the talk keys went down. `reply`: they
 * are the answer to a question the assistant asked back, typed into its line or said while it was up.
 */
/**
 * `read`: the sentence was not taken by the fixed words; a model read it and named this intent
 * (./intent-read.ts). An intent that acts on the screen, sends or creates then always shows its line first,
 * whatever is live: the model proposes, and only the owner's yes disposes (`readAsks`).
 */
export interface NotchIntentHow { source: 'spoken' | 'typed' | 'offered' | 'shown'; at: number; reply?: boolean; read?: boolean }

/**
 * What an intent would do with a sentence: what the ledger says was done, and the doing. Nothing happens until
 * `run`. `done`, when given, is told what came of it when that is only known after the doing (a bare "stop":
 * whether the line it was said over took it): the ledger writes it beside `did`.
 */
export interface NotchIntentHit { did: string; run(done?: (did: string) => void): void }

export interface NotchIntent {
  /** `<part>.<what>`, as in 'teach.run'. Never changed once it is out: it is what is kept on an instruction. */
  id: string;
  /** The part that handed it over, by the name ./real.ts has for it. */
  feature: string;
  /** What it is, in one line, as a person would say it. */
  says: string;
  band: NotchIntentBand;
  act: NotchIntentAct;
  first: 'acts' | 'yes' | 'fuse';
  /** The live context its words are about, when it acts at once on the screen, sends or creates. */
  live?: string;
  /** Why it may act at once with no line and no live context. Only where that is how it always was. */
  alone?: string;
  /** Sentences that are this intent, when the state it needs holds. */
  examples: readonly string[];
  /** Sentences that look like it and are not: its fast path must not take them. */
  never?: readonly string[];
  /**
   * The intents further down that can match a sentence this one takes. 'any': it takes whatever is said while
   * what it answers is up (day one waiting to hear the person, a draft that is open).
   */
  over?: readonly string[] | 'any';
  /** Still asked when the words are the reply to a question the assistant asked back: the control word, and the take-back. */
  inReply?: boolean;
  /**
   * Done as soon as the words are in, also when the notch is not free for the instruction's own line: a fuse
   * that burns keeps everything else off the notch, and a bare "stop" said over it must take it back before it
   * runs out (./said.ts). Only `said.stop`.
   */
  now?: true;
  /** The fast path: the part's own fixed words. Null when the sentence is not this intent now. */
  match(text: string, how?: NotchIntentHow): NotchIntentHit | null;
  /**
   * How a reading of a sentence that the fixed words missed can be this intent (./intent-read.ts). Not there:
   * only the fixed words are it.
   */
  read?: NotchIntentRead;
  /**
   * For an intent with `read` whose act is guarded and that acts at once (`first: 'acts'`): it shows a line
   * and waits for a yes when `how.read` is set. Without it such an intent cannot be named by a reading at all.
   */
  readAsks?: true;
}

/** How an intent is reached from a reading of a sentence. See the top of this file. */
export interface NotchIntentRead {
  /** What the model fills in, by name, each with one line that says what it is. None: the intent needs nothing but its name. */
  slots?: Readonly<Record<string, string>>;
  /**
   * The fixed words that say the same thing, built from what was filled in: they are put to the table, and
   * have to be taken by this intent. Null when what was filled in is not something this intent can take: a
   * name the sentence does not have, a time that is none. `sentence` is what the owner said.
   */
  words(slots: Readonly<Record<string, string>>, sentence: string): string | null;
}

/** An intent that needs nothing filled in: it is read as these fixed words. */
export const readAs = (words: string): NotchIntentRead => ({ words: () => words });

/** The words of something, as they are told apart: small letters, and nothing but letters and digits. */
const plainWords = (text: string): string[] => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}@.]+/gu, ' ').replace(/(^|\s)[.]+|[.]+(?=\s|$)/g, ' ').split(/\s+/).filter(Boolean);

/**
 * Whether every word of `value` stands in the sentence the owner said. What a reading fills in is taken only
 * when it does: a name, or what an agent is to do, comes out of the owner's own words and is never the
 * model's. "Sam" is in "avvisami quando Sam risponde"; "Eve" is not.
 */
export function saidIn(sentence: string, value: string): boolean {
  const have = new Set(plainWords(sentence));
  const want = plainWords(value);
  // "Sams", as speech writes "Sam's" down, is Sam.
  return want.length > 0 && want.every((word) => have.has(word) || have.has(`${word}s`));
}

/**
 * The kinds of act a sentence can ask for, as a reading of it says them. The acts of an intent (`NotchIntentAct`)
 * without "none" and "answer", which are not things a sentence asks for.
 */
export type NotchSentenceAct = 'send' | 'command' | 'install' | 'settings' | 'screen' | 'create';
export const NOTCH_SENTENCE_ACTS: readonly NotchSentenceAct[] = ['send', 'command', 'install', 'settings', 'screen', 'create'];

/**
 * What an instruction asks for, as far as it was read. This is the one field the check of "did the owner ask
 * for this?" reads for a sentence that no intent took (docs/notch/README.md, rule 44, and rule 265 of "What a sentence means"):
 *
 *   acts   the kinds of act the sentence asks for. Empty: it asks for none (a question to be answered).
 *          "screen" is something in the window in front: where a thing is, how to do something there.
 *   by     who said so. 'intent': an intent of the table took the sentence, and `acts` is that intent's own
 *          act (never the model's word). 'reading': no intent took it, and the model read it.
 *
 * Null, or not there: the sentence was not read (no model, too slow, a reply, an answer that was none). Then
 * its words cover nothing, and whoever asks has to treat it as it did before there was a reading.
 */
export interface NotchAsksFor {
  acts: readonly NotchSentenceAct[];
  by: 'intent' | 'reading';
  /**
   * The model was shown what is on the screen beside the sentence (owner decision B15). What it says the
   * sentence asks for may then come from the screen and not from the owner: it can only narrow what his
   * words cover, never widen it (./asks.ts, `sentenceAsks`).
   */
  screen?: true;
}

/** A part that has words of its own. */
export interface NotchIntentSource { intents(): readonly NotchIntent[] }

/** A sentence that an intent took. */
export interface NotchRouted extends NotchIntentHit { intent: NotchIntent }

/**
 * The lists of the parts as one table, in the order it is asked in: by band, and inside a band in the order
 * the lists are given in. A part that was not made gives none.
 */
export function notchIntentTable(lists: readonly (readonly NotchIntent[] | null | undefined)[]): NotchIntent[] {
  const given = lists.flatMap((list) => list ?? []);
  const ids = new Set<string>();
  for (const intent of given) {
    if (ids.has(intent.id)) throw new Error(`two intents are called ${intent.id}`);
    ids.add(intent.id);
    if (!NOTCH_INTENT_BANDS.includes(intent.band)) throw new Error(`${intent.id} stands in no band`);
  }
  return NOTCH_INTENT_BANDS.flatMap((band) => given.filter((intent) => intent.band === band));
}

/** Whether an intent is asked about these words at all: a reply to the assistant's question is only a control word's. */
const asked = (intent: NotchIntent, how?: NotchIntentHow): boolean => how?.reply !== true || intent.inReply === true;

/** Which intent of the table takes the sentence: the first that matches. Null when none does. */
export function resolveIntent(table: readonly NotchIntent[], text: string, how?: NotchIntentHow): NotchRouted | null {
  for (const intent of table) {
    if (!asked(intent, how)) continue;
    const hit = intent.match(text, how);
    if (hit) return { intent, did: hit.did, run: (done) => hit.run(done) };
  }
  return null;
}

/**
 * Every intent of the table that matches the sentence, in the order of the table: the first is the one that
 * takes it. For the tests that hold the declared overlaps; the notch itself asks `resolveIntent`.
 */
export function matchingIntents(table: readonly NotchIntent[], text: string, how?: NotchIntentHow): NotchIntent[] {
  return table.filter((intent) => asked(intent, how) && intent.match(text, how) !== null);
}

/**
 * The first of the notch's own commands, and of what it opens, that takes these words (bands `command` and
 * `open`), or null. With a mail draft open these come before the draft (owner decision B14, 1 December 2026):
 * ./mail/notch.ts asks this before it takes words as what the reply is to say.
 */
export function notchOwnFirst(table: readonly NotchIntent[], text: string, how?: NotchIntentHow): NotchIntent | null {
  return table.find((intent) => (intent.band === 'command' || intent.band === 'open') && asked(intent, how) && intent.match(text, how) !== null) ?? null;
}

/** A part's own `route`: the first of its intents that takes the words. */
/** Words that only ask politely, in front of a command of a few fixed words. */
const POLITE_WORDS = 'ok(?:ay)?|so|um+|uh+|er+|oops|hey|hi|right|well|now|and|then|just|please|kindly|actually|jarvis|pillow|hold on|wait|can you|could you|would you mind|would you|will you|can we|could we|i need you to|i want you to|i(?:\'d| would) like you to|go ahead and|per favore|puoi|potresti';
const POLITE_LEAD = new RegExp(`^(?:(?:${POLITE_WORDS}|i need to|i want to|i(?:'d| would) like to)[,\\s]+)+`, 'i');
/**
 * The same without the speaker's own wish ("I want to", "I need to", "I'd like to"): for the words that stop or
 * take back at once, "I want to pause" says what the speaker means to do, not what the notch is to do (review of
 * 7 December 2026, C6). "I want you to pause" is still asked of the notch.
 */
const POLITE_LEAD_ASKED = new RegExp(`^(?:(?:${POLITE_WORDS})[,\\s]+)+`, 'i');
/** And behind it. */
const POLITE_TAIL = /(?:[,\s]+(?:please|thanks|thank you|for me|now|right now|for now|per favore|grazie|adesso|ora|subito))+$/i;

/**
 * A command with the polite words around it taken off: "can you pause", "ok so pause" and "pause now thanks"
 * are "pause"; "could you please undo that" is "undo that"; "would you paste it for me" is "paste it".
 *
 * For the commands that are a few fixed words (pause, undo, put it here): what is left still has to be those
 * words and nothing else, so "can you pause the music" stays an instruction. Until 2 December 2026 each of
 * them let in three or four small words of its own, and of fourteen ordinary ways to say "pause" eleven went
 * to the assistant, with no model under them to read it either (the audit of 1 December 2026).
 */
export function notchPlainCommand(text: string, options: { wish?: boolean } = {}): string {
  const said = text.trim().replace(/[\u2019`\u00b4]/g, "'").replace(/\s+/g, ' ').replace(/[\s.!?]+$/, '');
  return said.replace(options.wish === false ? POLITE_LEAD_ASKED : POLITE_LEAD, '').replace(POLITE_TAIL, '').replace(/[\s,.!?]+$/, '').trim();
}

export function routeByIntents(list: readonly NotchIntent[], text: string, how?: NotchIntentHow): NotchIntentHit | null {
  const hit = resolveIntent(list, text, how);
  return hit ? { did: hit.did, run: (done) => hit.run(done) } : null;
}
