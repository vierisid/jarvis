# Point 3: what a sentence means (intent routing)

This file is removed before the feature merge. It is the short record of one point of the notch review.

## Original issue

A sentence typed or said to the notch is offered to thirteen routers in a fixed order (src/notch/real.ts,
`side`): dayOne, mail, put, teach, people, standing, agents, memory, calls, prefs, moves, canDo, saidLine. The
first that takes it wins. Behind them come three more deciders in src/notch/asks.ts: the reading of words that
name somebody, the memory, and the pointing at the screen. Each router has its own regexes and nobody owns the
whole. What the owner saw, and what the corpus now pins:

- After one job was ever taught, "do it" replays that job for good. Said as the reply to the assistant's
  "Shall I send it?", it replays the recorded clicks and keys on whatever is in front. So do "do it by email",
  "continue with the draft to Sam", "finish it by Friday", "repeat that please, I did not hear".
- "every weekday at 9" is read as every day. "every morning at 6" as 18:00. "every night at 11" as 11:00.
  "every 2 weeks on tuesday at 14:30" as every day at 14:30. A second time ("and friday at 4pm") lands in the job.
- "put a meeting with Sam on my calendar for Friday" starts a comparing of calendars with Sam's machine.
- "how do I cook rice" reads the window in front and sends its list of elements, or a picture of it, to the
  model before the question runs.
- Italian commands ("tienimi d'occhio la risposta di Sam", "impostazioni", "fallo") are no intent at all: they
  go to the assistant as a general turn. A few Italian words are fixed words ("guardami", "annulla").
- "pause", typed or said, is an instruction to the assistant, not a pause.
- A value typed into a lit word is parsed by the page: "month" becomes Monday, and characters are stripped.

## Impact

- Safety: a reply to a question can act on the screen at once. The language of a sentence picks the path it
  takes, and so which checks it meets.
- Privacy: window content leaves the machine for questions that are not about the screen.
- Trust: a schedule is rewritten without a word, and the line that shows it has one button, "make agent".
- Upkeep: every new feature adds regexes to a chain where order is the only precedence rule.

## Possible solutions

1. Patch the regexes again. Rejected: it is how the chain got here; each patch moves the capture elsewhere.
2. Reuse the dashboard's voice classifier. Rejected: a 10k token prompt with a room schema, 14 to 23 s locally.
3. A `notch_intent` tool for the assistant's general turn. Rejected: it is the failure of 17 November (an agent
   built by the assistant, switched off and unnamed), and it runs under the approval waiver.
4. A classifier on every sentence, fixed words gone. Rejected: "undo" would wait for a model, nothing would
   work without one, and rule 140 of docs/peers/README.md says the fixed words come first.
5. One table of intents with preconditions and ranks, the fixed words kept as its fast path, and one small
   classifier under them for what they miss. Chosen.

## Chosen solution

The policy already exists for people (docs/peers/README.md, rules 140 to 151): fixed words first, with no
model; under them a closed reading that can only pick one of the things the fixed words do. The fix makes
that the rule for every feature. In steps:

- C1. A corpus that pins today's behaviour, wrong rows marked. No production change.
- C2. One table (src/notch/intents.ts). Each feature contributes entries: id, rank, precondition over a
  snapshot of state, fast path (today's regexes, moved unchanged), examples, must-not-match, effect, and
  whether it acts at once or shows a line first. Resolved once per sentence and kept on the instruction.
- C3. Precedence and preconditions: ranks (what is up, then commands, then things that open), declared
  overlaps, a reply to the assistant's question skips every intent not open in a reply, teach.run needs a
  live context, must-not-match rows for the wrong captures, "pause" as a control word.
- C4. The classifier (src/notch/intent-read.ts): low tier, the sentence plus the intents whose precondition
  holds plus the front app's name, never window content. An answer that is not one of the offered ids is
  "none". It replaces people.read and the screen call for questions that are not about the screen.
- C5. One When (src/notch/when.ts): weekday means Monday to Friday, "morning" and "night" set the half of the
  day, every word of a schedule must be read or it is no schedule. Replaces the four parsers of a time.
- C6. The page sends the raw text of a lit word; the brain reads it and answers with an update or a refusal.

Cost: fixed words stay at 0 ms. A sentence they miss waits about 1.6 s (measured mean, cut at 2.5 s) before
the general turn.

## Owner decisions

- Decision 4 (2026-11-26): the classifier runs on every sentence the fixed words miss. Measure afterwards
  under `notch_intent`, then decide whether plain English questions with no live context may skip it.
- Decision 5 (2026-11-26): "do it again" with no fresh job acts at once only when the job's window is in
  front. Otherwise it shows a line ("Do <job> again?") and waits for the yes.
- B12 (2026-11-30): a bare "at 6" is the afternoon, and the line makes clear the afternoon was chosen, so
  the owner can say otherwise. "morning", "night", "am" and "pm" still win. Built: the agent line from a
  sentence says, beside the lit time, what to say for the morning with the schedule's days: '6 read as the
  afternoon: say "6am" for 6:00.' every day, 'say "Monday at 6am" for 6:00.' on Monday, 'say "weekday at
  4:30am" for 4:30.' Monday to Friday. Said over the line or typed into the time it is those days in the
  morning (the typed reader reads a day, "weekday" and an hour; days that are a list, "Monday and Friday at
  6am", are read when said and refused when typed, never read as one day). The hint goes when the time is
  given again in the owner's own words with its half of the day ("6pm", "18:00", "6 in the evening", typed or
  said: a time said whole that the word already holds is now an answer to the line, with the words it was
  read from), or stepped to another; a bare "6" again keeps it. The ranges are as they were
  on notch/main: a bare 1 to 6 in a sentence, 1 to 7 said over a line or typed into a lit word; 7 to 11 in a
  sentence, "at 12", "noon" and a clock's writing ("06:00", "16:30") are as written. Not changed: what is
  said over a line or typed into a lit word draws the read time lit ("day at 18:00") with no hint; the
  classifier's reading of a sentence in another language carries no guess. The corpus rows are marked.
- Routing answers, 1 December 2026 (questions in .claude/notch-fixes/routing-questions-2026-11-30.md):
  - B13: a bare "stop" stops only the job or line on the notch now; the rest keeps running. "Pause" and Esc
    twice still stop everything. Built in phase A (README rule 270).
  - B14: with a mail draft open, the notch's own commands and "open" / "where is" come first; the rest still
    edits the draft. Built in phase B: mail asks the table for a command or something to open
    (`notchOwnFirst`, bands command and open) and refuses "open ..."; questions were never the draft's.
  - B15: the classifier also sees the window title, the selected text (capped), the element under the pointer
    or with focus (role and name only, never a value or a password field) and the names of visible clickable
    things (capped), all as outside content. Built in phase D for what the desktop app reports today: the
    title (from where it is, `frontTitle`) and the names of what can be clicked (`notch.window`). Not built,
    because the desktop app does not report them: the selected text, and the element under the pointer or with
    the keyboard (the window read has `focusable`, not which one has the focus; nothing reads the selection).
    Each needs a sidecar change: a `selection` and a `focus` (role, name, secure) in `notch.window`.
  - B16: a classifier not done in 2.5 s shows "One moment" and is waited for up to 5 s in all, then falls back
    as before. Phase C.
  - B17: plain questions do not skip the classifier yet: measure first. Not built.
## Owner to confirm

Each of these is how it is built now, and one line to change.

Answered by the owner on 3 December 2026, one question at a time (all of this list that he would see):
- kept as built: "stop" with nothing on the notch says its line; "stop" over an approval is a no; the talk keys
  stay refused while an instruction runs; in a reply only "pause" and "undo" are the notch's own; with a draft
  open "remind me at 5" is the reply's and "tell X" is a word to X unless the reply is to X; an eye is kept at
  once; a sentence that names a colleague keeps its 8 s; a model's pick never acts at once (Italian asks first);
  the window is read on every sentence the fixed words miss.
- changed, and built that day: "stop everything" is the pause (README 260); "repeat that" says the last answer
  again and is no longer the job (README 272); "tomorrow" or "today" typed into a schedule is one moment, done
  once (README 274); a watch with no mail to see says so and offers the way to sign in (README 273).
- to add, and built that day: a schedule on every so many weeks is an agent like any other, rested by the
  notch in the weeks between (README 276); "get the reply from support" knows who support is, by a role each
  person of the organisation has (README 275, docs/peers/README.md 164 to 170).

- B13: "stop" with nothing on the notch (keys pressed at rest, or typed into Home) says one line, "Nothing on
  the notch to stop. "Pause" stops everything.", and stops nothing. Before, it went to the assistant.
- B13: "stop it", "stop that", "stop this", "fermati" and "basta" are the same word as "stop". "Stop
  everything" is still an instruction for the assistant, not a pause.
- B13: "stop" is what one Esc does to the line: over an offer a no, over a fuse an undo (at once, while it
  burns), over work a stop. Over a reply's draft, its offer or its line of times it turns the reply down (Esc
  there is a no); over a draft opened from the list it closes it and keeps the reply.
