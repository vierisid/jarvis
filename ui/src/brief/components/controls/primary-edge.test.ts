import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The main button is ink on canvas in both themes, so it stands out without an edge.
const read = (path: string) => readFileSync(join(import.meta.dir, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = read("controls.css"), theme = read("../../styles/index.css");
const values = (name: string) => [...theme.matchAll(new RegExp(`--${name}:\\s*(#[0-9A-F]{6});`, "gi"))].map(match => match[1]!);
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("the main button", () => {
  test("is ink with canvas text in every theme block", () => {
    const fills = [...css.matchAll(/--brief-primary:\s*([^;]+);/g)].map(match => match[1]);
    const inks = [...css.matchAll(/--brief-primary-ink:\s*([^;]+);/g)].map(match => match[1]);
    expect(fills).toEqual(Array(3).fill("var(--brief-ink)"));
    expect(inks).toEqual(Array(3).fill("var(--brief-canvas)"));
    expect(css).toMatch(/\.brief-root \.brief-button--primary \{[^}]*background: var\(--brief-primary\); color: var\(--brief-primary-ink\)/);
  });

  test("stands out from the page and keeps its text readable in light and dark", () => {
    const ink = values("brief-ink"), canvas = values("brief-canvas"), card = values("brief-card");
    expect(ink.length).toBeGreaterThanOrEqual(2);
    expect(canvas.length).toBe(ink.length);
    expect(card.length).toBe(ink.length);
    ink.forEach((value, index) => {
      expect(contrast(value, canvas[index]!)).toBeGreaterThanOrEqual(7);
      expect(contrast(value, card[index]!)).toBeGreaterThanOrEqual(3);
    });
  });
});
