/**
 * What waits for the person, and whose turn it is on the notch.
 *
 * Everything real that wants the person's answer is an item here: an
 * approval, a promise about to be kept, a question, a failure to be told.
 * The inbox decides when each is on the notch. Its rules are the notch's
 * manners, and they are the same for every kind of item:
 *
 *   - One item per subject. A second about the same thing takes the first's
 *     place: it does not stand beside it.
 *   - The count is how many wait, not counting the one on the notch.
 *   - An item speaks up once, when it arrives, and only if the notch is free
 *     then. Otherwise it joins the count and says nothing. Two exceptions:
 *     one that arrived while no notch was up speaks when one comes up, and
 *     one that is urgent (a window to act in is already running) takes the
 *     notch from whatever has it.
 *   - A line that is turned down, or left alone until it folds, goes back to
 *     the count. Not now is never no.
 *   - Yes at rest starts a round: what waits is gone through one by one, a
 *     person first, then what runs on a clock, then the rest, each once. A
 *     round ends on the list of what still waits, or, when nothing does, on
 *     "That is everything." 
 *   - Before an item is shown it is asked whether it is still true. One that
 *     is not leaves the count without a word.
 *   - Something the person started and is waiting on (an instruction that is
 *     running) gets the notch back after an urgent thing took it.
 *
 * An item plays itself: it is a small script on a stage (./stage.ts), so what
 * a yes means stays with the thing that knows (an approval decides itself
 * through the product's own decision function, and so on). The inbox never
 * learns what any item is about.
 */
import type { NotchBlock, NotchPart } from './protocol.ts';
import type { NotchSaid } from './said.ts';
import { NotchStage, NotchStageEnded, realNotchClock } from './stage.ts';
import { NOTCH_NAME } from './name.ts';
import type { NotchClock } from './stage.ts';
import type { NotchSurface } from './surface.ts';

/** Who or what is waiting: this is the order of a round. */
export type NotchItemClass = 'person' | 'clock' | 'rest';

const RANK: Record<NotchItemClass, number> = { person: 0, clock: 1, rest: 2 };

/** What became of an item after it was on the notch. */
export type NotchItemEnd = 'settled' | 'waits';

export interface NotchItem {
  /** Names the item. Stable for as long as the thing it stands for exists. */
  id: string;
  /** What it is about. Only one item per subject waits. */
  subject: string;
  class: NotchItemClass;
  /** Speaks up when it arrives, if the notch is free. Without this it only joins the count. */
  speaks?: boolean;
  /**
   * It cannot wait for the notch to be free: a window to act in is already
   * running. It takes the place of whatever is on the notch, which goes back
   * to the count.
   */
  urgent?: boolean;
  /** Said once and then gone, whatever the person does: news, not a question. */
  once?: boolean;
  /**
   * It is owed its say: whenever it cannot speak at once it keeps its turn, and speaks the moment the notch
   * is free, also after another that was chosen to speak first. A lost fuse's line nobody saw (./lost.ts).
   */
  owed?: boolean;
  /**
   * The person started it (they asked, or are speaking): its first line can
   * be answered at once, with none of the moment a line that came by itself
   * is given.
   */
  asked?: boolean;
  /**
   * The hands are at work on the person's screen for this item right now (a
   * job that clicks, types or pastes). While they are, nothing that comes by
   * itself takes the notch, however urgent: it speaks when they are done.
   */
  hands?: () => boolean;
  /**
   * It is under way and the person is waiting on it: when something urgent
   * takes its place on the notch, it gets the notch back when that is over.
   */
  returns?: boolean;
  /** One line for the list of what waits. */
  title(): NotchPart[];
  /** Is it still true? Asked each time before it is shown. */
  check?(): boolean | Promise<boolean>;
  /**
   * Plays the item on the notch. `unasked` says it is speaking up by itself
   * and not in a round. Comes back `settled` when it no longer waits, `waits`
   * when it goes back to the count.
   */
  play(stage: NotchStage, how: { unasked: boolean }): Promise<NotchItemEnd>;
}

