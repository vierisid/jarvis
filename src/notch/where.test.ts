import { describe, expect, test } from 'bun:test';
import { captureMayBeKept, setCaptureGuard } from '../awareness/capture-guard.ts';
import { NotchInbox } from './inbox.ts';
import type { NotchLine, NotchToPage } from './protocol.ts';
import { NOTCH_MESSAGE_EVENT, NotchSurface, type NotchSurfacePort } from './surface.ts';
import { NOTCH_ICONS_KEPT, NOTCH_NEVER_WATCH_RPC, NOTCH_WHERE_EVENT, attachNotchWhere, notchAppKey, parseNotchWhere } from './where.ts';

const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
// A 1 by 1 PNG, as base64.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function harness(options: { watching?: boolean; openEyes?: 'works' | 'desktop off' | 'no switch'; now?: () => number } = {}) {
  const pushed: NotchToPage[] = [];
  const rpcs: { id: string; method: string; params: Record<string, unknown> }[] = [];
  let pageEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
  let whereEvent: (sidecarId: string, event: { event_type: string; payload: unknown; binary?: unknown }) => void = () => {};
  let gone: (sidecarId: string) => void = () => {};
  const port: NotchSurfacePort = {
    dispatchRPC(_sidecarId, _method, params) { pushed.push((params as { message: NotchToPage }).message); return Promise.resolve({}); },
    onEvent(listener) { pageEvent = listener; },
    onSidecarDisconnected() {},
  };
  const timers: { fn: () => void; at: number }[] = [];
  let now = 0;
  const clock = {
    setTimeout: (fn: () => void, ms: number) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimeout: (handle: unknown) => { const at = timers.indexOf(handle as { fn: () => void; at: number }); if (at >= 0) timers.splice(at, 1); },
  };
  const logs: string[] = [];
  const surface = new NotchSurface(port, (line) => logs.push(line));
  let where: ReturnType<typeof attachNotchWhere>;
  const inbox = new NotchInbox(surface, { clock, log: (line) => logs.push(line), home: (stage) => where.see(stage) });
  const fromPage = (message: unknown): void => pageEvent('pc', { event_type: NOTCH_MESSAGE_EVENT, payload: { message } });
  fromPage({ type: 'hello', v: 2 });
  let asleep = false;
  let never: string[] = [];
  let watching = options.watching ?? true;
  where = attachNotchWhere(surface, inbox, {
    onEvent(listener) { whereEvent = listener; },
    onSidecarDisconnected(listener) { gone = listener; },
    async dispatchRPC(id, method, params) {
      rpcs.push({ id, method, params });
      if (method !== NOTCH_NEVER_WATCH_RPC) throw new Error('unknown');
      never = params.watch ? never.filter((app) => app !== params.app) : [...never, String(params.app)];
      return { never };
    },
  }, {
    asleep: () => asleep, sleep: () => { asleep = true; }, watching: () => watching, log: (line) => logs.push(line),
    ...(options.now ? { now: options.now } : {}),
    ...(options.openEyes ? {
      openEyes: async () => {
        if (options.openEyes === 'no switch') return null;
        if (options.openEyes === 'desktop off') return false;
        watching = true;
        return true;
      },
    } : {}),
  });
  const line = (): NotchLine | null => surface.current().line;
  const text = (l: NotchLine | null): string => (l?.say ?? []).map((part) => (typeof part === 'string' ? part : 'em' in part ? part.em : '')).join('');
  const rowText = (block: unknown): string => {
    const b = block as { say?: unknown[]; lead?: string };
    return `${b.lead ? `${b.lead}: ` : ''}${(b.say ?? []).map((part) => (typeof part === 'string' ? part : (part as { em?: string }).em ?? '')).join('')}`;
  };
  return {
    where, surface, pushed, rpcs, logs, line, rowText,
    said: () => text(line()),
    // The last change of the app in front, or of the face, as a page was told it.
    last: (kind: 'where' | 'face') => {
      const told = [...pushed].reverse().find((m) => m.type === 'patch' && (kind === 'where' ? 'where' in m : m.face !== undefined)) as Extract<NotchToPage, { type: 'patch' }> | undefined;
      return told ? { app: told.where, mood: told.face } : undefined;
    },
    tell(payload: Record<string, unknown>, icon = false, id = 'pc') {
      whereEvent(id, { event_type: NOTCH_WHERE_EVENT, payload, ...(icon ? { binary: { type: 'inline', mime_type: 'image/png', data: PNG } } : {}) });
    },
    gone: (id = 'pc') => gone(id),
    sleep(on: boolean) { asleep = on; },
    setWatching(on: boolean) { watching = on; },
    async open() { fromPage({ type: 'open' }); await settle(); },
    async answer(act: string, more: Record<string, unknown> = {}) { fromPage({ type: 'answer', id: line()!.id, act, ...more }); await settle(); },
    async advance(ms: number) {
      now += ms;
      for (const timer of [...timers].filter((t) => t.at <= now)) { const at = timers.indexOf(timer); if (at >= 0) { timers.splice(at, 1); timer.fn(); } }
      await settle();
    },
    blocks: () => { const l = line(); return l?.kind === 'sheet' ? l.blocks : []; },
  };
}

