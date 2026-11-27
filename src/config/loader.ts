import YAML from 'yaml';
import { isAbsolute, join, resolve } from 'node:path';
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import type { JarvisConfig } from './types.ts';
import { DEFAULT_CONFIG, USER_OWNED_SECTIONS, WORKFLOW_SYSTEM_KEYS } from './types.ts';
import { requirePort } from './port.ts';
import { resolveAllowProcessInspection } from './process-inspection.ts';

const DB_FILE = 'jarvis.db';

function expandTilde(filepath: string): string {
  // YAML happily produces a boolean, a number or null for a key that LOOKS
  // like a path (`log_file_path: true`, `log_file_path: 42`), and this used to
  // throw `filepath.startsWith is not a function` from inside loadConfig - so
  // the daemon died reporting "Failed to parse config file", which is not what
  // went wrong. Hand a non-string straight back and let the caller decide.
  if (typeof filepath !== 'string') return filepath;
  if (filepath.startsWith('~/')) {
    return join(homedir(), filepath.slice(2));
  }
  return filepath;
}

/**
 * Drop `daemon.log_file_path` unless it is actually a string. Everything
 * downstream calls `.trim()` and `openSync()` on it, and a YAML `true` or `42`
 * would take the daemon down at boot with a misleading parse error.
 */
function normalizeLogFilePath(config: JarvisConfig): void {
  const value = config.daemon.log_file_path as unknown;
  if (value === undefined || value === null) {
    config.daemon.log_file_path = undefined;
    return;
  }
  if (typeof value !== 'string') {
    console.warn(`daemon.log_file_path must be a string, got ${typeof value}; ignoring it (no log file will be written)`);
    config.daemon.log_file_path = undefined;
    return;
  }
  // The sink opens this with openSync, which does not understand `~`.
  config.daemon.log_file_path = expandTilde(value);
}

/**
 * Make `daemon.port` a number, or refuse to load the config.
 *
 * Here rather than at each call site because there is no single call site: the
 * daemon binds this value and `jarvis stop` reads the same key out of the YAML
 * separately (src/cli/lifecycle.ts). Both now go through `readPortSetting`, so
 * `port: "8080"` and `port: 8080` resolve to the same 8080 on both paths -- a
 * quoted port used to bind 8080 while `jarvis stop` targeted 3142 (#550).
 *
 * A value that is not a port at all throws, which makes `jarvis start` fail
 * with the reason instead of binding somewhere unexpected. The file existing at
 * all already makes its problems fatal (see the YAML errors above), and unlike
 * `JARVIS_PORT` -- ignored when invalid, because a stale shell export must not
 * stop the daemon -- a config file is edited on purpose.
 *
 * This runs BEFORE applyEnvOverrides: a broken `daemon.port` is reported even
 * when `JARVIS_PORT` would have overridden it, so the typo gets fixed rather
 * than lurking until the env var is gone. It applies in unix-socket mode too,
 * where the port is never bound; a port-shaped key that is not a port is worth
 * the same message wherever it is read from.
 */
function normalizeDaemonPort(config: JarvisConfig, path: string): void {
  const port = requirePort(config.daemon.port as unknown, `daemon.port in ${path}`);
  // `absent` cannot happen once DEFAULT_CONFIG has merged in its 3142, but an
  // explicit `port:` with no value parses as null and lands here.
  if (port === undefined) config.daemon.port = DEFAULT_CONFIG.daemon.port;
  else config.daemon.port = port;
}

/**
 * Make `daemon.allow_process_inspection` a real boolean, or leave the daemon
 * hardened (#546).
 *
 * Written BACK into the config, not merely validated: the startup path tests
 * the value with `=== true`, so `allow_process_inspection: yes` -- a STRING in
 * the YAML 1.2 core schema the parser uses -- would otherwise leave the hatch
 * silently shut for exactly the spelling the coercion exists to accept.
 *
 * Unlike normalizeDaemonPort this does not throw for a value it cannot read.
 * There is one reader of this key and a malformed value has a safe reading
 * (harden, which is the default), so a typo here warns rather than taking
 * `jarvis devices`, `jarvis export` and the setup script down with it. See
 * src/config/process-inspection.ts for the full reasoning.
 */
