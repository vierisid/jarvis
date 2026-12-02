/**
 * What a script that plays on the notch works with.
 *
 * Anything that takes the notch for a while is written as a small script: show
 * a line, wait for what the person does with it, show the next. The demo's
 * moments are such scripts (./demo.ts) and so is every real thing that waits
 * for an answer (./inbox.ts). A stage gives a script its lines and its waits,
 * and ends all of them at once when something else takes the notch.
 */
import type { NotchAnswer, NotchSurface } from './surface.ts';
import type { NotchAnswerAct, NotchArrival, NotchBlock, NotchLine, NotchPart } from './protocol.ts';
import { notchLineReads, type NotchSaid } from './said.ts';

/** Thrown inside a script when its stage has ended: something else took the notch. */
export class NotchStageEnded extends Error {}

/**
 * Why a strict answer said before a script began (a bare "stop", ./said.ts) was not taken: the first line the
 * script put up again was another (`moved`), that line never asked for such an answer (`deaf`), the script
 * ended first (`ended`), the line took it and only left the notch, what it showed going on (`leaves`), or
 * something else took the notch before the line asked for it (`cut`).
 */
export type NotchStageSaidEnd = 'moved' | 'deaf' | 'ended' | 'leaves' | 'cut';

/** How long a bare "stop" waits for the line it met to ask for the Esc before it is said not to have taken it. */
export const NOTCH_STOP_WAIT_MS = 60_000;

export interface NotchClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realNotchClock: NotchClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * The time now on a clock that only goes forward: where the program began, and how long it has run. For "how
 * long ago" of something a file was told itself. The clock on the wall can be set back, or forward, under a
 * running program (a laptop that wakes, a time service that corrects it), and an age counted on it is then
 * wrong by as much.
 */
export const notchForwardNow = (): number => performance.timeOrigin + performance.now();

export type NotchLineExtras = Partial<Pick<NotchLine, 'mood' | 'mark' | 'who' | 'src' | 'arrive'>> & {
  /**
   * How the line comes in along the edge when it comes by itself, where that
   * is not the usual way for such a line (./stage.ts `notchArrival`). Unlike
   * `arrive` it does nothing for a line that was asked for: in a round, or
   * opened from the count, the same line is just there.
   */
  comes?: NotchArrival;
};

/** How long past its time a line is waited for before the script goes on without the page's word. */
const LATE = 1500;

/** How many answers, and how many finished lines, a stage remembers so as not to take one twice. */
export const NOTCH_STAGE_KEYS_MAX = 200;

/** The apps whose things come from the left of the notch. The rest come from the right. */
const FROM_LEFT: ReadonlySet<string> = new Set(['desk', 'mail', 'sheets', 'pay', 'cal']);

/**
 * How a line that Jarvis brings by itself comes in along the top edge of the
 * screen (the prototype's `arriveFrom`): the eyes turn to that side, a bump
 * of the notch's own ink runs in and is swallowed, and then it is said.
 *
 *   - something that went wrong, or cannot wait: two, fast;
 *   - an agent speaking: it comes hopping;
 *   - anything else: from the side its app is on, and from the left when it
 *     is about no app.
 *
 * A line somebody asked for is not brought: it is the answer, and is just
 * there. So this is only ever used for the first line of a script that
 * started by itself (`unasked`).
 */
export function notchArrival(line: Pick<NotchLine, 'mood' | 'mark' | 'who' | 'src'>): NotchArrival {
  if (line.mood === 'urgent' || line.mark === 'fail') return 'urgent';
  if (line.who) return 'hop';
  return line.src && !FROM_LEFT.has(line.src) ? 'right' : 'left';
}

export class NotchStage {
  private n = 0;
  private stopped = false;
  private unasked: boolean;
  private readonly timers = new Set<unknown>();
  /** The waits for time that are under way: each fails when the stage ends. */
  private readonly sleepers = new Set<() => void>();
  private readonly waiters = new Set<{ take(answer: NotchAnswer): boolean; fail(): void }>();
  /**
   * Answers nobody was waiting for when they came. Two can arrive back to
   * back (a word changed, then yes), and the script is between two waits
   * when the second lands: it must still be there when the script asks.
   */
  private readonly unheard: NotchAnswer[] = [];
  private readonly openWaiters = new Set<{ done(): void; fail(): void }>();
  /**
   * Answers the person gave by voice before this script began (./said.ts):
   * their line had left the notch for the listening. The first line that
   * takes an answer gets them, one after the other, if it reads as the line
   * they were said to. If it is another line they are dropped, and it waits
   * for the person like any line. A bare "stop" (`taken`) is stricter: only
   * the first line the script puts up can have it (`strictSaid`).
   */
  private said: { reads: string; answers: NotchSaid[]; line: string | null; taken?: (took: boolean, why?: NotchStageSaidEnd) => void } | null = null;

