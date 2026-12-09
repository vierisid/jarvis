/**
 * Saying it is the approval.
 *
 * Decided by the owner on 13 November 2026, after using the notch for a day:
 * "If I ask something, it should do it. Everything apart from deleting and
 * payments. It shouldn't ask me for approval after I said it. Saying is
 * approval." Every step of "open Notepad and write a poem" had been stopping
 * for a yes.
 *
 * So, in a turn the owner started on the notch with their own hands or voice,
 * a call is not asked about. Two things still are, always, by the owner's own
 * words:
 *
 *   - a delete: something is removed and may not come back;
 *   - a payment: money moves.
 *
 * What is recognised as one of those, and it is every sign this side has:
 *
 *   - a category the call's own gate names (`delete_data`, `make_payment`):
 *     a tool that deletes, the model's own declared intent, an on-screen
 *     action whose control reads as "Delete" or "Buy now" (`uiEffectHints`);
 *   - a command that deletes or pays, read from its text (`commandDeletes`,
 *     `commandPays`), also inside a shell or past `sudo` (`commandUnwrapped`);
 *   - a Delete key (`keysDelete`);
 *   - for a raw click, what the machine says is at that place, read the same
 *     way as a control's label (the probe, set by the daemon). When a
 *     machine that can say what is there fails to, also on a second try, the
 *     click is asked about.
 *
 * ## After outside content: what was not asked for
 *
 * Decided by the owner on 26 November 2026. "Saying it is the approval" is
 * about what they said. Once the turn has read something they did not write
 * (a page, a file, a window, a mail, a colleague's message, memory they did
 * not enter, a question of the assistant's they only said yes to, when the
 * turn that asked it had read any of these), text
 * in it can ask for things they never asked for. From then on, in that turn,
 * four kinds of act are asked about again, and only when their own sentence
 * did not ask for that kind of act:
 *
 *   - a send (`send_email`, `send_message`): something goes to somebody;
 *   - a command (`execute_command`): a program or a script is run. An app
 *     started with arguments, or a shell, a script host or an installer
 *     started at all, is a command by another name (`plainAppOpen` says
 *     which opens are plain);
 *   - an install (`install_software`);
 *   - a change of settings (`modify_settings`).
 *
 * Which of them a call is, is said in one place (`callActs`), from the
 * categories the product's one gate gave the call (`resolveToolGate`) and,
 * for a raw click, from what the machine says is at that place. What the
 * owner's sentence asked for is read once, where the turn is made
 * (words-cover.ts), and travels with the turn's standing (`covers`).
 *
 * Everything else is as it was on 13 November, also after outside content: a
 * click, typed text, a key press, a page, a file written, a plain app opened,
 * a helper started. "Open Notepad and write a poem" still runs with no
 * question, and so does a turn that has read nothing, whatever it does.
 * Asking about everything after outside content was what the owner rejected
 * on 13 November, since opening an app is itself outside content.
 *
 * Three narrower things follow from the same decision:
 *
 *   - (until 3 December 2026, see below: a command is no longer held to
 *     their words, and `commandInstalls` and `commandSets` are readers
 *     nothing here asks any more)
 *     a command that installs (`npm install`, `winget install`, an
 *     installer) is asked for by "install ...", and a command that changes
 *     a setting (`reg add`, `defaults write`) by "turn on ...": the owner
 *     named the thing, not the tool (`commandInstalls`, `commandSets`). No
 *     other command is covered by those words, and every command in the line
 *     is held to it (`commandParts`): an installer is covered only as the
 *     program the command starts, never as a file named to another program.
 *     A setting that guards the machine is covered only by words that name
 *     it (`commandSecurity`), and one that runs something when it changes
 *     (log-on entries, a debugger, the environment, a proxy) never is;
 *   - a send whose recipients can be read from the call must go to somebody
 *     the owner's words name: "send it to Anna" does not cover a send to
 *     somebody else in the same turn. A name in the place of who it goes to
 *     ("to Anna", "email Anna") is matched against the address the call
 *     sends to, never a name written beside it (`wordsName`). Recipients are
 *     read from any field that says so and from any address outside what is
 *     sent (`callRecipients`). A reply that answers the thing by its id goes
 *     by its kind; one that names recipients in the call is held to his
 *     words like any send, since who wrote the thing is not known on this
 *     side. Where the call names no recipient, the kind alone decides: a send done in a
 *     window or a page (a click on Send, Ctrl+Enter) carries no recipient
 *     this side can read, so the rule does not reach it;
 *   - a raw click where the machine cannot look by its making (screen
 *     awareness off, a Mac or Linux desktop app, no machine) goes ahead as a
 *     step of the turn, also after an app was opened and its windows were
 *     read: opening an app must not bring questions. It is asked about once
 *     the turn holds outside content of another kind than what opening an
 *     app and reading its own windows gave: a page, a dropped or received
 *     file, a mail or a message somebody sent, a peer's words, memory the
 *     owner did not enter, a helper's report, or a window the turn did not
 *     open, an opened app that shows what others wrote (a browser, a mail
 *     or chat client, a document viewer), a picture of the whole screen, a
 *     file read, a command's output. What it lands on cannot be read, and
 *     what was read may have chosen it (`onlyTheOpenedApp`, `noteToolRun`).
 *
 * It is a reading, not a proof. A delete written so that none of this sees it
 * (a script that removes files, a button with no name) goes ahead like
 * anything else. After outside content, a click, a key or typed text is
 * read by where it lands (`uiReads`): a control that says Send, Post,
 * Forward or Submit is a send (on the desktop by what the machine says is
 * there, in a page by the snapshot the model read); Ctrl or Cmd with Enter
 * in mail or chat, and Enter in a chat, is a send; Enter or text into a
 * shell, Ctrl+Alt+T, and a command typed into Win+R, the Start menu,
 * Spotlight or Alt+F2 is a command; where the window or page cannot be
 * read, Enter (and a browser Ctrl+Enter) is asked like a blind click. What
 * still goes ahead: other clicks and text typed with no Enter, so what was
 * read can still drive an app by buttons that say none of those words, a
 * nameless button, a form submitted by Enter on a page that is no chat, and
 * a page on another machine whose snapshot this side did not keep is read
 * as blind. When the owner did ask for a send, what was read can still
 * shape its wording. That is the price of not being asked, and it is the
 * owner's to pay.
 * What is NOT waived: a call the product refuses outright (it stays
 * refused), and a call whose own classifier failed (nothing is known about
 * it, so it is asked about).
 *
 * ## 3 December 2026: the asking covers the job
 *
 * Decided by the owner on 3 December 2026, after giving the notch a long
 * task: "he kept asking me for approval at any shell command he was going to
 * run and any command he was going to run [...] You have to treat the user
 * asking for something as final approval, because then there is no user
 * experience [...] if you say something, 'I do this job', I don't want to
 * have to approve 100 things [...] I wanted it to just do it. No one wants
 * to stay there and approve a million things."
 *
 * What had happened: a long task reads a file or a command's output at its
 * first step, which is outside content, and from then on every command the
 * sentence had not named with a verb of its own ("run", "build") was asked
 * about. "Fix the failing tests" names none.
 *
 * So, of the four kinds above, three are no longer held to the owner's
 * words: a command, an install and a change of settings are part of the job
 * they asked for, and go ahead after outside content as before it. What is
 * still asked about, each by a decision of the owner's:
 *
 *   - a delete and a payment, always (13 November);
 *   - a send their words did not ask for, and a send to somebody their words
 *     do not name, after outside content (confirmed the same day);
 *   - a click or a key that nothing can look at, after outside content
 *     (confirmed the same day);
 *   - one narrow thing nothing was said about, kept because it costs no
 *     question in ordinary work: a change to what guards the machine (the
 *     firewall, the virus guard, who may make changes) goes ahead only when
 *     their words name it (`commandLowersGuard`, `wordsNameSecurity`).
 *
 * The price, said to the owner that day: text in a page or a file the turn
 * reads can now get a command run with no question, also one that carries
 * data off the machine. `covers` still travels with the turn; only `send`
 * is read from it here.
 *
 * Where it applies: only inside a turn the owner started on the notch, and
 * only with the notch switch on. Dashboard chat, Telegram, background agents
 * and workflows are judged as before.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ActionCategory } from '../roles/authority.ts';
import { currentBriefTurn } from '../brief/chat-context.ts';
import { ownersTurn, plainAppOpen, runsWhatIsTyped } from './app-open.ts';
import { uiEffectHints } from './ui-intent.ts';
import type { OwnerAct } from './words-cover.ts';
import { otherSurnameAfter } from './surname.ts';
import { setToolRunListener } from '../actions/tools/registry.ts';

/** What is still asked about when the owner asked for the thing themselves. */
export const STILL_ASKED: ReadonlySet<ActionCategory> = new Set<ActionCategory>(['delete_data', 'make_payment']);

/**
 * Whether a command's text removes something. Shell, PowerShell and the
 * common tools that delete by a verb of their own. Read on the command as
 * written, so a name in quotes or after a pipe is seen too.
 */
/** A letter of a word in a command: not a space, a break between commands, a quote, a redirect or an equals sign. */
const LETTER = String.raw`[^\s;&|"'<>=]`;
/** The folder a program is named with (`/bin/`, `.\tools\`), and one that holds programs, for where less is certain. */
const FOLDER = String.raw`(?!-)${LETTER}{0,256}[\\/]`;
const PROGRAM_FOLDER = String.raw`(?!-)(?:${LETTER}{0,256}bin[\\/]|[A-Za-z]:\\${LETTER}{0,256}\\)`;

/**
 * What may stand between the place a command starts and its own word, none of
 * which changes what runs: a variable set for that one command (`FOO=1`), a
 * word that only runs what follows (`env`, `command`, `nohup`, `time`, `nice`,
 * `timeout`, `busybox`, and `sudo` again), also by its path (`/usr/bin/env`),
 * such a word's own options with at most one value each (`-n 10`,
 * `-u www-data`, `-I {}`), the two dashes that end them, and a bare number
 * (`timeout 5`). Each kind starts differently from the others and an option's
 * value may be none of them, so a run of them reads one way only. None of
 * them runs over a break between commands (; & |), and no more than sixteen
 * are read, so the time this takes grows with the length of the command and
 * no faster (pinned by a test on 200,000 letters).
 */
const RUNS_WHAT_FOLLOWS = 'sudo|doas|env|command|builtin|nohup|time|nice|ionice|timeout|stdbuf|setsid|busybox|toybox|xargs|exec';
const BEFORE_THE_WORD = [
  String.raw`[A-Za-z_]\w*=(?:"[^"]{0,256}"|'[^']{0,256}'|[^\s"';&|]*)\s+`,
  // (`command -v rm` only says where rm is.)
  String.raw`(?!command\s+-[vV]\s)(?:${FOLDER})?(?:${RUNS_WHAT_FOLLOWS})\s+`,
  String.raw`-{1,2}\w[\w-]*(?:=[^\s;&|]*)?\s+(?:(?!(?:${FOLDER})?(?:${RUNS_WHAT_FOLLOWS})\s)[^\s\d=;&|-][^\s=;&|]*\s+)?`,
  String.raw`--\s+`,
  String.raw`\d+(?:\.\d+)?[smhd]?\s+`,
].join('|');
const PAST_THOSE = String.raw`\s*(?:${BEFORE_THE_WORD}){0,16}\\?`;

/**
 * Where a command word can stand. For certain: at the start, after ; & | ( a
 * newline or a backtick, or after a word that runs what follows. Perhaps:
 * after a quote, or after the -c or /c that hands a command to a shell (a
 * quote may as well close what came before, and -c is an option of many
 * programs). Then past what changes nothing (above) and past the backslash
 * that steps round an alias (`\rm`).
 */
const FOR_CERTAIN = String.raw`(?:^|[;&|(\n\`]|\b(?:sudo|doas|xargs|exec|then|do|else)\s|-exec(?:dir)?\s)`;
const PERHAPS = String.raw`(?:["']|(?:\/[ck]|-c|-command)\s+["']?)`;

/** The verbs that remove, in a shell, in cmd and as PowerShell's short names; and those of them that are programs with a path. */
const VERBS = String.raw`(?:rm|rmdir|unlink|shred|srm|del|erase|rd|ri|rimraf|trash|trash-put|sdelete(?:64)?)(?:\.exe)?(?=\s|$)`;
const PROGRAMS = String.raw`(?:rm|rmdir|unlink|shred|srm|rimraf|trash|trash-put|sdelete(?:64)?)(?:\.exe)?(?=\s|$)`;

const DELETES: readonly RegExp[] = [
  new RegExp(`(?:${FOR_CERTAIN}|${PERHAPS})${PAST_THOSE}${VERBS}`, 'i'),
  // Named by its path (`/bin/rm`, `.\\tools\\sdelete.exe`). Where the start is
  // only perhaps one, the folder has to be one that holds programs:
  // `grep "x" docs/rm` and `du -c ~/.local/share/Trash` name a file.
  new RegExp(`${FOR_CERTAIN}${PAST_THOSE}(?:${FOLDER})${PROGRAMS}`, 'i'),
  new RegExp(`${PERHAPS}${PAST_THOSE}(?:${PROGRAM_FOLDER})${PROGRAMS}`, 'i'),
  // PowerShell by its long names.
  /\b(?:Remove-[A-Za-z]+|Uninstall-[A-Za-z]+|Unregister-[A-Za-z]+|Clear-(?:Content|Item|ItemProperty|RecycleBin|Disk|EventLog))\b/i,
  /\[(?:System\.)?IO\.(?:File|Directory)\]::Delete/i,
  // What a tool deletes by its own word.
  /\bfind\b[^|;&]*\s-delete\b/i,
  /\bgit\s+(?:clean|rm|reset\s+--hard|checkout\s+--\s|branch\s+-D|stash\s+(?:drop|clear))/i,
  /\brsync\b[^|;&]*\s--delete/i,
  /\brobocopy\b[^|;&]*\s\/(?:MIR|PURGE)\b/i,
  /\b(?:docker|podman)\s+(?:(?:image|container|volume|network|system)\s+)?(?:rm|rmi|prune)\b/i,
  /\bkubectl\s+delete\b/i,
  /\b(?:winget|choco|scoop|brew|apt|apt-get|dnf|yum|pip|pip3|npm|pnpm|yarn|bun|cargo|gem)\s+(?:uninstall|remove|purge|rm|autoremove)\b/i,
  /\bpacman\s+-R/,
  /\bmsiexec\b[^|;&]*\s\/x\b/i,
  /\b(?:reg(?:\.exe)?\s+delete|schtasks\b[^|;&]*\s\/delete|net\s+(?:user|share|localgroup)\b[^|;&]*\s\/delete|wmic\b[^|;&]*\bdelete\b)/i,
  /\b(?:format(?:\.com)?\s+[a-z]:|diskpart\b|mkfs(?:\.\w+)?\b|wipefs\b|cipher\s+\/w\b|vssadmin\s+delete\b|wevtutil\s+cl\b)/i,
  /\bdd\b[^|;&]*\bof=/i,
  /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA|INDEX|VIEW)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i,
  // A script given on the command line that removes files.
  /\b(?:os\.(?:remove|unlink|rmdir|removedirs)|shutil\.rmtree|(?:fs|fsPromises|promises)\.(?:rm|rmdir|unlink)(?:Sync)?|unlinkSync|rmSync|rmdirSync|File\.Delete|Directory\.Delete|FileUtils\.rm\w*)\b/,
  // A file or a folder removed by its own method: pathlib's `Path(x).unlink()`, PowerShell's `(Get-Item x).Delete()`.
  // (On something: `grep ".Delete(" src` only looks for the word.)
  /[\w)\]]\.(?:unlink|rmdir|rmtree|Delete)\s*\(/,
  // Emptying a file: writing nothing over it.
  /(?:^|[;&|\n])\s*(?::\s*)?>\s*[^\s&|>]/,
  /\btruncate\s+-s\s*0\b/i,
];