export interface NotchInboxOptions {
  clock?: NotchClock;
  log?: (line: string) => void;
  /** Something else has the notch for now (the demo). Nothing here shows or answers while it does. */
  busy?: () => boolean;
  /** What yes at rest opens when nothing waits. */
  home?: (stage: NotchStage) => Promise<void>;
  /**
   * Whether something may speak up by itself now (pass 8): the person's
   * hands are still, and it is not their quiet hours. Asked for a line that
   * nobody asked for and that has no window already running; what may not
   * speak joins the count, and speaks when `calmed` says the answer may have
   * changed. Without this, anything may speak whenever the notch is free.
   */
  maySpeak?: () => boolean;
  /**
   * Whether something still waits for the person outside the count: replies
   * that were seen and now wait in Home. Then a round does not end on "That
   * is everything.": it would not be true.
   */
  elsewhere?: () => boolean;
  now?: () => number;
}

interface Entry {
  item: NotchItem;
  /** Arrival order. Kept when an item is replaced by another on the same subject. */
  seq: number;
  /** It would have spoken up when it arrived, but no notch was up to speak on. */
  missed?: boolean;
}

interface Round {
  /** Ids already shown in this round: each item once. */
  seen: Set<string>;
  /** How many of them were really on the notch: one that was found gone when its turn came was not. */
  shown?: number;
}

interface Playing {
  /** Null for what is not an item: home, and the list of what waits. */
  entry: Entry | null;
  stage: NotchStage;
  /** What a script that is not an item was put on the notch as (`present`'s name). */
  name?: string;
  round: Round | null;
  /** What the script asked to have played when it has ended. */
  then?: Entry;
  /** The last word of a round ("That is everything."): a tap on it is a tap on the resting notch. */
  last?: boolean;
  /**
   * The others that had waited to speak when this one was chosen to. They
   * give up their turn only when this one has really spoken: if it turns out
   * to be gone, the next of them speaks in its place.
   */
  others?: Entry[];
}

/** How long "That is everything." stays, at the end of a round that left nothing waiting. */
export const NOTCH_ROUND_OVER_MS = 2400;

/** The button at the foot of the list of what waits that opens Home. */
export const NOTCH_HOME_BUTTON = 'home';

/** How long something that waits for the notch to be free is still wanted. */
export const NOTCH_AFTER_MS = 15_000;

export class NotchInbox {
  private entries: Entry[] = [];
  private seq = 0;
  private plays = 0;
  private playing: Playing | null = null;
  private shownCount = -1;
  private readonly holds = new Set<string>();
  /** The holds that keep back what comes by itself, and let through what the person started or is waiting on (a call). */
  private readonly soft = new Set<string>();
  private opener: (() => boolean) | null = null;
  /** How deep in something the person set off themselves (`own`). */
  private owning = 0;
  private readonly clock: NotchClock;
  private readonly log: (line: string) => void;
  private readonly now: () => number;
  /** What waits for the notch to be free (`after`). */
  private afterwards: { run: () => void; at: number }[] = [];
  /** The notch is being taken away (`stop`): nothing is shown or played any more. */
  private stopped = false;

  constructor(private readonly surface: NotchSurface, private readonly options: NotchInboxOptions = {}) {
    this.clock = options.clock ?? realNotchClock;
    this.log = options.log ?? ((line) => console.log(line));
    this.now = options.now ?? Date.now;
    surface.onAnswer((answer, from) => { this.playing?.stage.heard(answer, from); });
    surface.onOpen((_from, by) => { this.opened(by); });
    surface.onHello(() => { this.cameUp(); });
  }