  /**
   * What was said is given up: it is not given to any line. Whoever said it (a bare "stop") is told it was not
   * taken.
   */
  private dropSaid(why: NotchStageSaidEnd): void {
    const said = this.said;
    this.said = null;
    // Whoever is told must not break the stage, which may be on its way down.
    try { said?.taken?.(false, why); } catch { /* told, or not: the stage goes on either way */ }
  }

  /**
   * `prefix` and `name` make the ids of this stage's lines. `unasked` says the
   * script was not started by the person: its first line is marked so, and the
   * page lets no yes land on it for a moment (docs/notch/README.md).
   */
  constructor(
    readonly surface: NotchSurface,
    private readonly clock: NotchClock,
    private readonly name: string,
    options: { prefix?: string; unasked?: boolean } = {},
  ) {
    this.prefix = `${options.prefix ?? 'demo'}-${name}-`;
    this.unasked = options.unasked === true;
  }

  private readonly prefix: string;
  private lastFrom: string | null = null;

  /** The desktop app the last answer came from, or null before any. */
  from(): string | null {
    return this.lastFrom;
  }

  /** A fresh id for the next line of this script. */
  id(): string {
    return `${this.prefix}${++this.n}`;
  }

  /** Whether the line called `id` is one of this stage's. */
  owns(id: string): boolean {
    return id.startsWith(this.prefix);
  }

  /** Whether the stage has been ended. */
  ended(): boolean {
    return this.stopped;
  }

  /** Ends the script: every wait it is in, or enters later, fails with NotchStageEnded. */
  stop(): void {
    this.stopped = true;
    // Something else took the notch while the line was up and had not asked yet: interrupted. The script ended
    // with its line up and never asked: it did not take it. Never up again: it ended first.
    this.dropSaid(!this.said?.line ? 'ended' : this.cut ? 'cut' : 'deaf');
    for (const timer of this.timers) this.clock.clearTimeout(timer);
    this.timers.clear();
    // A wait for time fails like any other wait. It used to be left as it was, with its timer
    // cleared: a script that was in one never came back, and held whatever it held for good.
    for (const fail of [...this.sleepers]) fail();
    this.sleepers.clear();
    for (const waiter of [...this.waiters]) waiter.fail();
    for (const waiter of [...this.openWaiters]) waiter.fail();
  }

  /**
   * Takes an answer from the page. `from` is the desktop app it came from.
   *
   * An answer is taken once. The surface already takes each numbered answer
   * of a page once (./surface.ts); the same is held here by the answer's
   * `key`, so that whatever hands an answer on twice cannot have it kept
   * (`unheard`) and given to a later wait on the same line as a second yes.
   * And nothing is kept for a line whose wait is over for good (`closed`): a
   * fuse that was taken back hears no "it ran out" afterwards, from this
   * desktop or another, and one that ran out hears it once.
   */
  heard(answer: NotchAnswer, from?: string): void {
    if (answer.key !== undefined) {
      if (this.taken.has(answer.key)) return;
      this.taken.add(answer.key);
      if (this.taken.size > NOTCH_STAGE_KEYS_MAX) this.taken.delete(this.taken.values().next().value as string);
    }
    if (this.closed.has(answer.id)) return;
    if (from !== undefined) this.lastFrom = from;
    for (const waiter of [...this.waiters]) {
      if (waiter.take(answer)) return;
    }
    this.unheard.push(answer);
    if (this.unheard.length > 50) this.unheard.shift();
  }

  /** The keys of the answers this stage has had, the newest NOTCH_STAGE_KEYS_MAX of them. */
  private readonly taken = new Set<string>();
  /** The lines whose wait is over for good: a result that left, a fuse that was decided. */
  private readonly closed = new Set<string>();

  /** The wait on the line `id` is over for good: nothing more is heard about it, and nothing kept. */
  private close(id: string): void {
    this.closed.add(id);
    if (this.closed.size > NOTCH_STAGE_KEYS_MAX) this.closed.delete(this.closed.values().next().value as string);
    for (let at = this.unheard.length - 1; at >= 0; at--) if (this.unheard[at]!.id === id) this.unheard.splice(at, 1);
  }

  wasOpened(): void {
    for (const waiter of [...this.openWaiters]) waiter.done();
  }

