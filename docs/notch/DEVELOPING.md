# Developing the notch

How to build and try the notch from a checkout. What the notch does, and the
rules it keeps, are in the [notch guide](README.md).

## Trying a build

One command builds the desktop app from the checkout and runs the brain,
against data kept apart from any installed Jarvis:

```sh
scripts/notch/try.sh
```

- **On WSL** it cross-builds the Windows desktop app into
  `%USERPROFILE%\JarvisNotchDev`, prints an enrolment token the first time,
  starts the brain on port 3143 with its data in `~/.jarvis-notch`, and then
  starts the desktop app. A desktop app that was never enrolled is started
  with the token that was just made, so nothing has to be pasted. An
  installed Jarvis has to be quit from the tray first; a test build that is
  still running is stopped and replaced.
- **Closing the brain's terminal stops the brain.** The launcher tells it to
  stop on a hang-up as on Ctrl-C.
- **On a Mac** it builds `~/JarvisNotchDev/Jarvis.app` (with the helper that
  reads text off the screen, when Swift is there), writes
  `start-sidecar.command` beside it, and starts the app once the brain
  answers, with the token that was just made. The app is started as an app
  (`open`), not as a program from the terminal: macOS gives a permission to
  whoever started the program, and from a terminal the Accessibility
  permission the keys need would be the terminal's. Its log is `app.log`
  beside it. An installed Jarvis has to be quit from the menu bar first.
- The test build has its own profile folder. It cannot run beside an
  installed Jarvis on Windows (single-instance lock). Leave "start at login"
  off in it.
- `--token` prints a fresh token, `--no-build` skips the desktop app build,
  `--no-start` does not start the desktop app. `NOTCH_DATA_DIR`,
  `NOTCH_PORT`, `NOTCH_WIN_DIR` and `NOTCH_MAC_DIR` override the defaults.

### A test build on a Mac

- To macOS the test build is its own program, `com.jarvis.sidecar.notchdev`,
  not the installed Jarvis: the two never share a switch in System Settings.
- `try.sh` signs the app for the Mac it is built on (`codesign --sign -`, no
  certificate). A build with no Apple signature is honoured by macOS once the
  permissions are given.
- A permission switch left by an earlier build can show as on and do nothing,
  so `try.sh` clears what an earlier build of the test app was given
  (`tccutil reset All` for that name only). Every rebuild means giving the
  permissions again, so `try.sh` rebuilds the Mac app only when the desktop
  app's code changed, and `start-sidecar.command` does not start a second one
  beside one that runs.
- The talk keys need no permission. Drawing round a thing, "where is" and
  keeping Esc from the app in front need Accessibility; the picture of what
  was circled needs Screen Recording. Recent macOS versions list
  Accessibility as "Device Control and Data Access".
- The app asks macOS for both permissions when it starts without them,
  watches for the answer, and starts itself again: at once when both are
  given, after 40 seconds when only one is (`sidecar/notch_perms.go`).
- macOS can start the app too ("Quit & Reopen"). So that a test build started
  that way still uses its own profile folder, `try.sh` writes the folder into
  the app's `LSEnvironment` before it is signed.
- When the keys start, the desktop app's log says in one line who macOS takes
  the program for, whether its signature holds as it runs, and what each
  permission answers when asked without prompting.

### A fully empty try

To see what a new person sees (the card, day one from its first word, no AI,
no mail, nothing remembered):

```sh
scripts/notch/fresh.sh
```

It wipes two folders of its own and then does what `try.sh --token` does
with them: brain data in `~/.jarvis-notch-fresh`, and the desktop app in
`JarvisNotchFresh` in the user folder. Nothing has to be pasted. The usual
test data and test build are not touched. Both use the same port, so the
usual test brain has to be stopped, and its desktop app quit from the tray,
first: the script says so, says how when that brain's terminal is gone, and
wipes nothing while one is running.

What is left of the last empty try it stops itself, so the one command is
always enough: the empty brain, known by the lock file in its own data
folder and never by its name, and the fresh build, by its own path.
`--stop` stops the empty try and does nothing else. `--check` says what it
would do and does nothing.

### Playing the demo

With that brain running, in a second terminal:

```sh
scripts/notch/demo.sh            # a menu of moments
scripts/notch/demo.sh mail       # one moment
scripts/notch/demo.sh stop
```

It is `jarvis notch demo` pointed at the test brain. `try.sh` makes the secret
the first time and keeps it in the test data folder. Against any other brain:
start it with `JARVIS_NOTCH_DEMO=<16 or more characters>`,
and run `jarvis notch demo <moment>` with the same `JARVIS_NOTCH_DEMO` set.
What the secret opens, and why it is kept to the one computer, is invariant
13 of the [notch guide](README.md).

### Making real things to try it on

The demo plays sample sentences. Fixtures make real records, found and
answered through the product's own code (`src/notch/fixtures.ts` says what
each does, and that it is harmless):

```sh
scripts/notch/fixture.sh               # a menu
scripts/notch/fixture.sh approval      # an approval a key may answer
scripts/notch/fixture.sh approval 3    # three, for the count and the round
scripts/notch/fixture.sh command       # an approval to run one shell command: echo notch test
scripts/notch/fixture.sh payment       # an approval that is a payment; no money moves
scripts/notch/fixture.sh promise 30    # a promise due in 30 s (two minutes when not said)
scripts/notch/fixture.sh failure       # one failure in the list of open failures
scripts/notch/fixture.sh elsewhere     # approve the fixture approval on the notch as a dashboard click would
scripts/notch/fixture.sh log           # one line per promise that ran
```