- B13: over work whose script never asks for the Esc, nothing is said until its line goes; then "did not take
  the stop" is said. Esc on such a line also does nothing.
- B13: over an approval "stop" is a no, as Esc is. A single spoken word can now deny an approval, so a
  speech-to-text that hears "stop" in noise denies it (a bare "no" is not taken for that reason).
- B13: a line shown without being an item (`present`: "Waiting for Leo...", "Building it...") is taken off
  the notch by the talk keys and cannot be reached afterwards: "stop" says it goes on out of sight and points
  at "pause". Stopping it would need the talk keys to leave such a line up while they are held.
- B13: while an instruction of the assistant runs, the talk keys are still refused at the first key, so a
  spoken "stop" cannot reach it; Esc stops it. Letting the keys through would make every other sentence said
  then be refused only after it was said.
- B13: in a reply to the assistant's question, "stop" is the answer and goes to the assistant.
- B14: "tell X ..." with a draft open is a word to X (under its fuse) unless X is somebody the reply is to (the
  sender, its To or Cc, or the first part of one of their addresses, as the organisation's people carry no
  address): then it is what the reply is to say. A name the notch does not know, or "him", is the reply's.
- B14: with a draft open only the bare "undo" and the exact "watch me" phrases ("watch me", "watch me do it",
  "let me show you", "guardami") are the notch's; "undo that" and "I'll show you how it works on Thursday" are
  the reply's. "Open with ..." / "open by ..." are the reply's too.
- B13: a stop whose line neither asks for the Esc nor goes is given up after a minute ("did not take the stop").
  One whose line was taken off by something else before it asked says it was interrupted.
- B14: "remind me at 5", "add that I'm late", "make it shorter" are still the reply's: no command of the
  notch's own has them. Only words that start with "open" are taken out for the assistant; "show me ..." and
  other instructions for the assistant still edit the draft.
- B15: the window is read on every sentence the fixed words miss, where the app's name may be given (the
  privacy cost the design had avoided, A8). Only the title and clickable names leave, never values; never with
  screen reading off, looking away, or the bare desktop; never for a sentence that names a colleague.
