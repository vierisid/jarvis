/**
 * `PieceCatalog` -- canonical view of installed pieces (Jarvis-native + future
 * community vendored). Built once at daemon startup by spawning the engine
 * subprocess, sending EXTRACT_PIECE_METADATA for each discovered piece, and
 * caching the result keyed by the engine bundle's content hash + each piece
 * source's content hash (so a piece edit followed by a build invalidates the
 * cache even if the engine bundle is unchanged).
 *
 * The catalog presents a structural shape compatible with the legacy
 * `JarvisPieceRegistry` (`{name, displayName, description, actions, triggers}`
 * with `inputSchema` per action/trigger) so the dashboard editor and the
 * NL-composer prompt builder can consume either source without surface-level
 * branching. Both sources satisfy the `PieceLookup` interface declared
 * below.
 *
 * Until Phase K wires the engine into the daemon bootstrap proper, the
 * catalog is built on demand by callers that have an `EngineRuntime` in
 * hand (typically the daemon's startup). Tests can construct a catalog
 * directly from a list of `PieceCatalogEntry`.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import type { EngineHandle, EngineRuntime } from "../runner/engine-runtime/engine-runtime";
import { DEFAULT_IDS } from "../db/schema";
import { SandboxRegistry } from "../sandbox-api/sandbox-registry";
import type {
  PieceInputField,
  PieceInputSchema,
  PieceInputType,
} from "./piece-input";
import { WORKFLOW_EVENT_TYPES } from "./event-types";
import { DYNAMIC_SCHEMA_PIECES, resolveDynamicSchemas, type DynamicSchemaTable } from "./dynamic-property-schemas";

export type { PieceInputField, PieceInputSchema, PieceInputType } from "./piece-input";

/**
 * Piece-name + trigger-name pair for jarvis-trigger:on_event. Hoisted so
 * the dynamic-sample injector and the composer prompt agree on the key.
 */
export const JARVIS_ON_EVENT_TRIGGER = {
  piece: "@jarvispieces/piece-jarvis-trigger",
  trigger: "on_event",
} as const;

export interface PieceCatalogAction {
  /** Author-declared guidance, not a runtime guarantee or authority grant. */
  aiMetadata?: { description?: string; idempotent?: boolean };
  name: string;
  displayName: string;
  description: string;
  requireAuth?: boolean;
  inputSchema?: PieceInputSchema;
  /**
   * The property map the engine resolved for each dynamic property, for every
   * value its refreshers can take (dynamic-property-schemas.ts). Present only
   * for pieces in DYNAMIC_SCHEMA_PIECES.
   */
  dynamicSchemas?: Record<string, DynamicSchemaTable>;
  /**
   * Optional declared output sample: the same JSON shape the action returns
   * on a successful run. Surfaced by the piece author via
   * `createAction({ outputSample: ... })` (Jarvis extension to upstream AP).
   * The visual editor's variable picker falls back to this when no captured
   * sample data exists for the step. Leave undefined for dynamic-output
   * actions (HTTP request, SQL, LLM with parseJson).
   */
  outputSample?: unknown;
}

export interface PieceCatalogTrigger extends PieceCatalogAction {
  /**
   * Triggers declare their sample shape natively in upstream AP via
   * `createTrigger({ sampleData })`. The catalog surfaces it under the same
   * name. Independent of `outputSample` so we don't lose either source
   * during a round-trip.
   */
  sampleData?: unknown;
  /**
   * Output sample varies with a single input property. Some triggers
   * have an envelope whose effective shape depends on a config value:
   * jarvis-trigger `on_event` is the canonical case (the `payload`
   * sub-object changes structure with the `eventType` prop). The picker
   * and the composer prompt read this to surface the right shape per
   * configured value instead of a single static example.
   *
   * `propName` is the input prop whose value selects a sample;
   * `samples` maps each known value to the matching full output sample
   * (envelope included, not just the variable part). Falls back to
   * `sampleData` when the prop is unset or its value isn't in the map.
   *
   * KNOWN LIMITATIONS (worth knowing before extending):
   *   - Single-prop conditional only. A trigger whose shape depends on
   *     `(secret, eventName)` cannot be expressed with this field; the
   *     shape would need to grow to `propNames: string[]` + a nested
   *     `samples` table keyed on the JSON-stringified value tuple. Not
   *     a refactor to do speculatively -- wait for a real case.
   *   - One-level discrimination. The selector key is the raw input
   *     value; no expression evaluation, no computed selectors. If a
   *     piece needs "this shape when prop value matches a regex," it
   *     doesn't belong here.
   *   - String selector values only. Picker / composer compare with
   *     `===` against `step.settings.input[propName]`; non-string
   *     prop values fall through to `sampleData`.
   */
  dynamicSampleData?: {
    propName: string;
    samples: Record<string, unknown>;
  };
}

/**
 * Piece-level auth declaration, surfaced through the catalog so the
 * editor can render a connection picker. Activepieces declares this at
 * the top of `createPiece({ auth: ... })`; pieces without it (CODE,
 * jarvis-ask, schedule) leave it undefined and the editor renders no
 * picker. We collapse the upstream `PieceAuthProperty` variants into
 * the small surface the editor actually needs: the auth type (so the
 * editor can label the field, e.g. "OAuth connection" vs "API token")
 * and an optional description (passed verbatim from the piece).
 */
export interface PieceCatalogAuth {
  /**
   * Wire type. Mirrors AP's `AppConnectionType`:
   *   OAUTH2 / PLATFORM_OAUTH2 / CLOUD_OAUTH2 -- OAuth flow
   *   SECRET_TEXT                              -- single API token / API key
   *   BASIC_AUTH                               -- username + password pair
   *   CUSTOM_AUTH                              -- arbitrary key/value bag (gmail SMTP, etc.)
   */
  type: "OAUTH2" | "PLATFORM_OAUTH2" | "CLOUD_OAUTH2" | "SECRET_TEXT" | "BASIC_AUTH" | "CUSTOM_AUTH";
  /** Optional human-readable description of what the connection does. */
  description?: string;
  /**
   * Display name of the auth field as the piece author wrote it. The
   * editor shows this as the picker label so the user can match a
   * connection to the right piece-side concept (e.g. "Google account",
   * "Bot token").
   */
  displayName?: string;
  /**
   * What to ask for, so a setup form can show an app's own fields instead of
   * raw JSON. BASIC_AUTH: `username` and `password`. CUSTOM_AUTH: the app's own
   * properties, saved under `value.props`. Absent for one secret and for OAuth.
   */
  fields?: PieceAuthField[];
}

export interface PieceAuthField {
  name: string;
  label: string;
  description?: string;
  required: boolean;
  kind: "text" | "long_text" | "secret" | "number" | "boolean" | "select" | "json";
  /** Kept in the app's own type: a number or boolean choice is not a string. */
  options?: Array<{ value: string | number | boolean; label: string }>;
  default?: string | number | boolean;
}

export interface PieceCatalogEntry {
  /** Installed package version, including entries served from metadata caches. */
  version?: string;
  /** Upstream package name -- e.g. `@jarvispieces/piece-jarvis-ask`. */
  name: string;
  displayName: string;
  description: string;
  actions: Record<string, PieceCatalogAction>;
  triggers?: Record<string, PieceCatalogTrigger>;
  /**
   * Piece-level auth declaration. Present when the piece requires a
   * connection (most third-party integrations -- gmail, slack,
   * telegram-bot, github). Absent for pieces that don't need auth
   * (jarvis-ask, schedule, webhook, code).
   */
  auth?: PieceCatalogAuth;
}

/**
 * Pieces that exist only so the engine's own tests have something to run
 * (a plumbing check and an echo). They are built and loaded like any other,
 * so a saved workflow that names one keeps running, but they are not offered:
 * not in the piece picker, the Brief ingredient list, the connected-workspace
 * list or the composer (which excludes them by name too).
 */
export const TEST_FIXTURE_PIECES: ReadonlySet<string> = new Set([
  "@jarvispieces/piece-jarvis-test",
  "@jarvispieces/piece-jarvis-validate",
]);

/** The catalog's pieces as a user is offered them: without the test fixtures. */
export function userPieces(entries: PieceCatalogEntry[]): PieceCatalogEntry[] {
  return entries.filter((entry) => !TEST_FIXTURE_PIECES.has(entry.name));
}

/**
 * Structural interface that both `PieceCatalog` and `JarvisPieceRegistry`
 * satisfy. Consumers (composer, workflow routes) take this so either source
 * works without further branching.
 */
export interface PieceLookup {
  list(): PieceCatalogEntry[];
  get(name: string): PieceCatalogEntry | null;
}

export class PieceCatalog implements PieceLookup {
  private readonly entries: Map<string, PieceCatalogEntry>;

  constructor(initial: PieceCatalogEntry[]) {
    this.entries = new Map();
    for (const e of initial) this.entries.set(e.name, e);
  }

  list(): PieceCatalogEntry[] {
    return Array.from(this.entries.values());
  }

  get(name: string): PieceCatalogEntry | null {
    return this.entries.get(name) ?? null;
  }

  /**
   * Insert or replace a single piece. Used after a runtime install (the user
   * clicked Install in the Library tab) so the new piece becomes available
   * in the flow editor without a daemon restart.
   */
  upsert(entry: PieceCatalogEntry): void {
    this.entries.set(entry.name, entry);
  }

