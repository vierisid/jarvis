/**
 * Managed mode: a hosted brain whose team is kept by the hosting control
 * plane (docs/peers/README.md, "Managed mode").
 *
 * Talking to other people's Jarvises is a feature of hosted Jarvis only, and
 * this is the only way it runs. A hosted brain has no person at its machine
 * to make or join an organisation, read a code, type a name or sign in in a
 * browser. So when the system config carries a `usejarvis_collab` block, and
 * the notch is on, hosting does those parts:
 *
 *   - THE ENGINE is the one that comes with Jarvis (`collab-jarvis`,
 *     ./connector/main.ts), unless hosting names another
 *     (`engine_path`). It talks through hosting's relays (`server_url`), and
 *     is never downloaded here.
 *   - SIGNING IN is done by the brain, with no browser and no question. The
 *     engine asks to open its authorization page as always. When that page
 *     is exactly the one hosting named (`authorize_url`), the brain hands it
 *     to hosting in a signed request (`login_url`), and hosting answers with
 *     the address of the engine's own waiting door on this machine, which
 *     the brain then knocks on. No other page is sent anywhere.
 *   - WHO IS IN THE TEAM is decided in the hosting dashboard. Hosting links
 *     the devices and vouches for their keys; the engine trusts those vouches
 *     (COLLAB_TRUST_CONTROL_PLANE_VOUCHES=1 on every run of it). The engine's
 *     list of contacts decides who can be reached. The roster
 *     (`roster_url`) only gives them names: a vouched contact arrives with
 *     none.
 *   - A DOORBELL (POST /api/webhooks/usejarvis/collab, signed with
 *     `doorbell_secret`) says that the team changed: the roster is read again
 *     and the engine asks its server for its contacts.
 *
 * What stays as it is: every dialog of the engine about a message, a request,
 * a result or a rule goes to the person on the notch, and only their answer
 * goes back (rule 1). The two the brain answers here are the sign-in's own,
 * and only for hosting's server and hosting's page.
 */
import { INSTANCE_SIGNATURE_HEADER, signWithSecret, verifyWithSecret } from '../integrations/google-signature.ts';
import type { JarvisConfig } from '../config/types.ts';
import { PEER_READ_MS, engineErrorCode } from './link.ts';
import type { PeerDecision, PeerLink } from './link.ts';
import { peerPlain } from './notes.ts';
import { readBoundedText } from '../util/bounded-body.ts';

export interface ManagedCollab {
  serverUrl: string;
  instanceId: string;
  authorizeUrl: string;
  loginUrl: string;
  rosterUrl: string;
  secret: string;
  doorbellSecret: string;
  /** The engine hosting named, or null for the one that comes with Jarvis. */
  enginePath: string | null;
}

/** The keystore a managed engine uses: a file in its own folder. A headless server has no desktop keychain. */
export const MANAGED_KEYSTORE = 'file';
/** How far a doorbell's `at` may be from now. */
export const MANAGED_DOORBELL_SKEW_MS = 5 * 60_000;
/** The most a doorbell's body may be. */
export const MANAGED_DOORBELL_MAX_BYTES = 4096;
/** How often the roster is read when nothing rang (with about a quarter of jitter). */
export const MANAGED_ROSTER_EVERY_MS = 10 * 60_000;
/** The first wait before a sign-in that did not finish is tried again, and the longest. */
export const MANAGED_LOGIN_FIRST_MS = 5_000;
export const MANAGED_LOGIN_MAX_MS = 5 * 60_000;
/**
 * The longest wait after a refusal that waiting will not mend (401, 403, 404
 * after the first half hour, a server that is not hosting's): something is wrong with the instance's
 * setup, and it is said once in the log.
 */
export const MANAGED_LOGIN_HARD_MAX_MS = 60 * 60_000;
/**
 * How long after the first 404 since the last sign-in (kept across restarts)
 * a 404 is tried again at the normal pace: hosting
 * starts the brain before it marks the instance active, and answers 404 "no
 * active instance" meanwhile (owner, 10 Dec 2026). After it, a 404 is a
 * refusal that waiting will not mend.
 */
