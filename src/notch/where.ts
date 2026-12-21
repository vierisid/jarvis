/**
 * Where you are, and whether I am looking.
 *
 * The desktop app tells the brain which app is in front the moment it
 * changes (`notch.where`), with the app's own icon, whether your hands are
 * still, and whether it is looking away. From that the resting notch shows
 * three things, and nothing else decides them:
 *
 *   - eyes open, the app's icon beside them: I am watching this;
 *   - eyes turned aside, no icon: I am looking away by myself (a password is
 *     being typed, or this is your bank). Nothing is captured;
 *   - eyes closed, no icon: I see nothing here. You told me never to watch
 *     this app, or watching is switched off, or I am asleep.
 *
 * Looking away is decided in the desktop app, before anything is captured
 * (sidecar/notch_where.go). The brain is told; it does not decide. What it
 * adds is a second door: a capture that was already on its way when the
 * desktop app started looking away is not kept (`mayKeep`).
 *
 * "Never watch this app" is a list the desktop app keeps, on that machine.
 * The brain asks it to change the list and shows what it answers.
 *
 * A window's title is text from the screen. It is shown to the person on the
 * "What I see" sheet and goes nowhere else from here.
 */
import type { NotchInbox } from './inbox.ts';
import type { NotchFeatureDef } from './feature.ts';
import { notchIconUrl } from './protocol.ts';
import type { NotchBlock, NotchMood, NotchPart, NotchWhereApp } from './protocol.ts';
import { NotchStageEnded, type NotchStage } from './stage.ts';
import type { NotchSurface } from './surface.ts';
import { rememberNeverList } from './never-list.ts';

/** The event a desktop app sends when where you are, or whether it is looking, changes. */
export const NOTCH_WHERE_EVENT = 'notch.where';
/** The call that changes a desktop app's "never watch" list. */
export const NOTCH_NEVER_WATCH_RPC = 'notch.never_watch';

/** Why the desktop app is not looking: nothing, a password field in focus, a bank, or an app on the list. */
export type NotchLook = '' | 'password' | 'bank' | 'never';

/**
 * How many icons are kept for each desktop app: one per app or site it named, the one named longest ago
 * dropped first. A desktop app sends an icon's picture again once it has named 32 others since
 * (notchIconsSentKept in sidecar/notch_where.go), so this keeps well over that. Each desktop app has its own:
 * kept together, one machine browsing all day could push out what another still counts as kept, and that one
 * would show no icon (review of December 2026). Until December 2026 the oldest to arrive was dropped,
 * however often it was named, and the desktop app never sent it again: after 64 others an app showed no icon.
 */
export const NOTCH_ICONS_KEPT = 128;

/** How often each kind of line about the icon handed to the notch page may be written. */
const ICON_LINE_EVERY_MS = 60_000;

export interface NotchWherePort {
  onEvent(listener: (sidecarId: string, event: { event_type: string; payload: unknown; binary?: unknown }) => void): void;
  onSidecarDisconnected?(listener: (sidecarId: string) => void): void;
  dispatchRPC(sidecarId: string, method: string, params: Record<string, unknown>): Promise<unknown>;
}

export interface NotchWhereDeps {
  /** Whether everything is stopped (Esc twice, the tray's Pause): asleep, and seeing nothing. */
  asleep(): boolean;
  /** Goes to sleep: the product's own pause. */
  sleep(): void;
  /** Whether watching is switched on at all (the product's awareness setting). Taken as on when not given. */
  watching?(): boolean;
  /**
   * Switches watching back on (pass 12): day one asks "May I watch?", and a
   * no there switches it off, so the way back has to be on the notch too.
   * Comes back with whether Jarvis sees again, or null where there is no
   * switch to reach.
   */
  openEyes?(): Promise<boolean | null>;
  /**
   * The site in front has changed: the person has come to a site in their
   * browser ("mail.google.com"), or left one ("" when what is in front is no
   * site, or the desktop app looks away and the site is not known). Told once
   * per change, not while they stay.
   */
  arrived?(site: string): void;
  /**
   * The person's hands on the machine in front: `true` when they have been
   * off the keyboard and the mouse for four seconds, `false` when they are
   * back on them. Told on each change, and `true` when that machine goes
   * away altogether (it sleeps, or its desktop app quits): nobody is there.
   */
  hands?(still: boolean): void;
  log?: (line: string) => void;
  /** The clock the icon lines are spaced by. */
  now?: () => number;
}

