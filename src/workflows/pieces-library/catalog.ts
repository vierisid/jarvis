/**
 * Pieces catalog -- the merge layer.
 *
 * Two inputs:
 *   - `catalog-generated.ts` (auto): every `@activepieces/piece-*` package
 *     known to upstream at the pinned SHA. Refreshed by the sync action.
 *   - `catalog-overrides.ts` (hand): verified-tier promotions, exclusions,
 *     version pins, size overrides, description overrides.
 *
 * This file applies the overrides onto the generated list and exports the
 * final `CATALOG`. Consumers (API routes, installer, UI) read from here and
 * shouldn't reach into the underlying files directly.
 *
 * Trust model:
 *   - `tier: "verified"` -- the id appeared in `VERIFIED` in overrides.
 *     Someone read the source, ran a smoke test, and signed off (date in
 *     `VERIFIED_METADATA`).
 *   - `tier: "community"` -- everything else. Installed from npm at the
 *     user's request and run by the workflow engine with the daemon's own
 *     permissions (there is no isolation layer), but has not been
 *     individually reviewed. The Library UI surfaces a preamble explaining
 *     this distinction so users opt in with their eyes open.
 */

import { GENERATED, type GeneratedCatalogEntry } from "./catalog-generated";
import { PIECE_ICONS } from "./icons-generated";
import {
  DESCRIPTION_OVERRIDE,
  EXCLUDED,
  SHARED_BUILD_EXCLUDED,
  SIZE_OVERRIDE,
  VERIFIED,
  VERIFIED_METADATA,
  VERSION_PIN,
} from "./catalog-overrides";

export type PieceTier = "verified" | "community";

export interface CatalogEntry {
  /**
   * Stable Jarvis-side id. URL slug, manifest key. NEVER rename once shipped --
   * existing installs reference pieces by this id and would orphan on rename.
   */
  id: string;
  /** npm package name resolved at install time. */
  npmPackage: string;
  /**
   * Semver range bun resolves against. Default `^x.y.z` from the generator;
   * `VERSION_PIN` in overrides can swap to `~x.y.z` or an exact pin.
   */
  versionRange: string;
  displayName: string;
  description: string;
  /** The logo as Pillow serves it, from `ui/public/app-icons`. Absent when there is none. */
  iconUrl?: string;
  categories?: string[];
  /**
   * Exact version Jarvis last tested end-to-end. For verified pieces this
   * is set by the human reviewer; for community pieces it tracks the latest
   * version the sync script saw on npm.
   */
  vettedVersion: string;
  /**
   * ISO date of the most recent manual audit. Present on verified pieces;
   * undefined on community pieces (they haven't been audited).
   */
  vettedAt?: string;
  sourceUrl: string;
  /** SPDX identifier for the piece's own license (deps may differ). */
  licenseSpdx: string;
  /**
   * Approximate on-disk size of the piece + its transitive deps after
   * `bun install`, in megabytes. Hand-measured via `SIZE_OVERRIDE`;
   * undefined when never measured (most community pieces).
   */
  estimatedSizeMb?: number;
  /** Trust tier. See file header. */
  tier: PieceTier;
}

/**
 * Build the final catalog by applying overrides to the generated list.
 * Computed once at module load -- the inputs are static.
 */
export function buildCatalog(generated: readonly GeneratedCatalogEntry[] = GENERATED): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  for (const g of generated) {
    // Every run, against whatever the sync last wrote: the generated list is
    // the upstream one and keeps listing an excluded piece.
    if (Object.hasOwn(EXCLUDED, g.id)) continue;
    out.push(mergeEntry(g));
  }
  // Stable sort: verified first (so they appear at the top of the UI),
  // then alphabetical within tier. Ties stable.
  out.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === "verified" ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });
  return out;
}