- B15: "how do I cook rice" reads the window and points when the reading says it is about the screen (now with
  the window's title and clickable names in front of the model). It could before B15 too, on the model's own
  call; a window title can now push that call, but only for a sentence that is a where or how question.
- B15: a reading shown the screen covers an act only where the owner's own words also ask for it with no model
  (the fixed-word reader): in Italian or unusual wording that can mean one question more.
- B16: spoken, the heard words leave the notch for "One moment" at 2.5 s (the page draws no words on a line
  that listened); typed, the work line says it. A sentence that names somebody here keeps its 8 s and also says
  "One moment" from 2.5 s. Three sentences in a row not read in 5 s rest the reading for five minutes (it was
  three of 2.5 s): a slow model now costs up to 15 s before the rest, not 7.5 s.
- B14: "continue", "run it", "do it again" with a job taught are the job (a line first, or at once with its
  window in front), no longer the reply's. With no job they are the reply's, as before.

- In a reply to a question the assistant asked back, only "pause" and "undo" are still the notch's own. That
  holds after any one-line answer that ends in "?". So "watch me", "paste", "where is ...", "settings" and
  "tell Anna instead" typed or said there go to the assistant as the answer (`inReply` on an intent).
- With a mail draft open, "day one", "look around" and "show me around" are what the reply is to say, as
  "settings" already was. They used to start day one, only because day one stood first in the old order.
- "Repeat that" with a job that was shown some time ago asks "Do <the job> again?", as every way of asking for
  the job does. Whether it should mean the assistant's last answer is not settled.
- "Block an hour with Leo in my calendar" (put, add, block, note ... on my calendar) no longer finds a time
  with Leo: it goes to the assistant as an entry to make.
- An eye ("tell me when Sam replies") is kept at once with nothing asked, as it always was. It is the one
  intent that creates something with no line first and no live context (`alone` says why).
- C4: a sentence that names somebody of the organisation is read in the same one question, but keeps the
  eight seconds and the middle tier people.read had (`notch_intent_people`), not 2.5 s on the low tier.
- C4: "how do I ..." and "where is ..." with no word that points at the screen ("how do I add a page")
  point only when the reading says they are about the window in front. Before, every such question read the
  window. When the reading is late or fails, they point as before.
- C4, changed by B16: "One moment" is shown from 2.5 s (not the design's 0.4 s), and the reading is waited for
  up to 5 s in all.
- C4: "how do I cook rice" still reads the window and sends what is named in it when the reading is late, fails,
  or there is no reader: then it is answered by pointing, as before.
- C4: the reading about colleagues is counted as `notch_intent_people` with up to 320 tokens out; it was
  `notch_peer_read` with 240.
- C4: a model's pick never acts at once. "Fallo di nuovo" with the job's window in front, or "continua" with the
  job just shown, asks "Do <the job> again?" first, where "do it again" does it at once; an eye read out of
  Italian asks "Keep an eye on ...?" first, where "tell me when Sam replies" keeps it at once.
- C5: a schedule that cannot be read ("every 2 weeks ...") goes to the assistant as a turn and no line says the
  notch could not keep it. A lit word typed as no time keeps its value, and since C6 the page says it was not read.
- C6: "tomorrow" or "today" typed into a schedule is refused (the page made it every day); a value read from what
  was typed is drawn on every desktop that shows the line. The rest is in docs/notch/fixes/07-page-renderer.md,
  steps 5 and 6.


## What C1 found that the design had wrong or did not have

- The chain is asked twice per sentence, not three times: asks.ts has three call sites, and one sentence
  passes two of them (line drawn or name checked, then run).
- With a draft open, "do it" is not taken by mail (mail treats a leading "do" as a question). "settings",
  "undo", "continue", "pause" and "tell Anna I'm late" are taken and rewrite the draft.
- With an offer up and a job taught, "do it" said over the offer replays the job instead of saying yes.
- As a reply to the assistant's question, "tell Anna instead" becomes a word to Anna.
- "every day at noon" is read as 9:00 with "at noon" left in the job. "every day at 25" the same.
- In a window that lists its elements, a question that is not in the list sends the list and then a picture.
- The page reads "sunset" as Sunday, "satisfied" and "saturn" as Saturday, "money at 9" as Monday at 9:00.

## What C2 and C3 found that the design had wrong

- An eye ("tell me when Sam replies") has no line of its own: it is kept at once and then said. The table
  calls it "create" and lets it off the line-first rule by name.
- "Find" says whether a job's window is there, not whether it is in front, and it takes another window of the
  same program and size for it. Decision 5 uses the act `front`, which both desktop apps had and the brain
  never called, and takes only the very window.
- The design's must-not-match list was for the classifier. On the fast path a sentence that an intent takes
  never reaches a classifier, so the fast path itself had to stop taking them: the words for the job are now
  the whole sentence, and two narrow guards cover the calendar entry and the "daily ... should" statement.
- "Get the reply from support" (A4) is still a chase: it shows its own line, and whether a name the notch does
  not know may be chased is not settled. It is not marked.

## What C4 found that the design had wrong

- "It replaces two calls": it replaces people.read in the notch, but people.read stays where there is no
  reader (tests, a notch built without `readIntent`), and the turning of fixed words to the reader ("tell
  Leo I love him") stays its own call: those are fixed words, which the reader is never asked about.
- The design's `never` list as "none" examples was not enough: a reading names an intent only through that
  intent's own fixed words (`read.words`), re-put to the table, so the state, bands, reply rule, decision 5
  and line or fuse are the same code as a fixed match, not a second copy of them.
- A question that names a screen thing in Italian ("dov'e il pulsante esporta") had to point at once as it
  did; the list of words that point at the screen has the Italian ones.

## Status

- C1 corpus: done in "notch: pin what every sentence means today in a corpus, wrong rows marked"
  and "notch: the corpus asks the product's own resolver, and its row counts are pinned"
  (src/notch/intents-corpus.test.ts, src/notch/intents-corpus.txt; 242 routing rows, 80 time values, 91 marked
  wrong, counts pinned per section). The chain of real.ts is now one exported function, `notchSide`, that the
  notch and the corpus both call: same routers, same order, same arguments. A taught job done again is let run
  against stand-in hands, so its rows say "acts at once" today and can flip to "a line first" (decision 5).
- C2 table: done in "notch: one table of intents that every part hands its words to, asked once for an
  instruction" (src/notch/intents.ts). Every part has `intents()`, a list; `notchSide` resolves over the table
  and says which intent took the sentence; asks.ts asks once and keeps the answer (`routed`). No routing changed
  in that commit: the corpus stayed as it was but for the "asked twice" pins, now "once". Day one got no
  `noted` hook: its note is made in the one intent that is asked about every sentence.
- C3 precedence, reply rule, control words: done in "notch: a reply is the answer, a shown job asks before it
  is done again, and pause is a word" and, after review, "notch: what is said over a line keeps to its own
  place, a job just shown is still done at once, and only its very window counts as in front". Bands (control,
  up, command, open, said), `over` and `never` held by tests over the corpus, the reply rule, decision 5 with
  the states "front", "fresh" and "shown", the words for the job as the whole sentence, the calendar entry, the
  "daily ... should" statement, "pause" and "pausa". 41 routing rows and 1 time value lost their mark; 27 and
  22 are still marked (C4: 20 routing; C5: 5 routing, 13 times; C6: 9 times; C4 with C5: 2 routing).
  What the review changed: an answer over a line stands before a command only as a plain yes ("do it"), and
  everything else said over a line is asked last, as before the fix; a job shown or saved in the last three
  minutes is done at once, as before; "in front" is the very window, never a lookalike; "undo" stays the
  notch's own in a reply; "continue", "run it" and their kin are no more the owner's word than a bare yes
  when they answer a turn that had none; the model that reads names is not asked about the calendar entry
  or, with a job shown, about a sentence that begins as the job's words.
  Every intent has `act` (none, answer, screen, send, create, command, install, settings) and `first` (acts,
  yes, fuse) for point 1 to read. Nothing reads them yet.
- C4 classifier: done in "notch: a sentence the fixed words miss is read once by a small model, which can
  only pick an intent the table then places" (src/notch/intent-read.ts; `read` on intents; `NotchAsksFor` on
  the turn; people.read folded in as `reads`; the screen gate `pointsAtScreen`). All 20 C4 routing rows and
  the 2 C4-with-C5 rows lost their mark; 15 rows were added, and after review, in "notch: a model's pick
  always asks first, each tier rests on its own, and a question can still be a time or a file for a
  colleague", 5 more (the injection under `job front` and `shown`, three questions for a colleague); the
  model's pick of the job or an eye shows its line first (`how.read`, `readAsks`) (a model that obeys the sentence, a wrong model,
  the job read in front and fresh, replies that are not read). Every missed row now says "read+".
