#!/usr/bin/env bun
/**
 * Download the catalog's app logos once, shrink them, and store them in the
 * repo, so an installed Pillow serves them itself and never asks another
 * company's server for them.
 *
 *   bun run sync:piece-icons
 *
 * Run it after the catalog gains pieces and commit what it changes:
 * `ui/public/app-icons/` and `src/workflows/pieces-library/icons-generated.ts`.
 * A logo that cannot be fetched keeps its committed version.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { GENERATED } from "../src/workflows/pieces-library/catalog-generated";
import { EXCLUDED } from "../src/workflows/pieces-library/catalog-overrides";
import { PIECE_ICONS } from "../src/workflows/pieces-library/icons-generated";
import { ICON_MAX_SOURCE_BYTES, iconFileName, renderIconsFile, toIcon } from "./lib/piece-icons";

const ICON_DIR = resolve(import.meta.dir, "../ui/public/app-icons");
const INDEX_FILE = resolve(import.meta.dir, "../src/workflows/pieces-library/icons-generated.ts");
const CONCURRENCY = 8, ATTEMPTS = 3;

async function download(url: string): Promise<Uint8Array> {
  if (new URL(url).protocol !== "https:") throw new Error("not https");
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch((error: Error) => error);
    if (response instanceof Response && response.ok) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > ICON_MAX_SOURCE_BYTES) throw new Error(`${bytes.length} bytes is too large`);
      return bytes;
    }
    const gone = response instanceof Response && response.status >= 400 && response.status < 500 && response.status !== 429;
    if (gone || attempt === ATTEMPTS) throw new Error(response instanceof Response ? `HTTP ${response.status}` : response.message);
    await Bun.sleep(1000 * attempt);
  }
}

mkdirSync(ICON_DIR, { recursive: true });
const pieces = GENERATED.filter((piece) => piece.logoUrl && !Object.hasOwn(EXCLUDED, piece.id));
const icons: Record<string, string> = {}, problems: string[] = [];
const queue = [...pieces];
let bytes = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  for (let piece = queue.pop(); piece; piece = queue.pop()) {
    try {
      const webp = await toIcon(await download(piece.logoUrl!));
      const name = iconFileName(piece.id, webp);
      writeFileSync(join(ICON_DIR, name), webp);
      icons[piece.id] = name;
      bytes += webp.length;
    } catch (error) {
      const kept = PIECE_ICONS[piece.id];
      if (kept && existsSync(join(ICON_DIR, kept))) icons[piece.id] = kept;
      problems.push(`${piece.id}: ${(error as Error).message}${icons[piece.id] ? " (kept the committed logo)" : " (no logo)"}`);
    }
  }
}));
// A dead host must not wipe the committed set.
if (problems.length > pieces.length * 0.1) {
  console.error(`${problems.length} of ${pieces.length} logos failed, so nothing was removed or indexed.\n${problems.slice(0, 10).join("\n")}`);
  process.exit(1);
}
writeFileSync(INDEX_FILE, renderIconsFile(icons));
const used = new Set(Object.values(icons));
for (const file of readdirSync(ICON_DIR)) if (file.endsWith(".webp") && !used.has(file)) rmSync(join(ICON_DIR, file));
console.log(`${used.size} logos, ${(bytes / 1e6).toFixed(1)} MB`);
for (const problem of problems.sort()) console.warn(`  ${problem}`);