const notepad = { app: 'notepad', name: 'Notepad', title: 'Untitled - Notepad', look: '', still: false, never: [], icon: 'k1' };

describe('the lists heard are kept for the local desktop path (review4 D2)', () => {
  test('a list told is kept, also while paused and after the desktop app is gone', async () => {
    const { __forgetNeverListsForTests, neverListForHost } = await import('./never-list.ts');
    const neverListsHeard = (): string[] => neverListForHost([{ id: 'pc', hostname: 'desk-pc.local' }], 'DESK-PC');
    __forgetNeverListsForTests();
    const h = harness();
    h.sleep(true);
    h.tell({ ...notepad, never: ['KeePass.exe', 'site:bank.example'] });
    expect(neverListsHeard()).toEqual(['keepass', 'site:bank.example']);
    h.gone();
    expect(neverListsHeard()).toEqual(['keepass', 'site:bank.example']);
    __forgetNeverListsForTests();
  });
});

describe('what a desktop app says about where you are', () => {
  test('is read carefully: a name of one line, a list of plain names, and no title while it looks away', () => {
    expect(parseNotchWhere({ app: 'Notepad.exe', name: ' Note\npad ', title: 'a\tb', look: '', still: true, never: ['Steam.EXE', 'steam', 7, ''], icon: 'k' }))
      .toEqual({ app: 'notepad', name: 'Note pad', site: '', title: 'a b', look: '', paused: false, still: true, never: ['steam'], iconKey: 'k' });
    // A site, and a list that holds sites: kept as sites, whatever their ending.
    expect(parseNotchWhere({ app: 'chrome', site: 'GitHub.com', never: ['site:Cash.App', 'site:not a site', 'Arc.app'] }))
      .toMatchObject({ site: 'github.com', never: ['site:cash.app', 'arc'] });
    expect(parseNotchWhere({ app: 'chrome', site: 'javascript:alert(1)' })?.site).toBe('');
    // For a password or a bank the site is not kept, whatever was sent; for a site on the list it is.
    expect(parseNotchWhere({ app: 'chrome', site: 'paypal.com', look: 'bank' })?.site).toBe('');
    expect(parseNotchWhere({ app: 'chrome', site: 'reddit.com', look: 'never' })?.site).toBe('reddit.com');
    expect(parseNotchWhere({ app: 'chrome', title: 'My Bank - Chrome', look: 'bank' })?.title).toBe('');
    expect(parseNotchWhere({ app: 'chrome', look: 'sideways' })?.look).toBe('');
    expect(parseNotchWhere({ app: 'chrome' })?.name).toBe('chrome');
    expect(parseNotchWhere('notepad')).toBeNull();
    expect(notchAppKey('Steam.exe')).toBe('steam');
  });
});

