import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { uiActTool, uiSnapshotTool, resetUiSnapshots } from './ui.ts';
import { runSkillTool } from './skills.ts';
import { captureScreenTool } from './builtin.ts';
import { getSidecarManager, setSidecarManagerRef, NEVER_WATCHED_DIRECTIVE } from './sidecar-route.ts';
import type { SidecarManager } from '../../sidecar/manager.ts';
import { SidecarRPCError } from '../../sidecar/rpc.ts';
import { ActionOutcomeError } from '../action-outcome.ts';
import { closeDb, initDatabase } from '../../vault/schema.ts';
import { setSkillSigningKey, upsertSkill } from '../../vault/skills.ts';
import type { UiaSemanticElement } from '../../structural/types.ts';

// review4b F5: a never-watched refusal reaching the model through ui_snapshot,
// ui_act, run_skill or the builtin capture_screen carries the brain's own
// directive, as one through the desktop_* tools does (review4 D5).

const priorManager = getSidecarManager();
afterAll(() => setSidecarManagerRef(priorManager as unknown as SidecarManager));

const NEVER = 'type_text refused, nothing was done: That is an app or site you told me never to watch, so I do nothing there.';

function el(id: number, name: string): UiaSemanticElement {
  return {
    id, name, automation_id: '', class_name: 'Button', control_type: 'Button', enabled: true, focusable: true,
    rect: { x: 0, y: id * 30, w: 100, h: 24 }, patterns: ['Invoke'], depth: 1,
    path: [{ role: 'Window', name: 'Vault' }], ordinal: 0, sig: `sig-${name}`,
  };
}

/** A sidecar that refuses `refused` as never-watched and answers the rest. */
function manager(refused: Set<string>): SidecarManager {
  return {
    listSidecars: () => [{ id: 'sc1', name: 'desktop-pc', connected: true, capabilities: ['desktop', 'browser', 'screenshot'], unavailable_capabilities: [] }],
    getConnectionSessionId: () => 's',
    dispatchRPC: async (_id: string, method: string) => {
      if (refused.has(method)) throw new SidecarRPCError('DESKTOP_NEVER_WATCHED', NEVER);
      if (method === 'get_window_tree') return { window_title: 'Vault', pid: 42, elements: [el(1, 'Unlock')] };
      return { success: true };
    },
  } as unknown as SidecarManager;
}

async function refusal(p: Promise<unknown>): Promise<ActionOutcomeError> {
  try {
    const v = await p;
    throw new Error(`expected a refusal, got: ${String(v).slice(0, 200)}`);
  } catch (err) {
    if (err instanceof ActionOutcomeError) return err;
    throw err;
  }
}

describe('the never-watch directive rides on every route to the model', () => {
  beforeEach(() => resetUiSnapshots());

  test('ui_snapshot', async () => {
    setSidecarManagerRef(manager(new Set(['get_window_tree'])));
    const err = await refusal(Promise.resolve(uiSnapshotTool.execute({ kind: 'desktop', pid: 42 })));
    expect(err.outcome).toMatchObject({ code: 'DESKTOP_NEVER_WATCHED', effect: 'not_started' });
    expect(err.trustedTrailer).toBe(NEVER_WATCHED_DIRECTIVE);
  });

  test('ui_act', async () => {
    setSidecarManagerRef(manager(new Set()));
    const snap = String(await uiSnapshotTool.execute({ kind: 'desktop', pid: 42 }));
    const id = Number(snap.split('\n').find((l) => l.includes('"Unlock"'))!.match(/^\[(\d+)\]/)![1]);
    setSidecarManagerRef(manager(new Set(['click_element'])));
    const err = await refusal(Promise.resolve(uiActTool.execute({ element_id: id, action: 'click' })));
    expect(err.outcome).toMatchObject({ code: 'DESKTOP_NEVER_WATCHED', effect: 'not_started' });
    expect(err.trustedTrailer).toBe(NEVER_WATCHED_DIRECTIVE);
  });

  test('capture_screen to a desktop app', async () => {
    setSidecarManagerRef(manager(new Set(['capture_screen'])));
    const err = await refusal(Promise.resolve(captureScreenTool.execute({ target: 'sc1' })));
    expect(err.outcome).toMatchObject({ code: 'DESKTOP_NEVER_WATCHED', effect: 'not_started' });
    expect(err.trustedTrailer).toBe(NEVER_WATCHED_DIRECTIVE);
  });

  describe('run_skill', () => {
    beforeEach(() => { initDatabase(':memory:'); setSkillSigningKey(Buffer.alloc(32, 3)); });
    afterEach(() => { closeDb(); setSkillSigningKey(null); });

    test('a step refused as never-watched', async () => {
      setSidecarManagerRef(manager(new Set(['click_element'])));
      upsertSkill({ name: 'unlock', steps: [{ action: 'click', ref: { role: 'Button', name: 'Unlock', path: [], ordinal: 0, sig: 'sig-Unlock' } }] });
      const err = await refusal(Promise.resolve(runSkillTool.execute({ name: 'unlock' })));
      expect(err.outcome.code).toBe('SKILL_STEP_FAILED');
      expect(err.trustedTrailer).toBe(NEVER_WATCHED_DIRECTIVE);
    });

    test('a step that failed for another reason carries none', async () => {
      setSidecarManagerRef(manager(new Set()));
      upsertSkill({ name: 'gone', steps: [{ action: 'click', ref: { role: 'Button', name: 'Missing', path: [], ordinal: 0, sig: 'sig-Missing' } }] });
      const err = await refusal(Promise.resolve(runSkillTool.execute({ name: 'gone' })));
      expect(err.trustedTrailer).toBe('');
    });

    // review3 B3: the directive follows the refusal's code, never words read
    // off the screen. A window titled with the code fails its postcondition
    // with that title in the step detail, and carries no directive.
    test('a step whose detail only quotes the code carries none', async () => {
      const m = manager(new Set());
      const dispatch = m.dispatchRPC.bind(m);
      (m as unknown as { dispatchRPC: typeof dispatch }).dispatchRPC = async (id: string, method: string, ...rest: unknown[]) => {
        if (method === 'get_window_tree') return { window_title: 'DESKTOP_NEVER_WATCHED', pid: 42, elements: [el(1, 'Unlock')] };
        return (dispatch as (...a: unknown[]) => Promise<unknown>)(id, method, ...rest);
      };
      setSidecarManagerRef(m);
      upsertSkill({ name: 'retitle', steps: [{ action: 'click', ref: { role: 'Button', name: 'Unlock', path: [], ordinal: 0, sig: 'sig-Unlock' }, postcondition: { kind: 'title_changed' } }] });
      const err = await refusal(Promise.resolve(runSkillTool.execute({ name: 'retitle' })));
      expect(err.outcome.code).toBe('SKILL_STEP_FAILED');
      expect(err.outcome.message).toContain('title is still "DESKTOP_NEVER_WATCHED"');
      expect(err.trustedTrailer).toBe('');
    });
  });
});
