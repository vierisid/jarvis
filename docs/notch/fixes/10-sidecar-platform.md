# Point 10: the desktop app's platform code is written twice, and the Mac half is partly unrun

Working document for the fix branch. It is removed before the feature merge.

## Original issue

What a person would see, by platform. "Traced" means followed through the
code; none of the Mac items has been seen on a Mac.

1. Mac, where-is or a taught job. Jarvis points at something and the person
   keeps moving the mouse, or presses Shift or Esc, as the ring ends or is
   replaced. The notch, the tray and the page freeze for good. Nothing is
   logged and there is no crash report. Traced: sending a pointer home asked
   the main thread for the camera housing and waited, with the look's lock
   and the hands' lock held, and the main thread takes both inside the taps.
   A timer that sends the pointer home holds the hands' lock alone and meets
   the main thread in a waited click.
2. Mac, fullscreen film. The notch hides itself and never said so. Esc did
   nothing in the player while the page wanted Esc, and the yes pair
   answered a sheet nobody saw. Against rule 166 of the README.
3. Both. The page says "Esc wanted" and then hangs. Esc is dead in every app
   until Jarvis is quit.
4. Mac. While the main thread is busy every key waits on the keyboard tap.
5. Mac. Holding the talk pair and circling sometimes does nothing: two
   "watch the pointer" calls land in the wrong order.
6. Both. With the notch switched off after having been on, the where and
   around polls keep running. Against "with the notch off none of it runs".
7. Mac. A job's paste can land in Jarvis's own window, or in another
   program that moved under the place. Windows refuses both.
8. Every rule is written twice (look, act, host). Items 2 and 7 are what
   that produced. No notch test ran on macOS; on Windows only those named
   `TestNotch*`.

## Impact

Item 1 is the worst: a permanent freeze with no trace, on the platform that
has had the least testing. Items 2 and 3 take a key away from other apps.
The rest is cost: every later fix has to be made twice and proven once.

## Possible solutions

- Freeze. (a) Read the housing from a value kept by the poll that already
  reads it every two seconds. (b) Move every hands call outside the look's
  lock: rejected, the look keeps its order by that lock on purpose. (c)
  TryLock inside the taps: rejected, it hides the bug and drops moves.
- Hidden Mac notch. (a) The window's timer tells Go when it hides, as
  Windows does. (b) Move the whole hide rule into shared Go now: that is the
  host controller (step 4), larger, and it changes Windows too.
- Hung page. (a) Ask the page once a second whether it is there, and stop
  believing what it said about Esc after five seconds of silence. Needs
  nothing from the page. (b) An Esc lease the page renews: cleaner, but the
  page ships with the brain, so it cannot land alone (step 5, point 7).
- Duplication. One shared implementation behind small interfaces for the
  element tree, the act verbs and the host window, with the platform files
  kept to fetching and drawing. Rejected: Go generics over the two element
  structs (the Windows COM thread hop does not fit); merging the three
  Windows hooks now (proven code, no gain this round).
- Never-run Mac code. Fix and prove on a Mac before shipping; or keep the
  Mac notch behind its own switch until a hand checklist passes; or cut it.

## Chosen solution

Safety first, in three small steps that change no Windows behaviour, then
the shared seams.

1. The housing is kept in an atomic (`notchHousingKept`, notch_host.go) and
   the Mac's `home()` reads that. It was the only wait for the main thread
   that a goroutine could reach with the look's or the hands' lock held. One
   more wait sits under the look's lock: `Own`, asked in `Down` and
   `Clicked`. It is safe only because on a Mac both are called by the tap, on
   the main thread, where it is answered in place. That rule is written at
   `Own` and at both callers.
2. The Mac window's timer reports hide and show through `goNotchHidden`,
   which only puts the word down (`notchHideRelay`, notch.go); a goroutine
   tells `NotchService.setHidden`. A hidden window refuses the keyboard.