describe('the resting notch shows where you are, and whether it is looking', () => {
  test('the front app and its icon, the moment the desktop app says so', () => {
    const h = harness();
    h.tell(notepad, true);
    expect(h.last('where')?.app).toEqual({ name: 'Notepad', icon: `data:image/png;base64,${PNG}` });
    // The icon is sent once: the next time the key alone is enough.
    h.tell({ ...notepad, app: 'steam', name: 'Steam', title: 'Steam', icon: 'k2' });
    expect(h.last('where')?.app).toEqual({ name: 'Steam' });
    h.tell(notepad);
    expect(h.last('where')?.app).toEqual({ name: 'Notepad', icon: `data:image/png;base64,${PNG}` });
  });

  test('a password or a bank: eyes aside, no app shown, and it says why the first time only', async () => {
    const h = harness();
    h.tell(notepad, true);
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', title: '', look: 'password' });
    await settle();
    expect(h.last('face')?.mood).toBe('away');
    expect(h.last('where')?.app).toBeNull();
    expect(h.said()).toBe('A password. I am not looking.');
    await h.answer('done');
    h.tell(notepad);
    expect(h.last('face')?.mood).toBe('idle');
    expect(h.last('where')?.app?.name).toBe('Notepad');
    h.tell({ ...notepad, look: 'password' });
    await settle();
    // The second time the eyes say it.
    expect(h.line()).toBeNull();
    expect(h.last('face')?.mood).toBe('away');
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', look: 'bank' });
    await settle();
    expect(h.said()).toBe('Your bank. I look away in here.');
    // What is logged is that it looked away, never what was in front.
    expect(h.logs.join('\n')).not.toContain('Notepad');
    expect(h.logs.join('\n')).not.toContain('Chrome');
  });

  // The prototype, after a bank: "I am back. I saw nothing in there."
  test('the first time it looks again after a bank it says so, with a blink, and never again', async () => {
    const h = harness();
    h.tell(notepad, true);
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', title: '', look: 'bank' });
    await settle();
    expect(h.said()).toBe('Your bank. I look away in here.');
    await h.answer('done');
    h.tell(notepad);
    await settle();
    expect(h.pushed.some((message) => message.type === 'effect' && message.gesture === 'blink')).toBe(true);
    await h.advance(600);
    expect(h.said()).toBe('I am back. I saw nothing in there.');
    await h.answer('done');
    // The second time the eyes say it.
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', title: '', look: 'bank' });
    await settle();
    h.tell(notepad);
    await settle();
    await h.advance(600);
    expect(h.line()).toBeNull();
  });

  test('not after a password, which is typed many times a day, and not after an app it was told never to watch', async () => {
    for (const look of ['password', 'never'] as const) {
      const h = harness();
      h.tell(notepad, true);
      h.tell({ ...notepad, look, ...(look === 'never' ? { never: ['notepad'] } : {}) });
      await settle();
      if (h.line()) await h.answer('done');
      h.tell(notepad);
      await settle();
      await h.advance(600);
      expect(h.line()).toBeNull();
    }
  });

  test('an app on the never-watch list, or watching switched off: eyes closed, no app shown', () => {
    const h = harness();
    h.tell({ ...notepad, app: 'steam', name: 'Steam', look: 'never', never: ['steam'] });
    expect(h.last('face')?.mood).toBe('closed');
    // No app was ever shown, so there is nothing to take away.
    expect(h.last('where')).toBeUndefined();
    h.tell(notepad);
    expect(h.last('face')?.mood).toBe('idle');
    h.setWatching(false);
    h.where.refresh();
    expect(h.last('face')?.mood).toBe('closed');
    expect(h.last('where')?.app).toBeNull();
  });

  test('asleep: no app is shown, and the closed eyes are left to the pause', () => {
    const h = harness();
    h.tell(notepad, true);
    const faces = h.pushed.filter((m) => m.type === 'patch' && m.face !== undefined).length;
    h.sleep(true);
    h.where.refresh();
    expect(h.last('where')?.app).toBeNull();
    expect(h.pushed.filter((m) => m.type === 'patch' && m.face !== undefined).length).toBe(faces);
    h.sleep(false);
    h.where.refresh();
    expect(h.last('where')?.app?.name).toBe('Notepad');
  });

  test('a desktop app that goes away takes what it said with it', () => {
    const h = harness();
    h.tell(notepad, true);
    h.gone();
    expect(h.last('where')?.app).toBeNull();
    expect(h.where.mayKeep('pc', 'notepad')).toBe(true);
  });

  // Owner decision B15: the reading of a sentence is told the window's title too, as outside content.
  test('the title of the window in front, under the same rule as the app, and never while it looks away', () => {
    const h = harness();
    expect(h.where.frontTitle()).toBeNull();
    h.tell({ ...notepad, title: 'notes.txt - Notepad' }, true);
    expect(h.where.frontTitle()).toBe('notes.txt - Notepad');
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', title: 'My Bank', look: 'bank' });
    expect(h.where.frontTitle()).toBeNull();
    h.tell({ ...notepad, title: 'login', look: 'password' });
    expect(h.where.frontTitle()).toBeNull();
    h.tell({ ...notepad, title: 'notes.txt - Notepad' });
    h.sleep(true);
    expect(h.where.frontTitle()).toBeNull();
    h.sleep(false);
    h.setWatching(false);
    expect(h.where.frontTitle()).toBeNull();
  });

  // What a question that does not say what it is about is about (pass 9).
  test('says which app is in front, and the site, only while it is watching it', () => {
    const h = harness();
    expect(h.where.front()).toBeNull();
    h.tell(notepad, true);
    expect(h.where.front()).toEqual({ name: 'Notepad', site: '' });
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', title: 'Telemetry - Grafana', site: 'grafana.example' });
    // The site, never the window's title.
    expect(h.where.front()).toEqual({ name: 'Google Chrome', site: 'grafana.example' });
    // Looking away, asleep, or with watching off, it says nothing of where the person is.
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', look: 'bank' });
    expect(h.where.front()).toBeNull();
    h.tell(notepad);
    h.sleep(true);
    expect(h.where.front()).toBeNull();
    h.sleep(false);
    h.setWatching(false);
    expect(h.where.front()).toBeNull();
    h.setWatching(true);
    expect(h.where.front()).toEqual({ name: 'Notepad', site: '' });
    h.gone();
    expect(h.where.front()).toBeNull();
  });
});