function normalizeAllowProcessInspection(config: JarvisConfig, path: string): void {
  config.daemon.allow_process_inspection = resolveAllowProcessInspection(
    config.daemon.allow_process_inspection as unknown,
    `daemon.allow_process_inspection in ${path}`,
  );
}

export function deepMerge(target: any, source: any): any {
  if (!source || typeof source !== 'object') {
    // If source is absent, return a clone of target so callers (or subsequent
    // mutation of the returned value) can never alias shared defaults.
    return source !== undefined ? source : structuredClone(target);
  }

  if (Array.isArray(source)) {
    return [...source];
  }

  const result = { ...target };

  for (const key in source) {
    if (source.hasOwnProperty(key)) {
      if (
        source[key] &&
        typeof source[key] === 'object' &&
        !Array.isArray(source[key]) &&
        target[key] &&
        typeof target[key] === 'object' &&
        !Array.isArray(target[key])
      ) {
        result[key] = deepMerge(target[key], source[key]);
      } else {
        result[key] = source[key];
      }
    }
  }

  return result;
}

/**
 * Apply environment variable overrides to config.
 * Env vars take highest precedence (over YAML, defaults, and DB-owned
 * sections; the daemon re-applies this after merging user settings from
 * the DB, so JARVIS_* stays a working self-host/dev convenience).
 */
export function applyEnvOverrides(config: JarvisConfig): void {
  const env = process.env;

  if (env.JARVIS_PORT) {
    const port = parseInt(env.JARVIS_PORT, 10);
    // Range-checked, so the CLI and the daemon cannot disagree about the port:
    // src/cli/lifecycle.ts resolves the dashboard URL in this same precedence
    // and rejects anything outside 1..65535, and a JARVIS_PORT of 0 (bind
    // anywhere) or 70000 (bind nothing) accepted only here would have the daemon
    // on one port and every printed URL on another (#544).
    if (Number.isInteger(port) && port >= 1 && port <= 65535) config.daemon.port = port;
  }

  if (env.JARVIS_HOME) {
    const home = env.JARVIS_HOME;
    config.daemon.data_dir = home;
    config.daemon.db_path = join(home, DB_FILE);
    config.daemon.db_path_follows_data_dir = true;
  }

  // NOTE: LLM provider configuration is intentionally NOT read from env vars.
  // Providers, credentials, the single-LLM default, and tiers live exclusively
  // in the database + encrypted keychain and are managed from the settings
  // dashboard. There is no env or config.yaml path for LLM config.

  if (env.JARVIS_BRAIN_DOMAIN) {
    config.daemon.brain_domain = env.JARVIS_BRAIN_DOMAIN;
  }

  if (env.JARVIS_PUBLIC_URL) {
    config.daemon.public_url = env.JARVIS_PUBLIC_URL;
  }

  if (env.JARVIS_WAKE_ENGINE) {
    const engine = env.JARVIS_WAKE_ENGINE;
    if (engine === 'openwakeword' || engine === 'webspeech' || engine === 'auto') {
      if (!config.voice) config.voice = { wake_engine: 'openwakeword' };
      config.voice.wake_engine = engine;
    } else {
      console.warn(`[Config] Invalid JARVIS_WAKE_ENGINE="${engine}" — must be openwakeword|webspeech|auto; ignoring.`);
    }
  }

  // Premium realtime voice (gpt-realtime-2). Truthy values enable; "0"/"false"
  // explicitly disable. See docs/GPT_REALTIME_2_INTEGRATION.md.
  if (env.JARVIS_REALTIME_VOICE !== undefined) {
    if (!config.voice) config.voice = { wake_engine: 'openwakeword' };
    if (!config.voice.realtime) config.voice.realtime = { enabled: false };
    const v = env.JARVIS_REALTIME_VOICE.trim().toLowerCase();
    config.voice.realtime.enabled = v !== '' && v !== '0' && v !== 'false' && v !== 'no';
  }

  // Tool relevance filtering (docs/tool-relevance-filtering.md). The kill
  // switch: `off` wins over the config file, which is what an operator
  // reaches for when the filter misbehaves. Applied here so it survives the
  // user-section discard the same way JARVIS_WAKE_ENGINE does -- although
  // `tools` is not a user-owned section, so it would survive anyway.
  //
  // An unrecognised value is ignored rather than guessed at; the policy
  // resolver (actions/tools/tool-relevance/policy.ts) re-reads the same env
  // var and owns the precedence rules.
  if (env.JARVIS_TOOL_FILTER !== undefined) {
    const v = env.JARVIS_TOOL_FILTER.trim().toLowerCase();
    const on = v === 'on' || v === '1' || v === 'true' || v === 'yes';
    const off = v === 'off' || v === '0' || v === 'false' || v === 'no';
    if (on || off) {
      if (!config.tools) config.tools = {};
      if (!config.tools.relevance_filter) config.tools.relevance_filter = {};
      config.tools.relevance_filter.enabled = on;
    } else {
      console.warn(`[Config] Invalid JARVIS_TOOL_FILTER="${env.JARVIS_TOOL_FILTER}" - must be on|off; ignoring.`);
    }
  }
}