It is `jarvis notch fixture` behind the same secret as the demo. A fixture
promise is kept by adding one line to `notch-fixture.log` in the data
directory, with no model: the file is the proof that it ran once. Before
setup is complete the promise executor is not running; with the demo gate
open it runs for fixture promises alone.

To try mail without waiting four hours for a test mail, start the brain with
`JARVIS_NOTCH_MAIL_WAIT_MINUTES=2` (honoured only on a development brain,
where the demo gate is open).

### Asking without a model key

A test brain has no model and no speech-to-text until keys are typed into
its dashboard. Until then an instruction on the notch answers "No model is
set up yet", and yes opens the dashboard. To try the path without keys there
is a stand-in model: it answers from a script written in advance, and
nothing thinks.

```sh
scripts/notch/standin.sh load                          # the sample script, scripts/notch/standin.json
scripts/notch/standin.sh type "what is two plus two"   # as if typed in Home
scripts/notch/standin.sh say "what is two plus two"    # as if spoken, from after the microphone on
scripts/notch/standin.sh say                           # a recording in which nothing was caught
scripts/notch/standin.sh list                          # the script, and the calls the stand-in received
```

With the sample loaded, typing on the notch itself works too: "what system
is this" runs a real tool and answers in a sheet, "run the test command"
stops for an approval first, "explain the notch" is a long answer, "Remember
that Anna prefers calls." writes one fact. Once a real model is set up the
brain refuses all of this.

### The page in a browser

The page can also be tried without the desktop app or a brain, in a browser.
The preview runs the real page with the brain's own demo scripts, and can draw
the outline the desktop app would be given over what the page paints:

```sh
bun ui/src/notch/preview/serve.ts
```

### When Windows refuses the build

A local build of the desktop app is not signed. On a Windows machine with Smart
App Control switched on, each unsigned program is judged by itself: some builds
run and some are refused with "An Application Control policy has blocked this
file". `try.sh` checks for this after building and stops with a message, and
Windows records it in the event log under Applications and Services Logs,
Microsoft, Windows, CodeIntegrity, Operational (events 3077 and 3033).

There is no way around it from this side, and there should not be. The choices
belong to the machine's owner and to whoever holds the signing key:

- test on a Windows machine where Smart App Control is off, or
- have the test build signed. Release builds are signed in CI by a protected
  `signing` environment that is limited to `main` and release tags, so a branch
  build cannot use it as things stand.

### What the logs say

With a current desktop app connected, the brain prints:

```
[notch] "notch-dev" ready, surface: window
[notch] "notch-dev" is showing the notch
```

and the desktop app's log (`profile\.jarvis\sidecar.log` in the test folder)
has the window's size and place, what the page measured, each time the
keyboard was taken or given back, and each time the fullscreen rule hid or
showed the notch.

## The mail reader's parts

The parts, in `src/notch/mail/`: `waiting.ts` (is a person waiting, decided
without a model), `proposer.ts` (does it need a reply, and the reply; mail
reaches the model marked as outside content, and the model never chooses who
a reply goes to), `gmail.ts` and `page/` (the reading), `browser.ts` (a
page's answer longer than the desktop app's 20,000 characters, read in
pieces), `calendar.ts` and `drive.ts` (the calendar and the files, read in
the same browser).

Gmail, Google Calendar and Google Drive are read by their pages as they are
built. A change there makes a step refuse and say so; it never guesses.

- **Calendar** (`calendar.ts`, `page/cal-week.js`): the week view at
  `/calendar/u/0/r/week/YYYY/M/D?hl=en`. Each day's column is a
  `div[role="gridcell"][data-datekey]`, and the key is a number that holds
  the date: `((year - 1970) << 9) | (month << 5) | day`. An event is a
  `[data-eventchip]` with a `data-eventid`. Its hours are read from the line
  Google writes for screen readers, the leaf that holds ", ": "9am to
  10:30am, Title, ..., November 16, 2026" (asked for in English so that the
  words are known). Its day is the column it is drawn in, never the words.
  Whole-day events sit in a row above the hours, outside any day's column;
  their line starts or ends with "All day", and their days are the columns
  they lie over. The title has a place of its own in the event, and the
  line repeats it. Events the owner declined carry "Declined" as a part of
  the line and are left out. Anything written another way is counted as not
  read and left out, never guessed at. The hours are in the calendar's time
  zone and are turned into moments with the browser's, so the reader refuses
  when the zone label on the page ("GMT+01") is not the browser's. What is
  read is what the owner sees: every calendar they have switched on. A week
  takes about three seconds; a full page load each, since an answer given
  while the address changes is thrown away by the desktop app.
- **Drive** (`drive.ts`, `page/drive-search.js`): the search at
  `/drive/search?q=words&hl=en`. A result is a
  `div[role="gridcell"][data-id][aria-label]`; `data-id` is the file's id.
  Its name is the text of the `[data-tooltip]` inside it, and its label is
  the name, then the kind ("Google Slides", "PDF"), then a five-word hint
  about keys that is the same on every result. A search that finds nothing
  shows a `[role="status"]` in the main area after about three seconds. The
  words searched are words only: anything Drive would read as an instruction
  (`owner:`, `-`, quotes) is taken out, because they come from a model that
  read a stranger's mail. Finding is all it does: it opens no file, shares
  none and attaches none.
