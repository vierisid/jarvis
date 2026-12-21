import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The citron fill is about 1.15:1 against the white card of the light theme: the
// main button had no visible edge there. On light it is drawn with an edge of the
// citron mixed half with its ink; on dark, where citron stands out, nothing changes.
const css = readFileSync(join(import.meta.dir, "controls.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const block = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no block ${selector}`);
  return css.slice(at, css.indexOf("}", at));
};
const token = (body: string, name: string): string | undefined => new RegExp(`--${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const half = (a: string, b: string): string =>
  "#" + rgb(a).map((v, i) => Math.round((v + rgb(b)[i]!) / 2).toString(16).padStart(2, "0").toUpperCase()).join("");

describe("the citron main button on a light ground", () => {
  const light = [block(".brief-root"), block(':root .brief-root[data-brief-theme="light"]')];
  const dark = block(':root[data-theme="dark"] .brief-root, :root .brief-root[data-brief-theme="dark"]');

  test("has an edge derived from its own tokens that a person can see on white and on the canvas", () => {
    for (const body of light) {
      const fill = token(body, "brief-primary")!, ink = token(body, "brief-primary-ink")!, edge = token(body, "brief-primary-edge");
      expect(contrast(fill, "#FFFFFF")).toBeLessThan(1.5); // the problem: the fill alone does not show
      expect(edge).toBe(half(fill, ink));
      expect(contrast(edge!, "#FFFFFF")).toBeGreaterThanOrEqual(3);
      expect(contrast(edge!, "#FAFBFC")).toBeGreaterThanOrEqual(3);
    }
  });

  test("dark keeps the button as it was", () => {
    expect(token(dark, "brief-primary-edge")).toBe("transparent");
  });

  test("the primary button draws that edge", () => {
    expect(css).toMatch(/\.brief-root \.brief-button--primary \{[^}]*border-color:\s*var\(--brief-primary-edge\)/);
  });
});