  /**
   * Something new waits. An item on the same subject is replaced; if that one
   * was on the notch, the new one takes its turn there.
   */
  add(item: NotchItem): void {
    if (this.stopped) return;
    const at = this.entries.findIndex((entry) => entry.item.subject === item.subject || entry.item.id === item.id);
    let entry: Entry;
    let wasPlaying: Playing | null = null;
    if (at >= 0) {
      const old = this.entries[at]!;
      entry = { item, seq: old.seq };
      this.entries[at] = entry;
      // Whoever was going to hand the notch back to the old one hands it to this one.
      if (this.playing?.then === old) this.playing.then = entry;
      if (this.playing?.entry === old) wasPlaying = this.halt();
    } else {
      entry = { item, seq: ++this.seq };
      this.entries.push(entry);
    }
    if (wasPlaying) {
      this.start(entry, { unasked: wasPlaying.round === null }, wasPlaying.round);
      return;
    }
    // Whether this one may be shown now: no hold keeps it back, nothing else has the notch for itself, a page is up.
    const open = !this.heldBack(item) && !this.options.busy?.() && this.surface.listening() > 0;
    if (item.speaks && open && !this.playing && this.surface.current().line === null) {
      // Not while they are typing, and not in their quiet hours: it waits in the count for a still moment.
      if (!this.quietEnough(item)) { entry.missed = true; this.pushCount(); return; }
      // Nor while hands are still at work with nothing on the notch: a job that was stopped finishes the round in
      // hand, and its line may have left before the hands did (review of 7 December 2026, C14).
      if (!item.asked && this.handsAtWork(entry)) { entry.missed = true; this.pushCount(); return; }
      this.start(entry, { unasked: true }, null);
      return;
    }
    if (item.speaks && item.urgent && this.playing && open) {
      // A yes that is burning its fuse is not interrupted: the urgent thing
      // speaks the moment that is over.
      if (this.playing.stage.burning()) { entry.missed = true; this.pushCount(); return; }
      // Nor are hands that are at work on the person's screen, by anything that comes by itself. What stops
      // them is Esc on their own line, and Esc answers the line that is up: with a promise's fuse or an
      // approval over a job that was pasting, Esc cancelled the promise or denied the approval, and the hands
      // went on (the audit of 1 December 2026). What the person does themselves (the talk keys, a tap) still
      // takes the notch, and brings the job's line back after it.
      if (!item.asked && this.handsAtWork(entry)) { entry.missed = true; this.pushCount(); return; }
      const was = this.halt();
      this.start(entry, { unasked: true }, null);
      // The notch goes back to what was waited on: the thing just replaced if
      // it is such a thing, otherwise whatever that one was going to hand back to.
      const back = was?.entry?.item.returns ? was.entry : was?.then;
      if (back && back !== entry && this.entries.includes(back) && this.playing?.entry === entry) this.playing.then = back;
      return;
    }
    // No notch was up, or everything was held: it gets its say when that ends.
    if (item.speaks && (item.owed || this.surface.listening() === 0 || this.heldBack(item))) entry.missed = true;
    this.pushCount();
  }

  /**
   * A notch has come up, or a hold has ended. Of what arrived in the
   * meantime, one gets its say now: an urgent one first, then the oldest.
   * The others had the same chance and are in the count.
   */
  private cameUp(): void {
    this.shownCount = -1;
    if (!this.free()) { this.pushCount(); return; }
    const missed = this.entries.filter((entry) => entry.missed).sort((a, b) => Number(b.item.urgent ?? false) - Number(a.item.urgent ?? false) || a.seq - b.seq);
    // What may not speak yet keeps its turn for the next still moment. What nobody asked for waits until hands
    // that are still at work have stopped (review of 7 December 2026, C14).
    const may = missed.filter((entry) => this.quietEnough(entry.item) && (entry.item.asked === true || !this.handsAtWork(entry)));
    const first = may[0];
    if (first) {
      this.start(first, { unasked: true }, null);
      // The others had the same chance and stay in the count, once this one has spoken. If it is found gone
      // (a promise whose window has passed), the next of them speaks instead: before, nothing did.
      if (this.playing?.entry === first) this.playing.others = may.slice(1);
      return;
    }
    this.pushCount();
  }

  /** Whether hands are at work on the person's screen for an item other than `entry` (`NotchItem.hands`). */
  private handsAtWork(entry: Entry): boolean {
    return this.entries.some((other) => other !== entry && other.item.hands?.() === true);
  }

  /** Whether an item may speak up by itself now: one the person asked for, or with a window running, always may. */
  private quietEnough(item: NotchItem): boolean {
    return item.asked === true || item.urgent === true || this.options.maySpeak?.() !== false;
  }

  /**
   * The answer to "may something speak" may have changed: the person's hands
   * have gone still, or their quiet hours are over. What waited for that gets
   * its say, one thing, if the notch is free.
   */
  calmed(): void {
    if (this.free() && this.entries.some((entry) => entry.missed)) this.cameUp();
  }