export const MANAGED_LOGIN_404_SOFT_MS = 30 * 60_000;
/** How much each wait is moved, either way, so that a fleet does not ask at the same moment. */
export const MANAGED_JITTER = 0.25;
/**
 * How long one sign-in may take, all of it. Longer than the engine's own
 * five minutes for its login (LOGIN_WAIT_MS in the engine), so that a try
 * again never starts a second login while the first is still alive there.
 */
export const MANAGED_LOGIN_MS = 6 * 60_000;
/** The least time between two roster reads and syncs that a doorbell caused. */
export const MANAGED_RING_GAP_MS = 10_000;
/**
 * Hosting's answer (409, these words exactly) when the engine's device was
 * revoked or replaced at the relays: the engine must make a new one.
 */
export const MANAGED_DEVICE_GONE = 'device is no longer usable; the engine must make a new one';
/** At most one new device in this long. */
export const MANAGED_DEVICE_RESET_EVERY_MS = 60 * 60_000;
/** The most of hosting's answer to a sign-in that is read. */
export const MANAGED_LOGIN_ANSWER_MAX_BYTES = 16 * 1024;
/** One request to hosting, and the knock on the engine's door (which waits for the engine's own token exchange). */
export const MANAGED_REQUEST_MS = 15_000;
export const MANAGED_CALLBACK_MS = 60_000;
/** The most of a roster that is read. */
export const MANAGED_ROSTER_MAX_BYTES = 1024 * 1024;
export const MANAGED_ROSTER_MAX_PEOPLE = 2000;
/** The longest name a teammate is given here: as long as one the owner types (src/notch/people.ts). */
export const MANAGED_NAME_MAX = 40;

const HEX64 = /^[0-9a-f]{64}$/i;
const DEVICE_ID = /^[A-Za-z0-9_-]{22}$/;

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** An address hosting may be reached at: https, or this machine itself (a test, a local stack). */
function reachable(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.protocol === 'https:') return url;
    if (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]')) return url;
    return null;
  } catch {
    return null;
  }
}

/**
 * The block, checked. All of it or none: a block with a field missing or of
 * the wrong shape is no block, and nothing of the peers runs.
 */
export function readManagedCollab(config: Pick<JarvisConfig, 'usejarvis_collab'>): ManagedCollab | null {
  const block = config.usejarvis_collab;
  if (!block || typeof block !== 'object' || Array.isArray(block)) return null;
  const managed: ManagedCollab = {
    serverUrl: str(block.server_url),
    instanceId: str(block.instance_id),
    authorizeUrl: str(block.authorize_url),
    loginUrl: str(block.login_url),
    rosterUrl: str(block.roster_url),
    secret: str(block.secret),
    doorbellSecret: str(block.doorbell_secret),
    enginePath: block.engine_path === undefined ? null : str(block.engine_path),
  };
  if (!managed.instanceId || managed.instanceId.length > 128) return null;
  if (!HEX64.test(managed.secret) || !HEX64.test(managed.doorbellSecret)) return null;
  if (managed.enginePath !== null && !managed.enginePath.startsWith('/')) return null;
  for (const url of [managed.serverUrl, managed.authorizeUrl, managed.loginUrl, managed.rosterUrl]) if (!reachable(url)) return null;
  return managed;
}

/** The COLLAB_ names fixed on every run of a managed engine, its short reads too (./engine-process.ts). */
export function managedEnginePins(managed: ManagedCollab): Record<string, string> {
  return {
    COLLAB_SERVER_URL: managed.serverUrl,
    // Contacts hosting links are trusted without a code and without a dialog. A run without it would fall back
    // to the stored setting (off), and the reads would show every teammate as unverified.
    COLLAB_TRUST_CONTROL_PLANE_VOUCHES: '1',
    COLLAB_KEYSTORE: MANAGED_KEYSTORE,
  };
}

/** True when a page the engine asks to open is hosting's authorization page: the same origin and path, exactly. */
export function managedAuthorizeMatches(managed: ManagedCollab, url: string): boolean {
  const want = reachable(managed.authorizeUrl);
  let got: URL;
  try { got = new URL(url); } catch { return false; }
  if (!want || got.username || got.password || got.hash) return false;
  return got.origin === want.origin && got.pathname === want.pathname;
}

