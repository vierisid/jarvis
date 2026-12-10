/**
 * Agents (pass 11): a sentence becomes an agent, and each agent has its own
 * name and its own rung of trust.
 *
 *   "Every Monday send Sam the numbers."
 *
 * The sentence is read back with its schedule as a word that can be changed.
 * One yes, and it is built: an agent is a workflow of the product's, made by
 * the product's own composer and switched on. It starts on the first rung,
 * "asks first": every step that acts is shown before it happens. The plan:
 * "one yes creates and enables it at asks first". The same sentence twice is
 * refused.
 *
 * Trust is per agent (decision F). The rungs are "asks first", "tells you
 * after" and "acts alone". After five runs in a row that went well, the next
 * rung is offered once; a no leaves it where it is until five more. The rung
 * is also a word on the agent's row, and can be changed there at any time.
 * What a rung may and may not let go is decided where a workflow's step is
 * judged (src/workflows/runtime/agent-rung.ts): money and deleting always
 * ask.
 *
 * Which workflow is an agent, what it is called and where it stands is kept
 * in a table that only an answer on the notch writes. A workflow's own notes
 * would be the wrong place: the assistant can write those.
 *
 * The words are the prototype's (v15: sentence, createAgent, viewAgents, the
 * `trust` moment), and "Freedom" for the rung is the demo's (./demo.ts).
 */
import { notchAskedHow, type NotchActionAsked, type NotchActionOutcome, type NotchActions } from './actions.ts';
import type { Database } from 'bun:sqlite';
import type { NotchFeatureDef } from './feature.ts';
import type { NotchInbox } from './inbox.ts';
import type { NotchBead, NotchBlock, NotchPart, NotchWord } from './protocol.ts';
import type { NotchStage } from './stage.ts';
import { readAs, routeByIntents, saidIn, type NotchIntent } from './intents.ts';
import { WHEN_DAY_NAMES, nextWhen, readSchedule, readWhen, sayWhen, sayWhenPlain, whenMoment, whenWords, type NotchWhen } from './when.ts';

const em = (text: string): NotchPart => ({ em: text });

/**
 * Whether the time a reading gave can be the owner's own: when the sentence writes numbers, the hour (as a
 * 12- or a 24-hour clock) and any minutes are among them. A sentence with no number ("ogni sera", "alle
 * sei") is read in words, and its time is the reading's, said back on the line before anything is made.
 */
function whenFromSentence(when: { hour: number; minute: number }, sentence: string): boolean {
  const numbers = new Set((sentence.match(/\d+/g) ?? []).map(Number));
  if (numbers.size === 0) return true;
  const hours = [when.hour, when.hour % 12 === 0 ? 12 : when.hour % 12];
  return hours.some((hour) => numbers.has(hour)) && (when.minute === 0 || numbers.has(when.minute));
}
const word = (name: string, value: string, options: readonly string[], more: Partial<NotchWord> = {}): NotchPart =>
  ({ word: { name, value, options: [...new Set(options)], ...more } });
const cap = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

export const NOTCH_AGENT_RUNGS = ['asks first', 'tells you after', 'acts alone'] as const;
export type NotchAgentRung = (typeof NOTCH_AGENT_RUNGS)[number];
/** The names agents are given, in order. */
export const NOTCH_AGENT_NAMES = ['Tony', 'Mara', 'Enzo', 'Livia', 'Ada', 'Nico'] as const;
export const NOTCH_AGENT_SCHEDULES = ['Monday at 9:00', 'Monday at 14:00', 'Friday at 16:00', 'day at 9:00'] as const;
/** How many runs in a row must have gone well before the next rung is offered. */
export const NOTCH_AGENT_GOOD_RUNS = 5;
/** How often the agents' runs are looked at. */
export const NOTCH_AGENT_TICK_MS = 30_000;

const LEAD = '(?:(?:ok(?:ay)?|hey|jarvis|pillow|please|now|and|then|so)[,\\s]+)*';
/** How a request is put when it is put politely. A request put as a question is still a request. */
const POLITE = "(?:(?:can|could|would|will) you(?: please)?|please|i (?:want|need)(?: you)? to|i(?: would|'d) like(?: you)? to)\\s+";
const MAKE = '(?:make|create|build|set up|add|give)(?: me)?';
/** What an agent is also called. On the notch it is always an agent. */
const KIND = '(?:agent|workflow|automation|routine|bot)';

export interface AgentSentence {
  /** The schedule that was said, as the notch says one: "Monday at 9:00". Null for an agent that waits for something to happen. */
  when: string | null;
  /** What it does, without the schedule: "send Sam the numbers". For one that waits, the whole sentence. */
  job: string;
  /** It was asked for as an agent and names no schedule: "an agent that replies to new leads". */
  agent?: true;
  /**
   * The hour was said bare ("at 6") and taken for the afternoon: the hour as it was said, "6" or "5:10".
   * The line says so beside the lit time, so that the owner can say otherwise (owner decision B12).
   */
  guessed?: string;
  /**
   * It is on every so many weeks, not every week: 2 for "every 2 weeks", "every other Monday", "fortnightly".
   * Decided by the owner on 3 December 2026: such a schedule could not be read, and the sentence went to the
   * assistant with nothing said ("put it as something that needs to be added"). `when` is then the day and
   * the hour it is on in such a week, as for any agent.
   */
  weeks?: number;
  /**
   * The time is one moment, not a schedule: "tomorrow at 9:00", typed or said into the lit time of the line.
   * Decided by the owner on 3 December 2026: it was refused, and should be a one-time job, tomorrow at that
   * hour. Then nothing that repeats is built: on the yes the sentence goes to the assistant as an instruction
   * for that one time (`NotchAgentsDeps.once`).
   */
  once?: true;
}

/**
 * What the line says beside a schedule whose bare hour was taken for the afternoon (owner decision B12,
 * 30 November 2026), with the days the schedule is on, so that what it says to say keeps them:
 * '6 read as the afternoon: say "6am" for 6:00.' every day, '... say "Monday at 6am" for 6:00.' on one day,
 * '... say "weekday at 4:30am" for 4:30.' Monday to Friday. Said over the line, or typed into the lit
 * time (./words.ts reads a day, "weekday" and an hour), it is the same days in the morning. Days that are a
 * list ("Monday and Friday") are said as the line says them: said, they are read; typed, the field refuses
 * them rather than read them as one day.
 */
export function agentGuessedHint(said: string, when: string): string {
  const [hour = said, minute = '00'] = said.split(':');
  const days = when.split(' at ')[0] ?? 'day';
  const on = days === 'day' ? '' : days === 'Monday to Friday' ? 'weekday at ' : `${days} at `;
  return `${said} read as the afternoon: say "${on}${said}am" for ${hour === '12' ? '0' : hour}:${minute}.`;
}

/** Words that say which half of the day an hour is in: with any of them, nothing was guessed. */
const HALF_SAID = /^(?:\d{1,2}(?::\d{2})?)?(?:am|pm)$|^(?:morning|afternoon|evening|night|noon|midday|midnight)$/;

/**
 * The hour as it was said, when the words a time was read from (`text`, typed or said) name it bare and it
 * was taken for the afternoon: "6" for "6" read as 18:00. Null when the words said the half of the day
 * ("6pm", "6 in the evening", "18:00") or the hour is not a guess: then it is the owner's own.
 */
function guessedIn(text: string, when: { hour: number; minute: number }): string | null {
  const words = whenWords(text);
  if (when.hour < 13 || words.some((one) => HALF_SAID.test(one))) return null;
  const said = `${when.hour - 12}${when.minute ? `:${String(when.minute).padStart(2, '0')}` : ''}`;
  return words.includes(said) ? said : null;
}

/** "sends" as "send": what an agent does is read back as what to do. */
function plainVerb(job: string): string {
  const [first, ...rest] = job.split(' ');
  if (!first || /^(?:always|is|as|this|its|his|plus|across|unless|perhaps|sometimes)$/i.test(first) || !/s$/i.test(first) || /(?:ss|us|is)$/i.test(first)) return job;
  const plain = /ies$/i.test(first) ? first.replace(/ies$/i, 'y') : /(?:ch|sh|x|z|o)es$/i.test(first) ? first.replace(/es$/i, '') : first.replace(/s$/i, '');
  return [plain, ...rest].join(' ');
}

/**
 * The schedule a description names, wherever it stands in it, and the
 * description without it: "sends me the news every day at 5.10" is "day at
 * 17:10" and "sends me the news". Read by the one reader of a time
 * (./when.ts): a weekday is Monday to Friday, "morning" and "night" say
 * which half of the day, and an hour from one to six with none of them is
 * the afternoon. Null when it names none the notch can say: "every 2 weeks",
 * two times, an hour that is none. Such a schedule is never made into one
 * that is near it. `stored`: the words are the notch's own ("Every day at
 * 6:00, ..."), and an hour in them is what it says.
 */
function scheduleIn(text: string, stored = false): { when: string; rest: string; guessed?: string } | null {
  const read = readSchedule(text, { exact: stored });
  if (!read || read === 'unsaid') return null;
  const { when } = read;
  // The hour as it was said: the afternoon's hour less twelve, with its minutes when it had any.
  const said = when.guessed ? `${when.hour - 12 || 12}${when.minute ? `:${String(when.minute).padStart(2, '0')}` : ''}` : null;
  return { when: sayWhen(when), rest: read.rest, ...(said ? { guessed: said } : {}) };
}

/**
 * "Every Monday send Sam the numbers", "can you make an agent that every
 * day at 5.10 sends me the news", "I want an agent that replies to new
 * leads", "when an invoice is 7 days late, chase it": an agent is asked for.
 * Null when it is not. A question about something is never one ("when is my
 * next call?"), and neither is "tell me when", which is an eye. `stored`:
 * the sentence is one the notch wrote itself and reads again (an agent's own
 * sentence, one that somebody sent): an hour in it is what it says.
 *
 * The owner's first agent, 17 November 2026, began "Can you make an agent
 * that..." and was not taken as one: it went to the assistant, which built a
 * workflow that was switched off, had no name, and could only be switched on
 * in the dashboard. However it is put, asking for an agent is asking the
 * notch.
 */
