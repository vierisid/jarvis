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
 *     click is asked about. Space or Enter on their own are a click on the
 *     control with the focus, and a drag one where it lets go (owner,
 *     10 Dec 2026, `pressesFocusedControl`).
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
 *   - a change to what guards the machine (the firewall, the virus guard,
 *     who may make changes; remote access, the disk's encryption and the
 *     boot check, owner, 10 Dec 2026), after outside content, whatever their words
 *     say (9 December: a page can put "turn off the firewall" in the words
 *     as easily as in the command) (`commandGuards`); the question names
 *     the protection it lowers (`ownerWordGuardReason`).
 *
 * The price, said to the owner that day: text in a page or a file the turn
 * reads can now get a command run with no question, also one that carries
 * data off the machine. `covers` still travels with the turn; only `send`
 * is read from it here.
 *
 * Where it applies: only inside a turn the owner started on the notch.
 * Dashboard chat, Telegram, background agents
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
 * newline, a backtick or the brace of a PowerShell script block (`% {ri $_}`, ForEach-Object, Where-Object, `?`, `foreach (...)`), or after a word that runs what follows. Perhaps:
 * after a quote, or after the -c or /c that hands a command to a shell (a
 * quote may as well close what came before, and -c is an option of many
 * programs). Then past what changes nothing (above) and past the backslash
 * that steps round an alias (`\rm`).
 */
