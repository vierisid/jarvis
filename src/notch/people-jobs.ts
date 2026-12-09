/**
 * A job that changes hands: "hand Dana's answer to Leo".
 *
 * The prototype (v15: handChase, lhand, jobTake, askBack): a job goes to a
 * teammate with what was asked, what was done and what is left. It changes
 * hands only when they take it. Until then it stays yours. The other party
 * hears from its new owner, and you hear once, when it is done.
 *
 * A job here is a chase (./standing.ts): getting somebody's answer by a
 * day, by mail, with a history of what was sent and when.
 *
 *   1. The giver hands it over: who it is got from, what is wanted, the day,
 *      and the history. Nothing changes here yet.
 *   2. The other person reads what was done so far and what would be sent
 *      in THEIR name, and takes it or not. Taking it starts their own chase:
 *      the first mail goes from their own mailbox, and the history is kept.
 *   3. Only then does it stop here: one owner at a time.
 *   4. When they are done, or let it go, the giver hears it, once.
 *   5. The giver can ask for it back. Handed back, it comes with what was
 *      done meanwhile, and asks what now: nothing of it is sent from here
 *      until the giver has said.
 *
 * What holds:
 *
 *   - It is the giver's until it is taken. A no, or no answer, changes nothing.
 *   - Nobody's mail is written in a name without that person having seen
 *     the words: what the taker's chase sends is on the sheet they say yes to.
 *   - The history that travels is what the notch itself wrote down, step by
 *     step. It arrives as text and is shown as text.
 *   - An answer counts only from the one the job was handed to.
 */
import type { NotchActions } from './actions.ts';
import { playSend } from './decide.ts';
import type { NotchInbox } from './inbox.ts';
import type { NotchBlock, NotchPart } from './protocol.ts';
import type { NotchStage } from './stage.ts';
import { chaseWhat } from './standing.ts';
import type { NotchChase, NotchStanding } from './standing.ts';
import type { PeerItem, PeerLink, PeerPerson } from '../peers/link.ts';
import { PEER_JOB_STEPS_MAX, PEER_JOB_STEP_MAX, peerNoteText, peerPlain } from '../peers/notes.ts';
import type { PeerNote } from '../peers/notes.ts';
import type { PeerStore } from '../peers/store.ts';

const em = (text: string): NotchPart => ({ em: text });
const cap = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const first = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/** How long handing over, and asking back, can be taken back. */
export const NOTCH_JOB_FUSE_MS = 3000;

export type PeerJobNote = Extract<PeerNote, { kind: 'job' | 'job-yes' | 'job-no' | 'job-done' | 'job-back' | 'job-return' | 'job-keep' }>;
export const isJobNote = (note: PeerNote | null): note is PeerJobNote => !!note && (note.kind === 'job' || note.kind.startsWith('job-'));

/** What the chases part gives: the ones under way, and how one changes hands (./standing.ts). */
export type NotchJobChases = Pick<NotchStanding, 'handable' | 'chase' | 'hand' | 'back' | 'closed' | 'drafted' | 'blocks' | 'begin' | 'undo'>;

export interface NotchPeopleJobsDeps {
  inbox: NotchInbox;
  link: PeerLink;
  store: PeerStore;
  chases: NotchJobChases;
  person(id: string): PeerPerson | null;
  /** News that is said once. */
  news(id: string, say: NotchPart[], more?: { who?: string }): void;
  /** Where a job offered to somebody, or asked back, is written down (./actions.ts). */
  actions?: NotchActions | null;
  log?: (line: string) => void;
  now?: () => number;
}