export type ManagedLoginDone =
  | { ok: true }
  /**
   * not_ours: the page is not hosting's, and nothing was sent. refused:
   * hosting said no (`status`, `error`). unreachable: hosting did not answer.
   * bad_answer: what it answered is not a way back to the engine's door.
   * callback: the engine's door did not take it.
   */
  | { ok: false; why: 'not_ours' | 'refused' | 'unreachable' | 'bad_answer' | 'callback'; status?: number; error?: string };

/** A signed POST to hosting, with the instance and the moment inside the signed bytes. */
async function signedPost(managed: ManagedCollab, url: string, fields: Record<string, unknown>, get: typeof fetch, now: () => number): Promise<Response> {
  const body = JSON.stringify({ instanceId: managed.instanceId, at: new Date(now()).toISOString(), ...fields });
  return get(url, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', [INSTANCE_SIGNATURE_HEADER]: signWithSecret(managed.secret, body) },
    body,
    signal: AbortSignal.timeout(MANAGED_REQUEST_MS),
  });
}

/** Hosting's word for why it said no: a few plain words, for the log. Read under a cap. */
async function refusal(response: Response): Promise<string> {
  const read = await readBoundedText(response, 4096);
  if (!read.ok) return '';
  try {
    const parsed = JSON.parse(read.text) as { error?: unknown };
    return typeof parsed.error === 'string' ? peerPlain(parsed.error, 160) : '';
  } catch {
    return '';
  }
}

/** A wait moved by up to a quarter either way. */
export function jittered(ms: number, random: () => number = Math.random): number {
  return Math.max(0, Math.round(ms * (1 - MANAGED_JITTER + 2 * MANAGED_JITTER * random())));
}

/**
 * The engine's own door on this machine, as the page names it: exactly one
 * `redirect_uri`, plain http to 127.0.0.1 with a port, path /callback and
 * nothing else; and exactly one `state`. Null when the page does not have both.
 */
function pageDoor(page: URL): { door: URL; state: string } | null {
  const doors = page.searchParams.getAll('redirect_uri');
  const states = page.searchParams.getAll('state');
  if (doors.length !== 1 || states.length !== 1 || !states[0]) return null;
  let door: URL;
  try { door = new URL(doors[0]!); } catch { return null; }
  if (door.protocol !== 'http:' || door.hostname !== '127.0.0.1' || !door.port || door.pathname !== '/callback' || door.search || door.hash || door.username || door.password) return null;
  return { door, state: states[0] };
}

/**
 * Completes the engine's sign-in for it. `url` is the page the engine asked
 * to open. Nothing is sent when it is not hosting's page.
 */
export async function managedLogin(managed: ManagedCollab, url: string, options: { fetch?: typeof fetch; now?: () => number; signal?: AbortSignal } = {}): Promise<ManagedLoginDone> {
  if (!managedAuthorizeMatches(managed, url)) return { ok: false, why: 'not_ours' };
  // A page that does not name the engine's door and its state exactly once is not the engine's sign-in.
  const named = pageDoor(new URL(url));
  if (!named) return { ok: false, why: 'not_ours' };
  if (options.signal?.aborted) return { ok: false, why: 'callback' };
  const get = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await signedPost(managed, managed.loginUrl, { authorizeUrl: url }, get, options.now ?? Date.now);
  } catch {
    return { ok: false, why: 'unreachable' };
  }
  if (response.status !== 200) return { ok: false, why: 'refused', status: response.status, error: await refusal(response) };
  const answer = await readBoundedText(response, MANAGED_LOGIN_ANSWER_MAX_BYTES);
  if (!answer.ok) return { ok: false, why: 'bad_answer' };
  let redirect: URL;
  try {
    const parsed = JSON.parse(answer.text) as { redirect?: unknown };
    redirect = new URL(typeof parsed.redirect === 'string' ? parsed.redirect : '');
  } catch {
    return { ok: false, why: 'bad_answer' };
  }
  // The way back goes to the engine's own door on this machine, the one it named in the page, with the page's state.
  if (redirect.protocol !== 'http:' || redirect.username || redirect.password || redirect.hash) return { ok: false, why: 'bad_answer' };
  if (redirect.origin !== named.door.origin || redirect.pathname !== named.door.pathname) return { ok: false, why: 'bad_answer' };
  const states = redirect.searchParams.getAll('state');
  if (states.length !== 1 || states[0] !== named.state) return { ok: false, why: 'bad_answer' };
  // Stopped meanwhile: nothing is knocked on.
  if (options.signal?.aborted) return { ok: false, why: 'callback' };
  try {
    // Answered once the engine has exchanged the code for its tokens.
    const told = await get(redirect.toString(), { redirect: 'manual', signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(MANAGED_CALLBACK_MS)]) : AbortSignal.timeout(MANAGED_CALLBACK_MS) });
    return told.status < 400 ? { ok: true } : { ok: false, why: 'callback', status: told.status };
  } catch {
    return { ok: false, why: 'callback' };
  }
}

