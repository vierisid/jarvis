/**
 * A lost fuse's "That did not go out." that no page was up to show (owner
 * decision B4 follow-up, 30 November 2026): kept, and said once when a page
 * comes up, with where the thing is as it is then.
 */
import { describe, expect, test } from 'bun:test';
import { notchSayLost, notchSayLostNow, playDecidable, type NotchDecidable } from './decide.ts';
import { NotchInbox, type NotchItem } from './inbox.ts';
import { NOTCH_LOST_ITEM, NOTCH_LOST_KEPT, NOTCH_LOST_KEPT_MS, attachNotchLostLines, notchLostKeeper } from './lost.ts';
import type { NotchLine, NotchPart, NotchToPage } from './protocol.ts';
import { NotchStage } from './stage.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface, type NotchSurfacePort } from './surface.ts';

const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const text = (say: NotchPart[]): string => say.map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('');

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
  let now = 0;
  let wall = 1_000_000;
  const clock = {
    setTimeout: (fn: () => void, ms: number) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimeout: (handle: unknown) => { const at = timers.indexOf(handle as { fn: () => void; at: number }); if (at >= 0) timers.splice(at, 1); },
  };
  const surface = new NotchSurface(port, () => {});
  const inbox = new NotchInbox(surface, { clock, log: () => {} });
  const keeper = options.keeper === false ? null : attachNotchLostLines(surface, inbox, notchSayLostNow, { now: () => wall });
  const say = (from: string, message: unknown): void => onEvent(from, { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  const line = (): NotchLine | null => surface.current().line;
  /** Every lost line any page was told, by desktop app: a line in a state or a patch that says it. */
  const toldLost = (to?: string): string[] => pushed
    .filter((p) => to === undefined || p.to === to)
    .flatMap((p) => ('line' in p.message && p.message.line && text(p.message.line.say).startsWith('That did not go out.') ? [text(p.message.line.say)] : []));
  const h = {
    surface, inbox, keeper, pushed, line, toldLost,
    hello: async (from: string): Promise<void> => { say(from, { type: 'hello', v: 2, page: `${from}-page` }); await settle(); },
    gone: (from: string): void => onGone(from),
    /** The page `from` says the line on the notch ran out. */
    done: async (from = 'pc'): Promise<void> => { const id = line()?.id; if (id) say(from, { type: 'answer', id, act: 'done' }); await settle(); },
    advance: async (ms: number): Promise<void> => {
      now += ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        next.fn();
        await settle();
      }
      await settle();
    },
    wallAdvance: (ms: number): void => { wall += ms; },
    /** An approval-like item: a yes, a fuse, and where it is when the fuse is lost, asked through `where`. */
    fuseItem(id: string, where: () => NotchPart[], extras: { src?: NotchLine['src']; who?: string } = {}): NotchItem {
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

describe('a lost line nobody was up to see is said when a page comes up', () => {
  test('lost with no page: nothing is put up then; the page that comes back is told it once, with where it is now', async () => {
    const h = harness();
    await h.hello('pc');
    let pending = true;
    await h.loseFuse(h.fuseItem('rm', () => (pending ? ['It still waits.'] : ['Already denied. Nothing was run.'])));
    expect(h.toldLost()).toEqual([]);
    expect(h.keeper!.kept()).toHaveLength(1);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(true);
    pending = true;
    await h.hello('pc');
    expect(h.toldLost('pc')).toEqual(['That did not go out. It still waits.']);
    expect(h.keeper!.kept()).toEqual([]);
    await h.done('pc');
    await h.advance(5000);
    // A second desktop, and the first come back again: neither is told it again.
    await h.hello('mac');
    h.gone('pc');
    await h.hello('pc');
    await h.advance(10_000);
    expect(h.toldLost()).toEqual(['That did not go out. It still waits.']);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('decided somewhere else while no page was up: the line says how it is when it is said', async () => {
    const h = harness();
    await h.hello('pc');
    let pending = true;
    await h.loseFuse(h.fuseItem('rm', () => (pending ? ['It still waits.'] : ['Already denied. Nothing was run.'])));
    pending = false;
    await h.hello('pc');
    expect(h.toldLost('pc')).toEqual(['That did not go out. Already denied. Nothing was run.']);
  });

  test('two desktops up when it comes back: said once, to both, as one line', async () => {
    const h = harness();
    await h.hello('pc');
    await h.loseFuse(h.fuseItem('rm', () => ['It still waits.']));
    await h.hello('pc');
    await h.hello('mac');
    await h.done('mac');
    await h.advance(10_000);
    // The pc was told it when it came up; the mac, coming up while it was on the notch, was told the same line.
    expect(h.toldLost('pc')).toEqual(['That did not go out. It still waits.']);
    expect(h.toldLost('mac')).toEqual(['That did not go out. It still waits.']);
    expect(h.keeper!.kept()).toEqual([]);
  });

  test('a page up that showed the line: as before, said then and nothing kept', async () => {
    const h = harness();
    await h.hello('pc');
    await h.hello('mac');
    // The pc goes away in the middle of the fuse; the mac is still up and shows the lost line.
    await h.loseFuse(h.fuseItem('rm', () => ['It still waits.']), 'pc');
    expect(h.toldLost('mac')).toEqual(['That did not go out. It still waits.']);
    await h.done('mac');
    expect(h.keeper!.kept()).toEqual([]);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('a page up that never said it showed the line: kept, in the count, and said when a page comes up again', async () => {
    const h = harness();
    await h.hello('pc');
    await h.hello('mac');
    await h.loseFuse(h.fuseItem('rm', () => ['It still waits.']), 'pc');
    // The mac is there, but says nothing of the line: its window was frozen, say.
    await h.advance(3200 + 1500);
    expect(h.keeper!.kept()).toHaveLength(1);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(true);
    h.gone('mac');
    await h.hello('mac');
    expect(h.toldLost('mac')).toEqual(['That did not go out. It still waits.', 'That did not go out. It still waits.']);
    expect(h.keeper!.kept()).toEqual([]);
  });

  test('several lost while away: said one after another, the oldest first, at most five, none older than a day', async () => {
    const h = harness();
    const keeper = h.keeper!;
    for (let i = 1; i <= NOTCH_LOST_KEPT + 2; i++) {
      keeper.keep([`Thing ${i} waits.`]);
      h.wallAdvance(1000);
    }
    expect(keeper.kept().map((line) => line.where)).toEqual([3, 4, 5, 6, 7].map((i) => [`Thing ${i} waits.`]));
    // The two oldest of those are past a day by the time a page comes.
    h.wallAdvance(NOTCH_LOST_KEPT_MS - 4000);
    expect(keeper.kept()).toHaveLength(3);
    await h.hello('pc');
    for (let i = 0; i < 3; i++) { await h.done('pc'); await h.advance(10); }
    expect(h.toldLost('pc')).toEqual([5, 6, 7].map((i) => `That did not go out. Thing ${i} waits.`));
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('all of them past a day: nothing is said, and they leave the count', async () => {
    const h = harness();
    h.keeper!.keep(['It still waits.']);
    h.wallAdvance(NOTCH_LOST_KEPT_MS);
    await h.hello('pc');
    await h.advance(10_000);
    expect(h.toldLost()).toEqual([]);
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });

  test('without a keeper (no real notch made, as with the switch off), the line is said as before and nothing is kept', async () => {
    const h = harness({ keeper: false });
    expect(notchLostKeeper(h.surface)).toBeNull();
    const stage = new NotchStage(h.surface, { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) }, 'x');
    const said = notchSayLost(stage, ['It still waits.']);
    // No page up: put on the notch all the same, as before, and gone with its time.
    expect(text(h.line()!.say)).toBe('That did not go out. It still waits.');
    stage.stop();
    await said;
    expect(h.inbox.has(NOTCH_LOST_ITEM)).toBe(false);
  });
});