export interface NotchPeopleJobs {
  /** The chases that could be handed over now. */
  mine(): NotchChase[];
  /** Hands one to somebody. */
  hand(to: PeerPerson, chase: NotchChase): void;
  /** Asks for one back that somebody took. */
  askBack(job: string): void;
  /** What is with somebody else, and what was taken from somebody, for the organisation's sheet. */
  rows(): { id: string; dir: 'out' | 'in'; what: string; with: string; state: 'offered' | 'taken'; small: string }[];
  /** Takes in a note about a job that arrived. */
  note(item: PeerItem, from: PeerPerson, note: PeerJobNote): Promise<void>;
  /** The clock: a job that was taken here and has ended is told to whoever gave it. */
  tick(): Promise<void>;
}

/** A job that was handed to somebody: which chase, to whom, and whether they took it. */
interface Given { peer: string; chase: string; what: string; state: 'offered' | 'taken'; asked?: boolean }
/**
 * A job that was taken from somebody: the chase it became here. `untold`:
 * the yes could not be told when it was taken (no line at that moment), and
 * is told again until it goes. `replyTo`: the offer it answers.
 */
interface Taken extends Retold { peer: string; chase: string; what: string; untold?: boolean; replyTo?: string; unheard?: boolean }
/** A job that was handed back and could not be told so: told again until it goes. */
interface Returned extends Retold { peer: string; what: string; steps: { at: number; text: string }[]; replyTo?: string }
/**
 * How often something that could not be told was refused on the way (`tries`), and when it is told again (`next`).
 * Only a refusal counts: with no line ("down", "signed out", "offline") nothing went out, and it is simply tried
 * at the next look.
 */
interface Retold { tries?: number; next?: number; unsure?: number; key?: string; maybe?: boolean; doneHow?: string }

/**
 * Told again after a refusal: first at the next look of the people's clock (`NOTCH_PEOPLE_TICK_MS` in
 * ./people.ts, 30 seconds), then twice as long each time, at most an hour apart; given up after
 * `NOTCH_JOB_TELL_TRIES` refusals by the clock, 5 hours 3.5 minutes after its first (the waits are 30 s doubled to
 * 32 minutes, then four of an hour: 18,210 s, as the test measures). It was told every 30 seconds for ever, and nothing on the notch said so: the review of 7 December 2026
 * (C9), for a colleague who has left, whose Pillow refuses it every time. A colleague who is only away is not this:
 * his messages wait for him, and the tell goes.
 */
export const NOTCH_JOB_TELL_FIRST_MS = 30_000;
export const NOTCH_JOB_TELL_MAX_MS = 3_600_000;
export const NOTCH_JOB_TELL_TRIES = 12;

/** The words of a yes to a job, for a contact who is not on a Pillow. */
const JOB_YES = 'Yes, I took it.';

