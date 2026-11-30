/**
 * A lost fuse's "That did not go out." that no page was up to show (owner
 * decision B4 follow-up, 30 November 2026): kept, and said when the notch is
 * next free with a page up, named, with where the thing is as it is then.
 */
import { describe, expect, test } from 'bun:test';
import { notchSayLost, notchSayLostNow, playDecidable, type NotchDecidable } from './decide.ts';
import { NotchInbox, type NotchItem } from './inbox.ts';
import { NOTCH_LOST_ITEM, NOTCH_LOST_KEPT, NOTCH_LOST_KEPT_MS, attachNotchLostLines, notchLostKeeper, notchLostNamed } from './lost.ts';
import type { NotchLine, NotchPart, NotchToPage } from './protocol.ts';
import { NotchStage } from './stage.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface, type NotchSurfacePort } from './surface.ts';

const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const text = (say: NotchPart[]): string => say.map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('');
const LATE = 'Earlier: Allowing rm. That did not go out.';

/** One brain with an inbox and the keeper, and desktop apps that come and go. `keeper: false`: no keeper, as before. */
function harness(options: { keeper?: boolean } = {}) {
  const pushed: { to: string; message: NotchToPage }[] = [];
  let onEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
  let onGone: (sidecarId: string) => void = () => {};
  const port: NotchSurfacePort = {
    dispatchRPC(to, _method, params) { pushed.push({ to, message: (params as { message: NotchToPage }).message }); return Promise.resolve({ pushed: true }); },
    onEvent(listener) { onEvent = listener; },
    onSidecarDisconnected(listener) { onGone = listener; },
  };
  const timers: { fn: () => void; at: number }[] = [];
  let now = 1_000_000;
  const clock = {
    setTimeout: (fn: () => void, ms: number) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimeout: (handle: unknown) => { const at = timers.indexOf(handle as { fn: () => void; at: number }); if (at >= 0) timers.splice(at, 1); },
  };
  const surface = new NotchSurface(port, () => {});
  const inbox = new NotchInbox(surface, { clock, log: () => {}, now: () => now });
  const keeper = options.keeper === false ? null : attachNotchLostLines(surface, inbox, notchSayLostNow, { now: () => now, clock });
  const say = (from: string, message: unknown): void => onEvent(from, { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  const line = (): NotchLine | null => surface.current().line;
  /** Every lost line pushed (in a state or a patch), by desktop app. */
  const lostLines = (to?: string): NotchLine[] => pushed
    .filter((p) => to === undefined || p.to === to)
    .flatMap((p) => ('line' in p.message && p.message.line && text(p.message.line.say).includes('did not go out') ? [p.message.line] : []));
  const h = {
    surface, inbox, keeper, pushed, line, lostLines,
    toldLost: (to?: string): string[] => lostLines(to).map((one) => text(one.say)),
    hello: async (from: string): Promise<void> => { say(from, { type: 'hello', v: 2, page: `${from}-page` }); await settle(); },
    gone: (from: string): void => onGone(from),
    /** The page `from` says the line on the notch ran out. */
    done: async (from = 'pc'): Promise<void> => { const id = line()?.id; if (id) say(from, { type: 'answer', id, act: 'done' }); await settle(); },
    answer: async (from: string, act: string): Promise<void> => { say(from, { type: 'answer', id: line()!.id, act }); await settle(); },
    advance: async (ms: number): Promise<void> => {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        now = Math.max(now, next.at);
        next.fn();
        await settle();
      }
      now = end;
      await settle();
    },
    /** An approval-like item: a yes, a fuse, and where it is when the fuse is lost, asked through `where`. */
    fuseItem(id: string, where: (late: boolean) => NotchPart[], extras: { src?: NotchLine['src']; who?: string } = {}): NotchItem {
      return {
        id, subject: id, class: 'person', speaks: true,
        title: () => [`${id}?`],
        play: async (stage: NotchStage) => {
          const answer = await stage.offer([`${id}?`], 'allow');
          if (answer.act !== 'yes') return 'waits';
          const item: NotchDecidable<string, string> = {
            asked: { seen: 'line', how: 'key' },
            fuse: { say: [`Allowing ${id}...`], ms: 3000, extras },
            act: async () => ({ outcome: null, result: 'ran' }),
            entry: (outcome, asked) => ({ kind: 'approval', what: id, target: id, asked, outcome }),
            lost: where,
          };
          await playDecidable(stage, item);
          return 'waits';
        },
      };
    },
    /** Puts `item` up, says yes on `from`, and lets the desktop app go away while its fuse burns: the fuse is lost. */
    async loseFuse(item: NotchItem, from = 'pc'): Promise<void> {
      h.inbox.add(item);
      await settle();
      say(from, { type: 'answer', id: line()!.id, act: 'yes' });
      await settle();
      expect(line()?.kind).toBe('send');
      h.gone(from);
      await h.advance(3000 + 1500);
    },
  };
  return h;
}

const waits = (): NotchPart[] => ['It still waits.'];

describe('a lost line nobody was up to see is said when a page comes up', () => {
  test('lost with no page: nothing is put up then; the page that comes back is told it once, named, with where it is now', async () => {
    const h = harness();
    await h.hello('pc');
    await h.loseFuse(h.fuseItem('rm', waits));
    expect(h.toldLost()).toEqual([]);
    expect(h.keeper!.kept()).toHaveLength(1);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(true);
    await h.hello('pc');
    expect(h.toldLost('pc')).toEqual([`${LATE} It still waits.`]);
    await h.done('pc');
    await h.advance(5000);
    expect(h.keeper!.kept()).toEqual([]);
    // A second desktop, and the first come back again: neither is told it again.
    await h.hello('mac');
    h.gone('pc');
    await h.hello('pc');
    await h.advance(10_000);
    expect(h.toldLost()).toEqual([`${LATE} It still waits.`]);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('said later, where it is is asked again, as late: decided elsewhere meanwhile says so, and what cannot be told is left out', async () => {
    const h = harness();
    await h.hello('pc');
    let pending = true;
    const asked: boolean[] = [];
    await h.loseFuse(h.fuseItem('rm', (late) => { asked.push(late); return pending ? ['It still waits.'] : ['Already denied. Nothing was run.']; }));
    pending = false;
    await h.hello('pc');
    expect(asked).toEqual([true]);
    expect(h.toldLost('pc')).toEqual([`${LATE} Already denied. Nothing was run.`]);
    const g = harness();
    await g.hello('pc');
    await g.loseFuse(g.fuseItem('rm', (late) => (late ? [] : ['It still waits.'])));
    await g.hello('pc');
    expect(g.toldLost('pc')).toEqual([LATE]);
  });

  test('the name, the app and the person of the fuse travel with the kept line', async () => {
    const h = harness();
    await h.hello('pc');
    await h.loseFuse(h.fuseItem('rm', waits, { src: 'mail', who: 'Leo' }));
    expect(h.keeper!.kept()[0]).toMatchObject({ extras: { src: 'mail', who: 'Leo' }, named: ['Allowing rm'] });
    await h.hello('pc');
    expect(h.lostLines('pc')).toMatchObject([{ kind: 'say', src: 'mail', who: 'Leo', mood: 'careful' }]);
  });

  test('two desktops up when it comes back: said once, to both, as one line', async () => {
    const h = harness();
    await h.hello('pc');
    await h.loseFuse(h.fuseItem('rm', waits));
    await h.hello('pc');
    await h.hello('mac');
    await h.done('mac');
    await h.advance(10_000);
    expect(h.toldLost('pc')).toEqual([`${LATE} It still waits.`]);
    expect(h.toldLost('mac')).toEqual([`${LATE} It still waits.`]);
    expect(h.keeper!.kept()).toEqual([]);
  });

  test('a page up that showed the line: as before, said then, not named, and nothing kept', async () => {
    const h = harness();
    await h.hello('pc');
    await h.hello('mac');
    await h.loseFuse(h.fuseItem('rm', waits), 'pc');
    expect(h.toldLost('mac')).toEqual(['That did not go out. It still waits.']);
    await h.done('mac');
    expect(h.keeper!.kept()).toEqual([]);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('a page up that never said it showed the line: kept, said again when the notch is free, and again on the next hello until one shows it', async () => {
    const h = harness();
    await h.hello('pc');
    await h.hello('mac');
    await h.loseFuse(h.fuseItem('rm', waits), 'pc');
    // The mac is there, but says nothing of the line: its window was frozen, say.
    await h.advance(3200 + 1500);
    // Kept, and owed: said again as soon as the notch was free, to the same silent page.
    await h.advance(3200 + 1500);
    expect(h.toldLost('mac')).toEqual(['That did not go out. It still waits.', `${LATE} It still waits.`]);
    expect(h.keeper!.kept()).toHaveLength(1);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(true);
    h.gone('mac');
    await h.hello('mac');
    expect(h.toldLost('mac')).toHaveLength(3);
    await h.done('mac');
    expect(h.keeper!.kept()).toEqual([]);
  });

  test('a page that goes away while the kept line is up: put back first, and said to the next page (twice rather than never)', async () => {
    const h = harness();
    h.keeper!.keep(['One.'], {}, ['Sending A…']);
    h.keeper!.keep(['Two.'], {}, ['Sending B…']);
    await h.hello('pc');
    expect(h.toldLost('pc')).toEqual(['Earlier: Sending A. That did not go out. One.']);
    h.gone('pc');
    await h.advance(3200 + 1500);
    expect(h.keeper!.kept().map((one) => one.where)).toEqual([['One.'], ['Two.']]);
    await h.hello('pc');
    await h.done('pc');
    await h.done('pc');
    expect(h.toldLost('pc')).toEqual(['Earlier: Sending A. That did not go out. One.', 'Earlier: Sending A. That did not go out. One.', 'Earlier: Sending B. That did not go out. Two.']);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('another thing that waited speaks first on the hello: the lost line is said the moment it is done', async () => {
    const h = harness();
    h.keeper!.keep(['It still waits.'], {}, ['Sending A…']);
    // Older, and it too arrived with no page up.
    const other: NotchItem = { id: 'news', subject: 'news', class: 'rest', speaks: true, once: true, title: () => ['News'], play: async (stage) => { await stage.say(['News.'], 2000); return 'settled'; } };
    h.inbox.add(other);
    // The order of arrival puts the news after the lost line; put it first, as an older thing would be.
    h.inbox.remove(NOTCH_LOST_ITEM);
    h.inbox.add(other);
    h.keeper!.keep(['It still waits.'], {}, ['Sending B…']);
    await h.hello('pc');
    expect(text(h.line()!.say)).toBe('News.');
    await h.done('pc');
    expect(text(h.line()!.say)).toBe('Earlier: Sending A. That did not go out. It still waits.');
  });

  test('lost again while the kept lines are being said: the one up is not cut, and the new one follows', async () => {
    const h = harness();
    h.keeper!.keep(['One.'], {}, ['Sending A…']);
    await h.hello('pc');
    const up = h.line()!.id;
    h.keeper!.keep(['Two.'], {}, ['Sending B…']);
    await settle();
    expect(h.line()!.id).toBe(up);
    await h.done('pc');
    expect(text(h.line()!.say)).toBe('Earlier: Sending B. That did not go out. Two.');
    await h.done('pc');
    expect(h.keeper!.kept()).toEqual([]);
  });

  test('something urgent takes the notch from a kept line: it is put back and said when the urgent thing is done', async () => {
    const h = harness();
    h.keeper!.keep(['One.'], {}, ['Sending A…']);
    await h.hello('pc');
    h.inbox.add({ id: 'u', subject: 'u', class: 'person', speaks: true, urgent: true, title: () => ['U'], play: async (stage) => { await stage.say(['Urgent.'], 2000); return 'settled'; } });
    await settle();
    expect(text(h.line()!.say)).toBe('Urgent.');
    expect(h.keeper!.kept()).toHaveLength(1);
    await h.done('pc');
    expect(text(h.line()!.say)).toBe('Earlier: Sending A. That did not go out. One.');
  });

  test('the lost line cut short where it was first said (a page up, something urgent): kept, and said when the notch is free', async () => {
    const h = harness();
    await h.hello('pc');
    await h.hello('mac');
    await h.loseFuse(h.fuseItem('rm', waits), 'pc');
    expect(text(h.line()!.say)).toBe('That did not go out. It still waits.');
    h.inbox.add({ id: 'u', subject: 'u', class: 'person', speaks: true, urgent: true, title: () => ['U'], play: async (stage) => { await stage.say(['Urgent.'], 2000); return 'settled'; } });
    await settle();
    expect(h.keeper!.kept()).toHaveLength(1);
    await h.done('mac');
    expect(text(h.line()!.say)).toBe(`${LATE} It still waits.`);
  });

  test('several lost while away: said one after another, the oldest first, at most five, none older than a day', async () => {
    const h = harness();
    const keeper = h.keeper!;
    for (let i = 1; i <= NOTCH_LOST_KEPT + 2; i++) {
      keeper.keep([`Thing ${i} waits.`], {}, [`Sending ${i}…`]);
      await h.advance(1000);
    }
    expect(keeper.kept().map((line) => line.where)).toEqual([3, 4, 5, 6, 7].map((i) => [`Thing ${i} waits.`]));
    expect(text(h.inbox.waiting().find((one) => one.id === NOTCH_LOST_ITEM)!.title())).toBe('5 things did not go out.');
    // The two oldest of those are past a day by the time a page comes.
    await h.advance(NOTCH_LOST_KEPT_MS - 4000);
    expect(keeper.kept()).toHaveLength(3);
    await h.hello('pc');
    for (let i = 0; i < 3; i++) await h.done('pc');
    expect(h.toldLost('pc')).toEqual([5, 6, 7].map((i) => `Earlier: Sending ${i}. That did not go out. Thing ${i} waits.`));
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('one kept: titled as one; past a day it leaves the count by itself, with no page ever coming', async () => {
    const h = harness();
    h.keeper!.keep(['It still waits.']);
    expect(text(h.inbox.waiting().find((one) => one.id === NOTCH_LOST_ITEM)!.title())).toBe('That did not go out.');
    expect(h.inbox.count()).toBe(1);
    await h.advance(NOTCH_LOST_KEPT_MS - 1);
    expect(h.inbox.count()).toBe(1);
    await h.advance(1);
    expect(h.inbox.count()).toBe(0);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
    await h.hello('pc');
    await h.advance(10_000);
    expect(h.toldLost()).toEqual([]);
  });

  test('past a day and found so only when its turn comes: nothing is said', async () => {
    const h = harness();
    h.keeper!.keep(['It still waits.']);
    const check = h.inbox.waiting().find((one) => one.id === NOTCH_LOST_ITEM)!.check!;
    expect(check()).toBe(true);
    await h.advance(NOTCH_LOST_KEPT_MS);
    expect(check()).toBe(false);
  });

  test('a fuse\'s words make the name: the dots go, nothing else changes', () => {
    expect(notchLostNamed(['Sending ', { em: 'Marco' }, ' the first mail…'])).toEqual(['Sending ', { em: 'Marco' }, ' the first mail']);
    expect(notchLostNamed(['Allowing rm...'])).toEqual(['Allowing rm']);
    expect(notchLostNamed(['Offering ', { em: 'Ann' }, '…'])).toEqual(['Offering ', { em: 'Ann' }]);
  });

  test('the last kept line growing too old while it is being said does not take the item from under it', async () => {
    const h = harness();
    h.keeper!.keep(['One.'], {}, ['Sending A…']);
    await h.advance(NOTCH_LOST_KEPT_MS - 1000);
    await h.hello('pc');
    expect(text(h.line()!.say)).toBe('Earlier: Sending A. That did not go out. One.');
    // Its day runs out while it is up: the timer finds nothing left, and leaves the item that is being said alone.
    await h.advance(1000);
    expect(text(h.line()!.say)).toBe('Earlier: Sending A. That did not go out. One.');
    expect(h.inbox.showing()).toBe(NOTCH_LOST_ITEM);
    await h.done('pc');
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('a name that already ends its sentence gets no second full stop', async () => {
    const h = harness();
    h.keeper!.keep([], {}, ['Shall I send it?']);
    h.keeper!.keep([], {}, ['Sent to ', { em: 'Ann' }]);
    await h.hello('pc');
    await h.done('pc');
    expect(h.toldLost('pc')).toEqual(['Earlier: Shall I send it? That did not go out.', 'Earlier: Sent to Ann. That did not go out.']);
  });

  test('the title in a round: one line, or how many', () => {
    const h = harness();
    const title = (): string => text(h.inbox.waiting().find((one) => one.id === NOTCH_LOST_ITEM)!.title());
    h.keeper!.keep([]);
    expect(title()).toBe('That did not go out.');
    h.keeper!.keep([]);
    expect(title()).toBe('2 things did not go out.');
  });

  test('without a keeper (no real notch made, as with the switch off), the line is said as before and nothing is kept', async () => {
    const h = harness({ keeper: false });
    expect(notchLostKeeper(h.surface)).toBeNull();
    const stage = new NotchStage(h.surface, { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) }, 'x');
    const said = notchSayLost(stage, ['It still waits.'], {}, ['Sending A…']);
    // No page up: put on the notch all the same, as before, not named, and gone with its time.
    expect(text(h.line()!.say)).toBe('That did not go out. It still waits.');
    stage.stop();
    await said;
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });
});
