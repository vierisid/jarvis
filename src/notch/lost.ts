/**
 * The "That did not go out." line that no page was there to show (owner
 * decision B4 follow-up, 30 November 2026).
 *
 * A fuse counts lost when no page said it ran out or took it back, which most
 * often means the notch went away. The line that says so (./decide.ts
 * `notchSayLost`) was put on the notch for a few seconds, and so was seen by
 * nobody. Now, when no page is up to show it, or no page said it had shown it
 * (it was cut short too), it is kept here and said when the notch is next
 * free with a page up: one inbox item that is owed its say (./inbox.ts
 * `owed`), so another that speaks first on a hello does not take its turn.
 *
 *   - Kept in memory only: a brain started again has none.
 *   - At most NOTCH_LOST_KEPT, the oldest dropped; one older than
 *     NOTCH_LOST_KEPT_MS is dropped unsaid, and the item leaves the count
 *     when the last one goes.
 *   - Said one after another, the oldest first, each as its own line, named
 *     ("Earlier: Sending Marco the first mail. That did not go out."): said
 *     later, "that" alone would say nothing.
 *   - A line a page said it showed is not said again. One that no page said
 *     it showed (the page went away again, something else took the notch) is
 *     put back first in the list: said twice rather than never.
 *   - Where the thing is ("It still waits.", "Already denied. Nothing was
 *     run.") is asked again when the line is said, with `late` true: it may
 *     have been decided somewhere else meanwhile, and a feature that cannot
 *     tell any more says nothing of where it is.
 */
import type { NotchInbox, NotchItem } from './inbox.ts';
import type { NotchPart } from './protocol.ts';
import { NotchStageEnded, realNotchClock, type NotchClock, type NotchLineExtras, type NotchStage } from './stage.ts';
import type { NotchSurface } from './surface.ts';

/** The most lost lines kept for a page that is not up. */
export const NOTCH_LOST_KEPT = 5;
/** How long a kept lost line is still worth saying. */
export const NOTCH_LOST_KEPT_MS = 24 * 60 * 60 * 1000;
/** The inbox item that says the kept lines. */
export const NOTCH_LOST_ITEM = 'notch:lost-lines';

/**
 * Where the thing is: given as it was, or asked when the line is said. `late`: asked for a kept line, said
 * after the moment the fuse was lost. Only what is still true then is said.
 */
export type NotchLostWhere = NotchPart[] | ((late: boolean) => NotchPart[]);

export interface NotchLostLine {
  where: NotchLostWhere;
  extras: Pick<NotchLineExtras, 'src' | 'who'>;
  /** What did not go out, as the fuse said it, without its dots. Empty: not known. */
  named: NotchPart[];
  at: number;
}

/** Says one lost line on a stage, named when `named` is given. Comes back true when a page said it had shown it. */
export type NotchLostSay = (stage: NotchStage, where: NotchPart[], extras: Pick<NotchLineExtras, 'src' | 'who'>, named?: NotchPart[]) => Promise<boolean>;

export interface NotchLostKeeper {
  /** Keeps a lost line for the next page that comes up. */
  keep(where: NotchLostWhere, extras?: Pick<NotchLineExtras, 'src' | 'who'>, named?: NotchPart[]): void;
  /** What is kept now, the oldest first, past those too old. */
  kept(): readonly NotchLostLine[];
}

const keepers = new WeakMap<NotchSurface, NotchLostKeeper>();

/** The keeper of the lost lines of the notch `surface`, or null when nothing keeps them (a test, a demo surface). */
export function notchLostKeeper(surface: NotchSurface | undefined): NotchLostKeeper | null {
  return surface ? keepers.get(surface) ?? null : null;
}

/** Where the thing is now. One that cannot be told says nothing more. */
export function notchLostWhere(where: NotchLostWhere, late: boolean): NotchPart[] {
  try { return typeof where === 'function' ? where(late) : where; } catch { return []; }
}

