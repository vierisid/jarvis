/**
 * #975: the pebble's room panels open from keys someone else supplied, the
 * body of POST /api/palette/pick. The room table is a plain object, so a
 * lookup by key also found what every object inherits: "constructor" opened a
 * broken #/_panel_constructor panel.
 */

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { isGonePanelError, makePalettePick, type PebblePanelEntry } from './pebble-nav-tool.ts';
import { PEBBLE_ROOMS } from './pebble-intents.ts';

/** Every key a plain object answers to without holding it. */
const INHERITED = Object.getOwnPropertyNames(Object.prototype);

function harness() {
  const rpcs: { method: string; params: Record<string, unknown> }[] = [];
  const tracked: PebblePanelEntry[] = [];
  const deps = {
    dispatchRPC: async (_sidecarId: string, method: string, params: Record<string, unknown>) => {
      rpcs.push({ method, params });
      return method === 'panel.spawn' ? { id: `panel-${rpcs.length}` } : {};
    },
    dashboardURL: (key: string) => `http://dash/#/_panel_${key}`,
    boundsForRoom: (_key: string, w: number, h: number) => ({ x: -1, y: -1, w, h }),
    trackPanel: (_sidecarId: string, entry: PebblePanelEntry) => { tracked.push(entry); },
  };
  const closed: string[] = [];
  const pick = makePalettePick({
    ...deps,
    pickSidecar: () => 's1',
    closePalette: async (sid) => { closed.push(sid); },
  });
  return { pick, rpcs, tracked, closed };
}

describe('palette room pick', () => {
  test.each(INHERITED)('"%s" is not a room: the palette stays and no panel opens', async (key) => {
    const h = harness();
    await h.pick({ kind: 'room', key });
    expect(h.closed).toEqual([]);
    expect(h.rpcs).toEqual([]);
  });

  test('a key that is not a string is not a room, even one that reads as one', async () => {
    // POST /api/palette/pick only checks the key is truthy; ["settings"]
    // coerces to "settings" for Object.hasOwn, but was tracked as an array
    // that no later "close the settings window" could find.
    for (const key of [['settings'], { toString: () => 'settings' }, 7]) {
      const h = harness();
      await h.pick({ kind: 'room', key });
      expect([key, h.closed, h.rpcs]).toEqual([key, [], []]);
    }
  });

  test('a real room closes the palette and opens the room', async () => {
    const h = harness();
    await h.pick({ kind: 'room', key: 'agent_strip' });
    expect(h.closed).toEqual(['s1']);
    expect(h.rpcs.map((r) => [r.method, r.params.title, r.params.always_on_top])).toEqual([['panel.spawn', 'Agent Strip', true]]);
    expect(h.tracked).toEqual([{ id: 'panel-1', key: 'agent_strip', title: 'Agent Strip' }]);
  });
});

describe('the daemon uses these', () => {
  // The behaviour above is only what runs if index.ts calls it rather than an
  // inline copy.
  const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');

  test('the palette pick goes through this module', () => {
    expect(src).toMatch(/setPaletteHandler\(\{\s*pick:\s*makePalettePick\(\{/);
  });
});

// #1157: a window the sidecar no longer has.
describe('a window that is gone (#1157)', () => {
  test('the gone-panel check matches the sidecar error texts in panels.go exactly', () => {
    const go = readFileSync(new URL('../../sidecar/panels.go', import.meta.url), 'utf8');
    const texts = [...go.matchAll(/var (?:ErrPanelUnknown|errPanelWindowClosed) = errors\.New\("([^"]+)"\)/g)].map(m => m[1]!);
    expect(texts).toEqual(['panel not found', 'window already closed']);
    for (const text of texts) expect(isGonePanelError(new Error(`HANDLER_ERROR: panel.set_window_state[p1]: ${text}`))).toBe(true);
    expect(isGonePanelError(new Error('HANDLER_ERROR: panel.spawn: panel already exists'))).toBe(false);
  });

  test('the dashboard window-action path drops a dead id with the same check', () => {
    // index.ts's window-action intent kept dead ids for focus/maximize/minimize/restore:
    // its /unknown panel/ never matched the sidecar's text.
    const index = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(index).not.toMatch(/\/unknown panel\/i\.test/);
    expect(index).toContain("const gone = isGonePanelError(err);\n            if (action === 'close' || gone) {");
    expect(index).toContain("gone ? `${target.title} isn't open any more.` : \"I couldn't do that with the window.\"");
  });
});