/** What one desktop app last said. */
interface Seen {
  /** The app as the desktop app names it for its list: a program's name, in small letters. */
  app: string;
  /** The app as a person calls it. */
  name: string;
  /** The site, when the app is a browser and the desktop app could tell: "github.com". */
  site: string;
  title: string;
  look: NotchLook;
  /**
   * The desktop app held the title and the site back: Jarvis is paused, or watching is off (owner, 10 Dec 2026).
   * No title then is not a bare desktop, and no site is not a site left.
   */
  paused: boolean;
  still: boolean;
  never: string[];
  icon: string | null;
}

export interface NotchWhere {
  /** The face the resting notch has, when it is not asleep. */
  face(): NotchMood;
  /** Looks again at everything and brings the notch in line: after sleep or wake, or a setting. */
  refresh(): void;
  /** The row Home shows about it. */
  row(): NotchBlock;
  /** The "What I see" sheet. Comes back when it is closed. */
  see(stage: NotchStage): Promise<void>;
  /**
   * Whether something a desktop app captured about `app` may be kept. False
   * while that machine looks away, while the app is on its list, and while
   * asleep: a capture that left before the desktop app knew is dropped here.
   * `taken`: `app` is the one the capture was taken in, not a guess from the
   * window last told to be in front. Then only that app is judged: the front
   * window's looking-away mark may be stale (it was switched away from just
   * now), and the desktop app refuses a window it looks away in itself.
   */
  mayKeep(sidecarId: string, app?: string | null, taken?: boolean): boolean;
  /** Whether the person's hands are still on the machine in front, as last told. */
  still(): boolean;
  /**
   * The app in front, and the site when it is a browser, while Jarvis is
   * watching it: what a question that does not say what it is about is most
   * likely about. Null while asleep, looking away, not watching, or when no
   * app is known. The window's title is not part of it (48).
   */
  front(): { name: string; site: string } | null;
  /**
   * The title of the window in front, under the same rule as `front`, for the reading of a sentence the fixed
   * words missed (owner decision B15, 1 December 2026), which is told it as outside content. Null when
   * `front` is, and empty while it looks away (a password, a bank).
   */
  frontTitle(): string | null;
  /**
   * Whether the person is on the bare desktop: the system's own shell is in
   * front, and no window of a program. Null when what is in front is not
   * known. Day one asks, so that its "where is" has something to point at.
   */
  onDesktop(): boolean | null;
  stop(): void;
}

/** The system's own shell, as the desktop app names it: Explorer on Windows, the Finder on a Mac. */
const SHELLS: ReadonlySet<string> = new Set(['explorer', 'finder']);

/** A shell with no folder open in front: the desktop itself, or the bar along its edge. */
export function whereIsDesktop(app: string, title: string): boolean {
  return SHELLS.has(app) && (title.trim() === '' || title.trim() === 'Program Manager');
}

const em = (text: string): NotchPart => ({ em: text });

const oneLine = (value: unknown, most: number): string =>
  typeof value === 'string' ? [...value.replace(/\s+/g, ' ').trim()].slice(0, most).join('') : '';

/** A program's name as the list holds it: small letters, no `.exe`. */
export const notchAppKey = (value: unknown): string => oneLine(value, 80).toLowerCase().replace(/\.(exe|app)$/, '');

/** How a site is told from a program on the "never watch" list: this mark in front of it. */
export const NOTCH_SITE_MARK = 'site:';