3. A pulse (notch_pulse.go). From attach the page is asked once a second
   until it has answered once: that proves asking works in this web view.
   After that it is asked only while it wants Esc, and silent for 5 s it
   holds no Esc until it gives a sign again. A page that never answers
   within 30 s is not watched: one log line, and Esc stays as the page says,
   as before the pulse. Known small limit: a page that hangs before its
   very first answer after loading keeps Esc. Something is put on the window's thread every second either
   way; once that thread has run and then stops for 5 s, the log gets every
   goroutine's stack (at most once in ten minutes, five times per run) and
   on the Mac the three taps are held off until it runs again. Afterwards
   the keyboard is asked what is down and only what differs is put right,
   so a hold that was not needed ends nobody's talking.
4. Host controller: one `notchHost` (notch_host_ctl.go) owning loaded,
   hidden, asking and holding the keyboard. A platform reads facts
   (`notchHostFacts`: fullscreen app in front, display kept awake, video
   playing, capture overlay) and offers Show, Hide and Focus; the host
   decides and tells the service. Esc stays with the service and the pulse
   (`takesEsc`), which hear only "hidden" from the host: one owner for Esc,
   and step 5 adds the lease there. The Mac timer only reports facts through
   `notchFactsRelay`; showing and hiding is always queued on the main thread.
5. Esc lease on the sidecar side (the page side is point 7). The page half
   landed with protocol v2 (26 November 2026): the page renews
   `__notch_esc(true)` every 2 s while it wants Esc, says `false` once, and
   calls `__notch_esc_lease(6000)` once if the desktop app has it. What is
   left here: bind `__notch_esc_lease(ms)` and let a claim lapse when no
   `__notch_esc` came for that long. No message or argument changes: the
   binding of `__notch_esc` keeps its one bool (a second argument would be
   refused). 6 s is three renewals, longer than the pulse's 5 s on purpose,
   so the pulse still lets go first on a proven page and the lease covers
   the page the pulse gave up on.
6. Element interface, then the act platform, verb by verb.
7. Mac input thread with listen-only taps.
8. One session object per connection with real stops for where and around.
9. CI: macOS runs the root package's tests (done with step 1); Windows runs
   the root package with a skip list in place of the name pattern.

## Owner decisions

- Bump sidecar/VERSION to 0.14.0 now: yes (2026-11-26). Done.
- macOS `go test` in CI now: yes. Done.
- Mac notch behind its own switch until the checklist passes: decided by the
  owner on 3 December 2026, no switch. "It has passed the checklist I tested
  so it stays on." And the same day: "Mac stays on because I tested it, and
  it works great." Nothing is built for it. Which checklist he ran, and its
  results, are his: nothing of that run is in this repository.
- Esc lease of 6 s, renewed every 2 s, and a lapse lets Esc through: yes
  (2026-11-30, decision B1). Built in step 5.
- Mac paste difference: fix now, not with the act seam (2026-11-30, decision
  B2): a job's paste on the Mac refuses Jarvis's own window and checks that
  the same program is still at the place, as Windows does. Built.
- To confirm: a question brings the Mac notch back over a film (design open
  decision 3, recommended yes). Built in step 4, so the Mac now does what
  Windows does; README's limit line says so.
  Not asked again on 3 December 2026: his rule of 19 November is that the
  Mac does what Windows does. The three step 4 items below were not asked
  either: nothing on screen differs.
- To confirm (step 4): the host does what it decides one caller at a time,
  re-reading the state before it stops, so a question that arrives while
  the watch is hiding the window is no longer lost (on notch/main Windows
  could end hidden with a question up). The call that arrives meanwhile
  returns at once and the show is done by the caller already at work.
- To confirm (step 4): a window never shown is not hidden again (a film seen
  before the page loads); nothing on screen differs.
- To confirm (step 4): a keyboard the page takes while a film's look hides
  the notch is given back at once and the page is answered "no keyboard".
  On notch/main Windows could keep it (same race), the Mac could not.

## Status

- Step 1, freeze: done in "notch: a Mac that cannot freeze on its pointer, a
  hidden Mac notch that takes nothing, and a hung page that keeps no Esc".
  Proven on Linux with a model of the Mac's hands round the real look and
  keyboard (23 orders, plus Own off the main thread); the Mac code itself
  was never compiled.