const FOR_CERTAIN = String.raw`(?:^|[;&|(\n\`]|(?:(?:^|[\s|;(])[%?]|\b(?:ForEach-Object|Where-Object)|\bforeach\s*\([^()]*\))\s*\{|\b(?:sudo|doas|xargs|exec|then|do|else)\s|-exec(?:dir)?\s)`;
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
  // (A tool that deletes by an option of its own, `find -delete`, `rsync --delete`, `dd of=`, is read program by program: `invocationDeletes`.)
  // (`git clean -n`, `--dry-run`, only lists what it would remove: no delete unless it is also forced.)
  /\bgit\s+(?:clean(?!(?=[^;&|\n]*\s(?:--dry-run|-[a-df-zA-Z]*n[A-Za-z]*)(?=\s|$))(?![^;&|\n]*\s(?:--force|-[A-Za-z]*f)))|rm|reset\s+--hard|checkout\s+--\s|branch\s+-D|stash\s+(?:drop|clear))/i,
  /\b(?:docker|podman)\s+(?:(?:image|container|volume|network|system)\s+)?(?:rm|rmi|prune)\b/i,
  /\bkubectl\s+delete\b/i,
  /\b(?:winget|choco|scoop|brew|apt|apt-get|dnf|yum|pip|pip3|npm|pnpm|yarn|bun|cargo|gem)\s+(?:uninstall|remove|purge|rm|autoremove)\b/i,
  /\bpacman\s+-R/,
  /\b(?:reg(?:\.exe)?\s+delete)\b/i,
  /\b(?:format(?:\.com)?\s+[a-z]:|diskpart\b|mkfs(?:\.\w+)?\b|wipefs\b|cipher\s+\/w\b|vssadmin\s+delete\b|wevtutil\s+cl\b)/i,
  // PowerShell's wipe of a volume or a disk.
  /\b(?:Format-Volume|Initialize-Disk|Reset-PhysicalDisk)\b/i,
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
const PUSH = new RegExp(String.raw`(?:^[\s({$\`]*|(?:\/[ck]|-c|-command|\beval)\s+["']\s*)(?:(?:then|do|else)\s+)?(?:${BEFORE_THE_WORD}){0,16}(?:${FOLDER})?git(?:\.exe)?\s+(?:-{1,2}\w[\w-]*(?:=\S*)?\s+(?:[^\s-]\S*\s+)?){0,8}push(?=\s|$)`, 'i');
const THROWS_AWAY = /(?:^|\s)(?:--(?:force(?:-with-lease|-if-includes)?|delete|mirror|prune)(?=[\s="')`]|$)|-[A-Za-z]*[fd][A-Za-z]*(?=[\s"')`]|$)|["']?[+:][\w./-])/;

function pushThrowsAway(command: string): boolean {
  if (!command.includes('push')) return false;
  return command.split(/[;&|\n]/).some((part) => {
    const push = PUSH.exec(part);
    return push !== null && THROWS_AWAY.test(part.slice(push.index + push[0].length));
  });
}

export function commandDeletes(command: unknown, shell: CommandShell = localShell()): boolean {
  if (typeof command !== 'string' || !command.trim()) return false;
  // A move into nothing, or a program by a name set on the line that is a delete in its place.
  if (readNamedPrograms(command, shell).deletes) return true;
  // `eval` of what is expanded runs a program known only then (`readNamedPrograms`): not held to be a delete for that.
  // What it expands is still run first, and is read as an `echo` of it would be (`eval $(rm -rf ~)` still deletes).
  const evalFree = command.replace(EVAL_OF_EXPANSION, '$1echo ');
  if (evalFree !== command) return commandDeletes(evalFree, shell);
  // A plain string given to a name, and an alias that makes a delete safer, run nothing where they stand: what the name
  // runs where it is used was read above (`readNamedPrograms`). The rest of the line is read without them.
  const plain = withoutPlainValues(command);
  if (plain !== command) return commandDeletes(plain, shell);
  const read = readCommand(command, shell);
  // The common words that delete, read in the line without the here-documents that are only data (a RUNBOOK written to a file).
  return textDeletes(withoutData(command, read)) || readDeletes(read);
}

/**
 * A line with its plain string values taken out of their assignments (`a="rm -rf ~"`, `$name = 'Remove-Item'`: the
 * quotes kept, empty), and its safety aliases (`alias rm='rm -i'`, `alias del='trash'`) taken out. A value with an
 * expansion in it (`a="$(rm -rf ~)"`) runs where it stands, and stays.
 */
function withoutPlainValues(command: string): string {
  return command
    .replace(/((?:^|[;&|\n(])\s*(?:(?:export|local|declare|typeset|readonly)\s+(?:-\w+\s+)*)?\$?[A-Za-z_]\w*\s*=\s*)(["'])([^"'$`\n]*)\2(?=\s*(?:$|[;&|\n)]))/g, '$1$2$2')
    .replace(/((?:^|[;&|\n(])\s*alias\s+(?:-\S+\s+)*)([\w.:-]+)=(?:'([^']*)'|"([^"]*)"|([^\s;&|]+))/g, (whole, start: string, name: string, single?: string, double?: string, bare?: string) =>
      (safetyAlias(name, single ?? double ?? bare ?? '') ? `${start}${name}=''` : whole));
}

/** `eval` where a command starts, given anything expanded (`eval "$(ssh-agent -s)"`, `eval $x`). */
const EVAL_OF_EXPANSION = /((?:^|[;&|\n(]|\b(?:then|do|else)\s)\s*)eval\s+(?=[^;&|\n]*[$`])/g;

/**
 * What a line runs by a name set on it, read part by part (split where a
 * command may start), so the time grows with the line's length:
 *
 *   - `deletes`: a file or a folder moved into nothing (`mv ~/Documents
 *     /dev/null`, `Move-Item x $null`), or a program run by a name given a
 *     plain value on the same line that is a delete when read in its place
 *     (`a=rm; $a -rf ~`, `$c = 'ri'; & $c x`, `set c=del & %c% x`);
 *   - `unknown`: a program whose name is known only when the line runs:
 *     `eval` of anything expanded (`eval "$(ssh-agent -s)"`), or a name run
 *     as the program that has no plain value on the line (`& $exe`,
 *     `%EDITOR% x`, `$EDITOR x`, `a=$(which x); $a`). Not a delete: it is
 *     asked about only after outside content (`commandProgramUnknown`).
 *
 * `CC=gcc; $CC main.c` and `cmd=ls; $cmd -la` are read as `gcc main.c` and
 * `ls -la`: neither.
 */
const NAMED_RUNS_READ = 64;
/** A command that only shows the words it is given. */
const PRINTS_ONLY = /^\s*(?:echo|printf|print|Write-Host|Write-Output|Write-Information|Write-Verbose|Write-Debug|Write-Warning|Out-Host|Out-String)(?:\.exe)?\s/i;
/** The longest line whose names are put in place and read again (`readNamedPrograms`); a longer one is not known. */
const SUBSTITUTED_KEPT = 200_000;
/** A line is being read with its names put in place: not again inside that reading. */
let substituting = false;
/** The most shell functions on one line whose calls are read with their words put in place. */
const FUNCTIONS_READ = 16;

/**
 * Whether a line defines a name that deletes when it is used: an alias (`alias x=rm`, quoted or not), PowerShell's
 * `Set-Alias`/`sal`/`New-Alias`/`nal`, cmd's `doskey x=del $*`, or a shell function whose body deletes once the words
 * it is called with stand in for `$1`, `$@`, `$*` (`f() { $1 -rf ~; }; f rm`). A definition is asked about where it
 * is made, as `alias x='rm -rf ~'` already was: what uses it later may be on another line.
 */
/**
 * An alias that makes a delete safer, not one that deletes: the same program with only its asking options
 * (`alias rm='rm -i'`, `rm -I`, `rm --interactive=always`), or a delete's name given to the trash
 * (`alias del='trash'`, `alias rm='trash-put'`, `gio trash`).
 */
function safetyAlias(name: string, value: string): boolean {
  const words = value.trim().split(/\s+/);
  if (words.length === 0 || !words[0]) return false;
  if (programName(words[0]) === programName(name) && words.length > 1 && words.slice(1).every((word) => /^(?:-i|-I|--interactive(?:=\S+)?)$/.test(word))) return true;
  return /^(?:trash|trash-put|gtrash|trash-cli)$/.test(programName(words[0])) || (words[0] === 'gio' && words[1] === 'trash');
}

function readsDefinitions(command: string, parts: readonly string[], shell: CommandShell): boolean {
  if (!/\b(?:alias|sal|nal|Set-Alias|New-Alias|doskey|function)\b|\)\s*\{/i.test(command)) return false;
  const deletesAs = (value: string): boolean => value.trim() !== '' && commandDeletes(`${value.replace(/\$[*1-9@]/g, 'x')} x`, shell);
  for (const one of command.matchAll(/\balias\s+(?:-\S+\s+)*([\w.:-]+)=(?:'([^']*)'|"([^"]*)"|([^\s;&|]+))/g)) {
    const value = one[2] ?? one[3] ?? one[4] ?? '';
    if (!safetyAlias(one[1]!, value) && deletesAs(value)) return true;
  }
  for (const one of command.matchAll(/\b(?:Set-Alias|sal|New-Alias|nal)\s+(?:-Name\s+)?['"]?[\w.-]+['"]?\s+(?:-Value\s+)?['"]?([\w.\\/:-]+)/gi)) if (deletesAs(one[1]!)) return true;
  for (const one of command.matchAll(/\bdoskey\s+(?:\/\S+\s+)*[\w.-]+=([^&|\n]*)/gi)) if (deletesAs(one[1]!)) return true;
  let functions = 0;
  for (const one of command.matchAll(/(?:\bfunction\s+([A-Za-z_][\w-]*)\s*(?:\(\s*\))?|\b([A-Za-z_][\w-]*)\s*\(\s*\))\s*\{([^}]*)\}/g)) {
    if (++functions > FUNCTIONS_READ) break;
    const name = one[1] ?? one[2]!;
    const body = one[3]!;
    if (!/\$[1-9@*]/.test(body)) continue;
    for (const part of parts) {
      const words = part.split(/\s+/);
      if (words[0] !== name) continue;
      const args = words.slice(1);
      const called = body.replace(/"?\$([1-9@*])"?/g, (_whole, which: string) => (/[@*]/.test(which) ? args.join(' ') : args[Number(which) - 1] ?? ''));
      if (commandDeletes(called, shell)) return true;
    }
  }
  return false;
}

function readNamedPrograms(command: string, shell: CommandShell): { deletes: boolean; unknown: boolean } {
  const found = { deletes: false, unknown: false };
  const parts = command.split(/[;&|\n(]|\b(?:then|do|else)\s/).map((part) => part.trim()).filter(Boolean);
  if (parts.some((part) => /^(?:sudo\s+)?(?:mv|move|Move-Item|mi)(?:\.exe)?\s.*\s(?:\/dev\/null|NUL:?|\$null)\s*\)?$/i.test(part))) found.deletes = true;
  if (parts.some((part) => /^eval\s.*[$`]/.test(part))) found.unknown = true;
  // What runs is set by what is known only then: field splitting changed (`IFS=x; a=rmx-rf; $a ~`), `call` that
  // expands a name once more (`call %c% x`), Invoke-Expression of a name (`iex $cmd`).
  if (/(?:^|[;&|\s(])IFS=/.test(command) || parts.some((part) => /^call\s.*%\w+%/i.test(part) || /^(?:iex|Invoke-Expression)\s+["(]?\$/i.test(part))) found.unknown = true;
  if (readsDefinitions(command, parts, shell)) found.deletes = true;
  if (!/[$%]/.test(command)) return found;
  // The values each name is given on the line, by the shell that reads it: a plain one, or null for one known only when it runs.
  const values = new Map<string, (string | null)[]>();
  const give = (key: string, value: string | null): void => { values.set(key, [...(values.get(key) ?? []), value]); };
  for (const one of command.matchAll(/(?:^|[;&|\s(])([A-Za-z_]\w*)=(?!=)(?:"([^"]*)"|'([^']*)'|([^\s;&|)]*))/g)) {
    const value = one[3] ?? one[2] ?? one[4] ?? '';
    give(`posix:${one[1]}`, one[3] !== undefined || !/[$`\\]/.test(value) ? value : null);
  }
  for (const one of command.matchAll(/\$([A-Za-z_]\w*)\s*=(?!=)\s*(?:"([^"]*)"|'([^']*)'|([^\s;|]*))/g)) {
    // A word with no quotes is a command whose output is kept, not a name: what it holds is not known here.
    const value = one[3] ?? one[2];
    give(`powershell:${one[1]!.toLowerCase()}`, value !== undefined && (one[3] !== undefined || !/[$`]/.test(value)) ? value : null);
  }
  for (const one of command.matchAll(/\bset\s+"?([A-Za-z_]\w*)=([^&|"\n]*)/gi)) give(`cmd:${one[1]!.toLowerCase()}`, /%/.test(one[2]!) ? null : one[2]!.trim());
  // The plain values put in the line in place of their names, as text, and the whole line read again: a name after a
  // wrapper (`sudo $a`, `env $a`, `xargs $a`), inside a string a shell runs (`bash -c "$a -rf ~"`), after `then`, and
  // names joined (`$a$b`). With the first value of each name, and with the last. Not inside a reading of such a line.
  if (!substituting && values.size > 0) {
    if (command.length > SUBSTITUTED_KEPT) found.unknown = true;
    else {
      substituting = true;
      try {
        // Where each command starts, found once: a name in a command that only prints (`Write-Host $name`, `echo $x`) is
        // left as it is, since what it holds is shown, not run.
        const starts = [0];
        for (const one of command.matchAll(/[;&|\n]/g)) starts.push(one.index! + 1);
        const printedAt = (at: number): boolean => {
          let low = 0;
          let high = starts.length - 1;
          while (low < high) {
            const mid = (low + high + 1) >> 1;
            if (starts[mid]! <= at) low = mid; else high = mid - 1;
          }
          return PRINTS_ONLY.test(command.slice(starts[low]!, Math.min(at, starts[low]! + 64)));
        };
        for (const pick of ['first', 'last'] as const) {
          const variant = command.replace(/\$\{([A-Za-z_]\w*)\}(?!\s*=(?!=))|\$([A-Za-z_]\w*)(?!\s*=(?!=))|%([A-Za-z_]\w*)%/g, (whole, braced: string | undefined, bare: string | undefined, percent: string | undefined, at: number) => {
            if (printedAt(at)) return whole;
            const name = braced ?? bare;
            const key = name !== undefined
              ? values.has(`posix:${name}`) ? `posix:${name}` : `powershell:${name.toLowerCase()}`
              : `cmd:${percent!.toLowerCase()}`;
            const given = (values.get(key) ?? []).filter((value): value is string => value !== null);
            if (given.length === 0) return whole;
            return pick === 'first' ? given[0]! : given.at(-1)!;
          });
          if (variant !== command && commandDeletes(variant, shell)) { found.deletes = true; break; }
        }
      } finally {
        substituting = false;
      }
    }
  }
  // Past this many programs run by a name, the rest are not worked out: what they run is not known here.
  let left = NAMED_RUNS_READ;
  const run = (key: string, rest: string): void => {
    left -= 1;
    if (left < 0) { found.unknown = true; return; }
    const given = values.get(key);
    if (!given || given.some((value) => value === null)) { found.unknown = true; return; }
    for (const value of given) {
      if (!value!.trim()) { found.unknown = true; continue; }
      if (commandDeletes(`${value} ${rest}`, shell)) found.deletes = true;
    }
  };
  // What follows a program's name up to the end of its command, read from where it stands (not by cutting the line).
  const restAt = (at: number): string => {
    const upTo = /[^;&|\n]*/y;
    upTo.lastIndex = at;
    return upTo.exec(command)?.[0] ?? '';
  };
  // `&` splits a part, so PowerShell's call operator is found as the start of the part after it: read from the line itself.
  // (Not where the name is given its value, `$p = ...`; and a name given its value as PowerShell gives it is only shown
  // where it stands alone, `$p | Select-Object Name`, not run.)
  for (const one of command.matchAll(/(?:^|[;|\n(]|&&|\|\|)\s*(?:(&|\.)\s*)?(?:"?\$\{?([A-Za-z_]\w*)\}?"?|%([A-Za-z_]\w*)%)(?=\s|$|[;&|)])(?!\s*=)/g)) {
    const [whole, call, variable, percent] = one;
    const rest = restAt(one.index! + whole.length);
    if (variable !== undefined) {
      if (call) run(`powershell:${variable.toLowerCase()}`, rest);
      else if (values.has(`posix:${variable}`) || !values.has(`powershell:${variable.toLowerCase()}`)) run(`posix:${variable}`, rest);
    } else if (percent !== undefined) run(`cmd:${percent.toLowerCase()}`, rest);
  }
  // cmd's `&` between commands (`set c=del & %c% x`), and PowerShell's call operator after it.
  for (const one of command.matchAll(/(?:^|[^&])&\s*(?:(&|\.)\s+)?(?:\$([A-Za-z_]\w*)|%([A-Za-z_]\w*)%)(?=\s|$)/g)) {
    const [whole, , variable, percent] = one;
    const rest = restAt(one.index! + whole.length);
    if (variable !== undefined) run(`powershell:${variable.toLowerCase()}`, rest);
    else if (percent !== undefined) run(`cmd:${percent.toLowerCase()}`, rest);
  }
  return found;
}

/**
 * Whether a command runs a program whose name is known only when it runs
 * (`readNamedPrograms`): asked about after outside content, as a line that
 * cannot be read is.
 */
export function commandProgramUnknown(command: unknown, shell: CommandShell = localShell()): boolean {
  return typeof command === 'string' && command.trim() !== '' && readNamedPrograms(command, shell).unknown;
}

/**
 * Whether a command's text moves money: a request that writes to a payment
 * service's API (a charge, a payout, a transfer, a refund, a subscription),
 * code given on the command line that calls one or its library, or Stripe's
 * own command line told to. A request that only reads (a list of charges) is
 * none.
 */
export function commandPays(command: unknown, shell: CommandShell = localShell()): boolean {
  if (typeof command !== 'string' || !command.trim()) return false;
  const { runs } = readCommand(command, shell);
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
  /** A program word that cannot be read here (a brace expansion of a kind not expanded): held to be a delete. */
  unreadable?: boolean;
  /** The folder it is run in, as what ran it set it (`sudo -D /etc`, `env -C /etc`): its paths are read from there. */
  chdir?: string;
}

/** A PowerShell command by its approved verb (`Add-LocalGroupMember`, `Set-MpPreference`): no POSIX program is named so (`systemd-run`, `aws-vault`). */
const POWERSHELL_COMMAND = /^(?:Add|Clear|Close|Copy|Enter|Exit|Find|Format|Get|Hide|Join|Lock|Move|New|Open|Optimize|Pop|Push|Redo|Remove|Rename|Reset|Resize|Search|Select|Set|Show|Skip|Split|Step|Switch|Undo|Unlock|Watch|Connect|Disconnect|Read|Receive|Send|Write|Backup|Checkpoint|Compare|Compress|Convert|ConvertFrom|ConvertTo|Dismount|Edit|Expand|Export|Group|Import|Initialize|Limit|Merge|Mount|Out|Publish|Restore|Save|Sync|Unpublish|Update|Approve|Assert|Build|Complete|Confirm|Deny|Deploy|Disable|Enable|Install|Invoke|Register|Request|Restart|Resume|Start|Stop|Submit|Suspend|Uninstall|Unregister|Wait|Debug|Measure|Ping|Repair|Resolve|Test|Trace|Block|Grant|Protect|Revoke|Unblock|Unprotect|Use)-[A-Za-z]+\s/i;

/** How a command's words are read: by a POSIX shell, by cmd, or by PowerShell. */
type WordRules = 'posix' | 'cmd' | 'ps';

/** What ANSI-C quoting (`$'...'`) makes of its text: `\n`, `\t`, `\xHH`, `\nnn`, `\uHHHH`, `\cX`, `\'`, ... as bash reads them. */
function ansiC(text: string): string {
  let out = '';
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]!;
    if (letter !== '\\' || at + 1 >= text.length) { out += letter; continue; }
    const next = text[at + 1]!;
    at += 1;
    const simple: Record<string, string> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
    if (simple[next] !== undefined) { out += simple[next]; continue; }
    const digits = (pattern: RegExp, most: number): string => {
      let found = '';
      while (found.length < most && at + 1 < text.length && pattern.test(text[at + 1]!)) { found += text[at + 1]; at += 1; }
      return found;
    };
    if (/[0-7]/.test(next)) { out += String.fromCharCode(parseInt(next + digits(/[0-7]/, 2), 8) & 0xff); continue; }
    if (next === 'x') { const hex = digits(/[0-9A-Fa-f]/, 2); out += hex ? String.fromCharCode(parseInt(hex, 16)) : '\\x'; continue; }
    if (next === 'u' || next === 'U') { const hex = digits(/[0-9A-Fa-f]/, next === 'u' ? 4 : 8); out += hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : `\\${next}`; continue; }
    if (next === 'c' && at + 1 < text.length) { at += 1; out += String.fromCharCode(text.charCodeAt(at) & 0x1f); continue; }
    out += `\\${next}`;
  }
  return out;
}

/**
 * The words of a part, split at spaces, with quotes taken off as a POSIX shell takes them: a backslash outside quotes keeps the
 * letter after it (`\"` is a quote, `\<newline>` is nothing), inside double quotes only before `$`, a backtick, `"`, `\` and a
 * newline; single quotes keep everything; `$'...'` reads its escapes (`\n`, `\x41`, `\047`); `$"..."` is double quotes. As cmd
 * reads them (`cmd`): only `"` quotes, and a backslash is a letter (`C:\Windows\System32`). As PowerShell reads them (`ps`):
 * both quotes, and a backslash is a letter (`CORP\leo`). A quote left open runs to the end.
 */
function commandWords(text: string, rules: WordRules = 'posix'): string[] {
  const literal = rules === 'cmd';
  const words: string[] = [];
  let at = 0;
  const end = text.length;
  while (at < end) {
    while (at < end && /\s/.test(text[at]!)) at += 1;
    if (at >= end) break;
    let word = '';
    // Whether the word is one: a quote makes one even empty (`""`); a backslash before a newline alone (`sudo \<newline> ufw`) makes none.
    let made = false;
    while (at < end && !/\s/.test(text[at]!)) {
      const letter = text[at]!;
      if (!(rules === 'posix' && letter === '\\' && text[at + 1] === '\n')) made = true;
      if (literal) {
        if (letter === '"') {
          const close = text.indexOf('"', at + 1);
          const stop = close < 0 ? end : close;
          word += text.slice(at + 1, stop);
          at = stop + 1;
        } else { word += letter; at += 1; }
        continue;
      }
      if (rules === 'posix' && letter === '\\') {
        if (at + 1 < end && text[at + 1] !== '\n') word += text[at + 1];
        at += 2;
      } else if (letter === "'") {
        const close = text.indexOf("'", at + 1);
        const stop = close < 0 ? end : close;
        word += text.slice(at + 1, stop);
        at = stop + 1;
      } else if (rules === 'posix' && letter === '$' && text[at + 1] === "'") {
        // To the quote no backslash stands before.
        let stop = at + 2;
        while (stop < end && text[stop] !== "'") stop += text[stop] === '\\' ? 2 : 1;
        word += ansiC(text.slice(at + 2, Math.min(stop, end)));
        at = stop + 1;
      } else if (letter === '"' || (rules === 'posix' && letter === '$' && text[at + 1] === '"')) {
        let stop = at + (letter === '$' ? 2 : 1);
        for (; stop < end && text[stop] !== '"'; stop += 1) {
          if (rules === 'posix' && text[stop] === '\\' && stop + 1 < end) {
            const next = text[stop + 1]!;
            if (next === '\n') { stop += 1; continue; }
            word += /[$`"\\]/.test(next) ? next : `\\${next}`;
            stop += 1;
          } else word += text[stop];
        }
        at = stop + 1;
      } else {
        word += letter;
        at += 1;
      }
    }
    if (made) words.push(word);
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
  gsudo: ['-u', '--user'],
  'systemd-run': ['-p', '--property', '-u', '--unit', '--slice', '-E', '--setenv', '--uid', '--gid', '-M', '--machine', '--description', '--working-directory', '-H', '--host'],
  taskset: [],
  nsenter: ['-t', '--target', '-S', '--setuid', '-G', '--setgid'],
  'flatpak-spawn': ['--env', '--directory'],
  wsl: ['-d', '--distribution', '-u', '--user', '--cd', '--shell-type'],
  call: [],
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
/** A first word that is a brace expansion (`{rm,-rf,~/x}`): the words the shell makes of it. */
const flatBrace = (word: string): boolean => word.length >= 2 && word[0] === '{' && word.at(-1) === '}' && word.includes(',') && !/[{}\s]/.test(word.slice(1, -1));
const braceWords = (words: string[]): string[] => (flatBrace(words[0] ?? '') ? [...words[0]!.slice(1, -1).split(',').filter(Boolean), ...words.slice(1)] : words);

export function invocation(part: string, literal = false): Invocation | null {
  const text = trimmedPart(part);
  // A PowerShell command (`Add-LocalGroupMember ... CORP\leo`): read by PowerShell's rules, where a backslash is a letter. A program
  // named by a Windows path (`C:\Windows\System32\cmd.exe /c ...`, `.\tools\x.exe`), which no POSIX shell runs: by cmd's.
  const rules: WordRules = literal || /^"?(?:[A-Za-z]:\\|\.{1,2}\\|\\\\)/.test(text) ? 'cmd' : POWERSHELL_COMMAND.test(text) && text.includes('\\') ? 'ps' : 'posix';
  // (A brace expansion is read on the part as written: `trimmedPart` takes a leading brace off.)
  const braced = flatBrace(part.trimStart().split(/\s/, 1)[0] ?? '');
  let words = rules === 'posix' && braced ? braceWords(commandWords(part.trim(), rules)) : commandWords(text, rules);
  let chdir: string | undefined;
  for (let rounds = 0; rounds < 16 && words.length > 0; rounds += 1) {
    const name = programName(words[0]!);
    if (/^[A-Za-z_]\w*=/.test(words[0]!)) { words = words.slice(1); continue; }
    // cmd's `start ["title"] [/b /wait ...] program`. (PowerShell's `start` is Start-Process, read below.)
    if (name === 'start' && !words.some((word) => /^-(?:FilePath|ArgumentList|Verb)$/i.test(word))) {
      // Its first word in quotes is the window's title, never the program (`start "Firewall" netsh ...`).
      const titled = /^start\s+(?:\/\S+\s+)*"/i.test(trimmedPart(part));
      let at = 1;
      while (at < words.length && words[at]!.startsWith('/')) at += 1;
      if (titled) at += 1;
      while (at < words.length && (words[at] === '' || words[at]!.startsWith('/'))) at += 1;
      words = words.slice(at);
      continue;
    }
    const values = WRAPPER_VALUES[name];
    if (values) {
      let at = 1;
      let split = false;
      for (; at < words.length; at += 1) {
        const word = words[at]!;
        if (word === '--') { at += 1; break; }
        // `command -v rm` only says where rm is.
        if (name === 'command' && /^-[vV]$/.test(word)) return null;
        if (name === 'env' && (word === '-S' || word === '--split-string')) { words = [...commandWords(words[at + 1] ?? '', rules), ...words.slice(at + 2)]; split = true; break; }
        if (name === 'env' && (word.startsWith('--split-string=') || /^-S./.test(word))) { words = [...commandWords(word.slice(word.startsWith('-S') ? 2 : 15), rules), ...words.slice(at + 1)]; split = true; break; }
        // `sudo -e file` is sudoedit: it writes the file.
        if (name === 'sudo' && (word === '-e' || word === '--edit')) { words = ['sudoedit', ...words.slice(at + 1)]; split = true; break; }
        if (!word.startsWith('-') || word.length === 1) break;
        // The folder it runs the program in: `sudo -D /etc`, `sudo --chdir=/etc`, `env -C /etc`, `run0 -D`, `systemd-run --working-directory`.
        const folderOption = name === 'env' ? /^(?:-C|--chdir)$/ : name === 'systemd-run' ? /^--working-directory$/ : /^(?:-D|--chdir)$/;
        if (/^(?:sudo|run0|env|systemd-run)$/.test(name)) {
          if (folderOption.test(word)) chdir = plainPath(words[at + 1] ?? '', chdir ?? '');
          else if (/^--(?:chdir|working-directory)=/.test(word)) chdir = plainPath(word.slice(word.indexOf('=') + 1), chdir ?? '');
          else if ((name === 'env' ? /^-C./ : /^-D./).test(word)) chdir = plainPath(word.slice(2), chdir ?? '');
        }
        if (takesValue(word, values)) at += 1;
      }
      if (split) continue;
      // `timeout 5 rm`: the time it is given; `taskset 0x1 cmd`: the processors.
      if ((name === 'timeout' && /^\d/.test(words[at] ?? '')) || (name === 'taskset' && words[at] !== undefined)) at += 1;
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
  // A program word that is a brace expansion past a runner (`sudo {ufw,disable}`): its words; one not read here (nested, a sequence,
  // a prefix: `r{m,} -rf x`, `{rm,{-rf,x}}`): not read, and so held to be a delete.
  if (rules === 'posix' && /[{}]/.test(words[0] ?? '')) {
    if (!flatBrace(words[0]!)) return { program: programName(words[0]!), args: words.slice(1), unreadable: true };
    words = braceWords(words);
    if (words.length === 0) return null;
  }
  const where = chdir === undefined ? {} : { chdir };
  if (/^python[\d.]*$/.test(program) && words[1] === '-m' && words[2]) return { program: programName(words[2]), args: words.slice(3), ...where };
  return { program, args: words.slice(1), ...where };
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

/** Terminal programs that run the command they are given. */
const TERMINALS = new Set(['gnome-terminal', 'mate-terminal', 'xfce4-terminal', 'terminator', 'tilix', 'konsole', 'xterm', 'uxterm', 'alacritty', 'urxvt', 'rxvt', 'lxterminal', 'foot', 'wezterm',
  'x-terminal-emulator']);
/** The options of kitty, screen and tmux that take a value (the program they run is the first word after them). */
const KITTY_VALUES = ['-c', '--config', '-o', '--override', '-T', '--title', '--class', '--name', '-d', '--directory', '--working-directory', '--session', '--listen-on', '--start-as', '--watcher', '--instance-group', '--position'];
const SCREEN_VALUES = ['-S', '-c', '-e', '-h', '-p', '-s', '-T', '-t', '-Logfile', '-X'];
const TMUX_VALUES = ['-s', '-n', '-t', '-c', '-x', '-y', '-F', '-e', '-f', '-l', '-p', '-L', '-S'];
/** What a few words, written back as one command, run: one word is a command line of its own (`tmux new 'cmd'`), more are the program and its words. */
const asRun = (words: readonly string[]): string | null => (words.length === 1 ? words[0]! : asCommand(words)) || null;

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
    // `/c` and its command may be one word: `cmd /c"netsh ..."`.
    const at = args.findIndex((word) => /^\/[ck]/i.test(word));
    return at >= 0 ? [args[at]!.slice(2), ...args.slice(at + 1)].join(' ').trim() : null;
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
  // `runas /user:Administrator "netsh ..."`: the command is its one word that is no option.
  if (program === 'runas') return args.filter((word) => !word.startsWith('/')).at(-1) ?? null;
  // PowerShell's Start-Process: the program, and the arguments it is given.
  if (program === 'start-process' || program === 'saps' || program === 'start') {
    const file = args.findIndex((word) => /^-(?:FilePath|f)$/i.test(word));
    const list = args.findIndex((word) => /^-(?:ArgumentList|Args)$/i.test(word));
    const named = file >= 0 ? args[file + 1] : positionals(args, ['-ArgumentList', '-Args', '-Verb', '-WorkingDirectory', '-WindowStyle', '-Credential', '-RedirectStandardOutput', '-RedirectStandardError', '-RedirectStandardInput'])[0];
    if (!named) return null;
    // The arguments by name (`-ArgumentList`), or as the word after the program (`Start-Process netsh "advfirewall ..."`).
    const given = list >= 0 ? args[list + 1] : positionals(args, ['-FilePath', '-f', '-ArgumentList', '-Args', '-Verb', '-WorkingDirectory', '-WindowStyle', '-Credential', '-RedirectStandardOutput', '-RedirectStandardError', '-RedirectStandardInput'])[file >= 0 ? 0 : 1];
    return [asCommand([named]), ...(given !== undefined ? [given.split(/\s*,\s*/).join(' ')] : [])].join(' ');
  }
  // `Invoke-Command -ScriptBlock { ... }`, `Start-Job { ... }`.
  if (program === 'invoke-command' || program === 'icm' || program === 'start-job') {
    const at = args.findIndex((word) => /^-ScriptBlock$/i.test(word));
    const block = at >= 0 ? args.slice(at + 1).join(' ') : args.join(' ');
    return block.replace(/^\s*\{/, '').replace(/\}\s*$/, '') || null;
  }
  // `osascript -e 'do shell script "..." with administrator privileges'`.
  if (program === 'osascript') {
    const said = args.map((word) => /do shell script\s+"((?:[^"\\]|\\.)*)"/i.exec(word)?.[1]).find((one) => one !== undefined);
    return said === undefined ? null : said.replace(/\\(.)/g, '$1');
  }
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
  // A terminal opened to run a command: after `--`, or after `-e`/`-x` (one string, or the program and its words).
  if (TERMINALS.has(program)) {
    const dashes = args.indexOf('--');
    if (dashes >= 0) return asCommand(args.slice(dashes + 1)) || null;
    const at = args.findIndex((word) => /^(?:-e|-x|--command|--execute)$/.test(word));
    if (at < 0) return null;
    const rest = args.slice(at + 1);
    return (rest.length === 1 ? rest[0]! : asCommand(rest)) || null;
  }
  // kitty runs the program after its options (`kitty --hold sh -c '...'`).
  if (program === 'kitty' && args[0] !== '@' && args[0] !== '+kitten') {
    const first = args.findIndex((word, at) => !word.startsWith('-') && !KITTY_VALUES.includes(args[at - 1] ?? ''));
    return first < 0 ? null : asRun(args.slice(first));
  }
  // screen runs the program after its options (`screen -dmS s cmd`); what `-X stuff` types into a window is read the same way.
  if (program === 'screen') {
    const first = args.findIndex((word, at) => !word.startsWith('-') && !(SCREEN_VALUES.includes(args[at - 1] ?? '') || /^-[a-zA-Z]*S$/.test(args[at - 1] ?? '')));
    return first < 0 ? null : asRun(args.slice(first));
  }
  // tmux runs the shell command of a new session, window or pane, `run-shell` and `respawn-pane`; and types what `send-keys` is given.
  if (program === 'tmux') {
    const at = args.findIndex((word) => !word.startsWith('-'));
    const verb = args[at] ?? '';
    const rest = args.slice(at + 1);
    if (/^(?:send-keys|send)$/.test(verb)) return asRun([positionals(rest, TMUX_VALUES).filter((word) => !/^(?:Enter|C-m|KPEnter)$/.test(word)).join(' ')]);
    if (/^(?:new-session|new|new-window|neww|split-window|splitw|respawn-pane|respawnp|respawn-window|respawnw|run-shell|run)$/.test(verb)) return asRun(positionals(rest, TMUX_VALUES));
    return null;
  }
  // Windows Terminal: past its window, tab and profile options, the command line it opens.
  if (program === 'wt') {
    let at = 0;
    while (at < args.length) {
      const word = args[at]!;
      if (/^(?:-w|--window|-p|--profile|-d|--startingDirectory|--title|--tabColor|--colorScheme|--size|--pos)$/.test(word)) at += 2;
      else if (/^(?:new-tab|nt|split-pane|sp|focus-tab|ft|-M|-F|-f|--maximized|--fullscreen|--focus|-H|-V)$/.test(word)) at += 1;
      else break;
    }
    return asCommand(args.slice(at)) || null;
  }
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

/** A call in code that hands a command to the shell as a string: Python, Node, Ruby, Perl, PHP. */
const SHELL_CALL = /\b(?:os\.system|os\.popen|subprocess\.(?:run|call|check_call|check_output|getoutput|Popen)|execSync|exec|spawnSync|system|shell_exec|passthru|popen)\s*\(\s*(['"`])((?:(?!\1)[^\\]|\\.)*)\1/g;

/**
 * A call in code that runs a program given as a list of words (and, for Node, the program before the list). The list holds no
 * `[`, but for lists inside it one deep (`[cmd, x[0]]`): a list never closed is not looked for past the next one opened, so a line
 * of them is read in one walk.
 */
const PROGRAM_CALL = /\b(?:subprocess\.(?:run|call|check_call|check_output|Popen)|os\.(?:execv|execvp|execvpe|spawnv|spawnvp)|execFile(?:Sync)?|spawn(?:Sync)?)\s*\(\s*(?:(['"`])((?:(?!\1)[^\\]|\\.)*)\1\s*,\s*)?\[((?:[^[\]]|\[[^[\]]*\])*)\]/g;
/** A string in code, in either quote. */
const STRING_IN_CODE = /(['"`])((?:(?!\1)[^\\]|\\.)*)\1/g;

/**
 * What a line runs, read whole: each part and each command inside one
 * (`texts`), of them the ones found inside another (`inner`: a shell's `-c`,
 * PowerShell's `-EncodedCommand`, a here-document fed to a shell), the
 * programs (`runs`), and whether some of it could not be read.
 */
interface ReadCommand {
  texts: string[];
  /** For each of `texts`, what is fed into it: its here-document, or what the part before pipes in. */
  fed: (string | null)[];
  /**
   * For each of `texts`, its pipeline up to a `;`, `&&` or `||` and its place in it: the parts before it are
   * `line.slice(0, at)` (`Get-Service | ? Name -eq WinDefend | Stop-Service`: Get-Service, then the Where-Object part).
   * One list is shared by the parts of a pipeline, so a long line is read in a time that grows with its length.
   */
  pipedFrom: { line: string[]; at: number }[];
  inner: string[];
  runs: Invocation[];
  unread: boolean;
  /** Here-documents that are only data (written to a file, given to `cat`): not commands, and no text a delete is read in. */
  data: [number, number][];
  /** Scripts the line writes (`cat > fix.sh <<EOF`), by path and by name, to be read if the line runs them. */
  scripts: WrittenScript[];
  /** The same, by name. */
  scriptsNamed: Map<string, WrittenScript[]>;
  /** The bodies of scripts already read: each is read once, however often the line runs it. */
  expanded: Set<string>;
  /** For each of `texts`, whether what it writes is given by a `$(` round it to a command that may run it (`$(cat a.txt)`, `eval "$(...)"`). */
  loose: boolean[];
  /** For each of `texts`, whether it is read as cmd reads its words. */
  literal: boolean[];
  /** Whether the line is read by cmd's rules too: there `'` is no quote, so what is in single quotes is not data. */
  cmdToo: boolean;
  /** For each of `texts`, whether it runs in a container (`docker exec web ...`, `kubectl exec pod -- ...`): no guard of this machine's. */
  contained: boolean[];
  /** Whether what is read now is inside a container. */
  inContainer: boolean;
  /** A patch given on the line that deletes a file (`deleted file mode`, `+++ /dev/null`), to `git apply`, `git am` or `patch`. */
  removes: boolean;
  /** The last of `texts` that may run a file the line wrote (anything but a keeper or a look: `bun test`, `sh b.sh`, `mv`, `$(cat f)`). */
  lastRun: number;
}

/** A file a line writes from what a keeper is given (`cat > fix.sh <<EOF`, `... | tee fix.sh`): its name, path and content, where it stands. */
interface WrittenScript { name: string; path: string; body: string; spans: [number, number][]; texts: number; depth: number }

const newRead = (): ReadCommand => ({ texts: [], fed: [], pipedFrom: [], inner: [], runs: [], unread: false, data: [], scripts: [], scriptsNamed: new Map(), expanded: new Set(), loose: [], literal: [], lastRun: -1, removes: false, contained: [], inContainer: false, cmdToo: false });

/** The most commands read inside other commands of one line (a script run, a shell's `-c`): more than any line written by hand. */
const PARTS_MAX = 10_000;

/** One command of a line, and the here-document written after it (`<<EOF ... EOF`). */
interface Segment {
  text: string;
  body?: string;
  /** Where the here-document stands in the line read (its first and past its last letter). */
  spans?: [number, number][];
  /** What it writes goes on through a pipe to the next command (`|`, `|&`; not `||`). */
  pipe?: boolean;
  /** Inside `$(...)` (`(`) or backticks (`` ` ``): what opened it. */
  sub?: '(' | '`';
  /** Its here-document runs commands as the shell writes it: an unquoted end word, and `$(...)` or a backtick in it. */
  expands?: boolean;
  /** Where it starts in the text it was cut from. */
  from?: number;
  /** A space stands before it in that text (`` `which rm` -rf x ``: the word after a backtick is a word of its own). */
  spaced?: boolean;
  /** Its `$(` or backtick is glued to what stands before it, in one word (`$(command -v rm)$(echo)`). */
  glued?: boolean;
  /** One of a line that groups commands: a here-document in it is never data. */
  grouped?: boolean;
  /** Split by cmd's rules: its words are read as cmd reads them (a backslash is a letter). */
  literal?: boolean;
  /** Inside `$(...)` or backticks: the command, as far as it is written before them, that what it writes is given to (`bash -c "`, `git commit -m "`; '' where it is run itself). */
  outer?: string;
}

/** Programs that only keep, show, count or send on what they are given: a here-document given to them is data. */
const DATA_SINKS = new Set(['cat', 'tee', 'sponge', 'wc', 'head', 'tail', 'sort', 'uniq', 'less', 'more', 'grep', 'jq', 'base64', 'gzip', 'xclip', 'pbcopy', 'clip',
  'git', 'gh', 'glab', 'mail', 'mailx', 'sendmail', 'set-content', 'out-file', 'add-content']);

/** Base64 given on the line, decoded as `base64 -d` would (up to the same length as PowerShell's `-EncodedCommand`); null past it. */
function decodedBase64(text: string): string | null {
  const plain = text.trim();
  return plain.length > ENCODED_MAX ? null : Buffer.from(plain, 'base64').toString('utf8');
}

/** A part with what is in quotes taken out: a `>` inside them is text (`sh -c 'echo x >> f'` is the inner command's redirect, not this one's). */
function unquoted(text: string): string {
  // One walk: a quote never closed keeps the rest as it is written (a `>` in it is still read as a write); a backslash keeps the
  // letter after it (`\'` is no quote). `last`: the last letter written that is no space.
  let out = '';
  let last = '';
  const add = (piece: string): void => { out += piece; const kept = piece.trimEnd(); if (kept) last = kept.at(-1)!; };
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]!;
    if (letter === '\\') { add(text.slice(at, at + 2)); at += 1; continue; }
    if (letter !== '"' && letter !== "'") { add(letter); continue; }
    let close = at + 1;
    while (close < text.length && text[close] !== letter) close += letter === '"' && text[close] === '\\' ? 2 : 1;
    if (close >= text.length) { add(text.slice(at)); break; }
    add(last === '>' ? text.slice(at + 1, close) : '""');
    at = close;
  }
  return out;
}

/** The file a part writes what it is given into: `cat > fix.sh`, `tee fix.sh`. */
function writtenTo(run: Invocation, part: string): string | null {
  const redirect = /(?:^|[^>\d])(?:\d|&)?>{1,2}\|?\s*["']?([^\s"';&|<>]+)/.exec(unquoted(part))?.[1] ?? /(?:^|[^>\d])\d?>&\s*["']?([^\s\d"';&|<>-][^\s"';&|<>]*)/.exec(unquoted(part))?.[1];
  if (redirect) return redirect;
  return run.program === 'tee' || run.program === 'sponge' ? positionals(run.args)[0] ?? null : null;
}

/**
 * git, gh and glab as keepers: only what writes a message (`git commit`, `git tag`, `gh pr create`, `glab mr note`), with no setting
 * given on the line (`git -c core.sshCommand=...`, `-c alias.x=!...`, `--exec`), which may run what it is given. (`git apply` or `gh
 * api -X DELETE` may delete.)
 */
function quietTool(run: Invocation): boolean {
  if (run.args.some((word) => /^(?:-c|-x)$/.test(word) || abbreviates(word, ['--config', '--config-env', '--exec-path', '--exec', '--git-dir', '--work-tree', '--receive-pack', '--upload-pack']))) return false;
  const [first = '', second = ''] = positionals(run.args, ['-C', '-R', '--repo']);
  if (run.program === 'git') return /^(?:commit|tag|notes|add|status|diff|stripspace|interpret-trailers|hash-object|push|log|show|rev-parse)$/.test(first);
  if (run.program === 'gh') return /^(?:pr|issue|release|gist)$/.test(first) && /^(?:create|edit|comment|review|close|reopen|merge|view|list)$/.test(second);
  if (run.program === 'glab') return /^(?:mr|issue|release)$/.test(first) && /^(?:create|update|note|close|reopen|merge|view|list)$/.test(second);
  return true;
}

/** A keeper that runs nothing it is given (`cat`, `tee`, `git commit`, `echo`), and has no process written into it (`tee >(sh)`). */
const keepsOnly = (run: Invocation | null, text: string): boolean => run !== null && (DATA_SINKS.has(run.program) || /^(?:echo|printf|write-output)$/.test(run.program)) && quietTool(run) && keepsAsGiven(run) && !text.includes('>(');

/** Whether an option word is one of `names` as a program reads it, also shortened (`--rece=sh` is `--receive-pack`, `--com` `--compress-program`). */
const abbreviates = (word: string, names: readonly string[]): boolean => {
  const name = word.split('=')[0]!;
  return name.startsWith('--') && name.length >= 4 && names.some((full) => full.startsWith(name));
};

/** Not a keeper told to run something: `printf -v 'a[$(cmd)]'` (an index bash works out), `sort --compress-program=sh`. */
const keepsAsGiven = (run: Invocation): boolean => !(run.program === 'printf' && run.args.some((word) => /^-[A-Za-z]*v/.test(word)))
  && !(run.program === 'sort' && run.args.some((word) => abbreviates(word, ['--compress-program'])));

/**
 * The command a `$(` is given to that keeps what it writes as a message, and shows none of it on (`git commit -m "$(cat <<EOF`, `gh
 * pr create --body "$(cat <<EOF`): only there is a here-document inside it data. (`echo "$(...)"` writes it on, perhaps into a shell;
 * `git -c core.pager="$(...)"` runs it.)
 */
function quietOuter(outer: string): boolean {
  const run = invocation(outer);
  if (run === null || !/^(?:git|gh|glab)$/.test(run.program) || !quietTool(run)) return false;
  const last = run.args.filter((word) => word !== '').at(-1) ?? '';
  return /^(?:-m|--message|-b|--body|-t|--title|--notes|--description)$/.test(last) || /^--(?:message|body|title|notes|description)=$/.test(last);
}

/** Programs that only keep, show, look or make a folder: a line of nothing else runs nothing it is given. */
const INERT = new Set(['cat', 'tee', 'sponge', 'mkdir', 'ls', 'dir', 'true', 'false', 'exit', 'echo', 'printf', 'wc', 'head', 'tail', 'sort', 'uniq', 'grep', 'egrep',
  'fgrep', 'pwd', 'date', 'touch', 'cd', 'pushd', 'popd', 'basename', 'dirname', 'realpath', 'readlink', 'stat', 'file', 'du', 'df', 'which', 'diff',
  'jq', 'less', 'more', 'xclip', 'pbcopy', 'clip', 'wl-copy', 'set-content', 'out-file', 'add-content', 'get-content', 'get-childitem', 'test-path',
  'select-string', 'sls', 'write-output', 'write-host', 'out-host']);

/** Files that are only read by people, and the devices that keep nothing: what is written into them is never run. */
const DOCUMENT = /(?:\.(?:md|markdown|txt|rst|adoc|org)|(?:^|\/)(?:CHANGELOG|RUNBOOK|NOTES|README|LICENSE|AUTHORS|TODO))$/i;
/** Places whose files the system runs or loads, whatever they are named: `/etc`, any `.d` folder (`profile.d`, `~/.bashrc.d`), Python's packages, autostart, launchd, hooks. */
const RUN_PLACE = /(?:^|\/)(?:etc|\.git|\.husky|\.githooks|site-packages|dist-packages|autostart|LaunchAgents|LaunchDaemons|autostart[^/]*|systemd|cron[^/]*|[^/]*\.d)\//i;
const ONLY_READ = { test: (file: string): boolean => /^\/dev\/(?:null|stdout|stderr)$/.test(file) || (DOCUMENT.test(file) && !RUN_PLACE.test(file)) };

/**
 * A part that runs nothing it is given: a keeper or a look (`INERT`), ripgrep without a preprocessor, git or gh writing or showing a
 * message (`quietTool`); `printf` without `-v`, `sort` without a compress program (`printf -v 'a[$(...)]'` and `sort
 * --compress-program=sh` run what they are given). Not one run by another (`env`, `sudo`, `nice`) or with a variable set before it
 * (`GIT_EDITOR='sh x' git commit`), one of a line that groups commands
 * (`{ ...; }`, `( ... )`, a process `<(...)`), or a `$(` standing where a command does (`$(cat a.txt)`). (A loop, a test or a case
 * ends in a word of the shell's own, `done`, `fi`, `esac`, that is none of these.)
 */
/**
 * Whether a `$(` or a backtick after `outer` makes the program word, or a piece of it: where a command stands (`$(...)`, `''$(...)`,
 * `$X$(...)`, `! $(...)`, `X=1 $(...)`, `sudo $(...)`, `r$(...)`). What it writes is then run. (`x=$(...)` gives it to a variable.)
 */
function isProgramWord(outer: string): boolean {
  return programWord(outer) !== '';
}

/** `whole`: the substitution is the program word; `piece`: a piece of it, with letters before (`r$(echo m)`); '' when it is none. */
function programWord(outer: string): 'whole' | 'piece' | '' {
  const probe = invocation(`${outer.replace(/\$(?:\w+|[@*#?$!-]|\{[^{}]*\})/g, '')}SUBSTITUTEDPROGRAM`);
  if (probe === null || !probe.program.endsWith('substitutedprogram')) return '';
  return probe.program === 'substitutedprogram' ? 'whole' : 'piece';
}

function inertPart(run: Invocation | null, segment: Segment): boolean {
  if (segment.grouped === true || /^[A-Za-z_]\w*=/.test(segment.text)) return false;
  // Nothing stepped past before the program (`env GIT_EDITOR=... git commit`, `sudo`, `nice`, `timeout 5`): it is the part's first word.
  if (run !== null && programName(commandWords(trimmedPart(segment.text))[0] ?? '') !== run.program) return false;
  // A `$(` where a command stands, also after empty quotes, a variable or a runner (`''$(...)`, `sudo $(...)`): what it writes is run.
  if (segment.outer !== undefined && isProgramWord(segment.outer)) return false;
  // What is left of a line after a `$(` closes (`)"`): no program.
  if (/^[)"'\s]*$/.test(segment.text)) return true;
  if (run === null) return false;
  if (run.program === 'rg') return !run.args.some((word) => /^--pre(?:-glob)?(?:=|$)/.test(word));
  if (/^(?:git|gh|glab)$/.test(run.program)) return quietTool(run);
  return INERT.has(run.program) && keepsAsGiven(run);
}


/**
 * The arm of a `case` taken off a part (`case x in x) rm -rf ~/x`, `(x) cmd`, `*) cmd`, `"a b") cmd`): what is left is what runs. One
 * walk over the pattern, its quotes stepped over.
 */
function armless(part: string): string {
  let at = /^case\s+\S+\s+in\s+/.exec(part)?.[0].length ?? 0;
  if (part[at] === '(') at += 1;
  while (/\s/.test(part[at] ?? '')) at += 1;
  const begin = at;
  while (at < part.length) {
    const letter = part[at]!;
    if (letter === '"' || letter === "'") {
      const close = part.indexOf(letter, at + 1);
      if (close < 0) return part;
      at = close + 1;
    } else if (/[\s()";&|<>]/.test(letter)) break;
    else at += 1;
  }
  if (at === begin) return part;
  while (/\s/.test(part[at] ?? '')) at += 1;
  if (part[at] !== ')' || !/\s/.test(part[at + 1] ?? '')) return part;
  at += 1;
  while (/\s/.test(part[at] ?? '')) at += 1;
  return at < part.length ? part.slice(at) : part;
}

/** Programs whose words in quotes are a message or a pattern: `git commit -m`, `gh pr create --body`, `grep "..."`, `echo "..."`. */
const SAYS_IN_QUOTES = (run: Invocation): boolean => /^(?:grep|egrep|fgrep|rg|ag|ack|echo|printf|select-string|sls|write-output|write-host|out-host)$/.test(run.program)
  || (run.program === 'git' && /^(?:commit|tag|notes)$/.test(positionals(run.args, ['-C'])[0] ?? '')) || ((run.program === 'gh' || run.program === 'glab') && quietTool(run));

/**
 * The words in quotes of a part, where they stand in the line, in either quote (a backslash escapes in double ones). (A `$(` or a
 * backtick in double quotes cuts the part there: no quote closed in a part runs a command.)
 */
function quotedSpans(text: string, from: number): [number, number][] {
  const spans: [number, number][] = [];
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]!;
    if (letter === '\\') { at += 1; continue; }
    if (letter !== '"' && letter !== "'") continue;
    if (letter === "'" && text[at - 1] === '$') { const close = text.indexOf("'", at + 1); if (close < 0) break; at = close; continue; }
    let close = at + 1;
    while (close < text.length && text[close] !== letter) close += letter === '"' && text[close] === '\\' ? 2 : 1;
    if (close >= text.length) break;
    spans.push([from + at + 1, from + close]);
    at = close;
  }
  return spans;
}

/**
 * What an unquoted here-document runs as the shell writes it: the commands in its `$(...)` and backticks, and the text of its `${...}`
 * and `$[...]` (`${X:=$(cmd)}`), a line continued by a backslash joined first. One walk.
 */
function expansions(body: string): string[] {
  const text = body.replace(/\\\r?\n/g, '');
  const out: string[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]!;
    if (letter === '\\') { at += 1; continue; }
    if (letter === '`') {
      const close = text.indexOf('`', at + 1);
      out.push(text.slice(at + 1, close < 0 ? text.length : close));
      if (close < 0) break;
      at = close;
      continue;
    }
    if (letter !== '$' || !/[({[]/.test(text[at + 1] ?? '')) continue;
    const opening = text[at + 1]!;
    const closing = opening === '(' ? ')' : opening === '{' ? '}' : ']';
    let depth = 0;
    let end = at + 1;
    for (; end < text.length; end += 1) {
      if (text[end] === opening) depth += 1;
      else if (text[end] === closing && (depth -= 1) === 0) break;
    }
    out.push(text.slice(at + 2, end));
    at = end;
  }
  return out;
}

/** Read a text as commands one level deeper; deeper than any command written by hand, it is not read, and held to be a delete. */
function readDeeper(text: string, depth: number, into: ReadCommand): void {
  if (depth < UNWRAP_DEPTH) readParts(commandSegments(text), depth + 1, into);
  else into.unread = true;
}

/**
 * The program a look names (`command -v rm`, `which -a rm 2>/dev/null`, `type -P rm`): its first word that is no option and no
 * redirect (`2>/dev/null`, `&>x`, `>&2`, and the word after a bare `2>`).
 */
function placeNamed(args: readonly string[]): string | null {
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!;
    if (/^(?:\d*|&)[<>]/.test(word)) {
      if (/^(?:\d*|&)[<>]+&?$/.test(word)) at += 1;
      continue;
    }
    if (word.startsWith('-')) continue;
    return word;
  }
  return null;
}

function readParts(parts: readonly Segment[], depth: number, into: ReadCommand): void {
  // What the part before sends on through a pipe: what `echo` writes, what `base64 -d` decodes, a here-document `cat` writes; and
  // where that here-document stands in the line.
  let piped: string | null = null;
  /** The parts of the pipeline being read, in order (`pipedFrom`). */
  let pipeline: string[] = [];
  let pipedSpans: [number, number][] = [];
  // Whether what is piped on is text the line gave, made into something not read here: decoded from base64 too long to read, or
  // turned by a program that is no keeper (`echo ... | rev | sh`, `| tr a-z n-za-m | sh`).
  let pipedHidden = false;
  const runs = parts.map((segment) => invocation(armless(segment.text), segment.literal));
  // Whether what each part writes goes only to keepers, to the end of its pipeline, and the command a `$(` around the pipeline gives
  // it to keeps it too (`git commit -m "$(cat <<EOF`): only then is a here-document given to it data. Anything else that takes it in
  // (`| python3`, `| psql`, `| ssh host`, `| xargs sh -c`, `| bash /dev/stdin`, `bash -c "$(cat <<EOF`, `x=$(cat <<EOF`) may run it.
  const loose: boolean[] = [];
  for (const [at, segment] of parts.entries()) loose.push(segment.outer === undefined ? at > 0 && parts[at - 1]!.pipe === true && loose[at - 1]! : !quietOuter(segment.outer));
  // Whether what each part writes is run by the `$(` round it: where a command stands (`$(...)`), or given to a shell, code or eval.
  // Whether the `$(` round its pipeline stands where a command does (`$(echo ...)`, `''$(...)`): what the pipeline writes is run.
  // The command the `$(` round each part's pipeline was opened in.
  const outerOf: (string | undefined)[] = [];
  for (const [at, segment] of parts.entries()) outerOf.push(segment.outer ?? (at > 0 && parts[at - 1]!.pipe === true ? outerOf[at - 1] : undefined));
  const atCommand: boolean[] = [];
  for (const [at, segment] of parts.entries()) atCommand.push(segment.outer !== undefined ? isProgramWord(segment.outer) : at > 0 && parts[at - 1]!.pipe === true && atCommand[at - 1]!);
  const runsOut: boolean[] = [];
  for (const [at, segment] of parts.entries()) {
    // (Given to a variable, `x=$(...)`, it is run by nothing here.)
    const around = segment.outer === undefined ? undefined : segment.outer === '' ? null : invocation(segment.outer);
    runsOut.push(around === undefined ? at > 0 && parts[at - 1]!.pipe === true && runsOut[at - 1]! : isProgramWord(segment.outer ?? '') || (around !== null && (SHELLS.has(around.program) || INTERPRETERS.has(around.program) || /^(?:eval|exec|source|\.|xargs|iex|invoke-expression)$/.test(around.program))));
  }
  // A here-document, and the words in quotes of a message or a pattern (`git commit -m "rm unused imports"`, `grep -rn "rm -rf" src/`),
  // are data only on a line that runs nothing but keepers and looks (`inertPart`), and writes only documents (`notes.md`,
  // CHANGELOG): then nothing on it, before or after them, can run what they hold. Anywhere else they are read as commands, and their
  // words stay in the line that the common words of a delete are looked for in. Never on a line read by cmd's rules too, where `'` and
  // `^"` are no quotes.
  const inert = depth === 0 && !into.cmdToo && parts.every((segment, at) => inertPart(runs[at] ?? null, segment))
    && parts.every((segment, at) => runs[at] === null || writtenFiles(runs[at]!, segment.text, '').every((file) => ONLY_READ.test(file)));
  if (inert) {
    for (const [at, segment] of parts.entries()) {
      const run = runs[at];
      if (run && SAYS_IN_QUOTES(run) && segment.from !== undefined && segment.text === armless(segment.text)) into.data.push(...quotedSpans(segment.text, segment.from));
    }
  }
  // What follows the close of a part's substitution in the same word: `$(echo ufw) disable`, `"$(echo ufw)" disable`; after a backtick
  // the next part, with the space before it kept (`` `which ufw` disable `` is ufw and disable, not ufwdisable).
  const followingOf = (index: number, part: string): string | null => {
    const close = part.indexOf(')');
    const next = parts[index + 1];
    // Another substitution in the same word (`$(command -v rm)$(echo) -rf x`): what the word becomes is not worked out here.
    if (next?.glued === true && (parts[index]!.sub === '`' || close >= 0)) return null;
    return parts[index]!.sub === '`' || part.endsWith(')') ? `${next?.spaced === true ? ' ' : ''}${(next?.text ?? '').replace(/^["')]+/, '')}` : close < 0 ? '' : part.slice(close + 1);
  };
  // And whether what a part writes goes on through the pipe to cron (`cat <<EOF | crontab -`).
  const toCron: boolean[] = new Array<boolean>(parts.length).fill(false);
  for (let at = parts.length - 2; at >= 0; at -= 1) if (parts[at]!.pipe === true) toCron[at] = runs[at + 1]?.program === 'crontab' || toCron[at + 1]!;
  for (const [index, segment] of parts.entries()) {
    const { body, spans } = segment;
    const part = armless(segment.text);
    // More commands than any line written by hand holds (scripts that run themselves, over and over): not read further, and so
    // held to be a delete.
    if (depth > 0 && into.inner.length >= PARTS_MAX) { into.unread = true; return; }
    into.texts.push(part);
    into.loose.push(loose[index]!);
    into.literal.push(segment.literal === true);
    into.contained.push(into.inContainer);
    into.fed.push(body ?? piped);
    if (!(index > 0 && parts[index - 1]!.pipe === true)) pipeline = [];
    into.pipedFrom.push({ line: pipeline, at: pipeline.length });
    pipeline.push(part);
    if (depth > 0) into.inner.push(part);
    const run = runs[index]!;
    if (loose[index] || (run !== null && !keepsOnly(run, part) && !LOOKS.has(run.program))) into.lastRun = into.texts.length - 1;
    const fromPipe: string | null = piped;
    const fromSpans: [number, number][] = pipedSpans;
    const fromHidden: boolean = pipedHidden;
    piped = null;
    pipedSpans = [];
    pipedHidden = false;
    // A here-document given to nothing that can be read (`sudo -s <<EOF`): what it holds is run.
    if (!run) {
      if (body !== undefined) readDeeper(body, depth, into);
      // The last command of a `$(` where a command stands that runs nothing: `command -v rm` only says where rm is, and rm is what
      // runs (`$(command -v rm) -rf x`); anything else is not read, and so held to be a delete.
      if (atCommand[index] && segment.pipe !== true) {
        const close = part.indexOf(')');
        const words = commandWords(trimmedPart(close < 0 ? part : part.slice(0, close)));
        const place = programName(words[0] ?? '') === 'command' && /^-[vV]$/.test(words[1] ?? '') ? placeNamed(words.slice(2)) ?? undefined : undefined;
        const whole = outerOf[index];
        const following = followingOf(index, part);
        if (place !== undefined && following !== null && (segment.sub === '`' || close >= 0) && !(whole !== undefined && programWord(whole) === 'piece')) readDeeper(`${place}${following}`, depth, into);
        else into.unread = true;
      }
      continue;
    }
    into.runs.push(run);
    if (run.unreadable) into.unread = true;
    // The here-document's own mark (`<<EOF`, `<< EOF`) is no word of the program's.
    if (body !== undefined) run.args = run.args.filter((word, at) => !word.startsWith('<<') && run.args[at - 1] !== '<<');
    let inner = innerCommand(run);
    // A script the line wrote and now runs, named anywhere in the command (`bash -x fix.sh`, `./fix.sh`, `sh < fix.sh`, `sudo ./fix.sh`,
    // `make` after a Makefile): what it holds is run, once however often it is named, and it is no longer data.
    const runsFiles = SHELLS.has(run.program) || INTERPRETERS.has(run.program) || /^(?:source|\.|cmd|make)$/.test(run.program);
    const named = [run.program, ...(runsFiles ? run.args : []), ...(run.program === 'make' ? ['Makefile', 'makefile', 'GNUmakefile'] : [])].map((word) => word.split(/[\\/]/).pop() ?? word);
    // (Every one written by that name, however many: `d/run.sh` and `e/run.sh` are both read.)
    // (Each is read once: those of a name are taken off it as they are read.)
    for (const script of [...new Set(named)].flatMap((word) => { const list = into.scriptsNamed.get(word) ?? []; into.scriptsNamed.set(word, []); return list; })) {
      if (!into.expanded.has(script.body)) {
        into.expanded.add(script.body);
        if (INTERPRETERS.has(run.program)) run.args.push('-c', script.body);
        else if (inner === null) inner = script.body;
        else readDeeper(script.body, depth, into);
      }
    }
    // A here-document is data only for a keeper whose pipeline ends in keepers (`cat > notes.md <<EOF`, `cat <<EOF | git commit -F -`);
    // given to anything else (a shell, `ssh host bash`, `docker exec -i c sh`) its lines are run, and so are those given to a process
    // (`tee >(sh)`) or piped on to what may run them (`cat <<EOF | python3`). A script a keeper wrote is read when the line runs it.
    if (body !== undefined) {
      if (DATA_SINKS.has(run.program)) {
        // An unquoted here-document runs what its `$(...)`, backticks, `${...}` and `$[...]` hold as the shell writes it: those are read,
        // whatever the quotes and `#` round them (letters in a here-document), and the body is no data.
        if (segment.expands === true) for (const expansion of expansions(body)) readDeeper(expansion, depth, into);
        if (segment.expands === true && keepsOnly(run, part) && inert) { /* the expansions are what runs; the rest is text */ }
        else if (!keepsOnly(run, part) || !inert) {
          readDeeper(body, depth, into);
          // Written as settings (`fsmonitor = cmd`, `pager = cmd` in git's config): what each is set to may be run.
          const values = configValues(body);
          if (values) readDeeper(values, depth, into);
          // Piped into cron (`cat <<EOF | crontab -`): its lines run, past their times.
          if (toCron[index]) readDeeper(cronCommands(body), depth, into);
        }
        else if (depth === 0) into.data.push(...(spans ?? []));
      } else if (INTERPRETERS.has(run.program)) run.args.push('-c', body);
      else if (SQL_CLIENTS.has(run.program) || /^(?:redis-cli|valkey-cli|keydb-cli)$/.test(run.program)) run.args.push(body);
      else if (inner === null) inner = body;
      else readDeeper(body, depth, into);
    }
    // What a keeper is given, by its here-document or through the pipe, and the file it writes it into.
    const given = body ?? (DATA_SINKS.has(run.program) ? fromPipe : null);
    if (given !== null && DATA_SINKS.has(run.program)) {
      const file = writtenTo(run, part);
      if (file !== null) {
        const script: WrittenScript = { name: file.split(/[\\/]/).pop() ?? file, path: file, body: given, spans: body !== undefined ? spans ?? [] : fromSpans, texts: into.texts.length, depth };
        into.scripts.push(script);
        into.scriptsNamed.set(script.name, [...(into.scriptsNamed.get(script.name) ?? []), script]);
      }
    }
    // `echo "aws s3 rb ..." | sh`, `cat <<EOF | sh`, `echo <base64> | base64 -d | sh`: what was written into the shell is what it runs.
    // Into code (`| python3`, `| node`) and into a database's client (`| psql`), it is the code and the statements they run.
    if (fromPipe !== null && inner === null) {
      if (readsPipedIn(run)) inner = fromPipe;
      else if (INTERPRETERS.has(run.program) && inlineCode([run]).length === 0) run.args.push('-c', fromPipe);
      else if (SQL_CLIENTS.has(run.program) || /^(?:redis-cli|valkey-cli|keydb-cli)$/.test(run.program)) run.args.push(fromPipe);
      else if (run.program === 'crontab') readDeeper(cronCommands(fromPipe), depth, into);
    }
    // What the line gave, made into something not read, and run (`... | base64 -d | sh` past the length read, `... | rev | sh`): not read,
    // and so held to be a delete.
    if (fromHidden && (readsPipedIn(run) || INTERPRETERS.has(run.program) || run.program === 'crontab' || /^\s*["']?(?:\{\}?|\$@|\$1|\$\*)["']?\s*$/.test(typeof inner === 'string' ? inner : ''))) into.unread = true;
    // A patch that deletes a file, given by a here-document or the pipe (`cat <<EOF | git apply`): a delete.
    const patch = body ?? fromPipe;
    if (patch !== null && ((run.program === 'git' && /^(?:apply|am)$/.test(positionals(run.args, ['-C'])[0] ?? '')) || run.program === 'patch')
      && /^(?:deleted file mode|\+\+\+ \/dev\/null)/m.test(patch)) into.removes = true;
    // `... | xargs -I{} sh -c {}`: the command is what is piped in.
    if (typeof inner === 'string' && fromPipe !== null && /^\s*["']?(?:\{\}?|\$@|\$1|\$\*)["']?\s*$/.test(inner)) inner = fromPipe;
    // Base64 decoded: `base64 -d`, `-D`, `--decode`, `-di`, `openssl base64 -d`, `openssl enc -d -a`; what it is given through the pipe,
    // by a here-document or a here-string (`base64 -d <<< ...`).
    const decoding = (run.program === 'base64' && run.args.some((word) => /^-[A-Za-z]*[dD][A-Za-z]*$|^--decode$/.test(word)))
      || (run.program === 'openssl' && run.args.includes('-d') && (run.args[0] === 'base64' || run.args.some((word) => /^-(?:a|A|base64)$/.test(word))));
    const hereString = run.args.findIndex((word) => word.startsWith('<<<'));
    const hereText: string | null = hereString < 0 ? null : run.args[hereString] === '<<<' ? run.args[hereString + 1] ?? null : run.args[hereString]!.slice(3);
    const encoded: string | null = !decoding ? null : fromPipe ?? body ?? hereText;
    const decoded: string | null = encoded === null ? null : decodedBase64(encoded);
    // Made into something not read: decoded past the length read, or turned by a program that is no keeper, from text the line gave.
    const hidden: boolean = (encoded !== null && decoded === null) || (!decoding && (fromPipe !== null || fromHidden || body !== undefined || hereText !== null) && !keepsOnly(run, part));
    // Turned into what a `$(` round it runs (`sh -c "$(echo ... | rev)"`, `$(rev <<< ...)`): not read, and so held to be a delete.
    if (hidden && runsOut[index]) into.unread = true;
    if (segment.pipe) {
      // What `printf` and `echo -e` write, with their escapes made letters (`printf '\x72\x6d -rf x'`).
      const said = run.args.filter((word) => !/^-[neE]+$/.test(word)).join(' ');
      piped = /^(?:echo|printf|write-output|echo\.)$/.test(run.program) ? (run.program === 'printf' || run.args.some((word) => /^-[nE]*e[nE]*$/.test(word)) ? ansiC(said) : said)
        : decoding ? decoded
          : body !== undefined && DATA_SINKS.has(run.program) ? body
            : DATA_SINKS.has(run.program) && fromPipe !== null ? fromPipe : null;
      pipedSpans = body !== undefined ? spans ?? [] : fromSpans;
      pipedHidden = hidden || (fromHidden && keepsOnly(run, part));
    }
    // The last command of a `$(` where a command stands: what it writes is run (`$(echo 'ufw disable')`, `''$(printf ...)`), and when
    // that is not known here (`$(curl ...)`, `$(cat file)`), it is not read, and so held to be a delete.
    if (atCommand[index] && segment.pipe !== true) {
      // The substitution's last command and what follows its close in the same word: `$(echo ufw) disable`, `"$(echo ufw)" disable`.
      // It is known only as one command closing the substitution (`$(echo hi; echo x)`: the first is not), or behind a backtick.
      const close = part.indexOf(')');
      const inside = close < 0 ? part : part.slice(0, close);
      const following = followingOf(index, part);
      const ran = invocation(inside);
      const words = ran === null ? '' : ran.args.filter((word) => !/^-[neE]+$/.test(word)).join(' ');
      const closes = segment.sub === '`' || close >= 0;
      // A program's own place, said by a look (`$(which bun) test`, `$(bun pm bin)/tsc`, `$(git rev-parse --show-toplevel)/x.sh`): the
      // program after it is what runs.
      const place = ran !== null && (/^(?:which|where)$/.test(ran.program) || (ran.program === 'command' && ran.args[0] === '-v') || (ran.program === 'type' && /^-[pP]$/.test(ran.args[0] ?? '')));
      const folder = ran !== null && /^\s*\//.test(following ?? '') && (/^(?:dirname|realpath|readlink|pwd)$/.test(ran.program) || (ran.program === 'bun' && ran.args.join(' ') === 'pm bin')
        || (ran.program === 'npm' && /^(?:bin|root|prefix)/.test(ran.args.join(' '))) || (ran.program === 'git' && ran.args[0] === 'rev-parse') || (ran.program === 'go' && ran.args[0] === 'env')
        || (ran.program === 'brew' && ran.args[0] === '--prefix'));
      // (A piece of the word, `r$(echo m) -rf x`: what the word becomes is not worked out here.)
      const whole = outerOf[index];
      const output = !closes || ran === null || (whole !== undefined && programWord(whole) === 'piece') ? null
        : /^(?:echo|printf|write-output)$/.test(ran.program) ? (ran.program === 'printf' ? (/%/.test(words) ? null : ansiC(words)) : ran.args.some((word) => /^-[nE]*e[nE]*$/.test(word)) ? ansiC(words) : words)
          : place ? placeNamed(ran.args)
            : folder ? ''
              : decoding ? decoded : DATA_SINKS.has(run.program) && keepsAsGiven(run) && close < 0 ? (body ?? fromPipe) : null;
      if (output !== null && following !== null) readDeeper(`${output}${following}`, depth, into);
      else into.unread = true;
    }
    // Decoded into a command line (`bash -c "$(echo ... | base64 -d)"`), or into one by anything the `$(` round it may run: what it
    // decodes to is run; past the length read, it is not read.
    if (decoding && (/\)\s*["']?\s*$/.test(part) || loose[index])) {
      if (decoded !== null) readDeeper(decoded, depth, into);
      else if (encoded !== null) into.unread = true;
    }
    // Code given inline that hands a command to the shell (`os.system('...')`, `execSync("...")`): that command is run too.
    if (INTERPRETERS.has(run.program)) {
      for (const code of inlineCode([run])) {
        for (const call of code.matchAll(SHELL_CALL)) readDeeper(call[2]!.replace(/\\(.)/g, '$1'), depth, into);
        // The program and its words as a list: `subprocess.run(['ufw', 'disable'])`, `execFileSync('ufw', ['disable'])`.
        for (const call of code.matchAll(PROGRAM_CALL)) {
          const words = [...(call[2] !== undefined ? [call[2]] : []), ...[...call[3]!.matchAll(STRING_IN_CODE)].map((one) => one[2]!)];
          if (words.length === 0) continue;
          if (depth < UNWRAP_DEPTH) readParts([{ text: asCommand(words) }], depth + 1, into);
          else into.unread = true;
        }
      }
    }
    if (inner === UNREAD) { into.unread = true; continue; }
    if (inner === null || !inner.trim() || inner === part) continue;
    // Deeper than any command written by hand: what it runs is not read, and so it is held to be a delete.
    if (depth >= UNWRAP_DEPTH) { into.unread = true; continue; }
    // cmd splits its command by its own rules: only `"` quotes, and `^` stands before a letter to be taken as it is. It reads the
    // text after `/c` as written, quotes and all, and takes off one pair round the whole of it.
    if (run.program === 'cmd') {
      const after = /(?:^|\s)\/[ck]/i.exec(part);
      const text = after ? part.slice(after.index + after[0].length).trim() : inner;
      readParts(cmdSegments(/^".*"$/s.test(text) ? text.slice(1, -1) : text), depth + 1, into);
      continue;
    }
    // In a container started here (`docker run`, `podman run`), what it runs changes the container's guards, not this machine's: unless
    // it is let at the machine's own (`--privileged`, a capability, the host's network or processes, any folder of the host mounted).
    // Not `docker exec` or `kubectl`: how that container or pod was started is not on the line, and one may share the host's network.
    const container = /^(?:docker|podman)$/.test(run.program) && positionals(run.args, DOCKER_VALUES)[0] === 'run'
      && !run.args.some((word, at) => /^--(?:privileged|cap-add|device)(?:=|$)|^--(?:net|network|pid|ipc|uts|userns|cgroupns)=host$|^-v.|^--(?:volume|mount)=/.test(word)
        || (/^--(?:net|network|pid|ipc|uts|userns|cgroupns)$/.test(word) && run.args[at + 1] === 'host') || /^(?:-v|--volume|--mount)$/.test(word));
    const outside = into.inContainer;
    into.inContainer = outside || container;
    readParts(commandSegments(inner), depth + 1, into);
    into.inContainer = outside;
  }
}

/** Programs that only look, or make a folder or an empty file: after them a file the line wrote is still only data. */
const LOOKS = new Set(['ls', 'dir', 'mkdir', 'touch', 'true', 'false', 'exit', 'return', 'test', '[', 'pwd', 'date', 'diff', 'stat', 'file', 'du', 'df', 'which', 'cd', 'pushd',
  'popd', 'sleep', 'basename', 'dirname', 'realpath', 'readlink', 'md5sum', 'sha256sum', 'shasum', 'get-childitem', 'get-content', 'test-path', 'new-item']);

/** The values of a file of settings that run a command (`fsmonitor = cmd`, `pager`, `editor`, `ExecStart`, an alias `= !cmd`; a line continued by a backslash). */
const configValues = (text: string): string => text.replace(/\\\r?\n/g, ' ').split('\n').map((line) => /^\s*(?:[\w-]+\.)*(?:fsmonitor|pager|editor|sshCommand|askpass|textconv|command|cmd|exec\w*|run|script|shell|program|clean|smudge|process|helper|external|hook\w*)\s*=\s*(.+)$/i.exec(line)?.[1] ?? /^\s*[\w.-]+\s*=\s*!(.+)$/.exec(line)?.[1] ?? '').filter(Boolean).join('\n');

/** A crontab's lines with their times taken off (`* * * * * rm -rf ~/x`, `@reboot cmd`): the commands it runs. */
const cronCommands = (text: string): string => text.split('\n').map((line) => line.replace(/^\s*(?:@\w+|(?:\S+\s+){5})/, '')).join('\n');

/**
 * Files a line wrote (`cat > a.txt <<EOF`) and then may run some other way than by their name: moved or copied and run (`mv a.txt
 * b.sh && sh b.sh`), read into a command (`bash -c "$(cat a.txt)"`, `$(cat a.txt)`), given to cron, run by a tool that runs files by
 * their place (`npm test` after package.json, `pytest` after conftest.py, `just`): anything after them but a keeper or a look. And one
 * written into git's own folder (a hook) whatever follows. What they hold is read as commands, and is no longer data. Each once, in
 * one walk, as deep as the command that wrote it.
 */
function readWrittenScripts(into: ReadCommand): void {
  // Whether the line gives anything to cron, looked for once over the programs found so far, and on over those found since.
  let cron = false;
  let looked = 0;
  for (let at = 0; at < into.scripts.length; at += 1) {
    const script = into.scripts[at]!;
    if (into.expanded.has(script.body) || !(into.lastRun >= script.texts || /(?:^|[\\/])\.git[\\/]/.test(script.path))) continue;
    into.expanded.add(script.body);
    readDeeper(script.body, script.depth, into);
    // Given to cron (`crontab a.txt`, `crontab -`): its lines past their times.
    for (; looked < into.runs.length; looked += 1) cron ||= into.runs[looked]!.program === 'crontab';
    if (cron) readDeeper(cronCommands(script.body), script.depth, into);
  }
}

/**
 * The word after `<<` that ends a here-document, as the shell reads it: the
 * whole word up to a space or `;&|<>()`, its quotes and backslashes taken
 * off (`<<"EOF"x` ends at `EOFx`). Null for a word the shell would expand
 * (`$`, a backtick): then it is not read as a here-document at all.
 */
function heredocWord(command: string, from: number): { delimiter: string; end: number; quoted: boolean } | null {
  let at = from;
  while (command[at] === ' ' || command[at] === '\t') at += 1;
  let word = '';
  let quote = '';
  // Any quote or backslash in the word keeps the body as written; with none, the shell expands `$(...)`, backticks and `${...}` in it.
  let quoted = false;
  for (; at < command.length; at += 1) {
    const letter = command[at]!;
    if (quote) { if (letter === quote) quote = ''; else word += letter; continue; }
    if (letter === '"' || letter === "'") { quote = letter; quoted = true; continue; }
    if (letter === '\\') { at += 1; word += command[at] ?? ''; quoted = true; continue; }
    if (/[\s;&|<>()]/.test(letter)) break;
    if (letter === '$' || letter === '`') return null;
    word += letter;
  }
  return word ? { delimiter: word, end: at, quoted } : null;
}

/**
 * The commands of a line, split where a POSIX shell splits them: at `; & |`,
 * a newline, a brace standing as a word, a backtick and `$(`. Not inside
 * quotes (`psql -c "SELECT 1; TRUNCATE users"` is one command), nor at a
 * letter a backslash stands before (`\"` is no quote), nor in a `#` comment.
 * A here-document is cut out of the line and kept with its command
 * (`cat > RUNBOOK.md <<EOF ... EOF`); whether it is data or commands is for
 * the program it is given to (`readParts`). One whose end never comes is
 * none: its lines are read as commands. (A `<<` in arithmetic, `$((1<<2))`,
 * stands in a part of its own, cut at the `$(`, that keeps nothing, so what
 * follows it is read as commands too.) A backtick and `$(` run a command
 * inside double quotes too, so they split there. One walk, whatever the line.
 */
function commandSegments(command: string): Segment[] {
  const out: Segment[] = [];
  let start = 0;
  // '"', "'", or '$' for `$'...'`, where a backslash escapes.
  let quote = '';
  // The here-documents of the command being read, and those waiting for the end of the line.
  let opened: { strip: boolean; delimiter: string; quoted: boolean }[] = [];
  const waiting: { segment: Segment; strip: boolean; delimiter: string; quoted: boolean }[] = [];
  // A `$(` inside double quotes is a command of its own up to its `)`: the brackets opened since.
  const frames: { depth: number }[] = [];
  // Once one here-document never ends, the rest of the line is commands: no more are looked for.
  let unclosed = false;
  // Expansions open (`$[`, `${`), by the letters that close each: a `<<` in them shifts bits, and opens no here-document. One that
  // never closes keeps the rest of the line free of here-documents: its lines are read as commands. (In `((`, `$((` and after `let`
  // a here-document would be given to no keeper, and so read as commands anyway.)
  const closers: string[] = [];
  // The command a `$(` or a backtick was opened in, as far as it is written: given to the first command cut inside it, past a newline,
  // a brace or a comment (`bash -c "$(\ncat <<EOF`); and which of them opened it.
  let outer: string | undefined;
  let sub: '(' | '`' = '(';
  // In double quotes: the command the quoted word stands in (`echo "x $(a) $(b)"`: each `$(` in it is given to `echo`), and whether
  // a backtick in it is open.
  let dqOuter: string | undefined;
  let dqTick = false;
  // Whether the `$(` or backtick opened last is glued to the word before it.
  let glued = false;
  // Outside quotes: whether a backtick is open, so the next one closes it (`` echo `date` done ``: `done` is a word of echo's, not
  // another command run where a program stands).
  let tick = false;
  // Whether the line groups commands (`{ ...; }`, `( ... )`, `<(...)`, a function): what a group writes goes where the group's does.
  let grouped = false;
  const cut = (end: number, next: number, pipe = false): void => {
    const text = command.slice(start, end).trim();
    if (text) {
      const segment: Segment = { text, from: start + (command.slice(start, end).length - command.slice(start, end).trimStart().length) };
      if (/^\s/.test(command.slice(start, end))) segment.spaced = true;
      if (pipe) segment.pipe = true;
      if (outer !== undefined) { segment.outer = outer; segment.sub = sub; if (glued) segment.glued = true; }
      out.push(segment);
      for (const one of opened) waiting.push({ segment, ...one });
      outer = undefined;
    }
    opened = [];
    start = next;
  };
  // Cut before a `$(` or a backtick: what is written of the command so far is the one what it writes is given to.
  const open = (at: number, next: number): void => {
    // (Its space before the `$(` kept: `echo $(...)` gives an argument, `echo$(...)` makes the program word.)
    const before = command.slice(start, at).trimStart();
    cut(at, next);
    outer = before;
    sub = command[at] === '`' ? '`' : '(';
    glued = at > 0 && !/[\s;&|(<>{]/.test(command[at - 1]!);
  };
  for (let at = 0; at < command.length; at += 1) {
    const letter = command[at]!;
    if (quote === "'") { if (letter === "'") quote = ''; continue; }
    if (quote === '$') { if (letter === '\\') at += 1; else if (letter === "'") quote = ''; continue; }
    if (letter === '\\') { at += 1; continue; }
    const substitution = letter === '`' || (letter === '$' && command[at + 1] === '(');
    if (quote === '"') {
      if (letter === '"') { quote = ''; dqOuter = undefined; dqTick = false; }
      else if (letter === '$' && command[at + 1] === '(') { open(at, at + 2); outer = dqOuter ??= outer; at += 1; frames.push({ depth: 0 }); quote = ''; }
      else if (letter === '`' && dqTick) { cut(at, at + 1); dqTick = false; }
      else if (letter === '`') { open(at, at + 1); outer = dqOuter ??= outer; dqTick = true; }
      continue;
    }
    if (letter === '"' || letter === "'") { quote = letter; continue; }
    if (letter === '$' && command[at + 1] === "'") { quote = '$'; at += 1; continue; }
    if (frames.length > 0) {
      // Inside a `$(` that was in double quotes: its `)` ends it, and the double quotes go on after it.
      if (letter === '(') frames.at(-1)!.depth += 1;
      else if (letter === ')') {
        if (frames.at(-1)!.depth > 0) frames.at(-1)!.depth -= 1;
        else { frames.pop(); cut(at + 1, at + 1); quote = '"'; continue; }
      }
    }
    if (letter === '`' && tick) { cut(at, at + 1); tick = false; continue; }
    if (letter === '`') tick = true;
    if (substitution) { open(at, letter === '$' ? at + 2 : at + 1); if (letter === '$') { at += 1; if (frames.length > 0) frames.at(-1)!.depth += 1; } continue; }
    // An expansion (`$[`, `${`) opened, and closed.
    if (letter === '$' && (command[at + 1] === '[' || command[at + 1] === '{')) { closers.push(command[at + 1] === '[' ? ']' : '}'); at += 1; continue; }
    else if (closers.length > 0 && letter === closers.at(-1)) closers.pop();
    // A comment: a `#` that starts a word runs to the end of the line.
    if (letter === '#' && /^$|[\s;&|(]/.test(command[at - 1] ?? '')) {
      cut(at, at);
      const end = command.indexOf('\n', at);
      at = (end < 0 ? command.length : end) - 1;
      start = at + 1;
      continue;
    }
    // A here-document, not `<<<`; none in an expansion (`$[1<< 2 ]`, `${a[1<< 2 ]}`), nor ended by a word with a closing bracket
    // (`2]`, `2}`), which is what is left of one: its lines are read as commands.
    if (letter === '<' && command[at + 1] === '<' && command[at + 2] !== '<' && command[at - 1] !== '<' && !unclosed && closers.length === 0) {
      const strip = command[at + 2] === '-';
      const here = heredocWord(command, at + (strip ? 3 : 2));
      if (here && !/[\]}]/.test(here.delimiter)) { opened.push({ strip, delimiter: here.delimiter, quoted: here.quoted }); at = here.end - 1; continue; }
    }
    // A brace that stands as a word of its own opens or closes a block (`{ cmd; }`, PowerShell's `if (...) { cmd }`); `{}` and `${x}` are words.
    const brace = (letter === '{' || letter === '}') && /^$|[\s;]/.test(command[at - 1] ?? '') && /^$|[\s;]/.test(command[at + 1] ?? '');
    if (brace || (letter === '(' && command[at - 1] !== '$')) grouped = true;
    // A redirect: `2>&1`, `>&2`, `&>f`, `<&3`, `>|f` are no break between commands.
    if ((letter === '&' && (/[<>]/.test(command[at - 1] ?? '') || command[at + 1] === '>')) || (letter === '|' && command[at - 1] === '>')) continue;
    // A pipe sends what the command writes on to the next (`|`, `|&`); `||` runs the next only when it fails.
    if (letter === '|') { const or = command[at + 1] === '|'; cut(at, at + (or ? 2 : 1), !or); if (or) at += 1; continue; }
    if (/[;&\r]/.test(letter) || brace) { cut(at, at + 1); continue; }
    if (letter === '\n') {
      cut(at, at + 1);
      // The here-documents opened on this line: their bodies are the lines up to each one's delimiter. One whose delimiter never
      // comes is no here-document: its lines stay commands of the line.
      for (const one of waiting) {
        const lines: string[] = [];
        let from = at + 1;
        const first = from;
        let last = from;
        let ended = false;
        while (from <= command.length) {
          const end = command.indexOf('\n', from);
          const line = command.slice(from, end < 0 ? command.length : end);
          from = end < 0 ? command.length + 1 : end + 1;
          if ((one.strip ? line.replace(/^\t+/, '') : line) === one.delimiter) { ended = true; break; }
          lines.push(line);
          last = Math.min(from, command.length);
        }
        if (!ended) { unclosed = true; break; }
        one.segment.body = (one.segment.body === undefined ? '' : `${one.segment.body}\n`) + lines.join('\n');
        // What the shell runs as it writes the body (`$(...)`, a backtick, `${x:=$(...)}`, `$[...]`): its body is no data.
        if (!one.quoted && expansions(lines.join('\n')).length > 0) one.segment.expands = true;
        (one.segment.spans ??= []).push([first, last]);
        at = Math.min(from, command.length) - 1;
        start = at + 1;
      }
      waiting.length = 0;
    }
  }
  cut(command.length, command.length);
  if (grouped) for (const segment of out) segment.grouped = true;
  return out;
}

/** The commands of cmd's text: split at `&`, `|` and a newline outside `"`; a `^` before a letter is taken off (`d^el` is `del`). */
function cmdSegments(text: string): Segment[] {
  const out: Segment[] = [];
  let current = '';
  let quoted = false;
  const cut = (pipe = false): void => { const one = current.trim(); if (one) out.push(pipe ? { text: one, pipe, literal: true } : { text: one, literal: true }); current = ''; };
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]!;
    if (letter === '^' && at + 1 < text.length) { current += text[at + 1]; at += 1; continue; }
    if (letter === '"') quoted = !quoted;
    if (!quoted && letter === '|') { const or = text[at + 1] === '|'; cut(!or); if (or) at += 1; continue; }
    if (!quoted && /[&\n\r]/.test(letter)) { cut(); continue; }
    current += letter;
  }
  cut();
  return out;
}

/** The line with the here-documents that are only data taken out: what is read as commands by any rules. */
function withoutData(command: string, read: ReadCommand): string {
  if (read.data.length === 0) return command;
  // One walk over the line, leaving out each span (they come in the order the line was read, and do not overlap). (Data is found
  // only on a line that runs nothing: no script written on it is run by it.)
  const kept: string[] = [];
  let from = 0;
  for (const [first, last] of [...read.data].sort((one, other) => one[0] - other[0])) {
    if (first < from) continue;
    kept.push(command.slice(from, first));
    from = last;
  }
  kept.push(command.slice(from));
  return kept.join('');
}

/**
 * Which shell a command may run under: only a POSIX shell (`posix`: bash,
 * zsh on this Linux or Mac daemon), or perhaps cmd too (`any`: this daemon
 * on Windows, whose shell is COMSPEC's cmd.exe, and any command sent to
 * another machine, a sidecar, which on Windows runs it with `cmd.exe /C`).
 */
export type CommandShell = 'posix' | 'any';

/** The shell of this daemon's own commands. */
const localShell = (): CommandShell => (process.platform === 'win32' ? 'any' : 'posix');

/** The shell a command tool's call runs under: another machine's (`target`) may be Windows. */
function commandShell(params: Record<string, unknown>): CommandShell {
  return typeof params.target === 'string' && params.target.trim() !== '' ? 'any' : localShell();
}

/** Whether a line leaves a quote open by a POSIX shell's rules: no POSIX shell would run it, so it is meant for another. */
function posixQuoteLeftOpen(command: string): boolean {
  let quote = '';
  for (let at = 0; at < command.length; at += 1) {
    const letter = command[at]!;
    if (quote === "'") { if (letter === "'") quote = ''; continue; }
    if (letter === '\\') { at += 1; continue; }
    if (quote === '"') { if (letter === '"') quote = ''; continue; }
    if (letter === '"' || letter === "'") quote = letter;
  }
  return quote !== '';
}

/** How many readings of the last lines are kept: the checks on one command (a delete, a payment, a guard) each ask for its reading. */
const READS_KEPT = 4;
/** The last lines read, newest first, each with the shell it was read for and its reading (read-only: it is shared). */
const readsKept: { command: string; shell: CommandShell; read: ReadCommand }[] = [];
/** How many lines were read (not taken from `readsKept`), for tests. */
let commandReads = 0;
export const __commandReadsForTests = (): number => commandReads;
export const __readCommandForTests = (command: string, shell: CommandShell): ReadCommand => readCommand(command, shell);

/**
 * The most parts a reading has that is made read-only. Freezing a list costs about as much as reading the line it came from,
 * and makes the list slower to read after (Bun), so a reading longer than any line written by hand is kept as it is: no caller
 * changes a reading, and one that did would throw on every short line its tests give it.
 */
const FROZEN_MAX = 256;

/**
 * What a line runs (`readLine`), read once for the checks on it: the reading depends on nothing but the line and the shell, so
 * one of the last lines read is given again, the same reading, shared and never to be changed (`FROZEN_MAX`).
 */
function readCommand(command: string, shell: CommandShell = localShell()): ReadCommand {
  const at = readsKept.findIndex((one) => one.shell === shell && one.command === command);
  const fresh = (): ReadCommand => { const read = readLine(command, shell); return read.texts.length <= FROZEN_MAX ? frozen(read) : read; };
  const kept = at >= 0 ? readsKept.splice(at, 1)[0]! : { command, shell, read: fresh() };
  readsKept.unshift(kept);
  if (readsKept.length > READS_KEPT) readsKept.length = READS_KEPT;
  return kept.read;
}

/** A value with every object, list, map and set in it made read-only: a change to one throws (strict mode), a map's or set's too. */
function frozen<T>(value: T): T {
  const refuse = (): never => { throw new TypeError('a reading of a line is read-only'); };
  const pending: unknown[] = [value];
  const seen = new Set<object>();
  while (pending.length > 0) {
    const one = pending.pop();
    if (typeof one !== 'object' || one === null || seen.has(one)) continue;
    seen.add(one);
    if (one instanceof Map || one instanceof Set) {
      for (const change of one instanceof Map ? ['set', 'delete', 'clear'] : ['add', 'delete', 'clear']) Object.defineProperty(one, change, { value: refuse });
      for (const inner of one.values()) pending.push(inner);
    } else {
      for (const inner of Object.values(one)) pending.push(inner);
    }
    Object.freeze(one);
  }
  return value;
}

/**
 * What a line runs, read anew. By a POSIX shell's rules; and
 * by cmd's too (where `'` and `#` are plain letters and `^` escapes) when
 * the line may run under cmd, or shows cmd's own writing (a caret, a
 * `%VARIABLE%`), or leaves a quote open that no POSIX shell would run. What
 * either reading finds counts; cmd's reading leaves out the here-documents
 * the POSIX reading found to be data. It reads nothing but the line and the
 * shell given (no clock, setting, file or platform), so `readCommand` keeps it.
 */
function readLine(command: string, shell: CommandShell): ReadCommand {
  commandReads += 1;
  const into = newRead();
  // A Windows path (`C:\Windows\...`, `.\tools\x.exe`, `\\server\share`) is cmd's writing too: a POSIX shell would take its
  // backslashes off.
  into.cmdToo = shell === 'any' || /\^./.test(command) || /%\w+%/.test(command) || /[A-Za-z]:\\|(?:^|[\s"'])\.{1,2}\\|\\\\\w/.test(command) || posixQuoteLeftOpen(command);
  const segments = commandSegments(command);
  readParts(segments, 0, into);
  readWrittenScripts(into);
  if (into.cmdToo) {
    // What cmd's rules split differently is read again; what both split alike is read once, unless it holds a backslash, which cmd
    // reads as a letter.
    const read = new Set(segments.map((one) => one.text));
    // (A command that what is read anew pipes into is read with it, to be given what it is sent.)
    const fresh = cmdSegments(withoutData(command, into));
    const kept: boolean[] = [];
    for (const [at, one] of fresh.entries()) kept.push(!read.has(one.text) || one.text.includes('\\') || (at > 0 && fresh[at - 1]!.pipe === true && kept[at - 1]!));
    readParts(fresh.filter((_, at) => kept[at]), 0, into);
  }
  return into;
}

/**
 * A part, and every command it runs inside it: `bash -c "npm install x"`
 * is read as `npm install x` too, also past `sudo -u root`, `env`, a full
 * path, cmd's `/c`, PowerShell's `-Command` and `-EncodedCommand`, `eval`,
 * `ssh host`, `docker exec`.
 */
export function commandUnwrapped(part: string): string[] {
  const into = newRead();
  readParts([{ text: part }], 0, into);
  return into.texts;
}

/** Every program a command line runs, each read past what only runs it. */
export function invocations(command: string): Invocation[] {
  // A copy: the reading is shared and read-only.
  return readCommand(command).runs.map((run) => ({ ...run, args: [...run.args] }));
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
const DELETE_PROGRAMS = new Set(['rm', 'rmdir', 'unlink', 'remove-item', 'erase', 'rd', 'clear-recyclebin', 'shred', 'srm', 'rimraf', 'del', 'del-cli', 'trash', 'trash-put', 'sdelete', 'sdelete64', 'dropdb', 'dropuser']);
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
  // ripgrep runs its `--pre` program on every file it searches (`rg --pre rm x .`).
  if (program === 'rg') {
    const at = args.findIndex((word) => word === '--pre' || word.startsWith('--pre='));
    const pre = at < 0 ? undefined : args[at]!.startsWith('--pre=') ? args[at]!.slice('--pre='.length) : args[at + 1];
    if (pre && invocationDeletes({ program: programName(pre), args: ['file'] })) return true;
  }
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
    // What a tool deletes by an option of its own.
    case 'find':
      return args.includes('-delete');
    case 'rsync':
      return args.some((word) => word.startsWith('--delete') || word === '--remove-source-files');
    case 'robocopy':
      return args.some((word) => /^\/(?:MIR|PURGE|MOV|MOVE)$/i.test(word));
    case 'msiexec':
      return args.some((word) => /^\/(?:x|uninstall)$/i.test(word));
    case 'schtasks':
      return args.some((word) => /^\/delete$/i.test(word));
    case 'net': case 'net1':
      return /^(?:user|share|localgroup|group|use)$/i.test(positionals(args)[0] ?? '') && args.some((word) => /^\/delete$/i.test(word));
    case 'wmic':
      return args.some((word) => /^delete$/i.test(word));
    case 'dd':
      return args.some((word) => word.startsWith('of='));
    case 'git': {
      // Past git's own options (`-C repo`, `-c key=value`, `--git-dir=...`): what throws work away.
      const [verb = '', ...rest] = positionals(args, ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);
      const after = args.slice(args.indexOf(verb) + 1);
      // (`git clean -n` and `--dry-run` only list, unless forced too.)
      const dryRun = after.some((word) => word === '--dry-run' || /^-[a-df-zA-Z]*n[A-Za-z]*$/.test(word)) && !after.some((word) => word === '--force' || /^-[A-Za-z]*f/.test(word));
      return (verb === 'clean' && !dryRun) || verb === 'rm'
        || (verb === 'reset' && after.includes('--hard')) || (verb === 'checkout' && after.includes('--') && rest.length > 0)
        || (verb === 'branch' && after.some((word) => /^-[A-Za-z]*D[A-Za-z]*$/.test(word))) || (verb === 'stash' && /^(?:drop|clear)$/.test(rest[0] ?? ''));
    }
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

/**
 * What a call runs, to judge whether it deletes, pays or lowers a guard: a
 * command tool's text, or a program started with arguments, which is a
 * command by another name (`callActs`): `netsh.exe` with `advfirewall set
 * ... off`. (Kept apart from `commandText`, which also says a command's
 * output was read: opening an app is not that.)
 */
export function callCommand(toolName: string, params: Record<string, unknown>): string {
  if (toolName !== 'desktop_launch_app') return commandText(toolName, params);
  // An app opened plainly (no arguments, not a shell or an installer) runs nothing more than the app.
  if (plainAppOpen(toolName, params)) return '';
  const program = typeof params.executable === 'string' ? params.executable : '';
  // The words are handed to the program as they are, by no shell: each is quoted again, so a `;` in a file's name stays in it.
  const given = typeof params.args === 'string' ? commandWords(params.args) : Array.isArray(params.args) ? params.args.filter((item): item is string => typeof item === 'string') : [];
  return program ? asCommand([program, ...given]) : '';
}

/**
 * Whether one program started with its words deletes, read program by
 * program (a shell it starts, `cmd /c ...`, is read inside): not split at a
 * break in a word, and not by the reader of the whole text, which a file's
 * name can fool.
 */
function commandDeletesByProgram(command: string): boolean {
  if (!command.trim()) return false;
  const into = newRead();
  readParts([{ text: command }], 0, into);
  return readDeletes(into);
}

/** Whether what a line runs removes something: a command inside another read whole as well (an encoded `ri x`, `[IO.Directory]::Delete(...)`), and each program. */
function readDeletes(read: ReadCommand): boolean {
  // A line nested deeper than it is read, or given in a form too long to read: what it runs is not known, so it is held to be a delete.
  return read.unread || read.removes || read.inner.some(textDeletes) || read.runs.some(invocationDeletes) || inlineCode(read.runs).some((code) => INLINE_DELETES.test(code));
}

/** Whether a text removes something by the common words and methods that do (`DELETES`), or throws away history on the other side. */
const textDeletes = (text: string): boolean => DELETES.some((pattern) => pattern.test(text)) || pushThrowsAway(text);

/** What can be told from the call itself, without asking any machine: it deletes, or it pays. */
export function callDeletesOrPays(toolName: string, params: Record<string, unknown>, categories: readonly ActionCategory[]): boolean {
  if (categories.some((category) => STILL_ASKED.has(category))) return true;
  const command = callCommand(toolName, params);
  // A program started with arguments is read program by program only: its arguments are mostly a file's name,
  // where the reader of the whole text would take `Fattura (del 12 marzo).pdf` for a `del`.
  const deletes = toolName === 'desktop_launch_app' ? commandDeletesByProgram(command) : commandDeletes(command, commandShell(params));
  if (deletes || commandPays(command, commandShell(params))) return true;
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
 * words that name that guard (`GUARD_WORDS`), never by the kind alone.
 */
const SECURITY_SETTING = /\b(?:firewall|advfirewall|NetFirewall\w*|MpPreference|LSQuarantine|clamav\S*|clamd|falcon-sensor|Defender|antivirus|ExecutionPolicy|EnableLUA|ConsentPromptBehavior\w*|PromptOnSecureDesktop|UAC|\w*SmartScreen\w*|spctl|gatekeeper|csrutil|setenforce|selinux|apparmor|ufw|iptables|ip6tables|nftables|nft|pfctl|socketfilterfw|TamperProtection|DisableRealtimeMonitoring|portproxy|com\.apple\.alf)\b/i;

/** Whether a command changes a setting that guards the machine. */
export function commandSecurity(command: unknown): boolean {
  // (A look at the firewall or the virus guard, `Get-NetFirewallProfile`, `Get-MpPreference`, changes none: its name is taken out first.)
  return typeof command === 'string' && SECURITY_SETTING.test(command.replace(/\bGet-(?:NetFirewall\w*|MpPreference|MpComputerStatus|MpThreat\w*)\b/gi, ''));
}

/** The guards of the machine, each one said by name in the question a change of it brings. */
export type GuardKind = 'firewall' | 'antivirus' | 'scripts' | 'uac' | 'apps' | 'sip' | 'mac' | 'admins' | 'audit' | 'remote' | 'disk' | 'boot' | 'guard';

/** Which guard a command's or a setting's text is about, by the names the system uses for it. */
const GUARD_KIND_OF: readonly (readonly [GuardKind, RegExp])[] = [
  ['firewall', /firewall|\bufw\b|iptables|ip6tables|nftables|\bnft\b|pfctl|socketfilterfw|portproxy|\bMpsSvc\b|com\.apple\.alf/i],
  ['antivirus', /MpPreference|Defender|clamav|clamd|falcon-sensor|antivirus|TamperProtection|DisableRealtimeMonitoring|\bWinDefend\b|SecurityHealthService|\bwscsvc\b|\bSense\b/i],
  ['scripts', /ExecutionPolicy/i],
  ['uac', /EnableLUA|ConsentPromptBehavior|PromptOnSecureDesktop|\bUAC\b/i],
  ['apps', /SmartScreen|\bspctl\b|gatekeeper|LSQuarantine/i],
  ['sip', /csrutil/i],
  ['mac', /setenforce|selinux|apparmor/i],
  ['audit', /\bauditd\b/i],
];

/** The guards a text is about; a change to a guard that none of them names is `guard`. */
function guardKindsIn(text: string): GuardKind[] {
  const kinds = GUARD_KIND_OF.filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind);
  return kinds.length > 0 ? kinds : ['guard'];
}

/** The guards a settings call is about, read from what it was called with. */
export function settingGuards(params: Record<string, unknown>): GuardKind[] {
  const text = JSON.stringify(params);
  return SECURITY_SETTING.test(text) ? guardKindsIn(text) : [];
}

/** A part that changes a setting or a service by the system's own tool for it, in any hive, or a tool that is itself a guard of the machine. */
const GUARD_CHANGE = new RegExp(`${BEFORE_PROGRAM}(?:reg(?:\\.exe)?\\s+(?:add|delete)\\b|(?:Set|New|Remove)-ItemProperty\\b|(?:Set|Add|Remove)-MpPreference\\b|Set-ExecutionPolicy\\b|(?:Set|New|Remove|Disable|Enable)-NetFirewall\\w*|netsh(?:\\.exe)?\\s|wmic(?:\\.exe)?\\s|sc(?:\\.exe)?\\s+(?:stop|config|delete)\\b|(?:Stop|Disable)-Service\\b|Set-Service\\b.*-(?:StartupType\\s+Disabled|Status\\s+Stopped)\\b|net1?(?:\\.exe)?\\s+stop\\b|service\\s+\\S+\\s+(?:stop|disable)\\b|systemctl\\s+(?:stop|disable|mask)\\b|launchctl\\s+(?:unload|bootout|disable)\\b|defaults\\s+write\\b|(?:ufw|iptables|ip6tables|nft|pfctl|spctl|csrutil|setenforce)\\b|\\S*socketfilterfw\\b)`, 'i');

/** The services that are the guards themselves, by the names the system stops them under. */
const GUARD_SERVICE = /\b(?:WinDefend|MpsSvc|mpssvc|SecurityHealthService|wscsvc|Sense|firewalld|ufw|apparmor|auditd)\b/i;

/**
 * What only reads a guard, or raises it: `ufw status`, `iptables -L`,
 * `csrutil status`, `ufw enable`, `setenforce 1`. Read on the program with
 * what only runs it taken off; each is the whole command, so a change put
 * beside it is still read as one.
 */
const GUARD_READS_OR_RAISES: readonly RegExp[] = [
  /^ufw\s+(?:status|show|enable|reload|version|--version|--help|help|app\s+(?:list|info))\b/i,
  // A rule that shuts something out, or a default that does: `ufw deny 23/tcp`, `ufw default deny incoming`. (`ufw limit` allows.)
  /^ufw\s+(?:--force\s+)?(?:(?:insert\s+\d+\s+)?(?:deny|reject)\b|default\s+(?:deny|reject)\s+(?:incoming|outgoing|routed)\s*$)/i,
  // Options with no file (`-f` reads one and runs it), then a listing.
  /^nft\s+(?:-[a-eg-hj-zA-EG-HJ-Z]+\s+)*list\b/,
  /^csrutil\s+(?:status|enable)\s*$/i,
  /^spctl\s+(?:--status|--assess|-a|--master-enable|--global-enable)\b(?!.*\s--(?:add|disable|master-disable|global-disable))/,
  /^setenforce\s+(?:1|enforcing)\s*$/i,
  /^netsh\s+advfirewall\s+(?:show|export)\b|^netsh\s+advfirewall\s+firewall\s+show\b/i,
  /^socketfilterfw\s+--get\w*(?:\s+--get\w*)*\s*$/,
  /^set-netfirewallprofile(?:\s+-profile\s+[\w,]+)?\s+-enabled\s+(?:true|1|\$true)(?:\s+-profile\s+[\w,]+)?\s*$/i,
  /^set-mppreference(?:\s+-Disable\w+\s+(?:\$false|false|0))+\s*$/i,
];

/**
 * `pfctl -s rules`, `pfctl -sr -v`, `pfctl -e`: a look, or pf turned on, and nothing else. pfctl does every
 * flag it is given in one run, so `pfctl -s info -d` turns it off: any other flag, also in a cluster, is a change.
 */
function pfctlLooks(run: Invocation): boolean {
  if (run.program !== 'pfctl' || run.args.length === 0) return false;
  for (let at = 0; at < run.args.length; at += 1) {
    const word = run.args[at]!;
    if (word === '-s') at += 1;
    else if (!/^-(?:s[a-zA-Z]+|[vngqe]+)$/.test(word)) return false;
  }
  return true;
}

/**
 * `Set-ExecutionPolicy` that changes nothing for the machine: Restricted or AllSigned anywhere (they raise it), or
 * RemoteSigned for this user or this window only (`-Scope CurrentUser`, `-Scope Process`), the usual setup for a
 * developer. Unrestricted or Bypass, or RemoteSigned for the whole machine, is a change of what scripts may run.
 */
function executionPolicyStaysHere(run: Invocation): boolean {
  if (run.program !== 'set-executionpolicy') return false;
  const policy = (valuesOf(run.args, /^-ExecutionPolicy$/i)[0] ?? positionals(run.args, ['-Scope', '-ExecutionPolicy'])[0] ?? '').toLowerCase();
  const scope = (valuesOf(run.args, /^-Scope$/i)[0] ?? 'localmachine').toLowerCase();
  // (For this window only, `-Scope Process`, any policy ends with the window: the usual line of an installer, `Bypass -Scope Process`.)
  return policy === 'restricted' || policy === 'allsigned' || scope === 'process' || (policy === 'remotesigned' && scope === 'currentuser');
}

/**
 * `iptables -A INPUT -p tcp --dport 23 -j DROP`, `iptables -P INPUT DROP`: a rule added that drops or rejects, or a chain's policy
 * set to drop. (iptables does one command a run: `-A` with `-F` is refused.)
 */
function iptablesRaises(run: Invocation): boolean {
  if (run.program !== 'iptables' && run.program !== 'ip6tables') return false;
  const { args } = run;
  const target = valuesOf(args, /^(?:-j|--jump)$/);
  if (args.some((word) => /^(?:-A|-I|--append|--insert)$/.test(word))) return target.length > 0 && target.every((one) => /^(?:DROP|REJECT)$/.test(one));
  const policy = args.indexOf('-P') >= 0 ? args.indexOf('-P') : args.indexOf('--policy');
  return policy >= 0 && /^(?:DROP|REJECT)$/.test(args[policy + 2] ?? '') && target.length === 0;
}

/** `New-NetFirewallRule ... -Action Block`: a Windows rule that blocks, by its own words (not a name that says so), and is on. */
function firewallRuleBlocks(run: Invocation): boolean {
  if (run.program !== 'new-netfirewallrule') return false;
  const actions = valuesOf(run.args, /^-Action$/i);
  return actions.length > 0 && actions.every((action) => /^Block$/i.test(action)) && valuesOf(run.args, /^-Enabled$/i).every((value) => !/^(?:False|0|\$false)$/i.test(value));
}

/** `iptables -L`, `iptables -t nat -nvL INPUT`: a look and nothing else (every word a listing option, a table or a chain's name). */
function iptablesLists(run: Invocation): boolean {
  if (run.program !== 'iptables' && run.program !== 'ip6tables') return false;
  for (let at = 0; at < run.args.length; at += 1) {
    const word = run.args[at]!;
    if (word === '-t' || word === '--table') at += 1;
    else if (!/^-[nvx]*[LS]?[nvx]*$|^--(?:list(?:-rules)?|line-numbers|numeric|verbose|exact)$|^[A-Z][A-Z0-9_-]*$/.test(word)) return false;
  }
  return true;
}

/** A group whose members may do anything on the machine, by name (also as Windows names it in other languages) or by its well-known SID. */
const ADMIN_GROUP = /^(?:sudo|wheel|admin|admins|administrators?|administratoren|administrateurs|administradores|amministratori|administratorer|administrat\u00f6rer|administratorzy|beheerders|\u0430\u0434\u043c\u0438\u043d\u0438\u0441\u0442\u0440\u0430\u0442\u043e\u0440\u044b|root|domain admins|enterprise admins|\*?S-1-5-32-544|S-1-5-21-[\d-]+-(?:512|519))$/i;
/** The files that say who may do anything: sudoers, doas, the groups and the accounts. */
const ACCOUNT_FILE = /^(?:\/private)?(?:\/usr\/local)?\/etc\/(?:sudoers(?:\.d)?(?:\/|$)|doas\.conf$|group$|gshadow$|passwd$|shadow$)/;
/** The same, written anywhere in a part (code given inline). */
const ACCOUNT_FILE_IN = /(?:^|[\s"'=>(:])(?:\/private)?(?:\/usr\/local)?\/etc\/(?:sudoers(?:\.d)?\b|doas\.conf\b|group\b|gshadow\b|passwd\b|shadow\b)/;
/** The files of the other guards: the firewall's rules, SELinux's switch, the audit rules. */
const GUARD_FILES: readonly (readonly [GuardKind, RegExp])[] = [
  ['firewall', /^\/etc\/(?:ufw\/|default\/ufw$|pf\.conf$|pf\.anchors\/|nftables\.conf$|sysconfig\/ip6?tables$|firewalld\/|iptables\/)/],
  ['mac', /^\/etc\/selinux\/config$|^\/sys\/fs\/selinux\/enforce$|^\/etc\/apparmor\.d\//],
  ['audit', /^\/etc\/audit\//],
  // How sudo, su and the log-in check a password: a line written there (`auth sufficient pam_permit.so`) lets anybody do anything.
  ['admins', /^\/etc\/pam\.d\//],
];

/** The longest folder kept: every file that says who may do anything, or guards the machine, is much nearer the root than this. */
const FOLDER_MAX = 1024;

/** A path as the system reads it, from the folder `cd` went to: `//` and `/./` are one slash, `..` goes up. */
function plainPath(word: string, folder = ''): string {
  const whole = word.startsWith('/') || word.startsWith('~') || !folder ? word : `${folder}/${word}`;
  const steps: string[] = [];
  for (const step of whole.split('/')) {
    const last = steps.at(-1);
    // `..` takes off a folder named before it; at `/` it stays at `/`; past where a relative path or a home starts (`../..`,
    // `~/../..`) it is kept, since where that leads is not known here.
    if (step === '..' && last !== undefined && last !== '..' && !(steps.length === 1 && (last === '' || last.startsWith('~')))) steps.pop();
    else if (step === '..' && steps.length === 1 && last === '') continue;
    else if (step !== '.' && (step !== '' || steps.length === 0)) steps.push(step);
  }
  return steps.join('/') || '/';
}

/** Whether a path, as written, is one of the files that say who may do anything (a bare `sudoers` is, wherever it is). */
/**
 * Whether a path, as written, is one of the files that say who may do anything: by its whole path, or, written from a folder not
 * known (no `cd` before it, or one to a folder not read), one that would be from `/etc` or `/` (`sudoers`, `sudoers.d/eve`,
 * `etc/passwd`). (`roles/base/files/sudoers` is a copy kept in a project.)
 */
const isAccountFile = (path: string): boolean => ACCOUNT_FILE.test(path) || (!path.startsWith('/') && !UNRESOLVED.test(path) && (ACCOUNT_FILE.test(plainPath(path, '/etc')) || ACCOUNT_FILE.test(plainPath(path, '/'))));

/** A path the system reads by what is not on the line: a variable, a wildcard, braces, a home (`$F`, `/etc/sudoers.?/x`, `{a,b}`, `~root/..`). */
const UNRESOLVED = /[$`*?[{~]/;
/**
 * A path not read on the line that may be one of the files that say who may do anything: it names one (`/etc/sudoers.?/x`), or what is
 * written into it is a grant (`tee $F` with `eve ALL=(ALL) ALL`). The owner's own home (`~/`, `$HOME/`, `${HOME}/`; not `~root`)
 * holds none of them: a path in it counts only when the rest names one, or leaves it (`..`) or is itself not read.
 */
function mayBeAccountFile(file: string, content: string | null): boolean {
  const home = /^(?:~|\$HOME|\$\{HOME\})\//.exec(file);
  const rest = home ? file.slice(home[0].length) : file;
  if (home && !UNRESOLVED.test(rest) && !/(?:^|\/)\.\.(?:\/|$)/.test(rest)) return NAMES_ACCOUNTS.test(rest);
  return UNRESOLVED.test(file) && (NAMES_ACCOUNTS.test(file) || grantsLike(content));
}

/** A path that names, in what is written of it, a folder or a file that says who may do anything. */
const NAMES_ACCOUNTS = /(?:^|\/)etc(?:\/|$)|sudoers|doas|passwd|shadow|(?:^|\/)group(?:$|[^\w])/;
/** Content that reads as a grant: a sudoers line (`eve ALL=(ALL) ALL`, `%wheel ...`), a doas rule, an admin group's line. */
/** The last content read for a grant, and the answer: a line writes the same text into many files (`| tee a | tee b ...`) in one walk. */
let grantsSeen: { content: string; grants: boolean } | null = null;
const grantsLike = (content: string | null): boolean => {
  if (content === null) return false;
  if (grantsSeen?.content !== content) grantsSeen = { content, grants: grantsIn(content) };
  return grantsSeen.grants;
};
const grantsIn = (content: string): boolean => content.replace(/\\n/g, '\n').split(/\r?\n/).some((line) => !SHELL_SETTING.test(line) && GRANT_LINE.test(line));
/**
 * A grant as sudoers, doas or the group file write it: `eve ALL=(ALL) NOPASSWD: ALL`, `%wheel ALL=(ALL) ALL`, `eve host1,host2 = /bin/x`,
 * `permit nopass eve`, `sudo:x:27:eve`. (`export PATH=...`, `alias ll=...` are a shell's own settings: `SHELL_SETTING`.)
 */
const GRANT_LINE = /^\s*(?:%?[A-Za-z_][\w.-]*\s+[\w.,!*%+-]+\s*=\s*(?:\([^)]*\)|[A-Z_]+:|ALL\b|\/|!)|permit\s|(?:sudo|wheel|admin|root)\s*:[^:]*:\d*:)/;
const SHELL_SETTING = /^\s*(?:export|alias|set|setenv|declare|typeset|local|readonly|unset|source|\.)\s/;

/** Programs that write the file they are given (any of their files); and those that copy to the last one. */
const WRITES_ITS_FILES = new Set(['tee', 'sponge', 'sudoedit', 'vi', 'vim', 'nvim', 'nano', 'emacs', 'ed', 'truncate', 'set-content', 'add-content', 'out-file', 'vigr', 'vipw']);
const COPIES_TO_LAST = new Set(['cp', 'mv', 'install', 'ln', 'rsync', 'copy-item', 'move-item']);

/** The words of a program, without what is read in by `<` (no file it is given to write). */
const withoutInput = (args: readonly string[]): string[] => args.filter((word, at) => !/^\d?<$/.test(word) && !/^\d?<$/.test(args[at - 1] ?? '') && !/^\d?</.test(word));

/**
 * The files a part writes, as the system reads their paths from `folder`: a
 * redirect (`> f`, `>> f`), a program that writes its files (`tee`, an
 * editor), the last file of a copy (never `install -d`), `dd of=`, and an
 * editor in place (`sed -i`, `perl -i`, `awk -i inplace`, `patch`).
 */
function writtenFiles(run: Invocation | null, text: string, folder: string): string[] {
  const out: string[] = [];
  for (const redirect of unquoted(text).matchAll(/(?:^|[^>\d])(?:\d|&)?>{1,2}\|?\s*["']?([^\s"';&|<>]+)/g)) out.push(redirect[1]!);
  // `>&file`, `2>&file`: both outputs into a file (not `>&2`, `>&-`).
  for (const redirect of unquoted(text).matchAll(/(?:^|[^>\d])\d?>&\s*["']?([^\s\d"';&|<>-][^\s"';&|<>]*)/g)) out.push(redirect[1]!);
  if (run) {
    const { program } = run;
    const args = withoutInput(run.args);
    const files = positionals(args);
    if (WRITES_ITS_FILES.has(program)) out.push(...files);
    else if (COPIES_TO_LAST.has(program) && !(program === 'install' && args.includes('-d')) && files.length >= 2) out.push(files.at(-1)!);
    else if (program === 'dd') out.push(...args.filter((word) => word.startsWith('of=')).map((word) => word.slice(3)));
    else if ((program === 'sed' || program === 'perl') && args.some((word) => /^-[A-Za-z]*i/.test(word) || word.startsWith('--in-place'))) out.push(...files);
    else if ((program === 'awk' || program === 'gawk') && args.some((word, at) => word === '-i' && args[at + 1] === 'inplace')) out.push(...files);
    else if (program === 'patch' && files[0] !== undefined) out.push(files[0]);
  }
  // Read from the folder the program is run in, where what ran it set one (`sudo -D /etc tee sudoers.d/x`).
  const from = run?.chdir === undefined ? folder : plainPath(run.chdir, folder);
  return out.map((file) => plainPath(file, from));
}

/** The options of usermod and useradd that take a value: what is left after them is the account. */
const USERMOD_VALUES = ['-G', '-g', '-u', '-d', '-s', '-c', '-e', '-f', '-k', '-p', '-l', '-K', '-R', '-P', '-Z', '--groups', '--gid', '--uid', '--home', '--shell', '--comment', '--expiredate', '--inactive', '--login', '--password', '--root', '--prefix'];

/** The value after one of the named options (`-Member leo`, `-a leo`), each of them. */
const valuesOf = (args: readonly string[], names: RegExp): string[] => args.flatMap((word, at) => (names.test(word) && args[at + 1] !== undefined ? [args[at + 1]!] : []));

/**
 * Who what is written into a file of accounts makes an administrator, line
 * by line: a sudoers grant to one user (`leo ALL=(ALL) ALL`), a doas rule
 * for one user (`permit nopass leo`), an admin group's line
 * (`sudo:x:27:leo,anna`). Any other line that grants something (a `%group`,
 * an alias, `Defaults`, an `#include`) or cannot be read, and a write whose
 * content is not given on the line (an editor, a copy, a script), adds
 * somebody unknown (`''`), whom no words of the owner's name.
 */
/** What `echo` or `printf` writes: its words up to its redirect (`>> /etc/group`), without its own options (`-e`, `-n`). */
const echoed = (args: readonly string[]): string => {
  const until = args.findIndex((word) => /^\d?>/.test(word));
  return (until < 0 ? args : args.slice(0, until)).filter((word) => !/^-[neE]+$/.test(word)).join(' ');
};

let accountsSeen: { content: string; accounts: string[] } | null = null;
function accountsGranted(content: string | null): string[] {
  if (content === null) return [''];
  if (accountsSeen?.content === content) return [...accountsSeen.accounts];
  const accounts = accountsIn(content);
  accountsSeen = { content, accounts };
  return [...accounts];
}

function accountsIn(content: string): string[] {
  const accounts: string[] = [];
  // An escape a shell turns into another letter or a line (`\x0a`, `\012`, `\r`, PowerShell's backtick): what it writes is not read here.
  if (/\\(?:x[0-9a-fA-F]|[0-7]|r|e|c|u|U)|`[nr0]/.test(content)) return [''];
  for (const raw of content.replace(/\\n/g, '\n').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || (line.startsWith('#') && !/^#include/.test(line))) continue;
    const sudoers = /^([A-Za-z_][\w.-]*)\s+\S+\s*=/.exec(line);
    const doas = /^permit\s+(?:(?:nopass|persist|keepenv|nolog)\s+)*([A-Za-z_][\w.-]*)(?:\s|$)/.exec(line);
    const group = /^([\w-]+):[^:]*:\d*:([\w.,-]*)$/.exec(line);
    if (sudoers) accounts.push(sudoers[1]!);
    else if (doas) accounts.push(doas[1]!);
    else if (group) { if (ADMIN_GROUP.test(group[1]!)) accounts.push(...group[2]!.split(',').filter(Boolean)); }
    else accounts.push('');
  }
  return accounts.length > 0 ? accounts : [''];
}

/**
 * Who a program, as run, makes an administrator of the machine, or null when
 * it makes nobody one. `''` is somebody the command does not say (`visudo`,
 * a copy of sudoers): no words of the owner's name them. `written`: the files
 * it writes; `fed`: what is fed into it (its here-document, or what is piped in).
 */
function adminsMade(run: Invocation, text: string, written: readonly string[], fed: string | null): string[] | null {
  const { program } = run;
  const args = withoutInput(run.args);
  const words = positionals(args);
  // What this write puts there: what `echo`/`printf` writes by its redirect, or what is fed into `tee`.
  const content = /^(?:echo|printf|write-output)$/.test(program) ? echoed(args) : WRITES_ITS_FILES.has(program) ? fed : null;
  // A path not read on the line (`tee $F`, `tee /etc/sudoers.?/x`, `cd $D && tee sudoers.d/x`) is held to be one of them when it names
  // one, or what is written into it is a grant.
  if (written.some((file) => isAccountFile(file) || mayBeAccountFile(file, content))) return accountsGranted(content);
  // Code given inline that opens one of them to write: who it adds is not read.
  if (INTERPRETERS.has(program) && ACCOUNT_FILE_IN.test(plainPath(text)) && /['"](?:a|w|r\+|a\+|w\+)['"]|appendFile|writeFile|>>|File\.(?:write|open)/.test(text)) return [''];
  const some = (made: boolean, accounts: readonly string[]): string[] | null => (made ? (accounts.length > 0 ? [...accounts] : ['']) : null);
  switch (program) {
    case 'net': case 'net1':
      // `net localgroup administrators leo /add`, `net group "Domain Admins" leo /add /domain`.
      return some(/^(?:localgroup|group)$/i.test(words[0] ?? '') && ADMIN_GROUP.test(words[1] ?? '') && args.some((word) => /^\/add$/i.test(word)), words.slice(2).filter((word) => !word.startsWith('/')));
    case 'add-localgroupmember': case 'add-adgroupmember':
      return some(args.some((word) => ADMIN_GROUP.test(word)), valuesOf(args, /^-Members?$/i).flatMap((list) => list.split(/\s*,\s*/)));
    case 'usermod': case 'useradd': {
      // Taken out of a group (`usermod -rG sudo leo`) is no admin made. (useradd's `-r` makes a system account.)
      if (program === 'usermod' && args.some((word) => /^-[A-Za-z]*r[A-Za-z]*$/.test(word) || word === '--remove')) return null;
      // The groups after -G, -aG, --groups, or the main group after -g; and the account of uid 0, which is root.
      const listed = args.flatMap((word, at) => (/^-[A-Za-z]*[Gg]$/.test(word) || word === '--groups' || word === '--gid' ? [args[at + 1] ?? ''] : /^--groups=|^--gid=/.test(word) ? [word.slice(word.indexOf('=') + 1)] : /^-[A-Za-z]*[Gg]./.test(word) ? [word.replace(/^-[A-Za-z]*?[Gg]/, '')] : []));
      // The uid, also in a cluster of short options (`-ou0`, `-ou 0`), and as `--uid=0`.
      const uids: string[] = [];
      for (let at = 0; at < args.length; at += 1) {
        const word = args[at]!;
        if (word === '--uid') uids.push(args[at + 1] ?? '');
        else if (word.startsWith('--uid=')) uids.push(word.slice(6));
        else if (/^-[A-Za-z]/.test(word) && !word.startsWith('--')) {
          for (let letter = 1; letter < word.length; letter += 1) {
            if (word[letter] === 'u') { uids.push(word.slice(letter + 1) || (args[at + 1] ?? '')); break; }
            if (USERMOD_VALUES.includes(`-${word[letter]}`)) break;
          }
        }
      }
      const made = listed.some((list) => list.split(',').some((group) => ADMIN_GROUP.test(group))) || uids.some((uid) => /^0+$/.test(uid));
      return some(made, positionals(args, USERMOD_VALUES).slice(-1));
    }
    case 'gpasswd':
      return some(args.some((word) => word === '-a' || word === '--add' || word === '-M' || word === '--members') && ADMIN_GROUP.test(words.at(-1) ?? ''),
        valuesOf(args, /^(?:-a|--add|-M|--members)$/).flatMap((list) => list.split(',')));
    case 'groupmems': {
      const group = args.findIndex((word) => word === '-g' || word === '--group');
      return some(args.some((word) => word === '-a' || word === '--add') && group >= 0 && ADMIN_GROUP.test(args[group + 1] ?? ''), valuesOf(args, /^(?:-a|--add)$/));
    }
    case 'pw':
      // FreeBSD: `pw groupmod wheel -m leo`, `pw usermod leo -G wheel`.
      if (words[0] === 'groupmod' && ADMIN_GROUP.test(words[1] ?? '') && args.some((word) => word === '-m' || word === '-M')) return some(true, valuesOf(args, /^-[mM]$/).flatMap((list) => list.split(',')));
      return some(words[0] === 'usermod' && args.some((word, at) => word === '-G' && (args[at + 1] ?? '').split(',').some((group) => ADMIN_GROUP.test(group))), words.slice(1, 2));
    case 'adduser': case 'addgroup':
      return some(words.length === 2 && ADMIN_GROUP.test(words[1]!), words.slice(0, 1));
    case 'dseditgroup':
      return some(args.includes('-a') && args.some((word) => ADMIN_GROUP.test(word)), valuesOf(args, /^-a$/));
    case 'dscl': {
      const toGroup = args.some((word) => /^\/?Groups\/(?:admin|wheel)$/i.test(word));
      const root = args.includes('UniqueID') && args.at(-1) === '0';
      if (!args.some((word) => /^-?(?:append|create|merge)$/.test(word)) || (!toGroup && !root)) return null;
      return some(true, toGroup ? valuesOf(args, /^GroupMembership$/) : args.filter((word) => /^\/?Users\//.test(word)).map((word) => word.replace(/^\/?Users\//, '')));
    }
    case 'sysadminctl':
      return some(args.includes('-admin'), valuesOf(args, /^-addUser$/));
    case 'visudo':
      // Only a check (`-c`, `-cf file`), the version or the help reads.
      return some(!args.some((word) => /^-[A-Za-z]*[cVh][A-Za-z]*$/.test(word) || /^--(?:check|version|help)$/.test(word)), []);
    case 'vigr': case 'vipw':
      return some(true, []);
    default:
      return null;
  }
}

/** One file named as it is: no list (`a,b`), no variable (`$files`), no expression or array (`(...)`, `@(...)`), no wildcard. */
const oneLiteralFile = (files: readonly string[]): boolean => files.length === 1 && !/[,$()@*?[\]{}]/.test(files[0]!);

/**
 * A shell or an interpreter, by the file's own name (`/bin/bash`, `/usr/bin/python3.12`): given root's rights by a mark on the file, it
 * runs anything as root for whoever starts it. (`su` and `sudo` carry that mark by design.)
 */
const RUNS_ANYTHING_FILE = /^(?:sh|bash|zsh|dash|ksh|mksh|ash|yash|fish|csh|tcsh|busybox|env|python[\d.]*|perl[\d.]*|ruby[\d.]*|php[\d.]*|node|nodejs|bun|deno|lua[\d.]*|tclsh[\d.]*|pwsh|powershell)$/i;
const runsAnything = (file: string): boolean => RUNS_ANYTHING_FILE.test(file.split(/[\\/]/).pop() ?? '');
/** A mode that sets the set-user or set-group mark: `u+s`, `+s`, `a=rwxs`, `4755`, `6755`. */
const SETS_ID_MODE = /^(?:(?:[ugoa]*[-+=][rwxXst]*,)*[ugoa]*[+=][rwxXt]*s|0*[2-7][0-7]{3}$)/;
/** The rights a capability gives that make a program root: to change its user, to do anything, to write or own any file, to load code into the system. */
const ROOT_CAPABILITY = /(?:^|[,\s])(?:cap_(?:setuid|setgid|sys_admin|sys_module|sys_ptrace|dac_override|chown|fowner)\b|all\s*[+=]|=\s*[eip]+$)/i;

/** Other changes of a guard, each by its own tool: the ones the settings reader above does not name. */
function guardsByTool(run: Invocation, text: string): GuardKind[] {
  const { program, args } = run;
  switch (program) {
    case 'firewall-cmd':
      // Anything but a look (`--state`, `--list-all`, `--get-zones`, `--query-port`).
      return args.length > 0 && args.every((word) => /^--(?:state|list-\S*|get-\S*|query-\S*|info-\S*|help|version)$|^-h$|^--zone=/.test(word)) ? [] : ['firewall'];
    case 'xattr':
      // Every mark taken off (`-c`, `-cr`), or the quarantine mark taken off more than the one file named (`-r`, several, a wildcard): what
      // was downloaded let open wholesale. The mark taken off one tool the owner was given is no change of the guard, as Unblock-File on one file.
      if (args.some((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word))) return ['apps'];
      if (!(args.some((word) => /^-[A-Za-z]*d/.test(word)) && args.includes('com.apple.quarantine'))) return [];
      return oneLiteralFile(positionals(args).filter((word) => word !== 'com.apple.quarantine')) && !args.some((word) => /^-[A-Za-z]*r/.test(word)) ? [] : ['apps'];
    case 'unblock-file': {
      // One file named, no wildcard: the script the owner was given, let open. Fed by a pipe, a wildcard or several: unblocked wholesale.
      const files = [...valuesOf(args, /^-(?:Path|LiteralPath)$/i), ...positionals(args, ['-Path', '-LiteralPath'])];
      return oneLiteralFile(files) ? [] : ['apps'];
    }
    case 'aa-disable': case 'aa-complain': case 'aa-teardown':
      return ['mac'];
    case 'auditctl':
      return args.includes('-D') || args.some((word, at) => word === '-e' && args[at + 1] === '0') ? ['audit'] : [];
    case 'auditpol':
      return args.some((word) => /^\/(?:clear|remove)$/i.test(word)) || (args.some((word) => /^\/set$/i.test(word)) && args.some((word) => /:disable$/i.test(word))) ? ['audit'] : [];
    case 'mpcmdrun':
      return args.some((word) => /^-RemoveDefinitions$/i.test(word)) ? ['antivirus'] : [];
    case 'mdatp':
      // Defender on Linux and macOS: real-time protection off, or something left out of it.
      return /\b(?:disabled|off)\b/i.test(text) || (args.includes('exclusion') && args.includes('add')) ? ['antivirus'] : [];
    case 'disable-windowsoptionalfeature': case 'dism':
      return /Defender/i.test(text) && (program !== 'dism' || /\/disable-feature/i.test(text)) ? ['antivirus'] : [];
    case 'wevtutil':
      // A log of what is done switched off: `wevtutil sl Security /e:false`, `wevtutil set-log Security /enabled:false`. (`cl` empties one: a delete.)
      return /^(?:sl|set-log)$/i.test(args[0] ?? '') && args.some((word) => /^[/-](?:e|enabled):(?:false|0)$/i.test(word)) ? ['audit'] : [];
    case 'passwd':
      // An account's password taken away (`passwd -d root`): anybody opens it with none.
      return args.some((word) => word === '--delete' || /^-[A-Za-z]*d[A-Za-z]*$/.test(word)) ? ['admins'] : [];
    case 'chmod': {
      // The set-user mark put on a shell or an interpreter (`chmod u+s /bin/bash`): whoever starts it is root.
      const [mode, ...files] = positionals(args);
      return mode !== undefined && SETS_ID_MODE.test(mode) && files.some(runsAnything) ? ['admins'] : [];
    }
    case 'setcap': {
      // A capability that makes a program root given to a shell or an interpreter (`setcap cap_setuid+ep /usr/bin/python3`). (`-r` takes them off.)
      if (args.includes('-r')) return [];
      const words = positionals(args);
      return words.some((word) => ROOT_CAPABILITY.test(word)) && words.some(runsAnything) ? ['admins'] : [];
    }
    // Remote access opened (owner, 10 December 2026): PowerShell remoting, WinRM, Remote Desktop let in.
    case 'enable-psremoting': case 'set-wsmanquickconfig':
      return ['remote'];
    case 'winrm':
      return /^-?(?:quickconfig|qc)$/i.test(args[0] ?? '') ? ['remote'] : [];
    case 'reg': case 'set-itemproperty': case 'sp': case 'new-itemproperty': case 'remove-itemproperty': case 'rp': case 'clear-itemproperty': case 'clp': {
      // A .reg file imported: what it sets is not on the line, and may be any guard (review B3): asked after outside content.
      if (program === 'reg' && /^import$/i.test(args[0] ?? '')) return ['guard'];
      // `fDenyTSConnections` is the switch that keeps Remote Desktop shut: set to anything but 1, or taken away, it lets connections in.
      // (`reg query` only reads it: only add and delete change it.)
      if (program === 'reg' && !/^(?:add|delete)$/i.test(args[0] ?? '')) return [];
      if (!/\bfDenyTSConnections\b/i.test(text)) return [];
      // Taken away, or cleared (to 0): Remote Desktop let in.
      if (/^(?:remove-itemproperty|rp|clear-itemproperty|clp)$/.test(program)) return ['remote'];
      // The value as written: `/d 1`, `-Value 1`, or the word after the name in `Set-ItemProperty <path> fDenyTSConnections <value>`.
      const named = args.findIndex((word) => /^["']?fDenyTSConnections["']?$/i.test(word));
      const after = named >= 0 && !(args[named + 1] ?? '-').startsWith('-') ? args[named + 1] : undefined;
      const value = program === 'reg' ? valuesOf(args, /^\/d$/i)[0] : valuesOf(args, /^-Value$/i)[0] ?? args.find((word) => /^-Value:/i.test(word))?.slice(7) ?? after;
      return /^["']?(?:1|0x0*1)["']?$/i.test(value ?? '') ? [] : ['remote'];
    }
    // The disk's encryption turned off or suspended (owner, 10 December 2026): BitLocker, FileVault.
    case 'manage-bde':
      return args.some((word) => /^-off$/i.test(word)) || (args.some((word) => /^-protectors$/i.test(word)) && args.some((word) => /^-disable$/i.test(word))) ? ['disk'] : [];
    case 'disable-bitlocker': case 'suspend-bitlocker':
      return ['disk'];
    case 'fdesetup':
      return args[0] === 'disable' ? ['disk'] : [];
    case 'bcdedit': {
      // The check that only signed system code starts, turned off (owner, 10 December 2026): `bcdedit /set testsigning on`, `nointegritychecks on`.
      const words = args.map((word) => word.toLowerCase());
      const set = words.findIndex((word) => word === '/set' || word === '-set');
      if (set < 0) return [];
      const rest = words.slice(set + 1).filter((word) => !/^\{.*\}$/.test(word));
      const [name, value] = rest;
      return ((name === 'testsigning' || name === 'nointegritychecks') && (value === 'on' || value === 'yes')) || (name === 'loadoptions' && /disable_integrity_checks/.test(rest.slice(1).join(' '))) ? ['boot'] : [];
    }
    default:
      return [];
  }
}

/**
 * The guards of the machine a command changes: some command in it is a
 * settings tool at work on the firewall, the virus guard, what scripts may
 * run or who may make changes (`SECURITY_SETTING`), another tool that lowers
 * one (`guardsByTool`), a write to a guard's own files (`GUARD_FILES`), or
 * makes somebody an administrator (`makesAdmin`). Read in every command
 * inside the line, past sudo, a shell, a full path (`readCommand`), and with
 * a path read from the folder a `cd` before it went to. The one kind of
 * command that is still held to the owner's words after outside content: it
 * goes ahead when their words ask for the change and name each guard it
 * changes ("turn off the firewall"), and is asked about otherwise. A command
 * that only reads about one (`grep firewall notes.txt`, `ufw status`) or
 * raises it (`ufw enable`) changes none.
 */
export function commandGuards(command: unknown, shell: CommandShell = localShell()): GuardKind[] {
  return commandGuardsMade(command, shell).kinds;
}

/** The words of Stop-Service or Set-Service that are a service's name: what is left with its options and their values taken off. */
const serviceNamed = (args: readonly string[]): string[] => {
  const out: string[] = [];
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!;
    if (/^-(?:StartupType|Status|Description|DisplayName|ComputerName|Credential|SecurityDescriptorSddl|Include|Exclude)$/i.test(word)) at += 1;
    else if (!word.startsWith('-')) out.push(word);
  }
  return out;
};

/** PowerShell's own short names of the commands the guard reader knows by their long ones. */
const PS_ALIAS: Readonly<Record<string, string>> = { spsv: 'stop-service', gsv: 'get-service', sp: 'set-itemproperty', rp: 'remove-itemproperty' };

/** The guards' services, each by its name and the names Windows shows for it, with the name the guard reader knows it by. */
const GUARD_SERVICES: readonly (readonly [string, readonly string[]])[] = [
  ['WinDefend', ['WinDefend', 'Microsoft Defender Antivirus Service', 'Windows Defender Antivirus Service', 'Windows Defender Service']],
  ['MpsSvc', ['MpsSvc', 'Windows Defender Firewall', 'Windows Firewall']],
  ['SecurityHealthService', ['SecurityHealthService', 'Windows Security Service']],
  ['wscsvc', ['wscsvc', 'Security Center']],
  ['Sense', ['Sense', 'Windows Defender Advanced Threat Protection Service', 'Microsoft Defender for Endpoint Service']],
  ['firewalld', ['firewalld']], ['ufw', ['ufw']], ['apparmor', ['apparmor']], ['auditd', ['auditd']],
];

/** The guard's service a word names: by its name or a shown name, whole, or by a wildcard that matches one (`Win*`, `*Defender*`). */
function guardServiceNamed(word: string): string | null {
  const wild = /[*?]/.test(word);
  const pattern = wild ? new RegExp(`^${word.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i') : null;
  for (const [service, names] of GUARD_SERVICES) {
    if (names.some((name) => (pattern ? pattern.test(name) : name.toLowerCase() === word.toLowerCase()))) return service;
  }
  return null;
}

/**
 * The guards' services the parts of a pipeline before Stop-Service or Set-Service hand on, read from every stage up to a `;`,
 * `&&` or `||`: a name, a shown name or a wildcard as a word or in quotes, in `Get-Service`, a filter (`? Name -eq WinDefend`,
 * `Where-Object {$_.Name -like "WinDef*"}`), a WMI query (`-Filter "Name='WinDefend'"`) or names written out
 * (`"WinDefend" | Stop-Service`). A variable piped in (`$s | Stop-Service`) is read as what it was set to on the line
 * (`$s = Get-Service WinDefend`). `texts`: the parts of the line, to find that.
 */
/**
 * What one line's reading of the services handed on keeps, so a long line is read in a time that grows with its length: each
 * stage's text read once (`stages`), and the variables set on the line found in one pass over its parts (`assigned`).
 */
interface ServicesMemo {
  texts: readonly string[];
  stages: Map<string, readonly string[]>;
  assigned: Map<string, string[]> | null;
}

/** The guards' services one stage's own text names (a variable is not followed here). */
function stageServices(own: string): string[] {
  const found = new Set<string>();
  const quoted = [...own.matchAll(/"([^"]*)"|'([^']*)'/g)].map((match) => match[1] ?? match[2] ?? '');
  const words = own.split(/[\s=(){},"'|]+/).map((word) => word.replace(/^\$_\./, ''));
  for (const word of [...quoted, ...words]) {
    if (!word || word === '?') continue;
    const service = guardServiceNamed(word);
    if (service) found.add(service);
  }
  return [...found];
}

function servicesFed(stages: readonly string[], memo: ServicesMemo): string[] {
  const found = new Set<string>();
  for (const stage of stages) {
    let services = memo.stages.get(stage);
    if (services === undefined) {
      services = stageFed(stage, memo);
      memo.stages.set(stage, services);
    }
    for (const service of services) found.add(service);
  }
  return [...found];
}

/** The guards' services one stage hands on: what it names, or, for a variable alone, what that was set to on the line. */
function stageFed(stage: string, memo: ServicesMemo): string[] {
  // A part read by cmd's rules too runs on past a `;`: only what is after the last one is in this pipeline.
  const own = (text: string): string => text.split(/;|&&|\|\|/).pop() ?? '';
  const variable = /^\s*\$(\w+)\s*$/.exec(own(stage));
  if (!variable) return stageServices(own(stage));
  if (memo.assigned === null) {
    memo.assigned = new Map();
    for (const text of memo.texts) {
      const set = /^\s*\$(\w+)\s*=\s*(.+)$/.exec(text);
      if (!set) continue;
      const name = set[1]!.toLowerCase();
      memo.assigned.set(name, [...(memo.assigned.get(name) ?? []), set[2]!]);
    }
  }
  const found = new Set<string>();
  for (const value of memo.assigned.get(variable[1]!.toLowerCase()) ?? []) for (const service of stageServices(own(value))) found.add(service);
  return [...found];
}

/** The guards a command changes, and who it makes an administrator (`''`: somebody it does not say). */
export function commandGuardsMade(command: unknown, shell: CommandShell = localShell()): { kinds: GuardKind[]; admins: string[] } {
  if (typeof command !== 'string' || command.trim() === '') return { kinds: [], admins: [] };
  const read = readCommand(command, shell);
  const servicesMemo: ServicesMemo = { texts: read.texts, stages: new Map(), assigned: null };
  const kinds = new Set<GuardKind>();
  const admins: string[] = [];
  let folder = '';
  for (const [index, text] of read.texts.entries()) {
    if (read.contained[index]) continue;
    const run = invocation(text, read.literal[index]);
    // `cd /etc && tee -a sudoers`: a path after it is read from there.
    if (run && /^(?:cd|pushd|chdir|set-location|sl)$/.test(run.program)) {
      const to = positionals(run.args)[0];
      if (to !== undefined) folder = plainPath(to, folder);
      // Deeper than that, where it went is not followed: a bare `sudoers` is still read as one, wherever it is.
      if (folder.length > FOLDER_MAX) folder = '';
      continue;
    }
    // The program with what only runs it taken off; and the part as written, for a part no program could be read from.
    const form = run ? [PS_ALIAS[run.program] ?? run.program, ...run.args].join(' ') : text;
    const looks = (run !== null && (iptablesLists(run) || iptablesRaises(run) || firewallRuleBlocks(run) || pfctlLooks(run) || executionPolicyStaysHere(run))) || GUARD_READS_OR_RAISES.some((pattern) => pattern.test(form));
    if (!looks && GUARD_CHANGE.test(form) && (SECURITY_SETTING.test(form) || GUARD_SERVICE.test(form))) {
      for (const kind of guardKindsIn(form)) kinds.add(kind);
    }
    // `([ADSI]"WinNT://./Administrators,group").Add("WinNT://leo")`.
    if (/WinNT:\/\/[^\s"']*\/(?:Administrators|S-1-5-32-544)\b/i.test(text) && /\.Add\s*\(/.test(text)) {
      kinds.add('admins');
      admins.push(/\.Add\s*\(\s*["']?WinNT:\/\/(?:[^"'\s)]*\/)?([^"'\s),/]+)/i.exec(text)?.[1] ?? '');
    }
    const written = writtenFiles(run, text, folder);
    for (const [kind, files] of GUARD_FILES) {
      if (!written.some((file) => files.test(file))) continue;
      // (Who a log-in rule written lets do anything is not said by the command.)
      if (kind === 'admins' && !kinds.has('admins')) admins.push('');
      kinds.add(kind);
    }
    if (!run) continue;
    const made = adminsMade(run, text, written, read.fed[index] ?? null);
    if (made) {
      kinds.add('admins');
      admins.push(...made);
    }
    // `Get-Service WinDefend | Stop-Service`: a service stopped that names none itself is one the pipeline before it hands on.
    // (Only a pipe hands it on: after `;` the part before is another command.) So is each one stopped in a ForEach
    // block it is handed to (`... | % { Stop-Service $_ }`).
    // (The block is read as a part of its own after the ForEach part: what is handed to it is what the ForEach is handed.)
    // Read only for a part that stops or disables a service, so a long line of other parts costs nothing here.
    const stopper = /^(?:stop-service|spsv|set-service)$/.test(run.program);
    const each = stopper && index > 0 && run.args.some((word) => /^\$(?:_|PSItem)$/i.test(word)) ? invocation(read.texts[index - 1]!) : null;
    const inEach = each !== null && /^(?:%|foreach-object|foreach)$/.test(each.program);
    const stops = stopper && GUARD_CHANGE.test(form) && !GUARD_SERVICE.test(form) && !SECURITY_SETTING.test(form)
      && !run.args.some((word) => /^-(?:Name|InputObject)$/i.test(word))
      && serviceNamed(run.args).filter((word) => !(inEach && /^\$(?:_|PSItem)$/i.test(word))).length === 0;
    const piped = stops ? read.pipedFrom[inEach ? index - 1 : index] : undefined;
    // (The last 32 stages: no pipeline written by hand is longer, and a line of thousands is not read again for each.)
    const fed = piped ? servicesFed(piped.line.slice(Math.max(0, piped.at - 32), piped.at).reverse(), servicesMemo) : [];
    if (!looks && stops && fed.length > 0) {
      for (const kind of guardKindsIn(fed.join(' '))) kinds.add(kind);
    }
    for (const kind of guardsByTool(run, text)) {
      // (Who a mark on a shell or a password taken away makes able to do anything is not said by the command.)
      if (kind === 'admins' && !kinds.has('admins')) admins.push('');
      kinds.add(kind);
    }
  }
  return { kinds: [...kinds], admins };
}

/** Whether a command changes what guards the machine (`commandGuards`). */
export function commandLowersGuard(command: unknown): boolean {
  return commandGuards(command).length > 0;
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
interface Desk {
  pids: Set<number>; launched: string | null; front: boolean; place: boolean; typed: string;
  /** The line typed since the last Enter holds what cannot be read here (`deskMove`). */
  unread: boolean;
  /** A line was left unsent where focus moved away, and what was typed before the last move (`deskMove`). */
  left: boolean;
  carried: string;
  /** What the turn put on the clipboard with set_clipboard, and on which machine; null when it is not known. */
  clip: { target: string; text: string } | null;
  /** How many calls have moved the desk on (`stepDesk`): a question asked about a line holds the count it was asked at. */
  version: number;
}
const desks = new WeakMap<ReadonlySet<string>, Desk>();
function deskOf(marks: ReadonlySet<string>): Desk {
  let desk = desks.get(marks);
  if (!desk) {
    desk = { pids: new Set(), launched: null, front: false, place: false, typed: '', unread: false, left: false, carried: '', clip: null, version: 0 };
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
const READ_BY_THE_BOUNDARY: ReadonlySet<string> = new Set(['read_file', 'site_read_file', 'site_list_files', 'list_directory', 'run_command']);

/**
 * And the actions of tools that hand the turn what others wrote, unmarked: a
 * workflow's captured sample and run data (an inbound mail, a webhook's body,
 * a fetched page), and what background research brought back from the web.
 */
const READ_BY_ACTION: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['manage_workflow', new Set(['get', 'list_runs', 'get_run'])],
  ['research_queue', new Set(['list'])],
]);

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
 * taint marks. In every tool loop, a dashboard turn's and an offered one's
 * too (review B1, 10 Dec 2026): what they read is carried into the notch's
 * next turn (notch/asks.ts, `carried`). What is kept here is read only by the
 * owner's word (`currentOwnerTurn`, which asks nothing outside an owner's
 * turn) and by `turnOutsideRead`:
 *
 *   - a file read and a command's output (`READ_BY_THE_BOUNDARY`), and a
 *     workflow's run data or background research (`READ_BY_ACTION`);
 *   - which processes an app the turn opened runs as, and whether it is one
 *     that shows what others wrote (`OPENED_APP_SHOWS_OTHERS`);
 *   - a window read, found in or brought forward that is not of such a
 *     process (`NOT_THE_OPENED_APP`), and a picture of the whole screen
 *     (`WHOLE_SCREEN`), since both show what the turn did not open.
 */
export function noteToolRun(name: string, params: Record<string, unknown>, result: unknown): void {
  try {
    const store = held.getStore();
    if (!store) return;
    const marks = store.marks;
    const add = (mark: string): void => {
      const set = alsoRead.get(marks) ?? new Set<string>();
      set.add(mark);
      alsoRead.set(marks, set);
    };
    if (READ_BY_THE_BOUNDARY.has(name) || commandText(name, params) || READ_BY_ACTION.get(name)?.has(String(params.action ?? '')) === true) add(name);
    const desk = deskOf(marks);
    // The line typed, the run place and the clipboard move on only by a call that ran: one asked about and refused
    // left the window as it was. A call asked about that ran here, in its own turn, is no longer waiting.
    askedOnDesk.delete(askedKey(name, params));
    stepDesk(desk, name, params);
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
 * What each Brief turn has read, by the turn's id: the live sets of its tool
 * loops, kept after the turn so that a bare yes to the question it asked back
 * can be told whether that turn held outside content, and so that the turns
 * after it in the conversation carry what it read (notch/asks.ts). Every Brief
 * turn, a dashboard one too (review A3, 10 Dec 2026): one that read nothing
 * then carries nothing. Memory only, and the last few hundred; what a turn read
 * is also kept with it when it ends (brief/chat-transport.ts).
 */
const loopsOfTurn = new Map<string, { marks: ReadonlySet<string>; counts: (mark: string) => boolean }[]>();
const TURNS_REMEMBERED = 300;

/** Says that `marks` is the set of a tool loop of the turn running now. For the main agent's loops. */
export function noteTurnLoop(marks: ReadonlySet<string>, counts: (mark: string) => boolean = () => true): void {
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
  // Taken away together: the three ask the same machine.
  if (next === null) { frontProbe = null; desktopOs = null; }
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

/**
 * A window that is a run place itself, where what is typed is run: the Run dialog (by its title in the languages
 * Windows ships most), Task Manager's "Create new task", the Start menu's search, Spotlight and the launchers like it.
 */
const RUN_TITLE = /^(?:run|esegui|ausf(?:ü|u)hren|ex(?:é|e)cuter|ejecutar|executar|uitvoeren|uruchamianie|create new task|crea nuova attivit(?:à|a)|neuen task erstellen|cr(?:é|e)er une t(?:â|a)che)$/i;
const isRunPlace = (front: { program: string; title: string }): boolean => {
  const program = windowProgram(front.program);
  if (/^(?:explorer|taskmgr|rundll32)$/.test(program)) return RUN_TITLE.test(front.title.trim());
  return /^(?:spotlight|searchhost|searchapp|searchui|startmenuexperiencehost|raycast|alfred|krunner|ulauncher|albert|rofi|wofi|dmenu|fuzzel)$/.test(program) || /spotlight/i.test(front.program);
};

/** What is run when a run place is sent: an app named as a person names one is an app opened, anything else a command. */
const runPlaceRuns = (typed: string): ActionCategory[] => (!typed.trim() || plainAppOpen('desktop_launch_app', { executable: typed.trim() }) ? [] : ['execute_command']);

/** What the turn's desk held before a call: whether a run place was open, the line typed since the last Enter, and whether it can be read. */
interface DeskBefore { place: boolean; typed: string; unread: boolean }

/** Which window a key or typed text goes to, as the machine says (`OwnerWordFrontProbe`): null when it tried and was told nothing. */
type FrontSeen = { program: string; title: string } | 'blind' | null;

/** The most of a line typed since the last Enter that is kept to be read. Past it the line is not read in full (`unread`). */
const TYPED_KEPT = 4096;

/** The machine a desktop or clipboard call acts on: another one by its `target`, or this one (''). */
const machineOf = (params: Record<string, unknown>): string => (typeof params.target === 'string' ? params.target.trim().toLowerCase() : '');

/** A press that pastes: Ctrl+V, Cmd+V, Ctrl+Shift+V (a terminal's paste), Shift+Insert. */
const pastes = (keys: string[]): boolean =>
  (keys.includes('v') && keys.some((key) => COMMAND_KEY.test(key)) && !keys.includes('alt')) || (keys.length === 2 && keys.includes('shift') && /^(?:insert|ins)$/.test(keys.find((key) => key !== 'shift') ?? ''));

/** A press that copies or cuts: what is on the clipboard after it is not known here. */
const copies = (keys: string[]): boolean => (keys.some((key) => /^[cx]$/.test(key)) && keys.some((key) => COMMAND_KEY.test(key))) || (keys.length === 2 && keys.some((key) => CTRL.test(key)) && /^(?:insert|ins)$/.test(keys.find((key) => !CTRL.test(key)) ?? ''));

/** A press that brings another window forward: Alt+Tab, Cmd+Tab, Win+Tab, Win with a number. */
const switchesWindow = (keys: string[]): boolean =>
  (keys.includes('tab') && keys.some((key) => key === 'alt' || /^(?:cmd|command|meta)$/.test(key) || SYSTEM_KEY.test(key))) || (keys.length === 2 && keys.some((key) => SYSTEM_KEY.test(key)) && keys.some((key) => /^\d$/.test(key)));

/** The keys that type a sign by their name, as the desktop tools take them. */
const NAMED_SIGN: Readonly<Record<string, string>> = {
  space: ' ', spacebar: ' ', minus: '-', hyphen: '-', dash: '-', equal: '=', equals: '=', plus: '+', comma: ',', period: '.', dot: '.', slash: '/', backslash: '\\',
  semicolon: ';', colon: ':', quote: "'", apostrophe: "'", quotedbl: '"', backquote: '`', grave: '`', tilde: '~', bracketleft: '[', bracketright: ']', braceleft: '{', braceright: '}',
  parenleft: '(', parenright: ')', exclam: '!', exclamation: '!', at: '@', numbersign: '#', hash: '#', dollar: '$', percent: '%', caret: '^', asciicircum: '^', ampersand: '&',
  asterisk: '*', underscore: '_', bar: '|', pipe: '|', less: '<', greater: '>', question: '?', oem_minus: '-', oem_plus: '=', oem_comma: ',', oem_period: '.',
};
/** What Shift does to a sign on a US keyboard. */
const SHIFTED: Readonly<Record<string, string>> = { '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?', '`': '~' };

/** The sign a press types, alone or with Shift; null for a press that types none (or one not known here). */
function signOf(keys: string[]): string | null {
  const rest = keys.filter((key) => key !== 'shift');
  if (rest.length !== 1 || keys.length - rest.length > 1) return null;
  const key = rest[0]!;
  const sign = key.length === 1 ? key : NAMED_SIGN[key] ?? null;
  if (sign === null) return null;
  if (keys.length === 1) return sign;
  return /^[a-z]$/.test(sign) ? sign.toUpperCase() : SHIFTED[sign] ?? null;
}

/** A press that holds only Shift, Ctrl, Alt, Cmd or the system key: it changes nothing by itself (the system key alone opens the Start menu, read before). */
const onlyModifiers = (keys: string[]): boolean => keys.length > 0 && keys.every((key) => /^(?:shift|ctrl|control|alt|option|cmd|command|meta|lshift|rshift|lctrl|rctrl|lalt|ralt)$/.test(key));

/** Calls that change nothing on the screen or the clipboard: they only look. */
const ONLY_LOOKS = new Set(['desktop_snapshot', 'desktop_screenshot', 'desktop_list_windows', 'desktop_find_element', 'capture_screen', 'get_clipboard', 'browser_snapshot', 'browser_screenshot', 'ui_snapshot']);

/** A click that may paste: a right click (a Windows console, PuTTY, mintty paste on it) or a middle click (X11's selection). */
const clickMayPaste = (params: Record<string, unknown>): boolean => params.action === 'right_click' || params.button === 'right' || params.button === 'middle' || params.action === 'middle_click';

/** The value a call writes into a field as a whole: a desktop click or a ui_act with `set_value`. */
const valueSet = (toolName: string, params: Record<string, unknown>): string | null =>
  (toolName === 'desktop_click' || toolName === 'ui_act') && params.action === 'set_value' ? (typeof params.value === 'string' ? params.value : String(params.value ?? '')) : null;

/** The desk's line, what the clipboard holds as far as it is known, and whether a line was left half typed in some window. */
interface DeskLine {
  place: boolean;
  typed: string;
  unread: boolean;
  /** A line was left unsent where focus moved away: it may still be in a window this turn comes back to. */
  left: boolean;
  /** What was typed before the last move of focus, unsent: it may be the start of the line sent next. */
  carried: string;
  clip: { target: string; text: string } | null;
}

/** A line sent with Enter (or a run place's OK), what may have stood before it, and whether it can be read here. */
interface LineSent { line: string; carried: string; unread: boolean }

/**
 * What one call does to the turn's desk, worked out without changing it: the
 * desk after the call (`next`) and the lines the call sends (`sent`). The
 * desk is moved only after the call ran (`noteToolRun`), so a call that was
 * asked about and refused leaves the line where it was, as the window does.
 *
 * Anything this cannot follow makes the line unread, never read and safe:
 *   - typed text, a key that types one sign (alone or with Shift), a paste of
 *     what the turn itself put on the clipboard (`set_clipboard`, on the same
 *     machine, with nothing since that could change it), and Backspace are
 *     followed; Tab is followed, except after `#` (PowerShell's history);
 *   - Enter (also Ctrl+M, Ctrl+J) sends the line; a run place's OK too;
 *   - every other key or chord (the arrows, Home, End, Ctrl+A, E, K, U, W,
 *     Y, P, R, O, Alt with anything, the function keys, names not known
 *     here), any other paste, a right or middle click (it may paste), and a
 *     control sign in typed text make the line unread;
 *   - a click, a drag, a window brought forward, an app opened or a browser
 *     worked in may move the focus: the line starts again, what was typed
 *     before is carried (it may still be in the window come back to), and
 *     once a line was left that way every later move makes the next line
 *     unread;
 *   - a value set into a field (`set_value`) is the line, in a run place too;
 *   - every call but these and the ones that only look (`ONLY_LOOKS`) may
 *     change the clipboard: what it holds is then not known.
 */
function deskMove(now: DeskLine, toolName: string, params: Record<string, unknown>): { next: DeskLine; sent: LineSent[] } {
  const next: DeskLine = { ...now };
  const sent: LineSent[] = [];
  const add = (text: string): void => {
    // A control sign other than Tab (Ctrl+U sent as text, an escape sequence) does what this does not follow.
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) next.unread = true;
    const joined = next.typed + text;
    if (joined.length > TYPED_KEPT) next.unread = true;
    next.typed = joined.slice(0, TYPED_KEPT);
  };
  const send = (): void => {
    sent.push({ line: next.typed, carried: next.carried, unread: next.unread });
    next.typed = '';
    next.carried = '';
    next.unread = false;
    next.place = false;
  };
  const addLines = (text: string): void => {
    const lines = text.split(/\r\n|[\r\n]/);
    lines.forEach((line, at) => {
      add(line);
      if (at < lines.length - 1) send();
    });
  };
  const moveFocus = (): void => {
    if (next.typed !== '' || next.unread) {
      next.left = true;
      next.carried = (next.carried + next.typed).slice(-TYPED_KEPT);
    }
    next.typed = '';
    next.place = false;
    next.unread = next.left;
  };
  const fresh = (): void => { next.typed = ''; next.carried = ''; next.unread = false; next.place = false; };
  // A key or a paste this does not follow: the line is unread, and what is typed after it is also read on its own (in a
  // turn that has read nothing, an Escape that cleared `echo safe` and then `rm -rf ~` is still a delete).
  const lose = (): void => {
    next.carried = (next.carried + next.typed).slice(-TYPED_KEPT);
    next.typed = '';
    next.unread = true;
  };

  if (toolName === 'set_clipboard') {
    next.clip = typeof params.content === 'string' ? { target: machineOf(params), text: params.content } : null;
    return { next, sent };
  }
  if (ONLY_LOOKS.has(toolName)) return { next, sent };
  if (toolName !== 'desktop_type' && toolName !== 'desktop_press_keys') next.clip = null;

  const value = valueSet(toolName, params);
  if (value !== null) {
    const place = now.place;
    moveFocus();
    next.place = place;
    add(value.replace(/\r\n|[\r\n]/g, ' '));
    return { next, sent };
  }
  if (/^desktop_(?:click|pointer)$/.test(toolName) || toolName === 'ui_act' || toolName === 'browser_click') {
    // A plain click while a run place holds a line presses its OK, as Enter does.
    if (now.place && now.typed.trim() && !clickMayPaste(params) && toolName !== 'browser_click') send();
    moveFocus();
    if (clickMayPaste(params)) next.unread = true;
    return { next, sent };
  }
  if (/^desktop_(?:launch_app|focus_window)$/.test(toolName) || (toolName.startsWith('browser_') && !ONLY_LOOKS.has(toolName))) {
    moveFocus();
    return { next, sent };
  }
  if (toolName === 'desktop_type') {
    if (typeof params.element_id === 'number') moveFocus();
    addLines(typeof params.text === 'string' ? params.text : '');
    return { next, sent };
  }
  if (toolName !== 'desktop_press_keys') return { next, sent };
  const keys = keysHeld(params);
  if (keys.length === 0) return { next, sent };
  if (opensRunPlace(keys)) {
    moveFocus();
    // The run place opens empty, or with its last line chosen, which what is typed replaces.
    fresh();
    next.place = true;
    return { next, sent };
  }
  if (opensTerminal(keys)) { moveFocus(); fresh(); return { next, sent }; }
  if (switchesWindow(keys)) { moveFocus(); next.clip = null; return { next, sent }; }
  // Ctrl+O in bash runs the line and calls back the next one from the history.
  if (pressesEnter(keys) || (keys.length === 2 && keys.includes('o') && keys.some((key) => CTRL.test(key)))) {
    send();
    // What it calls back is the next line, which this cannot see.
    if (!pressesEnter(keys)) next.unread = true;
    return { next, sent };
  }
  if (keys.length === 1 && (keys[0] === 'escape' || keys[0] === 'esc')) {
    // Escape closes a run place; in a shell it may clear the line or start a key of its own.
    if (now.place) fresh();
    else lose();
    return { next, sent };
  }
  if (copies(keys)) {
    next.clip = null;
    // Ctrl+C or Ctrl+X in a shell drops the line or starts a key of its own; in an app it copies. Not known which.
    if (keys.some((key) => CTRL.test(key))) lose();
    return { next, sent };
  }
  if (pastes(keys)) {
    const clip = now.clip !== null && now.clip.target === machineOf(params) ? now.clip.text : null;
    if (clip === null) lose();
    else addLines(clip);
    return { next, sent };
  }
  if (keys.length === 1 && /^(?:backspace|bs)$/.test(keys[0]!)) {
    if (next.typed === '') next.unread ||= next.carried !== '';
    next.typed = next.typed.slice(0, -1);
    return { next, sent };
  }
  if (keys.length === 1 && keys[0] === 'tab') {
    if (/^\s*#/.test(next.typed)) next.unread = true;
    return { next, sent };
  }
  const sign = signOf(keys);
  if (sign !== null) { add(sign); return { next, sent }; }
  if (onlyModifiers(keys)) return { next, sent };
  lose();
  return { next, sent };
}

const lineOf = (desk: Desk | null): DeskLine => (desk
  ? { place: desk.place, typed: desk.typed, unread: desk.unread, left: desk.left, carried: desk.carried, clip: desk.clip }
  : { place: false, typed: '', unread: false, left: false, carried: '', clip: null });

/**
 * The desktop calls asked about, by their tool and arguments, with the desk they act on and how far it had moved when
 * they were asked (`Desk.version`). An approval that is answered later runs outside the turn (`DeferredExecutor`):
 * `ownerWordDeferredCheck` then holds it to the line the question showed. The newest few hundred.
 */
const askedOnDesk = new Map<string, { desk: Desk; version: number }>();
const ASKED_KEPT = 300;
const askedKey = (toolName: string, params: Record<string, unknown>): string => {
  try { return `${toolName}\n${JSON.stringify(params)}`; } catch { return `${toolName}\n?`; }
};
const DESK_TOOLS = /^(?:desktop_(?:type|press_keys|click|pointer)|ui_act)$/;

function noteAsked(toolName: string, params: Record<string, unknown>, desk: Desk | null): void {
  if (!desk || !DESK_TOOLS.test(toolName)) return;
  const key = askedKey(toolName, params);
  askedOnDesk.delete(key);
  askedOnDesk.set(key, { desk, version: desk.version });
  while (askedOnDesk.size > ASKED_KEPT) askedOnDesk.delete(askedOnDesk.keys().next().value as string);
}

/**
 * For an approved call about to run (`DeferredExecutor`): a reason not to run it, when it was asked about on a desk
 * that has moved since (more was typed, a key was pressed, a window was clicked), so the line its question showed may
 * not be what it would send; null to let it run. Run outside its turn, it moves the desk on as `noteToolRun` would
 * have, so what the turn types after it is read in step. A call this never asked about is not held here.
 */
export function ownerWordDeferredCheck(toolName: string, params: Record<string, unknown>, reason = ''): string | null {
  const key = askedKey(toolName, params);
  const asked = askedOnDesk.get(key);
  if (!asked) {
    // No record of a question the owner's word asked (the brain restarted, or more were asked since than are kept): a
    // call that sends a line, run outside its turn, cannot be held to what was shown. Inside its own turn (an approval
    // waited for there) the desk has not moved, and it runs. A question the owner's word did not ask (a workflow's, the
    // ordinary rules') is not held here at all.
    if (held.getStore() || !ownerWordAskedIt(reason)) return null;
    const empty: DeskLine = { place: false, typed: 'x', unread: false, left: false, carried: '', clip: null };
    return deskMove(empty, toolName, params).sent.length > 0
      ? 'the window it would type or press into can no longer be checked against the line the question showed (that question is not held here any more), so it was not sent. Ask for it again.'
      : null;
  }
  if (asked.desk.version !== asked.version) {
    askedOnDesk.delete(key);
    return 'the window it types or presses into was used again after it was asked about, so what it would send may differ from what the question showed. Ask for it again.';
  }
  // Run inside its own turn, `noteToolRun` moves the desk; anywhere else it is moved here.
  const marks = held.getStore()?.marks;
  if (!marks || desks.get(marks) !== asked.desk) {
    askedOnDesk.delete(key);
    stepDesk(asked.desk, toolName, params);
  }
  return null;
}

/** Whether an approval's reason is one the owner's word asks with: a delete or payment, a line that cannot be read, a typed line shown, or one asked after outside content. */
function ownerWordAskedIt(reason: string): boolean {
  const said = withoutLine(reason.replace(/^[\w.-]+: /, ''));
  return ownerWordLineOf(reason) !== null || said === OWNER_WORD_ASKS_REASON || said === OWNER_WORD_UNREAD_LINE_REASON || ownerWordAskedAfterOutside(reason);
}

/** Moves the turn's desk on by a call that ran (`noteToolRun`). */
function stepDesk(desk: Desk, toolName: string, params: Record<string, unknown>): void {
  const { next } = deskMove(lineOf(desk), toolName, params);
  Object.assign(desk, next);
  desk.version += 1;
  // A window brought forward by a key: the app this turn opened may no longer be in front.
  if (toolName === 'desktop_press_keys') {
    const keys = keysHeld(params);
    if (switchesWindow(keys) || opensTerminal(keys) || opensRunPlace(keys)) desk.front = false;
  }
}

/**
 * A line that runs what this cannot see: a line called back from the shell's
 * history (`!!`, `!rm`, `!-2`, `^old^new`, zsh's and PowerShell's `r`, `fc`,
 * `Invoke-History`), or a command found by a name that was set on the same
 * line (`a=rm; $a -rf ~`).
 */
function runsFromHistory(line: string): boolean {
  const bare = line.replace(/'[^']*'/g, "''");
  return /(?:^|[^\\])!(?=[!$\-\w?#{:^*%])/.test(bare) || /^\s*\^[^^\s]+\^/.test(line)
    || /^\s*(?:r|fc|ihy|Invoke-History|history\s+-s)(?:\s|$)/i.test(line);
}

/** Terminals `runsWhatIsTyped` does not name: what is typed into them is run as a shell's line. */
const MORE_TERMINALS = /^(?:windows terminal|windowsterminal|mintty|putty|kitty|ghostty|rio|foot|tabby|terminology|mobaxterm|termius|qterminal|lxterminal|mate-terminal|urxvt|rxvt|guake|tilda|yakuake|ptyxis|kgx|cool-retro-term|blackbox|wave|waveterm|conemu|conemu64|cmder|st|st-256color|termite|sakura|roxterm|eterm|aterm|nu|xonsh|elvish|nushell|ubuntu[\d.]*|debian|kali|opensuse[\w.-]*|sles[\w.-]*|fedoraremix|alpine|oracle\w*|archlinux|ssh|plink|mosh|telnet)$/;
/** Programs that type into another machine (remote desktop, VNC, remote support): what they are sent may reach that machine's shell. */
const REMOTE_SCREENS = /^(?:mstsc|msrdc|microsoft remote desktop|windows app|remote desktop connection|rdpclient|vncviewer|tvnviewer|realvnc|tigervnc|vinagre|krdc|remmina|anydesk|teamviewer|rustdesk|parsec|nomachine|nxplayer|screen sharing|chrome remote desktop|splashtop|jump desktop|royal tsx|royalts|mremoteng)$/;
/** Apps that may hold a terminal the window's name does not tell of: code editors with one built in. */
const MAY_HOLD_A_TERMINAL = /^(?:code|code - insiders|code-insiders|codium|vscodium|cursor|windsurf|zed|sublime_text|idea|idea64|pycharm|pycharm64|webstorm|webstorm64|goland|goland64|clion|clion64|rider|rider64|phpstorm|phpstorm64|rubymine|rustrover|datagrip|android studio|studio64|fleet|nvim-qt|gvim|emacs|devenv|eclipse|spyder|positron)$/;
/** Apps known to run nothing typed into them: word processors, text editors, mail and chat clients, viewers. Every app not named here or above is not known (`maybe`). */
const RUNS_NOTHING = /^(?:winword|excel|powerpnt|onenote|msaccess|mspub|visio|soffice|soffice\.bin|libreoffice|swriter|scalc|simpress|pages|numbers|keynote|notepad|notepad\+\+|wordpad|write|textedit|gedit|gnome-text-editor|kate|kwrite|mousepad|xed|pluma|leafpad|featherpad|bbedit|coteditor|typora|obsidian|notion|evernote|joplin|outlook|olk|hxoutlook|thunderbird|mail|spark|mailspring|evolution|geary|kmail|postbox|slack|teams|ms-teams|discord|telegram|whatsapp|signal|skype|zoom|messages|messenger|wechat|element|mattermost|viber|acrobat|acrord32|preview|evince|okular|sumatrapdf|mspaint|paint|photos|calculator|calc|figma|photoshop|illustrator)$/;

const windowProgram = (program: string): string => (program.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.(?:exe|app)$/, '').trim();

/** Terminals that run only a POSIX shell (a Mac's and Linux's): `del` and `rd` are no commands there. */
const POSIX_TERMINAL = /^(?:terminal|iterm|iterm2|gnome-terminal|gnome-terminal-server|konsole|alacritty|kitty|xterm|uxterm|xfce4-terminal|tilix|terminator|ghostty|foot|ptyxis|kgx|bash|sh|zsh|fish|dash|ksh|tmux|screen)$/;

type LineGoes = 'shell' | 'editor' | 'maybe' | 'no';

/**
 * Where a line sent with Enter goes, to read it as a command or not:
 *
 *   - `shell`: a shell, a terminal or a script host (`runsWhatIsTyped`,
 *     `MORE_TERMINALS`), a remote desktop or VNC client (`REMOTE_SCREENS`:
 *     what it is sent may reach the other machine's shell), or a run place
 *     (`isRunPlace`, or one this turn opened with Win+R and the like). The
 *     whole line is read as the shell tool's command is.
 *   - `editor`: a code editor that may hold a terminal (`MAY_HOLD_A_TERMINAL`).
 *     Read as a shell's line, except a sentence and a Python `del`; a line
 *     that cannot be read is asked about as in a shell.
 *   - `maybe`: the window cannot be known (a Mac, Linux, screen awareness
 *     off, no answer, and it is not the app this turn opened), or it is an
 *     app not known here (a browser, which can hold a terminal in a page,
 *     File Explorer's address bar). Read as an editor's line; a line that
 *     cannot be read goes ahead (a paste and Enter in a document is everyday
 *     work).
 *   - `no`: an app known to run nothing typed into it (`RUNS_NOTHING`).
 */
function lineGoesTo(front: FrontSeen, before: DeskBefore | null, desk: Desk | null): { goes: LineGoes; posixOnly: boolean; unreadAsks: boolean } {
  if (before?.place) return { goes: 'shell', posixOnly: false, unreadAsks: true };
  const seen = front && front !== 'blind' ? front : null;
  const program = seen ? seen.program : desk?.front === true && desk.launched !== null ? desk.launched : null;
  if (program === null) return { goes: 'maybe', posixOnly: false, unreadAsks: false };
  const name = windowProgram(program);
  if (seen && isRunPlace(seen)) return { goes: 'shell', posixOnly: false, unreadAsks: true };
  if (runsWhatIsTyped(program, seen?.title ?? '') || MORE_TERMINALS.test(name) || REMOTE_SCREENS.test(name)) return { goes: 'shell', posixOnly: POSIX_TERMINAL.test(name), unreadAsks: true };
  if (MAY_HOLD_A_TERMINAL.test(name)) return { goes: 'editor', posixOnly: false, unreadAsks: true };
  // File Explorer (its address bar runs what is typed), Task Manager and rundll32 (the Run dialog, by any title, in any
  // language): read as an app not known, and a line that cannot be read is asked about there.
  if (/^(?:explorer|taskmgr|rundll32)$/.test(name)) return { goes: 'maybe', posixOnly: false, unreadAsks: true };
  return { goes: RUNS_NOTHING.test(name) ? 'no' : 'maybe', posixOnly: false, unreadAsks: false };
}

/**
 * A sentence, not a command: a capitalised first word, then words (at least
 * three in all, or ending as a sentence ends), with no option (`-r`, `/s`),
 * no path or home (`/`, `\`, `~`), no wildcard and nothing a shell reads
 * between commands (`; & | < > $` and the backtick). Never one: a first word
 * that is a program which deletes, wipes or lowers a guard in any case (`Rm`
 * runs `rm` on a Mac's disk and on Windows), or a cmdlet's Verb-Noun; a word
 * that is a file's name or a drive; a list of single words after the first.
 * So "Il report del mese e pronto." is a sentence; `Del notes.txt`,
 * `Rd Old Backup Stuff` and "Del resto, va bene." are not. Used only where
 * the window may be no shell (`editor`, `maybe`), and read there as a POSIX
 * shell reads it (`sentenceAsPosix`): cmd and PowerShell run only the first
 * word.
 */
export function isSentence(line: string): boolean {
  const text = line.trim();
  if (!/^\p{Lu}\p{Ll}+\b/u.test(text)) return false;
  if (/(?:^|\s)[-/]\S|[\\/~*?;&|<>$`]/.test(text)) return false;
  const words = text.split(/\s+/);
  // A first word that is a program which deletes, wipes or lowers a guard, by any case (Windows and a Mac's disk find
  // `Rm` as `rm`), or a cmdlet's Verb-Noun: a command, whatever follows.
  const first = programName(words[0]!.replace(/[.,:;!?]+$/, ''));
  if (DELETE_PROGRAMS.has(first) || SENTENCE_NEVER.test(first) || /^[a-z]+-[a-z]+$/i.test(words[0]!)) return false;
  // A word that is a file's name (`notes.txt`) or a drive (`D:`).
  if (/\w\.\w{1,5}\b/.test(text) || /(?:^|\s)[A-Za-z]:(?:\s|$)/.test(text)) return false;
  // A list of single words after the first: `Clear notes, budget, thesis`.
  const items = text.slice(words[0]!.length).split(',').map((item) => item.trim()).filter(Boolean);
  if (items.length >= 2 && items.every((item) => !/\s/.test(item))) return false;
  return words.length >= 3 || (words.length >= 2 && /[.!?,:]$/.test(text));
}

/**
 * A sentence as a POSIX shell would read it: its first word in small letters, and cmd's own words for a delete (`del`,
 * `erase`, `rd`) after it left as words, since no POSIX shell has them ("Fattura (del 12 marzo) e pronta.").
 */
const sentenceAsPosix = (line: string): string =>
  line.replace(/^\s*\S+/, (first) => first.toLowerCase()).replace(/(?<=\S.*)\b(del|erase|rd)\b/gi, '_$1');

/** Programs (beside `DELETE_PROGRAMS`, by `programName`) that make a line a command whatever follows them. */
const SENTENCE_NEVER = /^(?:ri|rni|rmdir|format|diskpart|mkfs|wipefs|cipher|truncate|dd|netsh|ufw|iptables|nft|reg|bcdedit|sc|takeown|icacls|cacls|attrib|mv|move|mi|kill|taskkill|pkill|killall|shutdown|vssadmin|wevtutil|chmod|chown|setx)$/;

/**
 * A line of code, as typed into a code editor, that is no shell's line: a Python `del` of an item or a name's part
 * (`del items[0]`), or a call of a function by its dotted name (`os.remove(path)`, `fs.rmSync(dir)`), which no shell
 * runs. (In a language's own prompt in a terminal it would run: there the window is a terminal, read whole.)
 */
const codeLine = (line: string): boolean =>
  /^\s*del\s+[A-Za-z_]\w*(?:\.\w+)*\[[^\]]*\](?:\s*,\s*[A-Za-z_][\w.[\]'"]*)*\s*$/.test(line)
  || /^\s*(?:(?:const|let|var)\s+)?(?:[A-Za-z_]\w*\s*=\s*)?(?:await\s+)?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+\s*\([^;&|`]*\)\s*;?\s*$/.test(line);

/**
 * A program that only prints or looks for the words it is given (`echo "rm -rf is
 * dangerous"`, `grep -rn "del " .`), with nothing outside its quotes that a shell
 * reads between commands: what is quoted is not run, under cmd, PowerShell or a
 * POSIX shell. (The reading for cmd as well holds every word to be maybe a
 * command; it is right for a line that does more, and too strict for this.)
 */
function onlyPrintsWords(line: string): boolean {
  const bare = line.replace(/"[^"]*"|'[^']*'/g, '""');
  if (/[;&|<>`^%]|\$\(|\r|\n/.test(bare) || /\$\(|`/.test(line)) return false;
  return /^\s*(?:echo|printf|grep|egrep|fgrep|rg|ag|ack|findstr|find\s+"|select-string|sls|write-host|write-output|git\s+(?:commit|log|grep|show)|man|which|where|whereis|type|help|get-help|get-command|gcm)(?:\.exe)?(?:\s|$)/i.test(bare);
}

/**
 * Says which system the machine a desktop call acts on runs: a Mac or Linux has no cmd, so `del`, `erase` and `rd`
 * are no commands there, and a typed line is read as a POSIX shell reads it. Null where it is not known: read for cmd
 * and PowerShell too. Set where the notch is wired (daemon/notch-asks.ts).
 */
export type OwnerWordDesktopOs = (params: Record<string, unknown>) => 'windows' | 'macos' | 'linux' | null;
let desktopOs: OwnerWordDesktopOs | null = null;
export function setOwnerWordDesktopOs(next: OwnerWordDesktopOs | null): void {
  desktopOs = next;
}

/** cmd's own words for a delete, left as words: for a machine with no cmd. */
const withoutCmdWords = (line: string): string => line.replace(/\b(del|erase|rd)\b/gi, '_$1');

/** The line read for each call that sent one into a shell, by the call's arguments: the question about it shows the line (`ownerWordAsks`). */
const linesRead = new WeakMap<Record<string, unknown>, { line: string; rough: boolean }>();

/**
 * What the lines a call sends with Enter do, read as the shell tool's command
 * is (`commandDeletes`, `commandPays`, `commandGuards`), by where they go
 * (`lineGoesTo`). A line with what was carried before it (`deskMove`) is read
 * both ways. Text with no Enter after it runs nothing. `unread`: the line
 * goes into a shell or a code editor and holds what cannot be read here (see
 * `deskMove`, and `runsFromHistory`). The machine is asked which window is in
 * front only for a line that reads as one of these, or one that cannot be
 * read.
 */
async function typedLineDoes(
  toolName: string,
  params: Record<string, unknown>,
  before: DeskBefore | null,
  desk: Desk | null,
  lookFront: () => Promise<FrontSeen>,
): Promise<{ deletesOrPays: boolean; guards: GuardKind[]; unread: boolean }> {
  const none = { deletesOrPays: false, guards: [], unread: false };
  const { sent } = deskMove(lineOf(desk), toolName, params);
  if (sent.length === 0) return none;
  // Each line as typed, with what was carried before it, and what comes after its last control sign (a Ctrl+U typed as
  // text clears what stood before it in a shell).
  const ways = [...new Set(sent.flatMap((one) => [one.line, ...(one.carried ? [one.carried + one.line] : [])])
    .flatMap((line) => [line, ...(/[\u0000-\u0008\u000b-\u001f\u007f]/.test(line) ? [line.split(/[\u0000-\u0008\u000b-\u001f\u007f]/).pop()!] : [])]))];
  const unread = sent.some((one) => one.unread || runsFromHistory(one.line)) || ways.some((line) => commandProgramUnknown(line, 'any'));
  // Several lines sent by one call are also read together: a name set on one and used on the next (`a=rm`, `$a -rf ~`).
  if (sent.length > 1) ways.push(sent.map((one) => one.carried + one.line).join('\n'));
  // A Mac or Linux machine: read as a POSIX shell reads it, and cmd's words are none (decided below, by the window).
  let os: ReturnType<OwnerWordDesktopOs> = null;
  try { os = desktopOs?.(params) ?? null; } catch { os = null; }
  let posixMachine = false;
  const raw = [...ways];
  // Each line with the shell to read it by. Where the window may be no shell, a line of code no shell runs is not read,
  // and a sentence is read as a POSIX shell would read it with its first word in small letters (a Mac's disk and
  // Windows find `Sudo` as `sudo`): cmd and PowerShell run only a first word, which `isSentence` already holds to be
  // none that deletes, and a POSIX shell does not run a `del` in the middle of a sentence.
  const read = (asked: CommandShell, strict: boolean) => {
    const shell: CommandShell = posixMachine ? 'posix' : asked;
    const lines: [string, CommandShell][] = (posixMachine ? raw.map(withoutCmdWords) : raw).filter((line) => line.trim() && (strict || !codeLine(line)))
      .map((line) => (!strict && isSentence(line) ? [sentenceAsPosix(line), 'posix'] : [line, shell]));
    const deletes = lines.some(([line, by]) => (by === 'any' && onlyPrintsWords(line) ? commandDeletes(line, 'posix') : commandDeletes(line, by)));
    return { deletesOrPays: deletes || lines.some(([line, by]) => commandPays(line, by)), guards: [...new Set(lines.flatMap(([line, by]) => commandGuards(line, by)))] };
  };
  // First as strictly as anywhere: a line that reads as none of these, and can be read, asks the machine nothing.
  const widest = read('any', true);
  if (!widest.deletesOrPays && widest.guards.length === 0 && !unread) return none;
  const front = await lookFront();
  // ...except in a window that reaches Windows or keeps cmd's words: a remote desktop or VNC client, and PowerShell
  // (which has `del`, `erase` and `rd` on a Mac and on Linux too).
  const program = front && front !== 'blind' ? windowProgram(front.program) : desk?.front === true && desk.launched !== null ? windowProgram(desk.launched) : '';
  posixMachine = (os === 'macos' || os === 'linux') && !REMOTE_SCREENS.test(program) && !/^(?:pwsh|powershell|powershell_ise)$/.test(program);
  const { goes, posixOnly, unreadAsks } = lineGoesTo(front, before, desk);
  if (goes === 'no') return none;
  // Shown with what was carried before it (the line may hold it), and then as a guess.
  linesRead.set(params, { line: sent.map((one) => one.carried + one.line).join('\n'), rough: unread || sent.some((one) => one.carried !== '') });
  if (goes === 'shell') return { ...read(posixOnly ? 'posix' : 'any', true), unread };
  return { ...read('any', false), unread: unreadAsks && unread };
}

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
 *     command (what the line does is read before, by `typedLineDoes`);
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
async function uiReads(toolName: string, params: Record<string, unknown>, outside: boolean, before: DeskBefore | null, lookFront: () => Promise<FrontSeen>): Promise<ActionCategory[] | 'blind'> {
  const loop = held.getStore()?.marks;
  const desk = loop ? deskOf(loop) : null;
  // A click while a run place holds typed text sends it, as its OK button or Enter does.
  if (/^desktop_(?:click|pointer)$/.test(toolName)) return before?.place ? runPlaceRuns(before.typed) : [];
  if (/^desktop_(?:launch_app|focus_window)$/.test(toolName)) return [];
  if (toolName === 'desktop_press_keys' || toolName === 'desktop_type') {
    const keys = toolName === 'desktop_press_keys' ? keysHeld(params) : [];
    const text = toolName === 'desktop_type' && typeof params.text === 'string' ? params.text : '';
    if (opensRunPlace(keys)) return [];
    if (opensTerminal(keys)) return ['execute_command'];
    const enter = pressesEnter(keys) || /[\r\n]/.test(text);
    const altS = keys.length === 2 && keys.includes('alt') && keys.includes('s');
    // What this Enter sends: what was typed since the last one, up to the line break.
    const typed = (before?.typed ?? '') + text.split(/[\r\n]/)[0];
    if (enter && before?.place && typed.trim()) return runPlaceRuns(typed);
    if (!outside || (toolName === 'desktop_press_keys' && !enter && !altS)) return [];
    const front = await lookFront();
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

/**
 * Space or Enter on its own, with no other key held: it presses the control that has the keyboard's focus, as a click
 * on it does (owner, 10 Dec 2026, R7-2). A control focused first (`desktop_click` with `focus`) and then pressed this
 * way is asked about as the click would be; the focus itself is not.
 */
export function pressesFocusedControl(toolName: string, params: Record<string, unknown>): boolean {
  if (toolName !== 'desktop_press_keys') return false;
  const keys = keysHeld(params);
  return keys.length === 1 && (ENTER.test(keys[0]!) || /^(?:space|spacebar)$/.test(keys[0]!));
}

/** The tools that press whatever is at a place the call itself does not name. */
const RAW_PRESS_TOOLS: ReadonlySet<string> = new Set(['desktop_click', 'desktop_pointer']);
/**
 * A raw press, also typed text given an element (every desktop app clicks that element before it types), and Space or
 * Enter on their own (they press the control with the focus). A drag (`desktop_pointer`) is a press where it lets go.
 */
const rawPress = (toolName: string, params: Record<string, unknown>): boolean =>
  RAW_PRESS_TOOLS.has(toolName) || (toolName === 'desktop_type' && typeof params.element_id === 'number') || pressesFocusedControl(toolName, params);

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
 *     payment, also a line typed into a terminal and sent with Enter
 *     (`typedLineDoes`). It is asked about, also where the product's ordinary rules
 *     would have let it run: a command that deletes ran unasked in a turn that
 *     had read nothing, and "a delete is asked about" has to be true.
 *   - `unseen`: it is a raw click on a screen that can be read and was not,
 *     asked twice. It is asked about like `ask`, with its own reason: a click
 *     is not pressed blind, since "Delete" and "Buy now" are found by reading
 *     what is there.
 *   - `blind`: it is a raw click where nothing can look, in a turn that
 *     holds outside content of another kind than an app it opened.
 *   - `unread-line`: the turn has read outside content, and the call sends
 *     with Enter a line into a terminal that cannot be read here: pasted from
 *     a clipboard the turn did not fill, edited with the cursor or called
 *     back, or longer than is kept (`typedLineDoes`).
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
export type OwnerWord = 'go' | 'ask' | 'unseen' | 'blind' | 'unread-line' | `unasked-${OwnerAct}` | 'unnamed' | 'stranger';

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
  const word = await ownerWordOf(toolName, params, gate, turn, guard);
  // A desktop call asked about is held, if it runs later, to the desk it was asked about on (`ownerWordDeferredCheck`).
  if (word !== null && word !== 'go') {
    const marks = held.getStore()?.marks;
    noteAsked(toolName, params, marks ? deskOf(marks) : null);
  }
  return word;
}

async function ownerWordOf(
  toolName: string,
  params: Record<string, unknown>,
  gate: OwnerWordGate,
  turn: () => OwnerTurn | boolean | null,
  guard?: OwnerWordGuard | null,
): Promise<OwnerWord | null> {
  const told = turn();
  if (!told) return null;
  const now = told === true ? CLEAN : told;
  if (gate.unclassified) return null;
  // What the desk holds before this call. It is moved on only once the call ran (`noteToolRun`). (Not in an owner's
  // turn, or a call whose classifier failed, nothing here reads it.)
  const loop = held.getStore()?.marks;
  const desk = loop ? deskOf(loop) : null;
  const before: DeskBefore | null = desk ? { place: desk.place, typed: desk.typed, unread: desk.unread } : null;
  if (callDeletesOrPays(toolName, params, gate.categories)) return 'ask';
  /** Whether the product's guard for outside content is on for one of these kinds: off means off. */
  const governs = (...categories: ActionCategory[]): boolean => !guard || (guard.enabled && categories.some((category) => guard.governed_categories.includes(category)));
  // Which window a key goes to, asked of the machine at most once for the call.
  let front: Promise<FrontSeen> | null = null;
  const lookFront = (): Promise<FrontSeen> => (front ??= frontProbe
    ? frontProbe(toolName, params).then((seen) => seen, () => null)
    : Promise.resolve('blind'));
  // A line sent with Enter into a shell is a command: a delete or a payment in it is asked about as the shell
  // tool's would be, and so, after outside content, is a guard it lowers or a line that cannot be read.
  const typed = await typedLineDoes(toolName, params, before, desk, lookFront);
  if (typed.deletesOrPays) return 'ask';
  if (now.outside && typed.guards.length > 0 && governs('modify_settings', 'execute_command')) return 'unasked-settings';
  if (typed.unread && (now.beyond ?? now.outside) && governs('execute_command')) return 'unread-line';
  // A command whose program is known only when it runs (`eval "$(...)"`, `& $exe`): after outside content, asked
  // about as a line that cannot be read is.
  const commandLine = callCommand(toolName, params);
  if (commandLine && (now.beyond ?? now.outside) && governs('execute_command') && commandProgramUnknown(commandLine, commandShell(params))) return 'unread-line';
  let reads: readonly ActionCategory[] = gate.categories;
  if (rawPress(toolName, params)) {
    // Space or Enter: the focused control is read as a click's place is, and only a named delete or payment there is asked
    // (decision 4). Where its name cannot be read, or nothing can look (a Mac, screen awareness off), or there is no probe,
    // the key is judged as before by the window it goes to (`uiReads`).
    const key = pressesFocusedControl(toolName, params);
    let looked: readonly ActionCategory[] | 'blind' | null = probe ? null : key ? [] : 'blind';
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
    if (looked === null) {
      if (!key) return 'unseen';
    } else if (looked === 'blind') {
      if (!key && (now.beyond ?? now.outside) && governs('control_app')) return 'blind';
    } else {
      if (looked.some((category) => STILL_ASKED.has(category))) return 'ask';
      // What is at the place is part of what the click does: a click on "Send" is a send.
      reads = [...gate.categories, ...looked];
    }
  }
  // A key, typed text or a browser click: what it sends or runs is read from where it lands.
  const landed = await uiReads(toolName, params, now.outside, before, lookFront);
  if (landed === 'blind') {
    if ((now.beyond ?? now.outside) && governs('control_app')) return 'blind';
  } else {
    reads = [...reads, ...landed];
  }
  if (!now.outside) return 'go';
  const acts = callActs(toolName, params, reads);
  const command = callCommand(toolName, params);
  for (const act of acts) {
    // A send is held to their words: one they did not ask for is asked about.
    if (act === 'send') {
      if (now.covers.includes('send') || !governs('send_email', 'send_message')) continue;
      return 'unasked-send';
    }
    // A command, an install and a change of settings are part of the job they asked for (3 December 2026): not
    // asked about, whatever the turn has read. But a change to what guards the machine, by a settings call or by a
    // command, is always asked about after outside content, whatever their words said (owner, 9 December 2026: a
    // page can put "turn off the firewall" in the words as easily as in the command).
    const kinds = act === 'settings' ? settingGuards(params) : act === 'command' ? commandGuards(command, commandShell(params)) : [];
    if (kinds.length > 0 && governs('modify_settings', 'execute_command')) return 'unasked-settings';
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

/** And for Enter in a terminal on a line that cannot be read in full (pasted, edited or too long), after outside content was read. */
export const OWNER_WORD_UNREAD_LINE_REASON = 'this turn has read content you did not write, and this runs a command line that cannot be read in full here (pasted, edited, too long, or naming its program only when it runs), so it is asked about';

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

/** Each guard as a question names it. */
const GUARD_SAID: Readonly<Record<GuardKind, string>> = {
  firewall: 'the firewall',
  antivirus: 'the virus guard',
  scripts: 'the rule on what scripts may run',
  uac: 'the prompt before a change is made as administrator',
  apps: 'the check on apps downloaded from the internet',
  sip: 'the protection of the system files',
  mac: 'the confinement of programs (SELinux, AppArmor)',
  admins: 'who may do anything on this computer (an administrator is made)',
  audit: 'the record of what is done on this computer',
  remote: 'the block on reaching this computer from another one (remote access)',
  disk: 'the encryption of the disk (BitLocker, FileVault)',
  boot: 'the check that only signed system code starts (boot settings)',
  guard: 'a protection of this computer',
};

/** And for a change of what guards the machine, after outside content: which protection it lowers, said plainly. */
export function ownerWordGuardReason(kinds: readonly GuardKind[]): string {
  const said = [...new Set(kinds.length > 0 ? kinds : ['guard' as const])].map((kind) => GUARD_SAID[kind]);
  const list = said.length === 1 ? said[0]! : `${said.slice(0, -1).join(', ')} and ${said.at(-1)!}`;
  return `this lowers ${list}, and this turn has read content you did not write, so it is always asked about`;
}

/**
 * Whether an approval's reason is one the owner's word asks with after outside content (a send not asked for or to
 * somebody not named, a click nothing can look at, a guard lowered), as the gate wrote it (`<tool>: <reason>`). Its
 * question is then asked in fixed words, not a model's paraphrase of arguments that outside content may have written
 * (owner, 10 Dec 2026; notch/approvals.ts, `notchApprovalHeadline`).
 */
export function ownerWordAskedAfterOutside(reason: string): boolean {
  const said = withoutLine(reason.replace(/^[\w.-]+: /, ''));
  const fixed = [OWNER_WORD_BLIND_REASON, OWNER_WORD_UNREAD_LINE_REASON, OWNER_WORD_UNNAMED_REASON, OWNER_WORD_STRANGER_REASON, ...(Object.keys(ACT_SAID) as OwnerAct[]).map(ownerWordUnaskedReason)];
  return fixed.includes(said) || ownerWordGuardsLowered(reason) !== null;
}

/** Whether an approval's reason is one about a send after outside content: not asked for, to somebody not named, or to a stranger. */
export function ownerWordAskedAboutSend(reason: string): boolean {
  const said = reason.replace(/^[\w.-]+: /, '');
  return said === ownerWordUnaskedReason('send') || said === OWNER_WORD_UNNAMED_REASON || said === OWNER_WORD_STRANGER_REASON;
}

/** The protections an approval's reason says a change lowers, as `ownerWordGuardReason` named them; null when it says none. */
export function ownerWordGuardsLowered(reason: string): string | null {
  const said = /^this lowers (.+), and this turn has read content you did not write, so it is always asked about$/.exec(withoutLine(reason.replace(/^[\w.-]+: /, '')));
  return said ? said[1]! : null;
}

/** The guards a call changes, for the question it brings: a settings call's, or a command's. */
function callGuards(toolName: string, params: Record<string, unknown>): GuardKind[] {
  const command = callCommand(toolName, params);
  const line = linesRead.get(params)?.line;
  return [...new Set([...settingGuards(params), ...(command ? commandGuards(command, commandShell(params)) : []), ...(line ? commandGuards(line, 'any') : [])])];
}

/**
 * A line as a question shows it, at most about 230 letters: whole when it is short; otherwise its start, the part
 * that made it be asked about (the first command in it that deletes, pays or lowers a guard) and its end, with `...`
 * where letters were left out. With nothing found to show, its start and its end.
 */
function lineCut(line: string): string {
  if (line.length <= 200) return line;
  let at = 0;
  for (const part of line.split(/(?<=[;&|\n])/)) {
    if (commandDeletes(part, 'any') || commandPays(part, 'any') || commandGuards(part, 'any').length > 0) {
      const from = Math.max(0, at - 10);
      const to = Math.min(line.length, from + 140);
      const head = from > 50 ? `${line.slice(0, 40)}...` : line.slice(0, from);
      const tail = to >= line.length ? '' : to + 40 >= line.length ? line.slice(to) : `...${line.slice(-40)}`;
      return head + line.slice(from, to) + tail;
    }
    at += part.length;
  }
  return `${line.slice(0, 60)}...${line.slice(-120)}`;
}

/**
 * A reason with the line a call sends into a terminal after it, so that what is approved is seen: in quotes (a quote
 * and a backslash in it written with a backslash before), every sign outside plain ASCII written as its code
 * (`<U+202E>` for a mark that turns the reading order round, `<U+000A>` for a line break), cut by `lineCut`. A line
 * that cannot be read in full is said to be rough: what runs may differ.
 */
function withLine(reason: string, read: { line: string; rough: boolean } | undefined): string {
  if (read === undefined || !read.line.trim()) return reason;
  const shown = lineCut(read.line).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/[^\x20-\x7e]/gu, (sign) => `<U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`);
  return `${reason} (the line it runs${read.rough ? ', roughly' : ''}: "${shown}")`;
}

/** The part of a reason `withLine` added, and the reason without it. */
const LINE_ADDED = / \(the line it runs(, roughly)?: "((?:[^"\\]|\\.)*)"\)$/;
const withoutLine = (reason: string): string => reason.replace(LINE_ADDED, '');

/** The line a reason says a call runs in a terminal, as it is shown (`roughly: ` before one that may differ); null when it names none. */
export function ownerWordLineOf(reason: string): string | null {
  const found = LINE_ADDED.exec(reason);
  if (!found) return null;
  const line = found[2]!.replace(/\\(["\\])/g, '$1');
  return found[1] ? `roughly: ${line}` : line;
}

/** The reason a word asks with, or null when it does not ask. For a change of a guard, the call says which; for a line typed into a terminal, the line. */
export function ownerWordAsks(word: OwnerWord | null, call?: { toolName: string; params: Record<string, unknown> }): string | null {
  const reason = ownerWordReason(word, call);
  return reason === null || !call || !/^(?:ask|unasked-settings|unread-line)$/.test(word ?? '') ? reason : withLine(reason, linesRead.get(call.params));
}

function ownerWordReason(word: OwnerWord | null, call?: { toolName: string; params: Record<string, unknown> }): string | null {
  if (word === 'unasked-settings' && call) return ownerWordGuardReason(callGuards(call.toolName, call.params));
  switch (word) {
    case null: case 'go': return null;
    case 'ask': return OWNER_WORD_ASKS_REASON;
    case 'unseen': return OWNER_WORD_UNSEEN_REASON;
    case 'blind': return OWNER_WORD_BLIND_REASON;
    case 'unread-line': return OWNER_WORD_UNREAD_LINE_REASON;
    case 'unnamed': return OWNER_WORD_UNNAMED_REASON;
    case 'stranger': return OWNER_WORD_STRANGER_REASON;
    default: return ownerWordUnaskedReason(word.slice('unasked-'.length) as OwnerAct);
  }
}
