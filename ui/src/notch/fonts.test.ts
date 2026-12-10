import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The review of 10 December 2026 (R8-2): the notch asked Google for its fonts on every start. They come with the page.
describe('the notch page fonts', () => {
  const page = readFileSync(resolve(import.meta.dir, '../../notch.html'), 'utf8');
  const css = readFileSync(resolve(import.meta.dir, 'notch.css'), 'utf8');

  test('the page asks no other site for anything', () => {
    expect(page).not.toMatch(/https?:\/\//);
    expect(css).not.toMatch(/url\(\s*['"]?https?:/);
  });

  test('both faces are the page\'s own files, and their licences ship in ui/public/licenses, named in the CSS', () => {
    const files = [...css.matchAll(/url\('\.\/(fonts\/[^']+\.woff2)'\)/g)].map((match) => match[1]!);
    expect(css).toMatch(/font-family: 'Familjen Grotesk'/);
    expect(css).toMatch(/font-family: 'Spline Sans Mono'/);
    expect(files.length).toBeGreaterThan(0);
    expect(css).toContain('OFL-1.1');
    expect(css).toContain('ui/public/licenses/');
    for (const file of files) expect(existsSync(resolve(import.meta.dir, file))).toBe(true);
    for (const licence of ['OFL-familjen-grotesk.txt', 'OFL-spline-sans-mono.txt']) {
      expect(readFileSync(resolve(import.meta.dir, '../../public/licenses', licence), 'utf8')).toContain('SIL Open Font License');
      expect(css).toContain(licence);
    }
  });
});
