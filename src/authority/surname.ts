/**
 * Whether the word after somebody's first name is another surname: "send the report to Anna Bianchi" when the
 * Anna known is Anna Rossi, "tell Leo Rossi hi" when the Leo here is Leo Bianchi. That whole name is nobody
 * known, and it is not taken for them by the first name (the owner's review, 9 December 2026, C18).
 *
 * One rule for the two places that read it: who a send goes to after outside content (./owner-word.ts,
 * `wordsName`), and whom a word on the notch is for (../notch/people-read.ts, `peopleOtherSurname`).
 *
 *   - A capital initial, with or without its dot ("Anna B."), that is no initial of their surname: another.
 *   - A word joined by a hyphen ("Rossi-X") that is not their whole surname: another.
 *   - A capitalised word, when what follows it is what follows a whole name ("to Anna Bianchi", "send Anna
 *     Bianchi the report", "tell Leo Rossi hi"), not more of a thing ("send Anna Excel sheet"). At the end of a
 *     sentence that tells somebody something it is the message ("tell Leo Ciao"), unless it is the surname of
 *     somebody else known.
 *   - In small letters: the name of somebody else known ("send it to anna bianchi" with a Bianchi known), or,
 *     where the first name was typed in small letters too, any word that is no common word ("tell leo rossi call
 *     me", "send the report to anna verdi asap"), except one alone at the end of a word to him ("tell leo ciao"). A
 *     word typed small after a name typed with its capital is a word ("tell Leo bring the deck"). All in small
 *     letters a word and a surname look alike: "tell leo meeting tomorrow" is taken for a whole name, and asked
 *     about or said not to be caught.
 */

const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** What may follow a whole name where it is who something is for: the start of what is sent or said. */
const FOLLOWS = /^(?:the|a|an|my|our|this|that|these|those|his|her|their|its|it|some|all|hi|hello|hey|thanks|please|now|today|tonight|tomorrow|asap|and|or|to|if|whether|about|know|i|i'm|i’m)$/;
/** Words that may follow a first name and are no surname: what a message opens with, days, months. */
const NOT_A_SURNAME = /^(?:i|i'm|i’m|i'll|i’ll|i'd|i’d|hi|hello|hey|thanks|thank|please|sorry|good|great|yes|no|ok|okay|the|this|that|these|those|here|we|you|it|its|my|our|your|let|can|could|will|would|do|did|is|are|was|were|what|when|where|why|how|who|if|and|but|so|on|in|at|for|to|about|congrats|congratulations|stop|done|wait|call|welcome|happy|remember|today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)$/;
/** Small words that may end the place of a name and are no surname: "send it to anna now". */
const NOT_A_SURNAME_SMALL = /^(?:too|also|again|asap|first|later|soon|right|back|instead|then|tonight|yesterday|urgently|quickly|directly|only|anyway|as|well|now)$/;
/**
 * Verbs that need words after the name: a capitalised word that ends the sentence after them is the message ("tell
 * Leo Ciao"). Not "message", "ping", "text", "dm": "message Anna Bianchi" is all there is to say (the review of 9
 * December 2026).
 */
const TELLS = /^(?:tell|scrivi|di|dillo)$/;
export interface SurnameAfter {
  /** The word right after the first name, as written. Absent at the end. */
  next: string | undefined;
  /** The word after that, as written. '' at the end. */
  after: string;
  /** The first name as it was written. */
  first: string;
  /** The word before the first name, lower case ("tell", "to", "send"). */
  lead: string;
  /** The words of their own name, lower case, split at spaces only ("rossi-bianchi" stays whole). */
  own: readonly string[];
  /** The words of the names of everybody else known, lower case. */
  others: ReadonlySet<string>;
  /** Words that name nobody where they stand (the reader's own list): never a surname. */
  common?: (low: string) => boolean;
  /** A quote, a dash or a colon right after the word: the name ended there ("tell Leo Rossi: call me"). */
  cut?: boolean;
}

/** The parts after a hyphen that make a word, not a joined surname: "Follow-up", "Check-in", "Re-send", "X-ray". */
const JOINED_WORD = /^(?:up|ups|in|ins|out|on|ons|off|offs|over|back|down|send|mail|ray|rays|op|ops|order|orders|check|time|line|book|date|run|end|mind)$/;

export function otherSurnameAfter(at: SurnameAfter): boolean {
  if (!at.next) return false;
  const possessive = /['’]s$/u.test(at.next);
  const next = at.next.replace(/['’]s$/u, '').replace(/\.$/u, '');
  if (!next) return false;
  const low = plain(next);
  const own = at.own.map(plain);
  const ownParts = new Set(own.flatMap((word) => word.split(/[^\p{L}\p{N}]+/u)).filter(Boolean));
  const after = plain(at.after.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
  // "Anna B.": an initial that is not one of theirs.
  if (/^\p{Lu}$/u.test(next) && low !== 'i' && low !== 'a') return !own.some((word) => word.startsWith(low));
  if (low.length < 3 || NOT_A_SURNAME.test(low) || at.common?.(low)) return false;
  // "Anna Rossi-X": only their whole surname is theirs. A joined surname begins with a capital ("Rossi-Verdi",
  // "D'Amico-Verdi", "Rossi-verdi"); "Follow-up", "Check-in", "Re-send" and "X-ray" are words (`JOINED_WORD`).
  // Then it is read as any capitalised word.
  if (/[-‐]/u.test(next)) {
    const tail = low.split(/[-‐]/u).at(-1) ?? '';
    // A word part only in small letters: "Smith-Ray" is a surname, "X-ray" a word (the review of 9 December 2026).
    const smallTail = /[-‐]\p{Ll}[^-‐]*$/u.test(next);
    if (own.includes(low) || !/^\p{Lu}[\p{L}'’]*[-‐]\p{L}/u.test(next) || (smallTail && JOINED_WORD.test(tail))) return false;
  } else if (ownParts.has(low)) return false;
  const tells = TELLS.test(at.lead);
  if (/^\p{Lu}/u.test(next)) {
    if (possessive || at.cut) return true;
    // A joined surname is no one-word message: "tell Leo Bianchi-Rossi".
    if (!after) return tells ? at.others.has(low) || /[-‐]/u.test(next) : true;
    // A number after it is a time or an amount in the words: "tell Leo Rossi 8pm works".
    return FOLLOWS.test(after) || /^\p{N}/u.test(after);
  }
  if (at.others.has(low)) return true;
  // In small letters only where the first name was written small too. A word and a surname look the same there:
  // "tell leo meeting tomorrow" is taken for a whole name nobody has, and is said not to have been caught, rather
  // than "tell leo rossi call me" going to the Leo there is (the reviews of 9 December 2026: who it goes to comes
  // first; a question or a "not caught" is the price). A word alone at the end of a word to him is the message.
  if (/^\p{Lu}/u.test(at.first) || NOT_A_SURNAME_SMALL.test(low)) return false;
  // Whatever follows: all in small letters nothing tells a surname from a word but the words that are none.
  return after !== '' || at.cut === true || !tells;
}