export interface ManagedRosterPerson { deviceId: string; name: string; orgs: string[] }
export interface ManagedRoster {
  /** This instance's own device, as hosting knows it. */
  deviceId: string | null;
  orgs: { id: string; name: string }[];
  people: ManagedRosterPerson[];
}

/**
 * A name from outside, made safe as one the owner types is (src/notch/people.ts,
 * peopleName), after NFKC: fullwidth and other compatibility forms become the
 * letters they stand for.
 */
export function managedName(text: string): string {
  return peerPlain(text.normalize('NFKC'), MANAGED_NAME_MAX).replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim();
}

/** Letters of other scripts that look like Latin ones, and digits that look like letters. Lower case: the key is folded first. */
const LOOK_ALIKE: Record<string, string> = {
  // Cyrillic
  '\u0430': 'a', '\u0431': 'b', '\u0432': 'b', '\u0435': 'e', '\u0451': 'e', '\u043a': 'k', '\u043c': 'm', '\u043d': 'h', '\u043e': 'o',
  '\u0440': 'p', '\u0441': 'c', '\u0442': 't', '\u0443': 'y', '\u0445': 'x', '\u0456': 'i', '\u0457': 'i', '\u0458': 'j', '\u0455': 's',
  '\u0501': 'd', '\u04cf': 'l', '\u0261': 'g', '\u044c': 'b', '\u0475': 'v', '\u051b': 'q', '\u051d': 'w',
  // Greek
  '\u03b1': 'a', '\u03b2': 'b', '\u03b5': 'e', '\u03b7': 'n', '\u03b9': 'i', '\u03ba': 'k', '\u03bd': 'v', '\u03bf': 'o', '\u03c1': 'p',
  '\u03c4': 't', '\u03c5': 'u', '\u03c7': 'x', '\u03bc': 'u', '\u03c9': 'w', '\u03b6': 'z',
  // Digits and marks read as letters
  '0': 'o', '1': 'l', '|': 'l',
};

/**
 * What a name looks like, for telling two names apart: NFKC, marks taken off,
 * folded to lower case, look-alike letters of Cyrillic and Greek (and digits
 * that look like letters) read as the Latin ones, the space and the marks
 * between words made one space. Two names with the same key look the same.
 */
export function managedNameKey(name: string): string {
  const plain = name.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return [...plain].map((one) => LOOK_ALIKE[one] ?? one).join('').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Two names that can be taken for each other: the same key, or one is the other's first words. */
export function managedNamesClash(a: string, b: string): boolean {
  const x = managedNameKey(a);
  const y = managedNameKey(b);
  if (!x || !y) return false;
  return x === y || y.startsWith(`${x} `) || x.startsWith(`${y} `);
}

/** The roster as hosting answers it, checked. Null when it is not one. An entry that does not check is left out. */
export function parseManagedRoster(raw: unknown): ManagedRoster | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const doc = raw as Record<string, unknown>;
  if (!Array.isArray(doc.orgs) || !Array.isArray(doc.people)) return null;
  const orgs: ManagedRoster['orgs'] = [];
  for (const one of doc.orgs.slice(0, 200)) {
    const org = (one && typeof one === 'object' ? one : {}) as Record<string, unknown>;
    const id = str(org.id);
    const name = peerPlain(str(org.name), 60);
    if (id && name && id.length <= 128 && !orgs.some((known) => known.id === id)) orgs.push({ id, name });
  }
  const people: ManagedRosterPerson[] = [];
  for (const one of doc.people.slice(0, MANAGED_ROSTER_MAX_PEOPLE)) {
    const person = (one && typeof one === 'object' ? one : {}) as Record<string, unknown>;
    const deviceId = str(person.deviceId);
    const name = managedName(str(person.name));
    if (!DEVICE_ID.test(deviceId) || !name || people.some((known) => known.deviceId === deviceId)) continue;
    const memberOf = Array.isArray(person.orgs) ? person.orgs.filter((id): id is string => typeof id === 'string' && orgs.some((org) => org.id === id)) : [];
    people.push({ deviceId, name, orgs: [...new Set(memberOf)] });
  }
  const own = str(doc.deviceId);
  return { deviceId: DEVICE_ID.test(own) ? own : null, orgs, people };
}