describe('"What I see", in plain words', () => {
  test('names the app and its window, and offers to never watch it', async () => {
    const h = harness();
    h.tell(notepad, true);
    expect(h.rowText(h.where.row())).toBe('I see Notepad.');
    await h.open();
    expect(h.said()).toBe('What I see');
    const [first, buttons, note] = h.blocks();
    expect(h.rowText(first)).toBe('Notepad: Untitled - Notepad. I look at this screen about every 15 seconds, when it has changed, and read the text on it.');
    expect(buttons).toMatchObject({ kind: 'buttons', buttons: [{ id: 'sleep', label: 'Sleep' }, { id: 'never', label: 'Never watch Notepad' }] });
    expect(h.rowText(note)).toBe('Eyes open means I am watching. Eyes closed means I see nothing.');
  });

  test('"Never watch" asks that computer to change its list, and the sheet shows what it answered', async () => {
    const h = harness();
    h.tell(notepad, true);
    await h.open();
    await h.answer('button', { button: 'never' });
    expect(h.rpcs).toEqual([{ id: 'pc', method: NOTCH_NEVER_WATCH_RPC, params: { app: 'notepad', watch: false } }]);
    expect(h.rowText(h.blocks()[0])).toBe('Not watching: You told me never to watch Notepad.');
    expect(h.rowText(h.blocks()[1])).toBe('Never watching: notepad.');
    expect(h.blocks()[2]).toMatchObject({ buttons: [{ id: 'sleep' }, { id: 'never', label: 'Watch Notepad again' }] });
    expect(h.last('face')?.mood).toBe('closed');
    await h.answer('button', { button: 'never' });
    expect(h.rpcs[1]!.params).toEqual({ app: 'notepad', watch: true });
    expect(h.blocks()[1]).toMatchObject({ kind: 'buttons' });
    expect(h.last('face')?.mood).toBe('idle');
  });

  test('it says when it is looking away, and why', async () => {
    const h = harness();
    h.tell({ ...notepad, app: 'chrome', name: 'Google Chrome', look: 'bank' });
    await settle();
    await h.answer('done');
    expect(h.rowText(h.where.row())).toBe('I am looking away.');
    await h.open();
    expect(h.rowText(h.blocks()[0])).toBe('Looking away: This looks like your bank. Banks and passwords are never read. I look away by myself.');
  });

  test('Sleep on the sheet is the product\'s own pause', async () => {
    const h = harness();
    h.tell(notepad, true);
    await h.open();
    let slept = false;
    const before = h.where;
    expect(before).toBeDefined();
    await h.answer('button', { button: 'sleep' });
    slept = h.where.mayKeep('pc', 'notepad') === false;
    expect(slept).toBe(true);
  });
});