  /**
   * Drop a piece from the catalog. Used after a runtime uninstall. Returns
   * true if the piece was present.
   */
  remove(name: string): boolean {
    return this.entries.delete(name);
  }
}

const PIECE_PACKAGE_NAME = /(^|\/)piece-[a-z0-9][a-z0-9-]*$/;

/** True for a directory whose own package.json names a piece. */
function isPieceDir(dir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8")) as { name?: unknown };
    return typeof pkg.name === "string" && PIECE_PACKAGE_NAME.test(pkg.name);
  } catch {
    return false;
  }
}

interface PieceDiscoveryEntry {
  name: string;
  version: string;
  dir: string;
}

/**
 * Walk each root directory and return its direct subdirs that have a
 * `package.json` with `name` + `version`. Order is alphabetical by piece
 * directory name, deterministic across runs.
 *
 * A root that is itself a piece directory (its own `package.json` names a
 * piece) is that one piece. That is how the loaded vendored core pieces are
 * listed one by one (#961): their parent also holds core pieces Jarvis does
 * not load.
 *
 * Dedupes by `name` across multiple roots: if the same piece name appears in
 * two roots (e.g., a half-migrated state where the old and new vendor trees
 * coexist), the first occurrence wins and the conflict is reported on the
 * returned `conflicts[]` so the caller can warn the user.
 */
export function discoverPieces(rootDirs: string[]): {
  entries: PieceDiscoveryEntry[];
  conflicts: Array<{ name: string; kept: string; dropped: string }>;
} {
  const entries: PieceDiscoveryEntry[] = [];
  const conflicts: Array<{ name: string; kept: string; dropped: string }> = [];
  const seen = new Map<string, PieceDiscoveryEntry>();
  for (const root of rootDirs) {
    if (!existsSync(root)) continue;
    const single = isPieceDir(root);
    for (const sub of single ? [""] : readdirSync(root).sort()) {
      const dir = resolve(root, sub);
      let s;
      try {
        s = statSync(dir);
      } catch {
        continue;
      }
      if (!s.isDirectory()) continue;
      const pkgPath = resolve(dir, "package.json");
      if (!existsSync(pkgPath)) continue;
      let pkg: { name?: unknown; version?: unknown };
      try {
        pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      } catch {
        continue;
      }
      if (typeof pkg.name !== "string" || typeof pkg.version !== "string") continue;
      // Filter out non-piece packages that land in the same scoped dir.
      // When users install a community piece (gmail, slack, ...) via the
      // Library tab, bun also writes @activepieces/{shared,pieces-common,
      // pieces-framework} into the same @activepieces/ folder. Without
      // this filter, those would be treated as pieces and the engine would
      // log INTERNAL_ERROR for each at every bootstrap. Convention: real
      // pieces' npm names follow `<scope>/piece-<id>`.
      if (!PIECE_PACKAGE_NAME.test(pkg.name)) continue;
      const existing = seen.get(pkg.name);
      if (existing) {
        conflicts.push({ name: pkg.name, kept: existing.dir, dropped: dir });
        continue;
      }
      const entry = { name: pkg.name, version: pkg.version, dir };
      seen.set(pkg.name, entry);
      entries.push(entry);
    }
  }
  return { entries, conflicts };
}

/**
 * Catalog projection schema version. Mixed into the cache key so any
 * daemon-side change to the projected `PieceCatalogEntry` shape (new
 * fields, reshaped existing fields, anything that `metadataToCatalogEntry`
 * starts emitting differently) invalidates every existing on-disk cache.
 *
 * Why this is necessary: the rest of the cache key only hashes the engine
 * bundle + each piece's compiled `dist/src/index.js`. The projection layer
 * itself is daemon code; editing it without bumping this constant would
 * leave every upgraded install silently serving the OLD projected shape
 * until something forced a piece rebuild.
 *
 * BUMP THIS when you change `metadataToCatalogEntry` in a way that adds,
 * removes, renames, or reshapes any field the editor / composer consumes.
 *
 * History:
 *   v1 -- initial projection.
 *   v2 -- added `auth` to PieceCatalogEntry.
 *   v3 -- added `dynamicSampleData` to PieceCatalogTrigger (envelope
 *         resolution for jarvis-trigger:on_event).
 *   v4 -- promoted jarvis-trigger:on_event's `eventType` input field
 *         from free-text string to enum (options sourced from
 *         WORKFLOW_EVENT_TYPES at projection time).
 *   v5 -- added `group` to enum options (used by the editor's <select>
 *         to render <optgroup> sections for the on_event eventType
 *         dropdown).
 *   v6 -- promoted jarvis-trigger:run_workflow's `flow` input from
 *         `string` to `flow_ref`. Replaces the old flowId+flowName
 *         pair on the piece source. Editor renders flow_ref as a
 *         searchable workflow picker.
 */
export const CATALOG_SCHEMA_VERSION = "34"; // v34: sign-in fields of an app; v33: resolved dynamic property schemas; v32: managed GitLab issue outputs; v31: managed Help Scout customer, conversation and note output contracts; v30: managed Zoom meeting output contracts; v29: managed Pipedrive person/deal outputs; v28: managed Wrike task/comment outputs; v27: managed Webflow CMS item output contracts; v26: Figma file/comment output contracts; v25: reusable child call flow_ref; v10: managed GitHub issue output contracts; v11: Trello board/list/card output contracts; v12: managed Mailchimp output contracts; v13: Slack channel/message output contracts; v14: Dropbox action output contracts; v15: Asana task and comment output contracts; v16: retain action aiMetadata; v17: Intercom contact, conversation, note and tag output contracts; v18: Calendly meeting and booking-link output contracts; v19: Airtable record output contracts; v20: Typeform form and response output contracts; v21: Notion page output contracts; v22: Linear issue and comment output contracts; v23: Todoist task and completion output contracts; v24: managed monday.com item output contracts

/**
 * GLOBAL cache invalidators only — the projection schema, the engine bundle,
 * and the event-type registry. Per-piece source changes deliberately do NOT
 * feed this key anymore: each cached entry carries its own content hash
 * (`pieceContentHash`), so one changed/added piece invalidates one entry
 * instead of the whole catalog. That is what makes a large SHARED read-only
 * cache usable — a user installing a single community piece re-extracts that
 * piece, not all 650+.
 */
export function computeCatalogCacheKey(opts: { bundlePath: string }): string {
  const h = createHash("sha256");
  h.update(`schema\0${CATALOG_SCHEMA_VERSION}\0`);
  h.update("bundle\0");
  hashFileContents(h, opts.bundlePath);
  // Mix in the event-type registry so adding/removing an entry in
  // `WORKFLOW_EVENT_TYPES` invalidates caches automatically. The
  // jarvis-trigger:on_event projection synthesizes its
  // `dynamicSampleData` from this registry, so a registry edit IS a
  // projected-shape edit even though no piece source changed.
  //
  // Canonicalize by sorting on `type` before hashing so a reorder of
  // the registry (e.g. alphabetizing the source file) doesn't bust
  // the cache when the projected content didn't actually change. The
  // projection itself iterates `WORKFLOW_EVENT_TYPES` in declared
  // order, but that order is invisible to consumers (picker groups
  // alphabetically inside its <optgroup>s; composer prompt just lists
  // entries) so cache equivalence by content beats equivalence by
  // declared order.
  h.update("event-types\0");
  h.update(
    JSON.stringify(
      [...WORKFLOW_EVENT_TYPES].sort((a, b) => a.type.localeCompare(b.type)),
    ),
  );
  return h.digest("hex");
}

/**
 * Per-piece cache validity: the compiled bundle's content hash ("absent" when
 * there is no dist — npm-published community pieces ship src/index.js only,
 * which degenerates the check to name@version, exactly what makes one shared
 * cache file valid for every user of the same shared pieces tree).
 */
export function pieceContentHash(dir: string): string {
  const h = createHash("sha256");
  hashFileContents(h, resolve(dir, "dist/src/index.js"));
  return h.digest("hex");
}

function hashFileContents(h: import("node:crypto").Hash, path: string): void {
  if (!existsSync(path)) {
    h.update("absent\n");
    return;
  }
  const buf = readFileSync(path);
  h.update(buf);
  h.update("\n");
}

/**
 * Per-extraction failure surfaced from `buildPieceCatalog`. The catalog still
 * boots with whichever pieces succeeded; failures are logged and returned so
 * the daemon can surface them in dashboards / logs.
 */
export interface PieceExtractionFailure {
  pieceName: string;
  pieceVersion: string;
  reason: string;
}