export type ManagedRosterRead = { ok: true; roster: ManagedRoster } | { ok: false; why: 'unreachable' | 'refused' | 'bad_answer'; status?: number; error?: string };

/** Reads the team from hosting. */
export async function readManagedRoster(managed: ManagedCollab, options: { fetch?: typeof fetch; now?: () => number } = {}): Promise<ManagedRosterRead> {
  let response: Response;
  try {
    response = await signedPost(managed, managed.rosterUrl, {}, options.fetch ?? fetch, options.now ?? Date.now);
  } catch {
    return { ok: false, why: 'unreachable' };
  }
  if (response.status !== 200) return { ok: false, why: 'refused', status: response.status, error: await refusal(response) };
  try {
    const read = await readBoundedText(response, MANAGED_ROSTER_MAX_BYTES);
    if (!read.ok) return { ok: false, why: 'bad_answer' };
    const roster = parseManagedRoster(JSON.parse(read.text));
    return roster ? { ok: true, roster } : { ok: false, why: 'bad_answer' };
  } catch {
    return { ok: false, why: 'bad_answer' };
  }
}

export type ManagedDoorbellVerdict = 'ok' | 'bad_signature' | 'bad_body' | 'stale' | 'replayed';

/**
 * Checks a doorbell from hosting: the signature over the exact bytes, by
 * bytes and in constant time, then the body, then its moment. Nothing in it
 * is data: the worst a forged one could do is an early read.
 */
export function checkManagedDoorbell(secret: string, raw: string, signature: string | null, now: number = Date.now()): ManagedDoorbellVerdict {
  if (!verifyWithSecret(secret, raw, signature)) return 'bad_signature';
  let body: { event?: unknown; at?: unknown };
  try { body = JSON.parse(raw) as typeof body; } catch { return 'bad_body'; }
  if (!body || typeof body !== 'object' || body.event !== 'roster_changed' || typeof body.at !== 'string') return 'bad_body';
  const at = Date.parse(body.at);
  if (!Number.isFinite(at) || Math.abs(now - at) > MANAGED_DOORBELL_SKEW_MS) return 'stale';
  // Hosting puts the moment of each ring in it, so each one this instance takes is newer than the last.
  // A ring that is not is one that was taken already, sent again by somebody who saw it.
  if (at <= lastRing) return 'replayed';
  lastRing = at;
  return 'ok';
}

/** The moment of the last ring that was taken: one brain is one instance. */
let lastRing = 0;
/** For tests: forget the last ring. */
export function forgetManagedRings(): void { lastRing = 0; }

/** What the doorbell route rings. Set by the brain while managed peers run (src/daemon/notch-wiring.ts). */
let doorbell: (() => void) | null = null;
export function setManagedDoorbell(ring: (() => void) | null): void { doorbell = ring; }
/** Rings it. False when nothing listens (the notch is off, or this brain is not managed). */
export function ringManagedDoorbell(): boolean {
  if (!doorbell) return false;
  try { doorbell(); } catch { /* the listener's own fault */ }
  return true;
}