- C5 one When: done in "notch: one reader of a time, which refuses what it cannot read instead of rewriting it"
  (src/notch/when.ts; `NotchWhen` is the one type, read by `readSchedule` for a sentence, `readWhen` for a
  whole value, `whenSaid` for words said over a line). agents.ts `scheduleIn`, teach.ts `parseSchedule` and
  `nextScheduled`, day.ts `notchMoveAt` and said.ts `saidWhen` all ask it. 5 routing rows and 13 time values
  lost their mark; the page's 9 are C6. Kept strings stay as they were: "Monday at 9:00" and "day at 9:00" are
  read by the new reader, so no stored row is rewritten.
  Rows that were not marked and changed, each to a reading that is right: the lit word of a job now reads
  "monday at 9", "every Monday at 9:00" and "morning at 6:00"; "move it to" reads "tomorrow at 9". The page
  never sent those forms, so nobody sees a difference until C6.
  Found on the way, and fixed: an agent's own sentence was read again as a person's words, so "Every day at
  6:00" stood on its card as 18:00. What the notch wrote is now read as written (`exact`).
- C6 page sends raw text: done in "notch: a value typed into a lit word goes to the brain as it was typed, is read
  there by the one reader, and one it cannot read is refused on the page", built once with point 7 step 6. The
  page's readers moved to src/notch/words.ts; a day and a time go through ./when.ts. The 9 page rows lost their
  mark (sections renamed word-sched, word-daytime, word-day, word-free); no row in the corpus is marked wrong now.
  Protocol: additive in version 2 (`text` on a word answer, `unread` on the `ack`). After review, in "notch: a
  typed time means what it meant on the page, read by a typed-word mode of the one reader, but for whole-word days
  and weekday": when.ts's rules for a sentence are not the page's ("6:30" was 18:30, "7" was 7:00), so a typed value
  is read by `whenTyped` in ./when.ts, with the page's meanings and only the two the design asked for changed. No
  unmarked row changes now ("every morning at 6" is refused as it was); 20 rows were added for the hour rules,
  "next friday", "at 9 on mon", "wed 25", "noon", "evening", today and tomorrow, and a day with a time.