/**
 * The config.yaml the daemon reads when no --system-config is given. It
 * follows the home folder only: --data-dir and JARVIS_HOME move the data,
 * not this file (in Docker, HOME=/data makes it /data/.jarvis/config.yaml).
 */
export function defaultConfigPath(): string {
  return expandTilde('~/.jarvis/config.yaml');
}

/**
 * Where the database was before it followed the data dir: `daemon.db_path`'s
 * default, or `$JARVIS_HOME/jarvis.db`. An install started with `--data-dir`
 * (or a `daemon.data_dir` with no `db_path`) kept its database there.
 */
function previousDbPath(): string {
  const home = process.env.JARVIS_HOME;
  return home ? join(home, DB_FILE) : expandTilde(DEFAULT_CONFIG.daemon.db_path);
}

function nonEmptyFile(path: string): boolean {
  try { const s = statSync(path); return s.isFile() && s.size > 0; } catch { return false; }
}

/** The folder exists and has something in it. */
function hasEntries(dir: string): boolean {
  try { return readdirSync(dir).length > 0; } catch { return false; }
}

export interface DataPaths {
  dataDir: string;
  dbPath: string;
  /**
   * Set when this data dir's database is still at its previous place
   * (`dbPath`) and has not been moved to `newPath` inside the data dir. The
   * daemon keeps using it and says how to move it.
   */
  oldDbKept?: { newPath: string };
}

/**
 * Where the daemon keeps its data and its database: `--data-dir` first, then
 * `daemon.data_dir` from the config (which JARVIS_HOME overrides, see
 * applyEnvOverrides), then ~/.jarvis.
 *
 * The database is `daemon.db_path` when the user set it (made absolute inside
 * the data dir when relative), and otherwise `<data dir>/jarvis.db`. One
 * exception keeps an existing install's data: before this, the database
 * stayed at ~/.jarvis/jarvis.db (or $JARVIS_HOME/jarvis.db) whatever data dir
 * was chosen. When the data dir has no database yet but already has files in
 * it, and that old file exists, the old file is still used (`oldDbKept`).
 * "Has files" rather than the db-guard's saved-state list: before
 * `workspace-id`, an install that ran with `--data-dir` left nothing on that
 * list in the folder, and starting it empty would make its data look gone. A
 * data dir that does not exist yet or is empty is a new install. Nothing is
 * moved or copied.
 *
 * The daemon, `jarvis start`'s first-run check, doctor, export, restore and
 * the device commands all use this, so they cannot disagree about which
 * database they are looking at.
 */
