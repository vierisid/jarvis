/**
 * The collab engine as a child of the brain.
 *
 * Started with the brain, started again when it falls, stopped with it. It
 * gets a data folder of its own inside the brain's, and an environment made
 * here name by name.
 *
 * WHY THE ENVIRONMENT IS MADE AND NOT PASSED ON. The engine decides from its
 * environment whether a person can be asked. A brain started from a coding
 * agent's shell carries that agent's variables, and with them the engine
 * would take itself for a session nobody watches and refuse every dialog.
 * And nothing of the brain's own (its keys, its JARVIS_ settings) is the
 * engine's business. So: the allowlist every child of the brain gets
 * (src/util/subprocess-env.ts), then the few COLLAB_ names set below, and
 * nothing else.
 *
 * The engine's command line reads the same folder as data (./engine-read.ts).
 */
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { filterEnv } from '../util/subprocess-env.ts';
import type { EngineTransport } from './engine-client.ts';

/** Where the engine keeps its keys, its contacts and its mail, inside the brain's data folder. */
export const ENGINE_DATA_FOLDER = join('peers', 'engine');

/** What the person may set for the engine from outside. Passed on as they are. */
const PASSED_ON = ['COLLAB_SERVER_URL', 'COLLAB_KEYSTORE', 'COLLAB_DEVICE_NAME'] as const;
/**
 * What this device calls itself to the server and to whoever it is joined
 * with, unless the person set a name. Left alone, the engine gives the
 * machine's host name, which is nobody's business.
 */
export const ENGINE_DEVICE_NAME = 'Pillow';
/** Needed to reach the desktop's keychain, where the engine prefers to keep the key that locks its keys. */
const KEYCHAIN = ['DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR'] as const;

export function engineDataDir(brainDataDir: string): string {
  return join(brainDataDir, ENGINE_DATA_FOLDER);
}

/**
 * Where the engine keeps the key that locks its keys, when the person did
 * not say: on a Mac and on Linux in its own folder, as a file only its
 * owner can read. Left to itself the engine prefers the desktop's keychain
 * there, and two things follow that are not wanted. Uninstalling removes
 * the brain's data folder and would leave that key behind in the keychain.
 * And a Mac shows a window of its own the first time ("wants to use your
 * keychain"), which no other system does. On Windows the engine keeps it
 * in its own folder already, sealed by Windows, and that is left alone.
 */
export function engineKeystore(platform: string): string | null {
  return platform === 'darwin' || platform === 'linux' ? 'file' : null;
}

/**
 * The environment the engine runs in. Pure, so that what reaches it can be tested.
 *
 * `pinned` is set over whatever the person set: the COLLAB_ names a managed
 * brain fixes for every run of the engine (./managed.ts, managedEnginePins).
 * Only COLLAB_ names are taken from it.
 */
export function engineEnv(base: Record<string, string | undefined>, dataDir: string, platform: string = process.platform, pinned: Record<string, string> = {}): Record<string, string> {
  const env = filterEnv(base);
  for (const name of [...PASSED_ON, ...KEYCHAIN]) {
    const value = base[name];
    if (typeof value === 'string' && value) env[name] = value;
  }
  for (const [name, value] of Object.entries(pinned)) {
    if (/^COLLAB_[A-Z_]+$/.test(name) && typeof value === 'string') env[name] = value;
  }
  // Everything of the engine lives in its own folder, so that removing that folder removes all of it.
  const keystore = engineKeystore(platform);
  if (!env.COLLAB_KEYSTORE && keystore) env.COLLAB_KEYSTORE = keystore;
  if (!env.COLLAB_DEVICE_NAME) env.COLLAB_DEVICE_NAME = ENGINE_DEVICE_NAME;
  env.COLLAB_DATA_DIR = dataDir;
  // Tells the brain that something arrived, the moment it does. The engine that comes with Jarvis
  // always does; one hosting names in engine_path may be another connector, which does it only when asked.
  env.COLLAB_CHANNELS = '1';
  // The notch tells the person. Two voices for one message would be one too many.
  env.COLLAB_DESKTOP_NOTIFY = '0';
  // Nothing may take a request without the person: no unattended work, ever.
  env.COLLAB_UNATTENDED_TASKS = '0';
  // The brain can put a dialog to the person, and says so. Left to find out by itself, the engine
  // takes one dialog that was closed at once (no notch was up to show it) for proof that nobody
  // can ever be asked, and sends no dialog again until it is started anew. A dialog with nobody
  // to show it to is still closed, and a closed dialog still changes nothing.
  env.COLLAB_INTERACTIVE = '1';
  return env;
}