- Step 2, hidden Mac notch: done in the same commit. Never compiled.
- Step 3, pulse: done in the same commit, reworked after review in "notch:
  the pulse holds a page to answering from when it wants Esc, and a window
  that has not started is not gone". Shared part tested on Linux and run on
  Windows; the Mac tap hold was never compiled. The proof that asking works
  before silence counts: done in "notch: a page keeps Esc until it has
  answered the pulse once". Whether a real WebView2 or WKWebView answers at
  all has never been seen.
- VERSION 0.14.0: done in "sidecar: 0.14.0".
- macOS go test in CI: done in "ci: the sidecar's tests run on macOS", with
  a job limit in "ci: the macOS sidecar job has a limit". Run by the
  runner since 27 November 2026: green after two tests that had never run on
  macOS were fixed ("sidecar: two tests that first ran on macOS with
  notch/main").
- Windows half of step 9: done in "ci: the Windows sidecar job runs the
  root package with a skip list", after "sidecar: six tests that assumed
  Linux hold on Windows". Skip list: the Chromium tests (run on linux),
  two launch_app tests that start /bin/sleep, one that reads
  /etc/localtime. Run on a Windows 11 desktop: 923 tests, 9 listed, 905
  pass, 9 skip themselves, 0 fail. One other run died with an access
  violation inside SHGetFileInfo (exeIconPNG, notch_where_windows.go, on a
  thread with no COM set up); not seen again alone or in a later full run.
  Found and fixed in "sidecar: the where worker asks for program icons on
  a COM thread of its own": on a thread with no COM, the shell call runs in
  the implicit MTA, and when the last thread that held the MTA calls
  CoUninitialize (in the test program, tests that start and end it) the
  shell's objects go away under the call. In the product the around watch
  then held the MTA for the life of the process (since step 8 it holds it
  only while the notch is on), so there it needed that watch to fail to
  start COM; the call was still outside what SHGetFileInfo allows. Made to crash 4 of 4 times in 3 s on the old code
  by one thread starting and ending the MTA; the new code (one locked STA
  thread, 2 s wait, then no icon) survived 4 runs of 15 s of the same and
  gave the same bytes for 137 programs. Review fixes in "sidecar: the icon
  thread pumps its messages, gives up at once while a call hangs, and asks
  a late icon again": while a call that ran past its 2 s still runs, every
  ask says "no icon" at once; the thread waits in GetMessage, so its COM
  window answers (it did not before, seen on the desktop); a program whose
  icon did not come is asked again after a minute, only when the thread is
  idle, and its log line is said once while it is remembered.
  On windows-latest (CI run 46036189217, 8c8770be1): 936 listed, 9 on the
  skip list, 921 pass, 0 fail; the window, pointer and hotkey tests have a
  desktop there. The runner can make symlinks, so TestSaveConfigRefusesSymlink
  ran for the first time and showed that SaveConfig on Windows followed a
  symlink at the config file (oNoFollow was 0): fixed in "sidecar: on
  Windows the config save refuses a symlink or reparse point too", and the
  test passes there.
- Step 4, host controller: done in "notch: one window rule for Windows and
  the Mac, and a question brings the Mac notch back over a film". First
  pinned in "notch: the Windows window rule pinned as a table, on a copy of
  today's code": the tables run against that copy and against `notchHost`,
  and the counted run (shows, hides, tells) matches it step by step. The
  source-text pin in desktop_wiring_test.go is gone. Proven on Linux (with
  -race) and run on Windows from WSL (the tables, plus the screen and sound
  reads); Windows vet and test build clean. Not seen by hand on Windows (try.sh:
  film hides, question brings back, Esc leaves fullscreen, no keyboard while
  hidden). The Mac code was never compiled; its wiring is held by a text test.
  After review, in "notch: review of step 4: a keyboard taken while a film
  hides the notch is given back, nothing is told after the window goes, and
  the Windows wiring is tested" (the Mac code compiles and its tests pass on
  the macOS runner, CI run 46030001191): a focus that a film's look overtakes gives
  the keyboard back and hides the window again; Detach waits for a tell
  under way, and the Mac tells "not hidden" after it at tear-down, as
  notch/main's Mac did; the give-back order is notch/main's again (window
  first, then the word); the order inside each change (told before the
  window moves, holding before the system is asked) is tested on the copy
  and the controller. Windows wiring: a text pin (runs everywhere) and a
  Windows test driving the page's calls through the real entry points; the
  windows-latest job runs both. Every mutant named in the review fails a
  test, the Windows one on a real Windows run as well.
