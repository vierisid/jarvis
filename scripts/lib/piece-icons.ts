/**
 * App logos for the catalog: turn whatever upstream publishes into one small
 * WebP per piece. Used by scripts/sync-piece-icons.ts, which a person runs and
 * commits; nothing here runs in an installed Pillow.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The largest place a logo is shown is 28 CSS pixels, so this stays sharp at 3x. */
export const ICON_SIZE = 96;
export const ICON_MAX_SOURCE_BYTES = 5_000_000;

export function isSvg(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("utf8").trimStart();
  return head.startsWith("<") && /<svg[\s>]/i.test(Buffer.from(bytes.subarray(0, 8192)).toString("utf8"));
}

/** The content hash makes the name change with the picture, so browsers may keep it for good. */
export function iconFileName(id: string, webp: Uint8Array): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`unsafe piece id "${id}"`);
  return `${id}-${createHash("sha256").update(webp).digest("hex").slice(0, 8)}.webp`;
}

/** Give the root element a large size: many logos declare 24px or "1em", which a renderer draws tiny or cropped. */
export function enlargeSvg(svg: string, size: number): string {
  return svg.replace(/<svg\b[^>]*>/i, (root) => {
    const read = (name: string) => Number(new RegExp(`\\s${name}=["']([\\d.]+)(?:px)?["']`, "i").exec(root)?.[1]);
    const width = read("width"), height = read("height");
    const box = /\sviewBox=/i.test(root) || !(width > 0 && height > 0) ? "" : ` viewBox="0 0 ${width} ${height}"`;
    return root.replace(/\s(?:width|height)=(?:"[^"]*"|'[^']*')/gi, "").replace(/^<svg/i, `<svg width="${size}" height="${size}"${box}`);
  });
}

/**
 * SVG is drawn to pixels and never shipped: it can carry script, and these
 * files are served from the dashboard's own origin.
 */
function rasterizeSvg(svg: Uint8Array): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "piece-icon-"));
  try {
    const from = join(dir, "in.svg"), to = join(dir, "out.png");
    writeFileSync(from, enlargeSvg(Buffer.from(svg).toString("utf8"), ICON_SIZE * 4));
    const tools: [string, string[]][] = [
      ["rsvg-convert", ["--output", to, from]],
      ...(process.platform === "darwin" ? [["sips", ["-s", "format", "png", from, "--out", to]] as [string, string[]]] : []),
    ];
    for (const [tool, args] of tools) {
      if (Bun.which(tool) && spawnSync(tool, args, { timeout: 20_000 }).status === 0) return readFileSync(to);
    }
    throw new Error("no SVG renderer worked (install librsvg for rsvg-convert)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Bun's image tool, which the installed type package does not describe yet. */
interface BunImage {
  resize(width: number, height: number, options: { fit: "inside"; withoutEnlargement: boolean }): BunImage;
  webp(options: { quality: number }): BunImage;
  bytes(): Promise<Uint8Array>;
}
const { Image } = Bun as unknown as { Image?: new (source: Uint8Array) => BunImage };

export async function toIcon(source: Uint8Array): Promise<Uint8Array> {
  if (!Image) throw new Error("this Bun has no image support; update Bun to 1.4 or later");
  const pixels = isSvg(source) ? rasterizeSvg(source) : source;
  return new Image(pixels)
    .resize(ICON_SIZE, ICON_SIZE, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .bytes();
}

export function renderIconsFile(icons: Record<string, string>): string {
  return [
    "/**",
    " * AUTO-GENERATED -- DO NOT EDIT BY HAND.",
    " *",
    " * The logos in `ui/public/app-icons`, by piece id. Regenerate both with",
    " * `bun run sync:piece-icons`. A piece that is not listed shows a plain icon.",
    " */",
    "export const PIECE_ICONS: Readonly<Record<string, string>> = {",
    ...Object.keys(icons).sort().map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(icons[id])},`),
    "};",
    "",
  ].join("\n");
}