/** A fuse's words as the name of what did not go out: "Sending to Marco…" is "Sending to Marco". */
export function notchLostNamed(say: readonly NotchPart[]): NotchPart[] {
  const parts = structuredClone([...say]);
  const last = parts.at(-1);
  if (typeof last === 'string') {
    const cut = last.replace(/(…|\.\.\.)\s*$/u, '').trimEnd();
    if (cut) parts[parts.length - 1] = cut; else parts.pop();
  }
  return parts;
}

/**
 * Keeps the lost lines of the notch on `surface` that no page showed, and has
 * `inbox` say them. `say` is ./decide.ts's own line.
 */
export function attachNotchLostLines(
  surface: NotchSurface, inbox: NotchInbox, say: NotchLostSay, options: { now?: () => number; clock?: NotchClock } = {},
): NotchLostKeeper {
  const now = options.now ?? Date.now;
  const clock = options.clock ?? realNotchClock;
  let lines: NotchLostLine[] = [];
  let expiry: unknown = null;

  const fresh = (): NotchLostLine[] => {
    const at = now();
    lines = lines.filter((line) => at - line.at < NOTCH_LOST_KEPT_MS);
    return lines;
  };

  /** When the oldest is too old, it goes; with none left, the item leaves the count. */
  const arm = (): void => {
    if (expiry !== null) clock.clearTimeout(expiry);
    expiry = null;
    const oldest = fresh()[0];
    if (!oldest) {
      if (inbox.showing() !== NOTCH_LOST_ITEM) inbox.remove(NOTCH_LOST_ITEM);
      return;
    }
    expiry = clock.setTimeout(() => { expiry = null; arm(); }, Math.max(0, oldest.at + NOTCH_LOST_KEPT_MS - now()));
    (expiry as { unref?: () => void } | null)?.unref?.();
  };

  const item = (): NotchItem => ({
    id: NOTCH_LOST_ITEM, subject: NOTCH_LOST_ITEM, class: 'rest', speaks: true, owed: true,
    title: () => {
      const n = fresh().length;
      return n > 1 ? [`${n} things did not go out.`] : ['That did not go out.'];
    },
    check: () => fresh().length > 0,
    play: async (stage) => {
      for (;;) {
        const line = fresh().shift();
        if (!line) { arm(); return 'settled'; }
        let shown = false;
        try {
          shown = await say(stage, notchLostWhere(line.where, true), line.extras, line.named);
        } catch (error) {
          // Cut short: something else took the notch. It is said again when the notch is free.
          if (error instanceof NotchStageEnded) {
            lines.unshift(line);
            queueMicrotask(() => { if (lines.length > 0 && inbox.showing() !== NOTCH_LOST_ITEM) inbox.add(item()); });
          }
          throw error;
        }
        // No page said it showed it: it went away again. First in the list for the next page.
        if (!shown) { lines.unshift(line); return 'waits'; }
      }
    },
  });

  /** Puts the item in the inbox (in place of one that waits). Not while it is being said: that says the newest too. */
  const owe = (): void => {
    if (inbox.showing() !== NOTCH_LOST_ITEM) inbox.add(item());
  };

  const keeper: NotchLostKeeper = {
    keep(where, extras = {}, named = []) {
      lines = [...fresh(), {
        where, named: notchLostNamed(named),
        extras: { ...(extras.src ? { src: extras.src } : {}), ...(extras.who ? { who: extras.who } : {}) }, at: now(),
      }];
      if (lines.length > NOTCH_LOST_KEPT) lines = lines.slice(lines.length - NOTCH_LOST_KEPT);
      arm();
      owe();
    },
    kept: () => fresh(),
  };
  // A page that comes up while they still wait: what went away again in the middle of being said is owed again.
  surface.onHello(() => { if (fresh().length > 0 && inbox.has(NOTCH_LOST_ITEM)) owe(); });
  keepers.set(surface, keeper);
  return keeper;
}