- Step 5, Esc lease (sidecar side): done in "notch: the sidecar holds the
  page to its Esc lease, so a claim not renewed for 6 s lets Esc through
  until the next renewal". `__notch_esc_lease(ms)` is bound (held between
  1 s and 60 s; 0 or not a number takes the lease away) and joins hidden and
  stalled in `NotchService.takesEsc`, which now also says until when the
  claim stands; every renewal moves that on. The keys judge it against each
  Esc as it comes (`notchKeys.escClaimed`, `ev.At <= escUntil`), so a lapse
  needs no timer. `__notch_esc` keeps its one bool. Compatibility: a page
  that sends no lease (older than 26 November) keeps Esc until false, as
  before; a new page on an older desktop app finds no `__notch_esc_lease`
  and leaves the call out, and its renewals are the same one-bool call the
  older app already takes. The lease goes with the window (detachPage); a
  page reloaded in the same window sends it again. Known limit: a brain
  downgraded under a live window to a page older than 26 November keeps the
  newer page's lease, so its one claim lapses after 6 s (Esc then goes to
  the app, the safe side). Tested on Linux with -race (engine, keyboard
  clock, service, binding text). Every mutant tried fails a test: the rule
  in the keys, Reset, the clock, and passing no deadline at each of the six
  places the service tells the keys (the five setters and `useKeys`, the
  watch's start, which `watchKeys` hands over to and a text test holds).
  One mutant is equivalent and survives: timing a `false` as well as a
  `true`, since a `false` takes nothing either way.
- Mac paste parity (decision B2): done in "notch: a Mac paste refuses
  Jarvis's own window in front and a place another program has moved to,
  as on Windows". At the caret: refused when Jarvis is the program in front
  (`macOwnFront`, new; `macWinFront` passes over Jarvis's windows, so Cmd + V
  would have gone to Jarvis). At a place on the screen: the program at it is
  asked for again before the clipboard is touched (`notchActStillIn`, as
  Windows); Jarvis's own window at the place was already refused by
  `macActPress`. Held for both platforms by a text test; the Mac code is
  compiled only by the macOS runner.
- Step 7, phase A (input thread): done in "notch: the Mac's taps live on an
  input thread of their own". One goroutine locked to its thread runs a
  run loop (notch_input_darwin.go); the keys, look and watch taps are made,
  switched and taken out only by work put on it (notch_input.go: a list
  that never waits, and a look at what is wanted that reads it when it
  runs, so the last word wins). Taps keep their kinds. The keys tap is put
  in without the main thread waiting (a refusal falls back to reading the
  keyboard's state, from the input thread); the watch's start waits 2 s at
  most for the thread's answer. The design's A5 was already mostly closed
  by step 3's lookTapMu; this makes it structural. Found on the way: with
  the taps off the main thread, Own (asked in Down and Clicked) became a
  wait for the main thread under the look's lock. The look now asks it
  with no lock held, only while the talk pair is down and no line is under
  way, and a press is the app's if the hands changed meanwhile. The Mac's
  Own waits 100 ms at most; unanswered, a press is taken as on the notch
  (it goes on as without the look, no line) and a waited click as not (it
  counts); logged once a minute. Exception to the rule "no lookHands
  method waits on another thread": Own waits, bounded at 100 ms, with no
  lock held, on the input thread only. A wait-free Own would need the
  main thread to keep a table of click-through windows at every
  setIgnoresMouseEvents site (notch, look overlay, panels, pebble). The pulse still
  holds all three taps while the main thread stands still: the input
  thread can wait on it through Own and through locks. Linux: seam tests
  with -race, Own tests fail on the old looker. Darwin compiled and tested
  only by the macOS runner.
  Review fixes in "notch: review of step 7 phase A: Own is asked only
  around itself, an unanswered press is the notch's, and a late refused
  watch forgets itself".
- Step 7, phase B (listen-only taps): done in "notch: the Mac hears keys
  with a tap that only listens, and keeps Esc with a second tap only while
  an Esc could be kept". Keys: a tap that only listens hears the modifiers
  and a key with Ctrl, Option or Cmd (Esc with any modifier counts as
  such); a second, active tap on keys down and up is in use only while an
  Esc could be kept (notch_keys_esc.go, `notchEscActive`): the page claims
  it and its lease stands, a second Esc within 400 ms would make "twice",
  a taken Esc is still down, or the look draws a line (or its Esc is still
  down). The keyboard tells the input thread when that may have changed
  (claim, lease, Esc down or up, reset); a lease running out or the twice
  window closing is looked at again by a timer. The watch's tap only
  listens. Each tap that should only listen falls back to an active one
  that keeps nothing, as before, if the system refuses it (logged). The
  look's tap stays active and is switched on only while the look wants the
  pointer, as it already was; it is not taken out between uses. Windows:
  no change (no hook is hung on its keyboard). Rule tested on Linux with
  every boundary and the mutants tried; the taps' kinds held by a text
  test; nothing of it compiled here. Review fixes in "notch: review of
  step 7 phase B: a taken Esc held long keeps its tap, an Esc let go
  unseen is let go by the look too, a held Esc is no fresh one, and a late
  watch refusal undoes no newer word": the pulse's resync now lets go of
  the look's Esc too (else the Esc tap stayed on through all typing and
  ate the next Esc); the Esc tap keeps a repeat only when the Esc it
  repeats was taken; a late refusal of the watch's tap forgets the two
  uses only if no caller has said anything since.
- Step 8 phase A, real stops: done in "notch: switching the notch off
  stops the where and around polls and ends the look's threads". A
  `notchSession` per connection (notch_session.go) starts where, around and
  the look's hands on "notch on" and stops them on "off" and when the
  connection ends. A switch waits up to 5 s for all its stops together; a
  stop that hangs is left to end by itself, with a log line. A part whose
  old stop still runs when the notch comes on again is started the moment
  that stop ends, if the notch is still on (the brain says on once per
  connection), so two of a part never run at once. What was heard (the app in front, its title, a password
  field, the call) is dropped with the stop, so the next brain is told only
  what is heard after the next start. Before, both
  polls ran from the first "on" until the program quit. Windows: the where
  hook, the around poll and the look's watch and ink threads now end (their
  goroutines end locked, so the thread goes too); the around poll ends its
  COM start. Mac: the where poll stops and NSWorkspace is no longer
  listened to (no osascript once off); the Mac look keeps its hands as
  before (no threads of its own; its tap is already off when nothing is
  wanted). Tested on Linux with fakes (-race: counts, order, off/on/off,
  reconnect, many switches at once, goroutines back to where they were) and
  through the real connection against a fake brain; on a Windows 11 desktop
  the real where, around and look were switched on and off three times and
  every thread was seen to have ended. The Mac change is compiled only by
  the macOS runner. What stays for the life of the program, idle with the
  notch off: the icon thread and the UI Automation thread (Windows), the
  look's reader goroutine, the Mac look's hands (README rule 51).
  Found on the way: COM gives a hidden window only to the first
  single-threaded apartment in a process, in the product usually the UI
  Automation thread, so TestWhereIconThreadAnswersItsWindow asked for
  something not true there (it failed under some test orders). It now makes
  a window on the icon thread and proves the thread answers it while it
  waits.