/** A site as the desktop app names it, "github.com", or '' when it is not one. */
export function notchSite(value: unknown): string {
  const site = oneLine(value, 253).toLowerCase();
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}$/.test(site) ? site : '';
}

/** One entry of the list: a program's name, or a site with its mark. '' when it is neither. */
export function notchNeverEntry(value: unknown): string {
  const raw = oneLine(value, 300);
  if (raw.toLowerCase().startsWith(NOTCH_SITE_MARK)) {
    const site = notchSite(raw.slice(NOTCH_SITE_MARK.length));
    return site ? NOTCH_SITE_MARK + site : '';
  }
  return notchAppKey(raw);
}

/** Whether a site is on a list, itself or as part of a site that is ("google.com" covers "mail.google.com"). */
export function notchNeverHasSite(never: readonly string[], site: string): boolean {
  if (!site) return false;
  return never.some((entry) => {
    if (!entry.startsWith(NOTCH_SITE_MARK)) return false;
    const listed = entry.slice(NOTCH_SITE_MARK.length);
    return site === listed || site.endsWith(`.${listed}`);
  });
}

function readLook(value: unknown): NotchLook {
  return value === 'password' || value === 'bank' || value === 'never' ? value : '';
}

/** What a desktop app said, checked. Null when it is not a `notch.where` payload at all. */
export function parseNotchWhere(payload: unknown): Omit<Seen, 'icon'> & { iconKey: string } | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const raw = payload as Record<string, unknown>;
  const app = notchAppKey(raw.app);
  const look = readLook(raw.look);
  return {
    app,
    name: oneLine(raw.name, 60) || app,
    // The site is not ours to have while it looks away for a password or a
    // bank, whatever was sent. For a site on the list it is: the person named it.
    site: look === 'password' || look === 'bank' || raw.paused === true ? '' : notchSite(raw.site),
    // While it looks away the title is not ours to have, whatever was sent.
    title: look || raw.paused === true ? '' : oneLine(raw.title, 160),
    look,
    paused: raw.paused === true,
    still: raw.still === true,
    never: Array.isArray(raw.never) ? [...new Set(raw.never.map(notchNeverEntry).filter(Boolean))].slice(0, 200) : [],
    iconKey: oneLine(raw.icon, 80),
  };
}