  /**
   * The brain is going down, or the notch could not be made whole. What is on
   * the notch ends where it is, and its line leaves: a script in the middle of
   * a wait fails there (./stage.ts), so a yes whose window is still running
   * sends nothing. A fuse nobody saw burn out decides nothing. From here on
   * nothing is taken, shown or played. What waited is not lost by this: it
   * lives where it came from, and a brain that starts finds it again.
   */
  stop(): void {
    if (this.stopped) return;
    // Stopped first: what the halted script is told on its way down (a "stop" that never reached its line)
    // must not put anything on a notch that is being taken away.
    this.stopped = true;
    this.halt();
    this.afterwards = [];
  }

  /** What a tap on the resting notch does: for a line that offers to show what waits. */
  open(): void {
    this.opened();
  }

  /** Nothing forbids showing: no hold, nothing else has the notch, and a page is up. */
  private canShow(): boolean {
    return this.holds.size === 0 && !this.options.busy?.() && this.surface.listening() > 0;
  }

  /** The thing `id` stood for is over (decided elsewhere, gone, done). True if it was waiting. */
  remove(id: string): boolean {
    if (this.stopped) return false;
    const at = this.entries.findIndex((entry) => entry.item.id === id);
    if (at < 0) return false;
    const [entry] = this.entries.splice(at, 1);
    if (this.playing?.entry === entry) {
      // The line leaves by itself. In a round, the next one comes.
      const was = this.halt();
      if (was?.round && this.next(was.round)) return true;
      // It had taken the notch from something that was being waited on
      // (`returns`): that has the notch back now, as it would have had this
      // ended by itself. Without this, a thing that was interrupted by
      // talking would stay in the count when the talking came to nothing.
      const then = was?.then;
      if (then && this.entries.includes(then) && !this.heldBack(then.item)) {
        this.start(then, { unasked: false }, null);
        return true;
      }
    }
    this.pushCount();
    return true;
  }

  has(id: string): boolean {
    return this.entries.some((entry) => entry.item.id === id);
  }

  /** What waits, in the order a round would take it. Includes the one on the notch. */
  waiting(): NotchItem[] {
    return this.ordered().map((entry) => entry.item);
  }

  /** The number beside the eyes: what waits, not counting what is on the notch. */
  count(): number {
    const shown = this.playing?.entry;
    return this.entries.length - (shown && this.entries.includes(shown) ? 1 : 0);
  }

  /** The id of the item on the notch now, or null. */
  showing(): string | null {
    return this.playing?.entry?.item.id ?? null;
  }

  /**
   * Whose line is on the notch now: the item's id, or for a script that is not an item (`present`) the name it
   * was put on as. Null when nothing plays. For a bare "stop" (./said.ts): what it is said over.
   */
  onNotch(): { item: string } | { present: string } | null {
    const playing = this.playing;
    if (!playing) return null;
    if (playing.entry) return { item: playing.entry.item.id };
    return playing.name !== undefined ? { present: playing.name } : null;
  }

  /**
   * Keeps everything in the count for as long as `reason` holds: nothing
   * speaks up, and what is on the notch goes back to waiting. With `own`,
   * what the person asked for themselves is not kept back (`heldBack`).
   */
  hold(reason: string, how: { own?: boolean } = {}): void {
    this.holds.add(reason);
    if (how.own) this.soft.add(reason); else this.soft.delete(reason);
    // What the person started or waits on stays on the notch under a hold that lets their own things through.
    if (this.playing && !(this.playing.entry && !this.heldBack(this.playing.entry.item))) {
      this.halt();
      this.pushCount();
    }
  }

  /**
   * Whether a hold keeps an item back. Every hold keeps back what comes by
   * itself. One made with `own` lets through what the person started
   * themselves (`asked`) and what they are waiting on (`returns`): on a call
   * nothing comes up unasked, and what they say to the notch is still
   * taken, shown and answered.
   */
  private heldBack(item: NotchItem): boolean {
    if (this.holds.size === 0) return false;
    if (item.asked !== true && item.returns !== true) return true;
    for (const reason of this.holds) if (!this.soft.has(reason)) return true;
    return false;
  }

  release(reason: string): void {
    this.soft.delete(reason);
    if (!this.holds.delete(reason)) return;
    if (this.holds.size === 0) this.cameUp();
  }

  /**
   * While set, a yes or a click at rest goes to `opener` first. If it answers
   * true the inbox does nothing more with it. This is how "asleep" wakes.
   */
  setOpener(opener: (() => boolean) | null): void {
    this.opener = opener;
  }