export function resolveDataPaths(
  daemon: Pick<JarvisConfig['daemon'], 'data_dir' | 'db_path' | 'db_path_follows_data_dir'>,
  overrides: { dataDir?: string; dbPath?: string } = {},
): DataPaths {
  const dataDir = overrides.dataDir ?? daemon.data_dir ?? join(homedir(), '.jarvis');
  if (overrides.dbPath) return { dataDir, dbPath: absoluteDbPath(overrides.dbPath, dataDir) };
  if (daemon.db_path_follows_data_dir !== true && daemon.db_path) {
    return { dataDir, dbPath: absoluteDbPath(daemon.db_path, dataDir) };
  }
  const newPath = join(dataDir, DB_FILE);
  const oldPath = previousDbPath();
  if (resolve(newPath) === resolve(oldPath) || nonEmptyFile(newPath) || !nonEmptyFile(oldPath) || !hasEntries(dataDir)) {
    return { dataDir, dbPath: newPath };
  }
  return { dataDir, dbPath: oldPath, oldDbKept: { newPath } };
}

/**
 * The notice for a database kept at its old place (resolveDataPaths'
 * `oldDbKept`): where it is, and how to move it into the data dir.
 */
export function oldDbKeptNotice(paths: DataPaths): string[] | null {
  if (!paths.oldDbKept) return null;
  const { newPath } = paths.oldDbKept;
  return [
    `Your database is still at ${paths.dbPath}, outside the data folder ${paths.dataDir}. Jarvis keeps using it there.`,
    `To move it into the data folder: stop Jarvis, move ${paths.dbPath} to ${newPath} (with ${DB_FILE}-wal and ${DB_FILE}-shm next to it, if they exist), then start Jarvis again.`,
    `To keep it where it is and stop this notice, set daemon.db_path: ${paths.dbPath} in ${defaultConfigPath()}.`,
  ];
}

/** A relative db path names a file inside the data dir. */
export function absoluteDbPath(dbPath: string, dataDir: string): string {
  return isAbsolute(dbPath) ? dbPath : join(dataDir, dbPath);
}