export function attachNotchWhere(surface: Pick<NotchSurface, 'act' | 'setFace' | 'setWhere'>, inbox: NotchInbox, port: NotchWherePort, deps: NotchWhereDeps): NotchWhere {
  const log = deps.log ?? ((line: string) => console.log(line));
  const seen = new Map<string, Seen>();
  /** The site each machine last told while not paused: what `arrived` compares with. */
  const sites = new Map<string, string>();
  /** The look each machine last told while not paused: a paused tell says none (S6), which is not looking again. */
  const looks = new Map<string, NotchLook>();
  /** Icons by the key each desktop app gave them, as data URLs: a map of its own for each (NOTCH_ICONS_KEPT). */
  const iconsOf = new Map<string, Map<string, string>>();
  /** The machine that spoke last: the one the person is at. */
  let front: string | null = null;
  /** Said once since the brain started, so the first time is explained and the rest is the eyes. */
  const said = new Set<NotchLook>();
  let stopped = false;
  const now = deps.now ?? Date.now;

  /**
   * What the notch page was last handed: an icon or none, and why. Written when it changes (another icon is
   * another change, though its kind is the same), at most once per
   * ICON_LINE_EVERY_MS for each kind, with how many were held back meanwhile. Never a site, a title, an app or
   * the icon's key: the Mac's "Chrome's icon came back" had to be told apart from "the site's icon never
   * came here" (December 2026).
   */
  const iconLines = { last: '', at: new Map<string, number>(), held: new Map<string, number>() };
  function iconLine(kind: string, icon: string | null): void {
    const handed = `${kind}\u0000${icon ?? ''}`;
    if (handed === iconLines.last) return;
    iconLines.last = handed;
    const at = now();
    const before = iconLines.at.get(kind);
    if (before !== undefined && at - before < ICON_LINE_EVERY_MS) {
      iconLines.held.set(kind, (iconLines.held.get(kind) ?? 0) + 1);
      return;
    }
    const held = iconLines.held.get(kind) ?? 0;
    iconLines.at.set(kind, at);
    iconLines.held.delete(kind);
    if (iconLines.at.size > 32) iconLines.at.delete(iconLines.at.keys().next().value!);
    log(`[notch] where: the notch page is shown ${kind}${held ? ` (${held} more like it since the last one)` : ''}`);
  }

  const here = (): Seen | null => (front ? seen.get(front) ?? null : null);
  const watchingOn = (): boolean => deps.watching?.() !== false;

  function face(): NotchMood {
    const now = here();
    if (!watchingOn() || now?.look === 'never') return 'closed';
    if (now?.look === 'password' || now?.look === 'bank') return 'away';
    return 'idle';
  }

  function refresh(): void {
    if (stopped) return;
    const now = here();
    const asleep = deps.asleep();
    // Asleep, the closed eyes are the pause's own (pause.ts). Awake, they are mine.
    if (!asleep) surface.setFace(face());
    const watching = !asleep && face() === 'idle' && !!now?.app;
    const app: NotchWhereApp | null = watching ? { name: now!.name, ...(now!.icon ? { icon: now!.icon } : {}) } : null;
    surface.setWhere(app);
  }

  /** "I am back" has been said: once is enough, after that the eyes say it. */
  let saidBack = false;
  /**
   * The prototype, after a bank: "I am back. I saw nothing in there." Said
   * the first time it looks again after a bank, with a blink. Not after a
   * password: one is typed many times a day, and the prototype does not say
   * it there either. It is true by construction: while it looks away the
   * desktop app hands over no title, no site and no picture.
   */
  function back(before: NotchLook): void {
    if (before !== 'bank' || saidBack || deps.asleep() || !watchingOn()) return;
    if (inbox.present('look-back', async (stage) => {
      stage.surface.act({ gesture: 'blink' });
      await stage.wait(550);
      await stage.say(['I am back. I saw nothing in there.'], 2600);
    })) saidBack = true;
  }

  /** The first time it looks away for a reason, it says why. After that the eyes say it. */
  function explain(look: NotchLook): void {
    if (look !== 'password' && look !== 'bank') return;
    if (said.has(look) || deps.asleep()) return;
    const words = look === 'password' ? 'A password. I am not looking.' : 'Your bank. I look away in here.';
    if (inbox.present(`look-${look}`, (stage) => stage.say([words], 2400, { mood: 'away' }))) said.add(look);
  }

  port.onEvent((sidecarId, event) => {
    if (stopped || event.event_type !== NOTCH_WHERE_EVENT) return;
    const read = parseNotchWhere(event.payload);
    if (!read) return;
    // Kept past this desktop app's going: the local desktop path asks it (never-list.ts).
    rememberNeverList(sidecarId, read.never);
    // A desktop app just started may speak before it hears of the pause (S11). While asleep or not watching,
    // what it says is taken as held back, whatever it carries: no title, no site, no look is kept.
    const told = read.paused || deps.asleep() || !watchingOn() ? { ...read, title: '', site: '', look: '' as NotchLook, paused: true } : read;
    const binary = event.binary as { type?: string; mime_type?: string; data?: unknown } | undefined;
    let came: 'with this event' | 'kept from before' | 'refused (not a PNG, or too large)' | null = null;
    let icons = iconsOf.get(sidecarId);
    if (!icons) { icons = new Map(); iconsOf.set(sidecarId, icons); }
    if (told.iconKey && binary?.type === 'inline' && typeof binary.data === 'string') {
      const url = notchIconUrl(`data:image/png;base64,${binary.data}`);
      came = url ? 'with this event' : 'refused (not a PNG, or too large)';
      if (url) {
        icons.delete(told.iconKey);
        icons.set(told.iconKey, url);
        while (icons.size > NOTCH_ICONS_KEPT) icons.delete(icons.keys().next().value!);
      }
    } else if (told.iconKey && icons.has(told.iconKey)) {
      // Named again: kept the longest, as the desktop app counts it (it sends the picture again only for one
      // it has not named for a while).
      const url = icons.get(told.iconKey)!;
      icons.delete(told.iconKey);
      icons.set(told.iconKey, url);
      came = 'kept from before';
    }
    const before = looks.get(sidecarId) ?? '';
    // A site held back while paused is not a site left: the one before the pause is what a site is compared with.
    const siteBefore = front === sidecarId ? sites.get(sidecarId) ?? '' : '';
    const stillBefore = front === sidecarId ? seen.get(sidecarId)?.still : undefined;
    const { iconKey, ...rest } = told;
    seen.set(sidecarId, { ...rest, icon: iconKey ? icons.get(iconKey) ?? null : null });
    front = sidecarId;
    refresh();
    const shown = here();
    const mood = face();
    iconLine(deps.asleep() ? 'no app (asleep)'
      : mood === 'closed' ? 'no app (not watching it)'
        : mood === 'away' ? 'no app (looking away)'
          : !shown?.app ? 'no app (none in front)'
            : shown.icon ? `an icon (${came ?? 'kept from before'})`
              : told.paused ? 'no icon (held back while paused or not watching)'
                : !iconKey ? 'no icon (the desktop app named none)'
                  : came === 'refused (not a PNG, or too large)' ? 'no icon (the picture sent was refused: not a PNG, or too large)'
                    : 'no icon (the one named was never sent here, or was let go)', shown?.icon ?? null);
    if (!told.paused) {
      sites.set(sidecarId, told.site);
      if (told.site !== siteBefore && !deps.asleep()) {
        try { deps.arrived?.(told.site); } catch (error) { log(`[notch] hearing of a site failed: ${error instanceof Error ? error.message : String(error)}`); }
      }
    }
    if (told.still !== stillBefore) {
      try { deps.hands?.(told.still); } catch (error) { log(`[notch] hearing of still hands failed: ${error instanceof Error ? error.message : String(error)}`); }
    }
    if (!told.paused) looks.set(sidecarId, told.look);
    if (!told.paused && told.look !== before) {
      // What changed, never what is on the screen.
      log(`[notch] that machine is ${told.look ? `looking away (${told.look})` : 'watching again'}`);
      explain(told.look);
      // Looking again, after having looked away by itself.
      if (!told.look) back(before as NotchLook);
    }
  });
  port.onSidecarDisconnected?.((sidecarId) => {
    const wasFront = front === sidecarId;
    seen.delete(sidecarId);
    sites.delete(sidecarId);
    looks.delete(sidecarId);
    // It sends every picture again when it comes back (a new connection).
    iconsOf.delete(sidecarId);
    if (front === sidecarId) front = seen.keys().next().value ?? null;
    refresh();
    // The machine the person was at is gone: nobody is at it.
    if (wasFront) { try { deps.hands?.(true); } catch { /* told as well as it can be */ } }
  });

  function row(): NotchBlock {
    const now = here();
    const say: NotchPart[] = deps.asleep() || face() === 'closed' ? ['I am ', em('not watching'), ' right now.']
      : face() === 'away' ? ['I am ', em('looking away'), '.']
        : now?.site ? ['I see ', em(now.site), ', in ', now.name, '.']
          : now?.app ? ['I see ', em(now.name), '.'] : ['I see ', em('no app'), ' in front.'];
    return { kind: 'row', id: 'see', say, go: true };
  }

  /** What "never watch" would be about: the site when one is known, else the app. Null when nothing is in front. */
  function subject(now: Seen | null): { entry: string; label: string; listed: boolean } | null {
    if (!now?.app) return null;
    // An app that is on the list is offered first: taking it off is the only thing to do about it.
    if (now.never.includes(now.app)) return { entry: now.app, label: now.name, listed: true };
    if (now.site) {
      // On the list as part of a bigger site ("google.com" for mail.google.com):
      // what can be taken off is the entry that is there, by its own name.
      const covering = now.never.find((entry) => entry.startsWith(NOTCH_SITE_MARK)
        && (now.site === entry.slice(NOTCH_SITE_MARK.length) || now.site.endsWith(`.${entry.slice(NOTCH_SITE_MARK.length)}`)));
      if (covering) return { entry: covering, label: covering.slice(NOTCH_SITE_MARK.length), listed: true };
      return { entry: NOTCH_SITE_MARK + now.site, label: now.site, listed: false };
    }
    return { entry: now.app, label: now.name, listed: false };
  }

  /** The sheet's blocks for the state as it stands. */
  function blocks(): NotchBlock[] {
    const now = here();
    const asleep = deps.asleep();
    const name = now?.name ?? '';
    const about = subject(now);
    const lead = asleep || !watchingOn() || now?.look === 'never' ? 'Not watching'
      : now?.look ? 'Looking away'
        : now?.site ? `${now.site}, in ${name}`
          : now?.app ? name : 'No app in front';
    const small: NotchPart[] = asleep ? ['I am asleep. I see nothing until you wake me.']
      : !watchingOn() ? ['Watching is switched off in the settings. I see nothing.']
        : now?.look === 'never' ? ['You told me never to watch ', em(about?.label ?? name), '.']
          : now?.look === 'password' ? ['A password is being typed. Banks and passwords are never read. I look away by myself.']
            : now?.look === 'bank' ? ['This looks like your bank. Banks and passwords are never read. I look away by myself.']
              : now?.app ? [...(now.title ? [em(now.title), '. '] : []), 'I look at this screen about every 15 seconds, when it has changed, and read the text on it.']
                : ['Nothing I can name is in front.'];
    const never = (now?.never ?? []).map((entry) => (entry.startsWith(NOTCH_SITE_MARK) ? entry.slice(NOTCH_SITE_MARK.length) : entry));
    const buttons = [
      // Watching is switched off: the way back on is here.
      ...(!asleep && !watchingOn() && deps.openEyes ? [{ id: 'watch', label: 'Open my eyes' }] : []),
      ...(asleep ? [] : [{ id: 'sleep', label: 'Sleep' }]),
      ...(about && !asleep ? [{ id: 'never', label: about.listed ? `Watch ${about.label} again` : `Never watch ${about.label}` }] : []),
    ];
    return [
      { kind: 'row', lead, say: small },
      ...(never.length ? [{ kind: 'note' as const, say: ['Never watching: ', em(never.join(', ')), '.'] satisfies NotchPart[] }] : []),
      ...(buttons.length ? [{ kind: 'buttons' as const, buttons }] : []),
      { kind: 'note', say: ['Eyes open means I am watching. Eyes closed means I see nothing.'] },
    ];
  }

  async function see(stage: NotchStage): Promise<void> {
    for (;;) {
      const answer = await stage.sheet(['What I see'], blocks(), { mood: deps.asleep() ? 'closed' : face() === 'idle' ? 'look' : face() });
      if (answer.act !== 'button') return;
      if (answer.button === 'sleep') {
        // Sleeping takes the notch: this sheet ends under it.
        deps.sleep();
        return;
      }
      if (answer.button === 'watch' && deps.openEyes) {
        let sees: boolean | null = null;
        try { sees = await deps.openEyes(); } catch (error) {
          if (error instanceof NotchStageEnded) throw error;
          log(`[notch] watching could not be switched on: ${error instanceof Error ? error.message : String(error)}`);
        }
        refresh();
        if (sees !== true) await stage.say([sees === null ? 'I cannot switch that from here. It is in the dashboard, under Settings.' : 'Watching is on, but desktop control is off in the dashboard, so I still see nothing.'], 4200, { mood: 'careful' });
        continue;
      }
      if (answer.button === 'never') {
        const machine = front;
        const about = subject(here());
        if (!machine || !about) continue;
        const watch = about.listed;
        try {
          // `app` holds the entry: a program's name, or a site with its mark.
          const reply = await port.dispatchRPC(machine, NOTCH_NEVER_WATCH_RPC, { app: about.entry, watch });
          const list = (reply as { never?: unknown } | null)?.never;
          // The desktop app answers with its list and sends the new state too.
          // Until that arrives the sheet shows the answer.
          const current = seen.get(machine);
          if (current && Array.isArray(list)) {
            current.never = [...new Set(list.map(notchNeverEntry).filter(Boolean))];
            rememberNeverList(machine, current.never);
            const off = current.never.includes(current.app) || notchNeverHasSite(current.never, current.site);
            if (off) current.look = 'never';
            else if (current.look === 'never') current.look = '';
            refresh();
          }
        } catch (error) {
          if (error instanceof NotchStageEnded) throw error;
          log(`[notch] the "never watch" list could not be changed: ${error instanceof Error ? error.message : String(error)}`);
          await stage.say(['That could not be changed on this computer. Nothing is different.'], 3000, { mood: 'sorry', mark: 'fail' });
        }
      }
    }
  }

  function mayKeep(sidecarId: string, app?: string | null, taken = false): boolean {
    if (deps.asleep()) return false;
    const now = seen.get(sidecarId);
    if (!now) return true;
    // Held back while paused: what is in front is not known, so nothing is kept.
    if (now.paused) return false;
    if (now.look && !(taken && app)) return false;
    const key = notchAppKey(app);
    return !(key && now.never.includes(key));
  }

  refresh();
  return {
    face, refresh, row, see, mayKeep,
    still: () => here()?.still === true,
    front() {
      const now = here();
      if (deps.asleep() || face() !== 'idle' || !now?.app || !now.name) return null;
      return { name: now.name, site: now.site };
    },
    frontTitle() {
      const now = here();
      if (deps.asleep() || face() !== 'idle' || !now?.app || !now.name || now.look) return null;
      return now.title || null;
    },
    onDesktop() {
      const now = here();
      return now?.app && !now.paused ? whereIsDesktop(now.app, now.title) : null;
    },
    stop() { stopped = true; },
  };
}