describe('the second door for what a desktop app captured', () => {
  test('nothing is kept while that machine looks away, for an app on its list, or asleep', () => {
    const h = harness();
    h.tell({ ...notepad, never: ['steam'] });
    expect(h.where.mayKeep('pc', 'notepad')).toBe(true);
    expect(h.where.mayKeep('pc', 'Steam.exe')).toBe(false);
    expect(h.where.mayKeep('another', 'steam')).toBe(true);
    h.tell({ ...notepad, look: 'password' });
    expect(h.where.mayKeep('pc', 'notepad')).toBe(false);
    h.tell(notepad);
    h.sleep(true);
    expect(h.where.mayKeep('pc', 'notepad')).toBe(false);
  });

  // Review of the R7-5 fix: a look names the app it was taken in. The front window's looking-away mark, which may be
  // stale just after switching away from it, does not refuse it; the app's own place on the list still does, and so
  // does sleep.
  test('a capture that names the app it was taken in is judged by that app, not by the window last told', () => {
    const h = harness();
    h.tell({ ...notepad, never: ['steam'], look: 'password' });
    expect(h.where.mayKeep('pc', 'notepad')).toBe(false);
    expect(h.where.mayKeep('pc', 'notepad', true)).toBe(true);
    expect(h.where.mayKeep('pc', 'Steam.exe', true)).toBe(false);
    expect(h.where.mayKeep('pc', '', true)).toBe(false);
    h.sleep(true);
    expect(h.where.mayKeep('pc', 'notepad', true)).toBe(false);
  });

  test('the brain asks it before keeping a capture, a window change or an idle report, and nothing else', () => {
    try {
      const asked: string[] = [];
      setCaptureGuard((id, app) => { asked.push(`${id} ${app}`); return app !== 'steam'; });
      expect(captureMayBeKept('pc', { event_type: 'screen_capture', payload: { app_name: 'steam' } })).toBe(false);
      expect(captureMayBeKept('pc', { event_type: 'screen_capture', payload: { app_name: 'notepad' } })).toBe(true);
      expect(captureMayBeKept('pc', { event_type: 'context_changed', payload: { from_app: 'notepad', to_app: 'steam' } })).toBe(false);
      expect(captureMayBeKept('pc', { event_type: 'idle_detected', payload: { app_name: 'steam' } })).toBe(false);
      expect(captureMayBeKept('pc', { event_type: 'clipboard_change', payload: { text: 'x' } })).toBe(true);
      expect(asked).toEqual(['pc steam', 'pc notepad', 'pc steam', 'pc steam']);
      // A guard that cannot answer does not open the door.
      setCaptureGuard(() => { throw new Error('broken'); });
      expect(captureMayBeKept('pc', { event_type: 'screen_capture', payload: {} })).toBe(false);
    } finally {
      setCaptureGuard(null);
    }
    // With nothing set (the notch is off) everything is kept, as before.
    expect(captureMayBeKept('pc', { event_type: 'screen_capture', payload: { app_name: 'steam' } })).toBe(true);
  });
});

describe('in a browser, the site says where you are', () => {
  const github = { app: 'chrome', name: 'Google Chrome', site: 'github.com', title: 'vierisid/jarvis', look: '', still: false, never: [], icon: 'site-1' };

  test('Home and the sheet name the site, and the icon is the site\'s own', async () => {
    const h = harness();
    h.tell(github, true);
    expect(h.last('where')?.app).toEqual({ name: 'Google Chrome', icon: `data:image/png;base64,${PNG}` });
    expect(h.rowText(h.where.row())).toBe('I see github.com, in Google Chrome.');
    await h.open();
    const [first, buttons] = h.blocks();
    expect(h.rowText(first)).toBe('github.com, in Google Chrome: vierisid/jarvis. I look at this screen about every 15 seconds, when it has changed, and read the text on it.');
    expect(buttons).toMatchObject({ buttons: [{ id: 'sleep' }, { id: 'never', label: 'Never watch github.com' }] });
  });

  test('"Never watch" is about the site, not the whole browser, and can be taken back', async () => {
    const h = harness();
    h.tell(github, true);
    await h.open();
    await h.answer('button', { button: 'never' });
    expect(h.rpcs).toEqual([{ id: 'pc', method: NOTCH_NEVER_WATCH_RPC, params: { app: 'site:github.com', watch: false } }]);
    expect(h.rowText(h.blocks()[0])).toBe('Not watching: You told me never to watch github.com.');
    expect(h.rowText(h.blocks()[1])).toBe('Never watching: github.com.');
    expect(h.blocks()[2]).toMatchObject({ buttons: [{ id: 'sleep' }, { id: 'never', label: 'Watch github.com again' }] });
    expect(h.last('face')?.mood).toBe('closed');
    // A page of the same site, on another address under it, is covered too.
    h.tell({ ...github, site: 'gist.github.com', look: 'never', never: ['site:github.com'] });
    expect(h.blocks().length).toBeGreaterThan(0);
    await h.answer('button', { button: 'never' });
    expect(h.rpcs[1]!.params).toEqual({ app: 'site:github.com', watch: true });
  });

  test('a browser that is itself on the list is offered back first', async () => {
    const h = harness();
    h.tell({ ...github, look: 'never', never: ['chrome'] });
    await h.open();
    expect(h.blocks().find((b) => b.kind === 'buttons')).toMatchObject({ buttons: [{ id: 'sleep' }, { id: 'never', label: 'Watch Google Chrome again' }] });
  });
});