/**
 * A push that throws away what the other side had. Read one command at a
 * time, with `git` where a command starts (so a push that is only written
 * about, in a commit message or an echo, is not one), and then by what
 * follows the word: forced (`--force`, `-f`, `-fu`), a delete (`--delete`,
 * `-d`, `:branch`), `--mirror`, `--prune`, or a + before the branch.
 */
const PUSH = new RegExp(String.raw`(?:^[\s({$\`]*|(?:\/[ck]|-c|-command|\beval)\s+["']\s*)(?:(?:then|do|else)\s+)?(?:${BEFORE_THE_WORD}){0,16}(?:${FOLDER})?git(?:\.exe)?\s+(?:-{1,2}\w[\w-]*(?:=\S*)?\s+(?:[^\s-]\S*\s+)?){0,8}push(?=\s|$)`);
const THROWS_AWAY = /(?:^|\s)(?:--(?:force(?:-with-lease|-if-includes)?|delete|mirror|prune)(?=[\s="')`]|$)|-[A-Za-z]*[fd][A-Za-z]*(?=[\s"')`]|$)|["']?[+:][\w./-])/;

function pushThrowsAway(command: string): boolean {
  if (!command.includes('push')) return false;
  return command.split(/[;&|\n]/).some((part) => {
    const push = PUSH.exec(part);
    return push !== null && THROWS_AWAY.test(part.slice(push.index + push[0].length));
  });
}

export function commandDeletes(command: unknown): boolean {
  if (typeof command !== 'string' || !command.trim()) return false;
  if (DELETES.some((pattern) => pattern.test(command)) || pushThrowsAway(command)) return true;
  const read = readCommand(command);
  // A line nested deeper than it is read, or given in a form too long to read: what it runs is not known, so it is held to be a delete.
  return read.unread || read.runs.some(invocationDeletes) || inlineCode(read.runs).some((code) => INLINE_DELETES.test(code));
}

/**
 * Whether a command's text moves money: a request that writes to a payment
 * service's API (a charge, a payout, a transfer, a refund, a subscription),
 * code given on the command line that calls one or its library, or Stripe's
 * own command line told to. A request that only reads (a list of charges) is
 * none.
 */
export function commandPays(command: unknown): boolean {
  if (typeof command !== 'string' || !command.trim()) return false;
  const { runs } = readCommand(command);
  if (runs.some((run) => stripePays(run) || (requestWrites(run) && run.args.some(namesPaymentApi)))) return true;
  // Code given inline (`python -c`, `node -e`): a payment library told to move money, or a payment API's address in a request that writes.
  return inlineCode(runs).some((code) => PAYMENT_LIBRARY.test(code) || (INLINE_WRITES.test(code) && commandWords(code).some(namesPaymentApi)));
}

/**
 * One program as a command line runs it: its name (no folder, no `.exe`,
 * lower case) and the words after it, with their quotes taken off. What only
 * runs what follows (`sudo -u root`, `env FOO=1`, `nohup`, `xargs -I {}`,
 * `timeout 5`, `aws-vault exec prod --`, `op run --`, `uv run`) and a package
 * runner (`npx`, `bunx`, `pnpm dlx`, `yarn dlx`, `npm exec`) are stepped
 * past: the program is the one they run.
 */
export interface Invocation {
  program: string;
  args: string[];
  /** A command handed to the program as text (`npx -c "..."`, `flock -c "..."`). */
  inner?: string;
}

/** The words of a part, split at spaces, with quotes taken off. A quote left open runs to the end. */
function commandWords(text: string): string[] {
  const words: string[] = [];
  let at = 0;
  const end = text.length;
  while (at < end) {
    while (at < end && /\s/.test(text[at]!)) at += 1;
    if (at >= end) break;
    let word = '';
    while (at < end && !/\s/.test(text[at]!)) {
      const letter = text[at]!;
      if (letter === '"' || letter === "'") {
        const close = text.indexOf(letter, at + 1);
        const stop = close < 0 ? end : close;
        word += text.slice(at + 1, stop);
        at = stop + 1;
      } else {
        word += letter;
        at += 1;
      }
    }
    words.push(word);
  }
  return words;
}

/** A part with brackets and spaces taken off both ends, by a walk (a pattern anchored at the end is slow on long runs of spaces). */
function trimmedPart(part: string): string {
  let start = 0;
  let end = part.length;
  while (start < end && /[\s({]/.test(part[start]!)) start += 1;
  while (end > start && /[\s)}]/.test(part[end - 1]!)) end -= 1;
  return part.slice(start, end);
}

/** A word that is a path on Windows: a drive, `.\`, `\\server`, or a program file named with its extension. */
const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\.{1,2}\\|\\\\)|\\[^\\]*\.(?:exe|cmd|bat|com|ps1)$/i;
/** Other names for a program: the module `python -m awscli` and `pipx run awscli` run is aws. */
const PROGRAM_ALIAS: Readonly<Record<string, string>> = { awscli: 'aws', aws2: 'aws', 'aws-cli': 'aws', 'stripe-cli': 'stripe', opentofu: 'tofu' };

/**
 * A program's own name, from the word that runs it: no folder, no `.exe`,
 * lower case. A backslash is a folder in a Windows path, and elsewhere the
 * shell's escape, which it takes off (`\rm`, `aw\s`).
 */
function programName(word: string): string {
  const plain = WINDOWS_PATH.test(word) ? word : word.replace(/\\/g, '');
  const name = (plain.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.(?:exe|cmd|bat|com|ps1)$/, '');
  return PROGRAM_ALIAS[name] ?? name;
}

/** The words that only run what follows, and those of their options that take a value. */
const WRAPPER_VALUES: Readonly<Record<string, readonly string[]>> = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '-T', '-R', '--user', '--group', '--host', '--prompt', '--close-from', '--chdir', '--role', '--type', '--other-user', '--command-timeout', '--chroot'],
  doas: ['-u', '-C'],
  pkexec: ['--user'],
  run0: ['-u', '--user', '-g', '--group', '-D', '--chdir', '--setenv', '--unit', '--property', '--description', '--slice', '--nice'],
  runuser: ['-u', '-g', '-G', '--user', '--group', '--supp-group'],
  env: ['-u', '--unset', '-C', '--chdir'],
  nice: ['-n', '--adjustment'],
  ionice: ['-c', '-n', '-p', '-P', '-u', '--class', '--classdata'],
  timeout: ['-s', '-k', '--signal', '--kill-after'],
  stdbuf: ['-i', '-o', '-e'],
  xargs: ['-I', '-n', '-L', '-P', '-d', '-s', '-E', '-a', '--arg-file', '--delimiter', '--max-args', '--max-lines', '--max-procs', '--max-chars', '--eof', '--replace', '--process-slot-var'],
  time: ['-f', '-o', '--format', '--output'],
  exec: ['-a'],
  caffeinate: ['-t', '-w'],
  watch: ['-n', '--interval', '-d'],
  strace: ['-o', '-e', '-p', '-s', '-u', '-E', '-P', '-I', '-b', '-a', '-X', '-O', '-S'],
  ltrace: ['-o', '-e', '-p', '-s', '-u', '-n', '-a'],
  command: [], builtin: [], nohup: [], setsid: [], busybox: [], toybox: [], unbuffer: [], chronic: [], noglob: [], coproc: [],
  then: [], do: [], else: [], if: [], elif: [], while: [], until: [], '!': [], '{': [], '(': [],
};

/**
 * Programs that run another program for its environment, its secrets or its
 * lock: the word after them that they need (`exec`, `run`), their options
 * that take a value, how many words of their own come before the program (the
 * profile of `aws-vault exec prod`, the folder of `direnv exec .`), and the
 * option that hands them a command as text.
 */
interface Runs { sub?: readonly string[]; values: readonly string[]; own: number; text?: readonly string[] }
const RUNS_ANOTHER: Readonly<Record<string, Runs>> = {
  'aws-vault': { sub: ['exec'], values: ['--duration', '-d', '--region', '--mfa-token', '-t', '--prompt', '--backend'], own: 1 },
  op: { sub: ['run'], values: ['--env-file', '--account', '--config', '--session'], own: 0 },
  doppler: { sub: ['run'], values: ['-p', '--project', '-c', '--config', '--token', '--scope', '--mount'], own: 0, text: ['--command'] },
  infisical: { sub: ['run'], values: ['--env', '--path', '--projectId', '--token', '--domain'], own: 0, text: ['--command'] },
  dotenv: { values: ['-e', '-c', '-v', '-f', '-p'], own: 0 },
  direnv: { sub: ['exec'], values: [], own: 1 },
  uv: { sub: ['run'], values: ['--with', '--from', '-p', '--python', '--project', '--directory', '--package', '--env-file', '--extra', '--group'], own: 0 },
  uvx: { values: ['--from', '--with', '-p', '--python'], own: 0 },
  poetry: { sub: ['run'], values: ['-C', '--directory', '-P', '--project'], own: 0 },
  pipenv: { sub: ['run'], values: [], own: 0 },
  bundle: { sub: ['exec'], values: ['--gemfile'], own: 0 },
  pipx: { sub: ['run'], values: ['--spec', '--python', '--pip-args'], own: 0 },
  flock: { values: ['-w', '--wait', '--timeout', '-E', '--conflict-exit-code'], own: 1, text: ['-c', '--command'] },
  chroot: { values: ['--userspec', '--groups'], own: 1 },
};

/** Package runners: they fetch a package and run its program. Their options that take a value. */
const RUNNER_VALUES: readonly string[] = ['-p', '--package', '--cache', '--registry', '--userconfig', '-w', '--workspace'];

/** The deepest a command is read inside another (`sudo bash -c "sh -c '...'"`). */
const UNWRAP_DEPTH = 4;
/** The longest command given as base64 that is read (`powershell -EncodedCommand`); a longer one is not read, and held to be a delete. */
const ENCODED_MAX = 65_536;

/**
 * Whether an option word takes the next word as its value: it is one of
 * `values`, or a cluster of short options walked letter by letter. The first
 * letter that takes a value takes the rest of the cluster (`sudo -uroot`),
 * or, when it is the last letter, the next word (`sudo -iu postgres`).
 */
function takesValue(word: string, values: readonly string[]): boolean {
  if (values.includes(word)) return true;
  if (!/^-[A-Za-z]{2,}$/.test(word)) return false;
  for (let at = 1; at < word.length; at += 1) {
    if (values.includes(`-${word[at]}`)) return at === word.length - 1;
  }
  return false;
}

/** The words after the options of a program, past the value of each option in `values`; `--opt=value` is one word. */
function positionals(args: readonly string[], values: readonly string[] = []): string[] {
  const out: string[] = [];
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!;
    if (word.startsWith('-') && word.length > 1) {
      if (takesValue(word, values)) at += 1;
      continue;
    }
    out.push(word);
  }
  return out;
}

/**
 * The words after the `count`-th positional (options before it, with their
 * values, are stepped past, and so is `--`): what `ssh host ...` runs. One
 * walk, whatever the number of `--`.
 */
function afterPositionals(args: readonly string[], values: readonly string[], count: number): string[] {
  let seen = 0;
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!;
    // An option, and `--` with it, is stepped past.
    if (word.startsWith('-') && word.length > 1) {
      if (takesValue(word, values)) at += 1;
      continue;
    }
    seen += 1;
    if (seen === count) return args.slice(at + 1);
  }
  return [];
}

/** The first of a program's positionals that is one of its own verbs, and the positionals after it. */
function verbOf(args: readonly string[], verbs: ReadonlySet<string>): [string, string[]] {
  const words = positionals(args).map((word) => word.toLowerCase());
  const at = words.findIndex((word) => verbs.has(word));
  return at < 0 ? ['', []] : [words[at]!, words.slice(at + 1)];
}

