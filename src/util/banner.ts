/**
 * The word a terminal shows when Pillow starts, checks itself or installs.
 *
 * One copy for the brain and the command line. install.sh carries its own (a
 * shell script cannot import this file); banner.test.ts holds the two
 * together, so the letters are changed here and there in one go.
 *
 * The line under the word is the brand's descriptor, word for word.
 */
export const PILLOW_BANNER_ROWS: readonly string[] = [
  '██████╗ ██╗██╗     ██╗      ██████╗ ██╗    ██╗',
  '██╔══██╗██║██║     ██║     ██╔═══██╗██║    ██║',
  '██████╔╝██║██║     ██║     ██║   ██║██║ █╗ ██║',
  '██╔═══╝ ██║██║     ██║     ██║   ██║██║███╗██║',
  '██║     ██║███████╗███████╗╚██████╔╝╚███╔███╔╝',
  '╚═╝     ╚═╝╚══════╝╚══════╝ ╚═════╝  ╚══╝╚══╝',
];

export const PILLOW_BANNER = PILLOW_BANNER_ROWS.join('\n');

export const PILLOW_BANNER_LINE = 'The AI that lives at the top of your screen.';
