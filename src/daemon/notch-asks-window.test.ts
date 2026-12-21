/**
 * What the reading of a sentence is told of the window in front (owner decision B15) is read on the person's
 * machine, and never with screen reading switched off.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { setScreenCaptureEnabledSource } from '../actions/tools/desktop-guard.ts';
import { setSidecarManagerRef } from '../actions/tools/sidecar-route.ts';
import type { JarvisConfig } from '../config/types.ts';
import type { LLMManager } from '../llm/manager.ts';
import type { SidecarManager } from '../sidecar/manager.ts';
import { closeDb, getDb, initDatabase } from '../vault/schema.ts';
import { notchAskDeps } from './notch-asks.ts';

function machine() {
  const asked: { id: string; method: string }[] = [];
  const manager = {
    listSidecars: () => [{ id: 'pc', name: 'pc', connected: true, capabilities: ['desktop'] }],
    dispatchRPC: async (id: string, method: string) => { asked.push({ id, method }); return { window_title: 'Q3 - Excel', elements: [] }; },
  } as unknown as SidecarManager;
  setSidecarManagerRef(manager);
  const deps = notchAskDeps({ db: getDb(), sidecars: { onEvent() {} } as never, config: () => ({}) as JarvisConfig, llm: () => ({}) as LLMManager, transport: () => null });
  return { deps, asked };
}

beforeEach(() => { initDatabase(':memory:', { quiet: true }); });
afterEach(() => { setScreenCaptureEnabledSource(null); setSidecarManagerRef(null as unknown as SidecarManager); closeDb(); });

describe('the window in front, for the reading of a sentence', () => {
  test('with screen reading on it is read on the person\'s machine', async () => {
    setScreenCaptureEnabledSource(() => true);
    const m = machine();
    expect(await m.deps.window!()).toEqual({ window_title: 'Q3 - Excel', elements: [] });
    expect(m.asked).toEqual([{ id: 'pc', method: 'notch.window' }]);
  });

  test('with screen reading off nothing is read, and the machine is not asked', async () => {
    setScreenCaptureEnabledSource(() => false);
    const m = machine();
    expect(await m.deps.window!()).toBeNull();
    expect(m.asked).toEqual([]);
  });
});
