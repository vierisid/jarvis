# Jarvis Workflow Automation

A contributor-facing guide to the workflow system: what it is, how it runs, and where every moving part lives. Read this before touching anything under `src/workflows/`.

> **Heads up:** this system was rewritten from scratch on the `feat/workflows` branch. The old in-process executor, the 50-node hand-rolled registry, and `src/vault/workflows.ts` are gone. The runtime now sits on a vendored copy of the [Activepieces](https://github.com/activepieces/activepieces) engine spawned as a child process (not an OS sandbox: see "Trust model"). If you find a doc or comment that still describes "topo sort + self-heal + NLBuilder", it's stale; refer to this file.

## Reading order

A new contributor should read these, in order:

1. This file -- the architecture overview and the source-tree map.
2. [`PIECE_VERIFICATION.md`](./PIECE_VERIFICATION.md) -- the end-to-end "is my piece wired correctly" checklist. Required reading before adding or editing any piece.
3. [`src/workflows/activepieces/UPSTREAM.md`](../src/workflows/activepieces/UPSTREAM.md) -- which upstream commit we vendor, the license posture, and what we deliberately exclude.
4. [`src/workflows/pieces-library/README.md`](../src/workflows/pieces-library/README.md) -- how community pieces are curated, signed off, and installed at runtime.

Looking for why a workflow step's tool result is not wrapped in the
untrusted-content delimiters the way a chat turn's is? See
[A step's tool result is NOT framed as untrusted content](#a-steps-tool-result-is-not-framed-as-untrusted-content).

## What this is

The workflow runtime lets a user describe an automation (in natural language or visually), persist it as a versioned flow, and execute it on a schedule, on a webhook, or on demand. Every flow is a tree of steps. Every step is either an action or a trigger from a piece. A piece is a self-contained npm package that ships an action's `run()` function and the JSON-schema for its inputs.

The runtime guarantees:

- Steps run inside an engine subprocess, never in the daemon's main loop.
- Step output is checkpointed; a paused flow survives daemon restarts via a zstd execution-state backup.
- Connection secrets are encrypted at rest with AES-256-GCM.
- Every piece's metadata (props, output sample, auth shape) is extracted directly from its compiled bundle, not from a hand-maintained registry.

What it deliberately is NOT:

- Not multi-tenant. One daemon, one user. No projects table: every row carries the constant `DEFAULT_IDS.project` (`jrv_proj_default`).
- Not distributed. The job queue is SQLite-backed. The daemon runs up to 3 workflow runs at once (`JARVIS_WORKFLOW_CONCURRENCY`, 1 to 8), each in its own engine process. Runs of one workflow never overlap and keep their queue order, and so do runs of workflows whose graph may use the project-wide store (a store step with `COLLECTION` scope, or a scope chosen from data), because append, add_to_list and remove_from_list read, change and write back as separate calls. A long loop therefore holds up only its own workflow and such store users. A continuation (an approval, an answer, a due timer) is claimed ahead of runs that have not started. A run still waiting for a worker says so in its Runs detail: "Waiting for another workflow run to finish (N ahead)."
- Not a marketplace. The set of installable pieces is the curated catalog under `src/workflows/pieces-library/` plus the Jarvis-authored pieces in the vendored tree. Users cannot side-load arbitrary npm packages.

## Upgrade notes

### Workflow effects now pass an Authority boundary

Every `/v1/jarvis/*` call a step makes -- `tools`, `notify`, `agent`, `workflows`,
`context` and `llm` -- goes through a daemon-owned gate before it dispatches.
Practical consequences:

- A denied Authority category, an emergency pause, or an emergency kill stops the
  step instead of letting it run. The failure names the category that blocked it.
- A category the user put under approval parks the run at a waitpoint and delivers
  an approval request. The run resumes on approval and fails on denial or expiry.
  This is why `jarvis-context` reads can now answer `202` instead of `200`.
- A notify step whose every channel is the owner's own screen (`dashboard`,
  `desktop`) asks for no approval, even while `send_message` is governed: it
  shows the owner the same text an approval card would have shown, and no one
  else. It is judged as `read_data`, so it still records its effect row and
  audit row, is held by Pause, refused by Kill and stopped by cancellation, and
  an override or context rule on `read_data` applies to it while one on
  `send_message` no longer does. `auto`, `telegram`, `discord`, `voice` (spoken
  aloud to the room) and any mix that includes one of them stay `send_message`.
  To make self-notifications ask again without asking for every read, add a
  context rule on `read_data` with the condition `tool_name` set to
  `workflow_notify` and the effect `require_approval`. A repeated
  `idempotencyKey` is deduplicated before any approval is asked.
  A card for such a notice that an earlier version created (when every notify
  was a governed send) and parked is not retired and not approved for the owner:
  it stays a waiting card until answered. Approved, the step delivers once and
  the run continues; denied, it ends as denied. The recorded effect is moved to
  the new category only when the request, the workflow version and the tool are
  unchanged and its frozen channels are still only the owner's own, so any
  other change after the card was made is still refused as a changed effect.
- Each effect is recorded in `workflow_effect` with its frozen arguments, target,
  decision and outcome, readable at `GET /api/workflow-runs/:runId/effects`.
- A tool that fails reports a typed outcome rather than a result that happens to
  read like an error: `blocked` (a known prerequisite, e.g. the machine is
  offline) answers `409`, `error` (the remote handler reported failure) `422`,
  and `unknown` (completion could not be established) `502`. `jarvis-tool`
  requires success by default and asserts the outcome itself, so an HTTP `200`
  alone cannot satisfy a step. Clearing its `Require successful action` box is
  for an explicit availability probe: the call answers `200` with the unchanged
  failure outcome so the graph can route on `{{step.outcome.status}}` or its
  stable `code`. It changes how the reply is reported, never what is dispatched,
  and it does not bypass Authority, emergency state, cancellation or approval.
  Every one of these is a terminal receipt: repeating the step, or restarting
  the daemon, returns the same failure without dispatching again.
- A `jarvis-tool` step runs only the tool it names: a call for that step
  asking for any other tool is refused, and a step that names no tool runs
  none. The `toolName` must be written directly: a templated one (`{{...}}`)
  would let run data, such as a webhook body, choose the tool, so readiness
  refuses it and a run refuses it with `WORKFLOW_STEP_INPUT_NOT_FIXED`.
- `jarvis-tool` invokes bounded tools, typed `ToolDefinition.workflowEffect`
  adapters and the explicit reviewed UI set in `src/authority/ui-intent.ts`:
  browser navigation, click, type, key press, hover and scroll; desktop app
  launch, window focus and targeted `desktop_click` actions. Each UI action
  requires a separate dashboard approval using its live guard, even at full
  Authority. These actions cannot run unattended. A restart, changed session
  or missing guard refuses dispatch.
- **The card shows what will run** (#1314). Every frozen argument is on it as
  one line of escaped JSON (the full URL for `browser_navigate`), each marked
  when run data chose it (a templated param of a direct step) or when a
  delegated agent did; the computer it runs on by name and id; and the page,
  element or window as Jarvis last saw them (display only, never a binding;
  a desktop label comes only from this run's own structured snapshot). A value
  over 600 characters, a card over 1000, a parameter the tool does not take
  or more than 20 values is refused with `CARD_CANNOT_SHOW`: never shown cut.
- **The computer is one a person chose** (#1314). A browser or desktop action
  runs only on the computer the workflow was enabled against (its pin) or,
  for a direct step, the computer the step names literally, by exact id or
  name. A templated `target` (or templated params as a whole) is refused at
  composition and activation. A delegation whose role has browser or desktop
  tools counts as a computer step when the pin is chosen, so it is pinned at
  enable; it never runs on a computer the agent names. Without a pin the
  action is refused with `WORKFLOW_MACHINE_UNPINNED`, which shows on the
  Workflows list and in a "Workflow needs attention" notice: enable the
  workflow to pin its computer, or name the computer in the step. A pin made
  with nobody choosing (the startup pass, a saved draft) keeps the run on one
  computer but does not count, and pins made that way before #1314 carry no
  mark and still count. A flow whose own steps act on the screen is refused
  whole at admission; a delegation is not, since its agent may never touch a
  screen: only the agent's browser, desktop and screenshot calls are refused,
  with a sentence saying why (enable again; no computer could serve it when
  enabled; or, for a screenshot from a role with no browser or desktop tools,
  use a role such as `computer-operator`). Upgrade note: an enabled flow that
  delegates to a role with browser tools was pinned with no computer before
  #1314, so its agent's browser calls are refused until the flow is enabled
  again. The check reads the pin before anything resolves a computer, so a
  refused call binds the run to none. The same rule covers a delegated
  agent's screen reads (screenshots, snapshots, window lists) and a
  `run_skill` step, which replays recorded clicks and typing.
- **A direct step is held to its step** (#1314). The tool route trusts the
  step-name header, so a reviewed UI call must send exactly the params its
  step states: literal values as written, the text around a template kept, no
  extra keys (`WORKFLOW_STEP_INPUT_MISMATCH`, audited).
- **Cards that are not element-bound expire** (#1314). A workflow card for
  `browser_navigate`, `browser_scroll` or `browser_press_key` expires five
  minutes after it was raised, the wait an inline chat approval gives; an
  approval dispatched after that is refused (`APPROVAL_EXPIRED`), never run.
  A workflow key press runs only in the browser on the Jarvis computer itself,
  bound to the document reviewed (checked against the live page before the
  key is sent); a key press bound for another computer is refused at
  composition, activation and dispatch, since the sidecar cannot compare the
  document. Use `browser_type` with `submit` to press Enter in a field there.
  Same-document navigation (pushState, hash) keeps the document, so it does
  not retire a key-press card.
- A direct `desktop_click` takes its element id from run data; a desktop
  element id written into a workflow names nothing and is refused, as is a
  direct `get_value` read. Desktop work belongs in a delegation with the
  `computer-operator` role, whose tools are listed one by one (browser and
  desktop only: no clipboard, screen capture or system info). A delegated
  `desktop_click` with `action: get_value` is a read and needs no mandatory
  card, like `ui_act` `get_value`; its `control_app` floor stays.
- Desktop control off (`desktop.enabled: false`) refuses desktop tools when a
  workflow is composed or enabled, and closes desktop cards still waiting.
  Screen awareness off refuses everything that hands back what is on a
  screen, in chat, delegations and direct steps alike, and hides it from the
  model (owner decision on #1314): the screenshots (`desktop_screenshot`,
  `capture_screen`, `browser_screenshot`) and the text reads
  (`desktop_snapshot`, `desktop_list_windows`, `desktop_find_element`,
  `ui_snapshot`, `ui_act`, which returns the surface it changed, a
  `desktop_click` with `action: get_value` in any case, `run_skill`, whose
  replay reads each surface it acts on, and starting a `record_skill`
  recording), with `SCREEN_CAPTURE_DISABLED`. `browser_navigate`,
  `browser_snapshot` and `browser_evaluate` keep working: they read the Jarvis
  browser's own tabs (its own profile, never the person's Chrome), not the
  person's screen (owner decision on #1314). A person can browse in that
  visible browser too, and those tabs are readable the same way. The structural surface reader refuses on its
  own, so no other caller reads past the switch. Launching or focusing an app
  still works, with the window title it would report hidden. The pebble's
  screen context, its region capture and the Brief's screenshot attachment
  stop too, the prompt says awareness is off, a live voice session's tool
  list is re-sent when either switch changes, and waiting cards for any of
  these are closed. What awareness recorded before is hidden too while it is
  off: the `/api/awareness` history routes (captures, a capture and its image,
  sessions, stats, the daily and weekly reports, insights and the live
  context), what is derived from captures (suggestions, routines,
  compositions, a suggestion's learning, opportunities and the Brief's
  prepared opportunities) answer `409 AWARENESS_OFF` with no data, and so do
  the writes on them (accept, retry, dismiss, act, opportunity feedback and the
  prepared-opportunity ensure, dismiss and retry, and the Brief's activation
  read, approve and dismiss), which answer with the records they change; the
  Brief's Today stack, the Opportunities room (a proposal with an action in
  flight included; it comes back when awareness is on) and the Routines panel
  (an open routine whose save is refused included) show "awareness is off" and
  clear what they showed before, as soon as a read or an action is refused;
  screen-capture observations are left out of every observation read (the
  Logs room, the palette search, the agents' prompts); the awareness
  service's own read methods, the live context and the current session
  included, return nothing; the background composers that turn recorded
  evidence into drafts wait until awareness is on: one that is draining when
  it turns off stops before its next job, a composition already running is
  held before its next model call, including a provider retry or fallback
  inside one call, and goes back to the queue unspent (a prepared job only
  until its draft workflow is attached: after that a failure fails as before,
  and a job dismissed meanwhile keeps its spent attempt), and
  prepared-opportunity discovery and the opportunity notification outbox
  hold on the switch itself, so nothing queued is lost; the automatic help
  that sends screen text to the background agent (error and struggle
  research, and the event reactor's turns on awareness events) does not
  start while awareness is off, stops before its next model call, provider
  retry or tool run once it turns off, runs on a thread of its own so the
  screen text never enters the background agent's history, and a result
  that finishes after the switch is not shown, toasted or spoken; a
  suggestion's or a fix's spoken copy stops before its next sentence and
  its channel copies (the urgent echo included) before their next retry; an
  awareness event that arrives after the switch (a capture still in flight)
  is dropped, so no `awareness.*` flow or dashboard gets it, and the
  capture itself is not sent for screen analysis (a provider retry
  included), evaluated into a suggestion, summarised into a session topic or
  matched against goals, and a daily or weekly report being written when it
  turns off is not sent on (a provider retry included) or handed out; and a
  flow's
  `awarenessRecent` context returns no activity. Vault entities and goal notes once written from awareness are
  ordinary data and stay visible (owner decision). Nothing is deleted; it shows
  again when awareness is turned back on. Not covered: shell commands
  (`run_command`) that read the screen (owner decision: left as is) and the
  operator-only debug RPC. A run admitted while a
  switch is off says which switch, not that the action is unsupported.
- Direct browser steps keep live snapshot generations per workflow run, across
  snapshot, approval and execution, independently of chat and other runs. Local
  and remote element actions use the snapshot that run actually read. Replaying
  a saved snapshot receipt after restart or eviction of the live reader does not
  restore a live binding: take a fresh snapshot in a new step/run. UI approvals
  themselves remain process-bound and require a new run after restart.
- Raw scripts (`run_command`, `browser_evaluate`), focused-window desktop input
  (`desktop_type`, `desktop_press_keys`), `ui_act`, skill recording/management and
  `browser_upload_file` remain unsupported as direct steps. Upload has no
  computer-bound workflow adapter or sidecar route. Composition and activation
  reject these with `WORKFLOW_TOOL_UNSUPPORTED`; use a supported connector or
  reviewed adapter. For desktop text work, the `computer-operator` role uses a
  fresh snapshot, targeted `desktop_click` with `set_value`, then `get_value`
  readback. Those value actions require Windows and a compatible control; an
  unsupported editor is a blocker, not permission to type into the focused app.
- `run_skill` is the recorded click sequence a flow may invoke, because a skill is
  reviewed content with its own per-step classification (`GATED_TOOLS` in the
  same file). A step `{ toolName: "run_skill", params: { name, params } }` is
  gated on every category the skill's stored steps reach, worst case first (a
  click on Send in a mail app is `send_email`); the approval card reads what
  will actually happen with the resolved parameter values; the effect target
  records the skill's name and version and pins the run to one machine, so a
  skill re-recorded after review, or a different computer, blocks dispatch. A
  skill that cannot run (unknown, disabled, integrity failed, bad parameters)
  is a `blocked` outcome with nothing started; a skill that stops part way is
  an `error` outcome whose earlier steps may have run. Recording and deleting
  skills stay chat-side.
- Community pieces are unaffected by the gate: they run in the engine and never
  reach the daemon's tool surface. See `Governed pieces` below for the verified
  ten, and `src/workflows/pieces-library/README.md` for the curation path.
  Their actions run without approval, but not unseen: each dispatch leaves an
  audit row and obeys Pause and Kill. The dashboard says so (#955) in the
  Library's Community section (both modes), under governed categories in the
  Authority room, and with a "Not approval-gated" badge on each community
  action step in the flow editor. A verified or governed core step shows the
  category Authority judges it as instead ("Authority: Send email"), or its
  worst case when its settings decide ("Authority: up to Delete data" for an
  HTTP request); the daemon sends it as `gatedCategory` on each action of
  `/api/workflows/pieces`. Since #961 the HTTP request step is governed
  (see `Core pieces` below), and so are the GraphQL, SMTP and FTP/SFTP steps.
  The built-in steps that act only inside the run (delay, signed-in approval
  requests, schedule, store, the file, text, date, math, image, PDF, CSV, XML,
  crypto, QR code, data mapper and data summarizer helpers; upstream's PDF
  "Convert to Image" is not loaded, as it runs a shell) run
  without approval and leave no row of their own; the Authority room note
  says so. Which pieces count is `src/workflows/runtime/step-admission.ts`,
  which both the admission and `/api/workflows/pieces` (`notApprovalGated`)
  read.

### A dashboard notification is saved, not only shown

A `jarvis-notify` step to `dashboard` (or `auto`, which includes it) saves the notification in the
daemon's `dashboard_notifications` table, then sends the live toast to any open dashboard tab under
the same id. Saved means delivered: the step succeeds whether or not a tab is open, so a 9:00
reminder is not lost when nobody is looking at 9:00. The row keeps the message, priority, time, flow
id and run id.

- The dashboard loads the unread rows when it opens (`GET /api/dashboard-notifications`) and shows
  them in the Needs you notifications list and as a toast. Marking one read
  (`POST /api/dashboard-notifications/:id/read`) clears it for every tab and every later visit.
- A deduplicated notification (same idempotency key) is claimed before anything is saved, so it is
  stored once.
- Retention: at most the newest 200 rows and nothing older than 30 days, read or not, trimmed on
  every insert. A message longer than 32,000 characters is saved shortened, with a note saying so.
- Deleting a workflow (the ordinary delete and the Brief purge) deletes its saved notifications.
  Removing it with Undo available keeps them.
- If the row cannot be saved, the dashboard channel is failed, and the step fails when no other
  channel delivered. If the live toast throws, or a Pause, Kill or cancel stops it, after the row
  was saved, the step reports the send as unconfirmed and its idempotency key stays used.
- The saved text is the workflow's own output and may carry outside content it read. It is shown
  as plain text and is never given to a model.
- `auto` with no tab open also shows the desktop notification, as before. `voice` still needs an
  open dashboard to play the audio and reports so when none is open.

### A step's tool result is NOT framed as untrusted content

In a chat turn, a tool that reads outside content has its result wrapped in the
untrusted-content delimiters (`markUntrustedToolResult`, `src/roles/untrusted.ts`)
and most of those tools also taint the turn, so the next governed action needs
approval. A `jarvis-tool` step does neither. That is a decision (#573), not an
oversight.

Eight of the tools a step can name are untrusted sources: `read_file`,
`get_clipboard`, `browser_snapshot`, `browser_screenshot`, `desktop_snapshot`,
`desktop_find_element`, `desktop_list_windows` and `run_skill`. None is framed
on this path.

Worth knowing that framing them would have meant two entry points, not one:
`browser_screenshot` returns text and image content blocks rather than a string,
and `markUntrustedToolResult` is string-only -- the chat path frames that shape
through `markUntrustedToolBlocks`. (`capture_screen` and `desktop_screenshot` are
reachable and return blocks too, but are not untrusted sources even in chat.) The
decision declines both entry points deliberately.

**The rule is: frame where content enters a MODEL's context, not where it leaves
a tool.** In a chat turn those are the same place, which is why the framing sits
on the tool, and why reasoning across by analogy feels right. In a workflow they
come apart -- a step's result goes into the flow graph as **data**, read by
`{{ }}` expressions and by other steps -- so framing the tool boundary here puts
the frame in the one place with no model behind it. `src/goals/rhythm.ts` already
does it the other way round for workflow content: it frames a failed step's error
message at the **prompt**, and says so in its own note.

Framing the data plane would not be a cost paid for safety, it would be silent
corruption:

- `read_file` -> `write_file` in a flow would write the preamble and delimiters
  **into the file**, deterministically, every run, unattended. The chat path
  accepts a weaker form of this (see `wrapUntrusted`) only because a model
  re-renders the content and a person is watching.
- Any step routing on file or clipboard contents breaks.
- **The author could not repair it.** `{{ }}` is a data interpreter with no
  method calls -- `safe-expression.ts` rejects any call expression with
  "function calls or other executable syntax" -- so there is no supported way to
  strip a preamble from a string. The only escape is a `CODE` step, which runs
  arbitrary JavaScript with this machine's privileges and is off by default. So
  framing would push flow authors to enable code execution in order to clean up
  a mitigation.
- The value is also merged into `flow_version.sample_data` after a successful run
  and replayed as step **input** for test-from-here runs, so a frame would reach
  future runs' inputs, not just this one's replay.

Against that, the benefit is the weakest form of the chat benefit: there is no
taint gate on this path, and the approval card that does exist reviews the frozen
**arguments** before dispatch, so it never sees a result.

**What is protected.** The other *tool-result* route from an untrusted source
into a workflow -- a delegated sub-agent (`jarvis-agent`) -- is fully covered:
tool calls made
inside the sub-agent are framed by `sub-agent-runner.ts`, taint is recorded per
call, carried across checkpoints by `m7-agent-delegator.ts` and persisted on the
delegation row, and a taint-gated call in a workflow delegation becomes a durable
pause rather than a silent pass. So a workflow does have a framing-and-taint
path; it is the agent path, and the unframed adapter path is the data path.

**The computer is the exception (#1314).** A DIRECT `browser_*` or `desktop_*`
step's result -- `browser_navigate`'s page and every browser or desktop read --
reaches the flow framed as untrusted content, exactly as the chat model would
see it (`frameComputerStepResult`). The trade above is accepted for these: a
screen is written by whoever controls it, and a flow reads one to hand it to
something that decides. The effect receipt keeps the tool's own value; only what
the step receives is framed. Values a later card shows that came from run data
are marked as such on the card, which is the workflow form of taint.

**What a step CAN still do.** `browser_navigate` can run after individual live UI
review; `run_command` remains refused. `run_skill` is a governed adapter and a
recorded skill step may `navigate` with a caller-supplied value. Via that skill,
a flow can point the browser somewhere and read the page with a following
`browser_snapshot`. The skill path requires approval when its resolved category
is above the run's authority floor, so a permissive configuration may dispatch
the skill without a card. The webhook trigger ingress is public and unauthenticated by
design, so `{{trigger.*}}` is attacker-influenceable and flows into tool
parameters and prompts.

**Corrections to #573's own premises**, since a reader coming from the issue will
hit all four:

- `ui_snapshot` is listed there as reachable. It is not -- nor is `ui_act`, which
  is an untrusted source in chat and would be the obvious next request. Neither is
  in `BOUNDED_TOOLS` or `GATED_TOOLS` and neither declares a `workflowEffect`, so
  `toolEffectCapability` refuses both. The reachable set is the 23 names in
  `untrusted-reach.test.ts`, measured by putting every production tool to
  `toolEffectCapability`: 14 bounded or gated names, of which 8 are untrusted
  sources kept byte-exact, plus the 9 reviewed computer actions, whose
  results are untrusted and framed (below).
- "Nothing in `src/workflows/` imports from `src/roles/untrusted.ts` at all" is
  stale: #567 added two importers, `adapters/tool-registry.ts` and
  `runtime/service-backends.ts`.
- "A workflow has no approval card mid-run" is false: the effect boundary creates
  a real approval request with `executionMode: 'workflow'` and a MANUAL
  waitpoint, and `/v1/jarvis/tools/invoke` answers 202 while the step waits. The
  true and narrower point is that the card reviews the frozen **arguments**
  before dispatch, so it never sees a result -- framing still buys no gate, just
  not for the stated reason.
- "No taint gate" is true of this path only. The delegation path has a full one,
  described above.

**Still open, and NOT yet filed as their own issues** -- do that before relying on
this section:

- An author-composed `jarvis-ask` prompt interpolating `{{step.result}}` (or
  `{{trigger.*}}`) sends outside content to a model unframed. The fix is at the
  prompt boundary with provenance, and provenance does not survive the sandbox
  today.

*(A third item stood here -- `withInstructions` burning its redelivery TTL on a
process-wide singleton, so a workflow `browser_snapshot` suppressed the webapp
playbook for the chat model. It was filed as #586 and is fixed; the delivery
tracker is scoped, and this path runs with delivery off. See the note below.)*

Both premises this decision rests on -- the reachable tool set, and the list of
readers that carry step output out of the data plane -- are pinned by
`src/workflows/adapters/untrusted-reach.test.ts`, derived from source. Widening
either fails that test and sends you back to this section.

The optional onboarding result reader (`src/onboarding-next/result/reader.ts`)
is a person-facing reader in that inventory. After actor/project receipt and
exact flow/version checks, it returns only the title, persisted graph, identity
and current bounded readiness. It never forwards the whole version, captured
step output, composition responses, notes, or run records, and calls no model.
Its projection regression includes hostile values in omitted columns. Graph
labels and inputs remain authored data for the canvas; a future model consumer
must frame them at its own prompt boundary. This does not widen the workflow
step adapter's unframed tool-result boundary.

One related correctness note: the adapter **drops** a carrier's trusted trailer
rather than concatenating it. A trailer is repo-authored instructions to a model
(the webapp template playbook, reachable here via `browser_snapshot`), and a flow
has no model to read one, so concatenating would write the playbook into files by
the same route as above and would put page text directly against repo-authored
instructions with no boundary between them. It also removes #572's lever from the
workflow data plane as a side effect: the template is chosen by regexing
page-controlled text for a URL, so a page could influence *which* playbook was
attached, and now none is.

And the step runs with site-playbook delivery **off** (#586), which is the other
half of that same decision. Dropping the trailer keeps the playbook away from a
consumer that cannot use it, but a delivery is recorded when the tool *offers*
one, and the tracker's 30-minute memory is shared with the chat model: one
`ToolRegistry` is built at daemon startup and the module-level browser tools go
into it, so a workflow step, every chat conversation, the approval executor and
every delegated sub-agent all held the same memory. A step's snapshot therefore
used to leave the chat model with no playbook for the next half hour -- one
context silently suppressing another's prompt content, which is the defect
whichever way round it happens. A workflow step now counts as **no scope at
all**: `actions/tools/template-delivery-scope.ts` is entered at the adapter, and
`withInstructions` checks it before it resolves a template and before it records
anything, so the step cannot spend a slot it was never going to use.

A workflow AGENT step is not a workflow tool step: it is a sub-agent with its own
model reading its own results, so its **non-governed** reads deliver under that
run's own scope (`browser_snapshot` takes no approval card). A **governed**
dispatch is different -- it crosses the durable effect boundary, which collapses
the carrier into one string for the receipt, so it is suppressed there for the
same reason the approval executor is. Since `browser_navigate` is always governed
(`authority/ui-intent.ts`), a workflow agent step's playbook arrives with its
first snapshot rather than with its navigation.

One upgrade wrinkle from that drop: a `sample_data` cell captured before this
change still holds the old concatenated page-plus-playbook value, and
`mergeRunOutputsIntoSampleData` only fills cells that are currently empty, so it
is not backfilled. An existing flow's test-from-here run therefore replays the
playbook-laden value as step input until that cell is cleared, while its live runs
produce the page alone. Nothing is corrupted; the two just differ.

That wrinkle survives #582 and is now disclaimed rather than silent. A
pre-#581 cell reaches the chat model inside a framed block like any other
captured output, so the stale playbook it carries is presented as data -- the
safe direction by this module's own polarity, since a disclaimed playbook only
loses a playbook. It is still not backfilled.

### The chat tool frames what it hands the model (#582)

The three `manage_workflow` READ actions that carry captured step output --
`get_run` (`steps`), `list_runs` (`failedStep`, which carries a failing skill's
on-screen field text) and a plain `get` (`sample_data`, riding inside the whole
`FlowVersion`) -- each return **one framed block wrapping that action's JSON**.
This is the model boundary the decision above defers the frame to, and
`goals/rhythm.ts` is the shape it follows.

Four things about it are load bearing:

- **One block per action, not `wrapUntrusted` per field.** `list_runs` returns
  25 runs by default, each with its own `failedStep`; an empty block costs 229
  characters of preamble and delimiters with a one-character label, and 267 with
  the label this action passes, so 25 of them come to ~6,675 before a single
  character of payload -- past the 6000-character dispatch cap. And a framed
  block used as a JSON field *value* is escaped by `JSON.stringify`, which costs
  the delimiters their own lines -- the nonce still holds, but the boundary stops
  being visible.
- **The payload is capped inside the tool.** Every dispatch caps a tool result at
  `MAX_TOOL_RESULT_CHARS` (6000) *before* framing it, which is what normally
  keeps a block whole. A tool that frames its own return inverts that order, so
  the cap would slice the closing delimiter off the end and leave the model an
  unterminated block -- worse than the bug. `FRAMED_PAYLOAD_MAX_CHARS` in
  `actions/tools/manage-workflow.ts` keeps the whole return clear of it, and a
  test reads both copies of `MAX_TOOL_RESULT_CHARS` out of the source and
  asserts the real return of each framed read stays within the smaller one --
  so the dispatch never enters its slice branch at all, and lowering or
  renaming either constant fails that test.

  Two costs of capping here, worth knowing before raising it: the effective
  budget for these reads drops from 6,000 to 4,000 characters, and a truncated
  payload is no longer valid JSON. Capping the captured-output *fields* before
  `JSON.stringify` (per-field *capping*, which is not the per-field *framing*
  rejected above) would keep the document parseable inside one block; it is not
  done today.
- **Framed at read time, so the run record and `sample_data` never gain a
  marker.** Markers carry a per-message nonce (#567), and a framed string
  written into either would replay a stale nonce as step input forever. That is
  the claim, and it is deliberately narrower than "nothing persists one": the
  delegation effect record does (a `jarvis-agent` step's sub-agent may call this
  tool, since `runtime/service-backends.ts` refuses only opaque and gated names,
  and `runtime/effect-boundary.ts` saves the result for replay), and so does
  `tasks.paused_conversation`. Both are benign -- each replays one complete
  block with one nonce, so nothing is reused for a different block, and the
  payload's author never learns the nonce drawn after it.
- **No `UNTRUSTED_TOOL_NAMES` change**, so `outsideReach`, `FRAMED_ACTORS` and
  the tool filter's I1 union repair are untouched, and `manage_workflow` stays at
  reach `fetch`. Taint was decided separately and **against**: these are reads of
  stored data, `isTaintSourceTool` keys on the tool NAME (one name over eleven
  actions, so the reads cannot be tainted without tainting `publish` and
  `delete`), the approval card reviews frozen arguments and never sees a result,
  and a card on every workflow read is exactly the frequency problem
  `TAINT_EXEMPT_TOOLS` exists for.

### The other six actions frame the same way (#598)

The two boundaries #582 enumerated and left open are now closed, and they were
the more routine exposure of the two.

`summarizeFlow`'s `metadata` and `name` ride on `list`, `create`, `enable`,
`disable`, `publish` and `compose`. `metadata` is a raw `JSON.parse` of a column
that `workflows/api/routes.ts` wrote unvalidated and uncapped (bounded since by
#598, and a run's `triggeredBy` and `environment` by #649), so whatever an API caller put there arrived as
trusted-looking tool output on every `list` -- a far more frequent call than
`get_run`. `name` is a `displayName`, and not simply operator-written either:
two of its three writers were that same uncapped `POST /api/workflows` body and
the composer LLM's own `displayName` on `compose`.

All six now return **one framed block wrapping the action's JSON**, which is
#582's shape unchanged and makes the per-field question moot -- the whole
document is inside the block however each field was written. Nine of the eleven
actions frame now. It subsumes, for free, the three lower-value boundaries #582
deferred (`publish`'s `warnings`, `compose`'s `errors` / `rawResponse`) plus one
it did not enumerate at all: `compose`'s `suggestedInstalls`, whose
`displayName` is third-party package metadata from the community piece catalog.

Taint stays **against** and `UNTRUSTED_TOOL_NAMES` is **unchanged**, for #582's
reasons exactly; `manage_workflow` stays at reach `fetch`.

Three things about #598 are load bearing beyond the frame itself:

- **Both caller-written fields are capped at both ends.** On the way in, the
  write routes reject a `metadata` that is not an object, carries a top-level
  `__proto__` / `constructor` / `prototype` key, or exceeds 16 KB, and reject a
  `displayName` that is not a string with a visible character (it is trimmed)
  or exceeds 512 characters, or that holds a control character, a line or
  paragraph separator or a lone surrogate (a name the flow already stores is
  let through, so a workflow named before that rule can still be saved; every
  writer stores a name on one line without the bidi controls and never blank,
  `storedDisplayName`). The blank rule and the 512 cap are one rule in
  `workflows/display-name.ts` (`workflowNameProblem`,
  `FLOW_DISPLAY_NAME_MAX_CHARS`), shared by every name write: these routes,
  the assistant's `manage_workflow` `create`, `compose`, `continue_setup` and
  `update`, and the chat draft-update tool. `manage_workflow` also holds the
  step `name` / `displayName` a compose saves or an update writes to the same
  512. A composer-chosen workflow name that is blank or over it falls back to
  the caller's name; a composed step name over it refuses the compose. An
  over-long step value the draft already carries stays where it is without
  blocking other edits, but cannot be copied to another step or field. The
  dashboard's version routes do not check step names. All of
  that is close to free, because no shipped caller writes `metadata` at all (the
  dashboard POSTs `{ displayName }`, PATCHes `{ status }`, and keeps its editor
  state in `flow_version_ui_meta`) and no real workflow name is that long. A
  256 KB body cap sits in front of the two FLOW-LEVEL routes, checked on
  `content-length` and then on the read text before anything is parsed, the way
  the waitpoint ingress does it -- the two version routes still parse unbounded
  and are left for their own issue, because they carry the whole step graph and a
  limit sized for a flow row would be a guess there. (#609 has since bounded them
  at a measured 4,000,000 bytes; see "Request limits" under "API surface".)
  On the way out, `summarizeFlow` withholds a `metadata` over 512 characters
  behind a **sibling** `metadataOmitted: { chars }`, and truncates a `name` over
  200 characters behind a sibling `nameTruncated: { chars }`.

  Both ends are needed: a write cap does nothing for a row already over it, and
  the read cap is what keeps a legacy row out of the prompt. Rows already over
  the write cap are left exactly as they are -- no migration -- and are still
  served in full to the API, the dashboard and the flow engine, because the read
  caps live in `summarizeFlow`, which nothing outside the chat tool calls.
  `parseFlowMetadata` is also defensive now: a column that is not valid JSON, or
  parses to something that is not an object, reads back as `null` instead of
  being cast to an object it is not. The notices are siblings rather than keys
  inside `metadata` because the writer controls that object's contents and could
  otherwise forge them. `chars`, not `bytes`, because the comparison is against
  a UTF-16 length.
- **`list` is bounded by construction.** It emits whole rows until a character
  budget is spent and returns `{ returned, total, truncated, flows }`. Without
  it, framing would have sliced the listing MID-OBJECT at somewhere between 12
  and 27 workflows and handed the model a severed JSON document.

  Two details are load bearing, and both come from getting this wrong first.
  Bounding a row needs BOTH caller-written fields capped: while `name` was
  uncapped, a single 20,000-character `displayName` overran the budget on the
  first row, and a version write bumps `flow.updated` through `touchFlow`, so one
  request both set the long name and moved the row to the head of `ORDER BY
  updated DESC`. And the counters are emitted BEFORE `flows`, because
  `JSON.stringify` preserves insertion order -- counters after the array are the
  first thing any truncation deletes.

  `truncated` / `total` is what defuses a **listing-suppression** primitive:
  `listFlows` is `ORDER BY updated DESC`, and both a metadata write and a version
  write bump `updated`, so an API caller can push their own rows to the head of
  the listing and shove legitimate flows off the end. That is true today at the
  6000-char dispatch cap; being told rows were withheld is what stops it being
  silent, which is exactly what a truncation that ate the counters would have
  undone. The flow listing route's `limit` is clamped to 100 for the related
  reason that `serializeFlow` emits every row's full, unmigrated metadata.
- **The throw paths were the one thing left open** here, and #628 has since
  closed them: `manage_workflow` declares `failureIsOutsideContent`, and the
  orchestrator frames and caps its failure text where the model reads it. The
  original reasoning, kept for the record: `assertVersionReady` / `assertFlowReady` raise a
  `WorkflowReadinessError` interpolating a step name, and
  `assertCodeStepsAllowed` raises `refusalMessage(flowId, intent, stepNames)`;
  step names come from the composer LLM or an uncapped
  `POST /api/workflows/:id/versions` body, which is the same writer class as
  `metadata`. They reach the model unframed because `markUntrustedToolFailure`
  is inert for a tool outside `UNTRUSTED_TOOL_NAMES`. Deferred on blast radius,
  not cost: framing a throw means catching it and returning the text, which
  changes what `registry.execute` promises and contradicts a dozen deliberate
  `rejects.toThrow` assertions.

One residual this section recorded, now resolved: both slice sites below go
through `boundedReceiptText` (`roles/untrusted.ts`), which rewrites the
delimiters to their inert spelling before it cuts, so no prefix of those rows can
hold half a block (#609). What follows is the original analysis.

It was a **truncation** hazard rather than a
boundary one. Two consumers persist a 2000-character prefix of a tool result,
which lands *inside* a ~4300-character framed return: it keeps the open
delimiter and drops the close.

**#598 widens this, and says so rather than inheriting it quietly.** Block
overhead is ~267-327 characters at these labels, so a 2000-character prefix
holds a complete block only while the payload stays under ~1,700. For #582's
three reads a half block was a large-payload edge case; for `list` it is the
ordinary case on any real install (~1,700 characters is about 8 flow summaries).
All nine framed actions travel that path, reads included -- the floor is
`write_data`, which is taint-governed, and the gate returns null for the reads so
they pay the floor -- so the taint floor is not a discriminator between them;
`list`'s payload size is. Accepted with the trade stated: bounding `list` under ~1,650
would show the model about 8 of its own workflows, and the alternative is the
slice-site fix below. The cost stays the integrity nuisance described here and
never a boundary escape.

- `authority/deferred-executor.ts` writes `result.slice(0, 2000)` to
  `approval_requests.execution_result`, and `manage_workflow`'s floor
  (`write_data`) is taint-governed, so a read taken on a tainted turn goes
  through the approval path and lands there.
- `runtime/effect-boundary.ts` writes
  `canonicalJson({ effectId, result }).slice(0, 2000)` through the same
  `markExecuted`.

What a dangling open delimiter costs is *not* the tail of its own payload --
nothing of that payload survives the cut. It is whatever the **consumer**
concatenates afterwards: the receipt is replayed as a tool message, and
`daemon/commitment-executor.ts` joins `execution_result` values into a
commitment `result` that `actions/tools/commitments.ts` renders into a
multi-item listing, unframed, so one item's dangling open line disclaims the
other items' text. That is an integrity nuisance -- trusted text downstream
reads as data -- and never a boundary escape: no attacker text lands outside a
block, and a per-message nonce cannot be replayed into closing a fresh one. It
is not a regression either, since those rows carry the same captured output
today with no frame at all.

Fixing it properly meant truncating without halving a block at the two
`slice(0, 2000)` call sites. The fix that landed does not **locate** an open
line at all -- it defangs every delimiter and then cuts -- so it needed no
exception to the rule `roles/untrusted-import-guard.test.ts` enforces against
locating one in production code (#560).

### `jarvis-ask` answers with a typed outcome

A step that asks for JSON no longer gets the reply text back as if it had
succeeded when the reply is not JSON. `/v1/jarvis/llm/chat` answers
`{ text, parsed?, outcome }`:

- `outcome` is present on every completed call and uses the shared action
  outcome vocabulary in `src/actions/action-outcome.ts`. `parsed` exists only
  when JSON was requested and the outcome is `succeeded`.
- `INVALID_JSON_OUTPUT` means the reply did not parse. `OUTPUT_SCHEMA_MISMATCH`
  means it parsed but missed the declared schema, and the message names the
  paths that failed. Both are `error` with effect `may_have_occurred`: the
  provider was called and answered, so the receipt is a completed effect whose
  result carries the failed contract, and a restarted run reads that receipt
  instead of calling the model again. This is the receipt rule every adapter
  follows: an effect that completed records `succeeded` with its qualified
  outcome inside `result`; an effect that did not complete records `failed`,
  `blocked` or `unknown` with the outcome at the top level of the receipt.
- By default a failed contract answers 422 and the step fails, so nothing
  downstream runs. Turn `Require valid output` off (`requireSuccess: false`)
  only when a later step routes on `{{step.outcome.status}}` and handles the
  failure. That step still gets `text`; it never gets `parsed`.
- An empty reply (nothing, or only whitespace and characters that render as
  nothing, such as a zero-width space) from a step with no JSON contract is
  `EMPTY_AI_REPLY`, an `error` with effect `may_have_occurred` (the provider
  processed the request, as for `INVALID_JSON_OUTPUT`): the step fails by
  default, so later steps never run on an empty string, and with
  `requireSuccess: false` it is data to route on. Any visible reply, however
  short (`0`, `No`), is an answer. A step that asks for JSON keeps
  `INVALID_JSON_OUTPUT` for an empty reply. Upgrading changes published
  workflows: an Ask step that used to succeed with an empty reply now fails it
  unless `Require valid output` is off.
- `Output schema (JSON)` is a closed JSON Schema subset: `type`, `properties`,
  `required`, `additionalProperties` (boolean), `items`, `enum`, `minItems`,
  `maxItems`, `minLength`, `maxLength`, `minimum`, `maximum`. Any other keyword
  is refused with 400 before the prompt is sent, so a constraint is never
  skipped and then reported as met. The schema checks the reply; it does not
  change the prompt, so ask for the shape in the prompt as well.
- Flows that already had `Parse JSON` on now fail on a reply that is not bare
  JSON, where they used to continue with the text and an empty `parsed`. That
  was the silent path this closes. A flow that meant to tolerate it needs the
  handled-result flag and a router branch on the outcome.

### `jarvis-agent` pauses on approvals and declares its outcome

A tool call inside a delegated sub-agent that needs approval no longer ends
as a denial in the conversation. It becomes an `agent-tool:N` workflow
effect judged as the sub-agent itself, the run parks on its approval, and
after the decision the same step runs again and the conversation continues
where it stopped, in this process or the next. The sub-agent's message log is
checkpointed in `workflow_delegation` after every turn and while it waits,
dropped when it finishes or the run is cancelled; a step the engine runs
again after that answers from the record. A declined approval becomes
`[APPROVAL DENIED]` in the conversation and the tool never runs. A tool the
direct tool piece refuses as opaque (`run_command`, `browser_evaluate`,
focused-window desktop typing) remains refused here. Supported browser and
desktop UI actions instead pause for individual review through their originating
registry's live guard. A restart or changed session invalidates that review.
Other tools the sub-agent's Authority allows outright run inside it as before.

The step's `outcome` is its business contract. `Required tools` names the
tools that must complete; `succeeded` means the conversation finished and
each of them has a result and no error. Browser and desktop tasks additionally
require the agent's structured `taskStatus`/`finalMessage` completion report;
missing, blocked or failed reports suppress downstream output. Launching an app
or completing a transport call alone does not prove the requested task is done.
Without UI tools or required tools, `succeeded` only says the agent finished
cleanly. A failed outcome (`REQUIRED_TOOL_NOT_COMPLETED`,
`AGENT_INCOMPLETE`, `AGENT_ERROR`) answers 422 and stops the step; turn
`Require the declared outcome` off to route on `{{step.outcome.status}}`
instead. The sub-agent's audit rows now record what happened: a call that
needed approval is `approval_required` and not executed, and an allowed call
is recorded after it ran.

When the agent finishes but some of its tool calls failed, were denied or named
a tool that is not available, the step keeps its outcome (published workflows
that finish today keep finishing unless `Required tools` says otherwise), and
its output adds `warning` (how many calls did not work and which tools, at most
five named) and `toolErrors` (name and bounded, credential-redacted error text
per failed call, at most ten). A tool name is the model's own and is clipped to
one line of 64 characters. The
agent's final message may read as success; these fields are where a person reading
the run sees what was not done.

### Required nested workflow continuation

Delegated execution keeps the single-use approval for starting the agent, and
the same execution reports the delegation's stable identity and any uncertain
outcome. An approval to start the agent does not
authorize its later tool calls; those retain their own principal, intent and
approval checks. An uncertain tool effect remains uncertain even if the agent
finishes its conversation.

`jarvis-trigger.run_workflow` keeps its asynchronous default. Opt into **Wait
for completion** when the next step requires the child to succeed. The parent
parks on a daemon-owned waitpoint; the timer scheduler resumes it through the
ordinary outer worker only after the child reaches a terminal state. Failure,
cancellation, missing child records and uncertain effects cannot produce parent
success. Every `RUN_FLOW` job still has `maxAttempts: 1`.

`workflow_child_run` links the child id and optional waitpoint to the parent's
existing effect identity (run, step, loop path, route). Child creation, enqueue
and linkage commit together. Re-entering a completed dispatch reads that child;
it does not start a sibling. Required descendants propagate uncertainty through
nested failures. `/api/workflow-runs/:runId/effects` includes their identity,
status and outcome; the paused dashboard identifies the required child instead
of offering an unusable webhook resume URL.

Canceling a run atomically stops its required descendants, retires waitpoints
and closes undispatched approval cards. An already-dispatched effect retains
its receipt or uncertainty; cancellation never claims remote rollback.
A parent continues as soon as its child ends or the parent parks: after each
finished run of a child, or of a run waiting on one, the worker runs the same
child sweep, so the wait is not the 15 s timer poll. The poll stays the safety
net for a crash or restart, and the sweep consumes each waitpoint once, so the
two cannot resume a parent twice.
Recovery polling also stops required children whose parent failed or was deleted.
For required children that already ended, it retires remaining waitpoints and
undispatched approvals before continuing the parent. The child's terminal status,
failure detail and any dispatched effect evidence remain intact.
Independent asynchronous children retain their existing lifecycle. Delegated
agent uncertainty now stops the conversation and reaches the parent as an
`unknown` outcome rather than becoming conversational success.

This uses the current queue, effect boundary, agent loop and waitpoints; it
introduces no orchestration service. No existing graph opts into required
completion automatically. Build the Jarvis pieces and refresh the catalog when
installing this version. Before downgrading, cancel or finish active required
parent/child runs and remove their `waitForCompletion` settings. Older binaries
ignore that input and would otherwise restore asynchronous behavior. Retain the
additive table and historical receipts; never retry an uncertain run as rollback.

### Reusable workflow calls fail by default

The "Jarvis: Reusable workflows" `call` step fails when its child does not give
a usable result: the child failed, timed out, stopped uncertain, returned
nothing (no `return_result` step), or returned output that does not match the
step's expected result shape. The failure names the child workflow and says why
in plain words, and it fails the run. Only a succeeded child with a valid result
continues the parent.

Authors who want to branch on the child's outcome turn on **Continue when the
child fails** (`continueOnChildFailure`). The step then returns the status object
(`status` of `failed`, `invalid_output`, `timeout` or `uncertain`, a `code` and
the child `runId`) and the parent stays green. An absent setting means the safe
default, so saved flows that never set it fail on a bad child. The setting is
not part of the invocation fingerprint: it changes how the parent treats the
receipt, never what is sent to the child. `require_success` still works after a
`call`, but a default `call` already fails first.

### Deleting what other workflows use

Deleting a workflow or a connection is never blocked because published
workflows use it. The delete answers with `usedBy` (the published workflows
that call the workflow or bind the connection) and a plain `warning` sentence,
and `GET /api/workflows/:id/dependents` and
`GET /api/workflows/connections/:id/dependents` give the same list
beforehand, so the Workflows room can name them in its confirmation. Afterwards an enabled
workflow that calls a deleted workflow, or binds a deleted connection (a
`{{connections...}}` binding or a Jarvis step's account field, the same rule a
run's connection scope reads), lists `blocked` with code `DEPENDENCY_MISSING`
and a sentence naming the step and what is missing; it has no run, so `runId`
is null. Only published graphs count: a draft nobody runs is not a dependent,
and only workflows of the caller's project are read or named. A connection is
looked up without decrypting it, so one whose secret cannot be read any more
still deletes; when another connection of the project keeps the same external
id, nobody is named. A parent already waiting on a child that was deleted
fails with a sentence saying the child was deleted, not the engine's status
word.

Uninstalling a Library piece works the same way. The Library confirmation
names the enabled workflows of the caller's project that use it (from
`GET /api/workflows/pieces/library/:id/dependents`), the uninstall answers with
the same `usedBy` and `warning`, and nothing is blocked. Each of those
workflows then lists `blocked` with code `PIECE_REMOVED` (no run, `runId` null)
and a sentence naming the step and the piece; it is read from the live piece
catalog, so it clears once the piece is reinstalled. The Workflows list shows
`DEPENDENCY_MISSING` and `PIECE_REMOVED` as "Needs setup". A fire is refused by
readiness before it starts. A run queued before the uninstall does not start
either: it fails as a readiness refusal ("did not run: the <piece> piece it uses
was removed"). A run paused before the uninstall is not continued into it: it
fails at the continuation, saying which piece to reinstall, before any further
step runs.

### Governed pieces

The ten verified pieces -- gmail, slack, notion, openai, github, google-calendar,
google-drive, discord, telegram-bot, claude -- carry a typed governed adapter in
`src/workflows/runtime/piece-effects.ts`. Before one of their actions runs, the
engine asks the daemon at `/v1/jarvis/pieces/authorize`, and the answer comes
from the same Authority boundary every other effect passes: emergency and
cancellation fences, a durable `workflow_effect` row, an audit row, and an
approval waitpoint when the category is governed. The approval card carries the
step's resolved input and the resolved target -- the recipient, file or endpoint
the action will touch -- never the connection credential, which is stripped in
the engine before the input is sent and again on arrival.

Categories are per action, not per piece: `gmail_search_mail` is `read_data`,
`gmail_create_draft` is `write_data`, `send_email` is `send_email`, and
`gmail_delete_draft` is `delete_data`. An action the table does not name --
one added by a later upstream release, or `custom_api_call`, which can reach any
endpoint of that API -- takes the piece's worst-case category, never `read_data`.

Above the authority level (#953). At the default level 3 a send (`send_email`
needs 7) would fail on the level check before the governed check is reached.
A verified Gmail send therefore raises an approval card instead of failing,
but only while `send_email` is governed (the default) and only when the
workflow clears `write_data` on its own. The same rule names `send_message`
and `make_payment`, but it changes nothing for them today: `send_message`
needs level 3, the same as the floor, and no verified piece maps to
`make_payment`. Deletes, settings changes and installs stay denied by level
until the slider is raised; an override, a context rule or a profile that
denies the category still denies. Authority is asked again at dispatch and on
every engine retry, so un-governing the category or adding a deny after the
card was approved stops the send. That includes the resume of
`request_approval_in_mail`, which re-runs its step to read the decision. A
tracked send whose receipt is recorded is not asked again: its retry hands back
the stored result and sends nothing. Every Gmail send that returns once sent is
also tracked (Q-07), so a retry of a send whose outcome is unknown is refused
rather than sent again.

What this does NOT do:

- It does not close the catalogue. Every other piece stays installable and
  runnable exactly as before; a piece with no adapter is reported ungoverned and
  the step proceeds untouched. The verified set grows by landing an adapter.
- It does not govern `CODE` steps, which run in a spawned child process with host
  privileges and make their own calls. They are not governed, they are gated:
  a flow containing one is refused at publish unless CODE was enabled for that
  flow. See `CODE steps need a per-flow opt-in` above.
- It does not make the daemon the caller. The piece's own HTTPS request still
  happens in the engine subprocess after the daemon authorizes it, so the
  recorded outcome is a dispatch authorization, not a delivery receipt. The gate
  holds against an untrusted composed `FlowVersion`, which is the threat it was
  built for; it does not hold against a malicious piece, which is why it covers
  only pieces that have been read and vetted.
- It does not cover triggers. Polling triggers run on a different engine path.

### Core pieces (#961)

Upstream keeps its general-purpose pieces in `packages/pieces/core` (27 at the
pin). Jarvis vendors and loads every one that does not need the Activepieces
server (`LOADED_CORE_PIECES` in `runner/engine-runtime/build.ts`, vendored by
`scripts/sync-activepieces.ts`), lists each in the editor's catalog, and runs
them from the vendored `dist/`, never from an npm copy of the same name. Their
third-party dependencies are part of the engine's committed staging install
(`engine-staging.lock`), so they are license-checked with it (#971):

| Piece | How it is governed |
|---|---|
| `http` | Governed (`CORE_PIECE_ADAPTERS` in `runtime/piece-effects.ts`), by method. GET and HEAD with no body are `read_data` when the URL's host is on the flow's read list (#1153), and `send_message` (a card at the shipped defaults) when it is not; a GET or HEAD that carries a body sends it (axios does) and is `send_message`. POST, PUT and PATCH are `send_message`: they carry content to an endpoint the flow names, which need not be the user's own account, so at the shipped defaults they raise a card naming the method and URL. DELETE, and any other method, is `delete_data`, denied below level 9. `parse_url` is `read_data` (pure). |
| `graphql` | Governed like an HTTP request with a body, because the piece always sends its query as one: GET, POST, PUT and PATCH are `send_message`, anything else `delete_data`. Tracked (sent once), egress-guarded, a proxy is refused, and "Retry on failure" is off and hidden. Header, query, URL and variable credentials are redacted from the card. |
| `smtp` | Governed: `send-email` is `send_email`, so it asks at the shipped defaults. Tracked (sent once): upstream's resend after a connection reset is removed, since a reset after the server took the message is a sent email. The mail server passes the egress guard; the connection's host name stays the TLS name. |
| `sftp` | Governed by action: `read_file_content` and `listFolderContents` are `read_data`; `createFolder` is `write_data`; `upload_file` and `create_file` put content on the server and replace a file at that path, so they are `send_message`, as an HTTP PUT is (not tracked: a repeat writes the same bytes to the same path); `renameFileOrFolder` (which can replace the target), `deleteFile` and `deleteFolder` are `delete_data`. The server passes the egress guard for SFTP, FTP and FTPS, and an FTP data connection always goes to the checked control address, never to a host a PASV reply names. Its polling trigger (`new_file`) is not loaded: a trigger runs outside the effect boundary. |
| `pdf` | Acts only inside the run, without upstream's "Convert to Image", which is not loaded: it writes the PDF to the OS temp dir and runs poppler's `pdftoppm` through `/bin/sh` with the engine's environment. Its built-in fonts show Western European text only: "Text to PDF" and "Add Text to PDF" fail on emoji, Chinese, Japanese or other scripts, naming up to five of the characters (invisible ones as U+ codes); "Text to PDF" can print a ? instead when "Replace characters the PDF cannot show" is on. |
| `approval`, `crypto`, `csv`, `data-mapper`, `data-summarizer`, `date-helper`, `delay`, `file-helper`, `image-helper`, `math-helper`, `qrcode`, `schedule`, `store`, `text-helper`, `xml` | Act only inside the run (`IN_RUN_STEP_PIECES` in `runtime/step-admission.ts`); obey Pause and Kill, not audited one by one. A file one of them is given by URL is fetched by the engine's guarded file download. The password `crypto` generates (Generate Password) reaches the next step as generated, but run history, the run list, `manage_workflow get_run`, the run's effect records, its failure message, open failures, work items and sample data show it, and the same text (or its URL-encoded form) elsewhere in that run's steps, as `[redacted]` (`runAsShown` in `runtime/step-credentials.ts`); the stored run keeps it, since a resumed run rebuilds its steps from it. Not hidden: the approval card of a later step that sends it (the approver sees what is sent), a child workflow's run that returns it, the per-run engine log, and a password shorter than 6 characters anywhere but its own step. These steps refuse input they cannot honour instead of returning garbage: "JSON to XML" fails on a key that is not a valid XML name, an attribute field that is not an object, or a control character XML cannot hold (and escapes attribute values, which upstream wrote as they were), "Base64 Decode" on text that is not base64, and "Generate Password" on a length outside 1 to 256. The text helper's "Markdown to HTML" returns sanitised HTML: raw HTML in the Markdown keeps only an allowlist of formatting tags and attributes, so scripts, `<style>` and inline `style`, frames, forms, SVG, comments, event handlers and URLs other than http(s), mailto, tel or relative are dropped, and an unknown tag keeps only its text (a table column's alignment is kept as `align`). Slugify is unchanged, so slugs saved workflows already use as keys stay the same. The zip steps' password is redacted where the assistant reads the workflow and in run history and sample data (`redactZipPassword` in `runtime/step-credentials.ts`). Any other step fails on a reference that resolves to nothing unless the expression gives its own fallback (`{{trigger.x ?? ''}}`), but the text helper's "Use Default Value if Input is Empty" accepts a missing reference as its Value and returns the default (`runtime/absent-value-fallbacks.ts`). |
| `webhook` | Vendored, not loaded. The editor's Webhook trigger is Jarvis's own ingress (below); the core piece's trigger would never fire through the engine, and its "return response" actions answer a synchronous webhook Jarvis does not hold open. |
| `tables`, `forms`, `subflows`, `connections`, `tags`, `manual-trigger` | Not vendored: each needs the Activepieces server (its API, its form and chat pages, its MANUAL trigger strategy). Child workflows use the "Jarvis: Reusable workflows" piece, and a workflow started by hand uses the editor's own manual trigger. `CORE_PIECES_LEFT_OUT` gives each reason. |

`core-pieces.test.ts` holds every upstream core piece to exactly one of these,
and every action of an in-run piece to a reviewed list.

HTTP request specifics:

- **No resend.** A request that is not a body-less GET or HEAD is a tracked send (Q-07,
  `tracksPieceCompletion`): an engine retry after a lost or failed request is
  refused instead of sending again, and the vendored piece's own "Retry on ..."
  loop tries it once. A GET is tried up to three times as before.
- **Credentials stay off the card.** The piece takes credentials as plain
  props. The Basic and Bearer fields, the proxy password, any header, query
  parameter or URL `user:password@` whose name reads as a credential are shown
  as `[redacted]` on the card and in the effect record (`redactHttpInput`).
  Names are matched as words (`author` is content, `X-Api-Key` is not), as
  written or percent-decoded, at any depth of a JSON or form body, in a raw
  JSON string body or a wholly form-encoded one, and in a URL fragment
  (`#access_token=`). The secret path segment of a Slack, Discord, Telegram or
  Teams webhook URL and of a Zapier catch hook is redacted too. So is every
  token-shaped path segment after a `hooks`, `webhook` or `webhook-test`
  segment or on a `hook.`/`hooks.` host (`/hooks/<token>`,
  `hook.eu1.make.com/<token>`): 8+ characters with at least two letters and two
  digits, or 20+ characters. After a `key`, `apikey`, `api-key`, `token`,
  `access_token`, `secret` or `password` segment (singular) only the next
  segment is judged, at 12+ characters (`/with/key/<key>`). A fragment that is one token (`#<token>`: 16+ characters
  with letters and digits, or 32+, base64 padding allowed) is redacted, a
  heading anchor such as `#step-1-install` is not. Words and word slugs
  (`slack-notification-hook`), numbers (with an extension), env-style names
  (`MY_SECRET_2024`) and versioned names (`endpoint1`) are kept, and an `auth`
  or `sig` segment hides nothing after it. What moves: this redaction is part
  of the projection an approval and a tracked send are bound to, so a step
  whose URL it now changes (a hook URL, `/key/<k>`, `#<token>`, a Zapier hook,
  a Slack `actions` or `commands` URL) and that was waiting on approval or
  replay across the upgrade fails as "changed since it was recorded" (no
  second send) and needs a new run; its card shows the URL with
  `[redacted]` in place of the token.
  The engine's digest of the whole input still
  binds the approval to what runs.
- **Receipts keep no tokens.** The durable receipt of a sent request drops
  `Set-Cookie`, redacts token-named fields and headers at any depth
  (`access_token`, `refresh_token`, `client_secret`, `X-Auth-Token`, ...; not
  `key` or `token_type`) and keeps no request body from a failure the step
  continued past, and neither does the output later steps read (#1153). A
  redacted receipt carries `receiptRedacted: true`. The step
  itself still hands the flow the whole response; only a replay of a recorded
  step reads the receipt.
- **Engine logs withhold failed requests.** The engine's console methods that
  print values (`log`, `warn`, `error`, `info`, `debug`, `trace`, `dir`,
  `table`, `assert`, `group`, `timeLog`, `count`, Bun's `write`) and
  `process.stdout`/`stderr.write` (what the daemon copies into its own log as
  `[engine ...]` lines and into the per-run log buffer) print a failed
  request's error as its type, status and error code only, whichever copy of
  the HTTP client a piece brings: an `HttpError` or `AxiosError` inside an
  object, array, Map, Set or an error's `cause`, and a line from a serialized
  request or response onward (an `HttpError` message, its JSON, an axios
  error's JSON, headers holding `Authorization`), with the lines that continue
  it. The daemon cuts such JSON text again as it copies engine output
  (`runtime/engine-console-redaction.ts`). Not covered: an error type other
  than these logged with its request config (another HTTP library), text a
  piece builds from a body itself, writes straight to a file descriptor (the
  daemon log copy still cuts JSON ones, the per-run buffer does not see them), and a
  CODE step printing a value it holds, which it may do on purpose. An engine
  log line holding such JSON for another reason is cut too, and a value too
  large to check (over 20,000 nested values) prints in part.
- **Failures read as sentences.** A failed request fails the step with one
  plain sentence, never the upstream JSON envelope: `The server answered 404 Not
  Found.` plus `It said:` and the first 300 characters of the reply in quotes,
  redacted by the same credential rules as the card and the receipt, with frame
  delimiters defanged (the reply is the server's text, never Jarvis's own
  words). A reply that is a web page is never quoted as markup: the sentence
  says `It sent a web page titled "..."`, or quotes the text a reader would see
  when it has no title; `The request timed out after 2 seconds.` for the step's own timeout
  (never shown as a server 500); `Could not reach api.example.com.` only when
  no connection was made (the name did not resolve, or the address refused or
  could not be routed to). Any other failure with no answer (a reset, a TLS or
  redirect failure) reads `The connection to api.example.com failed before an
  answer came back (ECONNRESET).`, since the request may have been sent. Only
  the host name is named, never the path, query or login. The text is built in
  `runtime/http-failure.ts`.
- **Retries.** "Retry on errors" tries again on a 5xx, a timeout, a network
  error, a 408 or a 429, and never on another 4xx: the same request would be
  refused the same way. "Retry on internal errors (5xx)" tries again on a 5xx,
  a timeout or a network error and continues the flow on any other answer
  (408 and 429 included), as before. Only a read is tried again at all (up to
  three times, see "No resend").
- **Continuing past a failure** ("Continue flow on ..." modes, and an answer
  below 500 under "Retry on internal errors") returns the same fields as a
  success, `status`, `headers` and `body`, plus `ok: false` and `error` (the
  sentence), so `{{step_1.body}}` and `{{step_1.status}}` keep working. A
  success carries `ok: true`. With no response (a timeout, an unreachable host)
  `status` is `null` and `body` is `null`. The old keys stay for saved flows:
  `response: { status, body }` (the body redacted and cut to 300 characters
  when long; `status` stays 500 with no response, as it was) and `request: {}`
  (the request body is no longer echoed).
- **GraphQL.** An HTTP 200 answer whose `errors` array is not empty fails the
  step with `The GraphQL server reported an error:` and the first error's
  message in quotes. With "No Error on Failure" on, the step returns the
  response with `ok: false` and `error` instead. A non-2xx answer reads as
  above.
- **Size.** A response (and an engine file download) is read up to 7.3 MiB,
  `(10 MiB - 256 KiB) * 3/4`: the engine fails a run whose step data passes
  10 MiB less a 256 KiB offset, and a binary response is stored as base64. A
  larger one fails the step as a refusal, never retried or continued past, and
  a file field whose download is too large fails its step instead of being
  sent empty. A streamed response is refused. Redirects stop at
  follow-redirects' 21. Every request (and file download) runs under a wall
  clock from first byte to last: its own timeout when it sets a shorter one,
  else the flow budget the daemon holds the engine to (600 s by default,
  `JARVIS_WORKFLOW_FLOW_TIMEOUT_SECONDS`, passed as
  `JARVIS_ENGINE_REQUEST_TIMEOUT_MS`), so the step fails naming the cap rather
  than the engine being killed with the run; that failure is never retried or
  continued past. A step's own shorter timeout is a wall clock too, and fails
  as a timeout always has, so its failure mode (retry, continue) still
  applies. axios's own `timeout` is only an idle timer on the socket, which a
  server sending a byte at a time never trips (#1153).
- **Egress.** Every connection is resolved once, each address checked, and the
  connection made to the checked address (`runtime/http-egress.ts`); IP
  literals and every redirect target are checked too, and a request that is not
  a read never follows a redirect to another origin. A hosted install reaches
  public addresses only. A self-hosted install also reaches private ranges
  (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7). Neither ever reaches
  loopback, link-local (the cloud metadata services), the metadata addresses
  inside private ranges (fd00:ec2::254, 100.100.100.200), Azure's WireServer
  (168.63.129.16), or the unspecified, multicast, broadcast, documentation,
  benchmarking, reserved and IPv6 transition ranges (NAT64 64:ff9b::/96
  included, so an IPv6-only host behind DNS64 cannot reach IPv4 destinations), or any address of the machine Jarvis runs on (its LAN
  address, a Docker bridge, a VM's own public address). That last check knows
  the interfaces Jarvis itself sees and, run in a Docker or Podman container,
  the host's end of its bridges: 172.17.0.1 (docker0), the default gateway
  when it is in the bridge pool 172.16.0.0/12 (a compose network's), and the
  IPv6 default gateway (#1153). A gateway outside that pool is taken for a LAN
  router (host or macvlan networking, Podman's pasta) and stays reachable on a
  self-hosted install. Other bridges' gateways, a Kubernetes node, and the
  host's LAN or public address are invisible from inside a container: name
  them in `JARVIS_HOST_ADDRESSES` (comma-separated addresses, e.g.
  `docker run -e JARVIS_HOST_ADDRESSES=192.168.1.20 ...`), passed to the
  engine as `JARVIS_ENGINE_HOST_ADDRESSES`, or a self-hosted install's steps
  can reach the ports the host publishes on it. On Linux Docker,
  `host.docker.internal` (host-gateway) is 172.17.0.1, so a step that called a
  service on the host that way (a local model server, say) is now refused:
  run that service in another container on a shared network and call it by
  name. Hosted is `isHostedInstall`; the daemon passes the answer
  in `JARVIS_ENGINE_EGRESS`, and an engine told nothing applies the hosted
  rule. The piece's proxy option is refused, since a proxy would pick the
  address. Measured: Bun 1.3.8 ignores a patched `dns.lookup`, a patched
  `Socket.connect` and an `http.Agent` `lookup`, so upstream's STRICT network
  mode would not hold here; a per-request `lookup` holds on 1.3.8 and 1.4.2.
  A pooled keep-alive socket skips the lookup (seen on 1.4.2), so each request
  gets a fresh agent that keeps none.
- **File inputs.** The engine downloads a URL given as a file input (the HTTP
  step's form-data file field, and any piece's file prop) while it resolves the
  step's props, before Authority is asked. That download now goes through the
  same guard (`guardedFileDownload`, patched into `processors/file.ts`). A
  file URL that answers 4xx or 5xx now yields no file, where upstream handed
  the error body on as the file. Because it runs before the step is approved,
  it is held to the flow's read list too (#1153): the engine asks the daemon
  for the run's list (`GET /v1/jarvis/read-hosts`, engine token) and a file
  URL whose host is not listed, or a redirect off the list, fails the step
  naming the host and the list.
- **File shapes.** One rule in `processors/file.ts` decides what a file field
  accepts, for every piece: the bare step-file path (`/v1/step-files/<id>`, what
  zip, PDF, image and QR code steps return), the `{ fileName, url }` object
  Create file returns (so `{{step_1}}` works as well as `{{step_1.url}}`), an
  `http(s)` URL (held to the read list above), a base64 `data:` URL of any
  media type (decoded in place, never fetched), and a `{ filename, base64 }`
  object (`fileName` or `name` also count; the base64 may carry a `data:`
  prefix). Base64 is held to the same 7.3 MiB cap as a download. The refusal
  messages never repeat the value or its name.
  Only an exact step-file path earns the engine credential; a padded or
  query-carrying path does not. Any other value (plain text, a number, a list,
  an object with no file) fails the step with "This field needs a file from an
  earlier step, such as the output of Create file. It got text instead.", not
  "required input is missing". An empty value is still no value.
- **What the card says, and what is refused before it.** An HTTP or GraphQL
  request's card (and its Needs you entry) says what will happen in words,
  naming the method, the host and the path ("Jarvis wants to send a POST
  request to api.stripe.com/v1/refunds", "Jarvis wants to read
  api.example.com/status", "Jarvis wants to send a GraphQL request to ...").
  The path is taken from the URL after #1318's redaction, so the query,
  fragment and userinfo never appear and a webhook's secret segment reads
  `[redacted]`. A path segment of 20 or more token characters with a digit or
  mixed case (#1318's Bearer-token shape, narrowed for paths) is masked as
  `[redacted]` too; a long id such as a UUID is masked with it, and the
  arguments keep the redacted URL whole. A segment is percent-decoded only
  when the result is plain (letters, digits and the characters a path may hold
  unencoded); anything else stays encoded. A `{{...}}` the engine has not
  resolved reads `[set when the step runs]`, and an unresolved or unparsable
  host reads "a web address set when the step runs". A sentence over 600
  characters, or a URL the input projection cut, is refused
  (`CARD_CANNOT_SHOW`) rather than shown cut. The sentence rides in the effect
  target's `intent`, like every other per-step card sentence.
  Its reason line says why in words ("not on the workflow's list of sites it
  may read without asking", "Sending a request to another server needs your
  approval") in place of the engine's generic governed-category sentence only;
  an override's, a context rule's or a profile's reason is shown as before,
  and so is the engine's own reason for a listed read that asks because reads
  are governed. A request whose URL names `localhost` or an address the rules above never
  allow (and, on a hosted install, any private address) is refused before a
  card is raised: "Jarvis does not send requests to addresses on this computer
  or local network." A name that only resolves to such an address is still
  refused by the guard when it connects. A step already recorded (a card
  raised before the install's rule changed) is not refused early: the guard
  refuses it when it runs, and a tracked send is recorded as not sent.
  `parse_url` makes no request, so it
  never asks and is never held to the read list. The read list refuses the
  same hosts when a person adds them (400), since a read there could never run.
- **Read list (#1153).** A body-less GET or HEAD still carries what its URL and
  headers hold to the host it names, so it runs without a card only when that
  host is on the flow's read list (`POST /api/workflows/:id/read-hosts`
  `{"hosts": ["api.example.com"]}`, set by a person, never by `manage_workflow`
  or a metadata PATCH). To any other host it asks as `send_message`. The
  engine holds such a read, its redirects included, to the listed hosts, so a
  listed host's open redirect cannot carry it on, and it may not set its own
  `Host` header. A listed host is trusted for every path and port on it, so
  do not list a host where anyone can receive what a GET carries (a chat
  bot API, a form endpoint, a request bin). On upgrade each flow with a
  published version gets the hosts that version's GET and HEAD steps name
  literally, and the hosts of literal file URLs in its HTTP steps' form data
  (`grantedBy: "upgrade"`); a host filled in at run time, and a draft's, is
  never seeded. An install that already had the read list gets the same file
  hosts merged into it once, on the upgrade that holds file downloads to it
  (a list a person wrote keeps its grant). Other pieces' file props are not
  seeded: a flow that downloads one from a URL needs its host listed.
- **Not covered:** CODE steps and community pieces make their own
  connections outside this guard.

The Webhook trigger has an optional signing secret, now a field in the editor.
With one set, `/api/webhooks/<flowId>` refuses a request unless it carries
`X-Jarvis-Timestamp` (Unix seconds) and `X-Jarvis-Signature`, the hex
HMAC-SHA256 keyed with the secret of `<timestamp>.<raw body>` (the timestamp,
a dot, then the body exactly as sent). A timestamp more than 5 minutes from
the daemon's clock is refused, and the same signature is answered as a repeat
for as long as its timestamp is accepted, so a captured request cannot be run
again (#1153). A secret must be at least 32 characters when it is set or
changed. Without one, the flow id is the whole capability, and either way what
a request sends is untrusted input.

A sender signs like this:

```
ts=$(date +%s)
sig=$(printf '%s.%s' "$ts" "$body" | openssl dgst -sha256 -hmac "$secret" -hex | sed 's/^.* //')
curl -X POST "$url" -H "X-Jarvis-Timestamp: $ts" -H "X-Jarvis-Signature: $sig" --data "$body"
```

Webhooks whose secret was saved before #1153 are LEGACY (no
`signature_scheme: "timestamped"` in the trigger input): they keep accepting
the old signature over the raw body alone, which a captured request can
replay after the 10-minute repeat window, and they also accept a timestamped
request, so senders can move first. A legacy webhook answers 400 to a
body-only request whose body starts with `<digits>.`, the shape a captured
timestamped request would take if re-sent without its header. A secret the
assistant sets (`manage_workflow` update or compose) always meets the
32-character floor, so a refusal never tells it whether a short guess is
another webhook's stored secret. The editor marks such a webhook as legacy
and offers "Require timestamps", which sets the scheme; a webhook never goes
back to legacy while it keeps its secret, and setting a new secret makes it
timestamped. Short legacy secrets keep working until they are changed.

### `CODE` steps need a per-flow opt-in

A `CODE` step is not a sandboxed expression and not an isolate. The engine
writes the step's `sourceCode` bundle to disk and runs it in the engine
subprocess: `AP_EXECUTION_MODE=SANDBOX_PROCESS` is a CHILD PROCESS, so that
JavaScript has every privilege the daemon's user has -- the whole filesystem,
the network, the shell. None of it comes back through the daemon, so none of it
is visible to the Authority boundary above. That is the whole reason for the
gate: a flow is not always hand-authored, `manage_workflow compose` builds a
`FlowVersion` out of an LLM plan, and LLM output is untrusted here.

An ordinary step's process does not outlive its engine. On macOS and Linux the
engine leads a process group of its own and the daemon signals the whole group
when it stops the engine (only while the engine has not exited, so a reused
group id is never signalled); a step whose engine died by itself exits when its
IPC channel closes. The engine's group is a session of its own (`setsid`), so
Ctrl-C on a daemon run in a terminal reaches the daemon only, which stops its
engines on shutdown. This is cleanup, not containment: code that handles or
ignores SIGTERM while its engine exits on it, removes the disconnect handler,
or starts processes of its own (in its group or out of it with `setsid`) can
outlive the engine. It is same-user code (see "Trust model").

So CODE is off by default, and the permission is granted PER FLOW:

```
POST /api/workflows/<flowId>/code-steps   {"enabled": true}
```

A global switch would be the wrong shape: turning CODE on for one automation
would turn it on for every flow composed afterwards, which is the thing the
gate exists to prevent.

The refusal happens at AUTHORING time, never per execution of a flow that holds the grant (a flow published with the grant can only be refused at fire time after its owner revokes it, below):

- `POST /api/workflows/:id/publish` and `manage_workflow publish` refuse with
  403 and change nothing -- the version is not locked, not attached, and the
  flow is not enabled.
- Enabling a flow refuses the same way (`PATCH /api/workflows/:id` with
  `status: "ENABLED"`, `manage_workflow enable`), because the trigger manager
  registers an ENABLED flow's cron against `published ?? latest draft`: without
  this, a flow could start firing on a schedule without ever being published.
- Asking for a run directly refuses too (`POST /api/workflows/:id/run`,
  `manage_workflow run`, and a nested `run_workflow` step). This is defence in
  depth, not the primary gate, and it can only ever refuse an UNPUBLISHED
  draft: publish already requires the grant, so a published flow carries it.
- Writing a CODE step INTO the draft an ENABLED flow is already running is
  refused as well. A flow that is ENABLED with nothing published runs its
  latest draft, and a draft row is mutated in place, so that save is a deploy:
  without this the graph behind a registered cron could pick up a CODE step
  after the enable gate had passed. `createDraftVersion` and
  `updateDraftVersion` are the only two writers of `flow_version.trigger`, so
  both carry the check. Editing a draft on a DISABLED flow, or on one that has
  a published version, stays completely free -- publish is still ahead of it.
- Finally, `TriggerManager` declines to register a subscription for a version
  with an ungranted CODE step, and logs why. Registration happens at boot and
  on refresh, not per execution, so this is not #459's run-time refusal; it is
  the backstop for the one thing the authoring gates cannot see, namely that
  "latest draft" moves with any write that bumps a draft's `updated`, so a
  CODE draft that was not live when the flow was enabled can become live
  later. A published flow always carries the grant, so this can only ever
  decline a flow that was never publishable.

Nothing that holds the grant is refused per execution. That was the flaw in
the allowlist cut from #459: it refused at run time, so a cron- or
webhook-triggered flow published successfully and then failed on every fire
with nobody there to read why. The one per-execution refusal is the owner's
own revoke, below.

The message names what was refused, which step caused it, and the call that
grants the permission. A CODE step is found wherever it is -- the walker in
`src/workflows/db/flow-graph.ts` follows `nextAction`, a LOOP's
`firstLoopAction` and every ROUTER branch in `children`, so a step parked
inside a loop or behind a branch is not missed.

**Existing flows are grandfathered, visibly.** On the first boot that adds the
column, any flow that is already runnable (ENABLED, or carrying a published
version) whose runnable version actually contains a CODE step gets the
permission, stamped `grantedBy: "upgrade"`. An automation that has been running
a CODE step on a cron for months does not stop because the daemon restarted on
a newer build, and the grant is not silent: `GET /api/workflows` reports
`codeSteps: { enabled, grantedBy, grantedAt }` per flow, so the dashboard can
say the permission was inherited rather than chosen, and the user can revoke it
with `{"enabled": false}`. Every other flow -- including one holding an
unpublished CODE draft -- starts at OFF.

Revoking with `{"enabled": false}` takes the permission away from the next
publish, enable, run or draft write, and from the next trigger registration.
It also takes effect for a flow that is already published and enabled: the
trigger manager reads the grant again every time a webhook, event or scheduled
time arrives, so none of them starts a run once it is revoked, and the grant
route refreshes the flow's registration so the subscription is dropped
(granting again registers it). A refused delivery runs nothing and leaves a
`blocked` row in the delivery record with `code: "CODE_STEPS_NOT_ENABLED"` and
a plain reason; repeats fold into one counted row; a webhook sender is answered
as for a workflow that is not active (404); an event source is not polled.

A revoke also reaches runs that are already past their trigger (#1426):

- The grant route stops the flow's queued, waiting (paused) and executing runs
  of a version with a CODE step, each with the reason "CODE steps stopped
  being allowed for this workflow, so this run was stopped." and a `stopped`
  lifecycle row (`code: "CODE_STEPS_NOT_ENABLED"`). An executing run's engine
  is stopped through the run fence. A run on a version without a CODE step is
  left alone. A warm engine parked for the flow is retired, so nothing a CODE
  step left running in its process group outlives the revoke.
- The RUN_FLOW worker reads the grant again before it starts or continues a
  run, from any source (trigger, manual or test-step run, Brief, chat, a
  parent workflow's child run, a continuation), and the engine executor reads
  it once more synchronously just before it sends the flow, after the CODE
  sources are written and their packages installed. A refused run fails with
  a readiness refusal (`WORKFLOW_NOT_READY`, issue code
  `CODE_STEPS_NOT_ENABLED`) naming the CODE steps; nothing runs, and an email
  or attachment it was started for keeps no claim.
- The write and the stop happen with no await between them, so a run either
  read the grant before the revoke (and is stopped by it) or reads it after
  (and is refused).

It does not unpublish the version. Granting again stops nothing and lets new
runs and deliveries through; a run the revoke stopped stays stopped. The grant is not handed back later: the upgrade backfill is keyed
on the columns being introduced, so a revoked permission stays revoked across
restarts. The other side of that key is that a build rolled back below this
version and then rolled forward again will not re-grandfather a flow published
in between; such a flow needs the opt-in like any other.

Three deliberate omissions:

- `manage_workflow` has no action that grants the permission. The threat is an
  untrusted LLM-authored `FlowVersion`; a tool action that let the model grant
  itself CODE would be the gate writing its own exception.
- Piece admission is untouched. All 657 catalogue entries stay installable and
  runnable. This gate is CODE steps only.
- A linked work item (`startWorkItemRun`, `src/goals/workflow-bridge.ts`) is not
  gated. It runs one LOCKED version that the user personally accepted on an
  approval card, which is a per-version consent signal stronger than the
  per-flow flag, and gating it would break an accepted proposal mid-flight on
  upgrade.

Also worth knowing: `manage_workflow compose` cannot emit a CODE step at all.
Its validator accepts `PIECE`, `LOOP_ON_ITEMS` and `ROUTER` for action steps
and nothing else, so the LLM path produces CODE-free flows and the gate is
never in the composer's way.

### A CODE step imports only what its package.json declares (#837)

A CODE step used to `require()` any package at all: with no `node_modules`
above the step, Bun auto-installed the name from the npm registry at its
latest version and ran it. Now:

- Only the `dependencies` field of the step's `package.json` is read. Each
  entry must be a registry version, range or dist-tag (`1.2.3`, `^4.0.0`,
  `>=1 <2`, `latest`). `file:`, `link:`, `workspace:`, `npm:` aliases, git,
  URL, GitHub `user/repo`, folder (`.`, `..`) and local tarball specs are
  refused, and so is a manifest that is not valid JSON. Readiness reports a
  refused manifest on the step when the flow is saved.
- Before the run, the daemon installs exactly those dependencies beside the
  step from a manifest it writes itself (the step's own `scripts`,
  `overrides` or `workspaces` never reach the install), with
  `--ignore-scripts` and a 5 minute limit. One install runs at a time.
- The step itself runs with `--no-install`. Requiring a package the manifest
  does not declare fails the step with
  `CODE step requires package "<name>", which its package.json does not declare`.
  Nothing is fetched at run time.

### CODE-step installs are capped and old trees are pruned (#865)

- A step may declare at most 32 dependencies. A flow with more can still be
  saved, but readiness reports the step by name, and publishing, enabling and
  running it (test runs included) are refused until the step declares 32 or
  fewer. A flow published before this cap with more than 32 in one step
  stops running until that step is cut down and the flow published again.
- A step's installed tree may hold at most 512 MiB (apparent size: the
  `lstat` size of every file, directory and link) and at most 65,536 entries.
  The install is measured while it runs and killed once it passes either cap,
  and the tree is measured again before it is used; either way the step is
  refused, naming it, and the step's previous tree stays.
- Where the numbers come from (bun 1.3.8, `--ignore-scripts
  --linker=hoisted`, 19 popular packages one at a time): googleapis is the
  largest at 246.5 MiB, googleapis and aws-sdk together 344.6 MiB, the median
  16.5 MiB (512 / 16.5 gives the count cap); firebase-admin has the most
  entries at 6,080, the median 1,571, and 32 median packages make 50,272.
- The caps are per step: a version with several CODE steps can hold that
  much per step. They bound the step's TREE.
- CODE-step installs use an install cache of their own,
  `~/.jarvis/workflow-codes/.install-cache` (#1154), set through
  `BUN_INSTALL_CACHE_DIR`, which wins over a user's own `BUN_INSTALL_CACHE_DIR`,
  `--cache-dir` or bunfig cache setting (measured, bun 1.3.8); Bun's shared
  `~/.bun/install/cache` is no longer used or filled by them. It sits beside
  the trees, so packages are still hard-linked rather than copied. An install
  that is refused or fails has the cache entries it added removed again, and
  after each install the cache is trimmed to 1 GiB (apparent size) and
  131,072 entries, least recently used first; an install marks the entries of
  the packages it installed as used. A trimmed package is downloaded again by
  the next install that needs it; existing trees keep their own links.
  Installs from before #1154 may have left downloads in
  `~/.bun/install/cache`; `bun pm cache rm` clears that cache.
- Each step's `bun.lock` is kept at
  `~/.jarvis/workflow-codes/.locks/<version id>/<step>.bun.lock`, beside the
  trees, and every install of the step starts from it. A version whose tree
  was pruned or evicted installs the versions it resolved before, not whatever
  is newest by then (measured: a `^1.0.0` dependency stayed 1.0.0 after 1.1.0
  was published); a changed declaration is resolved anew and its lock replaces
  the old one. A lock that can no longer install (its version withdrawn from
  the registry) fails the install with its path named; deleting it lets the
  step resolve again. The locks of a version that is no longer needed, has no
  tree and was not installed within the pruner's 24h window are removed by the
  tree pruner, and a step's lock goes with its tree when the step is removed.
  A tree installed before locks were kept has none until its next install, so
  its first reinstall after an eviction still resolves anew. An install
  directory whose tree links outside itself is refused (a workspace above the
  code directory took the install over).
- One version's CODE steps together may hold at most 2 GiB and 262,144
  entries, four steps at the step caps (#1154): an install that would take the
  version past that is refused like one over the step cap, naming the step,
  and the version's other steps keep their trees.
- What a running CODE step may take (each CODE step is its own child process):
  - **Time:** the flow's 10-minute timeout, and cancelling the run ends the child. Nothing shorter is imposed, so a `fetch` with no timeout of its own waits as long as the other side lets it.
  - **Memory:** an address-space ceiling of 4 GiB per step on Linux (usable memory is lower: about 1.5 GB on Bun 1.3.11, more on newer Bun) (`ulimit -v`; `JARVIS_CODE_STEP_MEMORY_MB` in the daemon's environment changes it, `0` removes it). An allocation past it fails inside the step, and the step fails with "This CODE step ran out of memory: a step may use up to N MB". A process the step starts inherits the same ceiling, each on its own, so the ceiling stops a runaway, not a step written to get around it. macOS ignores that limit and Windows has no shell to set it, so there a step runs without a ceiling.
  - **Output:** what the step prints is copied into the daemon log up to 64 KiB per stream, then one line says how many bytes were left out (the step still runs to the end). A failure message carries the last 64 KiB of each stream. A step's result is part of the run's data, which a run keeps up to 10 MB; a result past that fails the step with "This CODE step returned N MB of data, more than a run can keep (10 MB)". The step's own process measures what the step returns, so an over-size result is not handed to the engine.
- Every version that ran a CODE step has a tree under
  `~/.jarvis/workflow-codes/<versionId>/`. The daemon removes a tree at start
  and hourly unless its version is a flow's published version or current
  draft, the version of a run that can still continue or of a queued or
  running job, a run in the daemon is using it, or it was used in the last 24
  hours (that last rule protects another process sharing the directory, such
  as an evaluation run). A tree is rebuilt from its version on every run, so
  a pruned version that runs again simply installs again.
- A run that can still continue (#1154) is one paused on a waitpoint nobody
  has resumed yet, or one a queued or running job names. A run left RUNNING
  by a crash with no job to recover it, QUEUED with no job to start it, or
  PAUSED with every waitpoint already consumed, no longer keeps its tree. A
  run paused on a waitpoint that never fires keeps its tree for as long as it
  waits, size budget or not.
- After that, if the trees together hold more than 4 GiB (apparent size) or
  524,288 entries (two versions at their limit), the least recently used are
  removed until they fit, published versions and current drafts included; they install again on
  their next run. No lockfile is kept, so a step that declares a range or a
  dist-tag can then get a newer matching version than its earlier runs did;
  pin exact versions where that matters. Never removed for size: the tree of
  a run that can still continue, one the daemon is using, or one used within
  the last 2 hours.
- A run keeps its tree's mtime fresh every hour while it holds it, and at the
  start of each prune, so a run longer than 24 hours in another process keeps
  its tree too.
- A CODE step that a draft renamed or removed has its directory removed from
  the version's tree at the version's next run, unless a run still uses it or
  it was used in the last 24 hours. Until then it does not count against the
  version's 2 GiB.
- With the install cache on the same filesystem, a tree is
  hard links into the cache: a second tree of googleapis and aws-sdk took
  2.5 MB of new disk.

### Trust model

The engine and the CODE-step child it spawns run as the daemon's own OS user. On Linux they run inside a Landlock file sandbox and on macOS inside a `sandbox-exec` profile (#1154); on Windows, or where neither is available, they have the daemon's file access.

**What the sandbox allows.** The engine starts through `jarvis-sandbox` (`sandbox-launcher/`, a small static Go binary), which applies a Landlock ruleset and then execs Bun. Landlock is inherited, so the CODE-step children the engine starts are under the same rules. A sandboxed engine can:

- read (and execute): the Bun binary, the engine bundle and its empty bunfig, the vendored pieces tree, the piece search roots (installed pieces in `~/.jarvis/pieces` and a host's shared pieces dir), the run's own CODE tree (`~/.jarvis/workflow-codes/<flowVersionId>`), and the system files a process needs: libraries, CA certificates, DNS and time zone configuration, `/etc/passwd` and `/etc/group`, and `/proc`;
- read and write: a private directory made for that engine, which is its `TMPDIR` and `HOME` and is removed when it exits, and `/dev/null`. Nothing written there can be executed.

Everything else is denied, including the rest of the data folder: the vault database, the keychain, `google-tokens.json`, `workflow-encryption.key`, other flows' CODE trees, run logs and step files. Landlock also refuses a sandboxed process the daemon's `/proc/<pid>/environ` and memory. A warm engine is reused only for the same project, flow and flow version, since its CODE tree is granted when it starts; a tree that was replaced since then retires it.

**macOS.** The engine starts under `/usr/bin/sandbox-exec` with a profile generated from the same allow-list (with macOS's system paths: `/System`, `/usr`, `/private/etc`, the time zone database and `/dev`): every file read and write is denied except on the listed paths, and nothing in the private directory can be executed. File metadata (`stat`) stays readable everywhere, because module resolution walks parent directories, so a sandboxed engine can tell that a file exists and its size, not read it. The first engine start runs a self-check (Bun starts under the profile and cannot list the home directory); if it fails, the setting's fallback applies. Apple marks `sandbox-exec` deprecated, but it ships with every macOS release.

**The setting.** `workflows.sandbox` in `config.yaml` (or `JARVIS_WORKFLOW_SANDBOX`, which the file overrides):

- `prefer` (the default): sandbox where the machine can, and otherwise run the engine unsandboxed with a warning in the log;
- `require`: refuse to start an engine that cannot be sandboxed, so runs fail with that reason instead;
- `off`: never sandbox.

It is file-owned like the artifact paths: a dashboard or settings save never sets it. The daemon logs what engines run under at boot (`workflow engine sandbox: Landlock ABI <n> ...` or the reason it is unavailable).

**Where it is unavailable.** Linux before 5.13, a kernel without `landlock` in its `lsm=` list, a seccomp profile that blocks the Landlock calls, a missing launcher (a source install without Go; `bun run build:sandbox` builds it), a macOS whose `sandbox-exec` fails the self-check, and Windows. It needs no privilege and no extra container capability: the Docker image ships the launcher and works under Docker's default profile.

**What it does not cover.**

- The network. A sandboxed engine reaches what the per-step egress guards and the engine's egress proxy allow (#961, #1153; see "Engine-wide egress" below), and raw sockets from a CODE step or a piece are not filtered.
- A unix socket that already exists, such as a Docker socket the daemon's user can open.
- Before Linux 6.2 (Landlock ABI 3), truncating a file by path; before 6.10 (ABI 5), device ioctls; before 6.12 (ABI 6), signalling processes outside the sandbox and abstract unix sockets.
- Anything in memory of the engine itself: a third-party piece and a CODE step in the same run share the engine process and its run's credentials.

Treat a CODE step, and a third-party piece, as code you run on the host with the access above. The sanitized environment of a CODE child is defense in depth only.

### Engine-wide egress (#1153)

The per-step guards above hold the HTTP, GraphQL, SMTP and SFTP steps and the
engine's file download. Everything else in the engine (a community piece's own
HTTP client, a CODE step's `fetch`) goes through the engine's egress proxy:
each engine starts with `HTTP_PROXY` and `HTTPS_PROXY` pointing at a proxy
the daemon runs on 127.0.0.1 (`runtime/egress-proxy.ts`), and a CODE step
inherits them. The proxy applies the same rule as the per-step guards
(`destinationAllowed`: the install's policy, and never loopback, link-local,
the metadata addresses or the machine's own addresses), for `CONNECT` (https)
and plain http alike. It resolves a name once, refuses it if any address it
resolves to is refused, and connects to the address it checked. A plain http
connection carries one request: the proxy closes it after the answer and says
so with `Connection: close` in place of the destination's own connection
headers, since a pooling client (Bun's fetch) that kept it sent its next
request into the close and failed the step with `ECONNRESET`. A destination
whose head is over 64 KB, or that closes before its head ends, is answered
`502` by the proxy rather than reset. The request head and the body bytes
sent with it go to the destination in one write (some local probes saw
Bun.serve leave a rare connection unanswered when they came in two; the rate
is unconfirmed). A refusal is a
`403` with `X-Jarvis-Egress: refused` and the reason, logged by the daemon
once a minute per destination; nothing is sent to the destination. The one
local destination it forwards to is the daemon's sandbox API, which the engine
and its pieces call by design. The per-step guards stay as they were: the
HTTP step and the others connect directly, never through a proxy.

What it does not hold:

- clients that ignore the proxy variables: Bun's `node:http` and `node:https`
  without an agent, WebSockets, raw sockets (`node:net`, `node:tls`), UDP and
  DNS itself. A CODE step or a piece using them reaches the network directly;
- a CODE step that unsets the variables or passes its own agent;
- the network a sandboxed engine reaches anyway. Landlock's network rules
  (Linux 6.7, ABI 4) restrict TCP by port only, not by address, so they are
  not used.

So on a hosted or shared machine, block link-local addresses (169.254.0.0/16
and fe80::/10) for the daemon's user at the network layer as well (see
docs/SELF_HOSTING.md, "Workflow network egress").

### `{{ ... }}` expressions are data, not JavaScript

The vendored engine's expression evaluator used `Function(...)`, so any inline
expression ran arbitrary code inside the engine subprocess with host privileges.
It is now a bounded data interpreter (`src/workflows/runtime/safe-expression.ts`).

Supported: property references, dot/bracket/optional access, primitive literals,
arrays and objects, arithmetic, comparisons, logical and nullish operators,
ternaries, and `flattenNestedKeys(data, path)`.

Not supported: method calls (`.map`, `.split`, `.toUpperCase`), constructors
(`new Date()`), `JSON.parse`, assignment, spread, globals, and prototype access.
A written property name (`a.constructor`, `a['constructor']`, or one built only
from literals such as `a['con' + 'structor']`) is refused when the flow is saved.
A property name taken from run data (`a[b.key]`) is checked when the flow runs.

A step after a router that reads a step inside one of its branches gets a
readiness notice, because that step ran only if its branch was taken, unless the
reference has a fallback (`{{a.out ?? 'none'}}`) or is the single value of a
Default value step. It is a notice, not a refusal: readiness is checked again
whenever a trigger fires, and a workflow that always takes that branch works.
A child call inside a loop whose payload changes per item is refused unless its
invocation key also uses something that changes per item (`{{loop.item.id}}`,
`{{loop.index}}`), because the second pass would reuse the first pass's key with
different data. A fixed key with a fixed payload is one call, reused by every pass.
A reused key that reaches run time is recorded as not started.

A step may have any name the readiness check allows, including `toString`,
`valueOf` or `hasOwnProperty`. The engine finds a step among the steps the run
recorded (`ownStep`), never among `Object.prototype`'s members; only
`__proto__`, `prototype`, `constructor` and `connections` stay reserved.

An unsupported expression now **fails the step loudly** instead of silently
resolving to an empty string, and the error quotes the expression that failed.
Flows that relied on a JavaScript method in an input need the value reshaped
upstream -- by the step that produces it, or by a piece that returns the shape
you want.

Limits per expression: 16,384 source characters, 2,048 tokens, depth 64, 10,000
evaluation visits, and 1,048,576 accumulated output characters.

### Pasted OAuth2 connections are refreshed only when they can be (#954)

An OAuth2 connection added in Workflows -> Connections is stored as pasted.
Jarvis refreshes it in the daemon, before the engine gets it, when the value
holds what a refresh needs, in upstream's own stored shape: `refresh_token`,
`client_id`, `client_secret` and an https `token_url` (authorization-code
grant only; `authorization_method: "HEADER"` sends the client credentials as
Basic auth). With an expiry (`expires_in`, dated when saved as `claimed_at`,
or `expiry_date` in ms) it refreshes 15 minutes before it (upstream's
threshold); without one, including rows saved before #954, on first use.

- The engine is handed the access token only: `refresh_token`,
  `client_secret` and `data.refresh_token` are blanked in what piece code
  receives (#1153), so the means to mint tokens stay in the daemon.
- A stored connection goes only to an engine whose graph names it: a
  `{{connections...}}` reference or a Jarvis step's account field in the
  run's graph as it began (sample input applied), or in the trigger for a
  trigger hook. Anything else gets a 403 (#1153).
- One refresh at a time per connection, through the same egress rule as the
  HTTP step (public addresses only on hosted), with a 20 s deadline for the
  whole exchange (upstream's timeout). It is stored without advancing
  `credential_generation`, so it does not pause workflows pinned to the
  connection; a credential a person saved meanwhile wins, keeping a refresh
  token the provider rotated if theirs still held the retired one.
- A refresh the provider refuses is not retried until the stored value
  changes. An unreachable endpoint is retried once per 15-minute window while
  the stored token may still work (it is handed out meanwhile). Once the token
  is known to have expired it is retried after 30 s, doubling with each failure
  in a row up to 5 minutes; fetches in between fail at once with the same
  reason instead of each waiting out the deadline. A fetch that waited for
  another refresh re-reads the row first, so a refresh token the provider
  rotated meanwhile is never sent again.
- A token known to have expired that cannot be refreshed is not handed out:
  the engine gets status `ERROR` and fails the step with "connection expired,
  reconnect again". An unreachable token endpoint fails the fetch. The run's
  connection binding records the typed reason (`CONNECTION_EXPIRED`,
  `CONNECTION_REFRESH_UNREACHABLE`, `CONNECTION_CHANGED`) and whether the run
  had already handed the credential out; the run's failure reads both, so a
  step that may have acted before (a retry, a loop round) never reads as
  "nothing was done". For a step that names several connections, a hand-out
  of any of them counts, and when the engine's error names the connection
  that failed to load, only that connection's reason is read.
- A token with neither an expiry nor refresh details is handed out as pasted;
  its provider's 401 is then the only sign it expired. The panel labels each
  row "Refreshed by Jarvis", "Not refreshed", "Not refreshed; expires ..." or
  "Expired". Having the refresh details is not proof that a refresh works, so a
  row that carries them but whose refresh is known to fail says so instead
  (`oauth2.refreshProblem` on the connections list): "Refresh failed:
  reconnect" when the provider or the network policy refused it; "Refresh
  blocked: reconnect" when the token URL is an IP address this install never
  connects to, known without trying; "Refresh failing:
  provider not answering" when the provider did not answer. The refusal is
  remembered in memory until the value changes or a refresh succeeds, so a
  restart forgets it until the next use. A named host is not guessed at.
- `jarvis:*` connections are not refreshed here: their own source does that
  (`GoogleAuth`, through the control plane on hosted).
- Bun 1.3.8-1.3.10 cannot verify the token endpoint's certificate for its host
  name through the guarded lookup, so there every refresh fails closed. 1.3.11 and
  later, and the 1.4.2 that CI and the release image run, verify it.

### A run is pinned to one computer and one connection

A workflow run used to pick a machine per step. If the chosen computer dropped
between two steps, the next step re-ran auto-selection and landed on whichever
other sidecar happened to be connected -- and recorded that as a success. A
click, a keystroke or a command could therefore execute on a machine nobody
reviewed.

The first machine operation in a run now pins the run to one computer and to
that computer's exact control socket, durably, in
`workflow_run_machine_binding`. `GET /api/workflow-runs/:runId` exposes it as
`machineBinding`. The binding is written once inside an immediate transaction
and is never rewritten: there is no in-place retarget, no automatic retry and
no fallback to another sidecar.

Later dispatches -- including delegated-agent tool calls, approval resumes and
the RPC send inside `SidecarManager` itself -- are checked against it. What was
a silent switch is now a typed `blocked` outcome with `effect: 'not_started'`:

- `WORKFLOW_MACHINE_OFFLINE` -- the bound computer is offline or no longer
  enrolled.
- `WORKFLOW_SESSION_CHANGED` -- it reconnected, so this is a different socket
  than the one the work was reviewed against. A daemon restart has the same
  effect for local execution.
- `WORKFLOW_CAPABILITY_UNAVAILABLE` -- the bound computer no longer advertises
  the capability the step needs.
- `WORKFLOW_RETARGET_REQUIRED` -- the step asked for a different computer than
  the run is bound to.
- `WORKFLOW_TARGET_AMBIGUOUS` -- an explicit name matched no device or several.
- `WORKFLOW_MACHINE_UNAVAILABLE` -- nothing capable is connected and local
  execution is disabled.
- `WORKFLOW_MACHINE_UNPINNED` -- a browser or desktop action with no pinned
  computer and, for a direct step, no computer named in the step (#1314).
  A browser or desktop action matches a named computer exactly: part of a
  name is ambiguous.
- `WORKFLOW_BINDING_LEGACY` -- the run already did machine work under an older
  binary, so it has no verifiable connection generation to adopt.

Every one of these says no action was dispatched. Earlier receipts in the same
run keep their results, including a result that arrives after the machine
dropped, so recovery is to review the recorded effects and start a new run with
an explicit target and fresh approvals -- not to replay completed work. A
workflow that deliberately used two different computers in one run needs two
reviewed runs.

Only steps that touch a machine bind one, so a flow that never leaves the
daemon is unaffected, and ordinary chat routing is untouched.

### Previews resolve saved samples, but not for perception steps

Testing a single step reuses the version's saved sample data for the steps it
depends on. Those samples have no trusted machine or connection provenance: a
window id or element id captured from an earlier preview may name something on
a machine that is gone, or something that has since moved.

A preview of a desktop, browser or screenshot step is therefore refused with
`WORKFLOW_SAMPLE_BINDING_UNKNOWN` when the step's input references another
step's saved output. The guard reads the dispatching step's expressions -- the
child a router or loop actually runs, the run's frozen input override, and
nested and loop-derived references, taking both branches of a ternary -- and it
only looks at which steps an expression names, never at what the sample
contains. Fields inside a sample's JSON cannot claim provenance for it.

What still works unchanged: unrelated saved samples, the tested step's own
auto-captured output, literal inputs, the current trigger payload, and every
non-machine preview. To get past the refusal, run the perception step again in
a full run.

## Architecture

```
+------------------------------------------------------------------------------+
|                       Jarvis daemon (Bun, single process)                    |
|                                                                              |
|  Existing services (Agent, Vault, Observers, Channels, ...)                  |
|        |                                                                     |
|        v                                                                     |
|  src/workflows/                                                              |
|    runtime/                                                                  |
|      engine-bootstrap.ts: build engine + compile pieces + start SandboxApi   |
|      service-backends.ts: glues daemon services into /v1/jarvis/* fns        |
|      event-bus.ts + event-buffer.ts: in-process pub/sub for jarvis-trigger   |
|      piece-catalog.ts: engine-extracted catalog + on-disk cache              |
|                                                                              |
|    sandbox-api/   loopback HTTP+WS server (random port, 127.0.0.1)           |
|      socket.io /worker/ws + /v1/* HTTP routes                                |
|        - /v1/worker/{project,app-connections}                                |
|        - /v1/store-entries, /v1/step-files, /v1/waitpoints                   |
|        - /v1/engine/populated-flows, /v1/logs/:runId                         |
|        - /v1/jarvis/{llm,tools,notify,context,agent,events,workflows,        |
|          pieces}                                                             |
|                                                                              |
|    runner/                                                                   |
|      handler.ts: RUN_FLOW JobHandler                                         |
|      engine-runtime/                                                         |
|        engine-runtime.ts: spawn + warm pool (idle TTL 5min)                  |
|        engine-flow-executor.ts: FlowExecutor over EngineHandle               |
|        flow-version-adapter.ts: Jarvis flow shape -> upstream shape          |
|        operation-builder.ts: BEGIN / RESUME / EXTRACT_PIECE_METADATA /       |
|                              EXECUTE_TRIGGER_HOOK                            |
|      triggers/                                                               |
|        manager.ts: cron + webhook + ON_ENABLE/ON_DISABLE routing             |
|        cron.ts: 5-field cron + sub-minute `@every Ns` extension              |
|        webhook.ts: registers `/api/webhooks/<flowId>`                        |
|                                                                              |
|    queue/      SQLite-backed job queue + worker dispatcher                   |
|    db/         schemas + repos (flow, version, run, connection, store,      |
|                waitpoint, workflow_file, job) + AES-256-GCM at-rest enc      |
|    api/        /api/workflows/* HTTP routes                                  |
|    activepieces/  vendored upstream subset (engine, pieces/framework,        |
|                   pieces/common, pieces/jarvis/*)                            |
|    pieces-library/  curated community catalog + installer + reconciler       |
|    credentials/  JarvisConnectionSource adapters (jarvis:google, etc.)       |
|                                                                              |
+------------------------------------------------------------------------------+
                              |
                  spawn child Bun process (engine bundle)
                              v
+------------------------------------------------------------------------------+
| Engine subprocess (one warm process; idle TTL evicts after 5min)             |
|  AP_EXECUTION_MODE=SANDBOX_PROCESS                                           |
|  AP_SANDBOX_WS_PORT=...        SANDBOX_ID=...                                |
|  -> connects to daemon's SandboxApi /worker/ws                               |
|  -> imports vendored pieces dynamically (dev-pieces mode for Jarvis pieces,  |
|     node_modules resolution for community pieces)                            |
|  -> calls back to /v1/* for store, connections, step-files, llm, tools, ... |
+------------------------------------------------------------------------------+
```

## Source tree map

```
src/workflows/
  activepieces/                 Vendored Activepieces source. See UPSTREAM.md.
    LICENSE.activepieces        MIT license preserved verbatim.
    UPSTREAM.md                 Pinned commit + license posture + exclusions.
    packages/
      shared/                   Upstream shared types (BranchOperator, etc.)
      pieces/
        framework/              Upstream `createPiece`, `createAction`, `Property`
        common/                 Upstream helpers (http, auth)
        jarvis/                 Our pieces (ask, tool, notify, context, agent,
                                trigger, regex, test, validate)
      server/engine/            Upstream engine source (we build this into a CJS
                                bundle and spawn it as a child process)

  runtime/                      Daemon-side orchestration above the engine
    engine-bootstrap.ts         Daemon startup: build bundle, compile pieces,
                                spin up SandboxApi, build PieceCatalog
    service-backends.ts         Wraps LLMManager / ToolRegistry / ChannelService
                                / etc. into the function shape /v1/jarvis/*
                                routes expect
    piece-catalog.ts            Engine-extracted catalog + on-disk cache at
                                `~/.jarvis/cache/piece-metadata.json`
    piece-input.ts              Typed input-field schema shared by the catalog,
                                the editor and the composer
    effect-boundary.ts          Authority boundary every workflow effect passes
    effect-capabilities.ts      Maps a tool to its bounded Authority category
    piece-effects.ts            Governed-piece adapter table and projection
                                (compiled into the engine bundle)
    piece-effect-receipt.ts     Daemon-only defang of that projection
    machine-binding.ts          Pins a run to one computer and connection
    safe-expression.ts          The `{{ }}` expression evaluator
    workflow-readiness.ts       Readiness: what makes a version runnable
    cancellation.ts             Dispatch fence: assert / scope / abort helpers
                                every run's next action is checked against
    cancellation-signals.ts     In-process bus that wakes the active executor
                                once the fence commits
    event-bus.ts                Pub/sub used by `jarvis-trigger:on_event`
    event-buffer.ts             Recent-event ring buffer surfaced over /v1
    test-fixtures.ts            Catalog snapshot used by composer tests
    test-fixtures-drift.test.ts Drift test: rebuild catalog vs committed fixture

  sandbox-api/                  Loopback HTTP+WS API the engine subprocess hits
    server.ts                   Bun.serve HTTP listener for the engine; starts
                                the socket.io RPC server (worker-rpc.ts)
    config.ts                   Side-file locations (`~/.jarvis/workflow-files/`,
                                `~/.jarvis/workflow-logs/`, `JARVIS_WORKFLOW_DATA_DIR`)
    engine-token.ts             Token mint + verify (engine -> daemon auth)
    sandbox-registry.ts         Maps sandboxId -> runId/flowId for /v1 routes
    rpc.ts + worker-rpc.ts      WorkerContract bridge (engine -> daemon RPC)
    routes/                     One file per /v1 surface:
      connections.ts            Read-only connection resolve for the engine
                                (`/v1/worker/app-connections/:externalId`)
      files.ts                  /v1/step-files binary uploads/downloads
      flows.ts                  /v1/engine/populated-flows (resolves a runtime
                                version + execution context for the engine)
      jarvis-agent.ts           /v1/jarvis/agent  -> agent-delegator
      jarvis-context.ts         /v1/jarvis/context -> vault/awareness/commitments
      jarvis-events.ts          /v1/jarvis/events -> event buffer poll
      jarvis-llm.ts             /v1/jarvis/llm    -> LLMManager.chat
      jarvis-notify.ts          /v1/jarvis/notify -> ChannelService + desktop
      jarvis-pieces.ts          /v1/jarvis/pieces/authorize -> governed-piece admission
      effect-context.ts         (helper, no route) reads a request's step name
                                and execution path headers
      jarvis-tools.ts           /v1/jarvis/tools  -> ToolRegistry.invoke
      jarvis-workflows.ts       /v1/jarvis/workflows -> workflow runner
      logs.ts                   /v1/logs/:runId zstd execution-state backup
      store.ts                  /v1/store-entries (engine's KV store); a
                                FLOW-scoped key ([test]flow_<id>/...) only
                                for a run or trigger hook of that flow
      run-flow.ts               (helper, no route) the flow a token's run serves
      waitpoints.ts             `/v1/waitpoints` (the public resume route,
                                `/api/webhooks/waitpoints/:id`, is in api/routes.ts)

  runner/                       Things that run a flow
    handler.ts                  RUN_FLOW JobHandler -- the worker's entry point
    engine-runtime/
      build.ts                  Builds the engine into a CJS bundle. The bundle
                                is content-addressed; cache lives in
                                `~/.jarvis/cache/engine/<hash>/`
      build-pieces.ts           Walks packages/pieces/jarvis/* and esbuilds each
                                into its own `dist/` (`dist/src/index.js`).
                                Content-hash skip on rebuild via
                                `dist/.source-hash`.
      engine-runtime.ts         Spawns + warms the engine subprocess; manages
                                the single-slot pool with 5min idle TTL
      engine-flow-executor.ts   Implements FlowExecutor by routing every step
                                through EngineHandle.executeFlow
      flow-version-adapter.ts   Maps our FlowVersion DB row -> upstream's shape
      operation-builder.ts      BEGIN / RESUME / EXTRACT_PIECE_METADATA /
                                EXECUTE_TRIGGER_HOOK / EXECUTE_PROPERTY
      execution-state-loader.ts Rehydrates RESUME state from the zstd backup
      code-materialize.ts       CODE pieces materialize source onto disk for
                                the engine to require()
      spawn.ts                  Low-level child_process spawn helpers
    triggers/
      manager.ts                Coordinator: enable/disable a flow's triggers,
                                routes to cron / webhook / engine
      cron.ts                   Re-export shim over `src/lib/cron-scheduler.ts`
                                (5-field cron + `@every 10s`)
      webhook.ts                `/api/webhooks/<flowId>` registry

  queue/                        SQLite-backed job queue
    worker.ts                   `Worker`: drains jobs, calls handler.ts
    retry-policy.ts             One attempt per RUN_FLOW job + operator guidance
    queue.test.ts               Drain semantics + race-tolerant terminal-status

  db/                           Persistence
    schema.ts                   All SQLite tables (flow, flow_version,
                                flow_version_ui_meta, flow_run,
                                workflow_run_cancellation,
                                workflow_run_machine_binding,
                                workflow_effect, workflow_delegation,
                                workflow_composition, app_connection,
                                trigger_event, store_entry, waitpoint,
                                workflow_file, workflow_job)
    encryption.ts               AES-256-GCM at-rest for app_connection.value
    repos/                      Thin CRUD over bun:sqlite, mostly one file per
                                table, plus flow-readiness, flow-publication,
                                flow-code-steps and flow-version-ownership
    flow-graph.ts               Whole-graph walk of a version (every edge) and
                                the CODE-step scan the publish gate uses
    credential-migration.ts     Converts legacy credential rows to the bound
                                envelope

  api/                          HTTP routes mounted under /api/workflows/*
    routes.ts                   Route table + handlers (see "API surface" below)

  pieces-library/               Curated community-pieces catalog + installer
    catalog.ts                  Tiered registry (Verified / Community)
    catalog-generated.ts        Auto-synced from npm (do not edit)
    catalog-overrides.ts        Hand-maintained verified set + pins
    installer.ts                Writes ~/.jarvis/pieces/installed.json and runs
                                bun install (metadata is re-extracted by the
                                routes' `onPieceLibraryChanged` callback)
    reconciler.ts               Idempotent reconcile (install/uninstall delta)

  credentials/                  JarvisConnectionSource adapters that bridge
                                Jarvis's existing OAuth/state into pieces
    adapter.ts                  Registry of sources by `jarvis:*` external id;
                                each source names the pieces whose `auth` may
                                use it, and readiness plus the engine's
                                credential route refuse any other reference
                                (db/repos/managed-connection-scope.ts); a
                                custom API call step with it may only reach
                                its piece's own API hosts
    google-source.ts            jarvis:google -> existing Google OAuth tokens
    pasted-oauth2.ts            Refreshes pasted OAuth2 rows on resolve (#954)
    telegram-source.ts          jarvis:telegram -> daemon's bot token

  adapters/                     Daemon-side service shims invoked by /v1/jarvis
    agent-delegator.ts          Backs jarvis-agent.delegate
    m7-agent-delegator.ts       The M7 sub-agent loop behind it
    context-provider.ts         Backs jarvis-context (vault/awareness reads)
    llm-client.ts               Backs jarvis-ask via LLMManager.chat
    notifier.ts                 Backs jarvis-notify -- per-channel routing
    tool-registry.ts            Backs jarvis-tool -- invoke a Jarvis tool
    workflow-runner.ts          Backs jarvis-trigger.run_workflow

  jarvis-pieces/
    types.ts                    Shared types for the Jarvis pieces' services

  evaluation/                   Workflow-quality evaluation harness

ui/src/v2/rooms/workflows/      The visual editor and runs panel
  WorkflowsRoom.tsx             List view; run history; new workflow
  WorkflowEditor.tsx            xyflow canvas + settings popovers
  useWorkflowEditor.ts          Editor state machine; persistence; auto-layout
  useFlowRuns.ts                Runs panel state + adaptive polling
  useConnections.ts             Connection management
  useLibrary.ts                 Pieces library install/uninstall
  tree.ts                       Tree algebra (insert/delete/wire branches)
  variable-rows.ts              Predecessor-output variable picker source
```

Build scripts and tooling:

```
scripts/
  build-engine.ts               Builds the engine bundle into a content-hashed
                                dir in ~/.jarvis/cache/engine/<hash>/
  build-pieces.ts               Builds every Jarvis-authored piece (content-hash
                                cached)
  build-workflows.ts            Umbrella: bundle + pieces
  sync-activepieces.ts          Pulls a pinned upstream SHA into the vendored
                                tree and re-applies the PATCH_INSERTIONS layer
  sync-pieces-catalog.ts        Refreshes catalog-generated.ts from npm; run by
                                .github/workflows/sync-pieces-catalog.yml
  audit-piece-outputs.ts        Reports which actions declare outputSample (the
                                shape the variable picker depends on)
  check-no-ee-imports.ts        CI guard: refuses any /ee/ path from the vendor
                                tree
  rotate-encryption-key.ts      Decrypt-old + re-encrypt-new + atomic keychain
                                swap for the workflow encryption key
```

## Bootstrap flow

When the daemon starts, `src/workflows/runtime/engine-bootstrap.ts` runs in parallel with the other services. The sequence:

1. `buildEngineBundle()` checks `~/.jarvis/cache/engine/<hash>/main.js`. If the hash matches current sources, returns immediately. Otherwise rebuilds (~700ms cold) and caches.
2. `buildAllJarvisPieces()` walks `packages/pieces/jarvis/*` and esbuilds each piece into its dist dir. Unchanged pieces skip on hash hit (~2ms each).
3. `SandboxApi.start()` binds a random port on `127.0.0.1` with `Bun.serve` and starts the socket.io RPC server beside it.
4. `EngineRuntime.acquire()` is left to the worker (lazy spawn on first job). The pool holds one warm engine after release; idle TTL evicts after 5 min.
5. `buildPieceCatalog()` runs `EXTRACT_PIECE_METADATA` for every known piece (Jarvis + installed community). Failures don't block successful entries: partial cache writes persist what extracted. The cache key includes `CATALOG_SCHEMA_VERSION` so daemon-side projection changes invalidate it.
6. The bootstrap returns `{ api, runtime, catalog, failures, bundleHash, catalogCacheKey, shutdown }`, which the daemon hands to the queue `Worker`, `TriggerManager` and the API routes.

If bootstrap fails (e.g. esbuild error in a piece), the daemon logs a warning and falls back to "no workflows" mode -- the rest of Jarvis comes up clean. The Workflows room shows an empty-catalog notice.

## Runtime walkthrough -- one flow run

Following a single run from a user click to a SUCCEEDED row:

1. User clicks **Run** in the editor. UI calls `POST /api/workflows/:id/run`.
2. `createFlowRun()` writes a `flow_run` row in QUEUED state; `enqueue()` adds a `RUN_FLOW` job.
3. The worker drains the job. `RUN_FLOW` resolves the flow version, materializes any CODE pieces onto disk, then calls `EngineFlowExecutor.executeFlow()`.
4. `EngineRuntime.acquire()` either picks up the warm engine or spawns a fresh one. Spawn passes `AP_SANDBOX_WS_PORT` + an engine token in env. A warm engine is reused only for the same project and flow (#1154): pieces run inside the engine process, so in-memory state one flow's pieces keep does not carry over into another flow's run. That separates accidental state, not hostile code (see below); switching flows costs a cold acquire (measured about 180 ms on an idle desktop; more on a loaded small host).
5. The engine subprocess imports the populated flow's pieces (Jarvis pieces via dev-pieces resolution, community pieces via `node_modules`), runs the trigger payload through each step, and streams `WorkerContract.updateStepProgress` events back over the WS for every step boundary.
6. The UI's runs panel polls `/api/workflows/:id/runs` adaptively (faster while a run is RUNNING). The overlay on the canvas reflects the latest step status.
7. On terminal status, the engine sends `WorkerContract.updateRunProgress(SUCCEEDED|FAILED|PAUSED)` plus `uploadRunLog` (zstd execution-state). The handler updates the row and releases the engine back to the pool.

Cancellation (`POST /api/workflow-runs/:runId/cancel`) is a durable dispatch fence, not a remote undo. One SQLite transaction writes a `workflow_run_cancellation` row, marks the run STOPPED, and cancels every active `RUN_FLOW` job for it; only after that commit is the active executor signaled, which aborts the engine RPC and kills the subprocess instead of returning it to the warm pool. The fence outlives a restart and a workflow deletion: `enqueue`, `createWaitpoint` and every `/v1/jarvis/*` action route re-check it, and `updateRun` lets a late result add step evidence but never revoke STOPPED. An effect already dispatched may still land, so the run reports `inFlightMayHaveCompleted` and the dashboard says so.

If a step calls `context.run.pause()` (e.g. waiting on a webhook), the engine sends PAUSED + the zstd backup. The daemon writes a `waitpoint` row and the run hangs. A later `POST /api/webhooks/waitpoints/:id` enqueues a `RESUME` job; the worker loads the backup, restores execution state via `execution-state-loader.ts`, and the engine picks up exactly where it paused.

### Run status lifecycle

`FlowRunStatus` (`src/workflows/db/repos/flow-run.ts`) has eleven values. Only two are non-final for a given attempt:

```
QUEUED --claim--> RUNNING --+--> SUCCEEDED
                            |
                            +--> PAUSED --resume--> RUNNING --> ...
                            |
                            +--> FAILED | INTERNAL_ERROR | TIMEOUT | STOPPED
                                 | QUOTA_EXCEEDED | MEMORY_LIMIT_EXCEEDED
                                 | SCHEDULE_FAILURE
```

A **queue job** and a **run** finish on different clocks. A `RUN_FLOW` job covers one execution slice; when that slice ends at a waitpoint the job is SUCCEEDED and the run stays PAUSED. `FlowExecutorResult.status` carries that distinction out of the executor so `createRunFlowHandler` can persist the pause instead of overwriting it with SUCCEEDED:

- On PAUSED the handler persists `steps` + `steps_count`, sets `finish_time` to NULL, and skips sample-data auto-capture. `finish_time` stays NULL for the whole pause, so nothing reports a paused run as finished or computes a duration for it.
- Each job clears `finish_time` when it flips the run to RUNNING, so a RESUME never carries a stale finish time left behind by an earlier slice. `start_time` is preserved across resumes.
- A resume re-enters the same run id with a new `RUN_FLOW` job carrying `executionType: "RESUME"`. The handler refuses a BEGIN for a run that is not QUEUED and a RESUME for a run that is not PAUSED, so a durable PAUSED row is what makes the continuation legal -- see "Failure and restart" below.

Two things produce that resume job, both server-side:

- `POST /api/webhooks/waitpoints/:id` for WEBHOOK/MANUAL waitpoints. Consuming the waitpoint and queueing the job happen in one transaction (`claimContinuation`, `src/workflows/runtime/continuation.ts`). It refuses:
  - a run that is not PAUSED (409);
  - a run whose workflow was turned off since it began (409; the run is stopped);
  - a run with another continuation already queued or running (409; retry once it has run);
  - a waitpoint that belongs to a workflow input or approval request (403). Those are answered only by the signed-in user in Needs you, through `POST /api/workflow-inputs/:id`, and the run's waitpoint list shows them with no resume URL;
  - a MANUAL waitpoint whose step already finished (410). A WEBHOOK waitpoint is exempt: a step may make its resume URL and the run wait for it at a later one;
  - an already-resumed waitpoint (410);
  - anything while Jarvis is paused (503 with `Retry-After`; the waitpoint is kept for Resume, Q-08). After Kill the run is already stopped, so the answer is the 409 for a run that is not PAUSED;
  - a HOLD waitpoint, which parks a step reached while Jarvis is paused (403: Jarvis releases it on Resume). The run's waitpoint list shows a HOLD with no resume URL.

A step parked by Jarvis, for an approval or a hold, records how it was about to run (`jarvisParked` in its output). When it is let go it runs that way: from the start if it had not run, or resuming its own pause with the payload it was resuming with. A Delay held before its first run still waits its full time after Resume.
- `TimerWaitpointScheduler` (`src/workflows/timer-scheduler.ts`) for TIMER waitpoints, which have no external trigger. It ticks every 15s plus once at boot, so a delay that elapsed entirely during downtime still fires, late, with its lateness recorded. It claims the continuation the same way, so a crash between consuming the waitpoint and queueing the job cannot strand the run. See `docs/workflow-trigger-delivery.md`.

The scheduler's eligibility query (`listDueTimerWaitpoints`) skips waitpoints whose run is still QUEUED or RUNNING, *before* applying its 100-row batch limit. The engine creates the waitpoint row before it publishes PAUSED, so a short delay can come due inside that window; retiring the timer there would strand the run PAUSED with nothing left to wake it. Deferring instead also keeps those rows from filling a scan and starving later PAUSED runs. Missing and terminal runs still get their timers retired.

The one transition not shown above is boot recovery: an orphaned run whose job died mid-flight is retired to FAILED rather than replayed, again covered in "Failure and restart" below. A run that had durably PAUSED is the exception and stays PAUSED, which is what lets its timer or webhook still fire after a restart.

## Failure and restart: no automatic replay

A flow step can deliver a real effect (send a message, hit an API, write a
file) and the queue has no receipt for it, so `RUN_FLOW` is never retried
automatically. `src/workflows/queue/retry-policy.ts` pins every `RUN_FLOW`
job -- BEGIN and RESUME alike -- to a single attempt, whatever the caller
asked for, and an expired `RUN_FLOW` lease is never stolen by another claim.
Other job types keep the default three attempts with backoff.

What that means in practice:

- A step failure ends the run `FAILED` once. The reason lands in
  `flow_run.failed_step.errorMessage` (chat `get_run`, the runs API and the
  editor's run banner all read it) with guidance to check which effects
  already completed before starting a new run.
- A daemon crash or an over-deadline drain leaves the job `RUNNING`. The next
  boot's `recoverOrphanedJobs()` retires it: the job goes `FAILED` and its
  unfinished run goes `FAILED` too, in one transaction, keeping whatever step
  outputs were recorded. It is NOT resumed -- the effects of the interrupted
  step are unknown.
- A run row and its job are always written in one transaction (manual run
  route, chat `run`, Brief manual run, triggers, goals, nested runs). A QUEUED
  run that has no job at all, left by an older crash between the two writes,
  is closed at boot as `STOPPED` ("did not start and nothing ran"). It is not
  queued again: the client never got an answer and may have asked a second
  time. Only runs from before this boot are closed; the prepared dry runner's
  in-process run has no job and is left alone.
- A run that had durably PAUSED is the exception: if it still has an open
  waitpoint, or a fresh single-attempt `RESUME` job already queued for it,
  boot recovery leaves it `PAUSED` so the planned continuation still fires.
- Re-running is a user decision. A new run is a new `flow_run`; nothing in the
  queue treats a fresh job as permission to replay an existing run, and the
  handler refuses a BEGIN for a run that is not `QUEUED` or a RESUME for a run
  that is not `PAUSED`.

Durable per-effect receipts and reconciliation-based recovery are follow-up
work; this policy is containment, not exactly-once execution.

### Step options: "Continue on failure" and "Retry on failure"

The editor offers both on every piece and CODE step (right-click a node, or
Advanced settings). They are saved as `settings.errorHandlingOptions` and
`flow-version-adapter.ts` hands them to the engine's own handling
(`helper/error-handling.ts`). The rules:

- **Continue on failure** is honoured for every piece and CODE step. The step
  keeps its recorded outcome (`FAILED`, with its message, and no output, so a
  later step can test `{{step}}` with `DOES_NOT_EXIST`, as the "Add error
  handling" template does), and the steps after it run. The run ends
  `SUCCEEDED` with the step still failed: the runs API adds
  `continuedFailures` (name and display name of each failed step, no error
  text) to a run and the Runs list, and the dashboard reads "Finished with a
  failed step" instead of a clean success. The Brief Runs list and run detail
  show "Finished with a failed step: <step name>" (`note` on the run), and
  All workflows shows it as the latest run. Effect records and Authority
  decisions are written the same way as for a failing run. A refusal is never
  continued past, so it cannot be skipped: a step the daemon refused to run (a
  denied or held dispatch, `authorizePieceDispatch` failing), and a Jarvis
  step or approval that heard a refusal from inside its run (a `blocked`
  outcome such as `APPROVAL_DENIED` or `EMERGENCY_STOPPED`, or an untyped
  error; `continuableFailure` in `piece-effect-guard.ts`). Such a step goes on
  only on a typed outcome that ran and failed (`error` or `unknown`).
- **Continue on failure** does not apply at all to a step that asks a person
  (Ask for input, Ask for approval, Create approval links, Wait for Approval:
  `canContinuePastStep` in `step-admission.ts`). A rejection, cancellation or
  expiry stops the run there, so the steps after it run only after a yes. The
  adapter drops the option, the editor disables it and hides "Add error
  handling" for those steps, and readiness reports a non-blocking
  `CONTINUE_UNAVAILABLE` warning.
- **Retry on failure** is honoured only for the built-in steps that work on
  data inside the run (`RETRY_SAFE_PIECES` in `step-admission.ts`: the
  in-run steps except approval, delay, schedule and store). It tries up to 4
  times with 2 s, 4 s and 8 s waits. Every other step, CODE steps and every
  step that can act outside Jarvis included, is run once, so a request is never
  sent twice; this is the rule that keeps automatic replay of uncertain
  effects off. The adapter drops the option for those steps, the editor
  disables the checkbox and says so, and readiness reports a
  `RETRY_UNAVAILABLE` entry in `warnings` ("Retry is not available for steps
  that act outside Jarvis, so a request is never sent twice."). A warning does
  not make a flow not ready, so a flow that saved the option earlier keeps
  running.
- The HTTP step's own "On failure" setting is separate and unchanged.

## Pieces

Two flavors:

- **Jarvis-authored** pieces live in `src/workflows/activepieces/packages/pieces/jarvis/`. They use the same `createPiece` / `createAction` API as upstream Activepieces. They're auto-discovered: drop a directory with a valid `package.json` and the next daemon restart finds it, builds it, and surfaces it in the library.
- **Core** pieces are upstream's general-purpose pieces, vendored under `packages/pieces/core/` and curated by hand, not by the catalog sync. The ones Jarvis loads (`LOADED_CORE_PIECES`) are built with the Jarvis pieces and always present. See `Core pieces (#961)` above.
- **Community** pieces ship as npm packages. They install at runtime via the pieces library UI -- the installer writes `~/.jarvis/pieces/installed.json`, runs `bun install`, and asks the engine to extract metadata. They are picked from a curated catalog (Verified or Community tier).

Before adding or editing any piece, walk the checklist in [`PIECE_VERIFICATION.md`](./PIECE_VERIFICATION.md). That doc covers the 8 stages from source shape to test layers.

For the community-pieces curation flow (how a piece reaches the Verified tier, sync action, version pinning), read [`src/workflows/pieces-library/README.md`](../src/workflows/pieces-library/README.md).

## Triggers

`TriggerManager` reconciles which triggers are active for which published flow. Three trigger types:

| Source | How it's wired |
|---|---|
| `schedule` | Routed to `CronScheduler`. Supports the standard 5-field cron plus a `@every Ns` sub-minute extension. Job ID is `flow:{flowId}`. |
| `webhook` | Routed to `WebhookManager`. Registers `/api/webhooks/<flowId>`. GET and POST both fire. An optional `secret` (the editor's "Signing secret", at least 32 characters when set) makes it refuse any request whose `X-Jarvis-Signature` is not the hex HMAC-SHA256 of `<X-Jarvis-Timestamp>.<raw body>` with a timestamp within 5 minutes; a legacy webhook (saved before #1153, no `signature_scheme: "timestamped"`) also takes a body-only signature. |
| Engine-managed (anything else) | The piece's trigger logic runs in the engine. `EXECUTE_TRIGGER_HOOK(ON_ENABLE)` returns either `scheduleOptions` (registered with `CronScheduler`) or `listeners` (registered with `WebhookManager`). On disable, `EXECUTE_TRIGGER_HOOK(ON_DISABLE)` runs first; persistent state clears even if the engine call fails. |

At startup `TriggerManager.start()` registers every ENABLED flow of the project, however many there are (`listAllFlows`, one query); a flow that cannot be read is logged and skipped, and the rest still register. A code path that means "all flows" must use `listAllFlows`: `listFlows` is a page and stops at 100 unless told otherwise.

Polling triggers (e.g. Gmail's watch) live in this third category: the engine schedules a cron-driven `RUN` of the trigger's polling logic and emits new items.

## API surface

Mounted under `/api/workflows/*`. Source: `src/workflows/api/routes.ts`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/workflows` | List flows. `?status=ENABLED\|DISABLED`, `?limit` (default 100, max 100), `?offset`. Bare array |
| POST | `/api/workflows` | Create a flow and its first draft. `{ displayName, externalId?, metadata? }` |
| GET | `/api/workflows/readiness` | Readiness of every ENABLED flow's executable version. `?limit` (default 100, max 100), `?offset`; answers `{ items, nextOffset }` |
| GET | `/api/workflows/:id` | Flow + latest draft + published version + the editable version's `uiMeta` |
| PATCH | `/api/workflows/:id` | Enable / disable (`status`) and set `metadata`. Renaming is a version write, not this |
| DELETE | `/api/workflows/:id` | Delete the flow and what it leaves: runs, versions, jobs, trigger events, flow-scoped store keys, step-file rows and their disk copies, run state backups, and the cards of runs that already ended. Stops its runs first and waits up to 10 s for effects they already dispatched to be recorded; one still running answers 409 (`code: workflow_stopping`) and the workflow stays, turned off (part of a large history may already be gone; deleting again finishes it). The workflow is turned off as the delete starts, so no trigger starts a run meanwhile. A large history goes in batches of 1,000 runs. 409 `workflow_history_retained` for a workflow removed in Brief (its purge serves it). Same for `manage_workflow` `delete` |
| GET | `/api/workflows/:id/versions` | Version history |
| POST | `/api/workflows/:id/versions` | New draft version, a copy of the version the workflow runs (the published one, else its latest draft; never an older or merely locked version): `{ displayName?, trigger?, uiMeta? }`. A missing `displayName`, `trigger` or `uiMeta` is taken from that version (the name is required only when the flow has none). 409 when that version changed while the draft was made. A `trigger` that is not a Jarvis step graph is a 400 |
| GET | `/api/workflows/:id/versions/:vid` | Get version + its `uiMeta` |
| PATCH | `/api/workflows/:id/versions/:vid` | Edit a draft: `displayName`, `trigger`, `connectionIds`, `agentIds`, `uiMeta` (picked, not spread; other keys are ignored). Refused for a LOCKED version (409). A `trigger` must be a Jarvis step graph with at most 100 steps (`{}` is a blank draft): anything else, such as a string, a list or another tool's export (an n8n file is named as such), is a 400 in plain words. A draft saved before this check still loads |
| POST | `/api/workflows/:id/versions/:vid/discard` | Throw a draft away, the way out of one that cannot be opened. Only a draft: a published or locked version, a draft with runs recorded against it, the draft a turned-on workflow with nothing published runs, and a workflow's only version (remove the workflow instead) are kept (409) |
| GET | `/api/workflows/:id/versions/:vid/readiness` | Readiness report for one version |
| POST | `/api/workflows/:id/versions/:vid/lock` | Freeze a draft (DRAFT -> LOCKED). Gated on readiness (422 with the readiness report); may answer with `osWarnings`. Does not publish and does not refresh triggers |
| PATCH | `/api/workflows/:id/versions/:vid/sample-data/:step` | Set one step's sample output, `{ output }`; `output` absent or null removes the entry |
| DELETE | `/api/workflows/:id/versions/:vid/sample-data/:step` | Clear the version's WHOLE sample-data map. `:step` is required by the path and ignored. Refused for a LOCKED version (409) |
| PATCH | `/api/workflows/:id/versions/:vid/sample-input/:step` | Set one step's sample input override, `{ input }` (a JSON object; absent or null removes it) |
| POST | `/api/workflows/:id/publish` | Publish the latest draft, or `{ versionId }` (403 when the version has a CODE step and CODE is off for the flow). A workflow's name is its published version's `displayName`, so publishing a newer draft with another name renames it, but publishing an older version brings back its steps and keeps the current name (the older version takes it) |
| POST | `/api/workflows/:id/code-steps` | Grant or revoke this flow's CODE-step permission (`{"enabled": bool}`, required) |
| POST | `/api/workflows/:id/read-hosts` | Replace this flow's read list, the hosts an HTTP GET or HEAD reaches without asking (`{"hosts": string[]}`, required; bare host names, at most 64; `[]` clears it). A host matches exactly: listing `example.com` does not list `api.example.com`. Optional `expected`: the list the edit started from; 409 when the list has changed since |
| POST | `/api/workflows/:id/run` | Enqueue a run, 202. `{ environment?, triggeredBy?, stepNameToTest?, payload? }`, or `{ workItemId }` alone |
| GET | `/api/workflows/recent-runs` | The newest run of each workflow in the caller's project, most recent first, with the workflow's `displayName` (published version, else draft, else the version the run used, else the flow id). `?environment` (`PRODUCTION` or `TESTING`; any when absent) and `?topLevel=true` (no subflow child runs, no single-step tests) choose which runs count. `?limit`: default 6, 1 to 20; with `environment=PRODUCTION&topLevel=true` (Today's Recent activity) default 5, 1 to 100. A PAUSED run carries `waitingOn` (`person`, `timer`, `other`) and, for a timer, `resumeAt`. Workflows removed in Brief are left out; no step output. 400 for an unknown `environment` or `topLevel`. Answers `{ items }` |
| GET | `/api/workflows/:id/runs` | Run history, newest first. `?status`, `?limit` (default 50, max 100), `?offset`; answers `{ items, nextOffset }` |
| GET | `/api/workflows/run-history` | The run-history retention setting and what is stored: `{ keep, options, runs, oldestAt, bytes, dataBytes, logBytes }`. `?keep=90d` adds `wouldRemoveRuns`, the finished runs that choice would delete now |
| PATCH | `/api/workflows/run-history` | `{ keep }`, one of `forever`, `1y`, `90d`, `30d`. A limit also starts a clean-up in the background |
| GET | `/api/workflow-runs/:runId` | One run, including its machine binding, cancellation and `continuedFailures` |
| GET | `/api/workflow-runs/:runId/effects` | The run's governed effect records, `{ runId, effects }` |
| GET | `/api/workflow-runs/:runId/waitpoints` | The run's active waitpoints with resume URLs |
| POST | `/api/workflow-runs/:runId/cancel` | Close the run's dispatch fence (idempotent; `accepted: false` once finished) |
| GET | `/api/workflows/pieces` | Engine-extracted catalog, without the engine's test fixtures (`piece-jarvis-test`, `piece-jarvis-validate`): they are built and loaded for the engine's own tests and by any workflow that already names one, but are not offered in the piece picker, the Brief ingredient list, the connected-workspace list or the composer. The Validate plumbing step reports the connection's token only as `[redacted]` plus a short `accessTokenFingerprint`, never the token, since step output is kept in run history |
| GET | `/api/workflows/pieces/library` | Catalog of installable community pieces |
| POST | `/api/workflows/pieces/library/:id/install` | Install or update a community piece |
| GET | `/api/workflows/pieces/library/:id/dependents` | The enabled workflows (of the caller's project) that use the installed piece, for the confirmation before uninstalling: `{ usedBy, warning? }` |
| DELETE | `/api/workflows/pieces/library/:id` | Uninstall a community piece. Never blocked by workflows that use it; the answer names them (`usedBy`, `warning`). Afterwards each enabled workflow that used it lists `blocked` with code `PIECE_REMOVED` (no run, `runId` null) and a sentence naming the step and the piece, and its runs, including one already queued or paused, stop before any step needs the piece. See "Deleting what other workflows use" |
| GET | `/api/workflows/connections` | Connections in the default project (no secrets) plus the registered Jarvis sources: `{ connections, jarvisSources }` |
| POST | `/api/workflows/connections` | Create a connection (encrypted). `{ externalId, displayName, type, pieceName, pieceVersion?, value }`. An existing `(pieceName, externalId)` is a 409 that points to Rotate: adding never replaces a saved key |
| GET | `/api/workflows/connections/:id/rotation-impact` | The enabled workflows that run on the connection and a sentence saying they stop until published again if a new key is saved: `{ workflows, message }` (`message` null when none do) |
| PATCH | `/api/workflows/connections/:id` | Update that connection in place: `displayName`, `value` (full replacement), `status`. Rotates a token without the delete-then-recreate gap. A different key answers with `pausedWorkflows` and `notice` naming the enabled workflows it pauses until they are published again. 404 for an id outside the default project, the same as for an id that does not exist |
| DELETE | `/api/workflows/connections/:id` | Delete the stored connection. Revokes nothing at the provider. 404 for an id outside the default project, the same as for an id that does not exist |
| GET | `/api/workflows/triggers` | Active trigger registrations |
| GET | `/api/workflows/events/buffer-stats` | Event buffer health (dropped count, capacity) |
| GET, POST | `/api/webhooks/:flowId` | Engine-managed webhook trigger fan-in (503 when webhooks are not enabled in the build) |
| POST | `/api/webhooks/waitpoints/:id` | Resume a paused flow (idempotent: 410 on second hit). 403 for a workflow input or approval request |
| GET | `/api/workflow-inputs?limit=` | The signed-in workspace's workflow input and approval requests: the pending ones, oldest deadline first, at most `limit` of them (1 to 500, default 100; 400 otherwise) with `pendingTotal` counting every pending request whatever the page, the 20 most recently closed (answered, expired or cancelled, by close time), and every undismissed one whose outcome needs attention. Each carries `generation` (which instance of a shared form this is; it counts up when the form is asked again after it closed), `closedAt` once closed, `runs` (the run status of each run that asked this instance of the request, no step outputs), `closureReason: "workflow_changed"` when it was withdrawn, and `dismissedAt` once dismissed. `historyCursor` is the cursor for older closed requests, or `null`. Run statuses for the whole page are read together, so the cost of a read does not grow with the number of pending requests. Text a workflow author wrote (title, question, field labels, workflow name, key) is returned without the invisible and control characters an approval card drops (bidirectional controls such as U+202E, every other format or default-ignorable character, and C0/C1 controls other than tab and line breaks; `withoutCardInvisibles` in `src/util/card-text.ts`); the stored request keeps it as written |
| GET | `/api/workflow-inputs/history?cursor=` | The next 20 closed requests before `cursor`, newest close first: `{ requests, nextCursor }`. 400 for a malformed cursor |
| GET | `/api/workflow-inputs/:id` | One request of the signed-in workspace, whatever its age: `{ request }`. 404 outside the workspace |
| POST | `/api/workflow-inputs/:id` | Answer one request: `{ decision: "submit", answers, generation }` for a form, `"approve"` or `"reject"` for an approval, or `"cancel"`. `generation` is the one the request was read with (it may be left out only for generation 0). Body at most 64,000 bytes, counted as it arrives (413). 409 for an answer to an earlier instance of a reopened form, once it is answered differently, or when the run's draft workflow was edited since the request was asked (the request is then withdrawn); 422 for invalid answers |
| POST | `/api/workflow-inputs/:id/dismiss` | Acknowledge a closed request whose run failed, whose run status is unavailable, or that was withdrawn because the workflow changed, so it stops counting in Needs you. Optional body `{ generation }`, at most 1,000 bytes; same generation rule and 409 as answering. 200 (also when already dismissed), 404 outside the signed-in workspace, 409 while it is pending or a run of it is still running |

The `/api/workflow-inputs` routes are Needs you, which is the Brief decisions feature (on by default with the Brief dashboard on hosted and self-hosted installs; its requests are answered only in Brief, so with `JARVIS_DASHBOARD=legacy` a step that would create one is refused whatever `JARVIS_BRIEF_DECISIONS` says). With decisions off they refuse as `/api/brief/decisions` does: 501 `{ error, code: "unsupported" }` when no decisions provider is registered, 503 `{ error, code: "unavailable" }` when it is off or not ready. With decisions off nothing could answer a request, so a step that would create one fails at once with code `HUMAN_INPUT_UNAVAILABLE` (a request created earlier is still read); its message names the cause: the legacy dashboard (switch to Brief), decisions turned off (turn them on), or a decisions provider that is not ready (run it again later). A workflow may have 20 requests waiting for an answer (requests past their deadline, or whose runs all ended, do not count); a step that would add another fails with code `HUMAN_INPUT_LIMIT`, and the run says to answer, reject or cancel some of them, or stop runs waiting on them, first.

### Pagination

The three paged listings clamp `limit` to 1..100 (a negative, fractional or
non-numeric value lands inside that range rather than reaching SQLite) and
floor `offset` at 0. `/readiness` and `/:id/runs` answer `{ items, nextOffset }`:
`nextOffset` is the `offset` of the next page when this page came back full,
and `null` when it came back short. A full last page therefore costs one extra,
empty request. `GET /api/workflows` is still a bare array.

This is offset paging. Runs are ordered `created DESC, rowid DESC`, a total
order, so paging an unchanged table visits every run once. Under concurrent
inserts it is not stable: a new run shifts every later page down by one, so the
next page repeats the previous page's last run. Only a keyset cursor fixes that.
The natural key for this order is the pair `(created, rowid)`, but `flow_run`
has a TEXT primary key, so its `rowid` is implicit and `VACUUM` may renumber it,
which would silently invalidate a cursor a client holds; and `flow_run.id` is a
nanoid, not time-sortable. A cursor therefore needs its own stable column.

### How long run history is kept

Finished runs (database rows, effect records and the run-log file under
`workflow-logs/`) are kept **forever** unless the owner chooses a limit under
"Keep run history for" in Brief Settings (Forever, 1 year, 90 days, 30 days; the
setting is `workflow.run_history_keep`). Settings shows how many runs and how
much space the history takes, and says how many runs a limit would delete before
it is saved. With a limit set, a clean-up runs a couple of minutes after start,
then daily, and once when the setting is saved. It deletes in batches of 500
runs, letting the event loop go between them, and removes the runs' jobs and log
files with them.

A run is never deleted while it is queued, running or paused, has an unresolved
waitpoint or a pending or dispatching effect, is named by an open or approved
approval card (or a kept decision document), is still on Today's list of
failures to deal with, has a live parent or live child, is pointed to by a
planned task, has an effect whose cross-run identity is still unresolved (only
that run's recovery can resolve it), or belongs to a removed workflow (whose
history only a purge deletes). Approval history and the audit trail are not run history and are
not deleted. Today's time-saved and outcome figures cover the current week, so
the shortest limit (30 days) does not change them.

Separately, and whatever the setting, a finished job row keeps the key fields the
queue reads (run id, execution type, waitpoint) but drops its copy of the input
that started it (a webhook body, a manual run's input, sample data) after 7 days,
in batches of 500 rows.
A job whose run is still live keeps it, because recovery of a run parked by an
older version reads the original input.

### Request limits

Every write route under `/api/workflows` that reads a body reads it through one
bounded reader: the declared `content-length` is checked before anything is
read, the text is checked again after, and both answer **413** naming the limit.
A body that is not a JSON object answers 400. The public waitpoint resume route
has its own reader with the same two size checks, but it tolerates a body that
is not JSON (it resumes with `{}`); a body that IS JSON must be an object. Where a route accepts no body (`/publish`, `/run`, `/code-steps`), an
empty or whitespace-only body reads as `{}`.

| Route | Body cap | Other limits |
|---|---|---|
| `POST /api/workflows`, `PATCH /api/workflows/:id` | 262,144 bytes | `displayName` required on POST, trimmed, never empty or without a visible character (400), at most 512 characters (413). `metadata` a JSON object or null, at most 16,384 characters serialized (413), no `__proto__` / `constructor` / `prototype` key (400). `status` must be `ENABLED` or `DISABLED` (400). PATCH also takes `timeSavedPerRun`, a whole number of minutes from 0 to 1440 or null (400 otherwise): the minutes one successful run adds to Today's time saved, else an estimate from the steps |
| `POST /api/workflows/:id/versions`, `PATCH .../versions/:vid` | 4,000,000 bytes | `displayName` trimmed, never empty or without a visible character (400), at most 512 characters (413); a blank name the flow already stores (an install from before the rule) is saved as `Untitled workflow` instead of refused. `uiMeta` shape-checked (400). PATCH only: `connectionIds` / `agentIds` arrays of strings (400), at most 100 entries each and 256 characters an entry (413); the POST ignores both |
| `PATCH .../sample-data/:step`, `PATCH .../sample-input/:step` | 2,000,000 bytes | `:step` at most 120 characters (413) and not `__proto__` / `prototype` / `constructor` (400). One entry at most 262,144 characters serialized (413). The whole map at most 100 entries and 4,194,304 characters serialized, keys included (413); a write that shrinks an over-limit map is always allowed. A LOCKED version is refused (409) |
| `POST /api/workflows/:id/publish` | 262,144 bytes | Empty, `{}` or `{ versionId }` with a non-empty string (400 otherwise) |
| `POST /api/workflows/:id/code-steps` | 262,144 bytes | `enabled` must be a boolean (400) |
| `POST /api/workflows/:id/read-hosts` | 262,144 bytes | `hosts` must be an array of bare host names (400) |
| `POST /api/workflows/:id/run` | 1,000,000 bytes | `environment` must be `PRODUCTION` or `TESTING` (400). `triggeredBy` a string of at most 200 characters (400). `workItemId` must come alone (400) |
| `POST /api/workflows/connections` | 262,144 bytes | `externalId`, `displayName`, `type`, `pieceName` required; `value` an object; `value` must carry what its `type` needs (`access_token` for OAuth types, `username` + `password` for `BASIC_AUTH`, `secret_text` for `SECRET_TEXT`, the key the engine hands a piece) (400) |
| `PATCH /api/workflows/connections/:id` | 262,144 bytes | `status` must be `ACTIVE`, `MISSING` or `ERROR` (400). `displayName` a non-empty string, `value` an object that passes the same per-type check (400). The type cannot change. A rename leaves the stored ciphertext untouched |
| `POST /api/webhooks/waitpoints/:id` | 1,000,000 bytes | Rate limited: 60 a minute per waitpoint, 30 a minute for unknown ids, 600 a minute overall |

### Version ownership

Every `/api/workflows/:id/versions/:vid` route requires `:vid` to be a version
of `:id`. A wrong-parent, missing or unknown version returns 404 without
reading the version or touching either flow, and `POST /api/workflows/:id/publish`
returns 404 for an explicit `versionId` belonging to another flow. That publish
body must be empty, `{}`, or `{ versionId }` with a non-empty string; malformed
JSON and non-object bodies return 400 instead of falling back to the latest
draft. `flow.published_version_id` can only ever name a version of that flow.

The engine subprocess hits `/v1/*` on the same daemon (the SandboxApi). Those routes are documented in the `sandbox-api/routes/` files; users never call them.

## NL composer and `manage_workflow`

The primary agent has a `manage_workflow` tool registered (`src/actions/tools/manage-workflow.ts`). It exposes:

- `list`, `get`, `delete`, `enable`, `disable`, `publish` -- straight CRUD over flows.
- `run` -- resolve a flow by name or id and enqueue a `RUN_FLOW`.
- `create` -- create an empty draft (requires `empty: true` or reroutes to compose if `description` is set).
- `compose` -- sub-agent that builds a `FlowVersion` body from a plain-English description. Two modes:
  - **Tool loop (preferred)**: the planner LLM discovers the platform through tools -- `list_pieces` (compact index), `get_piece_details` / `get_tool_details` (input schemas + `outputSample`s on demand), `search_library` (installable community pieces) -- and finishes via `submit_flow` (validated against the engine-extracted piece schemas; errors fed back as the tool result, up to 4 submits) or `report_blocked` (structured failure carrying `suggestedInstalls` when a library piece would cover the request).
  - **One-shot fallback**: for text-only clients or models that don't call tools, the full piece catalog is inlined into one system prompt and parse/validation errors feed a retry loop (up to 4 attempts). Both modes share the same rule sections and worked examples in the system prompt.

Source: `src/actions/tools/manage-workflow.ts` and `src/actions/tools/workflow-composer.ts`. The composer's role profile lives in `roles/specialists/workflow-default.yaml`.

### Secrets are never written into a composed workflow

A key, token, password or private key typed into a step is stored in plain text in the workflow version and copied into every run's logs. The composer refuses such a plan (`src/actions/tools/secret-literals.ts`) and feeds back where it is and what to do: use a connection. The feedback never names the value. Detected: credential formats (vendor key prefixes, JWTs, private keys, `Bearer <token>`, a password inside a URL), and a long high-entropy value in a field named like a credential (`apiKey`, `token`, `password`, `Authorization`). A value that holds an expression (`{{ ... }}`) is a reference and is never flagged, nor is a documentation placeholder (`AKIAIOSFODNN7EXAMPLE`, `sk-your-key-...`, `xxxxxx`). The Webhook trigger's signing secret is a secret by design (it has no connection to move to, and the model never reads it back), so it is neither refused nor warned about. Where a step has no connection (a plain HTTP request), the model is told to leave the value empty for the person to fill in the editor. What is kept in composition history (`previous_response`, `previous_graph`, errors) and returned on failure has secret-shaped text, and the value of a field named like a credential, replaced with `[secret removed]`.

The assistant's draft edits (`manage_workflow` `update`) are held to the same rule: an edit that adds a secret is refused with the same feedback. A value the person already saved in the draft is theirs and does not block an edit.

Publishing (and locking) a workflow that already holds one, whether drawn by hand or composed earlier, still succeeds, because readiness is re-checked on every trigger and a refusal would stop workflows that run today. The response (the publish and lock routes, and `manage_workflow` `publish`) adds `warnings` naming the step and field, never the value. Saving a draft through the editor (`POST`/`PATCH .../versions`) is not checked: the warning comes at publish.

### Intent-preserving repair

Every repair prompt carries the same versioned job specification, the latest raw
candidate response, the last parseable graph and the current parse/validation
errors. This applies to one-shot repairs, inline JSON and `submit_flow` feedback,
including a first-turn tool response that falls back to one-shot composition.
Malformed text does not erase the last parseable graph. The specification is
authoritative over conflicting candidate data; repair instructions explicitly
preserve the requested trigger, output, destination and negative constraints.

Specification version 1 is `{ schemaVersion: 1, name, description, contract? }`. It
preserves the caller's wording rather than inferring structured constraints with
another model. For accepted suggestions, the description includes the accepted
expected outcome. The optional `contract` is the caller's explicit job contract:
every candidate is checked against it and its violations feed the same repair
loop (`docs/workflow-job-contract.md`). `manage_workflow publish` and `enable`
recheck the graph about to run against it and return the report, advisory like
the OS warnings. Neither check can prove fidelity to
arbitrary natural language; the regression tests exercise context transport with
synthetic providers, not live-model success rates.

Both production entry points use `composePersistedFlow`, which saves the
specification to `workflow_composition` before the first provider request and
checkpoints each candidate before another repair. Each write commits separately;
no database transaction spans an LLM call. Records retain full candidate text even
when the chat tool caps its returned `rawResponse`. The resulting flow metadata
contains `compositionRecordId`; chat also returns that ID on success or a normal
composition failure. The record is readable with `getWorkflowComposition(id)`.

Records have three states: `COMPOSING`, `VALIDATED` (structural checks passed, and
the job contract when one was stated), and `FAILED`. `VALIDATED` does not mean a draft was attached, published, or executed.
An interrupted attempt may remain `COMPOSING` with its last checkpoint after a
restart; this table is authoring provenance, not a queue, and never resumes work
or spends on its own. Suggestion retries continue to use their existing explicit
job contract. The new table is additive; older binaries can ignore it without
rewriting existing flows. Like draft graphs, these records contain user content
in the shared database and its backups.

## Visual editor (UI)

Lives in `ui/src/v2/rooms/workflows/`. Built on `@xyflow/react`.

Notable behaviors a contributor should know:

- The canvas is horizontal (root on the left, downstream to the right).
- Editor state is owned by `useWorkflowEditor.ts`; tree algebra (insert/delete/wire branches) is a pure module at `tree.ts` with its own test file.
- LOOP body and ROUTER branches render as indented sub-graphs on the canvas. The tree-aware auto-layout distributes router branches symmetrically around the parent.
- Inputs accept `{{step.field}}` templates and render them as chips inline.
- A file field (a piece property of type FILE) is a text field like any other: it takes an earlier step's stored file, such as `{{step_1.url}}` from Create file (a `/v1/step-files/<id>` path, readable only by runs of the same flow), or a link, which is fetched only when its host is on the flow's read list. The engine's file processor takes a string, so a reference to Create file's whole output object (`{{step_1}}`) resolves to no file and a required file field fails the run. It is never a JSON box unless the saved value is already an object.
- The HTTP and GraphQL steps' Headers and Query params are optional (`required: false` in the vendored piece, registered in `scripts/activepieces-expression-patch.ts`); a step with only a method and a URL is ready.
- The variable picker opens on input focus and lists predecessor outputs (drawn from `outputSample`). Drag-to-insert or click-to-insert; the chip is placed at the caret.
- A manual trigger's declared input fields (the names under its settings) are always listed in the picker as `{{trigger.<name>}}`. Starting a run by hand (editor Run, the list's Run, Brief's Run workflow) asks for a value per declared field of the version that will run (in the legacy views the published version, else the latest saved draft, never unsaved edits; in Brief the selected version) in a small form, with a JSON box as an advanced option, and sends the answers as the run's `payload`. A trigger that declares none keeps the single JSON prompt in Brief and sends no payload in the legacy views.
- Per-step sample input override is stored in `flow_version.sample_input`; a run-from-here (`stepNameToTest`) passes it to the engine as `sampleInputOverride`, which replaces that step's `settings.input` (`engine-flow-executor.ts`). Used by the "test this step" affordance.
- A step chosen for a blank placeholder is named after its action (reduced like card text: no invisible or bidi characters, one line, at most 120 characters), and keeps following its action while it still carries that name; a name the person typed is kept. Switching the trigger kind retitles a node still carrying the old kind's default title. A step added off screen is panned into view (never rescaled). The settings panel is placed again whenever it grows, so it stays inside the window. Under a Manual trigger the field box says that each field is asked for on Run (the value typed in the editor is not used).
- Accessibility: every canvas node is named "<title>, <kind>" (`nodeAccessibleName`), with ", not connected" for a disconnected step; a router's condition fields are named by branch and position; step titles and branch names are cleaned of bidi controls and invisible characters (`accessible-text.ts`) before they enter a name; the Trigger and Execution mode choices are radio groups that carry their own name; a required text field says "(required)" in its name. At phone width (Brief canvas, container under 650 px) the header and canvas scroll as one page, so a tall Flow permissions or Setup panel stays reachable; the step settings open as a bottom sheet fixed to the window whose last field scrolls clear of the chat button; the canvas is taller; nodes are kept at 0.7 zoom or more on the first fit, Arrange and the fit-view button (the person pans); and the zoom buttons stack at the left edge.
- Unsaved edits are never dropped silently. In the Brief editor a copy of them is kept in the browser tab (session storage, never shared storage, since a draft may hold secrets) shortly after each change, and a reload puts them back when the draft has not changed since (same editor revision); a save or a discard clears the copy. Credentials typed into a step (any settings key naming a secret, password, token, API key, Authorization header or the like, such as the webhook signing secret or HTTP auth) are never written into the copy: a restore takes them back from the saved draft, and says to enter again any typed since the last save (`edit-copy.ts`). A copy made from an older revision is dropped on opening, and the editor says it was not restored. If the session ends while edits are unsaved, the page stays on screen with a banner to reload and sign in again instead of the reconnect page; the reconnect page returns once nothing is unsaved. A failed save says why in words and keeps the "Unsaved changes" label: offline, timed out, session ended, or the workflow was deleted elsewhere (the editor then offers to discard and go back to All workflows, and cannot save). The legacy editor asks before the X button discards unsaved edits, as Escape does, and the browser asks before the tab is closed or reloaded.
- "Add next step" opens the node chooser at once. Choosing Loop, If or Router for a blank placeholder (no piece, action or inputs) turns that placeholder into the control-flow step in place, keeping its name, a display name the person typed, and what follows it; for a step that already has settings the control-flow step lands as a loose node instead, because swapping would drop them. In the legacy editor Enter or Space on a focused node does what a click does: an unconfigured step opens the chooser, any other step opens its settings, and while a run is overlaid it opens that step's run detail. So the whole path works from the keyboard; after a pick, or Escape on the chooser, focus returns to the step.
- "Test this step" tests what is on screen: unsaved edits are saved to the draft first (the run API tests the latest saved draft; a failed save stops the test before it runs), then the step runs and the editor waits for the run and shows the step's result next to the button: passed with what the step returned, or failed with the plain reason, or the readiness issues that refused the test. A passing run fills the step's sample output only when that cell is empty, with what the step returned (not the engine's step record); a pinned sample is never replaced.
- A workflow that is turned off can still be run by hand, as an explicit owner action. The Run control then reads "Run once anyway" (Brief) or "Run once" (legacy list), asks before sending, and the result says one run was started and the workflow is still off. Brief reads the workflow's status again when Run is pressed (it may have been turned off in another window) and sends nothing if that read fails. In chat, `manage_workflow` `run` on a published workflow that is off raises an approval card every time, whatever the Authority level, and its result says the workflow stays off. The server does not change the workflow's status; Pause and Kill, readiness and the CODE grant apply as for any run.
- Deleting a step (from the settings panel or the node menu) and removing a router branch ask first and name what the edit does: the steps removed with it (a loop body, a router's branches, a branch's chain) and the steps whose inputs read a removed step's result through `{{ }}`, which would be left pointing at nothing (a reference is what the engine's own expression parser finds, `workflowExpressionReferences`, not a text match). Step titles and branch names in the confirm and in the issue lines go through `forCard` with an 80-character cap and `"` turned into `'` (`cardName` in `readiness-text.ts`, the rule `flow-dependents.ts` uses), so a name cannot add a line to the confirm, reorder it or close its own quotes. Both are undoable until the next save; saving clears the undo history. The Brief draft page reads `GET .../versions/:versionId/readiness` after each save and lists the server's issues, with the step titles in place of internal ids, under "Not ready to turn on". A refused publish or new-draft request (4xx) shows the same issues instead of a generic message (a whole-workflow issue such as `NO_STEPS` or `VERSION` reads as its own sentence; a 5xx keeps the generic message, so internal error text is not shown), and a disabled Run states its reason next to the button.
- Right-click on a node opens delete + error-handling options. Right-click on the canvas opens add-piece. Background tap dismisses popovers.
- Connection picker auto-fills the first available connection for the piece's auth type.
- The editor's runs panel (`useFlowRuns.ts`) polls adaptively: every 2s while any run is QUEUED, RUNNING or PAUSED, every 8s otherwise, and not at all while the tab is hidden. The room-level list (`useWorkflowsData.ts`) polls every 8s.

### Routine requests tab

`RoutineRequestsPanel.tsx` is a fourth tab beside Flows, Connections and Library. It
lists the automation proposals awareness has saved and the drafts they turned into,
reading `/api/awareness/routines` (and `/api/goals` for the goal picker). The legacy
overlay (`ui/overlay.html`) reads `/api/awareness/compositions` instead.

Accepting a proposal (`POST /api/awareness/suggestions/:id/accept`) does not compose
inline. It saves the user-confirmed request as one row in `suggestion_composition_jobs`
and returns. `SuggestionComposer` (`src/awareness/suggestion-composer.ts`) then claims
the job under a lease token, calls `composePersistedFlow` with the same deps `manage_workflow`
uses, and commits the flow, its draft version and the job result in a single
transaction -- the LLM call itself never runs inside a transaction. An interrupted or
timed-out attempt keeps the saved request and requires an explicit retry, so a crash
never re-spends on its own.

The composed flow is created DISABLED with no published version, so accepting a
proposal registers no trigger and runs nothing; publishing and enabling stay explicit
user steps.

## Persistence and encryption

All workflow tables live in `~/.jarvis/jarvis.db` (the same SQLite file as the rest of Jarvis). Schema: `src/workflows/db/schema.ts`. Repos: `src/workflows/db/repos/`.

Connection secrets are encrypted at rest with AES-256-GCM. Wrapping format: `enc1a:<base64(iv | tag | ciphertext)>`, with the row's `(id, project_id, piece_name, external_id)` passed as GCM associated data so a stored value only authenticates against the row it was written for. The older unbound `enc1:` format is still read; convert it with `bun scripts/migrate-native-credentials.ts bind`. The key comes from `JARVIS_WORKFLOW_ENCRYPTION_KEY` (env), `JARVIS_WORKFLOW_ENCRYPTION_KEY_FILE` (an explicit file), or `<data dir>/workflow-encryption.key` (auto-generated, `chmod 0600`) -- the data dir being `JARVIS_SECRETS_DIR` or `JARVIS_HOME` when set and `~/.jarvis` otherwise, the same resolution `.secrets.key` uses. It sits at the data-dir ROOT so any backup of the data dir carries it and `jarvis export` includes it; it used to live under `cache/`, which is excluded from exports and documented as disposable. A key still found at the old path is read, and relocated once at daemon boot. Legacy plaintext rows are accepted transparently for backwards compat; set `JARVIS_REQUIRE_ENCRYPTED_CREDENTIALS=1` once conversion is done to refuse them.

If `app_connection` holds encrypted rows in either envelope and no key can be resolved, the daemon refuses to start rather than generating a fresh one: a new key cannot decrypt those rows, and writing with it would overwrite the last copy of the ciphertext. Restore the key file (or set the env var) and start again.

To rotate the key, run `scripts/rotate-encryption-key.ts`. It decrypts every row with the old key, re-encrypts with the new key, and atomically swaps the keychain. It refuses to run while the daemon is up (checks the daemon lock file).

Run state is checkpointed via zstd. When a flow pauses, the engine sends `uploadRunLog(<zstd-state>)`; on resume, `execution-state-loader.ts` decompresses and hands it back via the BEGIN operation as `RESUME` state. This is why a paused workflow survives a daemon restart cleanly.

## Build, cache, and sync

The whole runtime depends on a content-addressed cache chain. Understanding it is essential for debugging "why isn't my change picked up":

- **Engine bundle hash** mixes the synthesized package.json (esbuild deps), the `UPSTREAM_PIN_SHA`, and every file in `PATCHED_VENDOR_SOURCES` (see `src/workflows/runner/engine-runtime/build.ts`). Editing a patched vendor file flips the hash; a fresh bundle goes to `~/.jarvis/cache/engine/<new-hash>/`.
- **Piece bundle hash** mixes the piece's source tree hash with the engine bundle hash. Framework changes invalidate every piece automatically.
- **Catalog cache key** mixes the bundle hashes of every piece + `CATALOG_SCHEMA_VERSION`. Bump the constant in `piece-catalog.ts` if you change the projection format. Cache lives at `~/.jarvis/cache/piece-metadata.json`.

To re-sync with a newer upstream Activepieces release, edit `UPSTREAM_PIN_TAG` + `UPSTREAM_PIN_SHA` in `src/workflows/activepieces/upstream-pin.ts` and run `bun run scripts/sync-activepieces.ts`. The script pulls the new SHA, re-applies every entry in `PATCH_INSERTIONS`, and fails loudly if any anchor goes missing.

The CI guard `scripts/check-no-ee-imports.ts` runs on pre-commit and on every PR. It refuses any import or vendored path that touches Activepieces' `/ee/` (Enterprise License) tree.

### Engine subprocess lifecycle (who kills the engine)

The engine is **pooled across runs by design**, so an engine that is merely still running is working as intended. An engine with no owner is not. Four things keep that from happening (added for #491, where one survived its parent by 82 minutes and ignored SIGTERM):

- **The engine exits on SIGTERM.** Upstream registers a SIGTERM listener that flushes run progress and never exits, which silently removes the runtime's default terminate-on-signal. A shim prepended by the esbuild banner (`engine-lifecycle.ts`) registers first, lets that flush run, then restores the default disposition and re-raises the signal. The shim is part of the bundle hash, so changing it invalidates cached bundles.
- **The engine exits when its owner dies.** The same shim polls whether the pid that spawned it is still alive (signal 0 plus a `/proc` start-time comparison, because Bun caches `process.ppid` at first access and a reparenting check would never fire).
- **The owner reclaims what it spawned.** `spawn.ts` keeps a registry of live engines; `EngineRuntime.shutdown()` kills every engine it spawned, not just the parked one; a `bun test` run that ends with one still alive is reclaimed and **fails the run** via the guard in `src/test-preload.ts` (`JARVIS_ALLOW_LEAKED_ENGINES=1` to opt out while reproducing).
- **Known residue:** a CODE action's own `bun --eval` child inherits the engine's environment but is deliberately never matched by the reaper (it may be mid-step), so reaping its engine orphans it in turn. It holds no pool state and no socket, and `engine-reaper.ts` documents how to match it by ppid if they ever start accumulating.
- **The daemon reaps and prunes at startup.** `engine-reaper.ts` kills engines whose owner is provably gone -- matched by our marker env var, our uid and an argv naming their own bundle, never by process-name pattern -- and prunes `~/.jarvis/cache/engine` by count and age, never touching the bundle in use, a bundle a running engine is executing, or a shared read-only root. `bun run scripts/reap-engines.ts [--dry-run]` does the same by hand.

Knobs (env var wins over the `workflows` config section):

| Variable | Default | Meaning |
| --- | --- | --- |
| `JARVIS_ENGINE_SHUTDOWN_GRACE_MS` | derived: strictly inside the owner's SIGKILL deadline | How long the engine keeps flushing after SIGTERM before exiting. Derived from the owner's kill grace so the two cannot drift; setting it at or above that deadline is warned about. |
| `JARVIS_ENGINE_ORPHAN_POLL_MS` | 5000 | Orphan-watchdog interval inside the engine. 0 disables it. |
| `JARVIS_ENGINE_CACHE_MAX_BUNDLES` / `workflows.engineCacheMaxBundles` | 3 | Bundles kept in `~/.jarvis/cache/engine`. 0 disables the count cap. |
| `JARVIS_ENGINE_CACHE_MAX_AGE_DAYS` / `workflows.engineCacheMaxAgeDays` | 14 | Age past which an untouched bundle is deleted. 0 disables the age cap. |

## Testing

Three test layers, run from cheap to expensive:

1. **Unit + integration tests** -- the bulk. Cover repos, queue, tree algebra, composer parser, catalog projection, drift, etc. Run with `bun test src/workflows/`.
2. **Engine-extract tests against real pieces** -- gated. Set both `JARVIS_TEST_ENGINE_BUILD=1` and `JARVIS_TEST_ENGINE_EXTRACT_PIECE=1` to opt in (`src/workflows/pieces-library/engine-extract.test.ts`). They actually install a piece (e.g. Gmail) and run `EXTRACT_PIECE_METADATA` against it; useful in CI but pricey locally.
3. **End-to-end engine tests** -- gated by `JARVIS_TEST_ENGINE_BUILD=1`. Build the engine bundle, spawn it, run real flows from BEGIN to terminal status. Includes the RESUME-from-paused suite (`end-to-end-resume.test.ts`) and the Phase L plumbing smoke (`end-to-end-l.test.ts`).

The drift test (`runtime/test-fixtures-drift.test.ts`) compares the live engine-extracted catalog against a committed snapshot. If you change a piece's surface, regenerate the fixture and commit it.

## Common contributor tasks

| Task | Where to start | Cross-links |
|---|---|---|
| Add a new Jarvis piece | Drop a directory under `packages/pieces/jarvis/<name>/` | [`PIECE_VERIFICATION.md`](./PIECE_VERIFICATION.md) |
| Verify a piece works end-to-end | Walk the 8-stage checklist | [`PIECE_VERIFICATION.md`](./PIECE_VERIFICATION.md) |
| Add a community piece to the Verified tier | Edit `catalog-overrides.ts` -> `VERIFIED` | [`pieces-library/README.md`](../src/workflows/pieces-library/README.md) |
| Patch a vendored upstream file | Add an entry to `PATCH_INSERTIONS` in `scripts/sync-activepieces.ts` + register the file in `PATCHED_VENDOR_SOURCES` (so the bundle hash invalidates) | [`UPSTREAM.md`](../src/workflows/activepieces/UPSTREAM.md) |
| Upgrade Activepieces | Edit `UPSTREAM_PIN_*` constants, run `sync-activepieces.ts`, fix any drift the patch layer reports | [`UPSTREAM.md`](../src/workflows/activepieces/UPSTREAM.md) |
| Add a new `/v1/jarvis/*` service | Add a route file under `sandbox-api/routes/`, wire it into `server.ts`, wire the backend into `service-backends.ts` | (this file -- "Source tree map") |
| Bump the catalog projection | Bump `CATALOG_SCHEMA_VERSION` in `piece-catalog.ts` so existing caches invalidate | (this file -- "Build, cache, and sync") |
| Run the engine-extract test against a real piece | `JARVIS_TEST_ENGINE_BUILD=1 JARVIS_TEST_ENGINE_EXTRACT_PIECE=1 bun test src/workflows/pieces-library/engine-extract.test.ts` | (this file -- "Testing") |
| Add a new connection source for `jarvis:*` external ids | Implement a `JarvisConnectionSource`, register in `src/workflows/credentials/adapter.ts` | (this file -- "Source tree map") |
| Debug a stuck or weird run | Inspect `flow_run.status` + `waitpoint` rows (a run stuck PAUSED has an unresumed one), then `~/.jarvis/workflow-logs/<runId>.bin` for the engine's last execution state | (this file -- "Persistence and encryption") |

## Glossary

- **Piece** -- an npm package that ships actions and/or triggers. Examples: `@jarvispieces/piece-jarvis-ask`, `@activepieces/piece-gmail`.
- **Flow** -- a workflow as the user sees it. Has a name, a published state, and many versions.
- **Flow version** -- an immutable snapshot of a flow's tree. Triggers reference a specific version.
- **Flow run** -- one execution of a flow version. Has a status (QUEUED / RUNNING / SUCCEEDED / FAILED / PAUSED / TIMEOUT / INTERNAL_ERROR / QUOTA_EXCEEDED / STOPPED / MEMORY_LIMIT_EXCEEDED / SCHEDULE_FAILURE) and a checkpointed execution state. See "Run status lifecycle".
- **Connection** -- a stored credential bound to a piece's auth shape. Encrypted at rest.
- **Engine** -- the vendored Activepieces flow executor, built as a CJS bundle and spawned as a child Bun process.
- **Engine subprocess** -- one instance of the engine, running with a unique sandbox id and engine token. Held in a single-slot warm pool with a 5min idle TTL, reused only for the same project and flow.
- **`outputSample`** -- a literal sample object an action declares to describe its return shape. The variable picker reads from this; the LLM composer reads from this. Required on every action.
- **`PATCHED_VENDOR_SOURCES`** -- the explicit list of vendored upstream files we patch in this fork. Editing any of them must flip the engine bundle hash.
- **`CATALOG_SCHEMA_VERSION`** -- a string mixed into the piece-metadata cache key. Bump it whenever you change the catalog projection format.
- **`SANDBOX_PROCESS`** -- the engine execution mode we use. Child-process IPC, no `isolated-vm`.