- Step 8 phase B, the session owning the rest: done in "notch: one
  session per connection owns the notch's queue, talk, call, look, around
  and where, and notch.configure off stops it too". `newNotchConnSession`
  makes the connection's out queue and every sender (page, talk, call,
  look, around, where); `UseMic`/`UseCalls` give it the pebble's devices;
  `Close` stops, forgets the talk and the call and ends the queue. What is
  kept outside it is one `atomic.Pointer[notchSession]` (the register_ack,
  `notch.configure {enabled: false}` and jobs' hands read it); the
  per-connection `whereDecide` and the hands' own atomic are gone. The
  process-wide parts (notchWhere, notchAround, notchLooker, notchTalk,
  notchCalls) stay, holding what lives across connections, and are given to
  the session. Events, their order, priority and log lines are as before.
  New: `notch.configure {enabled}` switches the session as the register_ack
  does, off and then on again included (today's brain sends only `true`,
  after the register_ack said on, so nothing changes for it). It acts only
  on the session of the connection it came in on: the read loop binds it
  before the handler runs. Tested on Linux
  with -race and on a Windows 11 desktop (shuffled orders); no darwin file
  changed in this phase.
- Step 6, phase A (the look's reading): done in "notch: the look reads
  elements once for Windows and the Mac, behind a small element interface".
  First pinned in "notch: the look's element reading pinned as tables, on
  copies of today's Windows and Mac code": tables over a fake desktop run
  against copies of both platforms' code as it was, and against the shared
  reading over a fake of each platform's fetching; every handle taken is
  given back once. notch_elem.go holds settle, describe, things in,
  siblings and around; the platform files keep fetching (`lookUIA`, read a
  property at a time on the COM thread; `lookAX`, read whole when fetched)
  and how far into a cell the words are looked for (0 Windows, 3 Mac).
  On Windows the reading was also compared live, old copy against shared,
  on a window the test opens (and on the whole screen once, by hand: the
  sweep runs only with JARVIS_LOOK_SCREEN=1 and never prints what it read).
  Two things differ on Windows and neither shows: a line's container has
  all its children fetched (up to 400 handles) where it stopped at the
  sixtieth kept, though none past that is measured; and the names round a
  place come tidied, which `lookAroundNames` did anyway. The macOS runner
  built and tested the Mac change (CI run 46487417052). Review fixes in
  "notch: review of step 6 phase A: a table row per surviving mutant, the
  Windows element held to each field, and a cheaper live test that prints
  nothing it read": every named mutant of notch_elem.go fails a test; the
  Windows element's Children limit, Secure, Local and Release each fail a
  Windows test when broken (run on the desktop); the live test takes about
  15 s on the desktop and 29 s on windows-latest. Three mutants of the
  Windows act platform cannot be pinned live, because every window a test
  opens is Jarvis's own and is refused before them (B8, B9, B11 of the
  review); the tables pin the same steps over the fake.
- Step 6, phase B (act verbs home, front, find, hand, count, pitch): done in
  "notch: home, front, find, hand, count and pitch are done once for
  Windows and the Mac, over a small act platform". First pinned in "notch:
  the act verbs home to pitch pinned as tables, on copies of today's
  Windows and Mac code" (answers, pointers moved, windows brought forward
  and log lines, for both copies and the shared verbs over a fake of each
  platform). notch_act.go holds the verbs (`notchActor`); each platform
  gives `actPlatform`: the window a step names (Windows refuses Jarvis's
  own and one put away, the Mac only one gone), the window in front (the
  Mac passes over Jarvis's own), a program's window of that size, bringing
  one forward, its title, the pointer and the screen's pixels (Windows
  through the look's copy, BGR made RGB; the Mac one pixel to a point).
  Every mutant tried of notch_act.go fails a table (29); on Windows the
  platform is tested on a window the test opens, and four mutants of it
  fail there. One change, only when the look has no pointers (on Windows
  it always has them): count and pitch ask for the window, and pitch for
  the place, before saying "not known", as the Mac did. Owner to confirm.
  The Mac files changed but were not compiled here.
- Step 6, phase C (click, keys, type, copy, paste): done in "notch: click,
  keys, type, copy and paste are done once for Windows and the Mac, and
  notch.act is one set of verbs". First pinned in "notch: the act verbs
  click to paste pinned as tables, on copies of today's Windows and Mac
  code" (answers, presses, keys, words, every clipboard write and wait,
  and the log). The platform now also gives: waiting for a window in front,
  why a window cannot be reached (Windows: run as administrator), the press
  itself (notchActPress, macActPress stay as they were), keys and words,
  Ctrl or Cmd, a Mac's line ends, the clipboard (the Mac counts its changes:
  a copy waits for the count to move and then reads once; Windows reads
  until there are words), the window in front for a paste at the caret
  (Windows: none, Jarvis's own, administrator; the Mac asks the system
  whether Jarvis is in front first), and the program and window at a place.
  Paste keeps both refusals of decision B2 on both platforms ("own" in
  front, "changed" at a place), in the one paste; the text test
  (notch_paste_parity_test.go) now holds the shared paste and each
  platform's part. Every mutant tried of the new verbs fails a table (34);
  the Windows platform's new parts are tested on a window the test opens
  (nothing is pressed, typed or put on the clipboard there). No behaviour
  change on either platform. The Mac files changed but were not compiled
  here.

