import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The main button is near black in the light theme and near white in the dark one, so it stands out without an edge.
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
  test("takes the key colours in every theme block", () => {
    const fills = [...css.matchAll(/--brief-primary:\s*([^;]+);/g)].map(match => match[1]);
    const inks = [...css.matchAll(/--brief-primary-ink:\s*([^;]+);/g)].map(match => match[1]);
    expect(fills).toEqual(Array(3).fill("var(--brief-key)"));
    expect(inks).toEqual(Array(3).fill("var(--brief-key-ink)"));
    expect(css).toMatch(/\.brief-root \.brief-button--primary \{[^}]*background: var\(--brief-primary\); color: var\(--brief-primary-ink\)/);
  });

  test("stands out from the page and keeps its text readable in light and dark", () => {
    const pair = (name: string) => theme.match(new RegExp(`--${name}:\\s*light-dark\\((#[0-9A-F]{6}), (#[0-9A-F]{6})\\)`, "i"))!.slice(1);
    const key = pair("brief-key"), ink = pair("brief-key-ink"), over = pair("brief-key-over"), canvas = values("brief-canvas"), card = values("brief-card");
    // The theme blocks come in the order light, dark, light, dark.
    [0, 1].forEach(index => {
      expect(contrast(ink[index]!, key[index]!)).toBeGreaterThanOrEqual(7);
      expect(contrast(ink[index]!, over[index]!)).toBeGreaterThanOrEqual(7);
      expect(contrast(key[index]!, canvas[index]!)).toBeGreaterThanOrEqual(7);
      expect(contrast(key[index]!, card[index]!)).toBeGreaterThanOrEqual(7);
    });
  });
});
