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
 *   - a command that deletes, read from its text (`commandDeletes`);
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
  return DELETES.some((pattern) => pattern.test(command)) || pushThrowsAway(command);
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
  if (commandDeletes(commandText(toolName, params))) return true;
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
    const tokens = words.replace(ADDRESS_ANY, ' ').split(/[^\p{L}\p{N}'’]+/u).filter(Boolean);
    // A word after the name is a surname when what follows it is what follows a whole name ("to Anna Bianchi",
    // "send Anna Bianchi the report"), not more of a thing ("send Anna Excel sheet"); in small letters, only
    // when it is a word of the name of somebody else known ("send it to anna bianchi" with a Bianchi known).
    const otherNames = new Set(known.flatMap((other) => wordsOf(other.name)));
    const otherSurname = (word: string, one: OwnerWordPerson): boolean => {
      const at = tokens.flatMap((token, i) => (plain(token) === word ? [i] : []));
      return at.length > 0 && at.every((i) => {
        const raw = tokens[i + 1];
        if (!raw) return false;
        const next = raw.replace(/['’]s$/u, '');
        const low = plain(next);
        if (low.length < 3 || NO_NAME.has(low) || NOT_A_SURNAME.test(low) || partsOf(one).includes(low)) return false;
        if (/^\p{Lu}\p{Ll}/u.test(next)) return next !== raw || SURNAME_FOLLOWS.test(plain(tokens[i + 2] ?? ''));
        // In small letters a word closes a whole name when it ends the place after "to" or a verb of sending
        // ("send the report to anna verdi"), and is no word of time or the like (the review of 9 December 2026).
        const lead = plain(tokens[i - 1] ?? '');
        const closes = (TO_WORD.test(lead) || SEND_VERB.test(lead)) && SURNAME_FOLLOWS.test(plain(tokens[i + 2] ?? '')) && !NOT_A_SURNAME_SMALL.test(low);
        return otherNames.has(low) || closes;
      });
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

/** Capitalised words that follow a name and are no surname: days, months, and the like ("send Anna Monday's notes"). */
const NOT_A_SURNAME = /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|tonight|please|thanks|thank|here|this|that|the)$/;
/** What may follow a whole name: nothing, or the start of what is sent or said ("to Anna Bianchi the report"). */
/** Small words that may end a name's place and are no surname: "send it to anna now". */
const NOT_A_SURNAME_SMALL = /^(?:too|also|again|asap|first|later|soon|right|back|instead|then|tonight|yesterday|urgently|quickly|directly|only|anyway|as|well)$/;
const SURNAME_FOLLOWS = /^(?:|the|a|an|my|our|this|that|these|those|his|her|their|its|it|some|all|hi|hello|thanks|please|now|today|tomorrow|and|or|to|if|whether|about|know|i|i'm|i’m)$/;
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