export interface BuildCatalogOptions {
  runtime: EngineRuntime;
  /**
   * Directories to scan for pieces. Each direct subdirectory with a
   * `package.json` is treated as one piece.
   */
  pieceRoots: string[];
  /**
   * Path to the on-disk cache file. When set together with `cacheKey`, the
   * builder reuses per-piece entries whose content hash still matches and
   * extracts only the misses, writing the result back. Default: no caching.
   */
  cacheFile?: string;
  /**
   * GLOBAL cache invalidation key -- `computeCatalogCacheKey({...})`
   * (projection schema + engine bundle + event-type registry). Mismatch
   * invalidates every entry; per-piece changes are handled per entry.
   */
  cacheKey?: string;
  /**
   * Additional READ-ONLY cache files consulted for entries the user's own
   * cache doesn't satisfy (multi-tenant hosting: one prebuilt file for the
   * shared pieces tree, generated at version-install time). Never written;
   * entries served from here are not copied into the user's cache file, so
   * per-user caches stay small (only the user's own installs).
   */
  sharedCacheFiles?: string[];
  /** projectId for the synthetic extraction sandbox. Default: DEFAULT_IDS.project. */
  projectId?: string;
  /**
   * Per-piece extraction deadline in ms. A piece that exceeds this is logged
   * as a failure and skipped; the rest of the catalog still builds. Default
   * 10 000 ms.
   */
  pieceTimeoutMs?: number;
  /**
   * Overall build deadline in ms. Once exceeded, no further pieces are
   * extracted; partial results are returned. Default 60 000 ms.
   */
  overallTimeoutMs?: number;
  /**
   * Give up after this many extractions in a row get NO ANSWER from the
   * engine. A wedged engine burns `pieceTimeoutMs` on every remaining piece,
   * so without this one broken engine costs the whole catalog times that
   * timeout -- on the hosted shared-runtime build that is 659 pieces x 30s,
   * about five and a half hours, against an install op that gives up after
   * thirty minutes. The build then reports nothing at all: it is killed
   * mid-loop, so even the failures never surface.
   *
   * TIMEOUTS ONLY. An error REPLY proves the engine is alive and answering, so
   * counting those would end a healthy build on a run of legitimately broken
   * pieces -- and discovery is sorted, which groups families (piece-google-*
   * and friends), so a shared broken dependency produces exactly such a run.
   * Reset by a success; an error reply leaves it alone. Default 5.
   */
  maxConsecutiveTimeouts?: number;
  /**
   * Optional reporter for `discoverPieces` conflicts and per-piece extraction
   * failures. Defaults to `console.warn`. Pass a noop in tests.
   */
  reporter?: (msg: string) => void;
}

export interface BuildCatalogResult {
  catalog: PieceCatalog;
  failures: PieceExtractionFailure[];
}

export interface CachedPieceEntry {
  /** `pieceContentHash(dir)` at extraction time; entry valid while it matches. */
  contentHash: string;
  entry: PieceCatalogEntry;
}

export interface CacheFileShape {
  /** Global invalidators (schema + bundle + event types); see computeCatalogCacheKey. */
  cacheKey: string;
  /** Keyed by `${name}@${version}`. */
  pieces: Record<string, CachedPieceEntry>;
}

/**
 * Read a cache file's per-piece entry map if its global `cacheKey` matches;
 * otherwise null. Pre-per-entry cache files (the old `entries[]` array shape)
 * fail the `pieces` check and read as a full miss — a one-time re-extraction
 * on upgrade, never a crash. Exposed separately from the full builder for
 * tests + readability.
 */
export function readCachedEntries(
  cacheFile: string,
  cacheKey: string,
): Map<string, CachedPieceEntry> | null {
  if (!existsSync(cacheFile)) return null;
  // Size cap: the whole file is parsed in every tenant process — a runaway
  // producer must degrade to extraction, not to an OOM at JSON.parse.
  try {
    if (statSync(cacheFile).size > 256 * 1024 * 1024) return null;
  } catch {
    return null;
  }
  let cached: CacheFileShape;
  try {
    cached = JSON.parse(readFileSync(cacheFile, "utf8")) as CacheFileShape;
  } catch {
    return null;
  }
  if (cached.cacheKey !== cacheKey) return null;
  if (typeof cached.pieces !== "object" || cached.pieces === null || Array.isArray(cached.pieces)) {
    return null;
  }
  // Validate VALUES, not just the container: a shared cache is a root-supplied
  // file the tenant can't repair — one null/garbage entry must drop THAT entry
  // (degrading to extraction for that piece), never crash daemon boot.
  const out = new Map<string, CachedPieceEntry>();
  for (const [key, value] of Object.entries(cached.pieces)) {
    if (
      value !== null &&
      typeof value === "object" &&
      typeof (value as CachedPieceEntry).contentHash === "string" &&
      (value as CachedPieceEntry).entry !== null &&
      typeof (value as CachedPieceEntry).entry === "object" &&
      typeof (value as CachedPieceEntry).entry.name === "string"
    ) {
      out.set(key, value as CachedPieceEntry);
    }
  }
  return out;
}

/**
 * Spawn an engine subprocess, run EXTRACT_PIECE_METADATA for each discovered
 * piece (with a per-piece + overall deadline), write the cache, and return a
 * `{catalog, failures}` pair. Idempotent: if a matching cache already exists,
 * no engine spawn happens and `failures` is empty.
 *
 * Per-piece failures (timeout, engine error, extraction throw) are caught,
 * logged via `reporter`, and surfaced on `failures[]`. The catalog still
 * boots with whichever pieces succeeded; the daemon can log/UI-display the
 * failures without blocking startup.
 *
 * An extraction that gets NO ANSWER also ends that engine. Our per-piece race
 * abandons an operation the engine is still running (nothing cancels it), so
 * the next piece would queue behind it; the following one gets a fresh engine
 * instead. An error REPLY is left alone -- the engine answered, so it is alive
 * and reusable, and destroying it would be churn (and a no-op under a pooled
 * runtime, which would simply park and re-hand the same process).
 *
 * `maxConsecutiveTimeouts` unanswered extractions in a row end the build, with
 * the remainder reported as unattempted rather than paying `pieceTimeoutMs` on
 * every one of them.
 *
 * WHAT PROMPTED THIS, now established: on the hosted shared-runtime build a
 * single piece got NO reply and every one of the 658 after it timed out,
 * against an engine process still alive. The cause was not the engine at all.
 * `@activepieces/piece-ampeco@0.2.8` replies with 2.68MB of metadata, over
 * socket.io's 1MB default frame limit, which CLOSES the connection rather than
 * erroring; the reply never came, and the handle went on emitting into a dead
 * socket. The limit is raised in sandbox-api/worker-rpc.ts and the handle now
 * re-resolves its client per send.
 *
 * This loop is what stands behind those: an engine that stops answering for
 * ANY reason -- an oversized frame, a piece that blocks the event loop, a
 * future cause nobody has met yet -- costs one piece instead of the rest of
 * the catalog.
 */