export async function loadConfig(configPath?: string, opts: { quiet?: boolean } = {}): Promise<JarvisConfig> {
  const path = configPath || defaultConfigPath();

  const file = Bun.file(path);
  const exists = await file.exists();

  if (!exists) {
    if (!opts.quiet) console.warn(`Config file not found at ${path}, using defaults`);
    const config = structuredClone(DEFAULT_CONFIG);
    config.daemon.data_dir = expandTilde(config.daemon.data_dir);
    config.daemon.db_path = expandTilde(config.daemon.db_path);
    config.daemon.db_path_follows_data_dir = true;
    // log_file_path has no default, so there is nothing to expand here - but
    // the two branches must stay symmetrical or the next key added to one of
    // them gets expanded in only half the cases.
    normalizeLogFilePath(config);
    normalizeDaemonPort(config, path);
    normalizeAllowProcessInspection(config, path);
    applyEnvOverrides(config);
    config.daemon.db_path = resolveDataPaths(config.daemon).dbPath;
    return config;
  }

  // File exists — parse errors should be fatal.
  // `merge: true` enables YAML merge keys (`<<: *anchor`) so configs can share
  // blocks across environments. Removing this flag would silently break any
  // config that relies on anchors — keep it unless you're sure.
  const text = await file.text();
  const doc = YAML.parseDocument(text, { merge: true });
  if (doc.errors.length > 0) {
    // `yaml`'s error.message already embeds `at line X, column Y:` and a caret
    // diagram, so no need to prefix our own position info.
    const formatted = doc.errors.map((entry) => entry.message);
    throw new Error(`Failed to parse YAML config at ${path}:\n  ${formatted.join('\n  ')}`);
  }
  // `doc.toJS()` returns null for an empty (or comment-only) file — coerce to
  // an empty object so downstream merges fall back cleanly to defaults.
  const parsed = (doc.toJS() ?? {}) as Partial<JarvisConfig>;

  // Deep merge with defaults to ensure all required fields exist
  const config = deepMerge(structuredClone(DEFAULT_CONFIG), parsed) as JarvisConfig;

  // Expand tilde in paths
  config.daemon.data_dir = expandTilde(config.daemon.data_dir);
  config.daemon.db_path = expandTilde(config.daemon.db_path);
  // A db_path the file does not set follows the data dir (resolveDataPaths).
  const fileDaemon = (parsed as { daemon?: { db_path?: unknown } }).daemon;
  config.daemon.db_path_follows_data_dir = fileDaemon?.db_path === undefined || fileDaemon.db_path === null;
  normalizeLogFilePath(config);
  normalizeDaemonPort(config, path);
  normalizeAllowProcessInspection(config, path);

  // Apply environment variable overrides
  applyEnvOverrides(config);

  // LLM configuration is owned exclusively by the DB + keychain (dashboard).
  // config.yaml has NO authority over any LLM setting, so discard anything the
  // file contributed and start from the empty default - the runtime tier map,
  // providers, and default are loaded from the DB by mergeLLMSettingsIntoConfig
  // at daemon startup.
  config.llm = structuredClone(DEFAULT_CONFIG.llm);

  // The same rule now covers every USER-OWNED section (personality, voice,
  // authority, ...): they live in the vault DB settings store and the file
  // has no authority over them. config.yaml is a SYSTEM config: daemon.*,
  // auth, google. Legacy files that still carry user sections get a one-time
  // import into the DB at daemon boot (daemon/user-settings.ts) before this
  // discard makes them invisible; env overrides are re-applied on top by the
  // daemon after the DB merge.
  for (const section of USER_OWNED_SECTIONS) {
    const def = (DEFAULT_CONFIG as Record<string, unknown>)[section];
    // `workflows` is user-owned EXCEPT its system path keys (ready-made
    // artifact locations a deployment writes into the file): those survive
    // the discard, and user-settings' merge keeps them file-authoritative.
    let preserved: Record<string, unknown> | null = null;
    if (section === "workflows") {
      const current = (config as Record<string, unknown>)[section];
      if (current && typeof current === "object") {
        for (const key of WORKFLOW_SYSTEM_KEYS) {
          const v = (current as Record<string, unknown>)[key];
          if (typeof v === "string" && v.trim()) {
            (preserved ??= {})[key] = v;
          }
        }
      }
    }
    if (def === undefined) {
      delete (config as Record<string, unknown>)[section];
    } else {
      (config as Record<string, unknown>)[section] = structuredClone(def);
    }
    if (preserved) {
      (config as Record<string, unknown>)[section] = {
        ...((config as Record<string, unknown>)[section] as object | undefined),
        ...preserved,
      };
    }
  }
  applyEnvOverrides(config); // env wins over the discard (e.g. JARVIS_WAKE_ENGINE)
  if (config.daemon.db_path_follows_data_dir) config.daemon.db_path = resolveDataPaths(config.daemon).dbPath;

  return config;
}

/**
 * Read and parse the raw config.yaml WITHOUT defaults, env overrides, or the
 * user-section discard. Used exactly once per boot by the legacy-settings
 * import (daemon/user-settings.ts) to see what an old file still carries.
 * Returns null when the file doesn't exist; throws on YAML parse errors
 * (same as loadConfig).
 */
export async function readRawConfigFile(
  configPath?: string,
): Promise<Record<string, unknown> | null> {
  const path = configPath || defaultConfigPath();
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  const doc = YAML.parseDocument(await file.text(), { merge: true });
  if (doc.errors.length > 0) {
    const formatted = doc.errors.map((entry) => entry.message);
    throw new Error(`Failed to parse YAML config at ${path}:\n  ${formatted.join('\n  ')}`);
  }
  return (doc.toJS() ?? {}) as Record<string, unknown>;
}