export interface ManagedPeersOptions {
  link: PeerLink;
  /** The least time between two roster reads and syncs that a doorbell caused. For tests; MANAGED_RING_GAP_MS otherwise. */
  ringGapMs?: number;
  random?: () => number;
  /** The block as it stands now: its secrets and addresses may be rotated under a running brain. */
  config: () => ManagedCollab | null;
  fetch?: typeof fetch;
  log?: (line: string) => void;
  now?: () => number;
  /** For tests: other clocks, and no timer of its own. */
  rosterEveryMs?: number;
  loginFirstMs?: number;
  loginMaxMs?: number;
  loginHardMaxMs?: number;
  /** For tests; MANAGED_LOGIN_404_SOFT_MS otherwise. */
  login404SoftMs?: number;
  /**
   * Where the time of the first 404 since the last sign-in is kept, so that it outlives a restart (./setup.ts: a
   * file in the brain's folder). Null clears it. Without it, it is kept in memory only.
   */
  notFound?: { get(): number | null; set(at: number | null): void };
  /**
   * Gives the engine a new device: stops it, sets its folder aside and starts
   * it again (./setup.ts). Called only on hosting's MANAGED_DEVICE_GONE, at
   * most once an hour. Without it, that answer is a refusal like any other.
   */
  newDevice?: () => Promise<boolean>;
  noClock?: boolean;
}

/**
 * Keeps a managed brain signed in and its team named.
 *
 * Signs in at start and whenever the engine says it is signed out (the
 * first time, after a long time away, the 90-day sign-in), and tries again
 * a little later each time it does not finish: hosting refuses a new device
 * for a moment while it removes an old one. Reads the roster at start, every
 * ten minutes, and when the doorbell rings.
 */
export class ManagedPeers {
  private started = false;
  private stopped = false;
  private signing: Promise<boolean> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private tick: ReturnType<typeof setTimeout> | null = null;
  private wait: number;
  /** The longest wait now: higher after a refusal that waiting will not mend. */
  private ceiling: number;
  private warned = false;
  /** Aborted at stop: nothing is knocked on, and nothing more is sent, after it. */
  private readonly stopping = new AbortController();
  /** A page that is being handed to hosting now. A second one meanwhile is not sent. */
  private paging = false;
  /** The doorbell's work: one running, one waiting at most. */
  private ringing: Promise<void> | null = null;
  private dirty = false;
  private lastRing = Number.NEGATIVE_INFINITY;
  /** Counts the roster reads, so that an answer to an older read never lands after a newer one. */
  private rosterGeneration = 0;
  private readonly ringHook = (): void => { void this.ring(); };
  /** When the engine was last given a new device. */
  private lastReset = Number.NEGATIVE_INFINITY;
  /** When the first 404 since the last sign-in came, where nothing keeps it (tests, and a brain with no folder). */
  private notFoundAt: number | null = null;
  private readonly log: (line: string) => void;
  private readonly random: () => number;

  constructor(private readonly options: ManagedPeersOptions) {
    this.wait = options.loginFirstMs ?? MANAGED_LOGIN_FIRST_MS;
    this.ceiling = options.loginMaxMs ?? MANAGED_LOGIN_MAX_MS;
    this.log = options.log ?? (() => { /* quiet */ });
    this.random = options.random ?? Math.random;
  }

  private firstNotFound(): number | null {
    if (!this.options.notFound) return this.notFoundAt;
    try { return this.options.notFound.get() ?? this.notFoundAt; } catch { return this.notFoundAt; }
  }

  private keepNotFound(at: number | null): void {
    this.notFoundAt = at;
    try { this.options.notFound?.set(at); } catch { this.log('[peers] when hosting first answered 404 could not be kept'); }
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const { link } = this.options;
    link.manage();
    link.onChange(() => this.check());
    // Hosting's doorbell (/api/webhooks/usejarvis/collab) rings this one while it runs.
    setManagedDoorbell(this.ringHook);
    void this.roster();
    if (!this.options.noClock) this.schedule();
    this.check();
  }

  stop(): void {
    this.stopped = true;
    this.stopping.abort();
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (this.tick) { clearTimeout(this.tick); this.tick = null; }
    if (doorbell === this.ringHook) setManagedDoorbell(null);
  }