export async function buildPieceCatalog(
  opts: BuildCatalogOptions,
): Promise<BuildCatalogResult> {
  const reporter = opts.reporter ?? ((m) => console.warn(`[piece-catalog] ${m}`));
  const pieceTimeoutMs = opts.pieceTimeoutMs ?? 10_000;
  const overallTimeoutMs = opts.overallTimeoutMs ?? 60_000;
  const maxConsecutiveTimeouts = opts.maxConsecutiveTimeouts ?? 5;

  const { entries: discovered, conflicts } = discoverPieces(opts.pieceRoots);
  for (const c of conflicts) {
    reporter(
      `duplicate piece "${c.name}": kept ${c.kept}, dropped ${c.dropped}`,
    );
  }

  // Per-entry cache lookup: the user's own cache first, then any read-only
  // shared files. Every source is gated on the GLOBAL key (schema + bundle +
  // event types) and each hit on the piece's own content hash.
  const userCache =
    opts.cacheFile && opts.cacheKey ? readCachedEntries(opts.cacheFile, opts.cacheKey) : null;
  const sharedCaches = (opts.sharedCacheFiles ?? [])
    .map((f) => (opts.cacheKey ? readCachedEntries(f, opts.cacheKey) : null))
    .filter((m): m is Map<string, CachedPieceEntry> => m !== null);

  const out: PieceCatalogEntry[] = [];
  const failures: PieceExtractionFailure[] = [];
  /** Entries the USER cache file should contain after this build (its own
   * previous hits + fresh extractions; shared-served entries excluded so
   * per-user files stay small). */
  const userEntries: Record<string, CachedPieceEntry> = {};
  const misses: Array<{ piece: PieceDiscoveryEntry; contentHash: string }> = [];

  for (const piece of discovered) {
    const key = `${piece.name}@${piece.version}`;
    const contentHash = pieceContentHash(piece.dir);
    const own = userCache?.get(key);
    if (own && own.contentHash === contentHash) {
      out.push({ ...own.entry, version: piece.version });
      userEntries[key] = own;
      continue;
    }
    const shared = sharedCaches
      .map((m) => m.get(key))
      .find((e) => e != null && e.contentHash === contentHash);
    if (shared) {
      out.push({ ...shared.entry, version: piece.version });
      continue;
    }
    misses.push({ piece, contentHash });
  }

  // Full cache hit: no engine spawn at all (the common warm-boot path — and,
  // with a prebuilt shared cache, the common FIRST-boot path too).
  let extracted = 0;
  if (misses.length > 0) {
    const projectId = opts.projectId ?? DEFAULT_IDS.project;
    // A FRESH run id per engine: the loop below replaces the engine after a
    // failure, and two live sandboxes must not share one.
    const newRunId = () => "metadata-extract-" + SandboxRegistry.newSandboxId();

    let handle = await opts.runtime.acquire({ runId: newRunId(), projectId });
    /** Set while `handle` has already been released and not yet replaced, so
     * the `finally` below cannot release the same engine twice. */
    let handleReleased = false;
    const overallDeadline = Date.now() + overallTimeoutMs;
    let processed = 0;
    let consecutiveTimeouts = 0;
    try {
      for (const { piece, contentHash } of misses) {
        if (Date.now() > overallDeadline) {
          const pending = misses.length - processed;
          if (pending > 0) {
            reporter(
              `overall extraction deadline (${overallTimeoutMs}ms) exceeded; ${pending} piece(s) skipped`,
            );
            for (const skipped of misses.slice(processed)) {
              failures.push({
                pieceName: skipped.piece.name,
                pieceVersion: skipped.piece.version,
                reason: "overall extraction deadline exceeded",
              });
            }
          }
          break;
        }
        processed++;
        try {
          const meta = await withTimeout(
            handle.extractPieceMetadata({
              pieceName: piece.name,
              pieceVersion: piece.version,
            }),
            pieceTimeoutMs,
            `extract ${piece.name}@${piece.version} timed out after ${pieceTimeoutMs}ms`,
          );
          const entry = { ...metadataToCatalogEntry(meta), version: piece.version };
          const resolved = !DYNAMIC_SCHEMA_PIECES.has(piece.name)
            || await attachDynamicSchemas(handle, piece, meta, entry, pieceTimeoutMs, reporter);
          out.push(entry);
          // An entry missing a schema that failed to resolve is not cached, so the next build tries again.
          if (resolved) userEntries[`${piece.name}@${piece.version}`] = { contentHash, entry };
          extracted++;
          consecutiveTimeouts = 0;
        } catch (e) {
          const reason = e instanceof Error ? e.message : String(e);
          failures.push({
            pieceName: piece.name,
            pieceVersion: piece.version,
            reason,
          });
          reporter(`extract ${piece.name}@${piece.version} failed: ${reason}`);

          // An error REPLY means the engine answered: it is alive, idle and
          // reusable, so keep it. Only a timeout is grounds for destroying it.
          //
          // This distinction is what stops the give-up below from ending a
          // healthy build. Discovery is sorted, which groups piece families
          // (piece-google-*, piece-microsoft-*), and the shared-runtime build
          // installs with --ignore-scripts, so one broken dependency across a
          // family yields a run of error replies from engines that answered
          // promptly every time. Counting those as evidence of a wedge would
          // abandon the remaining hundreds of pieces over a handful of bad
          // ones.
          if (!(e instanceof PieceExtractionTimeoutError)) continue;

          consecutiveTimeouts++;

          // NO ANSWER: replace the engine. `withTimeout` above stopped waiting
          // but nothing cancelled the operation -- there is no cancel message
          // in EngineContract -- so this engine is still working on the piece
          // we gave up on, and the next one would queue behind it and time out
          // too. That is the shape the hosted build hit: one failure, then 658
          // timeouts against a process still alive at 486MB.
          //
          // `release()` is the right call and not a shortcut: it kills rather
          // than pools an engine with work still in flight, and the send() we
          // abandoned is exactly that (`inFlight` is still 1 here, because it
          // is decremented in send()'s own finally, which has not run). On an
          // error reply it would instead PARK the process under `pool: true`
          // and hand the same one back on the next acquire -- another reason
          // the two cases are not interchangeable.
          //
          // The transport has its own deadline that marks such an engine
          // abandoned, but it is CONTROL_OPERATION_TIMEOUT_S (60s) plus a 30s
          // margin, always later than this loop's budget, so it never fires
          // first and that machinery never runs.
          handleReleased = true;
          await handle.release().catch(() => {
            // A failed release is a leaked engine, not a reason to abandon the
            // build; the run id is dead either way.
          });

          if (consecutiveTimeouts >= maxConsecutiveTimeouts) {
            const pending = misses.length - processed;
            reporter(
              `${consecutiveTimeouts} extractions in a row got no answer from the engine; ` +
                `giving up with ${pending} piece(s) unattempted (a wedged engine costs ` +
                `${pieceTimeoutMs}ms on every remaining piece)`,
            );
            for (const skipped of misses.slice(processed)) {
              failures.push({
                pieceName: skipped.piece.name,
                pieceVersion: skipped.piece.version,
                reason: `not attempted: gave up after ${consecutiveTimeouts} consecutive extraction timeouts`,
              });
            }
            break;
          }

          try {
            handle = await opts.runtime.acquire({ runId: newRunId(), projectId });
            handleReleased = false;
          } catch (spawnErr) {
            // No engine, no catalog. Report the rest rather than throwing away
            // the entries that already extracted successfully.
            const why = spawnErr instanceof Error ? spawnErr.message : String(spawnErr);
            reporter(`could not start a replacement engine: ${why}`);
            for (const skipped of misses.slice(processed)) {
              failures.push({
                pieceName: skipped.piece.name,
                pieceVersion: skipped.piece.version,
                reason: `not attempted: replacement engine could not start (${why})`,
              });
            }
            break;
          }
        }
      }
    } finally {
      if (!handleReleased) await handle.release();
    }
  }

  // Cache write policy: persist the successful entries even when some
  // pieces failed. A single broken community piece used to block the
  // entire cache write, which meant every daemon restart re-spawned
  // the engine + re-extracted every piece (~2-3s) until the broken
  // one was uninstalled. The catalog endpoint already returns only
  // successes (failures are surfaced via the daemon log + audit
  // script), so persisting the partial set is strictly better than
  // discarding it. Written only when something was freshly extracted —
  // a pure cache-hit boot (or a pure shared-cache boot) leaves the
  // user's file untouched.
  if (opts.cacheFile && opts.cacheKey && extracted > 0) {
    mkdirSync(dirname(opts.cacheFile), { recursive: true });
    const payload: CacheFileShape = { cacheKey: opts.cacheKey, pieces: userEntries };
    writeFileSync(opts.cacheFile, JSON.stringify(payload, null, 2) + "\n");
  }
  return { catalog: new PieceCatalog(out), failures };
}

/**
 * Resolve the dynamic properties of a piece whose resolvers read only their
 * sibling values. A property that fails to resolve is left out, so the step
 * keeps the readiness message that says what to do; it never fails the piece.
 * False when any failed, so the entry is not cached in that state.
 */
