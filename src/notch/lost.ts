/**
 * The "That did not go out." line that no page was there to show (owner
 * decision B4 follow-up, 30 November 2026).
 *
 * A fuse counts lost when no page said it ran out or took it back, which most
 * often means the notch went away. The line that says so (./decide.ts
 * `notchSayLost`) was put on the notch for a few seconds, and so was seen by
 * nobody. Now, when no page is up to show it, or the page that was up never
 * said it had shown it, it is kept here and said when a page comes up: one
 * item in the inbox that speaks once, as news that arrived with no notch up
 * does (./inbox.ts), and is said in the next round if it did not get to speak.
 *
 *   - Kept in memory only: a brain started again has none.
 *   - At most NOTCH_LOST_KEPT, the oldest dropped; one older than
 *     NOTCH_LOST_KEPT_MS is dropped unsaid.
 *   - Said one after another, the oldest first, each as its own line, and
 *     each taken off the list as it is put on the notch: none is said twice,
 *     on one desktop or another, before or after a reconnect.
 *   - Where the thing is ("It still waits.", "Already denied. Nothing was
 *     run.") is asked again when the line is said, not when the fuse was lost:
 *     it may have been decided somewhere else meanwhile.
 */
import type { NotchInbox, NotchItem } from './inbox.ts';
import type { NotchPart } from './protocol.ts';
import type { NotchLineExtras, NotchStage } from './stage.ts';
import type { NotchSurface } from './surface.ts';

/** The most lost lines kept for a page that is not up. */
export const NOTCH_LOST_KEPT = 5;
/** How long a kept lost line is still worth saying. */
export const NOTCH_LOST_KEPT_MS = 24 * 60 * 60 * 1000;
/** The inbox item that says the kept lines. */
export const NOTCH_LOST_ITEM = 'notch:lost-lines';

/** Where the thing is: given as it was, or asked when the line is said. */
export type NotchLostWhere = NotchPart[] | (() => NotchPart[]);

export interface NotchLostLine {
  where: NotchLostWhere;
  extras: Pick<NotchLineExtras, 'src' | 'who'>;
  at: number;
}

/** Says one lost line on a stage. Comes back true when a page said it had shown it. */
export type NotchLostSay = (stage: NotchStage, where: NotchPart[], extras: Pick<NotchLineExtras, 'src' | 'who'>) => Promise<boolean>;

export interface NotchLostKeeper {
  /** Keeps a lost line for the next page that comes up. */
  keep(where: NotchLostWhere, extras?: Pick<NotchLineExtras, 'src' | 'who'>): void;
  /** What is kept now, the oldest first, past those too old. */
  kept(): readonly NotchLostLine[];
}

const keepers = new WeakMap<NotchSurface, NotchLostKeeper>();

/** The keeper of the lost lines of the notch `surface`, or null when nothing keeps them (a test, a demo surface). */
export function notchLostKeeper(surface: NotchSurface | undefined): NotchLostKeeper | null {
  return surface ? keepers.get(surface) ?? null : null;
}

/** Where the thing is now. One that cannot be told says nothing more. */
export function notchLostWhere(where: NotchLostWhere): NotchPart[] {
  try { return typeof where === 'function' ? where() : where; } catch { return []; }
}

/**
 * Keeps the lost lines of the notch on `surface` that no page showed, and has
 * `inbox` say them when a page comes up. `say` is ./decide.ts's own line.
 */
export function attachNotchLostLines(surface: NotchSurface, inbox: NotchInbox, say: NotchLostSay, options: { now?: () => number } = {}): NotchLostKeeper {
  const now = options.now ?? Date.now;
  let lines: NotchLostLine[] = [];

  const fresh = (): NotchLostLine[] => {
    const at = now();
    lines = lines.filter((line) => at - line.at < NOTCH_LOST_KEPT_MS);
    return lines;
  };

  const item = (): NotchItem => ({
    id: NOTCH_LOST_ITEM, subject: NOTCH_LOST_ITEM, class: 'rest', speaks: true, once: true,
    title: () => (fresh().length > 1 ? [`${lines.length} things did not go out.`] : ['That did not go out.']),
    check: () => fresh().length > 0,
    play: async (stage) => {
      for (;;) {
        const line = fresh().shift();
        if (!line) return 'settled';
        // Off the list as it is put on the notch: said once, whatever comes of it.
        lines = lines.filter((one) => one !== line);
        await say(stage, notchLostWhere(line.where), line.extras);
      }
    },
  });

  const keeper: NotchLostKeeper = {
    keep(where, extras = {}) {
      lines = [...fresh(), { where, extras: { ...(extras.src ? { src: extras.src } : {}), ...(extras.who ? { who: extras.who } : {}) }, at: now() }];
      if (lines.length > NOTCH_LOST_KEPT) lines = lines.slice(lines.length - NOTCH_LOST_KEPT);
      // One item for all of them, in its own place in the count. Put again (in place of the one that waits) so
      // that it speaks when a page comes up, or now if one is up and nothing has the notch. One that is being
      // said now says this one too, after the others.
      if (inbox.showing() !== NOTCH_LOST_ITEM) inbox.add(item());
    },
    kept: () => fresh(),
  };
  // A page that comes up while they still wait and the notch is free is told them now. One that came back with
  // nothing up already hears them from the inbox (it speaks then, as news missed with no notch up does); this
  // is for those that were kept while a page was up but never said it had shown the line: they wait in the
  // count, and are said here too.
  surface.onHello(() => {
    if (fresh().length > 0 && inbox.has(NOTCH_LOST_ITEM) && inbox.showing() === null && surface.current().line === null) inbox.add(item());
  });
  keepers.set(surface, keeper);
  return keeper;
}
