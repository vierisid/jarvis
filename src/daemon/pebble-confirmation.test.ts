/**
 * #964: a fast-path confirmation for a turn that was cancelled must leave the
 * pebble to whoever cancelled it. It used to set `speaking` before looking at
 * the flag and then return without going back to idle, so a reply arriving
 * after a dismissal stranded the pebble in `speaking` with a stale bubble.
 */

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { confirmationHoldMs, makeSpeakConfirmation, type SpeakConfirmationDeps } from './pebble-confirmation.ts';

type Event = string;

function harness() {
  const events: Event[] = [];
  const ctrl = { cancelled: false };
  // Hooks a test can use to cancel the turn at a precise await.
  const at: { hold?: () => void; speaking?: () => void } = {};
  const deps: SpeakConfirmationDeps = {
    setState: async (_id, state, text) => {
      events.push(`state:${state}${text ? `:${text}` : ''}`);
      if (state === 'speaking') at.speaking?.();
    },
    heartbeat: (text) => { events.push(`heartbeat:${text}`); },
    hold: async (ms) => { events.push(`hold:${ms}`); at.hold?.(); },
  };
  return { events, ctrl, at, speak: makeSpeakConfirmation(deps) };
}

describe('speakConfirmation', () => {
  test('an uncancelled confirmation shows, holds and returns to idle, and nothing is spoken', async () => {
    const { events, ctrl, speak } = harness();
    await speak('s1', 'Done.', ctrl);
    expect(events).toEqual(['state:speaking:Done.', 'heartbeat:Done.', `hold:${confirmationHoldMs('Done.')}`, 'state:idle']);
  });

  test('a turn cancelled before the confirmation touches nothing', async () => {
    const { events, ctrl, speak } = harness();
    ctrl.cancelled = true;
    await speak('s1', 'Hid the amber background agent.', ctrl);
    // The bug: ['state:speaking:Hid the amber...', 'heartbeat:...'] and no
    // idle, so the pebble stayed in speaking over the canceller's idle.
    expect(events).toEqual([]);
  });

  test('cancelled while speaking was being set: no heartbeat goes out', async () => {
    const { events, ctrl, at, speak } = harness();
    at.speaking = () => { ctrl.cancelled = true; };
    await speak('s1', 'Done.', ctrl);
    expect(events).toEqual(['state:speaking:Done.']);
  });

  test('cancelled during the hold: no idle over the canceller\'s state', async () => {
    const { events, ctrl, at, speak } = harness();
    at.hold = () => { ctrl.cancelled = true; };
    await speak('s1', 'Done.', ctrl);
    expect(events.at(-1)).toMatch(/^hold:/);
  });

  // #1157: the heartbeat:false option had no caller and is gone; what a turn
  // showed is reported so the fast-path turn can be remembered.
  test('what was shown is reported for the turn, and nothing for a turn cancelled first', async () => {
    const heard: Array<[object, string]> = [];
    const make = (ctrl: { cancelled: boolean }) => makeSpeakConfirmation({ setState: async () => {}, heartbeat: () => {},
      hold: async () => {}, spoken: (turn, text) => { heard.push([turn, text]); } })('s1', 'Opening Settings.', ctrl);
    const shown = { cancelled: false }, dismissed = { cancelled: true };
    await make(shown); await make(dismissed);
    expect(heard).toEqual([[shown, 'Opening Settings.']]);
  });
});

describe('the daemon shows every fast-path confirmation through it', () => {
  const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');

  test('speakConfirmation is the shared helper, not an inline copy', () => {
    expect(src).toContain('const speakConfirmation = makeSpeakConfirmation({');
  });

  test('no other fast path sets speaking after synthesizing a confirmation', () => {
    // The room open/close fast path had its own copy with the same bug.
    expect(src).not.toContain("await setState(sidecarId, 'speaking', confirm);");
    // It now lives in pebble-room-panel.ts (#1026), which speaks only through
    // the helper it is handed, and the daemon hands it this one.
    const roomPanel = readFileSync(new URL('./pebble-room-panel.ts', import.meta.url), 'utf8');
    expect(roomPanel).not.toContain("'speaking'");
    expect(roomPanel).not.toContain('synthesize');
    expect(roomPanel).toContain('await deps.speak(sidecarId, roomPanelReply(intent, outcome), ctrl);');
    expect(src).toContain('speak: speakConfirmation,');
    expect(src).toContain('await runRoomPanelIntent(roomPanelDeps, sidecarId,');
    // Nothing on the pebble is spoken: no synthesis is left in the daemon.
    expect(src.match(/\.synthesize\(/g)).toBeNull();
  });
});