async function attachDynamicSchemas(
  handle: EngineHandle,
  piece: PieceDiscoveryEntry,
  meta: RawPieceMetadata,
  entry: PieceCatalogEntry,
  timeoutMs: number,
  reporter: (msg: string) => void,
): Promise<boolean> {
  let complete = true;
  const groups: Array<[Record<string, RawActionOrTrigger> | undefined, Record<string, PieceCatalogAction> | undefined]> = [
    [meta.actions, entry.actions],
    [meta.triggers, entry.triggers],
  ];
  for (const [raws, entries] of groups) {
    for (const [key, raw] of Object.entries(raws ?? {})) {
      const target = entries?.[key];
      if (!target) continue;
      try {
        const tables = await resolveDynamicSchemas(raw, (propertyName, input) => withTimeout(
          handle.executeDynamicProperty({
            pieceName: piece.name,
            pieceVersion: piece.version,
            actionOrTriggerName: key,
            propertyName,
            input,
          }),
          timeoutMs,
          `resolve ${piece.name}.${key}.${propertyName} timed out after ${timeoutMs}ms`,
        ));
        if (tables) target.dynamicSchemas = tables;
      } catch (e) {
        complete = false;
        reporter(`resolve dynamic properties of ${piece.name}.${key} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return complete;
}

/**
 * Thrown when an extraction outruns its per-piece budget.
 *
 * A distinct type because the two failure shapes need opposite handling and a
 * substring match on a message is not a fact: an engine that ANSWERED with an
 * error is alive and reusable, an engine that did not answer is still working
 * on the piece we walked away from and must be destroyed.
 */
export class PieceExtractionTimeoutError extends Error {}

/** Race a promise against a timeout; rejects with `message` on timeout. */
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new PieceExtractionTimeoutError(message)), ms),
    ),
  ]);
}

/* -------------------- conversion: upstream -> legacy shape ----------------- */

/**
 * Loose structural shape for upstream's `PieceMetadata`. We avoid the upstream
 * type directly because pulling it drags in zod runtime + auth/i18n surfaces
 * we don't need; the shape below is what we actually consume.
 */
export interface RawPieceMetadata {
  name?: string;
  displayName?: string;
  description?: string;
  actions?: Record<string, RawActionOrTrigger>;
  triggers?: Record<string, RawActionOrTrigger>;
  /**
   * Top-level piece auth. Activepieces typing on `PieceAuthProperty` is
   * a discriminated union over OAUTH2 / SECRET_TEXT / BASIC_AUTH /
   * CUSTOM_AUTH variants; we read it loosely here and project only the
   * fields the editor needs (`type`, `displayName`, `description`).
   */
  auth?: RawPieceAuth | RawPieceAuth[] | null;
}

interface RawPieceAuth {
  type?: string; displayName?: string; description?: string;
  username?: RawProp; password?: RawProp; props?: Record<string, RawProp>;
}

export interface RawActionOrTrigger {
  aiMetadata?: { description?: unknown; idempotent?: unknown };
  requireAuth?: boolean;
  name?: string;
  displayName?: string;
  description?: string;
  props?: Record<string, RawProp>;
  /** Triggers carry `sampleData`; our action extension carries `outputSample`. Both optional. */
  sampleData?: unknown;
  outputSample?: unknown;
}

export interface RawProp {
  type?: string;
  displayName?: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  properties?: Record<string, unknown>;
  defaultValue?: unknown;
  refreshers?: string[];
  options?: { options?: Array<{ value: unknown; label?: string; description?: string }> };
}

/** Convert an upstream `PieceMetadata` blob into the legacy `JarvisPiece`-style entry. */
export function metadataToCatalogEntry(meta: RawPieceMetadata | unknown): PieceCatalogEntry {
  const m = (meta ?? {}) as RawPieceMetadata;
  const name = typeof m.name === "string" ? m.name : "";
  const displayName = typeof m.displayName === "string" ? m.displayName : name;
  const description = typeof m.description === "string" ? m.description : "";
  const actions: Record<string, PieceCatalogAction> = {};
  if (m.actions) {
    for (const [key, raw] of Object.entries(m.actions)) {
      actions[key] = rawActionToCatalogAction(key, raw);
    }
  }
  const out: PieceCatalogEntry = { name, displayName, description, actions };
  if (m.triggers) {
    const triggers: Record<string, PieceCatalogTrigger> = {};
    for (const [key, raw] of Object.entries(m.triggers)) {
      triggers[key] = rawActionToCatalogAction(key, raw, /* isTrigger */ true);
    }
    out.triggers = triggers;
  }
  // Apply any Jarvis-specific catalog enrichments after the generic
  // projection finishes. Today this covers two upgrades on the
  // jarvis-trigger piece (on_event eventType -> enum, run_workflow
  // flow -> flow_ref). Centralising the gating keeps the generic
  // projection above piece-agnostic and gives the next "Jarvis tweak"
  // a single named home.
  enrichJarvisCatalogEntry(out);
  // Project piece.auth into the catalog's auth shape. We only forward
  // it when the upstream type is one of AppConnectionType's variants;
  // anything else (NO_AUTH, malformed) is treated as "no auth needed."
  // The piece's auth.type comes from upstream's PropertyType -- map it
  // to our AppConnectionType vocabulary so the editor + connection
  // listing share one name space.
  // Newer community pieces (including Slack 0.23.1) declare several auth
  // methods. The picker lists accounts across methods; use the first supported
  // method for its setup label instead of hiding authentication entirely.
  const auth = Array.isArray(m.auth) ? m.auth.find(a => a && typeof a.type === 'string' && projectAuthType(a.type)) : m.auth;
  if (auth && typeof auth === "object" && typeof auth.type === "string") {
    const projected = projectAuthType(auth.type);
    if (projected) {
      out.auth = {
        type: projected,
        ...(typeof auth.displayName === "string" ? { displayName: auth.displayName } : {}),
        ...(typeof auth.description === "string" ? { description: auth.description } : {}),
      };
      const fields = authFields(projected, auth);
      if (fields.length) out.auth.fields = fields;
    }
  }
  return out;
}

/**
 * Apply Jarvis-specific catalog enrichments AFTER the generic
 * projection in `metadataToCatalogEntry`. Each enrichment is gated by
 * piece identity and a defensive presence check on the target action /
 * trigger, so an upstream rename (or a Jarvis-piece source edit that
 * drops a sub-action) silently no-ops rather than crashing the catalog
 * build.
 *
 * The set of enrichments here is small and well-known:
 *   - jarvis-trigger:on_event   -- attach `dynamicSampleData` and
 *                                  promote `eventType` to enum.
 *   - jarvis-trigger:run_workflow -- promote `flow` to flow_ref.
 *
 * To add a new enrichment: add a guarded block here, document the
 * (piece, target) pair, and bump CATALOG_SCHEMA_VERSION so existing
 * on-disk caches re-project.
 */
export function enrichJarvisCatalogEntry(entry: PieceCatalogEntry): void {
  if (entry.name === "@jarvispieces/piece-jarvis-subflow" && entry.actions.call) upgradeRunWorkflowFlowFieldToFlowRef(entry.actions.call);
  if (entry.name === '@activepieces/piece-wrike') {
    for (const name of ['find_task', 'create_task', 'update_task']) if(entry.actions[name]) entry.actions[name]!.outputSample = {kind:'tasks', data:[{id:'IEAAAAAAKQAAAAAA',title:'Example task'}]};
    if(entry.actions.add_comment) entry.actions.add_comment.outputSample = {kind:'comments',data:[{id:'IEAAAAAAKMAAAAAA',text:'Example comment'}]};
  }
  if (entry.name === '@activepieces/piece-monday') {
    const samples: Record<string,unknown> = {
      monday_create_item: {data:{create_item:{id:'1234567890'}}},
      monday_get_item_column_values: {id:'1234567890',name:'Example item'},
      monday_update_item_name: {data:{change_multiple_column_values:{id:'1234567890',name:'Updated item'}}},
      monday_update_column_values_of_item: {data:{change_multiple_column_values:{id:'1234567890',name:'Example item'}}},
      monday_create_update: {data:{create_update:{id:'9876543210'}}},
    };
    for (const [name,sample] of Object.entries(samples)) if(entry.actions[name]) entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === '@activepieces/piece-todoist') {
    const task = {id:'6X7rM8997g3RQmvh', content:'Example task', description:'Task details', project_id:'6X7rM8997g3RQmvp', section_id:null, parent_id:null, labels:['work'], priority:1, checked:false, due:{date:'2026-10-30',string:'tomorrow',is_recurring:false,timezone:null}};
    for (const name of ['create_task','update_task','find_task']) if (entry.actions[name]) entry.actions[name]!.outputSample = task;
    if (entry.actions.mark_task_completed) {
      entry.actions.mark_task_completed.outputSample = {success:true,task_id:task.id,completed:true,recurrence_advanced:false};
      entry.actions.mark_task_completed.description += ' With the hosted Jarvis connection, completed is false and recurrence_advanced is true for a recurring task. Do not repeat completion for the same occurrence.';
    }
  }
  if (entry.name === '@activepieces/piece-linear') {
    const issue = {id:'11111111-1111-4111-8111-111111111111',identifier:'ENG-123',title:'Fix login timeout',url:'https://linear.app/example/issue/ENG-123',priority:2};
    const samples:Record<string,unknown> = {
      linear_get_issue: {...issue,team_id:'22222222-2222-4222-8222-222222222222',team_name:'Engineering',team_key:'ENG'},
      linear_search_issues:{items:[issue],count:1,total_count:1,has_next_page:false,end_cursor:'cursor'},
      linear_create_issue:{success:true,lastSyncId:1,issue},
      linear_update_issue:{success:true,lastSyncId:1,issue},
      linear_create_comment:{success:true,lastSyncId:1,comment:{id:'33333333-3333-4333-8333-333333333333',body:'Ready for review',url:'https://linear.app/example/issue/ENG-123#comment'}},
    };
    for(const [name,sample] of Object.entries(samples))if(entry.actions[name])entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === "@activepieces/piece-notion") {
    const id = "11111111-1111-4111-8111-111111111111";
    const page = {
      object: "page",
      id,
      url: "https://www.notion.so/" + id.replaceAll("-", ""),
      created_time: "2026-10-28T10:00:00.000Z",
      last_edited_time: "2026-10-28T10:00:00.000Z",
      archived: false,
      parent: { type: "page_id", page_id: id },
      properties: {
        title: {
          type: "title",
          title: [
            {
              type: "text",
              plain_text: "Meeting notes",
              text: { content: "Meeting notes" },
            },
          ],
        },
      },
    };
    const block = {
      object: "block",
      id,
      type: "paragraph",
      has_children: false,
      paragraph: {
        rich_text: [
          { type: "text", plain_text: "Notes", text: { content: "Notes" } },
        ],
      },
    };
    const samples: Record<string, unknown> = {
      createPage: page,
      append_to_page: {
        object: "list",
        results: [block],
        has_more: false,
        next_cursor: null,
      },
      notion_get_block_children: [block],
      find_page: {
        success: true,
        searchTerm: "Meeting",
        exactMatch: false,
        totalFound: 1,
        returned: 1,
        pages: [
          {
            id: page.id,
            title: "Meeting notes",
            url: page.url,
            created_time: page.created_time,
            last_edited_time: page.last_edited_time,
            archived: page.archived,
            parent: page.parent,
            properties: page.properties,
          },
        ],
        summary: {
          searchTerm: "Meeting",
          matchType: "partial match",
          totalFound: 1,
          returned: 1,
          hasMore: false,
        },
        message: "Returned 1 matching pages.",
      },
    };
    for (const [name, sample] of Object.entries(samples)) {
      const action = entry.actions[name];
      if (!action) continue;
      action.outputSample = sample;
      for (const field of action.inputSchema?.fields ?? []) {
        if (field.name === "pageId") {
          field.type = "string";
          field.placeholder = "Shared page ID or workflow variable";
          delete field.options;
        }
        if (field.name === "content")
          field.description =
            "Managed Jarvis connections write plain text (up to 20,000 characters). Markdown syntax is stored literally.";
        if (field.name === "markdown")
          field.description =
            "Managed Jarvis connections return block JSON. Leave Markdown off.";
        if (field.name === "depth")
          field.description =
            "Managed Jarvis connections support depth 1 to 3, with bounded content reads.";
      }
    }
  }
  if (entry.name === '@activepieces/piece-typeform') {
    // Accept IDs/expressions without upstream dropdown calls or an editor credential leak.
    for (const field of entry.actions.list_responses?.inputSchema?.fields ?? []) {
      if (field.name === 'form_id') {field.type='string';field.placeholder='Form ID or workflow variable';delete field.options;}
    }
    const form={id:'form_1',title:'Customer feedback',type:'form',fields:[{id:'field_1',ref:'feedback',title:'Your feedback',type:'short_text'}]};
    const samples:Record<string,unknown>={
      get_form:form,
      list_forms:{total_items:1,page_count:1,items:[{id:form.id,title:form.title,type:'form'}]},
      list_workspaces:{total_items:1,page_count:1,items:[{id:'workspace_1',name:'Team workspace'}]},
      list_responses:{total_items:1,page_count:1,items:[{response_id:'response_1',token:'response_1',response_type:'completed',submitted_at:'2026-10-28T10:00:00Z',answers:[{field:{id:'field_1',ref:'feedback',type:'short_text'},type:'text',text:'Useful service'}]}]},
    };
    for(const [name,sample] of Object.entries(samples))if(entry.actions[name])entry.actions[name]!.outputSample=sample;
  }
  if(entry.name==='@activepieces/piece-airtable') {
    const record={id:'recAAAAAAAAAAAAAA',createdTime:'2026-10-28T10:00:00.000Z',fields:{Name:'Example record'}};
    for(const name of ['create_record_ai','update_record_ai','get_record','search_records']) {
      const action=entry.actions[name];if(!action)continue;
      action.displayName=({create_record_ai:'Create Record',update_record_ai:'Update Record',get_record:'Get Record',search_records:'Find Records'} as Record<string,string>)[name]!;
      action.outputSample=name==='search_records'?{records:[record],count:1}:record;
      for(const field of action.inputSchema?.fields ?? []) {
        if(field.sourceType==='DROPDOWN'){field.type='string';field.placeholder='ID or workflow variable';delete field.options;}
        if(field.name==='record_id')field.description='Record ID, or the id output from an earlier Create Record or Find Records step.';
        if(field.name==='fields'){field.type='json';field.description='Existing field IDs or names and values as a JSON object. Managed connections support text, numbers, checkboxes, dates and existing select choices.';field.placeholder='{"Name":"Example record"}';}
      }
    }
  }
  if (entry.name === '@activepieces/piece-calendly') {
    const event={uri:'https://api.calendly.com/scheduled_events/event_1',name:'Introduction',status:'active',start_time:'2026-10-28T10:00:00Z',end_time:'2026-10-28T10:30:00Z',event_type:'https://api.calendly.com/event_types/type_1'};
    const samples:Record<string,unknown>={
      get_scheduled_event:event,
      list_scheduled_events:{items:[event],count:1,next_page_token:'next-page-token'},
      list_event_invitees:{items:[{uri:'https://api.calendly.com/scheduled_events/event_1/invitees/invitee_1',name:'Alex',email:'alex@example.test',status:'active',event:event.uri}],count:1,next_page_token:'next-page-token'},
      list_event_types:{items:[{uri:event.event_type,name:'Introduction',active:true,duration:30,scheduling_url:'https://calendly.com/example/introduction'}],count:1,next_page_token:'next-page-token'},
      create_scheduling_link:{booking_url:'https://calendly.com/d/example/introduction',owner:event.event_type,owner_type:'EventType'},
    };
    for(const [name,sample] of Object.entries(samples))if(entry.actions[name])entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === '@activepieces/piece-figma') {
    const comment = {id:'123456789012345678',file_key:'exampleFileKey',message:'Design feedback',created_at:'2026-10-29T12:00:00Z',user:{id:'123456789012345678',handle:'Designer'}};
    const samples: Record<string,unknown> = {
      get_file:{success:true,response_body:{name:'Example design',version:'123456789012345678',lastModified:'2026-10-29T12:00:00Z',document:{id:'0:0',type:'DOCUMENT',name:'Document',children:[]}}},
      get_comments:{success:true,response_body:{comments:[comment]}},
      post_comment:{success:true,request_body:{message:'Design feedback'},response_body:comment},
    };
    for (const [name,sample] of Object.entries(samples)) if (entry.actions[name]) entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === '@activepieces/piece-zoom') {
    const meeting = {id:12345678901,topic:'Example meeting',type:2,host_id:'zoom-user',start_time:'2030-06-01T14:00:00Z',duration:30,timezone:'UTC',agenda:'Example agenda',join_url:'https://zoom.us/j/12345678901'};
    for (const name of ['zoom_create_meeting','zoom_find_meeting','zoom_get_meeting']) if(entry.actions[name]) entry.actions[name]!.outputSample=meeting;
    for (const name of ['zoom_update_meeting','zoom_update_meeting_by_id']) if(entry.actions[name]) entry.actions[name]!.outputSample={success:true,message:'Meeting updated successfully',meeting_id:'12345678901'};
  }
  if (entry.name === '@activepieces/piece-gitlab') {
    const samples = {create_issue:{id:1001,iid:7,project_id:123,title:'Example issue',description:'Example details',state:'opened',web_url:'https://gitlab.com/example/sandbox/-/issues/7'}};
    for(const [name,sample] of Object.entries(samples))if(entry.actions[name])entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === '@activepieces/piece-pipedrive') {
    const person = {id:101,name:'Example contact'};
    const deal = {id:202,title:'Example deal'};
    for (const [name,sample] of Object.entries({
      'create-person':{success:true,data:person},'get-person':{success:true,data:person},'update-person':{success:true,data:person},
      'create-deal':{success:true,data:deal},'get-deal':{success:true,data:deal},'update-deal':{success:true,data:deal},
      'search-persons':{found:true,data:[{...person,result_score:1}],next_cursor:null},
      'search-deals':{found:true,data:[{...deal,result_score:1}],next_cursor:null},
    })) if(entry.actions[name]) entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === '@activepieces/piece-help-scout') {
    const samples = {
      find_customer:{found:true,data:{id:123,firstName:'Example',lastName:'Customer',email:'customer@example.test'}},
      find_conversation:{found:true,data:{id:456,number:12,mailboxId:34,subject:'Example request',status:'active',preview:'Example message',primaryCustomer:{id:123,email:'customer@example.test'}}},
      add_note:{id:'789'},
    };
    for(const [name,sample] of Object.entries(samples))if(entry.actions[name])entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === '@activepieces/piece-webflow') {
    const item = {id:'580e64008c9a982ac9b8b754',fieldData:{name:'Example draft',slug:'example-draft'},isDraft:true,isArchived:false,cmsLocaleId:'653ad57de882f528b32e810e',lastPublished:null,lastUpdated:'2026-10-29T12:00:00Z',createdOn:'2026-10-29T12:00:00Z'};
    for (const name of ['create_collection_item','update_collection_item','get_collection_item','find_collection_item']) {
      if (entry.actions[name]) entry.actions[name]!.outputSample = name === 'find_collection_item' ? {success:true,result:[item]} : item;
    }
  }
  if (entry.name === '@activepieces/piece-asana') {
    for (const action of Object.values(entry.actions)) {
      if (action.name !== 'create_task') continue;
      for (const field of action.inputSchema?.fields ?? []) {
        if (field.sourceType === 'DROPDOWN') {field.type='string';field.placeholder='Asana ID or workflow variable';delete field.options;}
        if (field.name === 'due_on') {field.placeholder='YYYY-MM-DD';field.description='The hosted Jarvis Asana connection requires the date as YYYY-MM-DD.';}
        if (field.name === 'tags') {field.type='json';field.sourceType='ARRAY';field.placeholder='[]';field.description='Tag IDs or exact tag names. The hosted Jarvis Asana connection does not support tags yet: leave this empty when using it.';delete field.options;}
      }
    }
    const task = {gid:'123456', resource_type:'task', name:'Example task', notes:'Task description', completed:false, due_on:'2026-10-30', due_at:null, start_on:null, assignee:{gid:'123', name:'Owner'}, projects:[{gid:'456',name:'Project'}], workspace:{gid:'789',name:'Workspace'}, permalink_url:'https://app.asana.com/0/456/123456'};
    const samples: Record<string,unknown> = {
      create_task:task, get_task:task, update_task:task,
      list_project_tasks:{data:[task],next_offset:null},
      add_task_comment:{gid:'654321',resource_type:'story',resource_subtype:'comment_added',type:'comment',text:'Task comment',created_at:'2026-10-27T12:00:00Z',created_by:{gid:'123',name:'Owner'},target:{gid:'123456',name:'Example task'},is_pinned:false},
    };
    for (const [name,sample] of Object.entries(samples)) if (entry.actions[name]) entry.actions[name]!.outputSample=sample;
  }
  if (entry.name === '@activepieces/piece-dropbox') {
    const listPath = entry.actions.list_dropbox_folder?.inputSchema?.fields.find(field => field.name === 'path');
    if (listPath) listPath.placeholder = '/ for Dropbox home, /folder or a workflow variable';
    const filenameOnly = entry.actions.search_dropbox?.inputSchema?.fields.find(field => field.name === 'filename_only');
    if (filenameOnly) filenameOnly.description = (filenameOnly.description ? filenameOnly.description + ' ' : '') + 'The hosted Jarvis Dropbox connection always matches file names only.';
    const item = {'.tag': 'folder', id: 'id:example', name: 'Example', path_lower: '/example', path_display: '/Example'};
    const samples: Record<string, unknown> = {
      create_new_dropbox_folder: {metadata: item}, get_dropbox_file_metadata: item,
      list_dropbox_folder: {entries: [item], cursor: 'example', has_more: false},
      search_dropbox: {matches: [{metadata: {'.tag': 'metadata', metadata: item}}], has_more: false},
    };
    for (const [name, sample] of Object.entries(samples)) if (entry.actions[name]) entry.actions[name]!.outputSample = sample;
  }
  if (entry.name === '@activepieces/piece-intercom') {
    // Legacy tag dropdowns enumerate contacts. Accept IDs/expressions without loading customer data into the editor.
    for (const field of entry.actions['add-or-remove-tag-on-contact']?.inputSchema?.fields ?? []) {
      if (field.sourceType === 'DROPDOWN') {field.type='string';field.placeholder='Intercom ID or workflow variable';delete field.options;}
    }
    const contact={type:'contact',id:'contact_1',role:'user',email:'contact@example.test',name:'Example contact',external_id:'customer_1'};
    const note={type:'note',id:'note_1',body:'Internal note',created_at:1793188800,contact:{type:'contact',id:'contact_1'},author:{type:'admin',id:'admin_1',name:'Owner'}};
    const tag={type:'tag',id:'tag_1',name:'Follow up'};
    const conversation={type:'conversation',id:'conversation_1',title:'Support request',state:'open',source:{body:'How can I update my account?'},contacts:{contacts:[{type:'contact',id:'contact_1'}]}};
    const part={id:'part_1',part_type:'note',body:'Internal note',created_at:1793188800,author:{type:'admin',id:'admin_1',name:'Owner'}};
    const samples:Record<string,unknown>={
      get_contact:contact,
      get_conversation_by_id:{...conversation,parts:[{id:part.id,part_type:part.part_type,body:part.body,created_at:part.created_at,author_type:'admin',author_id:'admin_1',author_name:'Owner'}]},
      add_note_to_contact:note,
      add_note_to_conversation_by_id:{...conversation,conversation_parts:{type:'conversation_part.list',conversation_parts:[part],total_count:1}},
      'list-all-tags':{type:'list',data:[tag]},'add-or-remove-tag-on-contact':tag,
    };
    for(const [name,sample] of Object.entries(samples))if(entry.actions[name])entry.actions[name]!.outputSample=sample;
  }

  // ClickUp 0.9.1 returns a task directly for these actions, not an HTTP envelope.
  // These stable fields let the picker wire task outputs into downstream steps.
  if (entry.name === '@activepieces/piece-clickup') {
    for (const name of ['create_task', 'get_list_task', 'get_task_by_name', 'update_task']) {
      const action = entry.actions[name];
      for (const field of action?.inputSchema?.fields ?? []) {
        if (field.sourceType === 'DROPDOWN') {field.type = 'string'; field.placeholder = 'Value, ID or workflow variable'; delete field.options;}
        if (field.sourceType === 'MULTI_SELECT_DROPDOWN') {field.type = 'json'; field.sourceType = 'ARRAY'; field.placeholder = '[]'; field.description = (field.description ?? '') + ' Enter an array of ClickUp user IDs.'; delete field.options;}
      }
      if (action && action.outputSample === undefined) action.outputSample = {
        id: 'task_example', name: 'Example task', url: 'https://app.clickup.com/t/task_example',
        status: {status: 'to do', type: 'open'}, list: {id: 'list_example', name: 'Sandbox'},
      };
    }
  }
  if (entry.name === '@activepieces/piece-mailchimp') {
    const subscriber = {id: 'b58996c504c5638798eb6b511e6f49af', list_id: 'audience1', email_address: 'user@example.com', status: 'subscribed'};
    const campaign = {id: 'campaign1', status: 'sent', settings: {title: 'Newsletter', subject_line: 'Latest news'}};
    const samples: Record<string, unknown> = {
      find_subscriber: {success: true, found: true, total_matches: 1, subscribers: [subscriber], primary_subscriber: subscriber},
      add_subscriber_to_tag: {success: true, data: {list_id: 'audience1', email_address: 'user@example.com', tag_name: 'Customer', status: 'active', automations_suppressed: true}},
      remove_subscriber_from_tag: {success: true, data: {list_id: 'audience1', email_address: 'user@example.com', tag_name: 'Customer', status: 'inactive', automations_suppressed: true}},
      find_campaign: {success: true, query: 'Newsletter', results: [{campaign}], total_items: 1, has_more: false},
      get_campaign_report: {success: true, report: {id: 'campaign1', campaign_title: 'Newsletter', emails_sent: 100, opens: {unique_opens: 30, open_rate: 0.3}, clicks: {unique_clicks: 5, click_rate: 0.05}, bounces: {hard_bounces: 0, soft_bounces: 0}}, summary: {campaign_title: 'Newsletter', emails_sent: 100, unique_opens: 30, unique_clicks: 5, open_rate: 0.3, click_rate: 0.05}},
    };
    for (const [name, sample] of Object.entries(samples)) {
      const action = entry.actions[name];
      if (!action) continue;
      if (action.outputSample === undefined) action.outputSample = sample;
      for (const field of action.inputSchema?.fields ?? []) {
        if (field.sourceType === 'DROPDOWN') {field.type = 'string'; field.placeholder = 'ID or workflow variable'; delete field.options;}
      }
    }
  }
  if (entry.name === '@activepieces/piece-github') {
    const issue = {id: 1, number: 42, title: 'Example issue', body: 'Description', state: 'open', html_url: 'https://github.com/owner/repo/issues/42', url: 'https://api.github.com/repos/owner/repo/issues/42'};
    const samples: Record<string, unknown> = {
      github_create_issue: {status: 201, body: issue}, getIssueInformation: {status: 200, body: issue}, update_issue: {status: 200, body: issue},
      createCommentOnAIssue: {status: 201, body: {id: 2, body: 'Comment', issue_url: issue.url, html_url: issue.html_url + '#issuecomment-2'}},
      find_issue: {found: true, result: [issue], total_count: 1, has_more: false},
    };
    for (const [name, sample] of Object.entries(samples)) {
      const action = entry.actions[name]; if (!action) continue;
      if (action.outputSample === undefined) action.outputSample = sample;
      for (const field of action.inputSchema?.fields ?? []) {
        if (field.name === 'repository') {field.type = 'json'; field.placeholder = '{"owner":"owner","repo":"repo"}'; delete field.options;}
        if (field.name === 'issue_number') {field.type = 'number'; delete field.options;}
      }
    }
  }
  if (entry.name === '@activepieces/piece-trello') {
    const board = {id:'aaaaaaaaaaaaaaaaaaaaaaaa',name:'Jarvis sandbox',closed:false};
    const list = {id:'bbbbbbbbbbbbbbbbbbbbbbbb',name:'To do',idBoard:board.id,closed:false};
    const card = {id:'cccccccccccccccccccccccc',name:'Example task',desc:'',idBoard:board.id,idList:list.id,closed:false,url:'https://trello.com/c/abcd1234'};
    for (const [name,sample] of Object.entries({list_boards:{boards:[board],count:1},list_lists:{lists:[list],count:1},get_card:card,create_card:card,move_card:card})) {
      const action=entry.actions[name];if(action && action.outputSample===undefined)action.outputSample=sample;
    }
  }
  if (entry.name === '@activepieces/piece-slack') {
    const channel = {id: 'C0123456789', name: 'jarvis-sandbox', is_member: true, is_archived: false};
    const find = entry.actions.slack_find_channel, info = entry.actions.slack_get_channel_info;
    if (find && find.outputSample === undefined) find.outputSample = channel;
    if (info && info.outputSample === undefined) info.outputSample = {ok: true, channel};
    for (const name of ['send_channel_message', 'slack_post_message']) {
      const action = entry.actions[name];
      if (action && action.outputSample === undefined) action.outputSample = {
        ok: true, channel: 'C0123456789', ts: '1710304378.475129', message: {text: 'Example message', ts: '1710304378.475129'},
      };
    }
  }
  if (entry.name !== JARVIS_ON_EVENT_TRIGGER.piece) return;
  const onEvent = entry.triggers?.[JARVIS_ON_EVENT_TRIGGER.trigger];
  if (onEvent) {
    onEvent.dynamicSampleData = buildOnEventDynamicSampleData();
    upgradeOnEventEventTypeFieldToEnum(onEvent);
  }
  const runWorkflow = entry.actions["run_workflow"];
  if (runWorkflow) {
    upgradeRunWorkflowFlowFieldToFlowRef(runWorkflow);
  }
}

/**
 * Build the `dynamicSampleData` map for jarvis-trigger:on_event. Each
 * entry surfaces the full envelope the trigger emits when configured for
 * that event type -- not just the payload -- so consumers (variable
 * picker, composer prompt) get an output sample they can wire from
 * verbatim without splicing the envelope themselves.
 *
 * Sourced from `WORKFLOW_EVENT_TYPES` so adding a new event type lights
 * up everywhere automatically: add it to the registry, restart the
 * daemon, the picker and the composer both see it.
 */
export function buildOnEventDynamicSampleData(): {
  propName: string;
  samples: Record<string, unknown>;
} {
  const samples: Record<string, unknown> = {};
  for (const meta of WORKFLOW_EVENT_TYPES) {
    samples[meta.type] = {
      id: "evt_sample",
      eventType: meta.type,
      payload: meta.payloadExample ?? {},
      timestamp: 0,
    };
  }
  return { propName: "eventType", samples };
}

/**
 * Rewrite the `eventType` input field on the on_event trigger from a
 * free-text string into an enum populated from `WORKFLOW_EVENT_TYPES`.
 * In-place so the surrounding projection treats the trigger entry
 * normally.
 *
 * Resilient to schema drift: if the trigger has no `inputSchema`, no
 * `fields` array, or no `eventType` field at all (which would mean the
 * piece source was renamed without updating this projection), we leave
 * the schema untouched and let the field stay free-text. Better to ship
 * a slightly worse UX than to silently drop a required field.
 */
function upgradeOnEventEventTypeFieldToEnum(trigger: PieceCatalogTrigger): void {
  const fields = trigger.inputSchema?.fields;
  if (!fields) return;
  const eventTypeField = fields.find((f) => f.name === "eventType");
  if (!eventTypeField) return;
  eventTypeField.type = "enum";
  eventTypeField.options = WORKFLOW_EVENT_TYPES.map((meta) => ({
    value: meta.type,
    // Canonical id as the label too: the LLM composer and downstream
    // pieces match on the exact string, so showing it verbatim avoids
    // any user confusion about "what do I write here." The description
    // is surfaced as a hover tooltip via the editor's <option title>.
    label: meta.type,
    description: meta.description,
    // Group by the source segment of the canonical id
    // (`observer.clipboard_changed` -> `observer`) so the editor's
    // <select> can render <optgroup> headers and stay scannable as
    // the registry grows.
    group: meta.type.includes(".") ? meta.type.slice(0, meta.type.indexOf(".")) : undefined,
  }));
}

/**
 * Rewrite the `flow` input field on jarvis-trigger's `run_workflow`
 * action from a plain string to `flow_ref`. The editor renders
 * `flow_ref` as a searchable popover backed by `/api/workflows`, so the
 * user picks from a list of their workflows by display name instead of
 * having to remember and type a flow id.
 *
 * Same resilience as the on_event enum upgrade: no-op if the input
 * schema or the `flow` field is missing (defensive against future
 * piece-source renames).
 */
function upgradeRunWorkflowFlowFieldToFlowRef(action: PieceCatalogAction): void {
  const fields = action.inputSchema?.fields;
  if (!fields) return;
  const flowField = fields.find((f) => f.name === "flow");
  if (!flowField) return;
  flowField.type = "flow_ref";
}

/**
 * Map upstream's `PropertyType` (which AP uses for piece auth as well
 * as field types) to the `AppConnectionType` vocabulary used by the
 * connections panel + connection store. Returns null for property
 * types that aren't connection-shaped (NO_AUTH, MARKDOWN, etc.).
 */
function projectAuthType(t: string): PieceCatalogAuth["type"] | null {
  switch (t) {
    case "OAUTH2": return "OAUTH2";
    case "PLATFORM_OAUTH2": return "PLATFORM_OAUTH2";
    case "CLOUD_OAUTH2": return "CLOUD_OAUTH2";
    case "SECRET_TEXT": return "SECRET_TEXT";
    case "BASIC_AUTH": return "BASIC_AUTH";
    case "CUSTOM_AUTH": return "CUSTOM_AUTH";
    default: return null;
  }
}

const AUTH_FIELD_KINDS: Record<string, PieceAuthField["kind"]> = {
  SHORT_TEXT: "text", LONG_TEXT: "long_text", SECRET_TEXT: "secret", NUMBER: "number", CHECKBOX: "boolean",
  STATIC_DROPDOWN: "select", JSON: "json", OBJECT: "json", ARRAY: "json",
};

function authFields(type: PieceCatalogAuth["type"], auth: RawPieceAuth): PieceAuthField[] {
  const field = (name: string, raw: RawProp | undefined, kind: PieceAuthField["kind"], required: boolean): PieceAuthField => ({
    name, kind, required,
    label: typeof raw?.displayName === "string" && raw.displayName ? raw.displayName : name,
    ...(typeof raw?.description === "string" && raw.description ? { description: raw.description } : {}),
  });
  if (type === "BASIC_AUTH") return [field("username", auth.username ?? { displayName: "Username" }, "text", true),
    field("password", auth.password ?? { displayName: "Password" }, "secret", true)];
  if (type !== "CUSTOM_AUTH" || !auth.props || typeof auth.props !== "object") return [];
  const plain = (value: unknown): value is string | number | boolean => ["string", "number", "boolean"].includes(typeof value);
  return Object.entries(auth.props).flatMap(([name, raw]) => {
    if (!raw || typeof raw !== "object" || raw.type === "MARKDOWN") return [];
    const options = Array.isArray(raw.options?.options)
      ? raw.options.options.flatMap(o => o && plain(o.value) ? [{ value: o.value, label: typeof o.label === "string" ? o.label : String(o.value) }] : []) : [];
    // A choice without its choices cannot be shown as one; the app still gets what is typed.
    const kind = AUTH_FIELD_KINDS[raw.type ?? ""] ?? "text";
    return [{ ...field(name, raw, kind === "select" && !options.length ? "text" : kind, raw.required === true),
      ...(kind === "select" && options.length ? { options } : {}),
      ...(plain(raw.defaultValue) ? { default: raw.defaultValue } : {}) }];
  });
}

function rawActionToCatalogAction(
  fallbackName: string,
  raw: RawActionOrTrigger,
  isTrigger = false,
): PieceCatalogAction & { sampleData?: unknown } {
  const out: PieceCatalogAction & { sampleData?: unknown } = {
    name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : fallbackName,
    displayName: typeof raw.displayName === "string" ? raw.displayName : fallbackName,
    description: typeof raw.description === "string" ? raw.description : "",
  };
  if (typeof raw.requireAuth === 'boolean') out.requireAuth = raw.requireAuth;
  if (raw.aiMetadata && typeof raw.aiMetadata === 'object') {
    const metadata: NonNullable<PieceCatalogAction['aiMetadata']> = {};
    if (typeof raw.aiMetadata.description === 'string') metadata.description = raw.aiMetadata.description.slice(0, 4000);
    if (typeof raw.aiMetadata.idempotent === 'boolean') metadata.idempotent = raw.aiMetadata.idempotent;
    if (Object.keys(metadata).length) out.aiMetadata = metadata;
  }
  if (raw.props) {
    out.inputSchema = propsToInputSchema(raw.props);
  }
  // Carry through declared output samples. Actions use `outputSample`
  // (Jarvis extension); triggers use upstream `sampleData`. Both can be
  // any JSON value -- we don't validate the shape here. Editor consumers
  // skip non-object samples (the variable picker needs top-level keys).
  if (raw.outputSample !== undefined) {
    out.outputSample = raw.outputSample;
  }
  if (isTrigger && raw.sampleData !== undefined) {
    out.sampleData = raw.sampleData;
  }
  return out;
}

/** Map upstream `PiecePropertyMap` -> legacy `PieceInputSchema`. */
export function propsToInputSchema(
  props: Record<string, RawProp>,
): PieceInputSchema {
  const fields: PieceInputField[] = [];
  for (const [name, prop] of Object.entries(props)) {
    const mapped = mapProp(name, prop);
    if (mapped) fields.push(mapped);
  }
  return { fields };
}

function mapProp(name: string, prop: RawProp): PieceInputField | null {
  const type = mapPropType(prop.type);
  if (type === null) return null; // auth fields, markdown -- not user inputs
  const out: PieceInputField = {
    name,
    sourceType: prop.type,
    label:
      typeof prop.displayName === "string" && prop.displayName.length > 0
        ? prop.displayName
        : name,
    type,
    required: prop.required === true,
  };
  if (typeof prop.description === "string" && prop.description.length > 0) {
    out.description = prop.description;
  }
  if (typeof prop.placeholder === "string" && prop.placeholder.length > 0) {
    out.placeholder = prop.placeholder;
  }
  if (prop.defaultValue !== undefined) out.default = prop.defaultValue;
  if (prop.type === 'ARRAY') {
    out.arrayHasProperties = !!prop.properties;
    if (prop.properties !== undefined) out.arrayProperties = prop.properties;
  }
  if (
    (type === "enum" || type === "multi_enum") &&
    prop.options &&
    Array.isArray(prop.options.options)
  ) {
    const opts: Array<{ value: string; label: string; description?: string }> = [];
    for (const o of prop.options.options) {
      if (o == null) continue;
      const value =
        typeof o.value === "string" || typeof o.value === "number" || typeof o.value === "boolean"
          ? String(o.value)
          : "";
      if (value.length === 0) continue;
      const opt: { value: string; label: string; description?: string } = {
        value,
        label: typeof o.label === "string" ? o.label : value,
      };
      if (typeof o.description === "string" && o.description.length > 0) opt.description = o.description;
      opts.push(opt);
    }
    if (opts.length > 0) out.options = opts;
  }
  return out;
}

/**
 * Map an upstream `PropertyType` to our `PieceInputType`. Returns `null` for
 * properties that aren't user-fillable inputs (auth, markdown display blocks)
 * so the caller drops them from the schema.
 */
function mapPropType(t: string | undefined): PieceInputType | null {
  switch (t) {
    case "SHORT_TEXT":
    case "COLOR":
      return "string";
    case "DATE_TIME":
      return "datetime";
    case "LONG_TEXT":
      return "long_text";
    case "NUMBER":
      return "number";
    case "CHECKBOX":
      return "boolean";
    case "STATIC_DROPDOWN":
    case "DROPDOWN":
      return "enum";
    case "STATIC_MULTI_SELECT_DROPDOWN":
    case "MULTI_SELECT_DROPDOWN":
      return "multi_enum";
    case "JSON":
    case "OBJECT":
    case "ARRAY":
    case "FILE":
    case "DYNAMIC":
    case "CUSTOM":
      return "json";
    case "MARKDOWN":
    case "OAUTH2":
    case "SECRET_TEXT":
    case "BASIC_AUTH":
    case "CUSTOM_AUTH":
      return null;
    default:
      // Unknown type -- accept as raw JSON so the field still exists in the
      // catalog and the dashboard can render a fallback editor.
      return "json";
  }
}