export function attachNotchPeopleJobs(deps: NotchPeopleJobsDeps): NotchPeopleJobs {
  const { inbox, link, store, chases } = deps;
  const log = deps.log ?? (() => { /* quiet */ });
  const now = deps.now ?? Date.now;

  // What is handed over and what was taken is kept by name, so that it outlives a restart.
  const read = <T>(key: string): T | null => { try { return JSON.parse(store.meta(key) ?? 'null') as T | null; } catch { return null; } };
  const names = (): string[] => read<string[]>('jobs') ?? [];
  const keep = (key: string, value: Given | Taken | Returned | null): void => {
    store.setMeta(key, value ? JSON.stringify(value) : null);
    const all = names().filter((one) => one !== key);
    store.setMeta('jobs', JSON.stringify(value ? [...all, key] : all));
  };
  const given = (id: string): Given | null => read<Given>(`job-out:${id}`);
  const taken = (id: string): Taken | null => read<Taken>(`job-in:${id}`);
  const sorry = (why: string): NotchPart[] => (why === 'signed_out' ? ['You are signed out. It was not sent.'] : why === 'offline' || why === 'down' ? ['I have no line to the others now. It was not sent.'] : ['That could not be sent.']);
  /** The history as it travels: the newest steps, each cut to what is read as one line. */
  const history = (chase: NotchChase): { at: number; text: string }[] => chase.steps.slice(-PEER_JOB_STEPS_MAX).map((one) => ({ at: one.at, text: peerPlain(one.text, PEER_JOB_STEP_MAX) })).filter((one) => one.text);
  const clock = (at: number): string => new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);

  // --- the giver ---

  function hand(to: PeerPerson, chase: NotchChase): void {
    const what = chaseWhat(chase);
    inbox.present('people-job', async (stage) => {
      const open = names().map((key) => (key.startsWith('job-out:') ? read<Given>(key) : null)).find((one) => one?.chase === chase.id);
      if (open) { await stage.say(open.state === 'taken' ? [em(deps.person(open.peer)?.name ?? 'Somebody'), ' already has ', em(what), '.'] : ['I have offered it already. It has not been taken yet.'], 3200); return; }
      const id = crypto.randomUUID();
      // The road after a yes (./decide.ts): the fuse, the send, and the one entry of what came of it.
      const told = await playSend(stage, {
        say: ['Handing ', em(what), ' to ', em(to.name), ', with its history…'], ms: NOTCH_JOB_FUSE_MS, extras: { mood: 'work', who: to.name },
        back: ['Taken back. Nothing was handed over.'], kind: 'people_job', what: `Offered ${to.name} to take over getting ${what}, with its history`, target: to.name,
        // The sentence is for a contact who is not on a Pillow: they read it, and answer in their own words.
        go: () => link.tell(to.id, peerNoteText(
          `Can you take this over from me: getting ${what}${chase.about ? ` on ${chase.about}` : ''} by ${chase.day}?`,
          { kind: 'job', id, name: chase.name, address: chase.address, thing: chase.thing, about: chase.about, day: chase.day, steps: history(chase) })),
      }, deps);
      if (!told) return;
      if (!told.ok) { await stage.say(sorry(told.why), 3400, { mood: 'sorry' }); return; }
      keep(`job-out:${id}`, { peer: to.id, chase: chase.id, what, state: 'offered' });
      log('[notch] a job was offered to somebody, with its history');
      await stage.say(told.delivered ? ['Offered to ', em(to.name), '. It stays yours, and I stay on it, until ', em(to.name), ' takes it.'] : ['Offered. It waits until ', em(`${to.name}'s`), ' Pillow is on. It stays yours until then.'], 3800, { mark: 'check', who: to.name });
    });
  }

  function askBack(job: string): void {
    const mine = given(job);
    const to = mine ? deps.person(mine.peer) : null;
    inbox.present('people-job', async (stage) => {
      if (!mine || !to || mine.state !== 'taken') { await stage.say(['That one is not with anybody. Nothing to take back.'], 2800); return; }
      const told = await playSend(stage, {
        say: ['Asking ', em(to.name), ' for ', em(mine.what), ' back…'], ms: NOTCH_JOB_FUSE_MS, extras: { mood: 'work', who: to.name },
        back: ['Taken back. Nothing was asked.'], kind: 'people_job', what: `Asked ${to.name} for ${mine.what} back`, target: to.name,
        go: () => link.tell(to.id, peerNoteText(`Can I have ${mine.what} back?`, { kind: 'job-back', of: job })),
      }, deps);
      if (!told) return;
      if (!told.ok) { await stage.say(sorry(told.why), 3400, { mood: 'sorry' }); return; }
      keep(`job-out:${job}`, { ...mine, asked: true });
      await stage.say(['Asked ', em(to.name), '. I will tell you what ', em(to.name), ' says.'], 2800, { mark: 'check', who: to.name });
    });
  }

  /** How a job that was handed over went on: taken or not, done, handed back or kept. */
  function heard(got: Exclude<PeerJobNote, { kind: 'job' | 'job-back' }>, from: PeerPerson): void {
    const mine = given(got.of);
    // Only from the one it was handed to.
    if (!mine || mine.peer !== from.id) return;
    const them = first(chases.chase(mine.chase)?.name ?? 'They');
    const say = (parts: NotchPart[]): void => deps.news(`people:job:${got.of}:${got.kind}`, parts, { who: from.name });
    if (got.kind === 'job-no') {
      if (mine.state !== 'offered') return;
      keep(`job-out:${got.of}`, null);
      say([em(from.name), ' cannot take ', em(mine.what), '. It is still yours, and I am still on it.']);
      return;
    }
    if (got.kind === 'job-yes') {
      if (mine.state !== 'offered') return;
      // It may have ended here while it was on offer: then nothing changes hands, and they are told to let it be.
      if (!chases.hand(mine.chase, from.name)) {
        keep(`job-out:${got.of}`, null);
        void link.tell(from.id, peerNoteText('It was closed before you took it. Leave it.', { kind: 'job-back', of: got.of }));
        say([cap(mine.what), ' closed before ', em(from.name), ' took it. Nothing changed hands.']);
        return;
      }
      keep(`job-out:${got.of}`, { ...mine, state: 'taken' });
      say([em(from.name), ' took it. ', em(them), ' hears from ', em(from.name), ' now. I tell you when it is done.']);
      return;
    }
    // "Done" or "handed back" for a job that still reads "offered": the yes did not get through (the line was
    // down when it was taken), and it was taken all the same. Taken now, then that. Dropped, it left two owners
    // for good: the giver's chase wrote on, and its sheet said "Offered" for ever (the audit of 1 December 2026).
    if (mine.state === 'offered' && (got.kind === 'job-done' || got.kind === 'job-return')) {
      if (!chases.hand(mine.chase, from.name)) { keep(`job-out:${got.of}`, null); return; }
      mine.state = 'taken';
      keep(`job-out:${got.of}`, mine);
    }
    if (mine.state !== 'taken') return;
    if (got.kind === 'job-done') {
      chases.closed(mine.chase, got.how, from.name);
      keep(`job-out:${got.of}`, null);
      say(got.how === 'done' ? ['Done. ', em(them), ' answered. ', em(from.name), ' closed it.'] : [em(from.name), ' let ', em(mine.what), ' go. It is closed.']);
      return;
    }
    if (got.kind === 'job-keep') {
      keep(`job-out:${got.of}`, { ...mine, asked: false });
      say([em(from.name), ' keeps ', em(mine.what), '.']);
      return;
    }
    // Handed back, with what was done there. It is not taken up again by itself: the chase asks what
    // now (./standing.ts). The yes that started it was given before it left, and no mail goes on it.
    if (got.kind !== 'job-return' || !chases.back(mine.chase, got.steps, from.name)) return;
    keep(`job-out:${got.of}`, null);
    say(['It is back with you, with what ', em(from.name), ' did. Nothing more goes until you say what now.']);
  }

  // --- the one it is handed to ---

  /** "Sam hands you Dana's answer, due Friday. So far: 2 steps. Take it?" The history and what would be sent are on the sheet. */
  function offered(item: PeerItem, from: PeerPerson, job: Extract<PeerJobNote, { kind: 'job' }>): void {
    const what = chaseWhat({ name: job.name, thing: job.thing });
    const settle = (): void => { store.done(item.id); void link.seen(item.id); };
    inbox.add({
      id: `people:job:${job.id}`, subject: `people:job:${job.id}`, class: 'person', speaks: true,
      title: () => [em(from.name), ' hands you ', what, '.'],
      check: () => store.got(item.id)?.done !== true,
      play: async (stage) => {
        const no = async (why: NotchPart[]): Promise<'settled' | 'waits'> => {
          const told = await link.tell(from.id, peerNoteText('No, I cannot take that.', { kind: 'job-no', of: job.id }), { replyTo: item.id });
          if (!told.ok) { await stage.say(['I could not tell ', em(from.name), ' now. It waits for you.'], 3200, { mood: 'sorry' }); return 'waits'; }
          settle();
          await stage.say(why, 3200, { who: from.name });
          return 'settled';
        };
        // What it would be here: a chase of the taker's own, with the history in hand. Null when one for that person is under way here.
        const draft = chases.drafted({ name: job.name, address: job.address, thing: job.thing, about: job.about, day: job.day, steps: job.steps, from: from.name });
        const so = job.steps.length === 0 ? 'Nothing was sent yet.' : `So far: ${job.steps.length} step${job.steps.length === 1 ? '' : 's'}.`;
        if (!draft) {
          const picked = await stage.choose([em(from.name), ' hands you ', em(what), '. You are getting an answer from ', em(first(job.name)), ' already, so I cannot take it on here.'], ['Say no', 'Not now'], { who: from.name, mood: 'look' });
          if (picked.act !== 'pick' || picked.index !== 0) return 'waits';
          return no(['Told ', em(from.name), ' no. It stays with ', em(from.name), '.']);
        }
        const sheet = stage.id();
        const past: NotchBlock[] = job.steps.map((one): NotchBlock => ({ kind: 'row', lead: clock(one.at), say: [`${from.name}: ${one.text}`] }));
        stage.put({
          id: sheet, kind: 'sheet', who: from.name, mood: 'look', stay: true, no: 'not now', yes: 'take it', whole: true,
          say: [em(from.name), ' hands you ', em(what), job.about ? ` on ${job.about}` : '', `, due ${draft.day}. ${so} Take it?`],
          blocks: [
            ...past,
            { kind: 'note', say: ['Taken, it is yours: ', em(first(job.name)), ' hears from you next. This is what goes, from your own mailbox:'] },
            ...chases.blocks(draft),
            { kind: 'buttons', buttons: [{ id: 'no', label: 'Say no' }] },
          ],
        });
        const answer = await stage.answer(sheet, ['yes', 'no', 'button']);
        if (answer.act === 'button' && answer.button === 'no') return no(['Told ', em(from.name), ' no. It stays with ', em(from.name), '.']);
        if (answer.act !== 'yes') return 'waits';
        // Taking it is starting it: a fuse burns, and the first mail goes from here. Only when it went is it said to be taken.
        const begun = await chases.begin(draft, stage);
        // A fuse nobody saw burn out decides nothing, and there is nobody to say it to.
        if (begun.took === 'lost') return 'waits';
        if (!begun.ok) { await stage.say([...begun.parts, ' It stays with ', em(from.name), ' for now.'], 5200, begun.took === 'undo' ? {} : { mood: 'sorry' }); return 'waits'; }
        // One key for every tell of this job, kept with it: a yes told again by the clock is the same message.
        const tellKey = crypto.randomUUID();
        const told = await link.tell(from.id, peerNoteText(JOB_YES, { kind: 'job-yes', of: job.id }), { replyTo: item.id, key: `${tellKey}:job-yes` });
        // A yes that could not be told is kept with the job, and told again by the clock until it goes: until
        // then the giver's own chase is still on, and two people write to the same person.
        keep(`job-in:${job.id}`, { peer: from.id, chase: draft.id, what, key: tellKey, ...(told.ok ? {} : { untold: true, replyTo: item.id }) });
        settle();
        log('[notch] a job was taken from somebody, with its history');
        // Its first mail may have gone or not: it is taken all the same, so that one person has it, and
        // the truth is said. Its own question comes next, and it looks before it sends again (./standing.ts).
        if (begun.unsure) {
          await stage.say(['Yours now', told.ok ? ['. ', em(from.name), ' knows.'] : ['. I could not tell ', em(from.name), ' yet.'], ' The first mail to ', em(first(job.name)), ' may have gone: Gmail did not confirm it. I ask you about it next.'].flat(), 6200, { mood: 'careful', who: from.name });
          return 'settled';
        }
        await stage.say(told.ok ? ['Yours now. ', em(first(job.name)), ' hears from you next. ', em(from.name), ' knows.'] : ['Yours now. I could not tell ', em(from.name), ' yet.'], 4200, { mood: 'proud', mark: 'check', who: from.name });
        return 'settled';
      },
    });
  }

  /** "Sam asks for Dana's answer back. Hand it back, with what you did?" */
  function wantedBack(item: PeerItem, from: PeerPerson, job: string): void {
    const settle = (): void => { store.done(item.id); void link.seen(item.id); };
    const mine = taken(job);
    // Not one that was taken from this person: nothing to hand back. An offer of theirs that still waits is withdrawn.
    if (!mine || mine.peer !== from.id) { inbox.remove(`people:job:${job}`); settle(); return; }
    inbox.add({
      id: `people:job-back:${job}`, subject: `people:job-back:${job}`, class: 'person', speaks: true,
      title: () => [em(from.name), ' asks for ', mine.what, ' back.'],
      check: () => store.got(item.id)?.done !== true,
      play: async (stage) => {
        const picked = await stage.choose([em(from.name), ' asks for ', em(mine.what), ' back. Hand it back, with what you did?'], ['Hand it back', 'Keep it'], { who: from.name, mood: 'look' });
        if (picked.act !== 'pick' || typeof picked.index !== 'number') return 'waits';
        const chase = chases.chase(mine.chase);
        if (picked.index === 1 || !chase) {
          const told = await link.tell(from.id, peerNoteText('I keep it for now.', { kind: 'job-keep', of: job }), { replyTo: item.id });
          if (!told.ok) { await stage.say(['I could not tell ', em(from.name), ' now. It waits for you.'], 3200, { mood: 'sorry' }); return 'waits'; }
          settle();
          await stage.say(['Told ', em(from.name), ' you keep it.'], 2600, { who: from.name });
          return 'settled';
        }
        // Stopped here first, then told: one owner at a time.
        const steps = history(chase).filter((one) => !one.text.startsWith(`${from.name}: `) && !/^Taken from /.test(one.text));
        chases.undo(`chase:${chase.id}`);
        const tellKey = mine.key ?? crypto.randomUUID();
        const told = await link.tell(from.id, peerNoteText(`Handed back: ${mine.what}.`, { kind: 'job-return', of: job, steps }), { replyTo: item.id, key: `${tellKey}:job-return` });
        keep(`job-in:${job}`, null);
        // Stopped here and not told: it has no owner until the giver hears it. Kept, and told again by the clock.
        if (!told.ok) keep(`job-ret:${job}`, { peer: from.id, what: mine.what, steps, replyTo: item.id, key: tellKey });
        settle();
        await stage.say(told.ok ? ['Handed back to ', em(from.name), ', with what you did. It is off your list.'] : ['Stopped here. I could not tell ', em(from.name), ' yet.'], 3600, { mark: 'check', who: from.name });
        return 'settled';
      },
    });
  }

  async function note(item: PeerItem, from: PeerPerson, got: PeerJobNote): Promise<void> {
    if (got.kind === 'job') { if (!inbox.has(`people:job:${got.id}`) && !taken(got.id)) offered(item, from, got); return; }
    if (got.kind === 'job-back') { wantedBack(item, from, got.of); return; }
    store.done(item.id);
    void link.seen(item.id);
    heard(got, from);
  }

  /** The record with its key for the engine, given one and kept now if it had none (kept before the key was). */
  const keyed = <T extends Retold>(key: string, one: T): T => {
    if (one.key) return one;
    const given = { ...one, key: crypto.randomUUID() };
    keep(key, given as unknown as Given | Taken | Returned);
    return given;
  };
  /** Whether it is time to tell it again. */
  const due = (one: Retold): boolean => (one.next ?? 0) <= now();
  /**
   * A tell that did not go: the same with its next time, or null when it is given up. Only a refusal ("refused")
   * is counted toward giving up. With no line ("down", "signed out", "offline") nothing went, and it is tried at
   * the next look. When it may have gone ("unknown"), or the engine held it back ("withheld": while that colleague
   * has a request open here), it is told again later and later as a refusal is, counted on its own, and given up
   * after as many. Every try of one tell carries the same key (`key` on the record), so one that went and is told
   * again is the same message, not one more copy (independent review of the branch).
   */
  const refused = <T extends Retold>(given: T, why: string): T | null => {
    // Any try that may have gone is remembered: the note at the end says so, whatever the last answer was.
    const one = why === 'unknown' ? { ...given, maybe: true } : given;
    if (why === 'unknown' || why === 'withheld') {
      const unsure = (one.unsure ?? 0) + 1;
      if (unsure >= NOTCH_JOB_TELL_TRIES) return null;
      return { ...one, unsure, next: now() + Math.min(NOTCH_JOB_TELL_FIRST_MS * 2 ** (unsure - 1), NOTCH_JOB_TELL_MAX_MS) };
    }
    if (why !== 'refused') return one;
    const tries = (one.tries ?? 0) + 1;
    if (tries >= NOTCH_JOB_TELL_TRIES) return null;
    return { ...one, tries, next: now() + Math.min(NOTCH_JOB_TELL_FIRST_MS * 2 ** (tries - 1), NOTCH_JOB_TELL_MAX_MS) };
  };
  /** Given up: one line in the log, and the owner is told once, as news, what the other side never heard. */
  const gaveUp = (key: string, peer: string, maybe: boolean, parts: (lead: NotchPart[]) => NotchPart[]): void => {
    log(`[notch] a job could not be told to whoever gave it after ${NOTCH_JOB_TELL_TRIES} tries: no longer tried`);
    const name = deps.person(peer)?.name ?? 'the person who gave it';
    // Refused, it was not told. Otherwise it may have gone, and is said so (review of the independent review's fixes).
    const said = parts(maybe ? ['I could not make sure ', em(name), ' heard'] : ['I could not tell ', em(name)]);
    const id = `people-job-untold:${key}`;
    inbox.add({
      id, subject: id, class: 'rest', speaks: true, once: true,
      title: () => said,
      play: async (stage) => { await stage.say(said, 5200, { mood: 'sorry' }); return 'settled'; },
    });
  };

  /** The clock's look, one at a time: a tell can wait a minute for its answer, and the clock comes every 30 seconds. */
  let ticking: Promise<void> | null = null;
  function tick(): Promise<void> {
    ticking ??= look().finally(() => { ticking = null; });
    return ticking;
  }

  async function look(): Promise<void> {
    // A job that was handed back and could not be told so: told again until it goes, or given up.
    for (const key of names()) {
      if (!key.startsWith('job-ret:')) continue;
      let back = read<Returned>(key);
      if (!back) { keep(key, null); continue; }
      if (!due(back)) continue;
      back = keyed(key, back);
      const was = store.meta(key);
      const told = await link.tell(back.peer, peerNoteText(`Handed back: ${back.what}.`, { kind: 'job-return', of: key.slice('job-ret:'.length), steps: back.steps }), { ...(back.replyTo ? { replyTo: back.replyTo } : {}), key: `${back.key}:job-return` });
      // Changed or gone while it was told: what it is now stands (review of phase 3).
      if (store.meta(key) !== was) continue;
      if (told.ok) { keep(key, null); log('[notch] a job that was handed back was told to whoever gave it, later'); continue; }
      const again = refused(back, told.why);
      keep(key, again);
      const maybe = back.maybe === true || told.why === 'unknown';
      if (!again) gaveUp(key, back.peer, maybe, (lead) => [...lead, ' that you handed back ', back.what, maybe ? '. I stopped trying: it may be with nobody now.' : '. I stopped trying: it is with nobody now.']);
    }
    // A job that was taken here and has ended: whoever gave it hears it, once.
    for (const key of names()) {
      if (!key.startsWith('job-in:')) continue;
      let mine = read<Taken>(key);
      const chase = mine ? chases.chase(mine.chase) : null;
      if (!mine) { keep(key, null); continue; }
      // Given up on telling the giver anything: the job stays his here, nothing more is told, and once it has
      // ended it is off the list.
      if (mine.unheard) { if (!chase || chase.state === 'done' || chase.state === 'dropped') keep(key, null); continue; }
      const how = !chase ? 'dropped' : chase.state === 'done' ? 'done' : chase.state === 'dropped' ? 'dropped' : null;
      // Another message than the one tried so far ("done" became "let go"): its own count, from the start, and
      // not after the wait the other one had come to.
      if (!mine.untold && how && mine.doneHow !== how) {
        const { tries: _t, unsure: _u, next: _n, maybe: _m, ...rest } = mine;
        mine = { ...rest, doneHow: how };
        keep(key, mine);
      }
      if (!due(mine)) continue;
      mine = keyed(key, mine);
      // The yes that could not be told when it was taken: first, and before anything else about it.
      if (mine.untold) {
        const was = store.meta(key);
        const said = await link.tell(mine.peer, peerNoteText(JOB_YES, { kind: 'job-yes', of: key.slice('job-in:'.length) }), { ...(mine.replyTo ? { replyTo: mine.replyTo } : {}), key: `${mine.key}:job-yes` });
        // Changed or gone while it was told (asked back, say): what it is now stands.
        if (store.meta(key) !== was) continue;
        if (!said.ok) {
          const again = refused(mine, said.why);
          if (again) { keep(key, again); continue; }
          const what = mine.what;
          keep(key, { peer: mine.peer, chase: mine.chase, what, unheard: true });
          gaveUp(key, mine.peer, mine.maybe === true || said.why === 'unknown', (lead) => [...lead, ' that you took ', what, '. I stopped trying.']);
          continue;
        }
        mine = { peer: mine.peer, chase: mine.chase, what: mine.what, ...(mine.key ? { key: mine.key } : {}) };
        keep(key, mine);
        log('[notch] a job that was taken was told to whoever gave it, later');
      }
      if (!how) continue;
      if (mine.doneHow !== how) { mine = { ...mine, doneHow: how }; keep(key, mine); }
      const was = store.meta(key);
      const told = await link.tell(mine.peer, peerNoteText(how === 'done' ? `Done: ${mine.what}.` : `I let ${mine.what} go.`, { kind: 'job-done', of: key.slice('job-in:'.length), how }), { key: `${mine.key}:job-done-${how}` });
      if (store.meta(key) !== was) continue;
      if (told.ok) { keep(key, null); continue; }
      const again = refused(mine, told.why);
      keep(key, again);
      const what = mine.what;
      if (!again) gaveUp(key, mine.peer, mine.maybe === true || told.why === 'unknown', (lead) => [...lead, how === 'done' ? ' that ' : ' that you let ', what, how === 'done' ? ' is done. I stopped trying.' : ' go. I stopped trying.']);
    }
  }

  function rows(): ReturnType<NotchPeopleJobs['rows']> {
    const out: ReturnType<NotchPeopleJobs['rows']> = [];
    for (const key of names()) {
      // A job handed back that waits to be told is nobody's row: it is off this list.
      if (key.startsWith('job-ret:')) continue;
      const out_ = key.startsWith('job-out:');
      const one = read<Given & Taken>(key);
      const who = one ? deps.person(one.peer)?.name : null;
      if (!one || !who) continue;
      const id = key.slice(key.indexOf(':') + 1);
      if (out_) out.push({ id, dir: 'out', what: one.what, with: who, state: one.state, small: one.state === 'taken' ? (one.asked ? `With ${who}. You asked for it back.` : `${who} took it. I tell you when it is done.`) : `Offered to ${who}. Still yours until it is taken.` });
      else out.push({ id, dir: 'in', what: one.what, with: who, state: 'taken', small: `Yours, taken from ${who}, with its history.` });
    }
    return out;
  }

  return { mine: () => chases.handable(), hand, askBack, rows, note, tick };
}