  /** Takes an opener away again, if it is still the one that is set: somebody else's is left alone. */
  dropOpener(opener: () => boolean): void {
    if (this.opener === opener) this.opener = null;
  }

  /** Says the count again, whatever was said before. For after something else had the notch. */
  refresh(): void {
    this.shownCount = -1;
    this.pushCount();
  }

  /**
   * Does something the moment nothing is playing: now, or when what is
   * playing has ended. Words the notch acts on itself ("settings", "what can
   * you do", "day one") are said while the line that carries them still has
   * the notch, and what they open cannot take it from under that line: it
   * was refused, and nothing opened at all while the ledger said done. Not
   * kept for long: what is wanted now is not wanted a minute later.
   */
  after(run: () => void): void {
    if (!this.playing) { run(); return; }
    this.afterwards.push({ run, at: this.now() });
  }

  /**
   * Puts a script that is not an item on the notch, if the notch is free.
   * True if it started. Nothing is presented while everything is held (a
   * call, a stop): only the line that belongs to the hold itself (`held`).
   */
  present(name: string, script: (stage: NotchStage) => Promise<void>, how: { held?: boolean } = {}): boolean {
    if (this.stopped || this.playing || this.options.busy?.() || this.surface.current().line) return false;
    // Held: only the hold's own line, and, under a hold that lets the person's own things through, what they
    // themselves set off (`own`).
    if (this.holds.size > 0 && how.held !== true && !(this.owning > 0 && !this.hardHeld())) return false;
    this.run({ entry: null, stage: this.stage(name, false), round: null, name }, async (stage) => {
      await script(stage);
      return 'waits';
    });
    return true;
  }

  /**
   * The person answered an item's line by voice (./said.ts). The talk keys
   * took the notch for the listening, so the line had left it: the item is
   * brought back now, and when its script shows that line again it has its
   * answer at once. If the script shows another line, that line waits for
   * the person as ever. False when the item is gone or the notch is not
   * free: then nothing was done, and the item waits where it was.
   */
  replay(id: string, reads: string, answers: readonly NotchSaid[], taken?: (took: boolean) => void): boolean {
    const entry = this.entries.find((one) => one.item.id === id);
    if (this.stopped || !entry || this.playing || this.options.busy?.() || this.surface.listening() === 0) return false;
    // Under a hold that lets the person's own things through (a call that is not listened to), this is one of them.
    for (const reason of this.holds) if (!this.soft.has(reason)) return false;
    this.start(entry, { unasked: false }, null, { reads, answers, ...(taken ? { taken } : {}) });
    return true;
  }

  /**
   * Does something the person themselves set off: what they typed or said
   * that the notch acts on itself ("settings", "what can you do"), a tap on
   * the resting notch. What it puts on the notch (`present`) is theirs, and
   * is not kept back by a hold that keeps back only what comes by itself.
   */
  own<T>(run: () => T): T {
    this.owning++;
    try { return run(); } finally { this.owning--; }
  }

  /** Whether a hold is on that holds everything, the person's own things too (everything stopped). */
  private hardHeld(): boolean {
    for (const reason of this.holds) if (!this.soft.has(reason)) return true;
    return false;
  }

  private free(): boolean {
    return !this.playing && this.canShow() && this.surface.current().line === null;
  }

  private ordered(): Entry[] {
    return [...this.entries].sort((a, b) => RANK[a.item.class] - RANK[b.item.class] || a.seq - b.seq);
  }