/**
 * The engine that comes with Jarvis: `collab-jarvis` (./connector/main.ts),
 * Jarvis's own collab connector, built on the shared collab connector code
 * (`@collab-mcp/connector-core` and the packages under it, pinned in
 * package.json). Null when its file or that code is not installed.
 */
export const ENGINE_CORE_PACKAGE = '@collab-mcp/connector-core';

export function bundledEnginePath(dir: string = join(import.meta.dir, 'connector')): string | null {
  const main = join(dir, 'main.ts');
  if (!existsSync(main)) return null;
  try {
    Bun.resolveSync(ENGINE_CORE_PACKAGE, dir);
    return main;
  } catch {
    return null;
  }
}

/**
 * How an engine is run. A program is run as it is. A script (the engine
 * that comes with Jarvis) is run by the same Bun the brain runs on, with no
 * .env of any folder read into it: its environment is the one made here.
 */
export function engineCommand(path: string, execPath: string = process.execPath): string[] {
  return /\.(?:[cm]?[jt]s)$/.test(path) ? [execPath, '--no-env-file', path] : [path];
}

/** Reads a pipe to its end, a piece at a time as text. */
export async function readPipe(stream: ReadableStream<Uint8Array>, piece: (text: string) => void | false): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (piece(decoder.decode(value, { stream: true })) === false) return;
    }
  } finally {
    try { reader.releaseLock(); } catch { /* already let go */ }
  }
}

export interface EngineChild {
  transport: EngineTransport;
  pid: number;
  /** Resolves when the program has ended, with its exit code when it gave one. */
  ended: Promise<number | null>;
  stop(): void;
}

export interface EngineStart {
  /** The engine program. */
  path: string;
  /** The brain's data folder. */
  brainDataDir: string;
  env?: Record<string, string | undefined>;
  /** COLLAB_ names set over the environment on this run (./managed.ts). */
  pinned?: Record<string, string>;
  /** What the engine wrote besides its answers. Never content: the engine writes none there. */
  onStderr?: (text: string) => void;
}

/** Starts the engine and gives its line. */
export function startEngine(start: EngineStart): EngineChild {
  const dataDir = engineDataDir(start.brainDataDir);
  // Its own, and nobody else's: the engine refuses a folder others can read.
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const child = Bun.spawn([...engineCommand(start.path), 'mcp'], {
    // In its own folder: the engine notes the folder it was started in as the place it works, and the brain's is not that.
    cwd: dataDir,
    env: engineEnv(start.env ?? process.env, dataDir, process.platform, start.pinned),
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
  });
  const lineListeners: ((line: string) => void)[] = [];
  const closeListeners: (() => void)[] = [];
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    for (const listener of closeListeners) { try { listener(); } catch { /* a listener's own fault */ } }
  };

  let rest = '';
  void readPipe(child.stdout as ReadableStream<Uint8Array>, (text) => {
    rest += text;
    for (;;) {
      const end = rest.indexOf('\n');
      if (end < 0) break;
      const line = rest.slice(0, end);
      rest = rest.slice(end + 1);
      for (const listener of lineListeners) { try { listener(line); } catch { /* a listener's own fault */ } }
    }
  }).catch(() => { /* the pipe broke: the same as the end */ }).then(close);

  void readPipe(child.stderr as ReadableStream<Uint8Array>, (text) => { start.onStderr?.(text); }).catch(() => { /* nothing to read any more */ });

  const ended = child.exited.then((code) => { close(); return typeof code === 'number' ? code : null; }, () => { close(); return null; });

  return {
    pid: child.pid,
    ended,
    transport: {
      send(line) { child.stdin.write(`${line}\n`); void child.stdin.flush(); },
      onLine(listener) { lineListeners.push(listener); },
      onClose(listener) { if (closed) listener(); else closeListeners.push(listener); },
      close() { try { void child.stdin.end(); } catch { /* already gone */ } },
    },
    stop() {
      // Its input closing is how the engine is told to leave: it then closes its line to the server in order.
      try { void child.stdin.end(); } catch { /* already gone */ }
      const timer = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } }, ENGINE_STOP_MS);
      (timer as { unref?: () => void }).unref?.();
      void child.exited.then(() => clearTimeout(timer), () => clearTimeout(timer));
    },
  };
}

/** How long the engine has to leave by itself before it is made to. */
export const ENGINE_STOP_MS = 3_000;