  /** Puts a line of this script on the notch. A stage that has ended shows nothing. */
  put(given: NotchLine & { comes?: NotchArrival }): void {
    if (this.stopped) throw new NotchStageEnded();
    const { comes, ...rest } = given;
    const line = rest as NotchLine;
    if (this.unasked) {
      this.unasked = false;
      // It came by itself: it comes in along the edge, and takes no yes for its first moment.
      this.surface.show({ ...line, unasked: true, arrive: line.arrive ?? comes ?? notchArrival(line) });
      this.strictSaid(line);
      return;
    }
    this.surface.show(line);
    this.strictSaid(line);
  }

  wait(ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.stopped) { reject(new NotchStageEnded()); return; }
      const fail = (): void => { reject(new NotchStageEnded()); };
      const timer = this.clock.setTimeout(() => {
        this.timers.delete(timer);
        this.sleepers.delete(fail);
        if (this.stopped) reject(new NotchStageEnded()); else resolve();
      }, ms);
      this.timers.add(timer);
      this.sleepers.add(fail);
    });
  }

  /**
   * What was said to a line that reads as `reads`, before this script began: given to that line when it is up
   * again. `taken` (a bare "stop", ./said.ts) makes it strict, and says what came of it: the first line this
   * script puts up must be the line it was said to (by its kind alone, for work and a fuse: `|*`), or it is
   * given up; and that line must ask for the answer at once, or it is given up too (a line whose script does
   * not wait for an Esc does not stop by one either). `taken(true)` once the line had it, `taken(false)` when
   * it was given up, or the stage ended first.
   */
  expectSaid(reads: string, answers: readonly NotchSaid[], taken?: (took: boolean, why?: NotchStageSaidEnd) => void): void {
    this.said = answers.length > 0 ? { reads, answers: [...answers], line: null, ...(taken ? { taken } : {}) } : null;
  }

  /** Whether `line` is the line that what was said was said to, as it first comes up again. */
  private saidTo(line: NotchLine, reads: string): boolean {
    return reads.endsWith('|*') ? line.kind === reads.slice(0, -2) : notchLineReads(line) === reads;
  }

  /**
   * A strict answer (`taken`) meets the lines this script puts up. The first is it, or the answer is given up
   * (`moved`). That line has it when its script asks for it, whenever that is: a wait that was set before the
   * line came up hears it at once, a later one from `answer`. There is no time limit: a script may wait on
   * something before it asks. If another line takes that line's place, or the script ends, before it was asked
   * for, the line did not take it (`deaf`). Nothing is said of a stop until one of these is known.
   */
  private strictSaid(line: NotchLine): void {
    const said = this.said;
    if (!said?.taken) return;
    if (said.line !== null) {
      // Another line took the place of the one it was said to, which never asked for it.
      if (said.line !== line.id) this.dropSaid('deaf');
      return;
    }
    if (!this.saidTo(line, said.reads)) { this.dropSaid('moved'); return; }
    said.line = line.id;
    // A line that neither asks nor goes is not waited for for ever.
    const timer = this.clock.setTimeout(() => { this.timers.delete(timer); if (this.said === said) this.dropSaid('deaf'); }, NOTCH_STOP_WAIT_MS);
    this.timers.add(timer);
    const next = said.answers[0];
    if (!next) return;
    const answer: NotchAnswer = { type: 'answer', id: line.id, ...next };
    for (const waiter of [...this.waiters]) {
      if (!waiter.take(answer)) continue;
      this.lastSaid = true;
      said.answers.shift();
      if (said.answers.length === 0) { this.said = null; this.tookSaid(said, line.id); }
      return;
    }
  }

  /** The next of what was said, if the line `id` is the one it was said to and takes such an answer. */
  private nextSaid(id: string, acts?: NotchAnswerAct[]): NotchAnswer | null {
    const said = this.said;
    const line = this.surface.current().line;
    if (!said || !line || line.id !== id) return null;
    // A strict answer (a bare "stop") goes to the one line it met (`strictSaid`), and to no other.
    if (said.taken) {
      const next = said.answers[0];
      if (said.line !== id || !next) return null;
      if (acts && !acts.includes(next.act)) { this.dropSaid('deaf'); return null; }
      said.answers.shift();
      if (said.answers.length === 0) { this.said = null; this.tookSaid(said, id); }
      return { type: 'answer', id, ...next };
    }
    // A line that only says something, or shows work, is not what was answered: what was said waits for the next.
    if (line.kind !== 'offer' && line.kind !== 'sheet') return null;
    const mine = said.line === null ? notchLineReads(line) === said.reads : said.line === id;
    const next = said.answers[0];
    if (!mine || !next || (acts && !acts.includes(next.act))) { this.said = null; return null; }
    said.line = id;
    said.answers.shift();
    if (said.answers.length === 0) this.said = null;
    return { type: 'answer', id, ...next };
  }

  /** Something else took the notch from this script (./inbox.ts, `halt`): it did not end by itself. */
  private cut = false;

  /** Told by the inbox just before it stops this stage because something else takes the notch. */
  cutOff(): void {
    this.cut = true;
  }

  /** Lines on which Esc only takes the line away, and what it shows goes on (`leaves`). */
  private readonly leaving = new Set<string>();

  /**
   * On the line `id` Esc only takes the line away: what it shows goes on (a file that is being sent, an answer
   * that is waited for). Said by its script before it waits for the Esc. A bare "stop" said over it is then not
   * written down as a stop (./said.ts).
   */
  leaves(id: string): void {
    this.leaving.add(id);
  }

  /** A strict answer reached the line `id`: whoever said it is told whether that stopped anything. */
  private tookSaid(said: NonNullable<typeof this.said>, id: string): void {
    try {
      if (this.leaving.has(id)) said.taken?.(false, 'leaves'); else said.taken?.(true);
    } catch { /* told, or not: the script has its answer either way */ }
  }

  /** Whether the last answer a script was handed was given in words. */
  private lastSaid = false;

  /**
   * How the last answer a script of this stage was handed was given: `said`
   * when it was words said or typed over the line (./said.ts), `key` when a
   * page sent it. Read right after the answer, for what is written down of a
   * yes (./actions.ts): the next answer, a fuse's too, says its own.
   */
  answeredHow(): 'key' | 'said' {
    return this.lastSaid ? 'said' : 'key';
  }

  /** The next answer about the line `id`, of one of `acts` when given. */
  answer(id: string, acts?: NotchAnswerAct[]): Promise<NotchAnswer> {
    return new Promise((resolve, reject) => {
      if (this.stopped) { reject(new NotchStageEnded()); return; }
      const said = this.nextSaid(id, acts);
      if (said) { this.lastSaid = true; resolve(said); return; }
      const wanted = (answer: NotchAnswer): boolean => answer.id === id && (!acts || acts.includes(answer.act));
      const kept = this.unheard.findIndex(wanted);
      if (kept >= 0) { this.lastSaid = false; resolve(this.unheard.splice(kept, 1)[0]!); return; }
      const waiter = {
        take: (answer: NotchAnswer): boolean => {
          if (!wanted(answer)) return false;
          this.waiters.delete(waiter);
          this.lastSaid = false;
          resolve(answer);
          return true;
        },
        fail: (): void => { this.waiters.delete(waiter); reject(new NotchStageEnded()); },
      };
      this.waiters.add(waiter);
    });
  }

  /** The next click on the resting notch. */
  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.stopped) { reject(new NotchStageEnded()); return; }
      const waiter = {
        done: (): void => { this.openWaiters.delete(waiter); resolve(); },
        fail: (): void => { this.openWaiters.delete(waiter); reject(new NotchStageEnded()); },
      };
      this.openWaiters.add(waiter);
    });
  }

  /**
   * A result line. Comes back when it has left the notch: when the page says
   * so, or a little after its time if no page is there to say it.
   */
  async say(parts: NotchPart[], ms: number, extras: NotchLineExtras = {}): Promise<void> {
    await this.sayShown(parts, ms, extras);
  }

  /** `say`, and true when a page said the line had left: somebody may have seen it. */
  async sayShown(parts: NotchPart[], ms: number, extras: NotchLineExtras = {}): Promise<boolean> {
    const id = this.id();
    this.put({ id, kind: 'say', say: parts, ms, ...extras });
    try {
      return (await Promise.race([this.answer(id, ['done', 'yes']), this.wait(ms + LATE).then(() => null)])) !== null;
    } finally {
      this.close(id);
    }
  }

  /** An offer. Comes back with what the person did with it. */
  offer(parts: NotchPart[], yes: string, extras: NotchLineExtras & { fold?: number } = {}): Promise<NotchAnswer> {
    const id = this.id();
    this.put({ id, kind: 'offer', say: parts, yes, ...extras });
    return this.answer(id, ['yes', 'no', 'fold']);
  }

  /** A row of choices. Comes back with the pick, or with no or fold. */
  choose(parts: NotchPart[], options: string[], extras: NotchLineExtras & { fold?: number } = {}): Promise<NotchAnswer> {
    const id = this.id();
    this.put({ id, kind: 'offer', say: parts, options, ...extras });
    return this.answer(id, ['pick', 'no', 'fold']);
  }

  /** A send with its window. True when it went out, false when it was taken back. */
  async send(parts: NotchPart[], ms: number, extras: NotchLineExtras = {}): Promise<boolean> {
    const id = this.id();
    this.put({ id, kind: 'send', say: parts, ms, ...extras });
    try {
      const answer = await Promise.race([this.answer(id, ['done', 'undo']), this.wait(ms + LATE)]);
      return answer?.act !== 'undo';
    } finally {
      this.close(id);
    }
  }

  /**
   * A send whose going out must be witnessed. `done` only when the page said
   * its window ran out; `undo` when it was taken back; `lost` when no page
   * said either (it went away in the middle). For things that must not happen
   * on the strength of a line nobody may have seen.
   */
  async fuse(parts: NotchPart[], ms: number, extras: NotchLineExtras = {}): Promise<'done' | 'undo' | 'lost'> {
    const id = this.id();
    this.put({ id, kind: 'send', say: parts, ms, ...extras });
    this.fuses++;
    try {
      const answer = await Promise.race([this.answer(id, ['done', 'undo']), this.wait(ms + LATE)]);
      return answer ? (answer.act === 'undo' ? 'undo' : 'done') : 'lost';
    } finally {
      this.fuses--;
      this.close(id);
    }
  }

  /**
   * A fuse with what is going out shown under it (a letter on paper), for
   * something that must not go unseen. The proof is positive:
   *
   *   done    a page said the fuse ran out AND that it had drawn the letter
   *           with its end on screen (`seen`). Nothing else is a yes
   *   undo    it was taken back, on any page, before that
   *   unseen  a page said it ran out and did not vouch for the letter: an
   *           older page that draws none, one that could not show its end,
   *           one that was out of sight. Somebody may be there, and saw the
   *           fuse burn out over a letter that did not go
   *   lost    no page said anything: it went away in the middle
   *
   * A page that does not vouch does not end the wait: another may still
   * vouch, or take it back, until the time is up.
   */
  async letter(parts: NotchPart[], ms: number, blocks: NotchBlock[], extras: NotchLineExtras = {}): Promise<'done' | 'undo' | 'unseen' | 'lost'> {
    const id = this.id();
    this.put({ id, kind: 'send', say: parts, ms, blocks, ...extras });
    this.fuses++;
    try {
      const late = this.wait(ms + LATE).then(() => null);
      late.catch(() => {});
      let ranOut = false;
      for (;;) {
        const answer = await Promise.race([this.answer(id, ['done', 'undo']), late]);
        if (!answer) return ranOut ? 'unseen' : 'lost';
        if (answer.act === 'undo') return 'undo';
        if (answer.seen === true) return 'done';
        ranOut = true;
      }
    } finally {
      this.fuses--;
      this.close(id);
    }
  }

  private fuses = 0;

  /**
   * Whether a fuse is burning on this stage: the person has said yes and the
   * window to take it back is open. Nothing may take the notch then, or the
   * yes would be dropped without a word.
   */
  burning(): boolean {
    return this.fuses > 0 && !this.stopped;
  }

  /**
   * A panel under a title. Comes back with the next thing done with it: its
   * action, one of its buttons or rows, or no when it was closed.
   */
  sheet(parts: NotchPart[], blocks: NotchBlock[], extras: NotchLineExtras & { yes?: string } = {}): Promise<NotchAnswer> {
    const id = this.id();
    this.put({ id, kind: 'sheet', say: parts, blocks, ...extras });
    return this.answer(id, ['yes', 'no', 'button', 'go']);
  }

  /**
   * Work in `steps` steps, one every `per` ms. Comes back with how many were
   * done: all of them, or fewer if the person asked it to stop.
   */
  async work(parts: NotchPart[], steps: number, per: number, extras: NotchLineExtras & { canTalk?: boolean; from?: number } = {}): Promise<number> {
    const id = this.id();
    const { from = 0, ...rest } = extras;
    let stopAsked = false;
    this.answer(id, ['stop']).then(() => { stopAsked = true; }, () => {});
    this.put({ id, kind: 'work', say: parts, steps, done: from, ...rest });
    for (let done = from + 1; done <= steps; done++) {
      await this.wait(per);
      if (stopAsked) return done - 1;
      this.surface.update(id, { done });
    }
    await this.wait(Math.min(per, 300));
    return stopAsked ? steps - 1 : steps;
  }
}
