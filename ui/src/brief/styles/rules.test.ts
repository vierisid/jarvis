import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// One set of sizes for the whole dashboard. A page takes its text sizes and corner sizes from the names in
// styles/index.css (--brief-text-*, --brief-corner-*), so changing one of them changes every page.
// A literal size in a page's own stylesheet is how pages drift apart, so this test refuses it.
const ROOT = join(import.meta.dir, "..");
// Design references and the two files that define the names are the only places a literal belongs.
// The home page behind the chat (today/) keeps its own display sizes until it is removed.
const EXEMPT = (file: string) =>
  file.endsWith("specimen.css") || file === "styles/index.css" || file.startsWith("today/") || file.startsWith("preview/");
// entry/foundation.css keeps the developer preview's old rules next to the shared ones.
const LEGACY_LINES: Record<string, RegExp> = { "entry/foundation.css": /^\.brief-foundation/ };

function sheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sheets(path) : entry.name.endsWith(".css") ? [path] : [];
  });
}
function offences(pattern: RegExp): string[] {
  const found: string[] = [];
  for (const path of sheets(ROOT)) {
    const file = relative(ROOT, path);
    if (EXEMPT(file)) continue;
    readFileSync(path, "utf8").split("\n").forEach((line, index) => {
      if (LEGACY_LINES[file]?.test(line.trim())) return;
      if (pattern.test(line)) found.push(`${file}:${index + 1}`);
    });
  }
  return found;
}

test("no page sets a text size in pixels of its own", () => {
  expect(offences(/font-size\s*:\s*\d+px|font\s*:[^;{}]*\b\d+px\s*\//)).toEqual([]);
});

test("no page sets a corner size of its own beyond a hairline detail", () => {
  // Up to 6px is a detail (a progress bar, a checkbox). A full pill (99px) and a circle (50%) are shapes, not sizes.
  expect(offences(/border-radius\s*:[^;{}]*\b(?!99px)([7-9]|[1-9]\d+)px/)).toEqual([]);
});