## Only a Mac can say (and one look on Windows)

- The paste parity: that the notch taking the keyboard makes Jarvis the
  program in front, so a paste at the caret is then refused "own", as on
  Windows. (The place check compares like with like: the paste's `in` comes
  from the circle look's `lookMac.Front`, `notchAppKey(macWinAt(at).App)`,
  the same window list name the new check reads.)
- The lease: whether a WKWebView or WebView2 page in a window that is not
  the active one still renews every 2 s; a timer throttled past 6 s lets
  one Esc through until its next renewal.

Seen on the macOS runner (27 November 2026): it compiles, and every root
package test passes there, the darwin test included. Not yet seen: that the
darwin test fails with the old `home()`. Nothing below has been seen.

- `CGEventTapEnable` called from a goroutine, not the main thread, takes
  effect and does no harm.
- Step 7: taps served by the input thread feel the same (talk pair, yes,
  Esc kept while a sheet is up, a line drawn with the pair, a waited click,
  Watch me recording); the log shows no "refused" line; a click on the
  notch with the talk pair down still reaches the notch; Activity Monitor
  shows one more thread and no growing memory over an hour of use.
- Step 7: a Watch me or watching start whose tap the input thread answers
  after 2 s returns no error; if the system then refuses the tap, both uses
  are turned off and the log says so, but the recorder is not told and
  believes it records. Seen only if the input thread is that slow.