// Mail speaks up where mail is (pass 7): the brain has to hear when a site comes to the front, and when it leaves.
describe('hearing which site is in front', () => {
  const told = (asleep = false) => {
    const heard: string[] = [];
    let whereEvent: (sidecarId: string, event: { event_type: string; payload: unknown }) => void = () => {};
    const port: NotchSurfacePort = { dispatchRPC: () => Promise.resolve({}), onEvent() {}, onSidecarDisconnected() {} };
    const surface = new NotchSurface(port, () => {});
    const inbox = new NotchInbox(surface, { log: () => {} });
    attachNotchWhere(surface, inbox, { onEvent(listener) { whereEvent = listener; }, dispatchRPC: async () => ({}) },
      { asleep: () => asleep, sleep: () => {}, arrived: (site) => { heard.push(site); }, log: () => {} });
    const chrome = (site: string, look = '') => whereEvent('pc', { event_type: NOTCH_WHERE_EVENT, payload: { app: 'chrome', name: 'Google Chrome', title: 'x', site, look, still: true, never: [] } });
    const notepad = () => whereEvent('pc', { event_type: NOTCH_WHERE_EVENT, payload: { app: 'notepad', name: 'Notepad', title: 'x', look: '', still: true, never: [] } });
    return { heard, chrome, notepad, whereEvent: (id: string, event: { event_type: string; payload: unknown }) => whereEvent(id, event) };
  };

  test('told once when a site comes to the front, not while the person stays, and told when they leave it', () => {
    const { heard, chrome, notepad } = told();
    chrome('mail.google.com');
    chrome('mail.google.com');
    chrome('github.com');
    notepad();
    notepad();
    chrome('mail.google.com');
    expect(heard).toEqual(['mail.google.com', 'github.com', '', 'mail.google.com']);
  });

  test('while the desktop app looks away the site is not known: that is a leaving, and nothing is named', () => {
    const { heard, chrome } = told();
    chrome('mail.google.com');
    chrome('bank.example', 'bank');
    expect(heard).toEqual(['mail.google.com', '']);
  });

  test('nothing is told while asleep', () => {
    const { heard, chrome } = told(true);
    chrome('mail.google.com');
    expect(heard).toEqual([]);
  });

  // Owner, 10 December 2026: while paused the desktop app holds the site back and says so. That is not a leaving,
  // and the same site after the pause is not an arrival.
  test('a site held back while paused is neither a leaving nor, after it, an arrival', () => {
    const { heard, chrome, whereEvent } = told();
    const paused = () => whereEvent('pc', { event_type: NOTCH_WHERE_EVENT, payload: { app: 'chrome', name: 'Google Chrome', title: '', site: '', look: '', still: true, never: [], paused: true } });
    chrome('mail.google.com');
    paused();
    chrome('mail.google.com');
    expect(heard).toEqual(['mail.google.com']);
    paused();
    chrome('github.com');
    expect(heard).toEqual(['mail.google.com', 'github.com']);
  });
});