- Owner decision B12 (a bare hour read as the afternoon says so): done in "notch: a bare hour taken for the
  afternoon says so beside the lit time, with the words that make it the morning". Corpus: the "at 6" row of
  `@ when said` is marked as decided; under `@ when agent` the three 5.10 rows now say "(read as the
  afternoon)", and 3 rows were added (at 6, at 7, at 06:00): 38 rows, times 121.
- Review of B12: done in "notch: what the afternoon hint says to say keeps the schedule's days, and a time said
  whole is the owner's own".
- B13 phase A (a bare "stop"): done in "notch: a bare stop stops only the job or line on the notch, as one Esc
  does", and after review in "notch: stop takes back a burning fuse at once, says what it really stopped, and
  does to a draft what Esc does". The review found: a fuse burns on through the talk keys, so "stop" waited
  until it had run out; lines shown with `present` were taken for nothing on the notch; and "Stopped" was
  written before anything stopped. A second review round added: a fuse a page said ran out a moment before is
  not taken back; a notch switched off while a stop waits puts nothing up; the stop waits for its line to ask
  for the Esc with no time limit; and "stop" over a reply's offer or its line of times turns the reply down,
  as Esc there does. `said.stop` (control band) in src/notch/said.ts; ./stage.ts gives a "stop" to work and a fuse by
  their kind; the talk keys are told before they end a walk. Corpus: 1 row changed and 19 added, all under the
  B13 comments ("stop" typed was read+turn, now one line; over a line, choices, a draft and day one it was the
  assistant's, the draft's or day one's). Tests: src/notch/stop.test.ts.
- Review round 3 of B13/B14: done in "notch: a reply's stop needs the keys that took its line off, undo that and
  open with stay with a draft, and a stop that is not taken is said within a minute".
- B14 phase B (commands before a draft): done in "notch: with a draft open the notch's own commands and open come
  first, and a word for whoever the reply is to stays with the reply". Corpus (draft, spoken): "settings",
  "undo", "watch me", "tell Anna I'm late", "day one", "look around", "open Slack" changed; "what can you do",
  "tell Leo I'm late", "tell him I'm late", "where is the export button", "remind me at 5" added (the last
  three as they were).
- B16 phase C ("One moment", 5 s): done in "notch: a sentence not read in 2.5 s says One moment and is waited
  for up to 5 s". `NOTCH_INTENT_READ_MS` is 5000, `NOTCH_INTENT_MOMENT_MS` 2500 (src/notch/intent-read.ts);
  ./asks.ts shows the line. Tests with a wound clock in asks.test.ts and intent-read.test.ts. No corpus row
  changes: the corpus answers at once. After review, in "notch: Esc on a typed One moment turns it away, a
  reading after switch-off starts nothing, and spoken One moment shows its words": typed Esc, switch-off,
  the words beside the spoken moment, and address parts that name nobody (team@, info@) are no recipient.
- B15 phase D (what the classifier sees): done in "notch: the reading of a sentence sees the window's title and
  what can be clicked in it, as outside content that can never widen what the words cover"
  (src/notch/intent-read.ts `intentReadScreen`, `NotchAsksFor.screen`; src/notch/real.ts `notchScreenThings`,
  NOTCH_SCREEN_READ_MS; src/notch/where.ts `frontTitle`; src/daemon/notch-asks.ts `window`; tests in
  src/notch/intent-screen.test.ts). Cost: the question grows by about 1,000 characters (about 250 tokens) for
  a typical window (Excel's ribbon: title and 20 names), and by at most about 3,400 characters (about 850
  tokens) with 40 names of 60 letters, on a question of about 2,400 characters plus the table's rules: roughly
  +35% typical, up to about double, on the low tier, for every sentence the fixed words miss. Latency: the
  window read runs before the model is asked, at most 0.7 s. No corpus row changes: the corpus has no screen.
  After review, in "notch: what the screen told a reading does not make the window be read, and its privacy gates
  are pinned" and "notch: a screen reading points only for a where or how question, as on notch/main": a
  reading shown the screen makes the window be read for pointing only when the sentence is itself a where or
  how question by the fixed words (`whereQuestion`), as notch/main did ("how do I add a page" points there and
  here); never for any other sentence.