/** What the part that knows where the person is is given of the product. */
export interface NotchWhereGiven extends Pick<NotchWhereDeps, 'watching' | 'openEyes'> {
  port: NotchWherePort;
  /** The product's pause: a "go to sleep" from the sheet pauses through it. */
  sleep?: () => void;
}

/**
 * Where the person is, and whether Jarvis is looking (pass 6), as a feature of the notch (./feature.ts). Made
 * before the asks and the pause, which both show what it knows. Absent on a brain no desktop app tells it to.
 */
export function notchWhereFeature(given: NotchWhereGiven | undefined): NotchFeatureDef<'where'> {
  return {
    id: 'where',
    wants: ['mail', 'presence'],
    make(ctx) {
      if (!given) return null;
      const api = attachNotchWhere(ctx.surface, ctx.inbox, given.port, {
        asleep: () => ctx.paused(),
        sleep: () => given.sleep?.(),
        watching: given.watching,
        openEyes: given.openEyes,
        // Coming to Gmail is where a prepared reply speaks up (pass 7).
        arrived: (site) => ctx.use('mail')?.arrived(site),
        // Their hands: still, away, back, the first time today (pass 8).
        hands: (still) => ctx.use('presence')?.hands(still),
        log: ctx.log,
      });
      return { api, stop: () => api.stop() };
    },
  };
}