function mergeEntry(g: GeneratedCatalogEntry): CatalogEntry {
  const tier: PieceTier = VERIFIED.has(g.id) ? "verified" : "community";
  const pin = VERSION_PIN[g.id];

  // Merge per the precedence:
  //   - VERSION_PIN beats generated for versionRange + vettedVersion.
  //   - DESCRIPTION_OVERRIDE beats generated for description.
  //   - SIZE_OVERRIDE adds an estimatedSizeMb when the generator had none.
  //   - VERIFIED_METADATA supplies vettedAt for verified entries.
  // A verified piece installs the exact version that was reviewed. The
  // review is of a specific release, so an open range would let a later
  // minor land on the user's machine without anyone having looked at it;
  // a catalog re-sync (a reviewable repo change) is how the pin moves, and
  // the sync only moves it to a version the piece's governed adapter covers
  // (scripts/lib/verified-upgrade.ts).
  // Community pieces keep the generated range: nobody vouched for any
  // particular version of those.
  const vettedVersion = pin?.vettedVersion ?? g.latestVersion;
  const versionRange = pin?.versionRange ?? (tier === "verified" ? vettedVersion : g.versionRange);

  const entry: CatalogEntry = {
    id: g.id,
    npmPackage: g.npmPackage,
    versionRange,
    vettedVersion,
    displayName: g.displayName,
    description: DESCRIPTION_OVERRIDE[g.id] ?? g.description,
    ...(Object.hasOwn(PIECE_ICONS, g.id) ? { iconUrl: `/app-icons/${PIECE_ICONS[g.id]}` } : {}),
    ...(g.categories?.length ? { categories: [...g.categories] } : {}),
    sourceUrl: g.sourceUrl,
    licenseSpdx: g.licenseSpdx,
    tier,
  };

  const size = SIZE_OVERRIDE[g.id];
  if (size !== undefined) entry.estimatedSizeMb = size;

  if (tier === "verified") {
    const meta = VERIFIED_METADATA[g.id];
    if (meta) entry.vettedAt = meta.vettedAt;
  }

  return entry;
}

/**
 * The merged catalog. Verified pieces first, then community, alphabetised
 * within each tier. Re-exported here is the SINGLE source of truth for
 * callers; never read from `catalog-generated` / `catalog-overrides` directly
 * outside this file.
 */
export const CATALOG: CatalogEntry[] = buildCatalog();

/** Look up a catalog entry by Jarvis-side id. Returns null when missing. */
export function findCatalogEntry(id: string): CatalogEntry | null {
  return CATALOG.find((entry) => entry.id === id) ?? null;
}

/**
 * Stable map keyed by id, useful in callers that look up entries repeatedly
 * (the API route handlers, the reconciler). Memoized -- CATALOG is immutable
 * after module load, so one Map serves every caller. Do not mutate the
 * returned Map; it is shared.
 */
let catalogByIdCache: Map<string, CatalogEntry> | null = null;
export function catalogById(): Map<string, CatalogEntry> {
  catalogByIdCache ??= new Map(CATALOG.map((entry) => [entry.id, entry]));
  return catalogByIdCache;
}

/**
 * The pieces a host-managed install has: the catalog minus
 * SHARED_BUILD_EXCLUDED (#971). scripts/build-shared-runtime.ts installs
 * exactly these into the shared tree, and the managed Library lists exactly
 * these, so a tenant is never offered a piece the host did not install.
 */
export function sharedBuildCatalog(): CatalogEntry[] {
  return CATALOG.filter((entry) => !Object.hasOwn(SHARED_BUILD_EXCLUDED, entry.id));
}

/**
 * Everything the hosted shared tree leaves out, as id -> reason: the pieces
 * excluded everywhere (EXCLUDED, never in CATALOG) and the ones excluded from
 * the shared tree only. scripts/build-shared-runtime.ts logs and records
 * these, so a hosted build never drops a piece silently.
 */
export function sharedBuildExclusions(): Readonly<Record<string, string>> {
  return { ...EXCLUDED, ...SHARED_BUILD_EXCLUDED };
}

/** Why a piece is excluded everywhere, or null when it is not. */
export function excludedReason(id: string): string | null {
  return Object.hasOwn(EXCLUDED, id) ? EXCLUDED[id]! : null;
}

/** A piece the installer refuses because the catalog excludes it everywhere. */
export class PieceExcludedError extends Error {
  readonly code = "PIECE_EXCLUDED" as const;
  constructor(
    readonly pieceId: string,
    readonly reason: string,
  ) {
    super(`piece "${pieceId}" cannot be installed: ${reason}`);
    this.name = "PieceExcludedError";
  }
}

/**
 * What a self-managed Library shows for a piece the manifest has installed
 * but the catalog no longer lists: an EXCLUDED one, or one upstream dropped.
 * Names come from the generated list when it still has the piece. The row
 * offers only Uninstall; the reason says why there is no Install or Update.
 */
export function withdrawnPiece(id: string): {
  displayName: string;
  description: string;
  sourceUrl: string | null;
  licenseSpdx: string | null;
  reason: string;
} {
  const g = GENERATED.find((entry) => entry.id === id);
  return {
    displayName: g?.displayName ?? id,
    description: g?.description ?? "",
    sourceUrl: g?.sourceUrl ?? null,
    licenseSpdx: g?.licenseSpdx ?? null,
    reason:
      excludedReason(id) ??
      "This piece is no longer in the Jarvis catalog, so it can no longer be installed or updated here.",
  };
}