/**
 * Re-read ONLY the SYSTEM-owned `usejarvis_ai` block from config.yaml into
 * the live config. Backs SIGHUP / POST /api/config/reload so a provisioner
 * key rotation (or un-hosting) takes effect without a daemon restart.
 *
 * File-authoritative semantics: a missing file or absent block clears the
 * block (the install is no longer hosted). An unreadable/corrupt file keeps
 * the current in-memory value and warns — a transient write race must not
 * un-host a running install.
 */
export async function reloadUsejarvisAiBlock(
  config: JarvisConfig,
  configPath?: string,
): Promise<void> {
  await reloadSystemBlock(config, 'usejarvis_ai', configPath);
}

/**
 * Re-read ONLY the SYSTEM-owned `usejarvis_billing` block, with exactly the
 * semantics of `reloadUsejarvisAiBlock`: a converge that rotates the billing
 * secret or moves the endpoint lands on SIGHUP without a restart.
 */
export async function reloadUsejarvisBillingBlock(
  config: JarvisConfig,
  configPath?: string,
): Promise<void> {
  await reloadSystemBlock(config, 'usejarvis_billing', configPath);
}

/**
 * Re-read ONLY the SYSTEM-owned `usejarvis_integrations` block, same
 * semantics: a converge that adds, moves or removes the hosted account page
 * lands on SIGHUP without a restart.
 */
export async function reloadUsejarvisIntegrationsBlock(
  config: JarvisConfig,
  configPath?: string,
): Promise<void> {
  await reloadSystemBlock(config, 'usejarvis_integrations', configPath);
}

/**
 * Re-read ONLY the SYSTEM-owned `usejarvis_collab` block, same semantics: a
 * converge that rotates the collab secrets or moves an endpoint lands on
 * SIGHUP without a restart. Turning managed peers on or off, or moving the
 * engine or its relays, takes a restart (src/peers/managed.ts).
 */
export async function reloadUsejarvisCollabBlock(
  config: JarvisConfig,
  configPath?: string,
): Promise<void> {
  await reloadSystemBlock(config, 'usejarvis_collab', configPath);
}

async function reloadSystemBlock(
  config: JarvisConfig,
  key: 'usejarvis_ai' | 'usejarvis_billing' | 'usejarvis_integrations' | 'usejarvis_collab',
  configPath?: string,
): Promise<void> {
  try {
    const raw = await readRawConfigFile(configPath);
    const block = raw?.[key];
    if (block && typeof block === 'object' && !Array.isArray(block)) {
      (config as Record<string, unknown>)[key] = block;
    } else {
      delete config[key];
    }
  } catch (err) {
    console.warn(
      `[Config] Could not re-read the ${key} block from config.yaml; keeping the current value:`,
      err instanceof Error ? err.message : err,
    );
  }
}

// NOTE: there is intentionally no saveConfig here. The brain treats
// config.yaml as READ-ONLY system configuration (network/hosting keys,
// root-owned in hosted mode). All user-chosen settings persist to the vault
// DB settings store instead; see daemon/user-settings.ts.

// ── Listen address ──────────────────────────────────────────────────────────

export type ListenSpec =
  | { kind: 'tcp'; port: number }
  | { kind: 'unix'; path: string };

/**
 * Resolve where the daemon should listen. `daemon.listen: unix:/abs/path.sock`
 * selects a unix-domain socket (no TCP port is bound at all - hosted mode,
 * where Caddy fronts the socket); anything else falls back to TCP on
 * `daemon.port`. Malformed unix specs are fatal: silently falling back to a
 * TCP port on a shared host would expose the brain to other tenants.
 */
export function resolveListen(daemon: { port: number; listen?: string }): ListenSpec {
  const listen = daemon.listen?.trim();
  if (!listen) return { kind: 'tcp', port: daemon.port };
  if (listen.startsWith('unix:')) {
    const path = listen.slice('unix:'.length);
    if (!path.startsWith('/')) {
      throw new Error(`daemon.listen unix socket path must be absolute, got: ${listen}`);
    }
    return { kind: 'unix', path };
  }
  throw new Error(`Unsupported daemon.listen value: ${listen} (expected "unix:/abs/path.sock")`);
}
