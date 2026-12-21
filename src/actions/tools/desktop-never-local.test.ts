import { afterEach, describe, expect, test } from 'bun:test';
import { hostname } from 'node:os';
import type { AppController, WindowInfo } from '../app-control/interface.ts';
import { getSidecarManager, setSidecarManagerRef, NEVER_WATCHED_DIRECTIVE } from './sidecar-route.ts';
import type { SidecarManager } from '../../sidecar/manager.ts';
import { ActionOutcomeError } from '../action-outcome.ts';
import {
  desktopListWindowsTool,
  desktopPressKeysTool,
  desktopTypeTool,
  desktopScreenshotTool,
  __setLocalDesktopControllerFactoryForTests,
  __setLocalPlatformForTests,
} from './desktop.ts';
import { captureScreenTool } from './builtin.ts';
import { __forgetNeverListsForTests, rememberNeverList } from '../../notch/never-list.ts';

// review4 D2, review4b F3/F4/F6: with no desktop app connected, the brain acts
// on its own machine through its local controller. The desktop app's "never
// watch" list is not asked there, so the brain keeps the list the desktop app
// on THIS machine last told it (notch.where) and refuses the same way: same
// code, same sentence, same directive. Where the app in front cannot be told
// it goes ahead, as the desktop app does.

const window: WindowInfo = { pid: 7, title: 'Vault', className: 'x', bounds: { x: 0, y: 0, width: 10, height: 10 }, focused: true };

function controller(front: { app: string; title: string } | null | 'throws', windows: WindowInfo[] = [window]) {
  const did: string[] = [];
  const c: AppController = {
    async getActiveWindow() { return window; },
    async getWindowTree() { return []; },
    async listWindows() { return windows; },
    async clickElement() { did.push('click'); },
    async typeText(text) { did.push(`type ${text}`); },
    async pressKeys(keys) { did.push(`keys ${keys.join('+')}`); },
    async captureScreen() { did.push('capture'); return Buffer.alloc(0); },
    async captureWindow() { return Buffer.alloc(0); },
    async focusWindow() {},
    async frontApp() {
      if (front === 'throws') throw new Error('System Events did not answer');
      return front;
    },
  };
  return { c, did };
}

/** Enrolled sidecars, none connected (so the tools run locally). */
function enrolled(...sidecars: Array<{ id: string; hostname: string }>): void {
  setSidecarManagerRef({
    listSidecars: () => sidecars.map((s) => ({ ...s, name: s.id, status: 'enrolled', connected: false, capabilities: [] })),
    getConnectionSessionId: () => 's',
  } as unknown as SidecarManager);
}

const HERE = hostname();

const original = getSidecarManager();
afterEach(() => {
  __setLocalDesktopControllerFactoryForTests(null);
  __setLocalPlatformForTests(null);
  __forgetNeverListsForTests();
  setSidecarManagerRef(original as SidecarManager);
});