- Step 7 phase B: whether a tap that only listens needs Input Monitoring
  besides Accessibility (the log then says "refused a tap that only
  listens" and the keys work as before); the permissions line already
  prints "Hearing keys". Talk and yes pairs feel the same. With a sheet up,
  Esc closes it and does not reach the app; with nothing up, Esc reaches
  the app and typing never stalls while the notch is busy. Esc twice
  within 400 ms after a sheet closes on the first. Esc while drawing a
  line throws it away. A sheet that comes up and an Esc pressed in the
  same moment: the Esc reaches only the app (the tap that listens passes a
  bare Esc over, and the Esc tap is put in just after the claim), and the
  sheet stays. The moment is normally under 1 ms, up to about 100 ms while
  the input thread is inside Own. Whether making the tap that only listens
  shows macOS's Input Monitoring prompt when Jarvis starts.
- A hidden (ordered out) WKWebView still answers the pulse while it wants
  Esc. If not: Esc is the app's while hidden anyway, and for up to a second
  after the notch comes back.
- App Nap during a long film: the pulse's own goroutine and the page are
  both slowed. A slowed pulse rebases after a 3 s gap and blames nobody; a
  slowed page alone would read as silent.
- Sleep and wake with a sheet up: no "has not answered" line, Esc still the
  notch's after waking.
- By hand, on Windows as well as on the Mac: after start, sidecar.log says
  "the page answers when asked" (and never "nothing watches this page");
  and Esc still cancels a fuse 10 s after a sheet comes up.
- Step 4 on a Mac (it compiles on the runner): a film hides the notch within about 400 ms; `fixture.sh approval`
  during the film brings it back, and it hides again once answered; the
  log says "hidden: a video is playing" and "shown again".
- By hand: where-is ten times while circling the mouse and tapping Shift and
  Esc, with two waits left to time out (no freeze); a fullscreen film with a
  sheet up that asks nothing (Esc leaves fullscreen, yes does nothing, a text
  field does not bring the notch back); kill the WebKit content process with a sheet up
  (Esc works elsewhere within about 6 s, and the log says why).
