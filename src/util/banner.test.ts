import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PILLOW_BANNER, PILLOW_BANNER_LINE, PILLOW_BANNER_ROWS } from './banner.ts';

const root = join(import.meta.dir, '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/* The six rows of the old word, as they were drawn. None of them may come back. */
const OLD_WORD_ROWS = [
  '██╗ █████╗ ██████╗ ██╗   ██╗██╗███████╗',
  '╚█████╔╝██║  ██║██║  ██║ ╚████╔╝ ██║███████║',
  ' ╚════╝ ╚═╝  ╚═╝╚═╝  ╚═╝  ╚═══╝  ╚═╝╚══════╝',
];
const OLD_LINE = 'Just A Rather Very Intelligent System';

/* Everything that draws the word in a terminal. */
const DRAWN_IN = ['src/daemon/index.ts', 'src/cli/helpers.ts', 'install.sh'];

describe('the word a terminal shows', () => {
  test('is six rows that fit a narrow terminal', () => {
    expect(PILLOW_BANNER_ROWS.length).toBe(6);
    for (const row of PILLOW_BANNER_ROWS) {
      expect(row.length).toBeLessThanOrEqual(46);
      expect(row).toBe(row.trimEnd());
      expect(row).toMatch(/^[█╗╔╝╚═║ ]+$/);
    }
    expect(PILLOW_BANNER.split('\n')).toEqual([...PILLOW_BANNER_ROWS]);
  });

  test('spells P I L L O W', () => {
    // Read off the bottom row, where every letter ends in its own foot (the W
    // in two). The two L are the same shape, as the two l of the wordmark.
    const feet = PILLOW_BANNER_ROWS[5]!.match(/╚═+╝/g) ?? [];
    expect(feet).toEqual(['╚═╝', '╚═╝', '╚══════╝', '╚══════╝', '╚═════╝', '╚══╝', '╚══╝']);
  });

  test('the brain and the command line draw it from the one copy', () => {
    for (const file of ['src/daemon/index.ts', 'src/cli/helpers.ts']) {
      const source = read(file);
      expect(source).toContain('PILLOW_BANNER');
      expect(source).toContain('PILLOW_BANNER_LINE');
      expect(source).not.toContain('██');
    }
  });

  test('the installer draws the same rows and the same line', () => {
    const installer = read('install.sh');
    for (const row of PILLOW_BANNER_ROWS) expect(installer).toContain(`echo "${row}"`);
    expect(installer).toContain(PILLOW_BANNER_LINE);
  });

  // Under the PILLOW banner the installer still said "Downloading J.A.R.V.I.S..." and
  // "J.A.R.V.I.S. installed successfully!". Paths, the repository and the `jarvis`
  // command keep their names: only what is said to the person changes.
  // The same words are said by the package's own install step (scripts/ensure-bun.cjs, run on
  // `bun install -g @usejarvis/brain`).
  test('what the installer says calls the product Pillow', () => {
    const OLD = /j\.?a\.?r\.?v\.?i\.?s/i;
    // What may keep the name: addresses, paths, the package, and the `jarvis` command.
    const kept = (text: string) => text.replace(/https?:\/\/\S+|\$HOME\/\.jarvis\S*|`jarvis(?: (?:start|enroll|update|uninstall|doctor)\b[^`]*)?`|\bjarvis (start|enroll|update|uninstall|doctor)\b|\bJARVIS_[A-Z_]+\b|^'jarvis'$|^"jarvis"$|jarvis command|\bjarvis\.ts\b|\/jarvis\b|\.jarvis\b|@usejarvis\/\S+/g, '');
    // The shell script: every line that prints or explains, and a 'jarvis ...' in shell quotes is a command.
    const shell = read('install.sh').split('\n')
      .filter((line) => /^\s*(#|(echo|info|ok|warn|err|printf)\b)/.test(line))
      .map((line) => kept(line).replace(/'jarvis[^']*'/g, ''));
    expect(shell.length).toBeGreaterThan(20);
    expect(shell.filter((line) => OLD.test(line))).toEqual([]);
    // The node script: every string it holds, wherever it stands and however it is wrapped, and its comments.
    const node = read('scripts/ensure-bun.cjs');
    const strings = [...node.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1|\/\/[^\n]*/g)].map((m) => kept(m[0]));
    expect(strings.length).toBeGreaterThan(10);
    expect(strings.filter((text) => OLD.test(text))).toEqual([]);
  });

  test('nothing draws the old word or its line under it', () => {
    for (const file of DRAWN_IN) {
      const source = read(file);
      for (const row of OLD_WORD_ROWS) expect(source).not.toContain(row);
      expect(source).not.toContain(OLD_LINE);
    }
  });
});