  private stage(name: string, unasked: boolean): NotchStage {
    // The play number keeps the ids of one showing apart from those of the
    // next: an answer to the first must never be taken for one to the second.
    const safe = name.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80);
    return new NotchStage(this.surface, this.clock, `${safe}-${++this.plays}`, { prefix: 'item', unasked });
  }

  private start(entry: Entry, how: { unasked: boolean }, round: Round | null, said?: { reads: string; answers: readonly NotchSaid[]; taken?: (took: boolean) => void }): void {
    entry.missed = false;
    const stage = this.stage(entry.item.id, how.unasked && entry.item.asked !== true);
    if (said) stage.expectSaid(said.reads, said.answers, said.taken);
    this.run({ entry, stage, round }, async (stage) => {
      if (entry.item.check && !(await entry.item.check())) return 'gone';
      if (stage.ended()) throw new NotchStageEnded();
      return entry.item.play(stage, how);
    });
  }

  private run(playing: Playing, script: (stage: NotchStage) => Promise<NotchItemEnd | 'gone'>): void {
    if (this.stopped) return;
    this.playing = playing;
    this.pushCount();
    script(playing.stage).then(
      (end) => { this.finished(playing, end); },
      (error: unknown) => {
        // Cut short by something else taking the notch: it has not had its say.
        if (error instanceof NotchStageEnded) { this.finished(playing, 'cut'); return; }
        const what = playing.entry ? `"${playing.entry.item.id}"` : 'a notch script';
        this.log(`[notch] ${what} failed on the notch: ${error instanceof Error ? error.message : String(error)}`);
        this.finished(playing, 'waits');
      },
    );
  }

  /** `cut`: its stage was ended under it. Any other end is the script's own conclusion. */
  private finished(playing: Playing, end: NotchItemEnd | 'gone' | 'cut'): void {
    const entry = playing.entry;
    // What the script concluded holds, whoever has the notch by now: an item
    // that settled is out of the count, and news that was said is not said
    // again. Only one that was cut short keeps its place.
    const over = end === 'settled' || end === 'gone' || (end === 'waits' && entry?.item.once === true);
    if (entry && over) {
      const at = this.entries.indexOf(entry);
      if (at >= 0) this.entries.splice(at, 1);
    }
    // Halted, or replaced: whoever did that has already said what comes next.
    if (this.playing !== playing) {
      if (entry && over) this.pushCount();
      return;
    }
    this.playing = null;
    playing.stage.stop();
    // It was chosen to speak of several that waited. It spoke: the others stay in the count. It was gone:
    // they keep their turn, and the next of them speaks below.
    if (playing.others && end !== 'gone') for (const other of playing.others) if (!other.item.owed) other.missed = false;
    const then = playing.then;
    // What was asked for while this had the notch comes first: the person asked for it.
    const wanted = this.afterwards.splice(0).filter((one) => this.now() - one.at <= NOTCH_AFTER_MS);
    if (wanted.length > 0) {
      this.clear(playing.stage);
      for (const one of wanted) {
        try { one.run(); } catch (error) { this.log(`[notch] something that waited for the notch failed: ${error instanceof Error ? error.message : String(error)}`); }
      }
      if (this.playing) {
        // What this was going to hand the notch back to has it back after that.
        const taken: Playing = this.playing;
        if (then && !taken.then && taken.entry !== then && this.entries.includes(then)) taken.then = then;
        return;
      }
    }
    // What comes next takes the line's place directly. Going back to the eyes
    // in between would make the notch shrink and grow again for nothing.
    if (playing.round) {
      // What was really on the notch in this round: one that was found gone when its turn came was not.
      if (entry && end !== 'gone' && end !== 'cut') playing.round.shown = (playing.round.shown ?? 0) + 1;
      if (this.next(playing.round)) return;
      // The round went through what waited and nothing is left: the prototype's last word, "That is
      // everything." Not after a round that showed nothing or was cut short, and not when something else
      // is owed the notch.
      if (end !== 'cut' && entry && (playing.round.shown ?? 0) > 0 && this.entries.length === 0 && this.holds.size === 0 && !(then && this.entries.includes(then)) && !this.waitsElsewhere()) {
        this.run({ entry: null, stage: this.stage('round-over', false), round: null, last: true }, async (stage) => {
          await stage.say(['That is everything.'], NOTCH_ROUND_OVER_MS, { mood: 'happy' });
          return 'waits';
        });
        return;
      }
    }
    if (then && this.entries.includes(then) && !this.heldBack(then.item)) {
      this.start(then, { unasked: false }, null);
      return;
    }
    // Nothing follows. Whatever line is still up is nobody's now: this one's own, or one an earlier item
    // left for its follower to replace when that follower turned out to be gone. Left there, it could not be
    // answered or closed, and nothing else could take the notch until the brain was started again.
    this.clearStale();
    // Something that could not speak while this was up (it arrived during a
    // fuse) speaks now.
    if (this.entries.some((waiting) => waiting.missed)) { this.cameUp(); return; }
    this.pushCount();
  }

  /** Whether something still waits outside the count. Not known is taken as yes: nothing is called everything on a guess. */
  private waitsElsewhere(): boolean {
    try { return this.options.elsewhere?.() ?? false; } catch { return true; }
  }

  /** Takes what is playing off the notch, now. Returns what it was. */
  private halt(): Playing | null {
    const playing = this.playing;
    if (!playing) return null;
    this.playing = null;
    playing.stage.cutOff();
    playing.stage.stop();
    this.clear(playing.stage);
    return playing;
  }

  /** Back to the eyes, whoever the line was: nothing is playing, so nothing owns it. Not while a demo has the notch. */
  private clearStale(): void {
    if (this.playing || this.options.busy?.()) return;
    if (this.surface.current().line) this.surface.rest();
  }

  /** Back to the eyes, if the line still on the notch is this stage's. */
  private clear(stage: NotchStage): void {
    const line = this.surface.current().line;
    if (line && stage.owns(line.id)) this.surface.rest();
  }

  private opened(by?: 'keys'): void {
    if (this.stopped || this.options.busy?.()) return;
    // A tap while the round's last word is still up is a tap on the resting notch: it does not have to be waited out.
    if (this.playing?.last) this.halt();
    if (this.playing) { this.playing.stage.wasOpened(); return; }
    if (this.surface.current().line) return;
    if (this.opener?.()) return;
    // A hold that keeps back only what comes by itself (a call) does not keep the person from their own
    // notch: a tap is theirs. The owner, 18 November 2026, on a call he had not had listened to: "I cannot
    // use Jarvis in anything else ... I can't access anything else." Everything stopped is another matter.
    if (this.hardHeld()) return;
    const home = this.options.home;
    // The yes keys at rest open Home, whatever waits: the field to type in is there, and Today, the settings
    // and the organisation. A click goes through what waits first, and the list its round ends on has the way
    // to Home at its foot. Until 2 December 2026 both began a round, and with anything waiting Home could not
    // be reached at all (the audit of 1 December 2026). As the prototype has it: its yes key with nothing
    // proposed opens up, and a click opens "Waiting for you", with "Open Jarvis" under the list.
    // A round begins: the yes is seen, as a yes on a line is.
    if ((by !== 'keys' || !home) && this.entries.length > 0 && this.next({ seen: new Set() })) { this.surface.act({ gesture: 'nodg', kick: 240 }); return; }
    if (home) this.own(() => { this.present('home', home); });
  }

  /** Shows what a round shows next. False when the round is over with nothing left to show. */
  private next(round: Round): boolean {
    // A round is the person's own asking: only a hold that holds everything keeps it back.
    if (this.hardHeld()) return false;
    const entry = this.ordered().find((candidate) => !round.seen.has(candidate.item.id));
    if (entry) {
      round.seen.add(entry.item.id);
      this.start(entry, { unasked: false }, round);
      return true;
    }
    if (this.entries.length === 0) return false;
    this.list();
    return true;
  }

  /** Where a round ends: what still waits, each a row that can be opened. */
  private list(): void {
    const entries = this.ordered();
    const home = this.options.home;
    const blocks: NotchBlock[] = entries.map((entry) => ({ kind: 'row', id: entry.item.id, say: entry.item.title(), go: true }));
    // The way to Home, at the foot of what waits (the prototype's "Open Jarvis").
    if (home) blocks.push({ kind: 'buttons', buttons: [{ id: NOTCH_HOME_BUTTON, label: `Open ${NOTCH_NAME}`, quiet: true }] });
    const n = entries.length;
    const playing: Playing = { entry: null, stage: this.stage('waiting', false), round: null };
    this.run(playing, async (stage) => {
      const answer = await stage.sheet([n === 1 ? '1 thing still waits' : `${n} things still wait`], blocks);
      // Opening a row plays that item, once this script has ended: only one
      // thing is on the notch at a time.
      if (answer.act === 'go') playing.then = this.entries.find((entry) => entry.item.id === answer.row);
      // Home, once this sheet has left the notch: only one thing is on it at a time.
      if (answer.act === 'button' && answer.button === NOTCH_HOME_BUTTON && home) this.afterwards.push({ run: () => { this.own(() => { this.present('home', home); }); }, at: this.now() });
      return 'waits';
    });
  }

  private pushCount(): void {
    if (this.stopped || this.options.busy?.()) return;
    const count = this.count();
    if (count === this.shownCount) return;
    this.shownCount = count;
    this.surface.setCount(count);
  }
}