export function agentSentence(text: string, stored = false): AgentSentence | null {
  let said = text.trim().replace(/[’`]/g, "'").replace(/\s+/g, ' ');
  const words = said ? said.split(' ').length : 0;
  if (words < 3 || words > 45) return null;
  said = said.replace(new RegExp(`^${LEAD}`, 'i'), '');
  const asked = said.endsWith('?');
  const polite = new RegExp(`^${POLITE}`, 'i').test(said);
  const made = said.match(new RegExp(`^(?:${POLITE})?${MAKE}\\s+(?:an?\\s+|one\\s+|the\\s+)?(?:new\\s+)?${KIND}\\b[\\s:,-]*(that|to|which|who|for|so that)?\\s*(.*)$`, 'i'))
    ?? said.match(new RegExp(`^i (?:want|need|would like|'d like)\\s+(?:an?\\s+|one\\s+)?(?:new\\s+)?${KIND}\\b[\\s:,-]*(that|to|which|who|for)?\\s*(.*)$`, 'i'))
    ?? said.match(new RegExp(`^(?:new\\s+)?${KIND}\\s*[:,-]\\s*()(.*)$`, 'i'));
  // A question that asks for nothing to be made is a question.
  if (asked && !polite && !made) return null;
  let rest = (made ? made[2]! : polite ? said.replace(new RegExp(`^${POLITE}`, 'i'), '') : said).replace(/[.!?\s]+$/, '').trim();
  if (!rest) return null;
  // One that waits for something to happen: no schedule to read back.
  if (/^(?:when(?:ever)?|before every|after every|before each|after each)\b/i.test(rest)) {
    if (/^when (?:is|are|do|does|did|will|can|could|should|would|was|were|am)\b/i.test(rest)) return null;
    // It has to say what to do then: a comma, or enough words to hold both halves.
    if (!rest.includes(',') && rest.split(' ').length < 6) return null;
    return { when: null, job: rest };
  }
  // In "an agent that sends…" what it does is said of the agent: read back, it is what to do.
  const told = made && /^(?:that|which|who)$/i.test(made[1] ?? '');
  // Said without the word agent, it is one only when it begins with its schedule: "I run every
  // day" is something a person says about themselves.
  if (!made && !/^(?:every|each|daily|weekly|fortnightly|bi-?weekly)\b/i.test(rest)) return null;
  // On every so many weeks ("every 2 weeks on Monday at 9"): read as the week it is on, and kept as that many.
  // Only when the weeks are said in the schedule itself: "every day send me the fortnightly report" is every
  // day, and its job is the fortnightly report, word for word (review of 7 December 2026, C1).
  // Read with the weeks said by the week ("every 2 weeks on Monday" as "every Monday"), and, when the day or the
  // hour is said elsewhere ("every Monday at 9 send the report every other week"), with the weeks taken out.
  // "The weekly report", "my daily summary": what a thing is called, never the schedule, where the weeks are said.
  // Hidden from the reader of a time, and given back in the job (independent review of the branch: "sends the
  // weekly report every 2 weeks" was made every week).
  // Only where weeks are said: with none, the sentence is read as it always was.
  // Any "weekly" or "daily" with a word after it that is no part of a time ("these weekly numbers", "Sam's daily
  // report"); and weeks said between two commas lose them, as one aside ("sends me, every other week, a report").
  // Not the end of "bi-weekly". One that opens the sentence is a name too when the weeks are the schedule's
  // ("weekly report to Sam every other Monday"); when they are turned down, it is read again as the schedule
  // ("daily send me the fortnightly report", below).
  const nameOf = (kind: string, at: number): string => {
    const before = rest.slice(0, at);
    const after = rest.slice(at + kind.length);
    const owned = /(?:\b(?:the|a|an|my|your|our|their|his|her|its|this|that|these|those)|'s)\s+$/i.test(before);
    const thing = /^\s+(?!(?:on|at|from|every|each|in|by|before|after|to|for)\b)\p{L}/iu.test(after);
    // Opening the sentence and followed by something to do, it is the schedule: "daily send me the numbers".
    if (at === 0 && OPENER_DOES.test(after)) return kind;
    return owned || thing ? `${kind}${NAMED}` : kind;
  };
  let named = !weeksIn(rest) ? rest : rest.replace(/(?<![\p{L}-])(weekly|daily)\b/giu, (kind: string, _: string, at: number) => nameOf(kind, at));
  // A fortnight that names a thing ("the fortnightly numbers") is hidden too, when the weeks are also said as
  // the schedule elsewhere: "every other Monday send the fortnightly numbers" (review of the seventh round).
  if (weeksIn(rest)) {
    const hidden = hideNamedWeeks(named);
    if (hidden !== named && weeksIn(hidden)) named = hidden;
  }
  const aside = weeksIn(named);
  if (aside && /,\s*$/.test(named.slice(0, aside.at)) && /^\s*,/.test(named.slice(aside.end))) {
    named = `${named.slice(0, aside.at).replace(/,\s*$/, ' ')}${named.slice(aside.at, aside.end)}${named.slice(aside.end).replace(/^\s*,/, ' ')}`.replace(/\s+/g, ' ');
  }
  const found = weeksIn(named);
  // Whether the sentence says a schedule of its own besides the weeks, read from it as said (nothing hidden).
  // Read on the sentence with its names hidden: "the daily report" is no second schedule (review of the fifth round).
  // An opening "daily" or "weekly" counts, hidden or not: "daily nudge my bi-weekly report" is every day.
  const elsewhere = !!found && /\b(?:every|each)\s+(?!other\b|second\b|2nd\b)\w+|\bdaily\b|^\s*(?:weekly|daily|fortnightly|bi-?weekly)/i.test(`${named.slice(0, found.at)} ${named.slice(found.end)}`);
  // Weeks that open the sentence beside another schedule are two cadences, which is none: "every other Monday
  // send Sam the numbers every Monday", "fortnightly send Sam the numbers every 3 weeks" (review of the sixth round).
  if (found && found.at === 0 && elsewhere) return null;
  let every: typeof found = null;
  let schedule: ReturnType<typeof scheduleIn> = null;
  if (found) {
    const without = `${named.slice(0, found.at)} ${named.slice(found.end)}`.replace(/\s+/g, ' ').replace(/(?:\s*,)+\s*,/g, ',').replace(/^[\s,]+|[\s,]+$/g, '');
    for (const text of [found.text, without]) {
      const read = scheduleIn(text, stored);
      // Every day is no day of a week: "every day ... every 2 weeks" keeps its weeks in the job, as said.
      if (read && !/^day\b/.test(read.when) && weeksInSchedule(named, found, read.rest, elsewhere)) { every = found; schedule = read; break; }
    }
  }
  // The weeks turned down: an opening "daily" or "weekly" is the schedule again, and the "weekly" of a
  // "bi-weekly" that names a thing is still no schedule (review of the fourth round).
  // Weeks that open the sentence and are turned down are a second cadence beside another: none, as "every 2 weeks
  // and every Monday" is (review of the fifth round).
  if (!every && found && found.at === 0) return null;
  const fallback = !every;
  if (!every) schedule = scheduleIn(found ? named.replace(new RegExp(`^(weekly|daily)${NAMED}`, 'i'), '$1').replace(/\bbi-(weekly)\b/gi, `bi-$1${NAMED}`) : named, stored);
  // Weeks turned down for no name they stand in, left in a job read by the week ("weekly send Sam the numbers every
  // other Monday"): two cadences, which is none. Kept, it was every week, and the same sentence read back from
  // the line was every 2 weeks (review of the fifth round). On every day they stay the job's, as said.
  if (fallback && found && schedule && !/^day\b/.test(schedule.when) && !(insideName(named, found.at) && elsewhere) && weeksIn(schedule.rest)) return null;
  if (schedule) schedule = { ...schedule, rest: schedule.rest.split(NAMED).join('') };
  if (schedule) {
    const job = told ? plainVerb(schedule.rest) : schedule.rest;
    // Said without the word agent, what follows the schedule has to be
    // something to do. "Every day I get so many emails from recruiters" says
    // what happens to a person, and is not asking for anything to be made.
    if (!made && /^(?:i|i'm|i've|we|we're|you|he|she|they|it|it's|there|my|our|his|her|their|the|this|that|these|those|someone|somebody|people|everyone)\b/i.test(job)) return null;
    // "Daily" and "weekly" are also what a thing is called. "Daily standup notes should go to the team" says
    // what should happen to the daily notes, and asks for nothing to be made.
    // Only when "should" is what the sentence says of the thing ("standup notes should go"), a name of one to
    // three words and then the modal. "Daily check what must be paid" and "daily send Sam what he should know"
    // begin with something to do, and are asked for.
    if (!made && /^(?:daily|weekly)\b/i.test(rest)) {
      const before = /^((?:\S+ ){1,3})(?:should|must|ought to|shall)\b/i.exec(job)?.[1]?.trim().split(' ') ?? null;
      if (before && !before.some((word) => /^(?:what|that|which|who|whom|whose|if|whether|how|when|where|why|and|or|to|he|she|they|we|you|i|it|me|him|her|them|us)$/i.test(word.replace(/[,;:]+$/, '')) || /[,;:]$/.test(word))) return null;
    }
    return job.split(' ').filter(Boolean).length >= 2 ? { when: schedule.when, job, ...(schedule.guessed ? { guessed: schedule.guessed } : {}), ...(every ? { weeks: every.weeks } : {}) } : null;
  }
  // "Every 5 minutes", "every invoice": not a schedule the notch can say, and not asked for as an agent.
  if (!made || rest.split(' ').length < 2) return null;
  // "An agent that replies…", "an agent to keep…", "an agent for my invoices": read back as it was put.
  const joined = (made[1] ?? '').toLowerCase();
  return { when: null, job: told ? rest : `${joined === 'for' ? 'for' : 'to'} ${rest}`, agent: true };
}

/** "Show my agents", "my agents": the list is asked for. */
export function agentsListRequest(text: string): boolean {
  return new RegExp(`^${LEAD}(?:(?:show|list|open|see)\\s+)?(?:me\\s+)?(?:my|your|the)\\s+agents[.!?]?$`, 'i').test(text.trim());
}

/** A sentence as it is told apart from another: its words, and nothing else. */
export const agentKey = (sentence: string): string => sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The whole sentence an agent is built from, with the schedule as it stands now. */
export const agentFull = (sentence: AgentSentence): string =>
  (sentence.when && sentence.once ? `${cap(sentence.when)}, ${sentence.job}. Once, at that time: not every day.`
    : sentence.when && (sentence.weeks ?? 1) > 1 ? `Every ${sentence.weeks} weeks on ${sentence.when}, ${sentence.job}.`
    : sentence.when ? `Every ${sentence.when}, ${sentence.job}.` : sentence.agent ? `An agent ${/^(?:to|for)\b/i.test(sentence.job) ? '' : 'that '}${sentence.job}.` : `${cap(sentence.job)}.`);

/**
 * The sentence an agent on every so many weeks is built from: the same job every week. What the product's
 * workflows can keep is a week (a cron line); the weeks between are rested by the notch (`rest`, below).
 */
export const agentWeekly = (sentence: AgentSentence): string => agentFull({ ...sentence, weeks: undefined });

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

/**
 * A job for one moment as it is handed on, with the moment by its date on this machine's clock: "On Thursday 10
 * December 2026 at 9:00, send Leo the numbers. Once, at that time: not every day." Never "tomorrow", which is
 * read again by whoever keeps it, at another time.
 */
export function agentOnce(job: string, at: number): string {
  const date = new Date(at);
  const day = `${WHEN_DAY_NAMES[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
  return `On ${day} at ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}, ${job}. Once, at that time: not every day.`;
}

/**
 * After an opening "daily" or "weekly", a word that begins something to do: then the opener is the schedule
 * ("daily send me the numbers"), where before a thing it is a name ("weekly report to Sam"). A list, and so not
 * every verb: one it does not have is taken for a thing, and the line shows the job as read.
 */
const OPENER_DOES = /^\s+(?:send|tell|remind|check|e-?mail|mail|post|review|update|back|clean|tidy|file|pay|chase|ask|notify|ping|message|text|call|summari[sz]e|write|draft|archive|export|share|forward|look|go|run|make|give|list|collect|gather|book|order|water|sync|save|delete|reply|answer|show|fetch|pull|push|compile|prepare|create|build|scan|monitor|track|count|log|let|copy|move|print|read|open|close|sort|clear|refresh|renew|backup|bring|get|find|put|add|remove|change|set|turn|start|stop)(?:s|es|ies)?\b/i;

/** Marks "weekly" and "daily" that name a thing while a sentence is read: letters, so that they stay one word. */
const NAMED = 'qxnamedqx';

/** The most weeks apart an agent can be: two months. */
export const NOTCH_AGENT_WEEKS_MAX = 8;

/**
 * The week of the calendar a moment falls in on this machine's clock, counted from Monday 5 January 1970: weeks
 * begin on Monday, as "next week" does (./when.ts). Read from the day of the calendar, never from a count of
 * milliseconds, so the hour the clock goes forward or back changes nothing.
 */
export function calendarWeek(at: number): number {
  const date = new Date(at);
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  // 1 January 1970 was a Thursday: day 4 is the first Monday.
  return Math.floor((day - 4) / 7);
}
const WEEKS_SAID: Record<string, number> = { other: 2, second: 2, '2nd': 2, two: 2, three: 3, third: 3, '3rd': 3, four: 4, fourth: 4, '4th': 4, five: 5, six: 6, seven: 7, eight: 8 };
const WEEK_DAY = '(?:mon|tue|tues|wed|wednes|thu|thur|thurs|fri|sat|satur|sun)(?:day)?s?';

/**
 * A schedule that is on every so many weeks, and the same sentence said by the week:
 *
 *   "every 2 weeks on Monday at 9 send Leo the numbers"   2, "every Monday at 9 send Leo the numbers"
 *   "every other Friday at 4 post the week"               2, "every Friday at 4 post the week"
 *   "every three weeks send me the backlog"               3, "weekly send me the backlog"
 *   "fortnightly send Sam the report"                     2, "weekly send Sam the report"
 *
 * "Biweekly" is taken as every two weeks, and the line that is read back says so. Null when the sentence names
 * no such schedule, or one further apart than `NOTCH_AGENT_WEEKS_MAX`.
 */
export function agentWeeks(text: string): { text: string; weeks: number } | null {
  const found = weeksIn(text);
  return found ? { text: found.text, weeks: found.weeks } : null;
}

/** `agentWeeks`, with where the words that say the weeks stand in `text`: from `at` to `end`. */
function weeksIn(text: string): { text: string; weeks: number; at: number; end: number } | null {
  const count = (said: string): number => WEEKS_SAID[said.toLowerCase()] ?? Number(said);
  const some = /\b(?:every|each)\s+(other|second|2nd|two|three|third|3rd|four|fourth|4th|five|six|seven|eight|\d{1,2})\s+weeks?\b(?:\s+on\b)?\s*/i.exec(text);
  if (some) {
    const weeks = count(some[1]!);
    if (!Number.isInteger(weeks) || weeks < 2 || weeks > NOTCH_AGENT_WEEKS_MAX) return null;
    const end = some.index + some[0].length;
    const after = text.slice(end);
    // With its day ("... on Monday at 9") it is that day every week; with none it is by the week.
    const day = new RegExp(`^(?:${WEEK_DAY})\\b`, 'i').test(after);
    return { weeks, at: some.index, end, text: `${text.slice(0, some.index)}${day ? 'every ' : 'weekly '}${after}`.replace(/\s+/g, ' ').trim() };
  }
  // "on every other Monday": the "on" goes with it, and the day stays.
  const other = new RegExp(`(?:\\bon\\s+)?\\b(?:every|each)\\s+(?:other|second|2nd)\\s+(?=${WEEK_DAY}\\b)`, 'i').exec(text);
  if (other) return { weeks: 2, at: other.index, end: other.index + other[0].length, text: `${text.slice(0, other.index)}every ${text.slice(other.index + other[0].length)}` };
  const word = /\b(?:fortnightly|bi-?weekly|every\s+fortnight)\b(?:\s+on\b)?\s*/i.exec(text);
  if (word) {
    const end = word.index + word[0].length;
    const after = text.slice(end);
    const day = new RegExp(`^(?:${WEEK_DAY})\\b`, 'i').test(after);
    return { weeks: 2, at: word.index, end, text: `${text.slice(0, word.index)}${day ? 'every ' : 'weekly '}${after}`.replace(/\s+/g, ' ').trim() };
  }
  return null;
}

/**
 * Whether the words that say the weeks are the schedule's own, and the job the schedule left (`job`) is the rest
 * of the sentence as it was said. They are the schedule's wherever they stand, at its start, after the job, or
 * beside the day or the hour said elsewhere ("sends Leo every other Monday at 9 the numbers", "tells me who is
 * behind every other Monday"), unless the sentence has a schedule of its own besides and a word before them makes
 * them part of what the job names ("every day send me the fortnightly report"). The job is then the sentence's
 * own words, in their order, without the weeks (review of 7 December 2026, C1). With no other schedule the weeks
 * are taken even after such a word, as they always were: "tells me payroll is every 2 weeks" is every 2 weeks,
 * to "tell me payroll is", and the line shows it so.
 */
function weeksInSchedule(text: string, found: { at: number; end: number }, job: string, elsewhere: boolean): boolean {
  // Read as the reader of a time reads them: "p.m." is "pm", "nine" is "9", "9h30" is "9:30".
  const words = (said: string): string[] => whenWords(said);
  const before = words(text.slice(0, found.at));
  // Inside what the job names only when the sentence has a schedule of its own besides: "every day send me the
  // fortnightly report". With none, the weeks are its schedule, whatever stands before them ("texts her every
  // other Friday", "does that every 2 weeks"), as they always were (independent review of the branch).
  if (insideName(text, found.at) && elsewhere) return false;
  const said = words(job);
  // A job that still says a time of its own is two schedules, which is none: "every 2 weeks tell Sam every day
  // at 9 the numbers". "Weekly" and "daily" in a job are what a thing is called: "the weekly report".
  // Nor one that begins where a second schedule was cut out: "every 2 weeks and every Monday send me the numbers".
  // Nor one that still says weeks of its own: "fortnightly send Sam the numbers every 3 weeks".
  if (said.length === 0 || /^(?:and|or|but)$/.test(said[0]!) || weeksOutsideNames(job) || weeksOutsideNames(`${text.slice(0, found.at)} x ${text.slice(found.end)}`) || new RegExp(`\\b(?:every|each)\\s+(?:day|morning|evening|night|weekday|week|${WEEK_DAY})\\b`, 'i').test(job)) return false;
  // Both ways: every word of the job was said outside the weeks, and every word said outside the weeks and the
  // job is a word of a time. A job that lost a word, or kept a day ("Friday sends me the report"), is not this.
  // In the order they were said: "the weekly report" is not "the report weekly".
  const left = [...before, ...words(text.slice(found.end))];
  let from = 0;
  for (const word of said) {
    const at = left.indexOf(word, from);
    if (at < 0) return false;
    left.splice(at, 1);
    from = at;
  }
  return left.every((word) => TIME_WORD.test(word));
}

/** "Fortnightly", "biweekly" and "bi-weekly" where they name a thing (after "the", "my", a possessive...), hidden as names. */
function hideNamedWeeks(text: string): string {
  return text.replace(/\b(?:fortnightly|bi-?weekly)\b/gi, (word: string, at: number) => (insideName(text, at) ? `${word}${NAMED}` : word));
}

/** Whether a job still says weeks that are no part of a name it says: then it is a second cadence. */
function weeksOutsideNames(job: string): boolean {
  let text = job;
  for (let hit = weeksIn(text); hit; hit = weeksIn(text)) {
    // A name's weeks with a day or an hour after them are a cadence all the same: "the report for every other
    // Friday at 4" (review of the eighth round).
    const tail = text.slice(hit.end);
    if (!insideName(text, hit.at) || new RegExp(`^\\s*(?:(?:on\\s+)?${WEEK_DAY}\\s+)?at\\s+(?:\\d|noon|midday|midnight|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter)\\b|^\\s*on\\s+${WEEK_DAY}\\b`, 'i').test(tail)) return true;
    // Put by in a word that names nothing, so that a name word before it does not seem to stand before the next.
    text = `${text.slice(0, hit.at)} x ${text.slice(hit.end)}`;
  }
  return false;
}

/** Whether the words before the weeks make them part of what the job names: "the", "of", "is", or a possessive ("Sam's"). */
function insideName(text: string, at: number): boolean {
  const before = text.slice(0, at);
  return WEEKS_INSIDE.test(whenWords(before).at(-1) ?? '') || /'s\s*$/i.test(before);
}

/** A word before the weeks that makes them part of what the job names, not when it is done. */
const WEEKS_INSIDE = /^(?:the|a|an|my|your|our|their|his|her|its|this|that|these|those|of|about|for|from|during|covering|over|per|is|are|was|were|be|been)$/;
/** A word that can be part of a schedule: a day, an hour, a part of the day, and the small words between. */
const TIME_WORD = new RegExp(`^(?:${WEEK_DAY}|weekdays?|days?|working|at|on|in|the|and|to|every|each|morning|afternoon|evening|night|noon|midday|midnight|half|quarter|past|am|pm|\\d{1,2}|\\d{1,2}:\\d{2}|\\d{1,2}(?:am|pm))$`, 'i');

export interface NotchAgent {
  flowId: string;
  name: string;
  rung: NotchAgentRung;
  /** The sentence it was made from, as it was read back. */
  sentence: string;
  madeAt: number;
  /** When it came to stand on this rung. */
  rungAt: number;
  /** When the next rung was last offered and not taken. */
  askedAt: number;
  /** The last of its runs that was told of, so that none is told twice. */
  toldRun: string;
}

interface StoredAgent { flow_id: string; name: string; rung: string; sentence: string; made_at: number; rung_at: number; asked_at: number; told_run: string }

/**
 * Where the agents are kept. Only the notch writes here: a rung loosens what
 * a workflow is asked about, so it is never read from anything a model can
 * write.
 */
export class NotchAgentStore {
  constructor(private readonly db: Database) {
    db.run(`CREATE TABLE IF NOT EXISTS notch_agents (
      flow_id TEXT PRIMARY KEY, name TEXT NOT NULL, rung TEXT NOT NULL, sentence TEXT NOT NULL,
      made_at INTEGER NOT NULL, rung_at INTEGER NOT NULL, asked_at INTEGER NOT NULL DEFAULT 0, told_run TEXT NOT NULL DEFAULT ''
    )`);
    // An agent that is on every so many weeks: how many, the first time it is on, and whether the notch has
    // rested it for a week between (3 December 2026). Added to a table that may be there already.
    for (const column of ['weeks INTEGER NOT NULL DEFAULT 1', 'first_at INTEGER NOT NULL DEFAULT 0', 'rests INTEGER NOT NULL DEFAULT 0']) {
      try { db.run(`ALTER TABLE notch_agents ADD COLUMN ${column}`); } catch { /* it is there */ }
    }
  }

  /** How many weeks apart an agent is on, when it is not every week: with its first time, and whether the notch rests it now. */
  /**
   * `rests`: the notch switched it off for a week between. `kept`: the owner switched it on in a week between, so
   * it runs that week and is not rested again before its own week comes (`rests` 2 in the table).
   */
  every(flowId: string): { weeks: number; firstAt: number; rests: boolean; kept: boolean } | null {
    const row = this.db.query('SELECT weeks, first_at, rests FROM notch_agents WHERE flow_id = ?').get(flowId) as { weeks: number; first_at: number; rests: number } | null;
    return row && row.weeks > 1 ? { weeks: row.weeks, firstAt: row.first_at, rests: row.rests === 1, kept: row.rests === 2 } : null;
  }

  setEvery(flowId: string, weeks: number, firstAt: number): void {
    this.db.run('UPDATE notch_agents SET weeks = ?, first_at = ?, rests = 0 WHERE flow_id = ?', [weeks, firstAt, flowId]);
  }

  setRests(flowId: string, rests: boolean | 'kept'): void {
    this.db.run('UPDATE notch_agents SET rests = ? WHERE flow_id = ?', [rests === 'kept' ? 2 : rests ? 1 : 0, flowId]);
  }

  list(): NotchAgent[] {
    return (this.db.query('SELECT * FROM notch_agents ORDER BY made_at').all() as StoredAgent[]).map((row) => ({
      flowId: row.flow_id, name: row.name, sentence: row.sentence, madeAt: row.made_at, rungAt: row.rung_at, askedAt: row.asked_at, toldRun: row.told_run,
      rung: (NOTCH_AGENT_RUNGS as readonly string[]).includes(row.rung) ? row.rung as NotchAgentRung : 'asks first',
    }));
  }

  get(flowId: string): NotchAgent | null {
    return this.list().find((agent) => agent.flowId === flowId) ?? null;
  }

  /** The rung a workflow stands on, or null when it is not an agent: what the product asks before every step. */
  rung(flowId: string): NotchAgentRung | null {
    const row = this.db.query('SELECT rung FROM notch_agents WHERE flow_id = ?').get(flowId) as { rung: string } | null;
    return row && (NOTCH_AGENT_RUNGS as readonly string[]).includes(row.rung) ? row.rung as NotchAgentRung : row ? 'asks first' : null;
  }

  add(agent: NotchAgent): void {
    this.db.run('INSERT INTO notch_agents (flow_id, name, rung, sentence, made_at, rung_at, asked_at, told_run) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [agent.flowId, agent.name, agent.rung, agent.sentence, agent.madeAt, agent.rungAt, agent.askedAt, agent.toldRun]);
  }

  setRung(flowId: string, rung: NotchAgentRung, at: number): void {
    this.db.run('UPDATE notch_agents SET rung = ?, rung_at = ?, asked_at = 0 WHERE flow_id = ?', [rung, at, flowId]);
  }

  asked(flowId: string, at: number): void {
    this.db.run('UPDATE notch_agents SET asked_at = ? WHERE flow_id = ?', [at, flowId]);
  }

  told(flowId: string, run: string): void {
    this.db.run('UPDATE notch_agents SET told_run = ? WHERE flow_id = ?', [run, flowId]);
  }

  /** The owner gave it another name. */
  rename(flowId: string, name: string): void {
    this.db.run('UPDATE notch_agents SET name = ? WHERE flow_id = ?', [name, flowId]);
  }

  drop(flowId: string): void {
    this.db.run('DELETE FROM notch_agents WHERE flow_id = ?', [flowId]);
  }
}

/** The most an agent's name holds. */
export const NOTCH_AGENT_NAME_MAX = 24;
/** How many of an agent's last runs its card shows. */
export const NOTCH_AGENT_BEADS = 6;

/**
 * A name the owner typed for an agent, as it is kept: letters, and what
 * stands between them in a name. Null when it is no name: empty, too long,
 * or made of anything else. A name is said on the notch and beside every
 * step the agent asks about, so it is never markup or a sentence.
 */
export function agentName(typed: string): string | null {
  const name = typed.replace(/\s+/g, ' ').trim();
  if (name.length < 2 || [...name].length > NOTCH_AGENT_NAME_MAX) return null;
  return /^\p{L}[\p{L}\p{N} '.-]*$/u.test(name) ? name : null;
}

/** When an agent runs, as its card says it: "Every Monday at 9:00". Null for one that waits for something to happen. */
export function agentRuns(sentence: string): string | null {
  const when = agentSentence(sentence, true)?.when ?? null;
  return when ? `Every ${when}` : null;
}

/** What the agents need of the product's workflows (src/daemon/notch-agents.ts gives it). */
export interface NotchAgentWorkflows {
  /** Builds a workflow from a sentence and saves it switched off. It can take minutes. */
  build(sentence: string): Promise<{ ok: true; flowId: string; job: string; ready: boolean; missing: string } | { ok: false; why: string }>;
  /** Switches a built workflow on. */
  enable(flowId: string): { ok: true } | { ok: false; why: string };
  /** Stops it from running by itself, or lets it again. */
  pause(flowId: string, paused: boolean): boolean;
  /** Runs it once, now. */
  run(flowId: string): { ok: true } | { ok: false; why: string };
  /** Deletes the workflow. */
  remove(flowId: string): Promise<boolean>;
  /** What it is called and whether it is on. Null when the workflow is gone. */
  look(flowId: string): { job: string; enabled: boolean } | null;
  /** How its latest runs ended, newest first. */
  runs(flowId: string, limit: number): { id: string; end: 'ok' | 'bad' | 'open'; at: number }[];
  /**
   * What was built since a moment, by whoever built it: the assistant too
   * builds one when it is asked in words the notch did not take as its own.
   * Newest first.
   */
  madeSince(at: number): { flowId: string; job: string; ready: boolean; missing: string; enabled: boolean }[];
}

export interface NotchAgentsDeps {
  inbox: NotchInbox;
  db: Database;
  workflows: NotchAgentWorkflows;
  paused?: () => boolean;
  /**
   * Takes a job that is to be done once, at one moment ("Tomorrow at 9:00, send Sam the numbers."), as an
   * instruction like any the owner types: no agent is built for it. Not given: such a time cannot be kept
   * here, and the line says so.
   */
  once?: (sentence: string) => void;
  /** Where an agent that was made, changed, run or let go is written down (./actions.ts). */
  actions?: NotchActions | null;
  now?: () => number;
  log?: (line: string) => void;
}

export interface NotchAgents {
  store: NotchAgentStore;
  /** What the notch does itself with these words: an agent is made, or the list is shown. Null otherwise. Has no effect until `run`. */
  route(text: string): { did: string; run(): void } | null;
  /** Its words, as intents of the one table (./intents.ts). `route` is the first of them that takes a sentence. */
  intents(): readonly NotchIntent[];
  /** Home's row about the agents, when there are any. */
  row(): NotchBlock | null;
  open(stage: NotchStage): Promise<void>;
  /**
   * An instruction has been carried out by the assistant. If it built
   * something that runs by itself, that is an agent like any other: the
   * notch offers to switch it on, and gives it its name. Nobody is sent to
   * the dashboard to do that.
   */
  adopt(since: number): void;
  /** The clock: runs that have ended are counted, told of, and the next rung is offered. Tests call it by hand. */
  tick(): void;
  /** The agents there are: what each is called, and the sentence it was made from. */
  list(): { name: string; sentence: string }[];
  /**
   * Makes an agent from a sentence that was said yes to already, on the line
   * that offered it (an agent somebody sent). It is not asked about again.
   * False when nothing can be made of it.
   */
  take(sentence: string): boolean;
  /** The agents made since a moment, for the list of what was done (./today.ts). One that is switched on can be taken back. */
  done(since: number): { id: string; at: number; text: string; small: string; undo: boolean }[];
  /**
   * Takes back the making of an agent, by the id its row has: it is switched
   * off, not deleted. Deleting is asked for in the agents' own list, where it
   * is a question. Comes back with what to say, or null when it is no agent
   * or is off already.
   */
  undo(id: string): NotchPart[] | null;
  stop(): void;
}

/** How the next rung is offered, and how keeping the old one is said. */
const NEXT: Record<Exclude<NotchAgentRung, 'acts alone'>, { rung: NotchAgentRung; as: string; keep: string; kept: string }> = {
  'asks first': { rung: 'tells you after', as: 'tell you after', keep: 'keep asking', kept: 'keeps asking you, every time.' },
  'tells you after': { rung: 'acts alone', as: 'act alone', keep: 'keep telling you', kept: 'keeps telling you after.' },
};

export function attachNotchAgents(deps: NotchAgentsDeps): NotchAgents {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line: string) => console.log(line));
  const store = new NotchAgentStore(deps.db);
  let stopped = false;
  let n = 0;
  /** A sentence that is being built into an agent: a second one of the same waits its turn by being refused. */
  const building = new Set<string>();
  /** Built, and not switched on yet: the notch was taken away, or everything was stopped, when the building was over. */
  const waiting = new Map<string, Extract<Awaited<ReturnType<NotchAgentWorkflows['build']>>, { ok: true }>>();

  const tell = (parts: NotchPart[], ms = 3000, extras: { mood?: 'look' | 'proud' | 'sorry' | 'careful' | 'confused' | 'happy'; mark?: 'check' | 'fail' } = {}): void => {
    const id = `agents-say-${++n}`;
    deps.inbox.add({
      id, subject: id, class: 'person', speaks: true, urgent: true, once: true, asked: true,
      title: () => parts,
      play: async (stage) => { await stage.say(parts, ms, extras); return 'settled'; },
    });
  };

  /** The agents whose workflow is still there. One whose workflow was deleted elsewhere is no agent any more. */
  function agents(): (NotchAgent & { job: string; enabled: boolean })[] {
    const out: (NotchAgent & { job: string; enabled: boolean })[] = [];
    for (const agent of store.list()) {
      let seen: { job: string; enabled: boolean } | null = null;
      try { seen = deps.workflows.look(agent.flowId); } catch { seen = { job: agent.sentence, enabled: false }; }
      if (!seen) { store.drop(agent.flowId); continue; }
      out.push({ ...agent, ...seen });
    }
    return out;
  }

  /**
   * "Meet Tony": said with a wink, and a moment later a piece of the notch
   * buds off and hops away along the edge, to its job (the prototype's `bud`).
   */
  async function meet(stage: NotchStage, parts: NotchPart[], ms: number, extras: Parameters<NotchStage['say']>[2]): Promise<void> {
    const said = stage.say(parts, ms, extras);
    stage.surface.act({ gesture: 'wink' });
    stage.wait(700).then(() => stage.surface.act({ edge: 'bud' }), () => {});
    await said;
  }

  const nextName = (): string => {
    const taken = new Set(store.list().map((agent) => agent.name));
    return NOTCH_AGENT_NAMES.find((name) => !taken.has(name)) ?? `Agent ${taken.size + 1}`;
  };

  /**
   * `agreed`: the sentence was read and said yes to already, on another
   * line (an agent that somebody sent, ./people.ts). It is not read back and
   * asked about a second time. Everything else is as for any agent: built,
   * switched on, named, on the first rung.
   */
  /** What was done with an agent, as it is written down (./actions.ts). The making of one is one entry (`agent:<id>`), which Undo changes. */
  const noted = (kind: 'agent_made' | 'agent_rung' | 'agent_paused' | 'agent_run' | 'agent_gone', name: string, what: string, how: NotchActionAsked, outcome: NotchActionOutcome = 'done', ref?: string): void => {
    deps.actions?.record({ kind, what, target: name, asked: how, outcome, ...(ref ? { ref } : {}) });
  };
  /** A rung set by the owner's own hand on its word, or by a yes to the offer of the next one. */
  const setRung = (flowId: string, rung: NotchAgentRung, how: NotchActionAsked): void => {
    const name = store.get(flowId)?.name ?? 'an agent';
    store.setRung(flowId, rung, now());
    noted('agent_rung', name, `${name} now ${rung}`, how);
  };

  function make(asked: AgentSentence, agreed = false): void {
    if (deps.paused?.()) { tell(['Everything is stopped. Wake me first.'], 3200, { mood: 'careful' }); return; }
    const sentence: AgentSentence = { ...asked };
    const id = `agent-make-${++n}`;
    const said = (): NotchPart[] => (sentence.when
      ? [sentence.once ? 'Once, ' : (sentence.weeks ?? 1) > 1 ? `Every ${sentence.weeks} weeks on ` : 'Every ', word('when', sentence.when, [sentence.when, ...NOTCH_AGENT_SCHEDULES], { label: 'Schedule', read: 'sched' }), ', ', sentence.job, '.']
      : [agentFull(sentence)]);
    // A bare hour taken for the afternoon says so beside it, until the time is changed (B12).
    const hinted = (): NotchPart[] => (sentence.when && sentence.guessed ? [...said(), ' ', agentGuessedHint(sentence.guessed, sentence.when)] : said());
    /**
     * A moment of today that has already gone ("today at 9" typed at 10): it is not taken, the time stays as it
     * was, and the line says why until the time is given again. Nothing is handed on for a time that is past
     * (review of 7 December 2026, C13), as a time to move a thing to that is not ahead is not taken (./day.ts).
     */
    let gone: string | null = null;
    const line = (): NotchPart[] => (gone ? [...hinted(), ' ', `${cap(gone)} has already passed.`] : hinted());
    /** Whether a moment of today, read from the words, is no longer ahead. */
    const past = (when: NotchWhen | null): boolean => !!when && when.days.length === 0 && when.rel === 'today' && whenMoment(when, now()) === null;
    /**
     * The moment one time stands for, fixed when it was given: a yes after midnight to "today at 23:30" set the
     * evening before was handed on for the new day (review of phase 2).
     */
    let onceAt: number | null = null;
    const fix = (when: NotchWhen | null): void => { onceAt = when && when.days.length === 0 && when.rel ? whenMoment(when, now()) : null; };
    deps.inbox.add({
      id, subject: id, class: 'person', speaks: true, urgent: true, asked: true,
      title: said,
      play: async (stage) => {
        let lineId = stage.id();
        if (!agreed) stage.put({ id: lineId, kind: 'offer', say: line(), yes: 'make agent', mood: 'look', fold: 0 });
        for (; !agreed;) {
          const answer = await stage.answer(lineId, ['yes', 'no', 'fold', 'word']);
          if (answer.act === 'word') {
            const value = (answer.value ?? '').trim();
            // A time as the notch writes one, read by the one reader (./when.ts). One that is none leaves the word as it was.
            const read = answer.word === 'when' ? readWhen(value, { exact: true }) : null;
            gone = null;
            if (past(read)) {
              gone = sayWhen(read!);
              stage.surface.update(lineId, { say: line() });
              continue;
            }
            const once = !!read && read.days.length === 0 && (read.rel === 'today' || read.rel === 'tomorrow');
            if (read && (once || read.days.length > 0) && once !== (sentence.once === true)) {
              // One moment where a schedule stood, or a schedule again: it is another thing that the yes does,
              // so the line is put anew with the key that says which ("do it once", "make agent").
              if (once) sentence.once = true; else delete sentence.once;
              fix(once ? read : null);
              // One moment is not every so many weeks.
              if (once) delete sentence.weeks;
              delete sentence.guessed;
              sentence.when = sayWhen(read);
              lineId = stage.id();
              stage.put({ id: lineId, kind: 'offer', say: line(), yes: once ? 'do it once' : 'make agent', mood: 'look', fold: 0 });
              continue;
            }
            if (read && once) { sentence.when = sayWhen(read); fix(read); }
            if (read && read.days.length > 0) {
              // The time was given again. In words (typed or said): a bare hour is a guess again, said with
              // its half of the day it is the owner's own. Stepped to: another one is the owner's, the same
              // one changes nothing.
              const guess = answer.text !== undefined ? guessedIn(answer.text, read) : sayWhen(read) === sentence.when ? sentence.guessed ?? null : null;
              if (guess) sentence.guessed = guess; else delete sentence.guessed;
              sentence.when = sayWhen(read);
            }
            stage.surface.update(lineId, { say: line() });
            continue;
          }
          if (answer.act !== 'yes') return 'settled';
          // Today's moment went by while the line was up: not handed on. The line is put anew, as the yes was
          // taken by the one that stood, and says so.
          if (sentence.once && sentence.when && (onceAt === null || onceAt <= now())) {
            gone = sentence.when;
            lineId = stage.id();
            stage.put({ id: lineId, kind: 'offer', say: line(), yes: 'do it once', mood: 'look', fold: 0 });
            continue;
          }
          break;
        }
        // One moment, not a schedule: nothing that repeats is built. It goes to the assistant as the instruction
        // it is, said yes to on this line, and is kept by the assistant like anything asked for a time.
        if (sentence.once) {
          if (!deps.once) { await stage.say(['I can only keep that as something that repeats. Say it to me whole, with the day, and I do it once.'], 5200, { mood: 'confused' }); return 'settled'; }
          log('[notch] a job for one moment was handed on as an instruction: no agent was built');
          // The moment as it was fixed when given, by its date: "tomorrow" read again after midnight was a day
          // late (independent review of the branch).
          deps.once(onceAt !== null ? agentOnce(sentence.job, onceAt) : agentFull(sentence));
          return 'settled';
        }
        // The yes to the sentence as it was read back. One that was agreed to on another line was said yes to there.
        const how: NotchActionAsked = { seen: 'line', how: agreed ? 'key' : notchAskedHow(stage) };
        const full = agentFull(sentence);
        const key = agentKey(full);
        // The same sentence twice is refused: one job, one agent.
        const same = store.list().find((agent) => agentKey(agent.sentence) === key);
        if (same) { await stage.say(['You already have an agent for that: ', em(same.name), '.'], 3600, { mood: 'careful' }); return 'settled'; }
        if (building.has(key)) { await stage.say(['I am already building that one.'], 2600); return 'settled'; }
        if (deps.paused?.()) { await stage.say(['Everything is stopped. Wake me first.'], 3200, { mood: 'careful' }); return 'settled'; }
        // One that was built while the notch was taken away is not built a second time: it waits here,
        // switched off, for its line to be back.
        let built: Awaited<ReturnType<NotchAgentWorkflows['build']>> | undefined = waiting.get(key);
        let stopped = false;
        if (!built) {
          building.add(key);
          const workId = stage.id();
          stage.put({ id: workId, kind: 'work', say: ['Building it. This can take a couple of minutes.'], steps: 0, done: 0, mood: 'work' });
          // The line shows "esc stop". Nobody listened: two minutes after an Esc came "Meet Tony", built and
          // switched on. The building itself cannot be called back, so what an Esc stops is the switching on.
          stage.answer(workId, ['stop']).then(() => { stopped = true; }, () => {});
          // On every so many weeks: what is built is the same job by the week, and the notch rests the weeks between.
          try { built = await deps.workflows.build((sentence.weeks ?? 1) > 1 ? agentWeekly(sentence) : full); } catch (error) {
            built = { ok: false, why: error instanceof Error ? error.message.slice(0, 160) : 'it could not be built' };
          } finally {
            building.delete(key);
          }
        }
        if (!built.ok) {
          log('[notch] an agent could not be built from a sentence');
          await stage.say(['I could not build that: ', built.why.replace(/[.\s]+$/, ''), '. Nothing was set up.'], 6000, { mood: 'sorry', mark: 'fail' });
          return 'settled';
        }
        if (!built.ready) {
          // Built, and not fit to run: it is not switched on, and it is not called an agent.
          log('[notch] an agent was built but needs setting up before it can run');
          await stage.say(['I built ', em(built.job), ', but it cannot run yet: ', (built.missing || 'something in it is not set up').replace(/[.\s]+$/, ''),
            '. It is in the dashboard, switched off.'], 8000, { mood: 'careful' });
          return 'settled';
        }
        if (stopped) {
          log('[notch] an agent was built and not switched on: it was stopped while it was being built');
          await stage.say(['Stopped. ', em(built.job), ' is built but not switched on. It is in the dashboard.'], 6000, { mood: 'careful' });
          return 'settled';
        }
        // Nothing is switched on behind the person's back: not while everything is stopped, and not when
        // something else has taken the notch, so that "Meet…" could not be said. It waits, switched off, and
        // is switched on when this line has the notch again.
        if (deps.paused?.() || stage.ended()) {
          waiting.set(key, built);
          log('[notch] an agent was built and waits, switched off, until its line is back');
          await stage.say(['Everything is stopped. ', em(built.job), ' is built and waits, switched off.'], 5000, { mood: 'careful' });
          return 'waits';
        }
        waiting.delete(key);
        const on = deps.workflows.enable(built.flowId);
        if (!on.ok) {
          noted('agent_made', built.job, `Agent built and not switched on: ${built.job}`, how, 'not_done', `agent:${built.flowId}`);
          await stage.say(['I built ', em(built.job), ', but could not switch it on: ', on.why.replace(/[.\s]+$/, ''), '. It is in the dashboard, switched off.'], 8000, { mood: 'sorry', mark: 'fail' });
          return 'settled';
        }
        const name = nextName();
        store.add({ flowId: built.flowId, name, rung: 'asks first', sentence: full, madeAt: now(), rungAt: now(), askedAt: 0, toldRun: '' });
        // On every so many weeks: the first time it comes round is the first time it is on.
        const by = (sentence.weeks ?? 1) > 1 && sentence.when ? readWhen(sentence.when, { exact: true }) : null;
        if (by && by.days.length > 0) store.setEvery(built.flowId, sentence.weeks!, nextWhen(by, now()));
        noted('agent_made', name, `Made ${name}: ${full}`, how, 'done', `agent:${built.flowId}`);
        log('[notch] an agent was made from a sentence, and asks first');
        await meet(stage, ['Meet ', em(name), ', a new agent. The first time, it shows you before it acts.'], 7000, { mood: 'proud', mark: 'check' });
        return 'settled';
      },
    });
  }

  /** How far back something that was built and never switched on is still offered. */
  const PENDING_MS = 48 * 3_600_000;

  /**
   * What was built lately and is no agent yet. Switched off, it waits to be
   * switched on. Switched on somewhere else (the dashboard), it runs with no
   * name: the owner, 17 November 2026, had done just that, "the only way for
   * me to enable it is to go to the dashboard, so it doesn't give me a name".
   * It is not made an agent behind their back, since an agent asks first and
   * this one does not today: it waits here for one click.
   */
  function pending(): ReturnType<NotchAgentWorkflows['madeSince']> {
    let made: ReturnType<NotchAgentWorkflows['madeSince']>;
    try { made = deps.workflows.madeSince(now() - PENDING_MS); } catch { return []; }
    const known = new Set(store.list().map((agent) => agent.flowId));
    return made.filter((one) => !known.has(one.flowId)).slice(0, 5);
  }

  /** Switches on something that was built, and makes it an agent: a name, and the first rung. */
  function switchOn(built: { flowId: string; job: string; enabled?: boolean }, how: NotchActionAsked): { parts: NotchPart[]; ms: number; extras: { mood?: 'proud' | 'sorry'; mark?: 'check' | 'fail' }; born?: boolean } {
    if (!built.enabled) {
      const on = deps.workflows.enable(built.flowId);
      if (!on.ok) noted('agent_made', built.job, `Agent built and not switched on: ${built.job}`, how, 'not_done', `agent:${built.flowId}`);
      if (!on.ok) return { parts: ['I could not switch ', em(built.job), ' on: ', on.why.replace(/[.\s]+$/, ''), '.'], ms: 6000, extras: { mood: 'sorry', mark: 'fail' } };
    }
    const name = nextName();
    store.add({ flowId: built.flowId, name, rung: 'asks first', sentence: built.job, madeAt: now(), rungAt: now(), askedAt: 0, toldRun: '' });
    noted('agent_made', name, `Made ${name}: ${built.job}`, how, 'done', `agent:${built.flowId}`);
    log('[notch] something the assistant built was made an agent, and asks first');
    return { parts: ['Meet ', em(name), ', a new agent. The first time, it shows you before it acts.'], ms: 7000, extras: { mood: 'proud', mark: 'check' }, born: true };
  }

  /** Says what switching on came to: the new agent is met, or why it could not be switched on. */
  const saySwitched = (stage: NotchStage, said: ReturnType<typeof switchOn>): Promise<void> =>
    (said.born ? meet(stage, said.parts, said.ms, said.extras) : stage.say(said.parts, said.ms, said.extras));

  function adopt(since: number): void {
    if (stopped) return;
    let made: ReturnType<NotchAgentWorkflows['madeSince']>;
    try { made = deps.workflows.madeSince(since); } catch { return; }
    const known = new Set(store.list().map((agent) => agent.flowId));
    // One instruction builds one thing: the newest that is no agent yet.
    const built = made.find((one) => !known.has(one.flowId));
    if (!built) return;
    const id = `agent-adopt-${built.flowId}`;
    if (deps.inbox.has(id)) return;
    if (!built.ready) {
      // Built, and not fit to run: said once, and it waits in the list until it is.
      const parts: NotchPart[] = [em(built.job), ' is built, but cannot run yet: ', (built.missing || 'something in it is not set up').replace(/[.\s]+$/, ''), '.'];
      deps.inbox.add({ id, subject: id, class: 'person', speaks: true, once: true, asked: true, title: () => parts,
        play: async (stage) => { await stage.say(parts, 7000, { mood: 'careful' }); return 'settled'; } });
      return;
    }
    // Switched on already, by whoever built it: it is an agent from now on, and is named.
    if (built.enabled) {
      // Nobody decided anything here: whoever built it had switched it on. It is named, and that is written down.
      const said = switchOn(built, { seen: 'nothing', how: 'system' });
      deps.inbox.add({ id, subject: id, class: 'person', speaks: true, once: true, asked: true, title: () => said.parts,
        play: async (stage) => { await saySwitched(stage, said); return 'settled'; } });
      return;
    }
    const line: NotchPart[] = ['Switch ', em(built.job), ' on as an agent?'];
    deps.inbox.add({
      id, subject: id, class: 'person', speaks: true, asked: true,
      title: () => line,
      check: () => !store.get(built.flowId) && deps.workflows.look(built.flowId)?.enabled === false,
      play: async (stage) => {
        const answer = await stage.offer(line, 'switch on', { mood: 'look', fold: 0 });
        if (answer.act === 'fold') return 'waits';
        // A no leaves it switched off, in the list, where it can still be switched on or discarded.
        if (answer.act !== 'yes') return 'settled';
        if (deps.paused?.()) { await stage.say(['Everything is stopped. Wake me first.'], 3200, { mood: 'careful' }); return 'waits'; }
        const said = switchOn(built, { seen: 'line', how: notchAskedHow(stage) });
        await saySwitched(stage, said);
        return 'settled';
      },
    });
  }

  const rungLine = (agent: NotchAgent & { job: string }): NotchPart[] =>
    [`${agent.job}${/[.!?]$/.test(agent.job) ? '' : '.'} `, word(`rung:${agent.flowId}`, agent.rung, NOTCH_AGENT_RUNGS, { label: 'Freedom' })];

  async function open(stage: NotchStage): Promise<void> {
    for (;;) {
      const list = agents();
      // The prototype's list: who, what it does, how free it is, and a way in. What can be done with one is on its card.
      const blocks: NotchBlock[] = list.map((agent): NotchBlock => ({
        kind: 'row', id: agent.flowId, lead: agent.name, say: rungLine(agent), ...(agent.enabled ? {} : { small: store.every(agent.flowId)?.rests ? 'Rests this week' : 'Paused' }),
        buttons: [{ id: 'open', label: 'Open', quiet: true }],
      }));
      blocks.push({ kind: 'note', say: [list.length
        ? 'Here you see what each agent does and how free it is. Money always asks.'
        : 'No agents yet. Tell me what to take over: "Every Monday, send Sam the numbers."'] });
      // What was built lately and never switched on: one click makes it an agent.
      for (const draft of pending()) {
        blocks.splice(blocks.length - 1, 0, draft.enabled ? {
          // Running already, switched on somewhere else: one click gives it its name. Nothing here deletes a thing that runs.
          kind: 'row', id: draft.flowId, lead: 'New', say: [`${draft.job}${/[.!?]$/.test(draft.job) ? '' : '.'}`], small: 'Running, no name yet',
          buttons: [{ id: 'on', label: 'Make it an agent' }],
        } : {
          kind: 'row', id: draft.flowId, lead: 'New', say: [`${draft.job}${/[.!?]$/.test(draft.job) ? '' : '.'}`], small: draft.ready ? 'Not switched on' : 'Needs setting up',
          buttons: [...(draft.ready ? [{ id: 'on', label: 'Switch on' }] : []), { id: 'drop', label: 'Discard', quiet: true }],
        });
      }
      const id = stage.id();
      stage.put({ id, kind: 'sheet', say: ['Your agents'], blocks });
      const answer = await stage.answer(id, ['no', 'button', 'word', 'go']);
      if (answer.act === 'word') {
        const flowId = (answer.word ?? '').startsWith('rung:') ? (answer.word ?? '').slice(5) : '';
        const rung = NOTCH_AGENT_RUNGS.find((name) => name === answer.value);
        // The owner's own hand on the word: the rung is what they set it to, up or down.
        if (flowId && rung && store.get(flowId)) { setRung(flowId, rung, { seen: 'sheet', how: notchAskedHow(stage, 'pick') }); log('[notch] the owner set an agent\'s rung by hand'); }
        continue;
      }
      if (answer.act !== 'button' || !answer.row) return;
      if (answer.button === 'on' || answer.button === 'drop') {
        const draft = pending().find((one) => one.flowId === answer.row);
        if (!draft) continue;
        if (answer.button === 'drop') {
          // Only what never ran is discarded from here. One that runs is let go as an agent, with its own ask.
          if (!draft.enabled) { try { await deps.workflows.remove(draft.flowId); } catch { /* it stays in the list, and can be tried again */ } }
          continue;
        }
        if (!draft.enabled && !draft.ready) continue;
        const said = switchOn(draft, { seen: 'sheet', how: notchAskedHow(stage, 'pick') });
        await saySwitched(stage, said);
        return;
      }
      if (answer.button !== 'open' || !list.some((one) => one.flowId === answer.row)) continue;
      // Its card. It comes back when the card is closed; when the card ran it, or said something that ends it, this ends too.
      if ((await card(stage, answer.row)) === 'left') return;
    }
  }

  /**
   * One agent's card, the prototype's: its name as a word the owner can
   * change, what it does, how free it is, its last runs as dots, when it
   * runs next, and what can be done with it. `back` when it was closed and
   * the list is to come back, `left` when it ended in a line of its own.
   */
  async function card(stage: NotchStage, flowId: string): Promise<'back' | 'left'> {
    for (;;) {
      const agent = agents().find((one) => one.flowId === flowId);
      if (!agent) return 'back';
      // The last runs, the oldest first: a dot for each. One that is still open stopped to ask.
      let runs: NotchBead[] = [];
      try { runs = deps.workflows.runs(flowId, NOTCH_AGENT_BEADS).map((run): NotchBead => (run.end === 'ok' ? 'ok' : run.end === 'bad' ? 'bad' : 'ask')).reverse(); } catch { runs = []; }
      const when = agentRuns(agent.sentence);
      // Off for a week between by the notch's hand, not the owner's: Pause keeps it off past its own week, and
      // Resume runs it this week (review of 7 December 2026, C2: such a card had only Resume).
      const resting = !agent.enabled && store.every(agent.flowId)?.rests === true;
      // Names that are free, for a click: its own first, then the ones no other agent has.
      const taken = new Set(store.list().map((one) => one.name.toLowerCase()));
      const names = [agent.name, ...NOTCH_AGENT_NAMES.filter((name) => !taken.has(name.toLowerCase()))].slice(0, 5);
      const blocks: NotchBlock[] = [
        { kind: 'note', say: [`${agent.job}${/[.!?]$/.test(agent.job) ? '' : '.'}`] },
        { kind: 'row', say: ['How free ', word(`rung:${flowId}`, agent.rung, NOTCH_AGENT_RUNGS, { label: 'Freedom' })] },
        runs.length > 0 ? { kind: 'row', say: ['Last runs'], beads: runs } : { kind: 'row', say: ['No runs yet'] },
        agent.enabled
          ? { kind: 'row', say: ['Next run'], small: when ?? 'When it happens' }
          : resting ? { kind: 'row', say: ['Rests this week'], small: `it is on every ${store.every(agent.flowId)!.weeks} weeks` } : { kind: 'row', say: ['Paused'], small: 'until you resume' },
        { kind: 'buttons', buttons: [...(resting ? [{ id: 'pause', label: 'Pause' }, { id: 'resume', label: 'Resume' }] : [{ id: 'pause', label: agent.enabled ? 'Pause' : 'Resume' }]), { id: 'go', label: 'Let go', quiet: true }] },
      ];
      const id = stage.id();
      stage.put({ id, kind: 'sheet', say: [word('name', agent.name, names, { label: 'Name', free: true })], blocks, yes: 'run now', no: 'back', stay: true });
      const answer = await stage.answer(id, ['yes', 'no', 'button', 'word']);
      if (answer.act === 'no') return 'back';
      if (answer.act === 'word') {
        if (answer.word === 'name') {
          // The owner's own hand on the name: another one, when it is a name and no other agent has it.
          const name = agentName(answer.value ?? '');
          if (name && name !== agent.name && !store.list().some((one) => one.flowId !== flowId && one.name.toLowerCase() === name.toLowerCase())) {
            store.rename(flowId, name);
            log('[notch] the owner gave an agent another name');
          }
        } else if (answer.word === `rung:${flowId}`) {
          const rung = NOTCH_AGENT_RUNGS.find((one) => one === answer.value);
          if (rung) { setRung(flowId, rung, { seen: 'sheet', how: notchAskedHow(stage, 'pick') }); log('[notch] the owner set an agent\'s rung by hand'); }
        }
        continue;
      }
      if (answer.act === 'yes') {
        if (deps.paused?.()) { await stage.say(['Everything is stopped. Wake me first.'], 3200, { mood: 'careful' }); return 'left'; }
        const ran = deps.workflows.run(flowId);
        noted('agent_run', agent.name, `Ran ${agent.name} now`, { seen: 'sheet', how: notchAskedHow(stage) }, ran.ok ? 'done' : 'not_done');
        await stage.say(ran.ok ? [em(agent.name), ' is running.'] : [em(agent.name), ' could not start: ', ran.why.replace(/[.\s]+$/, ''), '.'], ran.ok ? 2400 : 5000, ran.ok ? { mood: 'look' } : { mood: 'sorry', mark: 'fail' });
        return 'left';
      }
      if (answer.button === 'pause' || (answer.button === 'resume' && resting)) {
        const how: NotchActionAsked = { seen: 'sheet', how: notchAskedHow(stage, 'pick') };
        // What the owner pressed, as the card showed it; done to the agent as it is now, which the clock may have
        // changed while the card was up (its week came, and the notch switched it on).
        const off = answer.button === 'pause' && (resting || agent.enabled);
        const fresh = agents().find((one) => one.flowId === flowId);
        if (!fresh) continue;
        let did = true;
        if (fresh.enabled !== !off) did = deps.workflows.pause(flowId, off);
        // Paused by the owner: never the notch's to switch on again. Resumed by him in a week between: it runs
        // that week, and is not rested again before its own (review of 7 December 2026, C2).
        if (did) store.setRests(flowId, !off && ownWeek(fresh) === false ? 'kept' : false);
        noted('agent_paused', agent.name, `${off ? 'Paused' : 'Resumed'} ${agent.name}`, how, did ? 'done' : 'not_done');
        continue;
      }
      if (answer.button === 'go') {
        const sure = await stage.offer(['Let ', em(agent.name), ' go? It is deleted for good.'], 'let go', { mood: 'careful', fold: 0 });
        if (sure.act !== 'yes') continue;
        const sureHow: NotchActionAsked = { seen: 'line', how: notchAskedHow(stage) };
        let gone = false;
        try { gone = await deps.workflows.remove(flowId); } catch { gone = false; }
        noted('agent_gone', agent.name, `Let ${agent.name} go: it is deleted`, sureHow, gone ? 'done' : 'not_done');
        if (gone) { store.drop(flowId); log('[notch] an agent was let go and deleted'); return 'back'; }
        await stage.say([em(agent.name), ' is still finishing something. Try again in a moment.'], 4200, { mood: 'careful' });
        return 'left';
      }
    }
  }

  /** The next rung is offered from results, once. A no leaves it until as many good runs again. */
  function offerRung(agent: NotchAgent, good: number): void {
    if (agent.rung === 'acts alone') return;
    const next = NEXT[agent.rung];
    const id = `agent-rung-${agent.flowId}`;
    if (deps.inbox.has(id)) return;
    let how = next.as;
    const line = (): NotchPart[] => [em(agent.name), `'s last ${good} runs went well. Let ${agent.name} `, word('how', how, [next.as, next.keep], { label: 'Freedom' }), '?'];
    // Offered, taken or not: it is not offered again for these runs.
    store.asked(agent.flowId, now());
    deps.inbox.add({
      id, subject: id, class: 'rest', speaks: true,
      title: line,
      check: () => store.get(agent.flowId)?.rung === agent.rung,
      play: async (stage) => {
        const lineId = stage.id();
        stage.put({ id: lineId, kind: 'offer', say: line(), yes: 'yes', mood: 'curious', who: agent.name });
        for (;;) {
          const answer = await stage.answer(lineId, ['yes', 'no', 'fold', 'word']);
          if (answer.act === 'word') {
            if (answer.word === 'how' && (answer.value === next.as || answer.value === next.keep)) how = answer.value;
            stage.surface.update(lineId, { say: line() });
            continue;
          }
          // No, or left alone: it stays where it is, and nothing is said.
          if (answer.act !== 'yes') return 'settled';
          if (how === next.keep) { await stage.say([em(agent.name), ` ${next.kept}`], 2800); return 'settled'; }
          setRung(agent.flowId, next.rung, { seen: 'line', how: notchAskedHow(stage) });
          log('[notch] an agent was moved up a rung on the owner\'s yes');
          await stage.say([em(agent.name), ` now ${next.rung}. Change it any time.`], 3000, { mood: 'proud', mark: 'check' });
          return 'settled';
        }
      },
    });
  }

  /**
   * An agent that is on every so many weeks is the same job by the week, and the notch rests it in the weeks
   * between: before each time it would come round, it is switched off when that week is not one of its own,
   * and on again for one that is. Only what the notch switched off is switched on again: one the owner paused
   * stays paused, and one the owner resumed in a week between runs that week, as he asked.
   */
  /**
   * Whether the next time an agent on every so many weeks comes round falls in one of its own weeks. Null for an
   * agent on every week, or one whose days cannot be read.
   */
  function ownWeek(agent: { flowId: string; sentence: string }): boolean | null {
    const every = store.every(agent.flowId);
    if (!every) return null;
    const when = agentSentence(agent.sentence, true)?.when ?? null;
    const by = when ? readWhen(when, { exact: true }) : null;
    if (!by || by.days.length === 0) return null;
    const next = nextWhen(by, now());
    // Which of its weeks the next time falls in: weeks of the calendar, from Monday, the week of its first time
    // being its week 0. Counted in days of the calendar, so a change of the clock does not move them (review of
    // 7 December 2026, C3: they were counted in sevens of days from its first time, so "every 2 weeks on Monday
    // and Friday" made on a Wednesday ran on the Friday and the Monday after it).
    return next <= every.firstAt || (calendarWeek(next) - calendarWeek(every.firstAt)) % every.weeks === 0;
  }

  function rest(agent: ReturnType<typeof agents>[number]): void {
    const every = store.every(agent.flowId);
    const on = ownWeek(agent);
    if (!every || on === null) return;
    if (every.kept) {
      // Switched on by the owner in a week between: it runs that week, and its own week ends the keeping. A pause
      // of his after it stands, as the notch switches nothing on while it keeps (review of 7 December 2026, C2).
      if (on) store.setRests(agent.flowId, false);
      return;
    }
    if (!on && agent.enabled && !every.rests) {
      if (deps.workflows.pause(agent.flowId, true)) { store.setRests(agent.flowId, true); log('[notch] an agent on every so many weeks rests this week'); }
    } else if (!on && agent.enabled && every.rests) {
      // Switched on again by the owner in a week between, from somewhere else: it runs that week, as he asked.
      store.setRests(agent.flowId, 'kept');
      log('[notch] an agent the notch rested was switched on by the owner');
    } else if (on && every.rests) {
      // Switched on again only when it is still off: resumed by hand meanwhile, it is on already.
      if (agent.enabled || deps.workflows.pause(agent.flowId, false)) { store.setRests(agent.flowId, false); log('[notch] an agent on every so many weeks is on again for its week'); }
    }
  }

  function tick(): void {
    if (stopped || deps.paused?.()) return;
    for (const agent of agents()) {
      try { rest(agent); } catch (error) { log(`[notch] an agent's weeks could not be looked at: ${error instanceof Error ? error.name : 'error'}`); }
      let runs: ReturnType<NotchAgentWorkflows['runs']>;
      try { runs = deps.workflows.runs(agent.flowId, 12); } catch { continue; }
      const ended = runs.filter((run) => run.end !== 'open');
      // On "tells you after", a run that went well is told once it is over.
      const newest = ended[0];
      if (newest && newest.id !== agent.toldRun) {
        store.told(agent.flowId, newest.id);
        // Its first run on this rung is told like any other. (It was not: "none told yet" was taken for "this
        // one is from before I looked", and an agent that ran on Monday said nothing.) Only a run that ended
        // before it was put on this rung is not its news.
        if (agent.rung === 'tells you after' && newest.end === 'ok' && (agent.toldRun !== '' || newest.at >= agent.rungAt)) {
          const parts: NotchPart[] = [em(agent.name), ' did its job: ', agent.job.replace(/[.\s]+$/, ''), '.'];
          const id = `agent-told-${agent.flowId}-${newest.id}`;
          deps.inbox.add({
            id, subject: `agent-told-${agent.flowId}`, class: 'rest', speaks: true, once: true,
            title: () => parts,
            play: async (stage) => { await stage.say(parts, 4200, { mood: 'happy', mark: 'check', who: agent.name }); return 'settled'; },
          });
        }
      }
      if (agent.rung === 'acts alone') continue;
      // Runs in a row that went well, since it came to this rung and since it was last asked.
      const since = Math.max(agent.rungAt, agent.askedAt);
      let good = 0;
      for (const run of ended) {
        if (run.end !== 'ok' || run.at <= since) break;
        good++;
      }
      if (good >= NOTCH_AGENT_GOOD_RUNS) offerRung(agent, good);
    }
  }

  const intents: NotchIntent[] = [{
    id: 'agents.list', feature: 'agents', says: 'show the agents', band: 'open', act: 'none', first: 'acts',
    examples: ['my agents', 'show me my agents'],
    read: readAs('my agents'),
    match(text) {
      if (stopped) return null;
      return agentsListRequest(text) ? { did: 'Show the agents.', run: () => { deps.inbox.present('agents', (stage) => open(stage)); } } : null;
    },
  }, {
    // The sentence is read back as a line, with its schedule lit, and only "make agent" makes it.
    id: 'agents.make', feature: 'agents', says: 'make an agent from a sentence that says when and what', band: 'command', act: 'create', first: 'yes',
    examples: ['every Monday send Sam the numbers', 'can you make an agent that replies to new leads'],
    never: ['daily standup notes should go to the team', 'every evening I go for a run', 'remind me every day at 8 to take my pills'],
    // A sentence in another language, or put another way: the model says when and what, and the notch reads
    // its own kind of schedule out of that (./when.ts). What it is to do has to be the owner's own words.
    read: {
      slots: {
        when: 'the schedule, in English, as "<day> at <H:MM>" on a 24-hour clock: "Monday at 9:00", "day at 18:00" (every day), "weekday at 9:00" (Monday to Friday), "Monday and Friday at 9:00". An hour from 1 to 6 with no word for the morning or the night is the afternoon ("at 6" is 18:00). With no hour said: 18:00 for every evening, 21:00 for every night, 9:00 otherwise. Only a day of the week and an hour: for anything else ("every 2 weeks", "every month", "every hour", two times) the intent is "none"',
        job: 'what it is to do, in the owner\'s own words and language, without the schedule',
      },
      words(slots, sentence) {
        const when = readWhen(slots.when ?? '', { exact: true });
        const job = (slots.job ?? '').replace(/[.!?\s]+$/, '').trim();
        if (!when || when.days.length === 0 || !job || !saidIn(sentence, job) || !whenFromSentence(when, sentence)) return null;
        return `every ${sayWhenPlain(when)} ${job}`;
      },
    },
    match(text) {
      if (stopped) return null;
      const asked = agentSentence(text);
      return asked ? { did: 'Make an agent from a sentence.', run: () => make(asked) } : null;
    },
  }];
  return {
    store,
    route: (text) => routeByIntents(intents, text),
    intents: () => intents,
    row() {
      const count = store.list().length;
      const waiting = pending();
      const many = (n: number): string => `${n} ${n === 1 ? 'agent' : 'agents'}`;
      // Some on duty: what waits for a click is said beside them, so it is not lost behind them.
      if (count) return { kind: 'row', id: 'agents', go: true, say: [em(many(count)), waiting.length ? ` on duty. ${waiting.length} more ${waiting.length === 1 ? 'waits' : 'wait'} for you.` : ' on duty.'] };
      if (!waiting.length) return null;
      // None on duty, and one that was built waits: the way to it is here too.
      const running = waiting.filter((one) => one.enabled).length;
      const how = running === waiting.length ? ' running without a name.' : running === 0 ? ' built, not switched on.' : ' built, waiting for you.';
      return { kind: 'row', id: 'agents', go: true, say: [em(many(waiting.length)), how] };
    },
    open,
    adopt,
    tick,
    list: () => store.list().map((agent) => ({ name: agent.name, sentence: agent.sentence })),
    take(sentence) {
      if (stopped) return false;
      // Read as any sentence is. One that does not read as a schedule or as "an agent that" is taken as it stands.
      const asked = agentSentence(sentence, true) ?? { when: null, job: sentence.trim().replace(/[.!?\s]+$/, '') };
      if (!asked.job) return false;
      make(asked, true);
      return true;
    },
    done(since) {
      return store.list().filter((agent) => agent.madeAt >= since).flatMap((agent) => {
        const seen = deps.workflows.look(agent.flowId);
        // One whose workflow is gone was deleted: it is not something that was done and stands.
        if (!seen) return [];
        const sentence = [...agent.sentence];
        // Off for a week between, it is still on: its Undo is the owner's pause (review of 7 December 2026, C2).
        const rests = !seen.enabled && store.every(agent.flowId)?.rests === true;
        return [{
          id: `agent:${agent.flowId}`, at: agent.madeAt,
          text: `Made ${agent.name}: ${sentence.length <= 120 ? agent.sentence : `${sentence.slice(0, 119).join('').trimEnd()}…`}`,
          small: seen.enabled ? 'on' : rests ? 'rests this week' : 'switched off', undo: seen.enabled || rests,
        }];
      });
    },
    undo(id) {
      if (!id.startsWith('agent:')) return null;
      const agent = store.get(id.slice('agent:'.length));
      const seen = agent ? deps.workflows.look(agent.flowId) : null;
      if (!agent || !seen) return null;
      const rests = !seen.enabled && store.every(agent.flowId)?.rests === true;
      if (!seen.enabled && !rests) return null;
      if (seen.enabled && !deps.workflows.pause(agent.flowId, true)) return [em(agent.name), ' could not be switched off. It is still on.'];
      // The owner's pause: the notch does not switch it on again for its weeks.
      store.setRests(agent.flowId, false);
      // Taken back from the list of what was done: the entry of its making says so. No second one.
      deps.actions?.undone(`agent:${agent.flowId}`);
      log('[notch] an agent was switched off from the list of what was done');
      return [em(agent.name), ' is switched off. It is still in Agents.'];
    },
    stop() { stopped = true; },
  };
}

/**
 * The agents as a feature of the notch (./feature.ts): their row in Home, what they made today and its undo,
 * their words, and the clock that looks at their runs. Absent on a brain that was not given the product's
 * workflows, or that takes no instructions (`asks`): an agent is made from what is said or typed there.
 */
export function notchAgentsFeature(given: { db: Database; workflows: NotchAgentWorkflows; noClock?: boolean; asks: boolean; actions?: NotchActions | null; once?: (sentence: string) => void } | undefined): NotchFeatureDef<'agents'> {
  return {
    id: 'agents',
    make(ctx) {
      if (!given || !given.asks) return null;
      const log = ctx.log;
      const api = attachNotchAgents({ inbox: ctx.inbox, db: given.db, workflows: given.workflows, log, actions: given.actions, paused: () => ctx.paused(), ...(given.once ? { once: given.once } : {}) });
      return {
        api,
        // Its own catch and its own words in the log, as it always had; the scheduler's guard is around it as well.
        ticks: given.noClock ? [] : [{
          name: "looking at the agents' runs", everyMs: NOTCH_AGENT_TICK_MS,
          run: () => { try { api.tick(); } catch (error) { log(`[notch] the agents' runs could not be looked at: ${error instanceof Error ? error.message : String(error)}`); } },
        }],
        intents: () => api.intents(),
        homeRows: () => { const row = api.row(); return row ? [row] : []; },
        open: async (stage, row) => { if (row !== 'agents') return false; await api.open(stage); return true; },
        done: (since) => api.done(since),
        undo: (row) => api.undo(row),
        stop: () => api.stop(),
      };
    },
  };
}