/** The program a part runs, past every word that only runs what follows; null when nothing is run. */
export function invocation(part: string): Invocation | null {
  let words = commandWords(trimmedPart(part));
  for (let rounds = 0; rounds < 16 && words.length > 0; rounds += 1) {
    const name = programName(words[0]!);
    if (/^[A-Za-z_]\w*=/.test(words[0]!)) { words = words.slice(1); continue; }
    const values = WRAPPER_VALUES[name];
    if (values) {
      let at = 1;
      let split = false;
      for (; at < words.length; at += 1) {
        const word = words[at]!;
        if (word === '--') { at += 1; break; }
        // `command -v rm` only says where rm is.
        if (name === 'command' && /^-[vV]$/.test(word)) return null;
        if (name === 'env' && (word === '-S' || word === '--split-string')) { words = [...commandWords(words[at + 1] ?? ''), ...words.slice(at + 2)]; split = true; break; }
        if (!word.startsWith('-') || word.length === 1) break;
        if (takesValue(word, values)) at += 1;
      }
      if (split) continue;
      // `timeout 5 rm`: the time it is given.
      if (name === 'timeout' && /^\d/.test(words[at] ?? '')) at += 1;
      words = words.slice(at);
      continue;
    }
    const another = RUNS_ANOTHER[name];
    if (another && (!another.sub || another.sub.includes(words[1] ?? ''))) {
      let at = another.sub ? 2 : 1;
      let dashes = false;
      for (; at < words.length; at += 1) {
        const word = words[at]!;
        if (word === '--') { at += 1; dashes = true; break; }
        if (another.text?.includes(word) && words[at + 1] !== undefined) return { program: name, args: words.slice(1), inner: words[at + 1]! };
        if (!word.startsWith('-') || word.length === 1) break;
        if (takesValue(word, another.values)) at += 1;
      }
      if (!dashes) {
        at += another.own;
        // `aws-vault exec prod -- aws ...`: the two dashes may come after its own words too.
        if (words[at] === '--') at += 1;
      }
      words = words.slice(at);
      continue;
    }
    const runner = name === 'npx' || name === 'bunx' || name === 'pnpx' ? 1
      : (name === 'pnpm' || name === 'yarn') && /^(?:dlx|exec)$/.test(words[1] ?? '') ? 2
        : (name === 'npm' && /^(?:exec|x)$/.test(words[1] ?? '')) || (name === 'bun' && words[1] === 'x') ? 2 : 0;
    if (runner > 0) {
      let at = runner;
      for (; at < words.length; at += 1) {
        const word = words[at]!;
        if (word === '--') { at += 1; break; }
        if ((word === '-c' || word === '--call' || word === '--shell-mode') && words[at + 1] !== undefined) return { program: name, args: words.slice(1), inner: words[at + 1]! };
        if (!word.startsWith('-') || word.length === 1) break;
        if (takesValue(word, RUNNER_VALUES)) at += 1;
      }
      // The package as named, with its version and scope taken off: `@scope/rimraf@5` runs rimraf.
      const spec = words[at];
      if (spec === undefined) return null;
      words = [spec.replace(/^@[^/]+\//, '').replace(/@.*$/, ''), ...words.slice(at + 1)];
      continue;
    }
    break;
  }
  if (words.length === 0) return null;
  const program = programName(words[0]!);
  // `python -m awscli s3 rm ...` runs the module as its program.
  if (/^python[\d.]*$/.test(program) && words[1] === '-m' && words[2]) return { program: programName(words[2]), args: words.slice(3) };
  return { program, args: words.slice(1) };
}

/** The shells, and the programs that run a command given to them as text. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'yash', 'fish', 'csh', 'tcsh', 'su']);
const POWERSHELL_VALUES = /^-(?:ExecutionPolicy|ep|ex|WindowStyle|w|win|Version|v|Configuration|config|OutputFormat|of|o|InputFormat|if|inp|PSConsoleFile|WorkingDirectory|wd|SettingsFile|settings|CustomPipeName)$/i;
const SSH_VALUES = ['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w', '-B'];
const DOCKER_VALUES = ['-e', '--env', '-u', '--user', '-w', '--workdir', '--env-file', '--detach-keys', '-v', '--volume', '-p', '--publish', '--name', '--network', '--net',
  '--platform', '-l', '--label', '--mount', '-h', '--hostname', '--add-host', '--cpus', '-m', '--memory', '--restart', '--pull', '--device', '--cap-add', '--cap-drop',
  '--security-opt', '--tmpfs', '--ulimit', '--log-driver', '--log-opt', '--dns', '--gpus', '--ipc', '--pid', '--shm-size', '--stop-signal', '--entrypoint', '--index'];
/** Images whose program is not the first word of what they are given: `docker run amazon/aws-cli s3 rb ...` runs aws. */
const IMAGE_PROGRAM: Readonly<Record<string, string>> = { 'aws-cli': 'aws', terraform: 'terraform', opentofu: 'tofu', curl: 'curl', 'stripe-cli': 'stripe', helm: 'helm', kubectl: 'kubectl', 'azure-cli': '', 'cloud-sdk': '' };
/**
 * Words a program runs as they are (`docker exec`, `kubectl exec --`, `find
 * -exec`), written back as one command, each quoted again where it holds a
 * space or a break: `psql -c "select 1; truncate users"` stays one command.
 */
function asCommand(words: readonly string[]): string {
  return words.map((word) => (/^[^\s;&|'"`$(){}<>]+$/.test(word) ? word : !word.includes("'") ? `'${word}'` : `"${word}"`)).join(' ');
}

/** What a command not read stands for (base64 too long to read): held to be a delete. */
const UNREAD = Symbol('unread');

/**
 * The command text a program is given to run, when it is one that runs
 * text: a shell's `-c` or `<<<`, cmd's `/c`, PowerShell's `-Command` or
 * `-EncodedCommand`, `eval`, `su -c`, `script -c`, `find -exec`, and what
 * runs a command on another machine or in a container (`ssh host ...`,
 * `docker exec`, `docker run`, `kubectl exec -- ...`).
 */
function innerCommand(run: Invocation): string | null | typeof UNREAD {
  if (run.inner !== undefined) return run.inner;
  const { program, args } = run;
  if (SHELLS.has(program)) {
    const here = args.findIndex((word) => word.startsWith('<<<'));
    if (here >= 0) return args[here] === '<<<' ? (args[here + 1] ?? null) : args[here]!.slice(3);
    const at = args.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word) || word === '--command');
    if (at < 0) return null;
    // Bash takes the first word after -c that is no option: `bash -c -e -- "..."`.
    for (let next = at + 1; next < args.length; next += 1) {
      const word = args[next]!;
      if (word === '-o' || word === '-O' || word === '+o' || word === '+O') { next += 1; continue; }
      if (word === '--' || /^[-+]/.test(word)) continue;
      return word;
    }
    return null;
  }
  if (program === 'cmd') {
    const at = args.findIndex((word) => /^\/[ck]$/i.test(word));
    return at >= 0 ? args.slice(at + 1).join(' ') : null;
  }
  if (program === 'powershell' || program === 'pwsh') {
    for (let at = 0; at < args.length; at += 1) {
      const word = args[at]!;
      if (/^[-/]e(?:c|n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?(?::.*)?$/i.test(word)) {
        const colon = word.indexOf(':');
        const text = colon >= 0 ? word.slice(colon + 1) : (args[at + 1] ?? '');
        if (text.length > ENCODED_MAX) return UNREAD;
        return Buffer.from(text, 'base64').toString('utf16le');
      }
      if (/^[-/]f(?:i(?:l(?:e)?)?)?$/i.test(word)) return null;
      if (POWERSHELL_VALUES.test(word)) { at += 1; continue; }
      if (word.startsWith('-') || word.startsWith('/')) continue;
      return args.slice(at).join(' ');
    }
    return null;
  }
  if (program === 'eval' || program === 'iex' || program === 'invoke-expression') return args.join(' ') || null;
  if (program === 'script') {
    const at = args.findIndex((word) => /^-[A-Za-z]*c$/.test(word) || word === '--command');
    return at >= 0 ? (args[at + 1] ?? null) : null;
  }
  if (program === 'find') {
    const at = args.findIndex((word) => /^-(?:exec|execdir|ok|okdir)$/.test(word));
    if (at < 0) return null;
    const rest = args.slice(at + 1);
    const stop = rest.findIndex((word) => word === ';' || word === '\\;' || word === '+' || word === '\\');
    return asCommand(stop < 0 ? rest : rest.slice(0, stop)) || null;
  }
  if (program === 'ssh') return afterPositionals(args, SSH_VALUES, 1).join(' ') || null;
  if (program === 'docker' || program === 'podman' || program === 'docker-compose') {
    const rest = program === 'docker-compose' ? ['compose', ...args] : args;
    const [verb = '', sub = ''] = positionals(rest, DOCKER_VALUES);
    if (verb === 'exec') return asCommand(afterPositionals(rest.slice(rest.indexOf('exec') + 1), DOCKER_VALUES, 1)) || null;
    if (verb === 'compose' && (sub === 'exec' || sub === 'run')) return asCommand(afterPositionals(rest.slice(rest.indexOf(sub) + 1), DOCKER_VALUES, 1)) || null;
    if (verb === 'run' || (verb === 'container' && sub === 'run')) {
      const after = rest.slice(rest.indexOf('run') + 1);
      const entry = after.findIndex((word) => word === '--entrypoint');
      const given = afterPositionals(after, DOCKER_VALUES, 1);
      const image = positionals(after, DOCKER_VALUES)[0] ?? '';
      const own = entry >= 0 ? after[entry + 1] : IMAGE_PROGRAM[image.replace(/[:@].*$/, '').split('/').pop() ?? ''];
      return asCommand([...(own ? [own] : []), ...given]) || null;
    }
    return null;
  }
  if (program === 'kubectl' || program === 'oc') {
    const [verb] = verbOf(args, KUBECTL_VERBS);
    const dashes = args.indexOf('--');
    return (verb === 'exec' || verb === 'run' || verb === 'debug') && dashes >= 0 ? asCommand(args.slice(dashes + 1)) || null : null;
  }
  if (program === 'gcloud') {
    // `gcloud compute ssh vm -- cmd`: what follows the two dashes runs on the machine.
    if (verbOf(args, GCLOUD_VERBS)[0] === 'ssh' && args.includes('--')) return args.slice(args.indexOf('--') + 1).join(' ') || null;
    const at = args.findIndex((word) => word === '--command' || word.startsWith('--command='));
    return at < 0 ? null : args[at] === '--command' ? (args[at + 1] ?? null) : args[at]!.slice('--command='.length);
  }
  return null;
}

/** A shell that reads its commands from what is piped in: `echo "..." | sh`, `| pwsh -Command -`, `| iex`. */
function readsPipedIn(run: Invocation): boolean {
  if (SHELLS.has(run.program)) return !run.args.some((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word) || word.startsWith('<<<') || !word.startsWith('-'));
  if (run.program === 'powershell' || run.program === 'pwsh') return run.args.length === 0 || run.args.includes('-');
  return (run.program === 'iex' || run.program === 'invoke-expression') && run.args.length === 0;
}

/** What a line runs, read whole: each part and each command inside one; and whether some of it could not be read. */
interface ReadCommand { texts: string[]; runs: Invocation[]; unread: boolean }

function readParts(parts: readonly string[], depth: number, into: ReadCommand): void {
  let before: Invocation | null = null;
  for (const part of parts) {
    into.texts.push(part);
    const run = invocation(part);
    if (!run) { before = null; continue; }
    into.runs.push(run);
    let inner = innerCommand(run);
    // `echo "aws s3 rb ..." | sh`: what was written into the shell is what it runs.
    if (inner === null && before && /^(?:echo|printf|write-output|echo\.)$/.test(before.program) && readsPipedIn(run)) inner = before.args.filter((word) => !/^-[neE]+$/.test(word)).join(' ');
    before = run;
    if (inner === UNREAD) { into.unread = true; continue; }
    if (inner === null || !inner.trim() || inner === part) continue;
    // Deeper than any command written by hand: what it runs is not read, and so it is held to be a delete.
    if (depth >= UNWRAP_DEPTH) { into.unread = true; continue; }
    readParts(commandSegments(inner), depth + 1, into);
  }
}

/**
 * The commands of a line, split where the shell splits them: at `; & |`, a
 * newline, `{ }`, a backtick and `$(`, but not at a `;` or `&` inside quotes
 * (`psql -c "SELECT 1; TRUNCATE users"` is one command, and so is `curl -d
 * "a=1&b=2" ...`). A backtick and `$(` run a command inside double quotes
 * too, so they split there. One walk, whatever the line.
 */
function commandSegments(command: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quote = '';
  const cut = (end: number, next: number): void => {
    const part = command.slice(start, end).trim();
    if (part) out.push(part);
    start = next;
  };
  for (let at = 0; at < command.length; at += 1) {
    const letter = command[at]!;
    const substitution = letter === '`' || (letter === '$' && command[at + 1] === '(');
    if (quote) {
      if (letter === quote) quote = '';
      else if (quote === '"' && substitution) { cut(at, letter === '$' ? at + 2 : at + 1); if (letter === '$') at += 1; }
      continue;
    }
    if (letter === '"' || letter === "'") { quote = letter; continue; }
    if (substitution) { cut(at, letter === '$' ? at + 2 : at + 1); if (letter === '$') at += 1; continue; }
    // A brace that stands as a word of its own opens or closes a block (`{ cmd; }`, PowerShell's `if (...) { cmd }`); `{}` and `${x}` are words.
    const brace = (letter === '{' || letter === '}') && /^$|[\s;]/.test(command[at - 1] ?? '') && /^$|[\s;]/.test(command[at + 1] ?? '');
    if (/[;&|\n\r]/.test(letter) || brace) cut(at, at + 1);
  }
  cut(command.length, command.length);
  return out;
}

/**
 * What a line runs, read anew each time (nothing is kept between calls, so
 * nothing a caller does to it carries over). Shells do not all quote alike
 * (a backslash before a quote in bash, an apostrophe in cmd, a `#`
 * comment), so the line is also read split at every break, quotes or not,
 * and what either reading finds counts: a quote that only seemed open hides
 * nothing.
 */
function readCommand(command: string): ReadCommand {
  const into: ReadCommand = { texts: [], runs: [], unread: false };
  const segments = commandSegments(command);
  readParts(segments, 0, into);
  const parts = commandParts(command);
  if (parts.length !== segments.length || parts.some((part, at) => part !== segments[at])) readParts(parts, 0, into);
  return into;
}

/**
 * A part, and every command it runs inside it: `bash -c "npm install x"`
 * is read as `npm install x` too, also past `sudo -u root`, `env`, a full
 * path, cmd's `/c`, PowerShell's `-Command` and `-EncodedCommand`, `eval`,
 * `ssh host`, `docker exec`.
 */
export function commandUnwrapped(part: string): string[] {
  const into: ReadCommand = { texts: [], runs: [], unread: false };
  readParts([part], 0, into);
  return into.texts;
}

/** Every program a command line runs, each read past what only runs it. */
export function invocations(command: string): Invocation[] {
  return readCommand(command).runs;
}

/**
 * Code given on the command line to a program that runs it (`python -c`,
 * `python3 -Ic`, `node -e`, `node --eval=...`, `ruby -e`, `php -r`, `deno
 * eval`): the interpreter's own words, never another program's.
 */
function inlineCode(runs: readonly Invocation[]): string[] {
  const code: string[] = [];
  for (const run of runs) {
    if (!INTERPRETERS.has(run.program)) continue;
    if (run.program === 'deno' && run.args[0] === 'eval' && run.args[1] !== undefined) code.push(run.args[1]);
    for (let at = 0; at < run.args.length; at += 1) {
      const word = run.args[at]!;
      if (/^--(?:eval|print|command)=/.test(word)) code.push(word.slice(word.indexOf('=') + 1));
      else if (/^(?:-[A-Za-z]*[ceErp]|--eval|--print|--command)$/.test(word) && run.args[at + 1] !== undefined) code.push(run.args[at + 1]!);
    }
  }
  return code;
}

/** The methods a request is made with, by a program's own options for it (`-X DELETE`, `--method=DELETE`, `-Method Delete`). */
function requestMethods(run: Invocation): string[] {
  const methods: string[] = [];
  const { program, args } = run;
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!;
    const next = args[at + 1];
    if (program === 'curl' || program === 'gh' || program === 'glab') {
      // -X in a cluster of curl's letters, but not after one that takes a value (`-dX` is data "X").
      const short = /^-([A-Za-z0-9]*)X(.*)$/.exec(word);
      if (short && !/[AbcCdDeEFHKmoPQrTuUwxyYz]/.test(short[1]!)) methods.push(short[2] || (next ?? ''));
      else if (word === '--request' || word === '--method') methods.push(next ?? '');
      else if (/^--(?:request|method)=/.test(word)) methods.push(word.slice(word.indexOf('=') + 1));
    }
    if (program === 'wget' || program === 'wget2') {
      if (word === '--method') methods.push(next ?? '');
      else if (word.startsWith('--method=')) methods.push(word.slice('--method='.length));
    }
    if (program === 'az' && (word === '-m' || word === '--method')) methods.push(next ?? '');
    // PowerShell, and Windows PowerShell's curl and wget, which are its own.
    const ps = /^-(?:me|met|meth|metho|method|custommethod)(?::(.*))?$/i.exec(word);
    if (ps && /^(?:invoke-webrequest|invoke-restmethod|iwr|irm|curl|wget)$/.test(program)) methods.push(ps[1] ?? next ?? '');
  }
  // HTTPie and xh: the method is a word of its own before the address.
  if (/^(?:http|https|xh|xhs|httpie)$/.test(program)) {
    const method = args.find((word) => /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/i.test(word));
    if (method) methods.push(method);
  }
  // A method that is not a word as written (`-X $M`) is not known, and is held to be a DELETE.
  return methods.map((method) => (/[$`%(]/.test(method) ? 'DELETE' : method.toUpperCase()));
}

/** Whether a request writes (a body, a form, a file, or a method that writes), rather than only reads. */
function requestWrites(run: Invocation): boolean {
  const { program, args } = run;
  if (!REQUESTERS.has(program)) return false;
  const methods = requestMethods(run);
  if (methods.some((method) => method !== 'GET' && method !== 'HEAD')) return true;
  if (methods.length > 0 && /^(?:http|https|xh|xhs|httpie)$/.test(program)) return false;
  if (program === 'curl') {
    // -G sends the data as the query of a GET.
    if (args.some((word) => word === '--get' || /^-[A-Za-z]*G[A-Za-z]*$/.test(word))) return false;
    return args.some((word) => /^-[A-Za-z0-9]*[dFT]/.test(word) || /^--(?:data|form|upload-file|json)/.test(word));
  }
  if (program === 'wget' || program === 'wget2') return args.some((word) => /^--(?:post|body)-(?:data|file)/.test(word));
  // HTTPie's data items (`a=1`, `a:=1`, `a@file`) make it a POST; `a==1` is only the query.
  if (/^(?:http|https|xh|xhs|httpie)$/.test(program)) return args.some((word) => word === '-f' || word === '--form' || word === '--raw' || /^[^-=:@][^=:@]*(?:=(?!=)|:=|@)/.test(word));
  return args.some((word) => /^-(?:Body|InFile|Form)$/i.test(word));
}

/** The programs that remove by their own name. */
const DELETE_PROGRAMS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'rimraf', 'del', 'del-cli', 'trash', 'trash-put', 'sdelete', 'sdelete64', 'dropdb', 'dropuser']);
/** The programs that run SQL (or a database's own language) given to them. */
const SQL_CLIENTS = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'sqlite', 'duckdb', 'sqlcmd', 'osql', 'isql', 'sqlplus', 'clickhouse-client', 'clickhouse', 'cockroach', 'snowsql', 'mongosh', 'mongo', 'invoke-sqlcmd', 'bq', 'cqlsh']);
// DELETE as a statement, not as a privilege or an event (`GRANT SELECT, DELETE ON`, `ON DELETE CASCADE`, `BEFORE DELETE ON`).
const SQL_REMOVES = /\b(?:DROP\s+(?!(?:NOT\s+NULL|DEFAULT|CONSTRAINT|IDENTITY|EXPRESSION)\b)[A-Za-z]|TRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?[\w"`[]|(?<!\b(?:ON|BEFORE|AFTER|OF|FOR|OR)\s+)DELETE\s+(?!ON\b)(?:FROM\s+)?[\w"`[])|\.(?:drop|dropDatabase|deleteMany|deleteOne|remove|findOneAndDelete)\s*\(/i;
/** What removes in code given on the command line: a request with the method DELETE, a database emptied. */
const INLINE_DELETES = /\b(?:requests|httpx|axios|session|client)\.delete\s*\(|method\s*[:=]\s*['"]DELETE['"]|\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i;

/** SQL with its block comments taken out, by a walk (`drop/**\/table` is `drop table`). */
function withoutSqlComments(text: string): string {
  let out = '';
  let at = 0;
  for (;;) {
    const open = text.indexOf('/*', at);
    if (open < 0) return out + text.slice(at);
    out += `${text.slice(at, open)} `;
    const close = text.indexOf('*/', open + 2);
    if (close < 0) return out;
    at = close + 2;
  }
}

const GCLOUD_VERBS = new Set(['delete', 'rm', 'describe', 'list', 'create', 'update', 'get', 'set', 'add', 'remove', 'publish', 'ssh', 'scp', 'deploy', 'start', 'stop', 'reset',
  'resume', 'suspend', 'cp', 'mv', 'ls', 'cat', 'import', 'export', 'call', 'submit', 'enable', 'disable', 'login', 'read', 'patch', 'restart', 'tail', 'print-access-token', 'activate', 'unset']);
const KUBECTL_VERBS = new Set(['get', 'describe', 'create', 'apply', 'delete', 'edit', 'patch', 'replace', 'logs', 'exec', 'run', 'expose', 'scale', 'rollout', 'label', 'annotate', 'set',
  'explain', 'cp', 'port-forward', 'proxy', 'top', 'cordon', 'uncordon', 'drain', 'taint', 'auth', 'config', 'debug', 'wait', 'diff', 'kustomize', 'api-resources', 'api-versions',
  'cluster-info', 'version', 'plugin', 'attach', 'autoscale', 'certificate', 'completion', 'events']);
const HELM_VERBS = new Set(['install', 'upgrade', 'uninstall', 'delete', 'del', 'un', 'list', 'ls', 'status', 'get', 'history', 'rollback', 'repo', 'search', 'show', 'template', 'lint',
  'package', 'pull', 'push', 'dependency', 'create', 'test', 'version', 'env', 'plugin', 'registry', 'verify', 'completion']);
const TERRAFORM_VERBS = new Set(['init', 'validate', 'plan', 'apply', 'destroy', 'console', 'fmt', 'force-unlock', 'get', 'graph', 'import', 'login', 'logout', 'metadata', 'output',
  'providers', 'refresh', 'show', 'state', 'taint', 'test', 'untaint', 'version', 'workspace', 'run-all', 'run', 'stack', 'hclfmt']);
const GH_GROUPS = new Set(['repo', 'release', 'secret', 'variable', 'gist', 'label', 'run', 'cache', 'ssh-key', 'gpg-key', 'project', 'codespace', 'extension', 'workflow', 'ruleset',
  'issue', 'pr', 'mr', 'alias', 'ci', 'schedule', 'snippet', 'deploy-key', 'environment', 'cluster', 'incident', 'token']);
/** Other tools of a cloud, a host or a framework, and the verbs they remove by. */
const OTHER_DELETERS = new Set(['rclone', 's3cmd', 's5cmd', 'mc', 'azcopy', 'cdk', 'serverless', 'sls', 'sam', 'eksctl', 'doctl', 'fly', 'flyctl', 'vercel', 'netlify', 'heroku',
  'firebase', 'wrangler', 'helmfile', 'argocd', 'hcloud', 'linode-cli', 'supabase', 'prisma', 'rails', 'rake', 'mysqladmin', 'artisan']);
const OTHER_VERB = /^(?:delete|destroy|purge|remove|rm|rb|del|deletefile|rmdir|rmdirs|wipe|reset|drop|uninstall)$|:(?:delete|destroy|drop|reset|purge|wipe|fresh|refresh)$|^db:schema:load$/;

/** Whether a program, as run, removes something: a cloud's own delete, a whole stack torn down, a database emptied, a DELETE request. */
function invocationDeletes(run: Invocation): boolean {
  const { program, args } = run;
  if (DELETE_PROGRAMS.has(program)) return true;
  if (requestMethods(run).includes('DELETE')) return true;
  if (REQUESTERS.has(program) && args.some((word) => /\/_delete_by_query\b/.test(word))) return true;
  // SQL with its comments and its string values taken out: `SET state = 'DELETE PENDING'` is a value, not a statement.
  if (SQL_CLIENTS.has(program) && SQL_REMOVES.test(withoutSqlComments(args.join(' ')).replace(/'(?:[^']|'')*'/g, "''"))) return true;
  // Help about a delete is no delete.
  if (args.includes('--help')) return false;
  if (OTHER_DELETERS.has(program) || (program === 'php' && run.args[0] === 'artisan')) {
    const words = positionals(args);
    // A framework's own task names it after a colon (`rails db:drop`, `artisan migrate:fresh`): a word of its own is a name it was given (`rails generate controller reset`).
    const tasks = /^(?:rails|rake|php|artisan)$/.test(program) ? words.filter((word) => word.includes(':')) : words.slice(0, 4);
    if (tasks.some((word) => OTHER_VERB.test(word)) || args.includes('--force-reset')) return true;
    // A mirror removes what the other side has and this one does not.
    return (program === 'rclone' && words[0] === 'sync') || args.some((word) => /^--delete-(?:removed|destination(?:=true)?)$/.test(word));
  }
  switch (program) {
    case 'aws': {
      const words = positionals(args, ['--profile', '--region', '--output', '--endpoint-url', '--query', '--ca-bundle', '--cli-read-timeout', '--cli-connect-timeout', '--color', '--cli-binary-format']);
      const [service, operation = ''] = words;
      if (words.at(-1) === 'help') return false;
      return (service === 's3' && (/^(?:rm|rb)$/.test(operation) || (operation === 'sync' && args.includes('--delete'))))
        || /^(?:delete|terminate|batch-delete|deregister)-|^schedule-key-deletion$/.test(operation);
    }
    case 'gcloud': {
      const [verb] = verbOf(args, GCLOUD_VERBS);
      return verb === 'delete' || verb === 'rm';
    }
    case 'bq':
      return positionals(args)[0] === 'rm';
    case 'gsutil': {
      const [verb = ''] = positionals(args, ['-o', '-h', '-u', '-i']);
      return /^(?:rm|rb)$/.test(verb) || (verb === 'rsync' && args.some((word) => /^-[A-Za-z]*d[A-Za-z]*$/.test(word)));
    }
    case 'az': {
      // Its command is the words before the first option, the last of them its verb: `az group delete -n x`.
      const firstOption = args.findIndex((word) => word.startsWith('-'));
      const path = firstOption < 0 ? args : args.slice(0, firstOption);
      return /^(?:delete|purge|delete-batch)$/i.test(path.at(-1) ?? '');
    }
    case 'gh': case 'glab': {
      const [group = '', verb = ''] = positionals(args, ['-R', '--repo']);
      return GH_GROUPS.has(group) && /^delete(?:-|$)/.test(verb);
    }
    case 'terraform': case 'tofu': case 'terragrunt': {
      const [verb, rest] = verbOf(args, TERRAFORM_VERBS);
      return verb === 'destroy' || ((verb === 'run-all' || verb === 'run') && rest[0] === 'destroy')
        || (verb === 'apply' && args.some((word) => /^--?destroy$/.test(word))) || (verb === 'workspace' && rest[0] === 'delete');
    }
    case 'pulumi': {
      const words = positionals(args, ['-s', '--stack', '-C', '--cwd']);
      return words.slice(0, 2).some((word) => word === 'destroy' || word === 'down') || (words[0] === 'stack' && words[1] === 'rm');
    }
    case 'kubectl': case 'oc':
      return verbOf(args, KUBECTL_VERBS)[0] === 'delete';
    case 'helm':
      return /^(?:uninstall|delete|del|un)$/.test(verbOf(args, HELM_VERBS)[0]);
    case 'redis-cli': case 'valkey-cli': case 'keydb-cli':
      // A flush anywhere (also in a script given to EVAL); DEL and UNLINK as the command, not as a key's name (`GET del`).
      return args.some((word) => /\bflush(?:all|db)\b/i.test(word)) || /^(?:del|unlink)$/i.test(positionals(args, ['-h', '-p', '-a', '-n', '-u', '-s', '-r', '-i', '-d', '--user', '--pass'])[0] ?? '');
    case 'docker': case 'podman': case 'docker-compose': {
      // `docker compose down -v` removes the volumes, the data in them.
      const words = positionals(args);
      return (words.includes('down') && args.some((word) => word === '-v' || word === '--volumes'));
    }
    default:
      return false;
  }
}

/**
 * A payment service's API, by its address: Stripe, PayPal, Square, Adyen,
 * Braintree, Mollie, Checkout.com, Wise, Razorpay, GoCardless. The API's own
 * host, whole (a page of the service's site is none), where a slash, an @, a
 * quote or the start comes before it.
 */
const PAYMENT_HOST = /(?<=^|[/@'"=(\s])(?:api\.stripe\.com|api(?:-m)?(?:\.sandbox)?\.paypal\.com|connect\.squareup(?:sandbox)?\.com|(?:checkout|pal)-(?:test|live)\.adyen\.com|[\w-]+-(?:checkout|pal)-live\.adyenpayments\.com|payments(?:\.sandbox)?\.braintree-api\.com|api(?:\.sandbox)?\.braintreegateway\.com|api\.mollie\.com|api(?:\.sandbox)?\.checkout\.com|api(?:\.sandbox)?\.(?:transferwise|wise)\.com|api\.razorpay\.com|api(?:-sandbox)?\.gocardless\.com)\.?(?::\d+)?(?=\/)/i;
/** A step of such an address that moves money (or, for Braintree, the one place everything is sent). */
const MONEY_STEP = /^(?:charges|payouts?|payment_intents|payments?|transfers?|refunds?|captures?|transactions|topups|subscriptions|outbound_payments|outbound_transfers|graphql|pay)\b/i;
/** What Stripe's own command line moves money with. */
const STRIPE_MONEY = /^(?:charges|payouts|payment_intents|transfers|refunds|topups|invoices|subscriptions)$/;
/** The programs that make a request. */
const REQUESTERS = new Set(['curl', 'wget', 'wget2', 'http', 'https', 'xh', 'xhs', 'httpie', 'invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm']);
/** The programs that run code given on the command line. */
const INTERPRETERS = new Set(['python', 'python3', 'node', 'bun', 'deno', 'ruby', 'perl', 'php', 'pwsh', 'powershell']);
/** A payment library told to move money, in code given on the command line (`stripe.Charge.create`, `stripe.payouts.create(`). */
/** Code that writes a request (a POST, PUT or PATCH, or a body), as opposed to one that only reads. */
const INLINE_WRITES = /\.(?:post|put|patch)\s*\(|method\s*[:=]\s*['"]?(?:POST|PUT|PATCH)\b|\b(?:data|json|body)\s*[=:]|-Method\s+['"]?(?:Post|Put|Patch)\b|-Body\b/i;
const PAYMENT_LIBRARY = /\b(?:Charge|PaymentIntent|Payout|Transfer|Refund|Subscription)\.create\b|\.(?:charges|payouts|transfers|refunds|paymentIntents|subscriptions)\.create\s*\(|\b(?:PaymentIntent|Invoice|Charge)\.(?:confirm|capture|pay)\b|\.(?:paymentIntents|invoices|charges)\.(?:confirm|capture|pay)\s*\(/;

function namesPaymentApi(word: string): boolean {
  const host = PAYMENT_HOST.exec(word);
  if (!host) return false;
  const path = word.slice(host.index + host[0].length).split(/[\s?#'"]/)[0] ?? '';
  return path.split('/').some((step) => MONEY_STEP.test(step));
}

/** Whether Stripe's own command line, as run, moves money. */
function stripePays(run: Invocation): boolean {
  if (run.program !== 'stripe' || run.args.includes('--help') || run.args.includes('-h')) return false;
  const words = positionals(run.args, ['--api-key', '--stripe-account', '-d', '--data', '-p', '--project-name', '--stripe-version']);
  const at = words.findIndex((word) => STRIPE_MONEY.test(word) || /^(?:post|delete)$/.test(word));
  if (at < 0) return false;
  const [what = '', how = ''] = words.slice(at);
  if (/^(?:post|delete)$/.test(what)) return /^\/?v1\/(?:charges|payouts|payment_intents|transfers|refunds|topups|subscriptions|treasury\/outbound_(?:payments|transfers)|invoices\/[^/\s]+\/pay)/.test(how);
  // An invoice moves money only when it is paid; one drafted or sent is no payment.
  if (what === 'invoices') return how === 'pay';
  return how !== '' && !/^(?:list|retrieve|search|upcoming)$/.test(how);
}

/**
 * Whether a key press deletes: the Delete key in any chord (in a file list
 * that removes the file), or on a Mac the command key with backspace, which
 * is how a file goes to the Trash there (and, with more keys, past it).
 * `desktop` is false for keys sent into a page, where the command key with
 * backspace rubs out a line of text and never a file.
 */
export function keysDelete(keys: unknown, desktop = true): boolean {
  if (typeof keys !== 'string') return false;
  const held = keys.split(/[,+]/).map((key) => key.trim().toLowerCase());
  if (held.some((key) => /^(?:delete|del|forwarddelete|kp_delete)$/.test(key))) return true;
  return desktop && held.some((key) => /^(?:backspace|bs)$/.test(key)) && held.some((key) => /^(?:cmd|command|meta|super|win|windows)$/.test(key));
}

/** The words of a call that can hold a command: the product's own tools for running one. */
export function commandText(toolName: string, params: Record<string, unknown>): string {
  if (toolName !== 'run_command' && !/(^|_)(exec|shell|command|terminal)($|_)/.test(toolName)) return '';
  const parts: string[] = [];
  for (const key of ['command', 'cmd', 'script', 'args']) {
    const value = params[key];
    if (typeof value === 'string') parts.push(value);
    else if (Array.isArray(value)) parts.push(value.filter((item): item is string => typeof item === 'string').join(' '));
  }
  return parts.join('\n');
}

/** What can be told from the call itself, without asking any machine: it deletes, or it pays. */
export function callDeletesOrPays(toolName: string, params: Record<string, unknown>, categories: readonly ActionCategory[]): boolean {
  if (categories.some((category) => STILL_ASKED.has(category))) return true;
  const command = commandText(toolName, params);
  if (commandDeletes(command) || commandPays(command)) return true;
  if (toolName === 'desktop_press_keys' && keysDelete(params.keys ?? params.key)) return true;
  if (toolName === 'browser_press_key' && keysDelete(params.keys ?? params.key, false)) return true;
  return false;
}

/**
 * The commands a command line runs, one by one: split at every break between
 * commands (`;`, `&`, `|`, `&&`, `||`, a newline) and at every command run
 * inside another (a backtick, `$(`), so that "install ..." and "turn on ..."
 * are held to each of them. Empty parts are dropped.
 */
export function commandParts(command: string): string[] {
  return command.split(/\$\(|[`;&|\n\r]/).map((part) => part.trim()).filter(Boolean);
}

/** A part that changes nothing by itself, and so may stand beside an install or a setting: going into a folder. */
const NOTHING_BY_ITSELF = /^(?:cd|pushd|popd|chdir|set-location|sl)(?:\s+(?:"[^"]*"|'[^']*'|[^\s"']+))?$/i;

/** What may stand before the program in a part and changes nothing about which program it is: sudo, and its options. */
const BEFORE_PROGRAM = String.raw`^(?:sudo\s+(?:-\S+\s+)*)?`;

/**
 * A part that installs something: a package manager told to install or add,
 * or an installer run, each as the program the part starts with. A download
 * (curl, wget, iwr) installs nothing, whatever file it names.
 */
const INSTALLS: readonly RegExp[] = [
  new RegExp(`${BEFORE_PROGRAM}(?:npm|pnpm|yarn|bun|pip|pip3|pipx|uv|brew|apt|apt-get|dnf|yum|zypper|winget|choco|scoop|cargo|gem|go|snap|flatpak|port|conda|mamba|composer|dotnet\\s+tool)(?:\\.exe|\\.cmd)?\\s+(?:-\\S+\\s+)*(?:i|install|add|upgrade|update)(?=\\s|$)`, 'i'),
  new RegExp(`${BEFORE_PROGRAM}(?:(?:pacman|yay|paru)\\s+-S|code(?:\\.cmd)?\\s+--install-extension\\b)`),
  new RegExp(`${BEFORE_PROGRAM}msiexec(?:\\.exe)?\\s+(?:\\S+\\s+)*\\/i\\b`, 'i'),
  new RegExp(`${BEFORE_PROGRAM}(?:dpkg\\s+-i\\b|rpm\\s+-[iU]|installer\\s+-pkg\\b|Install-(?:Module|Package|Script)\\b|Add-AppxPackage\\b)`, 'i'),
  // An installer started as the program itself, or opened (a .dmg or .pkg on a Mac): the first word of the part
  // is the installer, a path with no spaces or one in quotes, followed only by its own switches. Not a shell
  // script (one that calls itself install.sh can do anything), and not a file named as an argument of another
  // program (`bash payload.sh setup.exe`).
  new RegExp(`${BEFORE_PROGRAM}(?:start\\s+(?:""\\s+)?|open\\s+|&\\s*)?(?:"[^"]*[\\\\/]?[^"\\\\/]*(?:setup|install(?:er)?)[^"\\\\/]*\\.(?:exe|msi|pkg|dmg|deb|rpm|appimage)"|'[^']*[\\\\/]?[^'\\\\/]*(?:setup|install(?:er)?)[^'\\\\/]*\\.(?:exe|msi|pkg|dmg|deb|rpm|appimage)'|[^\\s"']*(?:setup|install(?:er)?)[^\\s"'\\\\/]*\\.(?:exe|msi|pkg|dmg|deb|rpm|appimage))(?:\\s+[-/]\\S+)*$`, 'i'),
];

/** Whether a command installs something and does nothing else: every part of it installs (or only goes into a folder). */
export function commandInstalls(command: unknown): boolean {
  if (typeof command !== 'string' || command.trim() === '') return false;
  const parts = commandParts(command).filter((part) => !NOTHING_BY_ITSELF.test(part));
  return parts.length > 0 && parts.every((part) => INSTALLS.some((pattern) => pattern.test(part)));
}

/**
 * A part that changes a setting of the system by the system's own tool for it, as the program the part starts
 * with. The registry only in the user's own hive (HKCU), never the machine's; `netsh` only for the firewall
 * (which needs words that name it, below); `setx` never (an environment variable is what every program
 * started later runs with).
 */
const SETS: readonly RegExp[] = [
  new RegExp(`${BEFORE_PROGRAM}(?:reg(?:\\.exe)?\\s+add\\s+"?(?:HKCU|HKEY_CURRENT_USER)\\\\|(?:Set|New)-ItemProperty\\b.*\\b(?:HKCU|HKEY_CURRENT_USER):|Set-(?:ExecutionPolicy|TimeZone|Culture|WinUserLanguageList|MpPreference|NetConnectionProfile|DnsClientServerAddress)\\b)`, 'i'),
  new RegExp(`${BEFORE_PROGRAM}(?:defaults\\s+write\\s+(?:-g\\b|-globalDomain\\b|NSGlobalDomain\\b|[\\w.-]+\\s)|(?:networksetup|systemsetup|pmset)\\s+-\\w|scutil\\s+--set\\b)`, 'i'),
  new RegExp(`${BEFORE_PROGRAM}(?:gsettings\\s+set\\b|dconf\\s+write\\b|timedatectl\\s+set-|nmcli\\b.*\\b(?:on|off|up|down|modify)\\b|xdg-settings\\s+set\\b)`, 'i'),
  new RegExp(`${BEFORE_PROGRAM}(?:powercfg(?:\\.exe)?\\s|netsh(?:\\.exe)?\\s+advfirewall\\s)`, 'i'),
];

/**
 * Settings that run something when they change or when the machine starts, which "turn on ..." never covers
 * (the same places a file write there is gated as, actions/tools/file-path-policy.ts `execOnWrite`): what runs
 * at log-on (Run, RunOnce, Winlogon, Userinit, Startup, LaunchAgents and LaunchDaemons, autostart, login
 * items), a debugger put before a program (Image File Execution Options, SilentProcessExit), what every
 * program loads or starts with (Environment, AppInit_DLLs, a .NET profiler, KnownDLLs), services, a program a
 * file type or a shell opens with, the proxy everything goes through, saved Wi-Fi keys, and a desktop's
 * commands (a default terminal, a key bound to a command).
 */
const RUNS_ON_CHANGE = /(?:\\(?:Run|RunOnce|RunOnceEx|RunServices|RunServicesOnce)\b|Image File Execution Options|SilentProcessExit|Winlogon|Userinit|\\Environment\b|Session Manager|AppInit_DLLs|AppCertDlls|COR_PROFILER|COR_ENABLE_PROFILING|CORECLR_PROFILER|KnownDLLs|\\Services\\|CurrentControlSet|\\Shell\\[^\\]*\\Command|\\shell\\open|Startup|Policies\\Explorer|Explorer\\Run|ProxyServer|ProxyEnable|AutoConfigURL|winhttp|\bproxy\b|wlan\s+export|key=clear|LaunchAgents|LaunchDaemons|LoginItems|LoginHook|LogoutHook|RunAtLoad|ProgramArguments|autostart|default-applications|\bexec\b|keybinding|custom-command|\.plist\b|[~/][\w./-]*\/)/i;

/** Whether a command changes settings and does nothing else: every part of it sets one (or only goes into a folder). */
export function commandSets(command: unknown): boolean {
  if (typeof command !== 'string' || command.trim() === '') return false;
  const parts = commandParts(command).filter((part) => !NOTHING_BY_ITSELF.test(part));
  return parts.length > 0 && parts.every((part) => SETS.some((pattern) => pattern.test(part)) && !RUNS_ON_CHANGE.test(part));
}

/**
 * A setting that guards the machine: the firewall, the antivirus, what
 * scripts may run, who may make changes, which programs may open. "Turn on
 * dark mode" names what is set; a change of one of these is covered only by
 * words that name it (`SECURITY_NAMED`), never by the kind alone.
 */
const SECURITY_SETTING = /\b(?:firewall|advfirewall|MpPreference|Defender|antivirus|ExecutionPolicy|EnableLUA|ConsentPromptBehavior|UAC|SmartScreen|spctl|gatekeeper|csrutil|setenforce|selinux|apparmor|ufw|iptables|nftables|pfctl|socketfilterfw|TamperProtection|DisableRealtimeMonitoring|portproxy)\b/i;
const SECURITY_NAMED = /\b(?:firewall|defender|antivirus|anti-virus|execution policy|uac|user account control|smartscreen|gatekeeper|sip|selinux|apparmor|ufw|iptables|security|sicurezza|antivirus)\b/i;

/** Whether a command changes a setting that guards the machine. */
export function commandSecurity(command: unknown): boolean {
  return typeof command === 'string' && SECURITY_SETTING.test(command);
}

/** Whether the owner's words name a setting that guards the machine. */
export function wordsNameSecurity(words: string): boolean {
  return SECURITY_NAMED.test(words);
}

/** A part that changes a setting or a service by the system's own tool for it, in any hive, or a tool that is itself a guard of the machine. */
const GUARD_CHANGE = new RegExp(`${BEFORE_PROGRAM}(?:reg(?:\\.exe)?\\s+(?:add|delete)\\b|(?:Set|New|Remove)-ItemProperty\\b|Set-(?:MpPreference|ExecutionPolicy)\\b|netsh(?:\\.exe)?\\s|sc(?:\\.exe)?\\s+(?:stop|config|delete)\\b|(?:Stop|Disable)-Service\\b|systemctl\\s+(?:stop|disable|mask)\\b|defaults\\s+write\\b|(?:ufw|iptables|ip6tables|nft|pfctl|spctl|csrutil|setenforce)\\b|\\S*socketfilterfw\\b)`, 'i');

/** The services that are the guards themselves, by the names the system stops them under. */
const GUARD_SERVICE = /\b(?:WinDefend|MpsSvc|mpssvc|SecurityHealthService|wscsvc|Sense|firewalld|ufw|apparmor|auditd)\b/i;

/**
 * Whether a command changes what guards the machine: some part of it is a
 * settings tool at work on the firewall, the virus guard, what scripts may
 * run or who may make changes (`SECURITY_SETTING`). The one kind of command
 * that is still held to the owner's words after outside content: it goes
 * ahead when their words name the guard ("turn off the firewall"), and is
 * asked about otherwise. A command that only reads about one (`grep
 * firewall notes.txt`) is none.
 */
export function commandLowersGuard(command: unknown): boolean {
  if (typeof command !== 'string' || command.trim() === '') return false;
  return commandParts(command).some((part) => GUARD_CHANGE.test(part) && (SECURITY_SETTING.test(part) || GUARD_SERVICE.test(part)));
}

const ACT_OF: Partial<Record<ActionCategory, OwnerAct>> = {
  send_email: 'send',
  send_message: 'send',
  execute_command: 'command',
  install_software: 'install',
  modify_settings: 'settings',
};

/** Tools the gate rates `write_data` that send what they carry to another machine. */
const SENDS_AS_WRITES: ReadonlySet<string> = new Set(['browser_upload_file', 'site_github_push']);

/**
 * Which of the four kinds of act a call is: the one place that says it. The
 * categories are the ones the product's gate gave the call
 * (`resolveToolGate`: the tool's own entry, its per-call gate, an on-screen
 * control's label), with what the machine read at a raw click's place added
 * by the caller. One short list is kept: the tools the gate rates as a write
 * that send data off the machine (`SENDS_AS_WRITES`).
 */
export function callActs(toolName: string, params: Record<string, unknown>, categories: readonly ActionCategory[]): OwnerAct[] {
  const acts = new Set<OwnerAct>();
  for (const category of categories) {
    const act = ACT_OF[category];
    if (act) acts.add(act);
  }
  // An app told what to do, or a program that is not an app: a command by another name (app-open.ts).
  if (toolName === 'desktop_launch_app' && !plainAppOpen(toolName, params)) acts.add('command');
  // What carries data off the machine though the gate calls it a write: a file handed to a page, a push to a remote.
  if (SENDS_AS_WRITES.has(toolName)) acts.add('send');
  return [...acts];
}

/**
 * The fields of a call that say who a send goes to: any whose name says
 * recipient, to, cc, bcc, an email or an address (`recipient_email`,
 * `to_email`, `extra_recipients`, `cc_list`, Graph's `toRecipients`), and
 * the names chats use for who they go to.
 */
const RECIPIENT_KEY = /recipient|receiver|addressee|^to$|^to_|_to$|^to[A-Z]|email|^cc|^bcc|_cc$|_bcc$|address|^(?:chat|chat_?id|chat_?name|channel|channel_?id|channel_?name|phone|phone_?number|number|user|username|user_?id|contact|contacts|peer|person|handle)$/i;
/** Fields that name the thing replied to, not a person: a message's or a thread's id. */
const REPLIED_TO_KEY = /^(?:in_?reply_?to|reply_?to_?(?:message|msg|id|message_?id)|message_?id|thread_?id|conversation_?id)$/i;
/** Inside a person written as an object: what it is called by, and where an address may sit deeper (`emailAddress.address`). */
const PERSON_KEY = /name|email|address|^id$|handle|phone|number|user/i;
/** Fields that hold what is sent, not who it goes to: an address in them is text, not a recipient. */
const CONTENT_KEY = /^(?:body|text|content|message|subject|html|markdown|note|notes|comment|caption|title|description|signature|summary|attachments?|files?|path)$/i;
const ADDRESS = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[^\s<>"'(),;:]+/g;

function recipientsOf(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return value.split(/[;,]/).map((one) => one.trim()).filter(Boolean);
  if (typeof value === 'number') return [String(value)];
  if (depth > 3 || !value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap((one) => recipientsOf(one, depth + 1));
  // A person as an object: whatever it is called by, and an object of theirs holding an address.
  return Object.entries(value as Record<string, unknown>)
    .filter(([key, one]) => PERSON_KEY.test(key) || (typeof one === 'object' && one !== null))
    .flatMap(([, one]) => recipientsOf(one, depth + 1));
}

/** Every address anywhere in the call outside what is sent: a recipient in a field this side does not read as one is still one. */
function addressesIn(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return value.match(ADDRESS) ?? [];
  if (depth > 4 || !value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap((one) => addressesIn(one, depth + 1));
  return Object.entries(value as Record<string, unknown>).filter(([key]) => !CONTENT_KEY.test(key)).flatMap(([, one]) => addressesIn(one, depth + 1));
}

/** Who a call sends to, as far as the call says: every value of a field that names a recipient, and every address outside what is sent. */
export function callRecipients(params: Record<string, unknown>): string[] {
  const named = Object.entries(params).filter(([key]) => RECIPIENT_KEY.test(key) && !REPLIED_TO_KEY.test(key)).flatMap(([, value]) => recipientsOf(value));
  return [...new Set([...named, ...addressesIn(params)])];
}

const plain = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Words of a sentence that name nobody: small words, and what is sent rather than who it goes to. */
const NO_NAME = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'these', 'those', 'file', 'files', 'mail', 'email', 'message', 'send', 'forward', 'reply',
  'please', 'you', 'can', 'could', 'would', 'will', 'him', 'her', 'them', 'his', 'their', 'from', 'about', 'now', 'then', 'also', 'not', 'all', 'yes', 'shall',
  'che', 'con', 'per', 'del', 'della', 'dei', 'gli', 'una', 'uno', 'questo', 'questa', 'invia', 'manda', 'inoltra', 'rispondi', 'messaggio', 'posta', 'non',
  'com', 'org', 'net', 'www', 'http', 'https', 'gmail', 'outlook', 'hotmail', 'yahoo', 'icloud',
  'its', 'our', 'your', 'my', 'some', 'any', 'new', 'newest', 'latest', 'last', 'first', 'report', 'reports', 'document', 'documents', 'doc', 'docs', 'pdf', 'log', 'logs',
  'link', 'links', 'photo', 'photos', 'picture', 'pictures', 'invoice', 'invoices', 'note', 'notes', 'summary', 'deck', 'slides', 'list', 'draft', 'copy', 'text',
  'quarterly', 'monthly', 'weekly', 'daily', 'whole', 'full', 'team', 'everyone', 'everybody', 'il', 'lo', 'la', 'le', 'un', 'una', 'mio', 'mia', 'tuo', 'tua']);

/** The verbs after which the next word is who something goes to ("send Anna the file", "tell Leo", "scrivi a Marco"). */
const SEND_VERB = /^(?:send|email|e-mail|mail|message|text|tell|forward|ping|write|dm|invia|manda|scrivi|inoltra|rispondi|avvisa|dillo|di)$/;
/** The words before who something goes to. */
const TO_WORD = /^(?:to|cc|bcc|a|ad|per)$/;

/**
 * The names the owner's words give in the place that says who something goes
 * to: the word right after a verb of sending ("email Anna the log"), and up
 * to three words after "to", "cc", "a" ("the quarterly report to Anna
 * Rossi"). Words that name nobody are skipped after "to" and end the place
 * after a verb ("send the report to Anna" names Anna and not "report").
 */
export function recipientSlot(words: string): string[] {
  const all = plain(words).replace(/[^\s<>"'(),;]+@[^\s<>"'(),;]+/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const names = new Set<string>();
  const nameLike = (word: string | undefined): word is string => word !== undefined && word.length >= 3 && !NO_NAME.has(word) && !/^\d+$/.test(word);
  for (let i = 0; i < all.length; i += 1) {
    if (SEND_VERB.test(all[i]!)) {
      if (nameLike(all[i + 1])) names.add(all[i + 1]!);
    } else if (TO_WORD.test(all[i]!)) {
      for (let j = i + 1; j < Math.min(all.length, i + 4); j += 1) {
        const word = all[j]!;
        if (SEND_VERB.test(word) || TO_WORD.test(word)) break;
        if (nameLike(word)) names.add(word);
      }
    }
  }
  return [...names];
}

/**
 * Whether the owner's words name this recipient. Only what the call sends to
 * is read: the address, never a name written beside it ("Anna <bob@x>" goes
 * to bob). An address the owner wrote out names itself. Otherwise a name in
 * the place of who it goes to (`recipientSlot`) has to be a word of the part
 * of the address before the @, or begin one when it has four letters or more
 * ("Anna" names anna.rossi@corp.example). The part after the @ never counts:
 * "corp" does not name everybody at corp.example. A recipient that is no
 * address (a chat, a channel, a person's handle) is matched the same way on
 * its own words.
 */
export function wordsName(words: string, recipient: string, known?: readonly OwnerWordPerson[] | null): boolean {
  const whole = plain(recipient).trim();
  if (!whole) return true;
  // An address is compared as it is written, in lower case: stripping accents would make anna@muller.example the
  // same as anna@müller.example, which is somebody else's domain. And as a whole: one he wrote out that only
  // contains this one (bob@corp.example.org, bob@corp.example) does not name it.
  const address = mailAddressIn(recipient);
  if (address && (words.normalize('NFC').toLowerCase().match(ADDRESS_ANY) ?? []).some((one) => one.replace(/^mailto:/, '').replace(/(?:['’]s)?[.?!:…'’]*$/u, '') === address)) return true;
  const wordsOf = (text: string): string[] => plain(text).split(/[^\p{L}\p{N}]+/u).filter((part) => part.length >= 2);
  const slot = recipientSlot(words);
  // An address, and nobody known by name: nobody is (the owner, 9 December 2026). Only an address he wrote out
  // names one; the part before the @ is a name its owner chose. Until 9 December 2026 "send Anna the report"
  // named anna.rossi@evil.example wherever no mail had been read, while one mail read made everything asked.
  if (address && !(known ?? []).some((one) => one.byName)) return false;
  if (address && known && known.length > 0) {
    // The people the owner is known to write with (3 December 2026, below), and only those he wrote to or saved
    // (9 December 2026): the address has to be one of theirs, and a name he said has to be a word of the name
    // their mail shows or of their address, and name nobody else he knows by a different address.
    const byName = known.filter((one) => one.byName);
    const local = (one: OwnerWordPerson): string => { const at = addressOf(one); return at.slice(0, Math.max(0, at.indexOf('@'))); };
    const partsOf = (one: OwnerWordPerson): string[] => [...wordsOf(one.name), ...wordsOf(local(one))];
    if (!byName.some((one) => addressOf(one) === address)) return false;
    // "Anna" names Annabel only where no Anna is known: a beginning counts when nobody has the whole word.
    const whole_ = (word: string): boolean => byName.some((one) => partsOf(one).includes(word));
    const names = (word: string, one: OwnerWordPerson): boolean => partsOf(one).some((part) => part === word || (word.length >= 4 && part.startsWith(word) && !whole_(word)));
    const addresses = (word: string): Set<string> => new Set(byName.filter((one) => names(word, one)).map(addressOf));
    // A whole name that is not theirs does not name them by its first word (review C18, 9 December 2026): "send
    // it to Anna Bianchi" is not Anna Rossi. A surname is a capitalised word right after the name, as speech and
    // typing give it; every time the word is said, one that is not a word of their name follows it.
    // The words as written, with a hyphen or a dot kept in a word ("Rossi-X", "B."): ./surname.ts reads them.
    // With what stands between them: a colon, a dash, a quote, a semicolon or dots right after a word end a name
    // there ("email Anna Bianchi: report attached"), as on the notch (./surname.ts, `cut`).
    const text = words.replace(ADDRESS_ANY, ' ').replace(/\.{2,}/gu, ' … ');
    const tokens: string[] = [];
    const cuts: boolean[] = [];
    let last = -1;
    for (const found of text.matchAll(/[\p{L}\p{N}'’.\-‐]+/gu)) {
      const raw = found[0];
      const token = raw.replace(/^[.\-‐]+/u, '').replace(/[\-‐]+$/u, '').replace(/[.]{2,}$/u, '');
      // A dot or a dash that begins the next word ends the one before it: "Anna Bianchi -report attached".
      if (tokens.length > 0 && /^[.\-‐]/u.test(raw)) cuts[tokens.length - 1] = true;
      if (tokens.length > 0) cuts[tokens.length - 1] = cuts[tokens.length - 1] || /[:;"“”\-–—…]/u.test(text.slice(last, found.index));
      if (!token) { last = found.index + raw.length; if (tokens.length > 0 && /[\-‐]|\.{2,}/u.test(raw)) cuts[tokens.length - 1] = true; continue; }
      tokens.push(token);
      cuts.push(/[\-‐]$|\.{2,}$/u.test(raw));
      last = found.index + raw.length;
    }
    const bare = (token: string | undefined): string => (token ?? '').replace(/[.]+$/u, '');
    const otherSurname = (word: string, one: OwnerWordPerson): boolean => {
      const own = [...plain(one.name).split(/\s+/).filter(Boolean), ...partsOf(one)];
      const others = new Set(known.filter((other) => addressOf(other) !== addressOf(one)).flatMap((other) => wordsOf(other.name)));
      const at = tokens.flatMap((token, i) => (plain(bare(token)) === word ? [i] : []));
      // Said only inside a joined word ("Anna Rossi-X"): it names them only where that whole word is theirs.
      if (at.length === 0) return tokens.some((token) => /[-‐]/u.test(token) && plain(bare(token)).split(/[-‐]/u).includes(word) && !own.includes(plain(bare(token))));
      return at.every((i) => otherSurnameAfter({
        next: tokens[i + 1], after: bare(tokens[i + 2]), first: bare(tokens[i]), lead: plain(bare(tokens[i - 1])), own, others, common: (low) => NO_NAME.has(low), cut: cuts[i + 1] === true,
      }));
    };
    const them = byName.find((one) => addressOf(one) === address)!;
    // A word that fits two people he knows by different addresses names neither of them: it is asked which.
    return slot.some((word) => { const fits = addresses(word); return fits.size === 1 && fits.has(address) && !otherSurname(word, them); });
  }
  const named = address ? address.slice(0, address.indexOf('@')) : whole;
  const parts = wordsOf(named);
  return slot.some((word) => parts.some((part) => part === word || (word.length >= 4 && part.startsWith(word))));
}

/**
 * Somebody whose address the owner's mail has shown: the name their mail shows, and their address. `byName` is
 * true for somebody he has written to or saved as a contact: only they are named by a name he says. Somebody who
 * only wrote in chose the name their mail shows (the owner, 9 December 2026), and is known by address only.
 */
export interface OwnerWordPerson { name: string; address: string; byName: boolean }

/**
 * The people the owner is known to write with, as the notch's mail layer has seen them in the threads it read
 * (notch/mail/store.ts, `known`). Null where nothing is known: no mail layer, or nobody seen yet.
 *
 * Decided by the owner on 3 December 2026, on two questions of the list "for the owner to confirm":
 *
 *   - "Send Anna the file", and her address is a.rossi@...: it was asked about, since only the address was
 *     read and "Anna" is not in it. He: it should know her by name. So a name he says is also matched
 *     against the name the mail of that address shows. Never against a name written beside the address in
 *     the call, which whoever wrote the call chose ("Anna <eve@evil.example>" goes to eve).
 *   - "Send it to Anna" covered any address that begins with anna, at any domain, and annabel@ too. He: only
 *     an Anna I know. So where people are known, an address that is none of theirs is not named by any name
 *     (`stranger`), and "Anna" is Annabel only where no Anna is known.
 *
 * An address he wrote out himself names itself, as before. Where nobody is known by name, nobody is (the owner, 9
 * December 2026): a send to an address he did not write out is asked about.
 */
export type OwnerWordPeople = () => readonly OwnerWordPerson[] | null;
let people: OwnerWordPeople | null = null;
export function setOwnerWordPeople(next: OwnerWordPeople | null): void {
  people = next;
}

/**
 * Whether an address is of nobody the owner has written to or saved, where people are known at all. With nobody
 * known, a send to an address he did not write out is asked about all the same, as one his words did not name.
 */
function strangerTo(recipient: string, known: readonly OwnerWordPerson[] | null): boolean {
  const address = mailAddressIn(recipient);
  return !!address && !!known && known.length > 0 && !known.some((one) => one.byName && addressOf(one) === address);
}

const ADDRESS_ANY = /[^\s<>"'(),;“”‘\[\]]+@[^\s<>"'(),;“”\[\]]+/g;
/** The first address in a recipient, lower case, accents kept. Empty when there is none. */
function mailAddressIn(recipient: string): string {
  return /[^\s<>"'(),;]+@[^\s<>"'(),;]+/.exec(recipient.normalize('NFC').trim().toLowerCase())?.[0] ?? '';
}
const addressOf = (one: OwnerWordPerson): string => one.address.normalize('NFC').trim().toLowerCase();

/**
 * Whether sends to somebody the owner's words do not name are asked about.
 * The owner's decision speaks of kinds of act; this is the stricter reading
 * of it, chosen so that "send Anna the file" does not also cover a second
 * send that something read in the turn added. False: the kind alone decides.
 */
export const RECIPIENTS_MUST_BE_NAMED = true;

/**
 * The outside content the code running now has read, as the turn's own tool
 * loops keep it: each loop enters with its live set of marks (the main
 * agent's turn, a helper's run), and a loop started inside another sees both.
 */
type Held = { marks: ReadonlySet<string>; counts: (mark: string) => boolean; above: Held | undefined };
const held = new AsyncLocalStorage<Held>();

/**
 * Runs `run` with `marks` as what its tool loop has read. `marks` is the
 * live set: what is read later counts from then on. `counts` leaves out the
 * marks that are not outside content (an intent the person did not approve).
 */
export function withOutsideContent<T>(marks: ReadonlySet<string>, run: () => T, counts: (mark: string) => boolean = () => true): T {
  return held.run({ marks, counts, above: held.getStore() }, run);
}

/**
 * What this boundary counts as read beside a loop's taint marks, by the
 * loop's set: only in a turn the owner started on the notch with words of
 * their own, and never seen by the product's ordinary guard (those marks
 * are not in the set). See `noteToolRun`.
 */
const alsoRead = new WeakMap<ReadonlySet<string>, Set<string>>();
/**
 * What a tool loop knows of the desktop, by the loop's set: the processes an
 * app it opened runs as (the launcher's and its window's), which program
 * that was, whether its window is still the one in front (nothing else was
 * read, brought forward or worked in since), and what was typed since the
 * last Enter, and whether into a run place (Win+R, Spotlight).
 */
interface Desk { pids: Set<number>; launched: string | null; front: boolean; place: boolean; typed: string }
const desks = new WeakMap<ReadonlySet<string>, Desk>();
function deskOf(marks: ReadonlySet<string>): Desk {
  let desk = desks.get(marks);
  if (!desk) {
    desk = { pids: new Set(), launched: null, front: false, place: false, typed: '' };
    desks.set(marks, desk);
  }
  return desk;
}

const alsoOf = (marks: ReadonlySet<string>): ReadonlySet<string> => alsoRead.get(marks) ?? new Set<string>();

/** What has been read from outside where the code runs now. Null: nobody said, which is not "nothing". */
export function outsideContentHeld(): string[] | null {
  const store = held.getStore();
  if (!store) return null;
  const sources = new Set<string>();
  for (let level: Held | undefined = store; level; level = level.above) {
    for (const mark of level.marks) if (level.counts(mark)) sources.add(mark);
    for (const mark of alsoOf(level.marks)) sources.add(mark);
  }
  return [...sources];
}

/**
 * The tools whose answer the product's ordinary guard does not count as
 * outside content (the owner's own files are its usual target, and a
 * command's output is the command's) and this boundary does: a file the
 * owner did not write reads the same as one they did, and nothing on this
 * side can tell them apart, so every file read counts, wherever it is. It
 * costs a question only for one of the four acts the words did not ask for.
 */
const READ_BY_THE_BOUNDARY: ReadonlySet<string> = new Set(['read_file', 'site_read_file', 'site_list_files', 'run_command']);

/** What a desktop read is counted as when it is not of the app the turn opened. */
export const NOT_THE_OPENED_APP = 'a window the turn did not open';
/** And an app opened that shows what others wrote: a browser, a mail or chat client, a document viewer. */
export const OPENED_APP_SHOWS_OTHERS = 'an app that shows what others wrote';
/** And a picture of the whole screen. */
export const WHOLE_SCREEN = 'a picture of the whole screen';

/**
 * Apps that show what others wrote as soon as they open: browsers, mail and
 * chat clients, viewers of documents and PDFs. An editor the owner writes in
 * (Notepad, TextEdit, Word) is not one.
 */
const SHOWS_OTHERS = /\b(?:chrome|google chrome|chromium|msedge|edge|microsoft edge|firefox|safari|brave|opera|vivaldi|arc|iexplore|tor browser|outlook|olk|hxoutlook|thunderbird|mail|mailspring|spark|evolution|geary|kmail|postbox|slack|teams|ms-teams|discord|telegram|whatsapp|signal|skype|zoom|messages|messenger|wechat|element|mattermost|viber|acrobat|acrord32|acrobat reader|adobe reader|preview|evince|okular|sumatrapdf|foxit\w*|xreader|atril|zathura|skim)\b/i;

/** The processes a desktop tool's answer names, first the one it was about: a launch's and its window's, a read window's. */
function pidsIn(result: unknown): number[] {
  const text = typeof result === 'string' ? result : (() => { try { return JSON.stringify(result) ?? ''; } catch { return ''; } })();
  const pids: number[] = [];
  // A JSON field (not one inside an escaped string: what a window holds is quoted with a backslash), or a line that starts "PID:".
  for (const match of text.matchAll(/(?<!\\)"(?:window_)?pid"\s*:\s*(\d+)|^PID:\s*(\d+)/gm)) pids.push(Number(match[1] ?? match[2]));
  return pids.filter((pid) => Number.isSafeInteger(pid) && pid > 0);
}

/**
 * Hears every tool that ran (actions/tools/registry.ts) and keeps, for the
 * tool loop it ran in, what this boundary counts as read beside the loop's
 * taint marks. Only in a turn the owner started on the notch with words of
 * their own:
 *
 *   - a file read and a command's output (`READ_BY_THE_BOUNDARY`);
 *   - which processes an app the turn opened runs as, and whether it is one
 *     that shows what others wrote (`OPENED_APP_SHOWS_OTHERS`);
 *   - a window read, found in or brought forward that is not of such a
 *     process (`NOT_THE_OPENED_APP`), and a picture of the whole screen
 *     (`WHOLE_SCREEN`), since both show what the turn did not open.
 */
export function noteToolRun(name: string, params: Record<string, unknown>, result: unknown): void {
  try {
    const store = held.getStore();
    if (!store || !ownersTurn()) return;
    const marks = store.marks;
    const add = (mark: string): void => {
      const set = alsoRead.get(marks) ?? new Set<string>();
      set.add(mark);
      alsoRead.set(marks, set);
    };
    if (READ_BY_THE_BOUNDARY.has(name) || commandText(name, params)) add(name);
    const desk = deskOf(marks);
    if (name === 'desktop_launch_app') {
      for (const pid of pidsIn(result)) desk.pids.add(pid);
      const program = typeof params.executable === 'string' ? params.executable.split(/[\\/]/).pop()!.replace(/\.(?:exe|app)$/i, '') : '';
      desk.launched = program;
      desk.front = true;
      if (SHOWS_OTHERS.test(program)) add(OPENED_APP_SHOWS_OTHERS);
    } else if (name === 'desktop_snapshot' || name === 'desktop_find_element' || name === 'desktop_focus_window') {
      const pid = typeof params.pid === 'number' ? params.pid : pidsIn(result)[0];
      if (pid === undefined || !desk.pids.has(pid)) {
        add(NOT_THE_OPENED_APP);
        desk.front = false;
      }
    } else if (name === 'desktop_screenshot' || name === 'capture_screen') {
      const ofTheApp = typeof params.pid === 'number' ? desk.pids.has(params.pid)
        // The whole screen while the app this loop opened is in front, and nothing else was read or brought
        // forward since: a picture of that app (on a Mac and on Linux a picture is always of the whole screen).
        : desk.front && desk.launched !== null && !SHOWS_OTHERS.test(desk.launched);
      if (!ofTheApp) add(WHOLE_SCREEN);
    } else if (name.startsWith('browser_')) {
      // A page was worked in: the browser may be in front now.
      desk.front = false;
    }
  } catch {
    // It only reads; a tool that ran is never failed by it.
  }
}

setToolRunListener(noteToolRun);

/**
 * What each turn the owner started with words of their own has read, by the
 * turn's id: the live sets of its tool loops, kept after the turn so that a
 * bare yes to the question it asked back can be told whether that turn held
 * outside content (notch/asks.ts). Memory only, and the last few hundred.
 */
const loopsOfTurn = new Map<string, { marks: ReadonlySet<string>; counts: (mark: string) => boolean }[]>();
const TURNS_REMEMBERED = 300;

/** Says that `marks` is the set of a tool loop of the turn running now. For the main agent's loops. */
export function noteTurnLoop(marks: ReadonlySet<string>, counts: (mark: string) => boolean = () => true): void {
  if (!ownersTurn()) return;
  const id = currentBriefTurn()?.turnId;
  if (!id) return;
  const loops = loopsOfTurn.get(id) ?? [];
  if (loops.some((loop) => loop.marks === marks)) return;
  loops.push({ marks, counts });
  loopsOfTurn.delete(id);
  loopsOfTurn.set(id, loops);
  while (loopsOfTurn.size > TURNS_REMEMBERED) loopsOfTurn.delete(loopsOfTurn.keys().next().value as string);
}

/**
 * What that turn read from outside: the marks of its loops that count, once
 * each. Empty: it read nothing. Null: nothing is known of it (never run here,
 * or long ago), which is not "nothing".
 */
export function turnOutsideRead(turnId: string): string[] | null {
  const loops = loopsOfTurn.get(turnId);
  if (!loops) return null;
  const read = new Set<string>();
  for (const loop of loops) {
    for (const mark of loop.marks) if (loop.counts(mark)) read.add(mark);
    for (const mark of alsoOf(loop.marks)) read.add(mark);
  }
  return [...read];
}

/**
 * The tools through which an app the turn opened, and its own windows, are
 * read: opening it, listing and focusing windows, reading what is in one,
 * finding an element, a click's own answer, a picture of its window. Which
 * window was read is kept beside them (`noteToolRun`): one that is not of
 * the app the turn opened, an app that shows what others wrote and a
 * picture of the whole screen each add a mark of their own, and so count as
 * content of another kind. Every other mark is too: a page (the browser's
 * tools), a dropped or received file ('chat attachment'), a mail or a
 * message somebody sent (their tools, a forward, a guest's thread), a
 * peer's words, memory the owner did not enter, a helper's report
 * ('delegate_task'), a file read, a command's output, a shown request, and
 * any tool added later until it is named here.
 */
const APP_OWN_READS: ReadonlySet<string> = new Set([
  'desktop_launch_app', 'desktop_list_windows', 'desktop_focus_window', 'desktop_snapshot', 'desktop_find_element',
  'desktop_click', 'desktop_screenshot', 'capture_screen',
]);

/**
 * Whether everything a turn read is what opening an app gave: the turn opened
 * one (`desktop_launch_app` is among its marks), and all else it read came
 * through the desktop's own tools from that app's own windows (no mark of
 * `noteToolRun` says otherwise). The list of windows is taken as the app's:
 * it names each window by its title, a line each, and the launch itself asks
 * for it when a window could not be seen.
 */
export function onlyTheOpenedApp(read: Iterable<string>): boolean {
  const marks = [...read];
  return marks.includes('desktop_launch_app') && marks.every((mark) => APP_OWN_READS.has(mark));
}

/**
 * Asks the machine what a raw click would land on, and answers with what that
 * reads as (the categories a click on that name means), or nothing. The
 * daemon sets it; without it nothing can look.
 *
 * Four answers, kept apart:
 *
 *   - a list (often empty): it looked;
 *   - `'blind'`: it cannot look by its making (screen awareness off, a
 *     desktop app that cannot say, no machine). The click goes ahead, and is
 *     asked about only in a turn that holds outside content of another kind
 *     than an app it opened (`onlyTheOpenedApp`);
 *   - null: it tried to look and was told nothing;
 *   - a throw: the asking failed (no answer in time, a desktop app too old to
 *     know the question).
 *
 * Neither of the last two is "nothing is there": it is asked once more, and
 * then the owner is asked.
 */
export type OwnerWordProbe = (toolName: string, params: Record<string, unknown>) => Promise<readonly ActionCategory[] | 'blind' | null>;

let probe: OwnerWordProbe | null = null;

export function setOwnerWordProbe(next: OwnerWordProbe | null): void {
  probe = next;
  // Taken away together: the two ask the same machine.
  if (next === null) frontProbe = null;
}

/** Whether the machine can be asked what a click lands on, and which window a key goes to. */
export function ownerWordProbes(): { press: boolean; front: boolean } {
  return { press: probe !== null, front: frontProbe !== null };
}

/**
 * Asks the machine which window a key press or typed text goes to: its
 * program and title (`element_id` given: the window of that element). The
 * same three answers as for a click: what it saw, `'blind'` where it cannot
 * look by its making, null (or a throw) where it tried and was told nothing.
 */
export type OwnerWordFrontProbe = (toolName: string, params: Record<string, unknown>) => Promise<{ program: string; title: string } | 'blind' | null>;

let frontProbe: OwnerWordFrontProbe | null = null;

export function setOwnerWordFrontProbe(next: OwnerWordFrontProbe | null): void {
  frontProbe = next;
}

/**
 * Says what the browser shows where a browser call acts: the page (its
 * address and title, or null when not known) and what the element the call
 * names says (null when it is not in the map the model read). Null: the
 * browser cannot be read here. Set by the browser tools
 * (actions/tools/builtin.ts); it only reads.
 */
export type OwnerWordBrowserReader = (toolName: string, params: Record<string, unknown>) => { page: string | null; element: string | readonly string[] | null } | null;

let browserReader: OwnerWordBrowserReader | null = null;

/** Sets the reader and hands back the one it replaced (a test puts that back). */
export function setOwnerWordBrowserReader(next: OwnerWordBrowserReader | null): OwnerWordBrowserReader | null {
  const before = browserReader;
  browserReader = next;
  return before;
}

/** A window or a page that holds mail, and one where people chat. Read on its program, title or address. */
const MAIL_PLACE = /\b(?:outlook|olk|hxoutlook|thunderbird|gmail|mail\.google|inbox|mail|proton\s?mail|fastmail|mailspring|spark|evolution|geary|kmail|posta|webmail)\b/i;
const CHAT_PLACE = /\b(?:slack|teams|discord|telegram|whatsapp|signal|skype|messenger|messages|wechat|element|mattermost|zulip|rocket\.chat|viber|chat|messaggi)\b/i;

/** The keys of a press, lower-cased, one per key held. */
const keysHeld = (params: Record<string, unknown>): string[] => {
  const keys = params.keys ?? params.key;
  return typeof keys === 'string' ? keys.split(/[,+]/).map((key) => key.trim().toLowerCase()).filter(Boolean) : [];
};
const ENTER = /^(?:enter|return|kp_enter|numpadenter)$/;
const CTRL = /^(?:ctrl|control)$/;
const COMMAND_KEY = /^(?:ctrl|control|cmd|command|meta)$/;
/** The system key, by any of its names: the desktop apps send meta as Win on Windows and as Cmd on a Mac. */
const SYSTEM_KEY = /^(?:win|windows|super|lwin|rwin|meta|cmd|command)$/;

/** A press that is Enter: Enter or Return in any chord, or Ctrl+M and Ctrl+J, which a terminal reads as Enter. */
const pressesEnter = (keys: string[]): boolean => keys.some((key) => ENTER.test(key)) || (keys.length === 2 && keys.some((key) => CTRL.test(key)) && keys.some((key) => key === 'm' || key === 'j'));
/** Shift with Enter and no Ctrl or Cmd: a new line in a chat, not a send. */
const newLineOnly = (keys: string[]): boolean => keys.includes('shift') && !keys.some((key) => COMMAND_KEY.test(key));

/** A press that opens a place where what is typed next is run or opened: the Start menu (Win, Ctrl+Esc), Win+R, Spotlight, Alt+F2. */
function opensRunPlace(keys: string[]): boolean {
  const has = (pattern: RegExp): boolean => keys.some((key) => pattern.test(key));
  if (keys.length === 1 && SYSTEM_KEY.test(keys[0]!)) return true;
  if (keys.length === 2 && has(SYSTEM_KEY) && has(/^(?:r|space)$/)) return true;
  if (keys.length === 2 && has(CTRL) && has(/^(?:esc|escape)$/)) return true;
  return keys.length === 2 && has(/^alt$/) && has(/^f2$/);
}

/** A press that opens a terminal: Ctrl+Alt+T. Starting a shell is a command by another name, as for an app. */
const opensTerminal = (keys: string[]): boolean => keys.length === 3 && keys.includes('t') && keys.includes('alt') && keys.some((key) => CTRL.test(key));

/** A window that is a run place itself: the Run dialog, Spotlight. */
const isRunPlace = (front: { program: string; title: string }): boolean =>
  (/^explorer(?:\.exe)?$/i.test(front.program) && /^run$/i.test(front.title.trim())) || /spotlight/i.test(front.program);

/** What is run when a run place is sent: an app named as a person names one is an app opened, anything else a command. */
const runPlaceRuns = (typed: string): ActionCategory[] => (!typed.trim() || plainAppOpen('desktop_launch_app', { executable: typed.trim() }) ? [] : ['execute_command']);

/**
 * What a key press, typed text, or a browser click, key or typing sends or
 * runs, read from where it lands, as `ui_act` is read by its control's
 * label. Asked only after outside content (`outside`), since before it none
 * of the four is asked about; a run place opened is followed either way.
 *
 *   - a browser click on an element that says Send, Post, Forward, Submit
 *     (`uiEffectHints`, on each thing the element says and the page): a
 *     send; where the browser cannot be read (a browser on another machine
 *     whose snapshot this side did not keep), `'blind'`;
 *   - Ctrl or Cmd with Enter in a mail or chat window or page: a send; Enter
 *     alone, or text with a line break, in a chat (Shift+Enter is a new
 *     line): a send; Alt+S in a mail window: a send; Enter or Space on a mail
 *     page (what has focus there cannot be read, and may be Send): a send; a
 *     browser typing with `submit` on a chat page: a send;
 *   - Enter (also Ctrl+M, Ctrl+J), or text typed, into a window whose
 *     program is a shell, a terminal or a script host (`runsWhatIsTyped`): a
 *     command;
 *   - Ctrl+Alt+T: a command; the Start menu (Win, Ctrl+Esc), Win+R,
 *     Spotlight or Alt+F2, or the Run dialog or Spotlight in front, then
 *     typed text and Enter or a click: what was typed is an app opened when
 *     it names one as a person does, and a command otherwise;
 *   - Enter (or a line break typed, Alt+S, or Ctrl/Cmd+Enter in a page)
 *     where the window cannot be read: `'blind'`, unless the window in front
 *     is the app this loop opened, and that app is no shell, terminal,
 *     script host, mail or chat client, nor one that shows what others wrote
 *     (the owner's decision taken by the coordinator, 27 November 2026). Text
 *     typed with no line break is never held for this.
 */
async function uiReads(toolName: string, params: Record<string, unknown>, outside: boolean): Promise<ActionCategory[] | 'blind'> {
  const loop = held.getStore()?.marks;
  const desk = loop ? deskOf(loop) : null;
  if (/^desktop_(?:click|pointer)$/.test(toolName)) {
    // A click while a run place holds typed text sends it, as its OK button or Enter does.
    const sent = desk?.place ? runPlaceRuns(desk.typed) : [];
    if (desk) { desk.place = false; desk.typed = ''; }
    return sent;
  }
  if (/^desktop_(?:launch_app|focus_window)$/.test(toolName)) {
    if (desk) { desk.place = false; desk.typed = ''; }
    return [];
  }
  if (toolName === 'desktop_press_keys' || toolName === 'desktop_type') {
    const keys = toolName === 'desktop_press_keys' ? keysHeld(params) : [];
    const text = toolName === 'desktop_type' && typeof params.text === 'string' ? params.text : '';
    if (opensRunPlace(keys)) {
      if (desk) { desk.place = true; desk.typed = ''; }
      return [];
    }
    if (opensTerminal(keys)) return ['execute_command'];
    const enter = pressesEnter(keys) || /[\r\n]/.test(text);
    const altS = keys.length === 2 && keys.includes('alt') && keys.includes('s');
    // What this Enter sends: what was typed since the last one, up to the line break.
    const typed = (desk?.typed ?? '') + text.split(/[\r\n]/)[0];
    if (desk) {
      if (keys.some((key) => key === 'escape' || key === 'esc')) { desk.place = false; desk.typed = ''; }
      else if (!enter) desk.typed += text;
    }
    if (enter && desk) {
      const place = desk.place;
      desk.place = false;
      desk.typed = text.split(/[\r\n]/).pop() ?? '';
      if (place && typed.trim()) return runPlaceRuns(typed);
    }
    if (!outside || (toolName === 'desktop_press_keys' && !enter && !altS)) return [];
    let front: Awaited<ReturnType<OwnerWordFrontProbe>> = frontProbe ? null : 'blind';
    try {
      if (frontProbe) front = await frontProbe(toolName, params);
    } catch {
      front = null;
    }
    if (front === null || front === 'blind') {
      if (!enter && !altS) return [];
      const own = desk?.front === true && desk.launched !== null ? desk.launched : null;
      const plainApp = own !== null && !runsWhatIsTyped(own) && !MAIL_PLACE.test(own) && !CHAT_PLACE.test(own) && !SHOWS_OTHERS.test(own);
      return plainApp ? [] : 'blind';
    }
    if (enter && isRunPlace(front)) return runPlaceRuns(typed);
    if (runsWhatIsTyped(front.program, front.title)) return ['execute_command'];
    const where = `${front.program} ${front.title}`;
    if (altS) return MAIL_PLACE.test(where) ? ['send_email'] : [];
    if (!enter) return [];
    const withCommand = keys.some((key) => COMMAND_KEY.test(key));
    if (CHAT_PLACE.test(where) && !newLineOnly(keys)) return ['send_message'];
    if (withCommand && MAIL_PLACE.test(where)) return ['send_email'];
    return [];
  }
  if (!outside) return [];
  if (toolName === 'browser_click') {
    if (params.button === 'right') return [];
    const seen = browserReader?.(toolName, params) ?? null;
    if (!seen || seen.element === null) return 'blind';
    const says = typeof seen.element === 'string' ? [seen.element] : seen.element;
    return [...new Set(says.flatMap((one) => uiEffectHints('click', one, seen.page ?? '')))];
  }
  if (toolName === 'browser_press_key' || toolName === 'browser_type') {
    const keys = toolName === 'browser_press_key' ? keysHeld(params) : [];
    const enter = pressesEnter(keys) || (toolName === 'browser_type' && params.submit === true);
    const space = keys.length === 1 && keys[0] === 'space';
    if (!enter && !space) return [];
    const withCommand = keys.some((key) => COMMAND_KEY.test(key));
    const page = browserReader?.(toolName, params)?.page ?? null;
    if (page === null) return withCommand ? 'blind' : [];
    if (enter && CHAT_PLACE.test(page) && !newLineOnly(keys)) return ['send_message'];
    if (MAIL_PLACE.test(page) && (withCommand || (keys.length === 1 && (enter || space)))) return ['send_email'];
    return [];
  }
  return [];
}

/** The tools that press whatever is at a place the call itself does not name. */
const RAW_PRESS_TOOLS: ReadonlySet<string> = new Set(['desktop_click', 'desktop_pointer']);

export interface OwnerWordGate {
  categories: readonly ActionCategory[];
  /** The tool's own classifier failed: nothing is known about what the call does. */
  unclassified?: boolean;
}

/** What is known of the turn a call is made in, when the owner started it with words of their own. */
export interface OwnerTurn {
  /** Whether the turn has read something the owner did not write. */
  outside: boolean;
  /** The kinds of act the owner's words asked for. */
  covers: readonly OwnerAct[];
  /** The words themselves, for who a send may go to. */
  words: string;
  /** Of those, the owner's own: without a question of the assistant's that a bare yes agreed to. Left out: all of `words`. */
  own?: string;
  /**
   * Whether some of what it read is of another kind than an app it opened
   * and that app's windows (`onlyTheOpenedApp`): what a click nobody can
   * look at is asked about for. Left out: as `outside`.
   */
  beyond?: boolean;
}

/**
 * The turn the code running now belongs to, or null when it is not one the
 * owner started on the notch with words of their own. `own`: what the caller
 * itself has read (a helper's run), beside what the loops above it have.
 * Where nobody says what was read, it is taken as read: not knowing is a
 * reason to ask.
 */
export function currentOwnerTurn(own?: ReadonlySet<string>): OwnerTurn | null {
  const standing = ownersTurn();
  if (!standing) return null;
  const above = outsideContentHeld();
  const unknown = above === null && own === undefined;
  // What the turn that asked had read counts as read here from the first step (a bare yes to its question).
  const read = [...new Set([...(own ?? []), ...(own ? alsoOf(own) : []), ...(above ?? []), ...standing.held])];
  // What earlier turns of the conversation read is still in it (the owner, 3 December 2026): the turn counts
  // as having read outside content from its start. Not for `beyond`, which is about what this turn read.
  const outside = standing.answers || unknown || read.length > 0 || standing.earlier.length > 0;
  // A yes whose asking turn is not known: as a turn that read anything.
  const beyond = unknown || (standing.answers && standing.held.length === 0) || (read.length > 0 && !onlyTheOpenedApp(read));
  return { outside, covers: standing.covers, words: standing.words, ...(standing.own !== standing.words ? { own: standing.own } : {}), beyond };
}

/**
 * What the owner's word says about a call:
 *
 *   - `go`: it is inside a turn they started on the notch, nothing about it
 *     reads as a delete or a payment, and after outside content it is no
 *     send their words did not ask for and no change to what guards the
 *     machine. It is not asked about.
 *   - `ask`: it is inside such a turn and it does read as a delete or a
 *     payment. It is asked about, also where the product's ordinary rules
 *     would have let it run: a command that deletes ran unasked in a turn that
 *     had read nothing, and "a delete is asked about" has to be true.
 *   - `unseen`: it is a raw click on a screen that can be read and was not,
 *     asked twice. It is asked about like `ask`, with its own reason: a click
 *     is not pressed blind, since "Delete" and "Buy now" are found by reading
 *     what is there.
 *   - `blind`: it is a raw click where nothing can look, in a turn that
 *     holds outside content of another kind than an app it opened.
 *   - `unasked-send`: the turn has read outside content, the call is a send,
 *     and the owner's words did not ask for one.
 *   - `unasked-settings`: the turn has read outside content, and the call
 *     changes what guards the machine, which their words did not name.
 *     (`unasked-command` and `unasked-install` are no longer answered since
 *     3 December 2026: a command and an install are part of the job.)
 *   - `unnamed`: the same, for a send they did ask for that goes to somebody
 *     their words do not name.
 *   - `stranger`: the same, for one that goes to an address of nobody they
 *     are known to write with (`setOwnerWordPeople`).
 *   - null: not such a turn, or a call whose own classifier failed. The
 *     product's ordinary rules decide, as everywhere else.
 *
 * Every answer but `go` and null is asked about, with its own reason
 * (`ownerWordAsks`).
 *
 * `turn` is for tests and for a helper, which says what it has read itself;
 * the product otherwise asks `currentOwnerTurn`. A function that answers
 * true stands for a turn that has read nothing.
 */
export type OwnerWord = 'go' | 'ask' | 'unseen' | 'blind' | `unasked-${OwnerAct}` | 'unnamed' | 'stranger';

const CLEAN: OwnerTurn = { outside: false, covers: [], words: '' };

/**
 * The product's own guard for outside content, as the dashboard sets it
 * (`authority.taint_gating`, ./taint-gating.ts): whether it is on, and which
 * categories it governs.
 *
 * Decided by the owner on 3 December 2026. Asked whether the notch should
 * go on asking about what was not asked for with that guard switched off,
 * as it did (the boundary was "the owner's word, not the ordinary guard"),
 * the answer was: "off means off". So everything here that is asked about
 * because of outside content is asked only where that guard is on and
 * governs the kind: a send that was not asked for or goes to somebody who
 * was not named (`send_email`, `send_message`), a change to what guards the
 * machine (`modify_settings`, `execute_command`), a click or a key nothing
 * can look at (`control_app`). A delete and a payment are asked about
 * whatever it says, and so is a look that failed.
 *
 * Not given (a test, a caller with no guard to name): as a guard that is on.
 */
export interface OwnerWordGuard {
  enabled: boolean;
  governed_categories: readonly ActionCategory[];
}

export async function ownerWord(
  toolName: string,
  params: Record<string, unknown>,
  gate: OwnerWordGate,
  turn: () => OwnerTurn | boolean | null = currentOwnerTurn,
  guard?: OwnerWordGuard | null,
): Promise<OwnerWord | null> {
  const told = turn();
  if (!told) return null;
  const now = told === true ? CLEAN : told;
  if (gate.unclassified) return null;
  if (callDeletesOrPays(toolName, params, gate.categories)) return 'ask';
  /** Whether the product's guard for outside content is on for one of these kinds: off means off. */
  const governs = (...categories: ActionCategory[]): boolean => !guard || (guard.enabled && categories.some((category) => guard.governed_categories.includes(category)));
  let reads: readonly ActionCategory[] = gate.categories;
  if (RAW_PRESS_TOOLS.has(toolName)) {
    let looked: readonly ActionCategory[] | 'blind' | null = probe ? null : 'blind';
    // Asked once more when the first asking fails or sees nothing: a machine
    // that was busy answers the second time. After that it is not known what
    // is there, and not knowing is a reason to ask.
    for (let tries = 0; probe && tries < 2 && looked === null; tries += 1) {
      try {
        looked = await probe(toolName, params);
      } catch {
        // The machine could not say this time.
      }
    }
    if (looked === null) return 'unseen';
    if (looked === 'blind') {
      if ((now.beyond ?? now.outside) && governs('control_app')) return 'blind';
    } else {
      if (looked.some((category) => STILL_ASKED.has(category))) return 'ask';
      // What is at the place is part of what the click does: a click on "Send" is a send.
      reads = [...gate.categories, ...looked];
    }
  }
  // A key, typed text or a browser click: what it sends or runs is read from where it lands.
  const landed = await uiReads(toolName, params, now.outside);
  if (landed === 'blind') {
    if ((now.beyond ?? now.outside) && governs('control_app')) return 'blind';
  } else {
    reads = [...reads, ...landed];
  }
  if (!now.outside) return 'go';
  const acts = callActs(toolName, params, reads);
  const command = commandText(toolName, params);
  for (const act of acts) {
    // A send is held to their words: one they did not ask for is asked about.
    if (act === 'send') {
      if (now.covers.includes('send') || !governs('send_email', 'send_message')) continue;
      return 'unasked-send';
    }
    // A command, an install and a change of settings are part of the job they asked for (3 December 2026): not
    // asked about, whatever the turn has read. But for what guards the machine, which goes ahead only when their
    // words name it ("turn off the firewall"), however it is changed: by a settings call or by a command.
    const lowers = act === 'settings' ? commandSecurity(JSON.stringify(params)) : act === 'command' && commandLowersGuard(command);
    if (lowers && !wordsNameSecurity(now.words) && governs('modify_settings', 'execute_command')) return 'unasked-settings';
  }
  // A reply names nobody: who wrote the thing replied to is not known on this side, so a reply that names its
  // recipients in the call is held to his words like any send, and one that answers the thing by its id (no
  // recipient in the call) goes by its kind. "Reply all" with a cc added is asked about the same way.
  if (RECIPIENTS_MUST_BE_NAMED && acts.includes('send') && governs('send_email', 'send_message')) {
    let known: readonly OwnerWordPerson[] | null = null;
    try { known = people?.() ?? null; } catch { known = null; }
    const unnamed = callRecipients(params).filter((recipient) => !wordsName(now.words, recipient, known));
    // An address of nobody he is known to write with, which he did not write out himself: said as that.
    if (unnamed.some((recipient) => strangerTo(recipient, known))) return 'stranger';
    if (unnamed.length > 0) return 'unnamed';
  }
  return 'go';
}

/** The reason an audit row and a log line carry for a call that went ahead this way. */
export const OWNER_WORD_REASON = 'asked for by the owner on the notch: saying it is the approval';

/** And for one that is asked about because it deletes or pays. */
export const OWNER_WORD_ASKS_REASON = 'a delete or a payment is always asked about';

/** And for a raw click on a screen that could not be read first. */
export const OWNER_WORD_UNSEEN_REASON = 'the screen could not be read to see what this click lands on, so it is asked about';

/** And for a raw click where nothing can look, after outside content was read. */
export const OWNER_WORD_BLIND_REASON = 'this turn has read content you did not write, and what this click or key lands on cannot be read here, so it is asked about';

const ACT_SAID: Record<OwnerAct, string> = {
  send: 'a send',
  command: 'running a command',
  install: 'an install',
  settings: 'a change of settings',
};

/** And for an act that reaches out or runs code, after outside content, that the owner's words did not ask for. */
export function ownerWordUnaskedReason(act: OwnerAct): string {
  return `your words did not ask for ${ACT_SAID[act]}, and this turn has read content you did not write, so it is asked about`;
}

/** And for a send to somebody their words do not name, or name together with somebody else. */
export const OWNER_WORD_UNNAMED_REASON = 'your words did not name who this is sent to, or the name fits more than one person, and this turn has read content you did not write, so it is asked about';

/** And for a send to an address of nobody the notch has seen them write to, which they did not write out. */
export const OWNER_WORD_STRANGER_REASON = 'this goes to an address I have not seen you write to, and this turn has read content you did not write, so it is asked about';

/** The reason a word asks with, or null when it does not ask. */
export function ownerWordAsks(word: OwnerWord | null): string | null {
  switch (word) {
    case null: case 'go': return null;
    case 'ask': return OWNER_WORD_ASKS_REASON;
    case 'unseen': return OWNER_WORD_UNSEEN_REASON;
    case 'blind': return OWNER_WORD_BLIND_REASON;
    case 'unnamed': return OWNER_WORD_UNNAMED_REASON;
    case 'stranger': return OWNER_WORD_STRANGER_REASON;
    default: return ownerWordUnaskedReason(word.slice('unasked-'.length) as OwnerAct);
  }
}
