import { afterEach, describe, expect, test } from 'bun:test';
import type { AppController, WindowInfo } from '../app-control/interface.ts';
import { getSidecarManager, setSidecarManagerRef, NEVER_WATCHED_DIRECTIVE } from './sidecar-route.ts';
import type { SidecarManager } from '../../sidecar/manager.ts';
import { ActionOutcomeError } from '../action-outcome.ts';
import {
  desktopPressKeysTool,
  desktopTypeTool,
  desktopScreenshotTool,
  __setLocalDesktopControllerFactoryForTests,
  __setLocalPlatformForTests,
} from './desktop.ts';
import { __forgetNeverListsForTests, rememberNeverList } from '../../notch/never-list.ts';

// review4 D2: with no desktop app connected, the brain acts on its own machine
// through its local controller. The desktop app's "never watch" list is not
// asked there, so the brain keeps the last list it was told (notch.where) and
// refuses the same way: same code, same sentence, same directive.

const window: WindowInfo = { pid: 7, title: 'Vault', className: 'x', bounds: { x: 0, y: 0, width: 10, height: 10 }, focused: true };

function controller(front: { app: string; title: string } | null | 'throws') {
  const did: string[] = [];
  const c: AppController = {
    async getActiveWindow() { return window; },
    async getWindowTree() { return []; },
    async listWindows() { return [window]; },
    async clickElement() { did.push('click'); },
    async typeText(text) { did.push(`type ${text}`); },
    async pressKeys(keys) { did.push(`keys ${keys.join('+')}`); },
    async captureScreen() { return Buffer.alloc(0); },
    async captureWindow() { return Buffer.alloc(0); },
    async focusWindow() {},
    async frontApp() {
      if (front === 'throws') throw new Error('System Events did not answer');
      return front;
    },
  };
  return { c, did };
}

function noSidecars(): void {
  setSidecarManagerRef({ listSidecars: () => [], getConnectionSessionId: () => 's' } as unknown as SidecarManager);
}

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
      noSidecars();
      __setLocalPlatformForTests(platform);
      rememberNeverList('sc-pc', ['keepass', 'site:bank.example']);
      const { c, did } = controller({ app: platform === 'win32' ? 'KeePass' : 'KeePass', title: 'Vault' });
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

  test('a picture of the screen is not taken while a listed app is in front (owner, D1)', async () => {
    noSidecars();
    __setLocalPlatformForTests('win32');
    rememberNeverList('sc-pc', ['keepass']);
    const { c } = controller({ app: 'KeePass', title: 'Vault' });
    let captured = 0;
    c.captureScreen = async () => { captured++; return Buffer.alloc(0); };
    __setLocalDesktopControllerFactoryForTests(() => c);
    const err = await refusal(() => desktopScreenshotTool.execute({}));
    expect(err.outcome).toMatchObject({ code: 'DESKTOP_NEVER_WATCHED', effect: 'not_started' });
    expect(err.message).toContain('nothing was read: That is an app or site you told me never to watch, so I read nothing there.');
    expect(err.trustedTrailer).toBe(NEVER_WATCHED_DIRECTIVE);
    expect(captured).toBe(0);
  });

  test('another app is acted in, and a list forgotten by nobody stays after the desktop app is gone', async () => {
    noSidecars();
    __setLocalPlatformForTests('win32');
    rememberNeverList('sc-pc', ['keepass']);
    const { c, did } = controller({ app: 'notepad', title: 'Untitled' });
    __setLocalDesktopControllerFactoryForTests(() => c);
    await desktopTypeTool.execute({ text: 'hello' });
    expect(did).toEqual(['type hello']);
  });

  test('with a list, an app in front that cannot be told is not acted in', async () => {
    noSidecars();
    __setLocalPlatformForTests('darwin');
    rememberNeverList('sc-mac', ['1password']);
    for (const front of [null, 'throws'] as const) {
      const { c, did } = controller(front);
      __setLocalDesktopControllerFactoryForTests(() => c);
      const err = await refusal(() => desktopPressKeysTool.execute({ keys: 'enter' }));
      expect(err.outcome).toMatchObject({ code: 'DESKTOP_FRONT_UNKNOWN', effect: 'not_started' });
      expect(did).toEqual([]);
    }
  });

  test('without a list, or on Linux, nothing is asked', async () => {
    noSidecars();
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