  /** The roster every ten minutes or so, each wait moved a little. */
  private schedule(): void {
    this.tick = setTimeout(() => {
      this.tick = null;
      if (this.stopped) return;
      void this.roster().then(() => this.options.link.refresh()).finally(() => { if (!this.stopped) this.schedule(); });
    }, jittered(this.options.rosterEveryMs ?? MANAGED_ROSTER_EVERY_MS, this.random));
    (this.tick as { unref?: () => void }).unref?.();
  }

  /**
   * The doorbell: the team changed. The roster is read again and the engine
   * asks its server for its contacts. However often it rings, one of these
   * runs at a time, one more waits behind it, and two are at least
   * MANAGED_RING_GAP_MS apart.
   */
  ring(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.ringing) { this.dirty = true; return this.ringing; }
    this.ringing = (async () => {
      try {
        do {
          this.dirty = false;
          const gap = this.options.ringGapMs ?? MANAGED_RING_GAP_MS;
          const since = Date.now() - this.lastRing;
          if (since < gap) await new Promise((resolve) => setTimeout(resolve, gap - since));
          if (this.stopped) return;
          this.lastRing = Date.now();
          await this.roster();
          if (this.stopped) return;
          await this.options.link.sync();
        } while (this.dirty && !this.stopped);
      } finally {
        this.ringing = null;
      }
    })();
    return this.ringing;
  }

  /** Reads the roster and gives it to the link. A roster that could not be read leaves the last one standing. */
  async roster(): Promise<boolean> {
    const managed = this.options.config();
    if (!managed || this.stopped) return false;
    const generation = ++this.rosterGeneration;
    const read = await readManagedRoster(managed, { ...(this.options.fetch ? { fetch: this.options.fetch } : {}), ...(this.options.now ? { now: this.options.now } : {}) });
    // A newer read was started meanwhile: its answer is the one that counts, whichever comes back first.
    if (generation !== this.rosterGeneration || this.stopped) return false;
    if (!read.ok) {
      this.log(`[peers] the team's roster could not be read (${read.why}${read.status ? ` ${read.status}` : ''}${read.error ? `: ${read.error}` : ''})`);
      return false;
    }
    this.options.link.useRoster(read.roster);
    return true;
  }

  /** Signs in when the engine is up and not signed in, unless a sign-in is under way or waits for its next try. */
  private check(): void {
    if (this.stopped || this.signing || this.retry) return;
    const account = this.options.link.account();
    if (account.engine !== 'up' || (account.signedIn && account.registered)) return;
    void this.signIn();
  }

  /** One sign-in, with no person and no browser. True when signed in at its end. */
  signIn(): Promise<boolean> {
    if (this.signing) return this.signing;
    this.signing = this.once().finally(() => { this.signing = null; });
    return this.signing;
  }

  private async once(): Promise<boolean> {
    const { link } = this.options;
    const managed = this.options.config();
    if (!managed || this.stopped) return false;
    let why = '';
    /** A refusal that waiting will not mend. */
    let hard = false;
    /** Hosting says the engine's device is gone for good: the engine must make a new one. */
    let gone = false;
    const text = await link.call('account', { action: 'login' }, {
      // Hosting's server, and no other. The block in the system config was the yes, as making an organisation was for its host (retired rule 39).
      server: async (decision: PeerDecision) => {
        const live = this.options.config() ?? managed;
        const server = (() => { try { return new URL(live.serverUrl).host.toLowerCase(); } catch { return ''; } })();
        if (this.stopped) return null;
        if (!server || (decision.host ?? '').toLowerCase() !== server) { why = 'another server'; hard = true; return null; }
        // The link takes no yes sooner than a line could have been read. No key answers this, so it waits that long.
        await new Promise((resolve) => setTimeout(resolve, PEER_READ_MS + 100));
        return this.stopped ? null : { choice: 'yes' };
      },
      // Hosting's page goes to hosting, signed, and its answer to the engine's own door. Any other page goes nowhere.
      page: async (decision: PeerDecision) => {
        // Stopped, or a page is being handed over already: this one is not.
        if (this.stopped || this.paging) return null;
        this.paging = true;
        try {
          // The block as it stands now: a secret rotated by SIGHUP since the sign-in began is the one that signs.
          const live = this.options.config() ?? managed;
          const done = await managedLogin(live, decision.url ?? '', {
            signal: this.stopping.signal,
            ...(this.options.fetch ? { fetch: this.options.fetch } : {}), ...(this.options.now ? { now: this.options.now } : {}),
          });
          if (done.ok && !this.stopped) return {};
          if (!done.ok) {
            why = `${done.why}${done.status ? ` ${done.status}` : ''}${done.error ? `: ${done.error}` : ''}`;
            // A 404 in the first half hour of 404s is hosting not having marked this instance active yet (owner, 10 Dec
            // 2026). Counted from the first one since the last sign-in, kept across restarts, so that a brain that is
            // started again and again still warns (the review of 10 December 2026, P6).
            let early = false;
            if (done.why === 'refused' && done.status === 404) {
              const at = (this.options.now ?? Date.now)();
              let first = this.firstNotFound();
              if (first === null || first > at) { first = at; this.keepNotFound(at); }
              early = at - first < (this.options.login404SoftMs ?? MANAGED_LOGIN_404_SOFT_MS);
            }
            hard = done.why === 'not_ours' || (done.why === 'refused' && done.status !== undefined && done.status !== 409 && done.status !== 429 && done.status < 500 && !(done.status === 404 && early));
            gone = done.why === 'refused' && done.status === 409 && done.error === MANAGED_DEVICE_GONE;
          }
          return null;
        } finally {
          this.paging = false;
        }
      },
    }, MANAGED_LOGIN_MS).then((result) => result.text, () => '');
    if (this.stopped) return false;
    await link.refresh();
    const account = link.account();
    if (account.signedIn && account.registered) {
      this.wait = this.options.loginFirstMs ?? MANAGED_LOGIN_FIRST_MS;
      this.ceiling = this.options.loginMaxMs ?? MANAGED_LOGIN_MAX_MS;
      this.warned = false;
      this.keepNotFound(null);
      this.log('[peers] signed in to the team');
      if (await this.roster()) await link.refresh();
      return true;
    }
    if (this.stopped) return false;
    if (gone && this.options.newDevice) {
      const at = (this.options.now ?? Date.now)();
      if (at - this.lastReset >= MANAGED_DEVICE_RESET_EVERY_MS) {
        this.lastReset = at;
        this.log('[peers] hosting says this device is no longer usable: setting the engine\'s folder aside and making a new device');
        const made = await this.options.newDevice();
        if (this.stopped) return false;
        if (made) {
          // The engine starts again with a new device; when it is up, the link says so and it is signed in (check).
          this.wait = this.options.loginFirstMs ?? MANAGED_LOGIN_FIRST_MS;
          this.retry = setTimeout(() => { this.retry = null; this.check(); }, jittered(this.wait, this.random));
          (this.retry as { unref?: () => void }).unref?.();
          return false;
        }
        this.log('[peers] the engine\'s folder could not be set aside for a new device');
      }
      // A second time within the hour: nothing is reset again, and it waits like any refusal that waiting will not mend.
      hard = true;
    }
    if (hard) {
      this.ceiling = this.options.loginHardMaxMs ?? MANAGED_LOGIN_HARD_MAX_MS;
      // Straight to the long waits: trying again soon changes nothing.
      this.wait = Math.max(this.wait, this.options.loginMaxMs ?? MANAGED_LOGIN_MAX_MS);
      if (!this.warned) {
        this.warned = true;
        this.log(`[peers] WARNING: hosting refused this instance's sign-in (${why}). Retrying slowly, up to once an hour, until it is fixed.`);
      }
    }
    const wait = jittered(this.wait, this.random);
    this.wait = Math.min(this.wait * 2, this.ceiling);
    // The engine's word for it, or ours. Never its prose: that can quote the page.
    const code = engineErrorCode(text);
    this.log(`[peers] the sign-in to the team did not finish (${why || code || (text ? 'not signed in' : 'no answer')}), trying again in ${Math.round(wait / 1000)} s`);
    this.retry = setTimeout(() => { this.retry = null; this.check(); }, wait);
    (this.retry as { unref?: () => void }).unref?.();
    return false;
  }
}