async function refusal(run: () => Promise<unknown>): Promise<ActionOutcomeError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ActionOutcomeError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('the local desktop path refuses in a never-watched app (review4 D2)', () => {
  for (const platform of ['win32', 'darwin'] as const) {
    test(`${platform}: keys and words into a listed app are refused before anything is done`, async () => {
      enrolled({ id: 'sc-pc', hostname: HERE.toUpperCase() });
      __setLocalPlatformForTests(platform);
      rememberNeverList('sc-pc', ['keepass', 'site:bank.example']);
      const { c, did } = controller({ app: 'KeePass', title: 'Vault' });
      __setLocalDesktopControllerFactoryForTests(() => c);

      for (const run of [
        () => desktopTypeTool.execute({ text: 'hunter2' }),
        () => desktopPressKeysTool.execute({ keys: 'ctrl,v' }),
      ]) {
        const err = await refusal(run);
        expect(err.outcome).toMatchObject({ code: 'DESKTOP_NEVER_WATCHED', effect: 'not_started' });
        expect(err.message).toContain('That is an app or site you told me never to watch, so I do nothing there.');
        expect(err.trustedTrailer).toBe(NEVER_WATCHED_DIRECTIVE);
      }
      expect(did).toEqual([]);
    });
  }

  test('a picture of the screen is not taken while a listed app is in front (owner, D1), by either tool (F6)', async () => {
    enrolled({ id: 'sc-pc', hostname: HERE });
    __setLocalPlatformForTests('win32');
    rememberNeverList('sc-pc', ['keepass']);
    const { c, did } = controller({ app: 'KeePass', title: 'Vault' });
    __setLocalDesktopControllerFactoryForTests(() => c);
    for (const run of [() => desktopScreenshotTool.execute({}), () => captureScreenTool.execute({})]) {
      const err = await refusal(run);
      expect(err.outcome).toMatchObject({ code: 'DESKTOP_NEVER_WATCHED', effect: 'not_started' });
      expect(err.message).toContain('nothing was read: That is an app or site you told me never to watch, so I read nothing there.');
      expect(err.trustedTrailer).toBe(NEVER_WATCHED_DIRECTIVE);
    }
    expect(did).toEqual([]);
  });

  test('the local list of windows keeps a listed app\'s windows without their titles (F6)', async () => {
    enrolled({ id: 'sc-pc', hostname: HERE });
    __setLocalPlatformForTests('darwin');
    rememberNeverList('sc-pc', ['1password']);
    const vault: WindowInfo = { ...window, pid: 8, title: 'Vault - Personal', app: '1Password' };
    const notes: WindowInfo = { ...window, pid: 9, title: 'Shopping list', app: 'Notes' };
    const { c } = controller(null, [vault, notes]);
    __setLocalDesktopControllerFactoryForTests(() => c);
    const out = String(await desktopListWindowsTool.execute({}));
    expect(out).not.toContain('Vault - Personal');
    expect(out).toContain('PID 8');
    expect(out).toContain('Shopping list');
  });

  test('another app is acted in', async () => {
    enrolled({ id: 'sc-pc', hostname: HERE });
    __setLocalPlatformForTests('win32');
    rememberNeverList('sc-pc', ['keepass']);
    const { c, did } = controller({ app: 'notepad', title: 'Untitled' });
    __setLocalDesktopControllerFactoryForTests(() => c);
    await desktopTypeTool.execute({ text: 'hello' });
    expect(did).toEqual(['type hello']);
  });

  test('only the list of the desktop app on this machine counts (F3)', async () => {
    __setLocalPlatformForTests('win32');
    const { c, did } = controller({ app: 'Slack', title: 'general' });
    __setLocalDesktopControllerFactoryForTests(() => c);
    // Another machine's list.
    enrolled({ id: 'sc-laptop', hostname: `${HERE}-work-laptop` });
    rememberNeverList('sc-laptop', ['slack']);
    await desktopTypeTool.execute({ text: 'hi' });
    // This machine's desktop app, revoked since (not among the enrolled).
    rememberNeverList('sc-old', ['slack']);
    await desktopTypeTool.execute({ text: 'again' });
    expect(did).toEqual(['type hi', 'type again']);
  });

  test('an app in front that cannot be told goes ahead, as the desktop app does (F4)', async () => {
    enrolled({ id: 'sc-mac', hostname: HERE });
    __setLocalPlatformForTests('darwin');
    rememberNeverList('sc-mac', ['1password']);
    for (const front of [null, 'throws'] as const) {
      const { c, did } = controller(front);
      __setLocalDesktopControllerFactoryForTests(() => c);
      await desktopPressKeysTool.execute({ keys: 'enter' });
      expect(did).toEqual(['keys enter']);
    }
  });

  test('without a list, or on Linux, nothing is asked', async () => {
    enrolled({ id: 'sc-pc', hostname: HERE });
    __setLocalPlatformForTests('darwin');
    const first = controller('throws');
    __setLocalDesktopControllerFactoryForTests(() => first.c);
    await desktopPressKeysTool.execute({ keys: 'enter' });
    expect(first.did).toEqual(['keys enter']);

    __setLocalPlatformForTests('linux');
    rememberNeverList('sc-pc', ['gedit']);
    const second = controller({ app: 'gedit', title: 'notes' });
    __setLocalDesktopControllerFactoryForTests(() => second.c);
    await desktopPressKeysTool.execute({ keys: 'enter' });
    expect(second.did).toEqual(['keys enter']);
  });
});