describe('pass 12: watching that was switched off can be switched on again here', () => {
  const buttons = (h: ReturnType<typeof harness>): string[] =>
    h.blocks().flatMap((block) => (block.kind === 'buttons' ? block.buttons.map((button) => button.label) : []));

  test('with watching off the sheet offers to open its eyes, and they open', async () => {
    const h = harness({ watching: false, openEyes: 'works' });
    h.tell({ app: 'notepad', name: 'Notepad', title: 'notes', look: '' });
    await h.open();
    expect(h.rowText(h.blocks()[0])).toBe('Not watching: Watching is switched off in the settings. I see nothing.');
    expect(buttons(h)).toContain('Open my eyes');
    await h.answer('button', { button: 'watch' });
    expect(h.rowText(h.blocks()[0])).toMatch(/^Notepad: /);
    expect(buttons(h)).not.toContain('Open my eyes');
  });

  test('with watching on there is nothing to open', async () => {
    const h = harness({ openEyes: 'works' });
    h.tell({ app: 'notepad', name: 'Notepad', title: 'notes', look: '' });
    await h.open();
    expect(buttons(h)).not.toContain('Open my eyes');
  });

  test('where the switch cannot be reached, or desktop control is off, it says so and claims nothing', async () => {
    const none = harness({ watching: false, openEyes: 'no switch' });
    await none.open();
    await none.answer('button', { button: 'watch' });
    expect(none.said()).toBe('I cannot switch that from here. It is in the dashboard, under Settings.');
    const off = harness({ watching: false, openEyes: 'desktop off' });
    await off.open();
    await off.answer('button', { button: 'watch' });
    expect(off.said()).toBe('Watching is on, but desktop control is off in the dashboard, so I still see nothing.');
  });

  test('a brain with no switch at all offers none', async () => {
    const h = harness({ watching: false });
    await h.open();
    expect(buttons(h)).not.toContain('Open my eyes');
  });
});

describe('pass 12: whether the person is on the bare desktop', () => {
  test('the system\'s own shell with no folder open is the desktop; a folder, or any program, is not', async () => {
    const { whereIsDesktop } = await import('./where.ts');
    expect(whereIsDesktop('explorer', 'Program Manager')).toBe(true);
    expect(whereIsDesktop('explorer', '')).toBe(true);
    expect(whereIsDesktop('finder', '')).toBe(true);
    expect(whereIsDesktop('explorer', 'Documents')).toBe(false);
    expect(whereIsDesktop('notepad', '')).toBe(false);
    expect(whereIsDesktop('chrome', 'Program Manager')).toBe(false);
  });

  test('it follows what is in front, and is not known before anything was told', () => {
    const h = harness();
    expect(h.where.onDesktop()).toBeNull();
    h.tell({ app: 'explorer', name: 'Windows Explorer', title: 'Program Manager', look: '' });
    expect(h.where.onDesktop()).toBe(true);
    h.tell({ app: 'notepad', name: 'Notepad', title: 'notes', look: '' });
    expect(h.where.onDesktop()).toBe(false);
  });

  test('a title held back while paused is not the bare desktop: it is not known', () => {
    const h = harness();
    h.tell({ app: 'explorer', name: 'Windows Explorer', title: '', look: '', paused: true });
    expect(h.where.onDesktop()).toBeNull();
  });

  // S11: a desktop app just started may speak before it hears of the pause. What it says while the brain knows it
  // is asleep or not watching is taken as held back, whatever it carries.
  test('a title told while asleep or not watching is not kept', () => {
    for (const how of ['asleep', 'not watching'] as const) {
      const h = harness();
      if (how === 'asleep') h.sleep(true); else h.setWatching(false);
      h.tell({ app: 'explorer', name: 'Windows Explorer', title: 'Program Manager', site: '', look: '' });
      expect(h.where.onDesktop()).toBeNull();
      if (how === 'asleep') h.sleep(false); else h.setWatching(true);
      h.tell({ app: 'explorer', name: 'Windows Explorer', title: 'Program Manager', site: '', look: '' });
      expect(h.where.onDesktop()).toBe(true);
    }
  });

  // S6: while paused the desktop app says no look either. That is not "looking again", and nothing is kept.
  test('no look while paused is not looking again, and nothing is kept', () => {
    const h = harness();
    h.tell({ app: 'chrome', name: 'Google Chrome', title: '', site: 'paypal.com', look: 'bank' });
    const before = h.logs.length;
    h.tell({ app: 'chrome', name: 'Google Chrome', title: '', site: '', look: '', paused: true });
    expect(h.where.mayKeep('pc', 'chrome')).toBe(false);
    h.tell({ app: 'chrome', name: 'Google Chrome', title: '', site: 'paypal.com', look: 'bank' });
    expect(h.logs.slice(before).filter((line) => line.includes('watching again') || line.includes('looking away'))).toEqual([]);
  });
});

describe('the icons are kept as long as the desktop app takes them to be (December 2026)', () => {
  test('an icon named again and again outlives many that came once', () => {
    const h = harness();
    h.tell(notepad, true);
    for (let i = 0; i < NOTCH_ICONS_KEPT * 2; i++) {
      h.tell({ ...notepad, app: `app${i}`, name: `App ${i}`, title: '', icon: `other-${i}` }, true);
      // Notepad is named every so often, its picture not sent again.
      if (i % 20 === 0) h.tell(notepad);
    }
    h.tell(notepad);
    expect(h.last('where')?.app).toEqual({ name: 'Notepad', icon: `data:image/png;base64,${PNG}` });
  });

  test('each desktop app keeps its own: another one browsing all day pushes none of them out', () => {
    const h = harness();
    h.tell(notepad, true, 'pc');
    for (let i = 0; i < NOTCH_ICONS_KEPT * 2; i++) h.tell({ ...notepad, app: `app${i}`, name: `App ${i}`, title: '', icon: `mac-${i}` }, true, 'mac');
    h.tell(notepad, false, 'pc');
    expect(h.last('where')?.app).toEqual({ name: 'Notepad', icon: `data:image/png;base64,${PNG}` });
    // Gone and back: it sends every picture again, and nothing of before is held for it.
    h.gone('pc');
    h.tell(notepad, false, 'pc');
    expect(h.last('where')?.app).toEqual({ name: 'Notepad' });
  });

  test('what the page is shown is written when it changes, a few times at most, and never where', () => {
    let at = 0;
    const h = harness({ now: () => at });
    const github = { app: 'chrome', name: 'Google Chrome', site: 'github.com', title: 'vierisid/jarvis', look: '', still: false, never: [], icon: 'site-1' };
    h.tell(github, true);
    h.tell({ ...github, icon: 'chrome-1' });
    h.tell(github);
    const lines = (): string[] => h.logs.filter((l) => l.includes('the notch page is shown'));
    expect(lines()).toEqual([
      '[notch] where: the notch page is shown an icon (with this event)',
      '[notch] where: the notch page is shown no icon (the one named was never sent here, or was let go)',
      '[notch] where: the notch page is shown an icon (kept from before)',
    ]);
    // The same again within the moment: held back, and counted.
    h.tell({ ...github, icon: 'chrome-1' });
    h.tell(github);
    expect(lines()).toHaveLength(3);
    // A minute a kind: some hundreds of lines in a day of browsing, not thousands.
    at += 59_000;
    h.tell({ ...github, icon: 'chrome-1' });
    h.tell(github);
    expect(lines()).toHaveLength(3);
    at += 2_000;
    h.tell({ ...github, icon: 'chrome-1' });
    expect(lines().at(-1)).toBe('[notch] where: the notch page is shown no icon (the one named was never sent here, or was let go) (2 more like it since the last one)');
    h.tell({ ...github, icon: '' });
    expect(lines().at(-1)).toBe('[notch] where: the notch page is shown no icon (the desktop app named none)');
    h.tell({ ...github, look: 'bank', site: '' });
    expect(lines().at(-1)).toBe('[notch] where: the notch page is shown no app (looking away)');
    // Another site's icon, kept as well: another change, of the same kind.
    at += 61_000;
    h.tell({ ...github, site: 'gitlab.com', icon: 'site-2' }, true);
    h.tell({ ...github, site: 'gitlab.com', icon: 'site-1' });
    expect(lines().slice(-2)).toEqual([
      '[notch] where: the notch page is shown an icon (with this event)',
      '[notch] where: the notch page is shown an icon (kept from before) (2 more like it since the last one)',
    ]);
    for (const line of lines()) expect(line).not.toMatch(/github|gitlab|chrome|jarvis|site-\d/i);
  });
});
