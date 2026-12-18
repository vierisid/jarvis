import { dismissHumanInput, getHumanInput, humanInputHistory, humanInputHistoryCursor, humanInputQueue, resolveHumanInput } from '../runtime/human-input';
import { HUMAN_INPUT_LIST_DEFAULT, HUMAN_INPUT_LIST_MAX, HUMAN_INPUT_MAX_BODY_BYTES } from '../runtime/human-input-contract';
import { readBoundedText } from '../../util/bounded-body.ts';
import type { WorkflowContext } from '../../brief/workflow-context';
import { editorVersion, versionAsShown } from './editor-version';
import { boundedRunSteps } from './run-view';
import { FLOW_DISPLAY_NAME_MAX_CHARS, isBlankWorkflowName, UNTITLED_WORKFLOW_NAME } from '../display-name';
import { restoreShownSample, runAsShown, runScrubber, scrubValue } from '../runtime/step-credentials';
import type { FlowRun } from '../db/repos/flow-run';
import type { FlowTriggerNode } from '../db/repos/flow-version';
import type { BriefCapabilities } from '../../brief/capabilities';
import { requireWorkflowContext } from '../../brief/workflow-context-routes';
import { WorkflowInspectionError } from '../../brief/inspection-values';
import { secretLiteralWarnings } from '../../actions/tools/secret-literals.ts';
/**
 * HTTP routes for the workflow runtime.
 *
 * Mounted under `/api/workflows/*` and `/api/webhooks/:flowId`. The previous
 * in-house engine that owned these paths was deleted in the Phase 6 cutover.
 *
 * Route map shape matches the rest of the daemon (`Record<string, { GET?, POST?, ... }>`)
 * so it can be spread into `createApiRoutes()` without touching its internals.
 *
 * Notes on what these routes do NOT do:
 *   - No handler-side authn/authz: Jarvis is single-tenant, the dashboard is
 *     CORS-bound to localhost, and the existing daemon routes have the same
 *     posture. Adding auth here would diverge from the rest.
 *     The one exception to "CORS-bound to localhost" is
 *     `POST /api/webhooks/waitpoints/:id`: `/api/webhooks/*` is a public-route
 *     exemption in the global gate and is meant to be reachable from the
 *     internet, so that handler carries its own ingress budgets and body cap
 *     (see the block comment above it) instead of relying on the posture
 *     above.
 *   - The `run` endpoint enqueues a job; it does not block on the engine.
 *     Engine spawning is a worker-side concern (Phase 2 follow-up).
 *
 * Each handler operates on the workflow DB initialized via `initWorkflowDb()`.
 * If the DB is not initialized, route handlers throw at first DB call; the
 * framework's catch-all returns 500. The daemon bootstrap must call
 * `initWorkflowDb(...)` before routes serve traffic.
 */

import { getRunHistoryKeep, isRunHistoryKeep, countRunsToPrune, pruneRunHistory, runHistorySummary, RUN_HISTORY_KEEP_VALUES, setRunHistoryKeep } from "../db/repos/run-retention";
import { DEFAULT_IDS, getWorkflowDb } from '../db';
import { NOT_ONE_LINE } from '../../vault/commitment-text.ts';
import { getRunRecovery, listRunRecoveries, decideRunRecovery, RecoveryError } from '../runtime/recovery';
import { OnboardingResolutionError, resolveOnboardingOutcome, runOnboardingOutcomes } from '../runtime/onboarding-service';
import { runFailure } from '../runtime/run-failure';
import { publicRun } from '../runtime/run-public';
import { continuedFailures } from '../runtime/continued-failures';
import { dismissFailures, listOpenFailures } from '../runtime/open-failures';
import type { AuthorityEngine } from '../../authority/engine';
import {
  createFlow,
  flowCodeStepsEnabled,
  getFlow,
  getFlowInProject,
  listFlows,
  parseFlowMetadata,
  setFlowCodeStepsEnabled,
  updateFlowMetadata,
  updateFlowTimeSavedPerRun,
  updateFlowStatus,
  type FlowStatus,
} from "../db/repos/flow";
import {
  createDraftVersion,
  discardDraftVersion,
  getFlowVersion,
  getCurrentVersion,
  getLatestDraft,
  listVersions,
  lockVersion,
  replaceSampleData,
  setSampleDataEntry,
  setSampleInputEntry,
  updateDraftVersion,
  type UpdateDraftVersionInput,
} from "../db/repos/flow-version";
import { publishFlowVersion } from "../db/repos/flow-publication";
import { assertVersionReady, versionReadiness, WorkflowReadinessError } from '../db/repos/flow-readiness';
import { assertCodeStepsAllowed, CodeStepsRefusedError } from "../db/repos/flow-code-steps";
import { getFlowReadHosts, setFlowReadHosts } from "../db/repos/flow-read-hosts";
import { normalizeReadHosts, readHostsOfRow } from "../db/read-hosts";
import { LOCAL_ADDRESS_REFUSAL, localHostRefusal } from "../runtime/http-approval";
import type { EgressPolicy } from "../runtime/http-egress";
import { FlowVersionRequestError, withOwnedFlowVersion } from "../db/repos/flow-version-ownership";
import { refuseDraftGraph } from "./draft-graph";
import {
  cloneFlowVersionUiMeta,
  getFlowVersionUiMeta,
  uiMetaRefusal,
  upsertFlowVersionUiMeta,
  type FlowVersionUiMeta,
} from "../db/repos/flow-version-ui-meta";
import {
  createFlowRun,
  getFlowRun,
  getFlowRunInProject,
  listRuns,
  listRecentRunSummaries,
  type FlowRunStatus,
  type RunEnvironment,
} from "../db/repos/flow-run";
import { countQueued, countQueuedOwnerRuns, enqueue } from "../db/repos/job-queue";
import { listChildRuns } from "../db/repos/child-run";
import { cancelFlowRun } from "../db/repos/run-cancellation";
import { startWorkItemRun } from "../../goals/workflow-bridge";
import { WorkItemError } from "../../goals/work-items";
import {
  getWaitpoint,
  listWaitpointsByFlowRun,
} from "../db/repos/waitpoint";
import { fireForRun, pageFlowFires } from "../db/repos/trigger-fire";
import { stopRunsOfRevokedCodeSteps, stopRunsOfTurnedOffFlow, stopTurnedOffRun, turnedOffReason } from "../db/repos/flow-turn-off";
import { deleteWorkflow } from "../db/repos/flow-deletion";
import { connectionDependents, dependentsSentence, enabledWorkflowsUsingPiece, missingDependency, removedPieceReason, uninstallSentence, workflowsCalling } from "../db/repos/flow-dependents";
import { workflowReadinessServices } from "../db/repos/readiness-services";
import { claimContinuation } from "../runtime/continuation";
import { flowBindingBlock } from "../runtime/binding-refusals";
import { plainPieceName } from "../pieces-library/plain-piece-name";
import { emergencyHold, KILLED_REASON, manualStartRefusal } from "../runtime/emergency-hold";
import {
  deleteConnectionInProject,
  connectionExists,
  getConnectionInProject,
  listConnections,
  updateConnectionById,
  upsertConnection,
  type AppConnectionStatus,
  type AppConnectionType,
} from "../db/repos/app-connection";
import type { CredentialResolver } from "../credentials/adapter";
import { enabledWorkflowsUsingConnection, rotationSentence, type ConnectionDependent } from "../db/repos/connection-dependents";
import { refuseConnectionFields } from "./connection-input";
import { pastedOAuth2Status, stampOAuth2Claim } from "../credentials/pasted-oauth2";
import { MAX_QUEUED_WEBHOOK_RUNS, type TriggerManager } from "../runner/triggers/manager";
import { KeyedRateLimiter } from "../runner/triggers/rate-limiter";
import { userPieces, type PieceLookup } from "../runtime/piece-catalog";
import { canContinuePastStep, canRetryStep, isCommunityAction, isCommunityPiece } from "../runtime/step-admission";
import { resolveGovernedPieceAction } from "../runtime/piece-effects";
import { CATALOG, excludedReason, findCatalogEntry, sharedBuildCatalog, withdrawnPiece } from "../pieces-library/catalog";
import { piecesManagedByHost } from "../pieces-library/shared";
import { estimateMinutesPerRun, MAX_TIME_SAVED_PER_RUN } from "../time-saved-estimate";
import { withScheduleZoneDefault } from "../runner/triggers/schedule-zone";
import {
  installPiece,
  withLibraryLock,
  readManifest,
  uninstallPiece,
  type InstalledPiece,
} from "../pieces-library/installer";
import {
  flowOsWarnings,
  osCheckContextFor,
  type ExecutionTarget,
} from "../../util/execution-environment";

/** A dismissal carries only the request generation it acknowledges. */
const HUMAN_INPUT_DISMISS_MAX_BODY_BYTES = 1000;

type RequestWithParams<P extends Record<string, string> = Record<string, string>> = Request & {
  params: P;
};

/** A request that may carry route params -- the daemon's Bun.serve attaches `params` for parameterized paths. */
type RouteRequest = Request & { params?: Record<string, string> };
type RouteHandler = (req: RouteRequest) => Promise<Response> | Response;

interface RouteMethods {
  GET?: RouteHandler;
  POST?: RouteHandler;
  PATCH?: RouteHandler;
  DELETE?: RouteHandler;
}

export type WorkflowRouteMap = Record<string, RouteMethods>;

/**
 * Per-step sample-data entry size cap, in bytes of serialized JSON. 256KB.
 * Big enough for typical fixtures (Gmail message, Notion page block).
 *
 * The second half of this comment used to read "and small enough that 100
 * entries still fit under SQLite's default 1MB TEXT limit". Both halves of that
 * were wrong and it is corrected rather than left, because #609 nearly derived
 * a request-body cap from it: `SQLITE_MAX_LENGTH` defaults to 1e9 and not 1MB,
 * and 100 x 256KB is 25.6MB either way. The cap is a PER-ENTRY bound on what
 * one fixture may cost. The map's TOTAL is bounded separately, by
 * `SAMPLE_DATA_MAP_MAX_BYTES` and `SAMPLE_DATA_MAP_MAX_ENTRIES` in
 * `db/repos/flow-version.ts` (#635) -- in the repo rather than here, because
 * that is where the read-modify-write they guard is atomic.
 *
 * KEEP IN SYNC with `SAMPLE_DATA_AUTO_CAPTURE_MAX_BYTES` in
 * `db/repos/flow-version.ts`, which is an independent copy of this number for
 * the auto-capture writer. Nothing enforces the equality, and
 * `SAMPLE_DATA_MAP_MAX_BYTES` states a hard 16x relationship to it.
 *
 * Despite the name this counts UTF-16 code units, not bytes: the check is
 * `JSON.stringify(output).length`. Left as it is because it is the unit the
 * refusal reports, and `SAMPLE_DATA_MAX_BODY_BYTES` below is derived from it
 * with that in mind.
 */
const SAMPLE_DATA_ENTRY_MAX_BYTES = 256 * 1024;

/**
 * Longest `stepName` the two sample routes will accept (#635).
 *
 * `stepName` arrives in the URL PATH and becomes a KEY in the version's
 * sample-data map, and nothing checked it: not its length, and not against the
 * graph. So the map's keys were an unbounded resource that no body cap can
 * reach -- a multi-kilobyte key rides in on a request with a two-byte body, and
 * 100 keys of 40 KB each is 4 MB of pure key text within every other cap here.
 *
 * 120 is the number `runtime/effect-boundary.ts` already uses for exactly this
 * value: an engine-supplied step name that is not validated on that path, cut
 * before it reaches a durable audit row. A node name that is LEGITIMATE has to
 * match `/^[a-zA-Z_][a-zA-Z0-9_]*$/` for the flow to be runnable at all, so
 * real names are `step_1` and `send_email`.
 *
 * LENGTH ONLY, and not that identifier pattern, which was the other half of the
 * suggestion. Readiness is the one authority on whether a node name is legal,
 * and it reports a bad one as an issue rather than refusing the save -- so a
 * draft can hold a name this route would reject. Sample data is edited exactly
 * then, mid-rename, and refusing the write here would make this route a second
 * and stricter name validator than the one that decides runnability. The
 * resource problem is key SIZE; that is what this bounds.
 *
 * 413 and not 414 (URI Too Long), which is the literal match for an over-long
 * path segment: every other size refusal in this file answers 413
 * (`FLOW_DISPLAY_NAME_MAX_CHARS`, `metadataRejection`, `readWriteBody`), and
 * consistency inside one file is worth more here than the more precise code.
 */
const SAMPLE_DATA_STEP_NAME_MAX_CHARS = 120;

/**
 * Ingress budgets for `POST /api/webhooks/waitpoints/:id`, the one route in
 * this file that is deliberately internet-exposed (`/api/webhooks/*` is a
 * public-route exemption in the global gate). They mirror the sibling
 * trigger ingress in `runner/triggers/webhook.ts` on purpose: same window,
 * same numbers, same `KeyedRateLimiter`, so there is one set of ingress
 * budgets to reason about rather than two that drift apart.
 *
 * - PER_ID: one waitpoint's retry storm cannot crowd out other resumes.
 * - GLOBAL: a flood across many *valid* ids still cannot fill the queue.
 * - UNKNOWN_ID: the enumeration budget. Charged only when the id does not
 *   resolve, and deliberately separate from GLOBAL so a probe flood cannot
 *   lock out legitimate resumers -- the same split webhook.ts makes between
 *   its per-flow budget and its bad-signature budget.
 */
export const WAITPOINT_RESUME_PER_ID_PER_MINUTE = 60;
export const WAITPOINT_RESUME_GLOBAL_PER_MINUTE = 600;
export const WAITPOINT_RESUME_UNKNOWN_ID_PER_MINUTE = 30;
/**
 * Body cap for the resume payload. The body becomes the paused step's
 * resume input and is round-tripped through the job queue as JSON, so it is
 * the real per-request cost. Matches `WEBHOOK_MAX_BODY_BYTES`.
 */
export const WAITPOINT_RESUME_MAX_BODY_BYTES = 1_000_000;

/**
 * Ceiling on `POST /:id/run`'s `triggeredBy` label (#649). Every writer in the
 * codebase sets a short tag (`dashboard`, `editor:run`, `trigger:<kind>`); the
 * longest, `work_item:<id>:decision:<id>`, is well under 100. The column has no
 * limit of its own and the value is read back to the model, so the API is
 * where it gets one.
 */
export const RUN_TRIGGERED_BY_MAX_CHARS = 200;

/**
 * Most runs the owner may have waiting to start in a project before
 * `POST /:id/run` refuses another (429, Retry-After). Counts only runs the
 * owner started (`countQueuedOwnerRuns`), never trigger runs: webhook ingress
 * is refused at its own cap, and a sender filling the queue must not lock the
 * owner out of running a workflow by hand.
 */
export const MAX_QUEUED_MANUAL_RUNS = 500;

/**
 * The Authority category a verified (or governed core) piece's action is
 * judged as, for the editor's step badge (#955 option B). With no input the
 * category is the table's worst case; `gatedByInput` says the step's own
 * settings (an HTTP request's method) can narrow it. Nothing for an
 * ungoverned action, which carries `notApprovalGated` instead.
 */
function gatedCategoryOf(pieceName: string, actionName: string): { gatedCategory?: string; gatedByInput?: true } {
  if (isCommunityAction(pieceName, actionName)) return {};
  const resolved = resolveGovernedPieceAction(pieceName, actionName);
  if (!resolved) return {};
  return { gatedCategory: resolved.category, ...(resolved.byInput ? { gatedByInput: true as const } : {}) };
}

function isRunEnvironment(value: unknown): value is RunEnvironment {
  return value === "PRODUCTION" || value === "TESTING";
}

const ok = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const err = (message: string, status = 400): Response =>
  ok({ error: message }, status);

/**
 * Ceiling on a flow's `metadata` document, in characters of serialized JSON
 * (#598).
 *
 * The column used to be a verbatim caller-controlled document of unbounded
 * size: both writers below cast the request body and passed `body.metadata`
 * straight through to `JSON.stringify`, with no type check, no key whitelist and
 * no size limit. `actions/tools/manage-workflow.ts` then read it back with a raw
 * `JSON.parse` and put it in chat tool output, which is what #598 was filed
 * about.
 *
 * 16 KB is a STORAGE bound, not a schema: it is ~85x the largest writer in the
 * repo (`awareness/suggestion-composer.ts`, four ids at ~190 characters) and no
 * shipped caller writes the field at all -- the dashboard POSTs
 * `{ displayName }`, PATCHes `{ status }`, and keeps its editor state in
 * `flow_version_ui_meta` behind its own routes. So this cannot break a client
 * that exists; what it stops is an unbounded column.
 *
 * It is deliberately NOT the only control. Rows written before it are left
 * exactly as they are -- there is no migration and no rewrite, and they are
 * still served here in full -- so what keeps a legacy oversized row out of the
 * prompt is the much tighter per-flow cap in `summarizeFlow`, which no consumer
 * outside the chat tool goes through.
 */
const FLOW_METADATA_MAX_CHARS = 16_384;

/**
 * Ceiling on a FLOW-LEVEL write request body, checked BEFORE it is parsed.
 *
 * Scope, stated because the name does not carry it: this fronts
 * `POST /api/workflows`, `PATCH /api/workflows/:id`, and the two flow-level
 * switches whose bodies are a single field, `/publish` (`{ versionId }`) and
 * `/code-steps` (`{ enabled }`) (#649). The connections routes borrow it too;
 * see there. The two version routes carry the bigger body -- the whole step
 * graph plus `uiMeta` -- and have their own, larger ceiling (`VERSION_WRITE_MAX_BODY_BYTES`), rather than being
 * squeezed through a limit sized for `{ displayName, metadata }`: a cap that is
 * generous for a flow row is a guess for a step graph, and breaking a large
 * flow's save in the visual editor would be a worse outcome than the exposure
 * it prevents.
 *
 * The metadata cap below can only run after `req.json()` has already
 * materialized the caller's object graph, and it then allocates a second
 * full-size string to measure it. That is the wrong side of an unguarded parse:
 * the daemon is one process serving this API, the dashboard and the agent
 * runtime, so an OOM here is a full-availability event. This is the same guard
 * `WAITPOINT_RESUME_MAX_BODY_BYTES` applies two routes up, for the same reason
 * and in the same shape.
 *
 * 256 KB is enormous for these two routes -- the largest legitimate body is
 * `{ displayName }` plus at most `FLOW_METADATA_MAX_CHARS` of metadata -- and it
 * is deliberately well above the metadata cap so an oversized `metadata` is
 * still refused by the specific, informative check rather than by this one.
 */
const FLOW_WRITE_MAX_BODY_BYTES = 262_144;

/**
 * Ceiling on a VERSION write request body -- `POST /api/workflows/:id/versions`
 * and `PATCH /api/workflows/:id/versions/:versionId` (#609).
 *
 * #598 capped the two flow-level routes and left these two on purpose, because
 * they carry the whole step graph and a flow-row-sized limit would be a guess
 * that could break a large flow's save. So this one is MEASURED, against each
 * construction the product can legitimately produce, and it is a PARSE-COST
 * bound: not a storage ceiling, because there is no 1 MB SQLite TEXT limit to
 * derive one from (see the note on `SAMPLE_DATA_ENTRY_MAX_BYTES`).
 *
 * WHAT RIDES IN THE BODY: `displayName` (already bounded at 512 by
 * `validDisplayName`, on both routes), `trigger` (the step graph), `uiMeta`, and
 * -- because the body is a cast rather than a schema -- whatever else
 * `updateDraftVersion` accepts, including `backupFiles`, a filename ->
 * file-CONTENT map that no shipped caller writes and that nothing else bounds.
 * `sample_data` does NOT: it has its own routes, its own per-entry cap, its own
 * body cap and its own map caps (#635).
 *
 * WHAT BOUNDS A LEGITIMATE GRAPH: 100 nodes. `runtime/workflow-readiness.ts`
 * raises a `LIMIT` issue past it and `assertVersionReady` gates publish, enable
 * and run on readiness -- so a graph above 100 nodes can be SAVED but can never
 * run, which makes 100 the ceiling on a legitimately runnable flow.
 *
 * WHAT DOES NOT: `uiMeta.orphans`. They are full `FlowStepNode`s that are not in
 * the `trigger` graph, so the 100-node walk never sees them, and the editor
 * sends each one with its whole `nextAction` subtree. Detaching a 99-node chain
 * on the canvas therefore produces a body of about TWICE the graph. That is the
 * term that decides this number, and the one an earlier draft of this comment
 * got wrong by attributing the doubling to `positions` (~40 characters a node,
 * which is negligible).
 *
 * MEASURED, as a whole request body including `uiMeta`:
 *
 *   100 PIECE nodes, composer-sized settings            45 KB
 *   100 PIECE nodes, 1 KB of input each                138 KB
 *   100 PIECE nodes, 4 KB of input each                435 KB
 *   100 PIECE nodes, 4 KB each + a full orphan twin    868 KB
 *   100 CODE nodes, 4 KB of source each                441 KB
 *   100 CODE nodes, 10 KB of source each              1.06 MB
 *   100 CODE nodes, 10 KB each + a full orphan twin   2.12 MB
 *   100 CODE nodes, 20 KB each + a full orphan twin   4.17 MB
 *
 * The measured POPULATION is one flow: 600 characters over 3 nodes, 200 a node,
 * with `flow_version_ui_meta` empty. n=1, so that is an anchor and the table
 * above is what the cap is actually sized against.
 *
 * WHY 4 MB AND NOT 1. A megabyte refuses the fifth row -- 100 code steps with
 * 10 KB of source each, which is ordinary hand-written JavaScript and not an
 * abuse -- and leaves the fourth row 13% of margin. `sourceCode` is
 * `{ packageJson, code }` stored inside the graph JSON and nothing caps it
 * anywhere (readiness only checks both are strings), so a code-bearing flow is
 * the realistic large case and a megabyte sits inside it. 4 MB clears the worst
 * realistic construction (row seven) by about 2x and refuses only row eight,
 * which is past anything authored in a browser editor.
 *
 * WHY A BIGGER NUMBER IS STILL A BOUND. What this guard exists to stop is an
 * UNBOUNDED body materializing a caller's object graph in the one process that
 * serves this API, the dashboard and the agent runtime. Measured on this
 * runtime, `JSON.parse` costs 0.6 ms at 1 MB, 2.5 ms at 4 MB and 5.1 ms at
 * 8 MB -- linear, and nothing like the cost of no limit at all. So the choice
 * between 1 MB and 4 MB does not trade availability for anything; it only
 * decides which legitimate flows are refused.
 *
 * NOT the same number as `WAITPOINT_RESUME_MAX_BODY_BYTES` (1 MB), and that is
 * deliberate rather than drift. The file's "one set of ingress budgets" argument
 * is for budgets that answer the same question, and these do not: a resume
 * payload is one step's input, while this is a whole step graph plus its editor
 * layout. Reusing the waitpoint's figure here would have been exactly the guess
 * #598 refused to make.
 *
 * ROWS ALREADY OVER IT are untouched -- no migration, and they are still served
 * in full, with the read-side caps in `actions/tools/manage-workflow.ts` keeping
 * an oversized one out of the prompt. But say the write half plainly: the editor
 * loads a draft and PATCHes it straight back, so a pre-existing draft above this
 * cap is readable and no longer SAVEABLE, and its author's only way out is to
 * shrink the graph. That is the failure mode #598 was worried about, which is
 * why the number is measured against the table above rather than chosen.
 */
export const VERSION_WRITE_MAX_BODY_BYTES = 4_000_000;

/**
 * Ceiling on the NUMBER of entries in a version's `connectionIds` or `agentIds`
 * (#653).
 *
 * #632 made both arrays of strings; nothing bounded their size. About 1,000,000
 * single-character ids (999,995, measured) fit inside
 * `VERSION_WRITE_MAX_BODY_BYTES`, and the column they land in is `JSON.parse`d
 * by `rowToFlowVersion` on EVERY version read -- 50 rows per `listVersions`,
 * and once more per run, since `flow-version-adapter.ts` hands both lists to
 * the engine. Measured on this runtime, parsing that column costs ~19 ms, so a
 * listing of 50 such rows held the event loop for close to a second. Same
 * shape #635 fixed for `sample_data`, one column over: a per-element check
 * with no cap on the aggregate.
 *
 * 100 is the ceiling on the LEGITIMATE population, by the argument
 * `SAMPLE_DATA_MAP_MAX_ENTRIES` makes: each id names a connection or an agent a
 * step uses, a piece step authenticates with one connection, and a graph above
 * 100 nodes can be saved but never run (`runtime/workflow-readiness.ts` raises
 * `LIMIT` past it and `assertVersionReady` gates publish, enable and run). The
 * measured population is a single install with one version holding `[]` in
 * both: no shipped client sends either field (`useWorkflowEditor.ts` sends
 * `displayName`, `trigger` and `uiMeta`), so this refuses nothing a shipped
 * caller does.
 */
export const FLOW_VERSION_REF_IDS_MAX_ENTRIES = 100;

/**
 * Ceiling on the length of ONE entry in either list (#653). The count alone
 * would still let 100 entries of 40 KB each through.
 *
 * What an entry names is an id: a row id is a 21-character `apId()`, and the
 * longest role id under `roles/` (21 files, specialists included) is 20. A
 * connection's `externalId` is the one free-text case -- the connections POST
 * takes what its author types -- so this leaves room for a hand-typed one at
 * roughly twelve times the longest generated id, rather than sizing to the
 * generated ones exactly.
 *
 * WHAT IT BOUNDS, measured: at both caps a column is 25,901 characters and
 * parses in 0.022 ms, so 50 rows cost about 1.1 ms against ~950 ms before.
 */
export const FLOW_VERSION_REF_ID_MAX_CHARS = 256;

/**
 * Ceiling on a SAMPLE-DATA write body -- `PATCH .../sample-data/:stepName` and
 * `PATCH .../sample-input/:stepName` (#635).
 *
 * Both routes used to `req.json()` an unbounded body and only THEN apply
 * `SAMPLE_DATA_ENTRY_MAX_BYTES`, which is the "the cap can only run once the
 * caller's object graph is already materialized" problem `readWriteBody` exists
 * to avoid. #609 left them out because its subject was the two VERSION routes
 * and said a sample-data body deserves its own measurement rather than an
 * inherited number. This is that measurement.
 *
 * WHY NOT `FLOW_WRITE_MAX_BODY_BYTES` (262,144), which is the tempting reuse:
 * an existing test forbids it. `routes.test.ts`'s "PATCH rejects an output that
 * exceeds the per-entry size cap" sends a ~307 KB body and asserts 413 with the
 * route's OWN message, `/exceeds .* bytes/`. Any body cap at or below ~307,250
 * would answer that request with `readWriteBody`'s "too large" instead, so the
 * caller would be told its request was too big rather than that its FIXTURE
 * was -- which is the more useful of the two sentences and the one the test
 * pins. So this cap must sit above the per-entry cap by a real margin, not
 * beside it.
 *
 * DERIVED from the per-entry cap, since that is what decides whether a body is
 * legitimate; this one only decides parse cost. A legal payload is 262,144 code
 * units of `JSON.stringify(output)`. Three factors separate that from the
 * request body, measured on this runtime at the per-entry ceiling:
 *
 *   fixture                              serialized   compact body   pretty(2)
 *   Gmail message (few big strings)          260,249        260,260     260,609
 *   Notion blocks (many small objects)       260,377        260,388     468,324
 *   log dump (one big string)                263,124        263,135     263,155
 *
 *   - envelope: `{"output":` + `}` is +11 characters. Negligible.
 *   - PRETTY-PRINTING: up to 1.80x, on the many-small-objects shape. A script
 *     or `curl` caller pretty-prints; the editor sends compact.
 *   - MULTIBYTE: `readWriteBody`'s first check compares `content-length`, which
 *     is UTF-8 BYTES, against this number, while its second compares
 *     `text.length`, which is UTF-16 code units. A maximal BMP CJK payload
 *     measures 262,139 code units and 786,406 bytes: 3.00x. A cap that does not
 *     clear 3x the code-unit size refuses a legal CJK fixture at the declared-
 *     size check, before a byte is read.
 *
 * 262,144 x 1.80 x 3.00 = 1,415,577. Rounded up: 2,000,000, a 41% margin. That
 * product is itself an over-estimate -- ASCII structure and CJK content cannot
 * both be maximised in one document -- so it errs safe.
 *
 * WHAT IT STILL REFUSES, stated because the honest claim is narrower than "no
 * legal payload is refused". Pretty-printing is NOT bounded by 1.80x in
 * general: indentation grows with nesting depth and sample data has no nesting
 * cap of its own (the depth-64 bound in `runtime/workflow-readiness.ts` is on a
 * step graph's inputs, not on a fixture). A legal payload nested ~30 deep and
 * pretty-printed, or one escaped `\uXXXX` character by character (measured at
 * exactly 6.00x) and then pretty-printed, exceeds this. So the guarantee is:
 * no body a shipped client produces is refused, and no plausibly hand-written
 * one either. A body that needs 8x its payload in whitespace and escapes is
 * padding, and it is told the limit.
 *
 * PARSE COST on this runtime, so "a bigger number is still a bound" is shown
 * rather than asserted: 259 KB 0.07 ms, 518 KB 0.48 ms, 1 MB 0.95 ms,
 * 2 MB 1.88 ms, 4 MB 4.00 ms, 16.5 MB 17.50 ms. Linear, ~1.9 ms at the cap,
 * against no bound at all before this.
 *
 * NOT the version routes' 4,000,000, and the difference is the point: that one
 * is sized against a 100-node step graph plus its `uiMeta` orphan twins, and
 * this one against a single fixture with a 256 KB payload ceiling. Reusing it
 * would have been the guess #598 refused to make.
 */
const SAMPLE_DATA_MAX_BODY_BYTES = 2_000_000;

/**
 * Read and parse a write body, refusing an oversized one before it costs
 * anything to hold.
 *
 * Declared size first, so nothing is read off the socket for an obviously
 * oversized request; then the actual text, because a chunked body declares no
 * `content-length`. String length is compared against a BYTE cap on purpose:
 * a string's UTF-8 encoding is never shorter than its UTF-16 code-unit count,
 * so this never rejects a body that is within the byte cap, and an
 * all-multibyte body is bounded within a small factor above it. Copied from the
 * waitpoint ingress, including that reasoning.
 *
 * `maxBytes` is a parameter rather than a constant so the flow routes and the
 * version routes share one reader: the version body is four times the size and
 * answering "which guard fired" should not depend on which of two near-identical
 * readers a route happened to call. The refusal NAMES the limit, because the
 * likeliest legitimate way to hit it is a large CODE step and a bare "too large"
 * gives the author nothing to act on.
 *
 * `allowEmpty` is for the routes where an absent body IS the contract:
 * `/publish` with no body locks the latest draft, and `/run` with none is a
 * plain production run (#649). An empty or whitespace-only body then reads as
 * `{}` instead of "body must be valid JSON". It is decided on the TEXT, after
 * both size checks, not on `req.body === null` or `content-length`: an empty
 * chunked body has a non-null stream and no length, and the routes this
 * replaced already accepted whitespace. Off by default, so the routes that
 * require a body keep refusing an empty one.
 */
async function readWriteBody(
  req: Request,
  maxBytes: number,
  opts: { allowEmpty?: boolean } = {},
): Promise<{ body: Record<string, unknown> } | { error: Response }> {
  const tooLarge = () => err(`request body too large; the limit is ${maxBytes} bytes`, 413);
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: tooLarge() };
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { error: err("failed to read request body") };
  }
  if (text.length > maxBytes) {
    return { error: tooLarge() };
  }
  if (opts.allowEmpty && !text.trim()) {
    return { body: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: err("body must be valid JSON") };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { error: err("body must be a JSON object") };
  }
  return { body: parsed as Record<string, unknown> };
}

/**
 * Ceiling on a version's `displayName` (`FLOW_DISPLAY_NAME_MAX_CHARS` in
 * `../display-name.ts`), which is what `manage_workflow`'s `summarizeFlow`
 * reports as a flow's `name` (#598).
 *
 * `name` is the half of #598 that is easy to wave through, because a workflow
 * name looks operator-written. It is not: this route family let a caller write
 * any string of any length, `compose` sets it from the composer LLM's own
 * output, and it reaches the chat model on nine actions. An uncapped one also
 * overran the tool's own listing budget -- see `FLOW_NAME_MAX_CHARS` in
 * `actions/tools/manage-workflow.ts`, which is the read-side bound that covers
 * rows written before this check existed.
 *
 * 512 here against a 200-character read cap on purpose: the API and the
 * dashboard may reasonably carry a longer name than the prompt wants to spend
 * tokens on, and the two caps answer different questions.
 */
/**
 * The caller's `displayName`, trimmed, or the refusal. Same shape as
 * `readWriteBody`, and it returns the NARROWED string so a caller cannot
 * validate and then pass the unnarrowed value on. The blank rule and the cap
 * live in `../display-name.ts`, shared with the model tools, the stored form
 * (`storedDisplayName`) and the Brief list.
 *
 * A name with no visible character (whitespace, controls, zero-width or bidi
 * format characters, lone surrogates) is refused like an empty one: it renders
 * as a blank row, and the All workflows page used to fail to load while one
 * existed. A name is one line of plain text: a control character in it (NUL, a
 * bell, an escape, a line break, C1, the line and paragraph separators) breaks
 * lists and logs, and a lone surrogate is not text. The rule a task's text is
 * stored under (vault/commitment-text.ts). Refused as a plain 400.
 *
 * `flowId` names the flow a version route writes to. A name that flow already
 * stores is let through both rules, so a workflow named before they existed
 * can still be saved: the editor sends the current name with every save, and
 * refusing it would lock the workflow until it was renamed. A carried blank
 * name is stored as "Untitled workflow", the name the list already shows.
 */
function validDisplayName(raw: unknown, flowId?: string): { name: string } | { error: Response } {
  const name = typeof raw === "string" ? raw.trim() : "";
  const stored = () => !!flowId && nameStoredOnFlow(flowId, typeof raw === "string" ? raw : "");
  if (isBlankWorkflowName(name)) {
    if (typeof raw === "string" && stored()) return { name: UNTITLED_WORKFLOW_NAME };
    return { error: err("displayName is required and must be a non-empty string") };
  }
  if (name.length > FLOW_DISPLAY_NAME_MAX_CHARS) {
    return {
      error: err(
        `displayName is ${name.length} characters; the limit is ${FLOW_DISPLAY_NAME_MAX_CHARS}`,
        413,
      ),
    };
  }
  if ((!name.isWellFormed() || NOT_ONE_LINE.test(name)) && !stored()) {
    return { error: err("displayName cannot contain control characters") };
  }
  return { name };
}

function nameStoredOnFlow(flowId: string, name: string): boolean {
  return getWorkflowDb().query("SELECT 1 FROM flow_version WHERE flow_id = ? AND display_name = ? LIMIT 1").get(flowId, name) !== null;
}

/**
 * Why a caller's `metadata` is refused, or null when it is acceptable.
 *
 * The type check is not cosmetic: `body.metadata` was only ever CAST to
 * `Record<string, unknown> | null`, so a string, a number or an array all
 * reached the column and came back out of `parseFlowMetadata` as something that
 * is not an object, in a field every reader treats as one.
 *
 * The prototype-key rejection is DEFENCE IN DEPTH and is not claimed to be more
 * than that. `JSON.parse` defines `__proto__` as an ordinary own property
 * rather than invoking the setter, and all three readers nest the value and
 * re-serialize it rather than merging it, so such a key is inert in this repo
 * today. It stops being inert if a consumer ever `Object.assign`s it -- and one
 * consumer is outside this repo, since `workflows/sandbox-api/routes/flows.ts`
 * hands the value to the vendored activepieces engine. Only TOP-LEVEL keys are
 * refused, so this is a cheap narrowing of that surface and not a guarantee
 * about nested ones. No writer in the repo uses these keys.
 *
 * Returns the HTTP status with the message because the two rejections are
 * different answers: a wrong shape is the caller's bug (400), and an oversized
 * document is a policy limit (413, as every other size refusal in this file
 * returns).
 */
function metadataRejection(metadata: unknown): { message: string; status: number } | null {
  if (metadata === null || metadata === undefined) return null;
  if (typeof metadata !== "object" || Array.isArray(metadata)) {
    return { message: "metadata must be a JSON object or null", status: 400 };
  }
  for (const key of ["__proto__", "constructor", "prototype"]) {
    if (Object.prototype.hasOwnProperty.call(metadata, key)) {
      return { message: `metadata must not carry a ${key} key`, status: 400 };
    }
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(metadata);
  } catch {
    // Catches a circular reference AND stack exhaustion from an extremely
    // deeply nested document, which `JSON.stringify` raises as a RangeError
    // where `JSON.parse` survives it. Either way the caller gets a 400 instead
    // of the handler throwing into a 500.
    return { message: "metadata must be JSON-serializable", status: 400 };
  }
  if (serialized.length > FLOW_METADATA_MAX_CHARS) {
    return {
      message: `metadata is ${serialized.length} characters; the limit is ${FLOW_METADATA_MAX_CHARS}`,
      status: 413,
    };
  }
  return null;
}

const trapErrors = async (fn: () => Promise<Response> | Response): Promise<Response> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RecoveryError) return err(e.message, e.status);
    if (e instanceof WorkflowReadinessError) return ok({ error: e.message, code: e.code, ...e.readiness }, e.status);
    if (e instanceof FlowVersionRequestError) return err(e.message, e.status);
    // A refused CODE step is a permission answer, not a bad request: the flow
    // is well-formed and the caller is told exactly which grant is missing.
    if (e instanceof CodeStepsRefusedError) return err(e.message, e.status);
    const msg = e instanceof Error ? e.message : String(e);
    if (['workflow_removed', 'workflow_history_retained', 'workflow_purging'].includes(msg)) return ok({ error: msg, code: msg }, 409);
    if (/not found/i.test(msg)) return err(msg, 404);
    return err(msg, 500);
  }
};

const isStatus = (v: unknown): v is FlowStatus => v === "ENABLED" || v === "DISABLED";

/** The three values `app_connection.status` may hold, for the PATCH check. */
const CONNECTION_STATUSES: readonly AppConnectionStatus[] = ["ACTIVE", "MISSING", "ERROR"];

/**
 * The refusal for a sample-data `stepName` this route will not use as a map
 * key, or null (#635). Returns the Response rather than throwing, the shape
 * `metadataRejection` uses.
 */
function sampleStepNameRefusal(stepName: string): Response | null {
  // The three names that are not a step name but a prototype slot. Refused for
  // the same reason `metadataRejection` refuses them in this file, and it is
  // the SAME authority rather than a stricter one: `runtime/workflow-readiness.ts`
  // already lists `connections`, `__proto__`, `prototype` and `constructor` as
  // reserved, so no legal graph has a node by these names.
  //
  // It also closes a silent no-op. `current[stepName] = output` on a
  // `JSON.parse` result invokes `Object.prototype.__proto__`'s SETTER rather
  // than creating an own property, so `PATCH .../sample-data/__proto__`
  // answered 200 having stored nothing -- and on an empty map it wrote the
  // column to NULL. Nothing was polluted (`JSON.stringify` walks own
  // enumerable keys only), but the caller was told its fixture was saved.
  if (["__proto__", "prototype", "constructor"].includes(stepName)) {
    return err(`stepName "${stepName}" is reserved`);
  }
  if (stepName.length <= SAMPLE_DATA_STEP_NAME_MAX_CHARS) return null;
  return err(
    `stepName is ${stepName.length} characters; the limit is ${SAMPLE_DATA_STEP_NAME_MAX_CHARS}`,
    413,
  );
}

export interface CreateWorkflowRoutesOptions {
  /** Where a workflow HTTP step may connect; the read list refuses a host it can never reach. Absent: private ranges are allowed, the rest is not. */
  egressPolicy?: EgressPolicy;
  recoveryAuthority?: AuthorityEngine;
  /**
   * Called after a connection's key was replaced while enabled workflows run
   * on it. Those workflows refuse their runs until published again, so the
   * daemon tells the owner now instead of at the next failed fire.
   */
  onConnectionReplaced?: (change: { connectionId: string; displayName: string; workflows: ConnectionDependent[]; message: string }) => void;
  briefWorkflowContext?: WorkflowContext;
  briefCapabilities?: BriefCapabilities;
  /**
   * Optional trigger manager. When provided, every flow status / version
   * change calls `triggerManager.refresh(flowId)` so cron/webhook/event
   * subscriptions reconcile to the current state. Without it, mutations are
   * still persisted but triggers won't fire (manual `/run` still works).
   */
  triggerManager?: TriggerManager;
  /**
   * Optional piece catalog. Either the legacy `JarvisPieceRegistry` (during
   * the F-K transition) or an engine-extracted `PieceCatalog`. When
   * provided, `GET /api/workflows/pieces` returns the list of pieces (and
   * their actions and triggers) so the dashboard editor can render a piece
   * picker. Without it, the catalog endpoint returns an empty list.
   */
  pieceRegistry?: PieceLookup;
  /**
   * Config-resolved ready-made pieces dir (workflows.pieces_dir, ${version}
   * expanded). `undefined` falls back to the env var; `null` = definitively
   * none. Same convention as `piecesManagedByHost`, which is the only thing
   * these routes do with it: SET means this install's pieces are host-managed
   * and the Library serves its managed shape.
   */
  sharedPiecesDir?: string | null;
  /**
   * Optional inventory of the machines a step can run on (sidecars + this
   * host, each with its OS). When provided, locking a version returns
   * `osWarnings` for steps whose command / executable / path cannot run on
   * any machine that could receive them.
   *
   * This is the editor's only OS check: a flow drawn by hand never passes
   * through the composer, which is where the same rules run for a composed
   * one. Advisory by design -- the lock still succeeds, because a draft may
   * legitimately target a machine that is not enrolled yet.
   */
  executionTargets?: () => ExecutionTarget[];
  /**
   * Optional credential resolver. When provided, the connections route can
   * report which `JarvisConnectionSource` adapters are registered (e.g.
   * `jarvis:google` is wired) so the dashboard's piece-side auth picker
   * can highlight reusable Jarvis-managed credentials. The repo-backed
   * `app_connection` rows work without it.
   */
  credentialResolver?: CredentialResolver;
  /**
   * The project a request acts in, for the routes that are project-scoped:
   * the connections routes (#692) and every flow, version and run route an
   * authenticated caller reaches (#729). Every one of them reads its project
   * from here and nowhere else, so a list and a write-by-id can never disagree
   * about scope.
   *
   * Two routes take a flow or run id and are deliberately NOT scoped by it:
   * `/api/webhooks/:flowId` and `/api/webhooks/waitpoints/:id`. Both are
   * unauthenticated ingress whose id is the capability, so their caller has
   * no project to be scoped to.
   *
   * Unset in production, which resolves every request to
   * `DEFAULT_IDS.project`: the workflow store is single-tenant (see
   * `db/schema.ts`) and an enrolled-device token carries no project, so there
   * is no per-caller project to read yet. When there is, this is the one place
   * it goes. Tests set it to act from a second project.
   */
  callerProjectId?: (req: Request) => string;
  /**
   * Callback fired after a successful install/uninstall through the Library
   * routes. The daemon wires this to extract metadata for the new piece via
   * the engine and upsert it into the running `PieceCatalog`, so the flow
   * editor sees the piece immediately without a daemon restart.
   *
   * When omitted, install/uninstall still mutate `~/.jarvis/pieces/` and the
   * manifest, but the in-memory catalog won't reflect the change until next
   * daemon start (the reconciler picks it up at bootstrap).
   */
  onPieceLibraryChanged?: (event: {
    kind: "installed" | "uninstalled";
    piece: InstalledPiece;
  }) => Promise<void>;
  /**
   * Optional read-side accessor for `WorkflowEventBuffer.dropped()`. When
   * provided, the triggers list endpoint reports the buffer's overflow
   * counter so operators can see when on-event polling triggers might have
   * missed events past the 10k window.
   */
  getEventBufferDropped?: () => {
    count: number;
    lastDroppedAt: number;
    lastDroppedHeadId: number;
  };
  /**
   * Test seams for the public waitpoint-resume ingress. `now` drives the
   * rate-limit windows (so budget tests advance a fake clock instead of
   * sleeping) and `queueDepth` stands in for the job-queue backlog probe.
   * Production leaves both unset: `Date.now` and `countQueued()`.
   */
  waitpointResumeLimits?: {
    now?: () => number;
    queueDepth?: () => number;
  };
}


/**
 * What the Library routes answer on a managed install. Says WHOSE decision it
 * is and that nothing is missing, because the only two ways a client reaches
 * a 403 here are a stale cached bundle and a hand-rolled request -- both of
 * which are read by a person trying to work out what broke.
 */
const MANAGED_MESSAGE =
  "pieces are managed by this install's host: the full catalog is already available, " +
  "and it cannot be installed to or uninstalled from here";

/** Build the workflow route map. Side-effect-free; spread into the daemon's main route table. */
export function createWorkflowRoutes(opts: CreateWorkflowRoutesOptions = {}): WorkflowRouteMap {
  // Resolved ONCE per route map rather than per request: the shared dir comes
  // from config the daemon read at boot and cannot change under a running
  // process, and one value means the GET's shape and the mutations' guard can
  // never disagree about which mode this install is in.
  const managed = piecesManagedByHost(opts.sharedPiecesDir);
  // The project a request acts in. See `callerProjectId`.
  const callerProject = (req: Request): string => opts.callerProjectId?.(req) ?? DEFAULT_IDS.project;
  // The flow or run an `:id` / `:runId` route acts on, resolved IN the
  // caller's project (#729). A flow or run in another project is null here,
  // exactly as one that does not exist, and every route answers both from the
  // same line -- so a foreign id gets a response byte-identical to a missing
  // one and the answer does not confirm a guessed id is real elsewhere.
  //
  // Checked once, first, before any body is read. That is enough on the
  // routes that await a body before writing because nothing ever UPDATEs
  // `flow.project_id`: a flow in the caller's project before the await is in
  // it after, or deleted, which the repo writes already answer as before.
  const scopedFlow = (req: Request, id: string) => getFlowInProject(callerProject(req), id);
  const scopedRun = (req: Request, runId: string) => getFlowRunInProject(callerProject(req), runId);
  /**
   * Workflow input requests are answered in Needs you, which is the Brief
   * decisions feature: with decisions off the dashboard does not show them,
   * so these routes refuse as `/api/brief/decisions` does (#1266), with the
   * same status and code, rather than accept answers nothing shows.
   */
  const decisionsRefusal = (): Response | null => {
    const decisions = opts.briefCapabilities?.snapshot().capabilities.decisions;
    if (!decisions?.supported) return Response.json({ error: 'Decisions are unsupported', code: 'unsupported' }, { status: 501 });
    if (!decisions.enabled) return Response.json({ error: 'Decisions are unavailable or disabled', code: 'unavailable' }, { status: 503 });
    return null;
  };
  // The version routes' answer for a flow outside the caller's project: the
  // message the ownership check gives a version that is not in the flow, which
  // is also what those routes answered for a flow that does not exist before
  // #729, so a missing flow's response did not change.
  const versionNotInScope = () => err("version not found in flow", 404);
  // OS-fit warnings for a version being locked -- the last point a
  // hand-drawn flow can be told its command will never run where it lands.
  // Empty whenever the verdict would be a guess (no inventory, or a machine
  // that never reported its OS).
  const lockOsWarnings = (trigger: unknown): string[] => {
    if (!opts.executionTargets) return [];
    const ctx = osCheckContextFor(opts.executionTargets());
    return ctx ? flowOsWarnings(trigger, ctx) : [];
  };
  // Ingress budgets for the public waitpoint-resume route. Held per route
  // map (not per module) so each `createWorkflowRoutes()` -- one per daemon,
  // one per test -- gets its own windows and nothing leaks between them.
  const resumeClock = opts.waitpointResumeLimits?.now ?? Date.now;
  const resumeQueueDepth = opts.waitpointResumeLimits?.queueDepth ?? countQueued;
  const resumePerId = new KeyedRateLimiter(60_000, WAITPOINT_RESUME_PER_ID_PER_MINUTE, resumeClock);
  const resumeGlobal = new KeyedRateLimiter(60_000, WAITPOINT_RESUME_GLOBAL_PER_MINUTE, resumeClock);
  const resumeUnknownId = new KeyedRateLimiter(
    60_000,
    WAITPOINT_RESUME_UNKNOWN_ID_PER_MINUTE,
    resumeClock,
  );
  const tooManyRequests = (limiter: KeyedRateLimiter, key: string): Response =>
    new Response(JSON.stringify({ error: "Too many requests" }), {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(limiter.retryAfterSeconds(key)),
      },
    });
  /**
   * Charge the per-id and global budgets for one resume attempt, or return
   * the 429 to send. Both are checked before either is charged, so a request
   * refused by the global budget does not silently eat the id's budget too.
   */
  const chargeResumeBudgets = (waitpointId: string): Response | null => {
    if (!resumePerId.check(waitpointId)) return tooManyRequests(resumePerId, waitpointId);
    if (!resumeGlobal.check("*")) return tooManyRequests(resumeGlobal, "*");
    resumePerId.record(waitpointId);
    resumeGlobal.record("*");
    return null;
  };
  const refreshTrigger = (flowId: string): void => {
    if (!opts.triggerManager) return;
    // Fire-and-forget: API responses must not block on engine round-trips
    // that ON_ENABLE may now perform. Catch + log so an enable failure
    // doesn't escape as an unhandled rejection.
    void opts.triggerManager.refresh(flowId).catch((e) => {
      console.warn(
        `[workflow-api] triggerManager.refresh(${flowId}) failed: ${(e as Error).message}`,
      );
    });
  };
  return {
    // ----------------------------------------------------- piece catalog
    "/api/workflows/pieces": {
      GET: () =>
        trapErrors(() => {
          if (!opts.pieceRegistry) return ok([]);
          const list = userPieces(opts.pieceRegistry.list()).map((p) => ({
            name: p.name,
            displayName: p.displayName,
            description: p.description,
            // Piece-level auth declaration -- when present, the editor
            // renders a connection picker so the user picks an
            // existing connection instead of re-entering credentials.
            ...(p.auth ? { auth: p.auth } : {}),
            // #955: a community piece's actions run without approval, and the
            // editor badges its steps. The daemon decides, so the badge and
            // the gate in `pieceAuthorize` cannot disagree.
            ...(isCommunityPiece(p.name) ? { notApprovalGated: true } : {}),
            // "Retry on failure" applies only to built-in steps that act inside the run.
            ...(canRetryStep(p.name) ? { retrySafe: true } : {}),
            actions: Object.values(p.actions).map((a) => ({
              name: a.name,
              displayName: a.displayName,
              description: a.description,
              inputSchema: a.inputSchema ?? null,
              // A partly governed piece badges only its ungoverned actions.
              ...(!isCommunityPiece(p.name) && isCommunityAction(p.name, a.name) ? { notApprovalGated: true } : {}),
              // #955 option B (#1153): a verified action shows the category Authority judges it as.
              ...gatedCategoryOf(p.name, a.name),
              // A step that asks a person stops on a "no": "Continue on failure" does not apply.
              ...(canContinuePastStep(p.name, a.name) ? {} : { continueUnavailable: true }),
              // Optional declared output sample (Jarvis extension to AP).
              // Surfaced to the dashboard so the variable picker can show
              // field-level rows for actions that have never been run yet.
              ...(a.outputSample !== undefined ? { outputSample: a.outputSample } : {}),
            })),
            triggers: p.triggers
              ? Object.values(p.triggers).map((t) => ({
                  name: t.name,
                  displayName: t.displayName,
                  description: t.description,
                  // The schedule piece pre-fills Jarvis's zone, not UTC (schedule-zone.ts).
                  inputSchema: withScheduleZoneDefault(p.name, t.inputSchema),
                  // Triggers carry the upstream-native `sampleData`.
                  ...(t.sampleData !== undefined ? { sampleData: t.sampleData } : {}),
                  // And, for symmetry / future-proofing, the action-side
                  // `outputSample` if a trigger author chose to declare both.
                  ...(t.outputSample !== undefined ? { outputSample: t.outputSample } : {}),
                  // Dynamic-output triggers (jarvis-trigger:on_event):
                  // forward the per-input-value sample map so the editor's
                  // variable picker can resolve the right shape for the
                  // configured value (e.g. payload.content for clipboard,
                  // payload.snippet for email).
                  ...(t.dynamicSampleData !== undefined
                    ? { dynamicSampleData: t.dynamicSampleData }
                    : {}),
                }))
              : [],
          }));
          return ok(list);
        }),
    },

    // ------------------------------------------------------------- pieces library
    // The Library tab in the dashboard renders this list. It has two modes,
    // and `managed` (a host-owned shared catalog) picks between them.
    //
    // SELF-MANAGED -- each entry is a *curated* community piece the user can
    // opt into installing. Installed pieces are merged in with their resolved
    // version + install timestamp so the UI can show "Installed" / "Update
    // available" badges. Install / uninstall mutate `~/.jarvis/pieces/`
    // (manifest + bun install) and block until bun finishes -- a first
    // install of a single piece is typically 3-8s end to end, and the UI
    // shows a spinner for the wait. A `withLibraryLock` mutex serializes
    // concurrent requests so a second install can't race the first one's
    // bun-install.
    //
    // MANAGED -- the host installed the whole catalog once per version into a
    // read-only tree every tenant shares, so every entry is already usable
    // and install/uninstall are not the tenant's to make: both mutations are
    // refused, and the list carries no install state and no per-piece detail.
    // The refusal is the guarantee, not the hidden button: the tenant's own
    // `~/.jarvis/pieces` is still writable, so nothing but this guard stops a
    // hand-rolled POST from shadowing a shared piece with an unreviewed copy
    // and spending the tenant's disk quota doing it.
    "/api/workflows/pieces/library": {
      GET: () =>
        trapErrors(async () => {
          // MANAGED (a host owns the catalog): the whole catalog is already
          // installed in the shared tree, so there is no install state to
          // report and nothing the user could act on. Every entry is simply
          // available, and the per-piece specifics an install decision needed
          // -- resolved/vetted version, disk footprint, audit date, license,
          // upstream link -- are dropped from the PAYLOAD rather than merely
          // hidden by the client, so that no client can render them: not a
          // stale cached bundle, not a future one that forgets to check
          // `managed`, not curl.
          // Only what the host's shared build installed: it leaves out the
          // pieces whose dependencies the license policy denies (#971).
          if (managed) {
            return ok({
              managed: true,
              entries: sharedBuildCatalog().map((entry) => ({
                id: entry.id,
                // Kept because the Library's search matches on it -- users
                // type "activepieces" or a package name as readily as a
                // display name. It is not RENDERED on a managed row.
                npmPackage: entry.npmPackage,
                displayName: entry.displayName,
                description: entry.description,
                iconUrl: entry.iconUrl ?? null,
                categories: entry.categories ?? [],
                tier: entry.tier,
              })),
            });
          }
          // Reaching here means NO shared tree is configured -- that is the
          // whole of what `managed` tests -- so every piece that exists on
          // this install got there through the manifest. There is no shared
          // baseline to merge in and no `source: "shared"` case: a
          // deployment either owns the catalog (above) or the user does.
          const manifest = await readManifest();
          const installedById = new Map(
            manifest.pieces.map((p) => [p.id, p]),
          );
          const entries = CATALOG.map((entry) => {
            const installed = installedById.get(entry.id) ?? null;
            return {
              id: entry.id,
              npmPackage: entry.npmPackage,
              versionRange: entry.versionRange,
              displayName: entry.displayName,
              description: entry.description,
              iconUrl: entry.iconUrl ?? null,
              categories: entry.categories ?? [],
              vettedVersion: entry.vettedVersion,
              vettedAt: entry.vettedAt ?? null,
              sourceUrl: entry.sourceUrl as string | null,
              licenseSpdx: entry.licenseSpdx as string | null,
              estimatedSizeMb: entry.estimatedSizeMb ?? null,
              tier: entry.tier,
              installed: installed
                ? {
                    resolvedVersion: installed.resolvedVersion,
                    installedAt: installed.installedAt,
                    source: "user" as const,
                  }
                : null,
              withdrawn: null as { reason: string } | null,
            };
          });
          // A piece this install has but the catalog no longer lists (an
          // EXCLUDED one, or one upstream dropped) stays installed and keeps
          // running. Without a row it would vanish from the Library with no
          // word on why and no Uninstall button, so it gets one: installed,
          // withdrawn with the reason, nothing to install or update.
          for (const piece of manifest.pieces) {
            if (findCatalogEntry(piece.id)) continue;
            const gone = withdrawnPiece(piece.id);
            entries.push({
              id: piece.id,
              npmPackage: piece.npmPackage,
              versionRange: piece.versionRange,
              displayName: gone.displayName,
              description: gone.description,
              iconUrl: null,
              categories: [],
              vettedVersion: piece.resolvedVersion,
              vettedAt: null,
              sourceUrl: gone.sourceUrl,
              licenseSpdx: gone.licenseSpdx,
              estimatedSizeMb: null,
              tier: "community" as const,
              installed: {
                resolvedVersion: piece.resolvedVersion,
                installedAt: piece.installedAt,
                source: "user" as const,
              },
              withdrawn: { reason: gone.reason },
            });
          }
          return ok({ managed: false, entries });
        }),
    },

    "/api/workflows/pieces/library/:id/install": {
      POST: (req) =>
        trapErrors(async () => {
          if (managed) return err(MANAGED_MESSAGE, 403);
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          // Excluded everywhere: say why rather than "unknown", for a fresh
          // install and for an Update of one installed before the exclusion.
          const excluded = excludedReason(id);
          if (excluded !== null) return err(excluded, 410);
          const entry = findCatalogEntry(id);
          if (!entry) return err(`unknown piece id "${id}"`, 404);
          const result = await withLibraryLock(() => installPiece(id));
          if (opts.onPieceLibraryChanged) {
            try {
              await opts.onPieceLibraryChanged({
                kind: "installed",
                piece: result.piece,
              });
            } catch (e) {
              // Install on disk succeeded; catalog refresh failed. Surface
              // a partial-success marker so the UI can warn the user that
              // a daemon restart is needed for the piece to appear in the
              // flow editor's picker.
              return ok(
                {
                  installed: true,
                  catalogRefreshFailed: true,
                  catalogRefreshError: (e as Error).message,
                  piece: result.piece,
                },
                200,
              );
            }
          }
          return ok({ installed: true, piece: result.piece }, 200);
        }),
    },

    "/api/workflows/pieces/library/:id": {
      DELETE: (req) =>
        trapErrors(async () => {
          if (managed) return err(MANAGED_MESSAGE, 403);
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          // Check the manifest BEFORE the catalog. A piece can legitimately
          // be installed but not in the catalog -- we yank entries from the
          // catalog when security advisories drop, and users with the piece
          // already installed need to be able to uninstall. Failing the
          // request because the catalog forgot the piece would strand them.
          const manifest = await readManifest();
          const target = manifest.pieces.find((p) => p.id === id);
          if (!target) {
            // Neither installed nor (necessarily) in the catalog. Return a
            // 404 only when both are absent -- a soft "nothing to do" 200
            // for an idempotent uninstall of something that was never
            // installed would mask user typos.
            if (!findCatalogEntry(id)) {
              return err(`unknown piece id "${id}"`, 404);
            }
            // In-catalog but not installed: idempotent no-op.
            return ok({ uninstalled: true, alreadyAbsent: true });
          }
          // Read before the piece goes: the enabled workflows that use it
          // stop working, and the caller is told which.
          const usedBy = enabledWorkflowsUsingPiece(callerProject(req), target.npmPackage);
          const warning = uninstallSentence(findCatalogEntry(id)?.displayName ?? plainPieceName(target.npmPackage), usedBy);
          await withLibraryLock(() => uninstallPiece(id));
          if (opts.onPieceLibraryChanged) {
            try {
              await opts.onPieceLibraryChanged({
                kind: "uninstalled",
                piece: target,
              });
            } catch {
              // Catalog cleanup failure isn't fatal -- the piece is gone
              // from disk; on next daemon restart it falls out of the
              // catalog naturally.
            }
          }
          return ok({ uninstalled: true, usedBy, ...(warning ? { warning } : {}) });
        }),
    },

    // Who would be affected by uninstalling it, for the confirmation before DELETE.
    "/api/workflows/pieces/library/:id/dependents": {
      GET: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          const target = (await readManifest()).pieces.find((p) => p.id === id);
          if (!target) return ok({ usedBy: [] });
          const usedBy = enabledWorkflowsUsingPiece(callerProject(req), target.npmPackage);
          const warning = uninstallSentence(findCatalogEntry(id)?.displayName ?? plainPieceName(target.npmPackage), usedBy);
          return ok({ usedBy, ...(warning ? { warning } : {}) });
        }),
    },

    // ------------------------------------------------------------- trigger subs (admin)
    // Snapshot of TriggerManager's active subscriptions. Each entry carries
    // the kind (cron/webhook/event/engine) and an optional `warning` set when
    // the subscription is partially active (e.g. engine returned webhook
    // listeners but route routing is half-set-up). The dashboard's run-history
    // panel surfaces these so users can see which flows are misconfigured
    // even though their status reads ENABLED.
    //
    // Only the caller's project's flows (#729). Unfiltered, this listed every
    // project's flow ids -- and for a webhook flow with no HMAC secret the id
    // is the whole capability for `/api/webhooks/:flowId`.
    "/api/workflows/triggers": {
      GET: (req) =>
        trapErrors(() => {
          if (!opts.triggerManager) return ok([]);
          return ok(opts.triggerManager.list().filter((s) => scopedFlow(req, s.flowId) !== null));
        }),
    },

    // Event-buffer overflow signal for the `jarvis-trigger:on_event`
    // polling path. Returns the buffer's running drop counter so operators
    // can see when events may have been evicted past the capacity/age
    // window between two polls. `count > 0` is a warning condition; the
    // dashboard renders a banner. Returns nulls when the daemon hasn't
    // wired the read accessor.
    "/api/workflows/events/buffer-stats": {
      GET: () =>
        trapErrors(() => {
          if (!opts.getEventBufferDropped) {
            return ok({ count: 0, lastDroppedAt: 0, lastDroppedHeadId: 0 });
          }
          return ok(opts.getEventBufferDropped());
        }),
    },

    // ------------------------------------------------------------- connections
    // CRUD over `app_connection` rows + a list of registered Jarvis
    // connection sources. Connection `value` is encrypted at rest
    // (AES-256-GCM via `app-connection` repo) and never returned to the
    // client -- only the metadata (id, externalId, type, displayName,
    // pieceName, etc.) ships out so the dashboard can show what's wired.
    "/api/workflows/connections": {
      GET: (req) =>
        trapErrors(() => {
          const list = listConnections(callerProject(req)).map((c) => ({ c, oauth2: withRefreshProblem(pastedOAuth2Status(c.type, c.value), opts.credentialResolver?.refreshProblem(c)) })).map(({ c, oauth2 }) => ({
            id: c.id,
            externalId: c.externalId,
            displayName: c.displayName,
            type: c.type,
            scope: c.scope,
            status: c.status,
            pieceName: c.pieceName,
            pieceVersion: c.pieceVersion,
            ownerId: c.ownerId,
            preSelectForNewProjects: c.preSelectForNewProjects,
            created: c.created,
            updated: c.updated,
            // value intentionally omitted -- secrets stay server-side. For an
            // OAuth2 row only whether Jarvis refreshes it and when its token
            // expires, so the panel can say so (#954).
            ...(oauth2 ? { oauth2 } : {}),
          }));
          const sources = (opts.credentialResolver?.list() ?? []).map((s) => ({
            id: s.id,
          }));
          return ok({ connections: list, jarvisSources: sources });
        }),
      POST: (req) =>
        trapErrors(async () => {
          // Bounded before the parse (#635). Not named by the issue, folded in
          // because it is the same class and strictly worse: unlike the sample
          // routes this one had no post-parse cap of ANY kind, and `value` is
          // `JSON.stringify`'d, encrypted and stored.
          //
          // `FLOW_WRITE_MAX_BODY_BYTES` rather than a measured number of its
          // own, which is the one reuse in this file that answers the same
          // question the budget was sized for: a small structured row. The
          // largest realistic `value` is a Google service-account JSON key
          // (~2.3 KB) or a PEM key and chain (~3-10 KB), so 256 KB is over 25x
          // the largest real one and a measured figure here would be false
          // precision.
          //
          // This also fixes a 500. A bare `req.json()` threw a `SyntaxError` on
          // a malformed body, whose message matches none of `trapErrors`'
          // patterns, so the caller got a 500 carrying the JSON parser's text.
          const read = await readWriteBody(req, FLOW_WRITE_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          const body = read.body as {
            externalId?: string;
            displayName?: string;
            type?: AppConnectionType;
            pieceName?: string;
            pieceVersion?: string;
            value?: Record<string, unknown>;
          };
          if (!body.externalId || typeof body.externalId !== "string") {
            return err("externalId is required");
          }
          if (!body.displayName || typeof body.displayName !== "string") {
            return err("displayName is required");
          }
          if (!body.type) return err("type is required");
          if (!body.pieceName || typeof body.pieceName !== "string") {
            return err("pieceName is required");
          }
          if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
            return err("value must be an object");
          }
          const fieldProblem = refuseConnectionFields({
            externalId: body.externalId,
            displayName: body.displayName,
            type: body.type,
            pieceName: body.pieceName,
            ...(opts.pieceRegistry
              ? { isKnownPiece: (name: string) => !!opts.pieceRegistry?.get(name) || CATALOG.some((entry) => entry.npmPackage === name) }
              : {}),
          });
          if (fieldProblem) return err(fieldProblem);
          // Soft schema check per type. Catches the common mistake of saving
          // an OAUTH2 connection with no `access_token` (the piece would
          // later fail with a confusing "auth missing" at run time).
          const schemaError = validateConnectionValueShape(body.type, body.value);
          if (schemaError) return err(schemaError);
          // Adding never replaces. The same external id for the same piece
          // used to overwrite the saved secret and pause every published
          // workflow that uses it, with a toast that said "added". Changing a
          // saved key is Rotate, which says what it will pause.
          if (connectionExists(callerProject(req), body.pieceName, body.externalId)) {
            return err(
              `A connection with the external id "${body.externalId.slice(0, 80)}" already exists for this piece. Use Rotate on it to change its key, or choose a different external id.`,
              409,
            );
          }
          // An OAuth2 token with `expires_in` is dated now, as upstream dates
          // the tokens it stores, so Jarvis knows when to refresh it (#954).
          const conn = upsertConnection({
            projectId: callerProject(req),
            externalId: body.externalId,
            displayName: body.displayName,
            type: body.type,
            pieceName: body.pieceName,
            pieceVersion: body.pieceVersion ?? "0.0.0",
            value: stampOAuth2Claim(body.type, body.value, undefined),
          });
          return ok(
            {
              id: conn.id,
              externalId: conn.externalId,
              displayName: conn.displayName,
              type: conn.type,
              pieceName: conn.pieceName,
              status: conn.status,
              created: conn.created,
            },
            201,
          );
        }),
    },

    // Resolved inside the caller's project, as the routes below (#692).
    // What saving a new key would do: the enabled workflows that run on this
    // connection stop until each is published again. The Rotate form reads it.
    "/api/workflows/connections/:id/rotation-impact": {
      GET: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          const existing = getConnectionInProject(callerProject(req), id);
          if (!existing) return err("connection not found", 404);
          const workflows = enabledWorkflowsUsingConnection(callerProject(req), existing.externalId);
          return ok({ workflows, message: rotationSentence(workflows) });
        }),
    },

    // Both resolve `:id` inside the caller's project (#692), the same project
    // the GET lists and the POST writes. They found the row by bare id, so an
    // id from another project was reachable here while invisible to the list.
    // A mismatch is a 404, not a 403: to this caller the row does not exist,
    // and a distinct answer would confirm the id to someone guessing them.
    // Who would be affected by deleting it, for the confirmation before DELETE.
    "/api/workflows/connections/:id/dependents": {
      GET: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          const usedBy = connectionDependents(callerProject(req), id);
          if (!usedBy) return err("connection not found", 404);
          const warning = dependentsSentence("connection", usedBy);
          return ok({ usedBy, ...(warning ? { warning } : {}) });
        }),
    },
    "/api/workflows/connections/:id": {
      DELETE: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          const project = callerProject(req);
          // Read before the row goes: the published workflows bound to it
          // are told to the caller, since their steps keep naming it. Read
          // without decrypting it, so an unreadable connection still deletes.
          const usedBy = connectionDependents(project, id) ?? [];
          if (!deleteConnectionInProject(project, id)) return err("connection not found", 404);
          const warning = dependentsSentence("connection", usedBy);
          return ok({ id, deleted: true, usedBy, ...(warning ? { warning } : {}) });
        }),
      // Update an existing connection in place. Used to rotate OAuth tokens
      // / API keys without the delete-then-recreate gap (during which any
      // in-flight run resolving the externalId would 404). Body accepts a
      // partial: `displayName`, `value` (full replacement), `status`. The
      // encrypted-at-rest layer wraps the updated `value` automatically.
      PATCH: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          const existing = getConnectionInProject(callerProject(req), id);
          if (!existing) return err("connection not found", 404);
          // Bounded before the parse, same budget and same reasoning as the
          // POST above (#635). The `.catch(() => ({}))` it replaces turned a
          // malformed body into a silent 200 no-op; it is a 400 now.
          const read = await readWriteBody(req, FLOW_WRITE_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          const body = read.body as {
            displayName?: string;
            value?: Record<string, unknown>;
            status?: unknown;
          };
          // Checked rather than cast. `value` and `displayName` either side of
          // it are both validated and this one was not, so a bogus status
          // reached SQLite -- where `app_connection`'s own
          // `CHECK(status IN ('ACTIVE','MISSING','ERROR'))` refused it and
          // `trapErrors` turned the constraint violation into a 500 carrying
          // SQLite's text. So nothing bad was ever STORED; what this fixes is
          // the answer, from a 500 to a 400 that names the three values.
          if (body.status !== undefined && !CONNECTION_STATUSES.includes(body.status as AppConnectionStatus)) {
            return err(`status must be ${CONNECTION_STATUSES.join("|")} if provided`);
          }
          const status = body.status as AppConnectionStatus | undefined;
          if (
            body.value !== undefined &&
            (body.value === null || typeof body.value !== "object" || Array.isArray(body.value))
          ) {
            return err("value must be an object if provided");
          }
          if (
            body.displayName !== undefined &&
            (typeof body.displayName !== "string" || body.displayName.length === 0)
          ) {
            return err("displayName must be a non-empty string if provided");
          }
          // Re-read after the body await: `existing` above is a snapshot from
          // before it, and a DELETE or a POST that changed the type can have
          // landed in between. Nothing from here to the write yields.
          const current = getConnectionInProject(callerProject(req), id);
          if (!current) return err("connection not found", 404);
          // Apply the same per-type schema check POST runs. Type can't change
          // via PATCH (rotation, not re-creation), so we use the row's type.
          // Without this, a rotation could save an OAUTH2 connection with no
          // access_token that POST would have rejected.
          if (body.value !== undefined) {
            const schemaError = validateConnectionValueShape(current.type, body.value);
            if (schemaError) return err(schemaError);
          }
          // By id, never by tuple (#650). This wrote through `upsertConnection`,
          // which finds its target by (project, piece, externalId) with the
          // project DEFAULTED and inserts on a miss -- so a row outside the
          // default project got a COPY in the default project, carrying its
          // decrypted secret re-sealed under the copy's identity. See
          // `updateConnectionById` for the race this also closes.
          const merged = updateConnectionById(callerProject(req), id, {
            ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
            ...(body.value !== undefined ? { value: stampOAuth2Claim(current.type, body.value, current.value) } : {}),
            ...(status ? { status } : {}),
          });
          if (!merged) return err("connection not found", 404);
          // A different key advances the credential generation, and every
          // enabled workflow that runs on this connection then refuses its
          // runs until it is published again (docs/workflow-binding-pins.md).
          // Say so to the caller, and tell the owner once.
          const replaced = merged.credentialGeneration !== current.credentialGeneration;
          const pausedWorkflows = replaced ? enabledWorkflowsUsingConnection(callerProject(req), merged.externalId) : [];
          const notice = rotationSentence(pausedWorkflows, "after");
          if (notice) {
            try { opts.onConnectionReplaced?.({ connectionId: merged.id, displayName: merged.displayName, workflows: pausedWorkflows, message: notice }); }
            catch (e) { console.error("[workflow-api] connection replaced notice failed:", e); }
          }
          return ok({
            id: merged.id,
            externalId: merged.externalId,
            displayName: merged.displayName,
            type: merged.type,
            pieceName: merged.pieceName,
            status: merged.status,
            updated: merged.updated,
            ...(notice ? { pausedWorkflows, notice } : {}),
          });
        }),
    },

    // ------------------------------------------------------------- waitpoint resume
    // Public webhook URL for resuming a paused flow. The `resumeUrl` minted
    // by `POST /v1/waitpoints` (called by piece actions via
    // `context.run.createWaitpoint`) routes here. Hits enqueue
    // RUN_FLOW(executionType=RESUME) with the request body as resumePayload;
    // the engine wakes the paused run from the persisted execution state.
    //
    // Idempotent: a second hit with the same waitpoint id returns 410, so
    // a flaky external service that retries doesn't re-fire the run.
    //
    // Status guard: only `PAUSED` runs can be resumed. A waitpoint whose run
    // subsequently FAILED / TIMEOUT / STOPPED is unrecoverable -- returning
    // 409 here surfaces that to the resumer instead of letting the engine
    // reject the operation obscurely.
    //
    // Ingress guards, in the order they run. This route is unauthenticated by
    // design (an external caller resuming a waitpoint is the intended use),
    // so the waitpoint id is the only credential -- see the bearer-capability
    // note in `db/repos/waitpoint.ts`. What stands behind it:
    //   1. backlog cap    -> 503, before any budget is spent, so a sender
    //                        retrying into a full queue keeps getting the
    //                        503 and its Retry-After rather than flipping
    //                        to 429.
    //   2. unknown id     -> charged to its own enumeration budget, then 404.
    //   3. known id       -> charged to the per-id + global budgets.
    //   4. body cap       -> 413, declared size first (no read at all), then
    //                        the actual size for bodies that declare none.
    //
    // On the response codes being distinct (404 / 403 / 410 / 409): only the
    // 404 is reachable without already holding a valid waitpoint id, so the
    // set is not an oracle an enumerator can use -- telling 410 from 409
    // requires the capability that the enumeration is trying to find. The
    // enumeration budget is what makes guessing expensive; collapsing 410 and
    // 409 would only blind the legitimate resumer, who needs to tell "already
    // resumed, nothing to do" from "this run is dead, stop retrying".
    "/api/webhooks/waitpoints/:id": {
      POST: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          let queued = 0;
          try {
            queued = resumeQueueDepth();
          } catch {
            // A probe failure must not close the ingress.
          }
          if (queued >= MAX_QUEUED_WEBHOOK_RUNS) {
            return new Response(JSON.stringify({ error: "Service busy, retry later" }), {
              status: 503,
              headers: { "Content-Type": "application/json", "Retry-After": "30" },
            });
          }
          const wp = getWaitpoint(id);
          if (!wp) {
            // Enumeration budget, kept apart from the budgets a real resume
            // draws on: a probe flood burns this one out and gets 429s while
            // legitimate resumes keep their full allowance.
            if (!resumeUnknownId.allow("*")) return tooManyRequests(resumeUnknownId, "*");
            return err("waitpoint not found", 404);
          }
          const limited = chargeResumeBudgets(id);
          if (limited) return limited;
          // Declared body size, checked before the row is touched further and
          // before anything is read off the socket.
          const declared = Number(req.headers.get("content-length") ?? "0");
          if (Number.isFinite(declared) && declared > WAITPOINT_RESUME_MAX_BODY_BYTES) {
            return err("resume payload too large", 413);
          }
          if (getWorkflowDb().query('SELECT request_id FROM workflow_human_wait WHERE waitpoint_id=?').get(id)) return err('Respond to this request in Needs you', 403);
          // HOLD and DEFER are asked first: their effect record names them
          // too, but there is no approval request to resolve (#1152).
          // A step parked while Jarvis was paused is released by Jarvis on
          // Resume, never by a URL (Q-08).
          if (wp.type === "HOLD") return err("This waitpoint holds a step while Jarvis is paused; Jarvis releases it when resumed", 403);
          // A step waiting for a place in its flow's card budget is released
          // by Jarvis when one frees, never by a URL (#1039).
          if (wp.type === "DEFER") return err("This waitpoint holds a step until its workflow has room for another approval card; Jarvis releases it", 403);
          const ownedEffect = getWorkflowDb().query('SELECT id FROM workflow_effect WHERE waitpoint_id=?').get(id);
          if (ownedEffect) return err('This waitpoint is owned by Authority; resolve its approval request', 403);
          if (getWorkflowDb().query('SELECT effect_id FROM workflow_child_run WHERE waitpoint_id=?').get(id)) {
            return err('This waitpoint resumes when the required child workflow completes', 403);
          }
          if (wp.resumedAt !== null) return err("waitpoint already resumed", 410);
          const run = getFlowRun(wp.flowRunId);
          if (!run) return err("waitpoint references a missing run", 410);
          if (run.status !== "PAUSED") {
            return err(
              `waitpoint cannot be resumed: run status is ${run.status} (expected PAUSED)`,
              409,
            );
          }
          // Body is the resumePayload delivered to the paused step. Read as
          // text so the actual size can be capped (a chunked body declares no
          // content-length), then parsed. Empty and non-JSON bodies stay
          // tolerated -- some webhook senders POST form-encoded or nothing at
          // all -- and fall back to {}. A body that IS valid JSON but is not
          // an object is refused rather than silently replaced with {}:
          // resuming a step with a payload the sender never sent is worse
          // than telling the sender its payload was the wrong shape.
          // Counted in bytes while it streams in, so a chunked body cannot
          // be buffered whole before the cap runs (util/bounded-body.ts).
          const read = await readBoundedText(req, WAITPOINT_RESUME_MAX_BODY_BYTES);
          if (!read.ok) {
            return read.reason === "too_large"
              ? err("resume payload too large", 413)
              : err("failed to read request body");
          }
          const rawBody = read.text;
          let resumePayload: Record<string, unknown> = {};
          if (rawBody.trim()) {
            let parsed: unknown;
            let isJson = true;
            try {
              parsed = JSON.parse(rawBody);
            } catch {
              isJson = false;
            }
            if (isJson) {
              if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
                return err("resume payload must be a JSON object");
              }
              resumePayload = parsed as Record<string, unknown>;
            }
          }
          // Reading a request body yields; cancellation may have won meanwhile.
          if (getFlowRun(wp.flowRunId)?.status !== "PAUSED") return err("run is no longer paused", 409);
          // A workflow turned off since this run began does not continue: the
          // run is stopped instead (Q-06).
          if (turnedOffReason(wp.flowRunId)) {
            stopTurnedOffRun(run.flowId, wp.flowRunId);
            return err("the workflow was turned off, so this run was stopped", 409);
          }
          // Consume, queue the RESUME naming this waitpoint, and record it, in
          // one transaction (Q-06). One shot per waitpoint: re-resuming would
          // walk past it with stale payload state.
          switch (claimContinuation({ runId: wp.flowRunId, waitpoint: wp, kind: "webhook", resumePayload })) {
            case "resumed": return ok({ runId: wp.flowRunId, waitpointId: id, resumed: true }, 202);
            case "busy": return err("another continuation of this run is already queued; retry once it has run", 409);
            case "stale": return err("the step this waitpoint was for has already finished", 410);
            case "not-paused": return err("run is no longer paused", 409);
            // Paused: the waitpoint is kept; retry after Resume (Q-08). Under
            // Kill the run is being stopped, so there is nothing to retry.
            case "held": return emergencyHold() === KILLED_REASON
              ? err("Jarvis was stopped with Kill, so this run will not continue.", 409)
              : new Response(JSON.stringify({ error: "Jarvis is paused; this run continues once it is resumed. Retry later." }), {
                status: 503,
                headers: { "Content-Type": "application/json", "Retry-After": "60" },
              });
            default: return err("waitpoint already resumed", 410);
          }
        }),
    },

    // How long finished runs are kept, and how much history there is now.
    // GET answers with the setting and the size; `?keep=90d` also says how many
    // finished runs that choice would delete (for the confirmation before it is
    // saved). PATCH saves the choice, and a shorter one starts a clean-up now.
    // The default and the only silent value is "forever".
    "/api/workflows/run-history": {
      GET: (req) =>
        trapErrors(async () => {
          const summary = await runHistorySummary();
          const url = new URL(req.url);
          const asked = url.searchParams.get("keep");
          if (asked !== null && !isRunHistoryKeep(asked)) return err(`keep must be one of: ${RUN_HISTORY_KEEP_VALUES.join(", ")}`, 400);
          return ok({
            keep: getRunHistoryKeep(), options: RUN_HISTORY_KEEP_VALUES, runs: summary.runs, oldestAt: summary.oldestAt,
            bytes: summary.bytes, dataBytes: summary.dataBytes, logBytes: summary.logBytes,
            ...(asked ? { wouldRemoveRuns: countRunsToPrune(asked) } : {}),
          });
        }),
      PATCH: (req) =>
        trapErrors(async () => {
          const read = await readWriteBody(req, 1024);
          if ("error" in read) return read.error;
          const keep = read.body.keep;
          if (!isRunHistoryKeep(keep)) return err(`keep must be one of: ${RUN_HISTORY_KEEP_VALUES.join(", ")}`, 400);
          setRunHistoryKeep(keep);
          // Applied now rather than at the next daily sweep, in the background.
          if (keep !== "forever") void pruneRunHistory(keep).catch((e) => console.error("[Retention] Run history sweep failed:", e));
          return ok({ keep });
        }),
    },

    // Read-only upgrade audit using the same inventory and compiler as activation.
    "/api/workflows/readiness": {
      GET: (req) => trapErrors(() => {
        const params = new URL(req.url).searchParams;
        const { limit, offset } = clampPage(params, 100);
        const flows = listFlows(callerProject(req), { status: 'ENABLED', limit, offset });
        return ok({ items: flows.map(flow => {
          const versionId = flow.published_version_id ?? getLatestDraft(flow.id)?.id ?? null;
          return { flowId: flow.id, versionId, readiness: versionId ? versionReadiness(flow.id, versionId) : {
            ready: false, runtimeChecks: [], issues: [{ node: 'trigger', path: 'graph', code: 'VERSION', message: 'No executable version' }],
          } };
        }), nextOffset: flows.length === limit ? offset + limit : null });
      }),
    },

    // ------------------------------------------------------------------ flows
    "/api/workflows": {
      GET: (req) =>
        trapErrors(() => {
          const params = new URL(req.url).searchParams;
          const status = params.get("status");
          // Clamped the way the `/readiness` sibling twelve lines up clamps,
          // and for a reason #598 made concrete: `serializeFlow` emits each
          // row's FULL metadata, including rows written before the cap existed
          // and deliberately never migrated. An unclamped `limit` let one
          // authenticated request pull every one of them at once.
          const { limit, offset } = clampPage(params, 100);
          const opts: { status?: FlowStatus; limit: number; offset: number } = { limit, offset };
          if (status !== null) {
            if (!isStatus(status)) return err(`status must be ENABLED|DISABLED`, 400);
            opts.status = status;
          }
          const flows = listFlows(callerProject(req), opts);
          // #1080: why an enabled workflow is not doing its work, from its
          // latest finished run, so the list can say so. One unreadable run
          // costs its flow the badge, never the whole list.
          const blockedOf = (flow: Parameters<typeof missingDependency>[0] & { updated: number }) => {
            try {
              // A published workflow whose called workflow or connection was
              // deleted cannot run, whatever its last run said.
              const missing = missingDependency(flow);
              if (missing) return { code: "DEPENDENCY_MISSING", kind: "readiness" as const, message: missing, runId: null, at: flow.updated };
              // A piece uninstalled since it was published stops every run, so
              // the list says so now, not after the next fire fails. It reads
              // the live catalog, so it clears once the piece is back.
              const removed = removedPieceReason(flow, workflowReadinessServices()?.pieces);
              if (removed) return { code: "PIECE_REMOVED", kind: "readiness" as const, message: removed, runId: null, at: flow.updated };
              return flowBindingBlock(flow);
            } catch (error) { console.error(`[workflows] blocked state of ${flow.id} unreadable:`, error); return null; }
          };
          return ok(flows.map((flow) => ({ ...serializeFlow(flow), blocked: blockedOf(flow) })));
        }),
      POST: (req) =>
        trapErrors(async () => {
          const read = await readWriteBody(req, FLOW_WRITE_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          const body = read.body as {
            displayName?: string;
            externalId?: string;
            metadata?: Record<string, unknown> | null;
          };
          const named = validDisplayName(body.displayName);
          if ("error" in named) return named.error;
          const rejected = metadataRejection(body.metadata);
          if (rejected) return err(rejected.message, rejected.status);
          // `externalId` is deliberately NOT validated here. #598's subject is
          // the `flow` columns that reach the chat model through
          // `summarizeFlow`, and `externalId` is not one of them -- it is
          // guarded by `uq_flow_external` instead. Looked at and left, so the
          // enumeration above is a decision rather than an oversight.
          const flow = createFlow({
            projectId: callerProject(req),
            externalId: body.externalId,
            metadata: body.metadata ?? null,
          });
          const version = createDraftVersion({
            flowId: flow.id,
            displayName: named.name,
            // Seed an EMPTY (manual) trigger so the visual editor has a valid
            // FlowStepNode to render on a freshly created flow. Without this
            // the trigger defaults to `{}`, which the editor can't traverse
            // and the engine can't run. Users morph to PIECE_TRIGGER inside
            // the editor when they pick a real trigger.
            trigger: { name: "trigger", type: "EMPTY", displayName: "Manual" },
          });
          return ok({ flow: serializeFlow(flow), version }, 201);
        }),
    },

    "/api/workflows/:id": {
      GET: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          const flow = scopedFlow(req, id);
          if (!flow) return err("flow not found", 404);
          const draft = getLatestDraft(id);
          const published = flow.published_version_id
            ? getFlowVersion(flow.published_version_id)
            : null;
          // Sidecar layout / orphan list for whichever version the editor
          // will mount (draft preferred, falls back to published). The
          // editor calls this once on open so it can lay out nodes at the
          // positions the user left them.
          const editableId = draft?.id ?? published?.id ?? null;
          const uiMeta = editableId ? getFlowVersionUiMeta(editableId) : null;
          return ok({
            flow: serializeFlow(flow),
            latestDraft: draft ? editorVersion(draft) : null,
            published: published ? editorVersion(published) : null,
            uiMeta,
          });
        }),
      PATCH: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const read = await readWriteBody(req, FLOW_WRITE_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          // Scope again after the body await (#846). A flow deleted while the
          // body was read used to reach the repo write and come back as that
          // function's own error, naming it (`updateFlowStatus: flow not
          // found (id=...)`); this answers the route's own 404 instead, the
          // body every other path gives a missing or foreign flow. No await
          // follows, so nothing can delete it between here and the write.
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const body = read.body as {
            status?: FlowStatus;
            metadata?: Record<string, unknown> | null;
            timeSavedPerRun?: number | null;
          };
          // BOTH fields are validated before EITHER is written. They used to be
          // checked one at a time as they were applied, so a request carrying a
          // good `status` and a bad `metadata` changed the status and then
          // failed -- a partial write the caller was never told about.
          if (body.status !== undefined && !isStatus(body.status)) {
            return err("status must be ENABLED|DISABLED");
          }
          const rejected = metadataRejection(body.metadata);
          if (rejected) return err(rejected.message, rejected.status);
          if (body.timeSavedPerRun !== undefined && body.timeSavedPerRun !== null
            && (!Number.isInteger(body.timeSavedPerRun) || body.timeSavedPerRun < 0 || body.timeSavedPerRun > MAX_TIME_SAVED_PER_RUN)) {
            return err(`timeSavedPerRun must be a whole number of minutes from 0 to ${MAX_TIME_SAVED_PER_RUN}, or null`);
          }
          // Turning a workflow off stops its queued and waiting runs (Q-06).
          if (body.status !== undefined && updateFlowStatus(id, body.status, { requireSteps: true }).turnedOff) stopRunsOfTurnedOffFlow(id);
          if (body.metadata !== undefined) updateFlowMetadata(id, body.metadata);
          if (body.timeSavedPerRun !== undefined) updateFlowTimeSavedPerRun(id, body.timeSavedPerRun);
          if (body.status !== undefined) refreshTrigger(id);
          const flow = scopedFlow(req, id);
          return flow ? ok(serializeFlow(flow)) : err("flow not found", 404);
        }),
      DELETE: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          const project = callerProject(req);
          // BEHAVIOUR CHANGE (#729): a flow that does not exist used to answer
          // 200 `{ ok: true }`. It is a 404 now, because a flow in another
          // project must get the same answer as a missing one and must not be
          // reported deleted when it was not -- the shape the connections
          // DELETE has had since #692.
          //
          // #1154: the delete stops the runs, waits for their in-flight
          // effects to be recorded, and removes what the flow leaves (run
          // logs, step files, store keys, the cards of ended runs). An effect
          // still in flight after the wait answers 409 and the flow stays.
          const outcome = await deleteWorkflow(project, id);
          if (outcome.status === "not_found") return err("flow not found", 404);
          if (outcome.status === "stopping") {
            // Turned off by the delete: its triggers go now.
            refreshTrigger(id);
            // `error` is what the dashboard shows, so it is the sentence.
            return ok({
              error: "A stopped run is still finishing an action, so the workflow was turned off but not deleted yet. Try the delete again in a moment.",
              code: "workflow_stopping",
            }, 409);
          }
          refreshTrigger(id);
          // Read once the delete went through, after its wait for in-flight
          // effects, and only in the caller's project.
          const usedBy = workflowsCalling(project, id);
          const warning = dependentsSentence("workflow", usedBy);
          return ok({ ok: true, usedBy, ...(warning ? { warning } : {}) });
        }),
    },
    // Who would be affected by deleting it, for the confirmation before DELETE.
    "/api/workflows/:id/dependents": {
      GET: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const usedBy = workflowsCalling(callerProject(req), id);
          const warning = dependentsSentence("workflow", usedBy);
          return ok({ usedBy, ...(warning ? { warning } : {}) });
        }),
    },

    // ----------------------------------------------------------------- versions
    "/api/workflows/:id/versions": {
      GET: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          return ok(listVersions(id).map(versionAsShown));
        }),
      POST: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          // Bounded BEFORE the parse (#609). This body carries the whole step
          // graph plus `uiMeta`, so an unguarded `req.json()` materialized a
          // caller's object graph of any size in the one process that serves
          // this API, the dashboard and the agent runtime.
          const read = await readWriteBody(req, VERSION_WRITE_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          const body = read.body as {
            displayName?: string;
            trigger?: Record<string, unknown>;
            uiMeta?: FlowVersionUiMeta;
            expectedRevision?: unknown;
          };
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          // A new draft starts as a copy of the version the workflow runs: the
          // published one, else its latest draft (the version every list names
          // it by). Never the newest row: after an older version is published
          // again, or a newer one is only locked, the newest is not what runs.
          // A client that sends only a name used to get an empty draft, which
          // then could not be published.
          const source = getCurrentVersion(id);
          // Used to be a bare truthiness check, so a non-string of any length
          // reached the column that becomes a flow's model-facing `name` (#598).
          const named = validDisplayName(body.displayName ?? source?.displayName, id);
          if ("error" in named) return named.error;
          if (body.trigger !== undefined) {
            const shape = refuseDraftGraph(body.trigger);
            if (shape) return err(shape);
          }
          // `uiMeta` is checked BEFORE the insert, not after (#632). There is
          // no transaction around the two writes below, so a malformed `uiMeta`
          // checked inside `upsertFlowVersionUiMeta` would have created the
          // draft row and then answered 400 -- and a new draft becomes the
          // LATEST draft, which is the version an ENABLED flow with nothing
          // published actually runs. A refused request must not promote a live
          // draft. Same rule as `displayName` above.
          if (body.uiMeta) {
            const refusal = uiMetaRefusal(body.uiMeta);
            if (refusal) return err(refusal.message, refusal.status);
          }
          const version = getWorkflowDb().transaction(() => {
            // The editor's first save from a published version creates the draft. Its
            // revision names that published base, so a draft another tab or the
            // assistant created meanwhile (or a newer publication) is never
            // silently superseded. Optional for older API clients, as on PATCH.
            if (body.expectedRevision !== undefined) {
              const flow = getFlow(id);
              const base = flow?.published_version_id ? getFlowVersion(flow.published_version_id) : null;
              if (typeof body.expectedRevision !== "string" || getLatestDraft(id) || !base ||
                  editorVersion(base).editorRevision !== body.expectedRevision) {
                throw new FlowVersionRequestError("This workflow changed in another tab or conversation. Your edits are still here. Copy anything you want to keep, then discard and reload the latest draft before saving.", 409);
              }
            }
            // The copy is of the version read above; one published or
            // drafted since then is not silently copied in its place.
            if ((body.trigger === undefined || body.displayName === undefined) && (getCurrentVersion(id)?.id ?? null) !== (source?.id ?? null)) {
              throw new FlowVersionRequestError("This workflow changed while the draft was being made. Try again.", 409);
            }
            const created = createDraftVersion({
              flowId: id,
              displayName: named.name,
              trigger: body.trigger ?? source?.trigger,
            });
            if (body.uiMeta) upsertFlowVersionUiMeta(created.id, body.uiMeta);
            else if (body.trigger === undefined && source) cloneFlowVersionUiMeta(source.id, created.id);
            return created;
          }).immediate();
          // An enabled flow with nothing published runs its latest draft: its
          // trigger follows the new one (Q-06).
          refreshTrigger(id);
          return ok(editorVersion(version), 201);
        }),
    },

    "/api/workflows/:id/versions/:versionId": {
      GET: (req) =>
        trapErrors(() => {
          const { id, versionId } = (req as RequestWithParams<{ id: string; versionId: string }>).params;
          if (!scopedFlow(req, id)) return versionNotInScope();
          return ok(withOwnedFlowVersion(id, versionId, () => editorVersion(getFlowVersion(versionId)!)));
        }),
      PATCH: (req) =>
        trapErrors(async () => {
          const { id, versionId } = (req as RequestWithParams<{ id: string; versionId: string }>).params;
          if (!scopedFlow(req, id)) return versionNotInScope();
          // Bounded before the parse, same reason as the POST above (#609). This
          // is the route the visual editor saves through, so it is the one that
          // carries a real graph on every keystroke-driven save.
          const read = await readWriteBody(req, VERSION_WRITE_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          const body = read.body as {
            displayName?: string;
            trigger?: Record<string, unknown>;
            connectionIds?: unknown;
            agentIds?: unknown;
            uiMeta?: FlowVersionUiMeta;
            expectedRevision?: unknown;
          };
          // PICKED, never spread (#632). This used to be
          // `const { uiMeta, ...versionPatch } = body` on a body that is a CAST
          // and not a schema, so every remaining key went to
          // `updateDraftVersion` -- which accepted `updatedBy` (an attribution
          // column, letting a caller claim someone else edited the draft),
          // `backupFiles` (a filename -> file-CONTENT map no shipped caller
          // writes) and `notes`. All three are gone from
          // `UpdateDraftVersionInput` and from its UPDATE as well, so this
          // allowlist is the second of two controls rather than the only one.
          //
          // `valid` is deliberately NOT forwarded even though the repo still
          // accepts it: the UPDATE always recomputes it from `graphReadiness`,
          // so forwarding it would advertise a writable field that is not one.
          //
          // BEHAVIOUR CHANGE, stated because it is not only a tightening: the
          // three dropped fields are IGNORED rather than refused, so a client
          // still sending one keeps working -- but `connectionIds`, `agentIds`
          // and `uiMeta` now answer 400 for a shape that used to be stored and
          // then silently misread. No shipped caller sends those shapes
          // (`ui/src/v2/rooms/workflows/useWorkflowEditor.ts` sends exactly
          // `displayName`, `trigger` and `uiMeta`).
          const versionPatch: UpdateDraftVersionInput = {};
          if (body.trigger !== undefined && body.trigger !== null) {
            // The basic shape and size, in plain words: a string, a list or
            // another tool's export used to be saved, and the draft then
            // could not be opened.
            const shape = refuseDraftGraph(body.trigger);
            if (shape) return err(shape);
          }
          if (body.trigger !== undefined) versionPatch.trigger = body.trigger;
          // Checked rather than cast, for the reason #598 gave for `metadata`:
          // these are `JSON.stringify`'d straight into columns that
          // `rowToFlowVersion` hands back TYPED as `string[]`, so a bare cast
          // is a claim the whole read side believes.
          for (const [key, raw] of [["connectionIds", body.connectionIds], ["agentIds", body.agentIds]] as const) {
            if (raw === undefined) continue;
            if (!Array.isArray(raw)) return err(`${key} must be an array of strings if provided`);
            // And bounded (#653). The count is checked before the elements, so
            // a flood is refused without being walked. 413, as every other
            // size refusal in this file.
            if (raw.length > FLOW_VERSION_REF_IDS_MAX_ENTRIES) {
              return err(`${key} has ${raw.length} entries; the limit is ${FLOW_VERSION_REF_IDS_MAX_ENTRIES}`, 413);
            }
            if (raw.some((entry) => typeof entry !== "string")) {
              return err(`${key} must be an array of strings if provided`);
            }
            const ids = raw as string[];
            const longAt = ids.findIndex((entry) => entry.length > FLOW_VERSION_REF_ID_MAX_CHARS);
            if (longAt !== -1) {
              return err(
                `${key}[${longAt}] is ${ids[longAt]!.length} characters; the limit is ${FLOW_VERSION_REF_ID_MAX_CHARS}`,
                413,
              );
            }
            versionPatch[key] = ids;
          }
          // `displayName` is OPTIONAL on a patch, so it is validated only when
          // present -- but it used to reach `updateDraftVersion` with no
          // validation at all, which made this the loosest of the three writers
          // of a flow's model-facing `name` (#598). Checked before the
          // transaction, so a bad name cannot half-apply a patch.
          const uiMeta = body.uiMeta;
          if (body.displayName !== undefined) {
            const named = validDisplayName(body.displayName, scopedFlow(req, id) ? id : undefined);
            if ("error" in named) return named.error;
            // The NARROWED value goes on, so this cannot validate one string
            // and forward another: the validator trims, and maps a carried
            // blank name to "Untitled workflow".
            versionPatch.displayName = named.name;
          }
          const v = withOwnedFlowVersion(id, versionId, () => {
            // Compare and write while holding the same SQLite transaction, including layout.
            // Optional for older API clients; the shipped editor always supplies this token.
            if (body.expectedRevision !== undefined &&
                (typeof body.expectedRevision !== 'string' || editorVersion(getFlowVersion(versionId)!).editorRevision !== body.expectedRevision)) {
              throw new FlowVersionRequestError('This draft changed in another tab or conversation. Your edits are still here. Copy anything you want to keep, then discard and reload the latest draft before saving.', 409);
            }
            const updated = updateDraftVersion(versionId, versionPatch);
            // The content and its editor layout must commit together.
            if (uiMeta) upsertFlowVersionUiMeta(versionId, uiMeta);
            return editorVersion(updated);
          });
          // An edited live draft's schedule replaces the old one (Q-06).
          if (versionPatch.trigger !== undefined) refreshTrigger(id);
          return ok(v);
        }),
    },

    "/api/workflows/:id/versions/:versionId/discard": {
      // The way out of a draft that cannot be opened: throws the draft away.
      // Only a draft; the published version and locked history are kept.
      POST: (req) =>
        trapErrors(() => {
          const { id, versionId } = (req as RequestWithParams<{ id: string; versionId: string }>).params;
          if (!scopedFlow(req, id)) return versionNotInScope();
          withOwnedFlowVersion(id, versionId, () => discardDraftVersion(id, versionId));
          refreshTrigger(id);
          return ok({ discarded: true, versionId });
        }),
    },

    "/api/workflows/:id/versions/:versionId/readiness": {
      GET: (req) => trapErrors(() => {
        const { id, versionId } = (req as RequestWithParams<{ id: string; versionId: string }>).params;
        if (!scopedFlow(req, id)) return versionNotInScope();
        return ok(versionReadiness(id, versionId));
      }),
    },

    "/api/workflows/:id/versions/:versionId/lock": {
      POST: (req) =>
        trapErrors(() => {
          const { id, versionId } = (req as RequestWithParams<{ id: string; versionId: string }>).params;
          if (!scopedFlow(req, id)) return versionNotInScope();
          // Lock mutates the same row state DRAFT -> LOCKED, so the sidecar
          // (keyed on versionId) already follows. No copy needed; mentioned
          // here so future readers know that's by design.
          const locked = withOwnedFlowVersion(id, versionId, () => { assertVersionReady(id, versionId); return lockVersion(versionId); });
          const osWarnings = lockOsWarnings(locked.trigger);
          const warnings = secretLiteralWarnings(locked.trigger);
          return ok({ ...versionAsShown(locked), ...(osWarnings.length > 0 ? { osWarnings } : {}), ...(warnings.length ? { warnings } : {}) });
        }),
    },

    // ------------------------------------------------- per-version sample data
    // The version's `sampleData` map (stepName -> output) feeds the engine's
    // "test from here" path so a step's preceding outputs resolve without
    // re-running the chain. Editable per-step via this PATCH; the entire map
    // can be cleared via the DELETE below.
    //
    // DRAFT-only: locked versions are immutable to user edits. The repo
    // enforces; the route just surfaces errors with a clear message.
    "/api/workflows/:id/versions/:versionId/sample-data/:stepName": {
      PATCH: (req) =>
        trapErrors(async () => {
          const { id, versionId, stepName } = (
            req as RequestWithParams<{ id: string; versionId: string; stepName: string }>
          ).params;
          if (!scopedFlow(req, id)) return versionNotInScope();
          const badName = sampleStepNameRefusal(stepName);
          if (badName) return badName;
          // Bounded BEFORE the parse (#635). The per-entry cap below can only
          // run once `req.json()` has already materialized the caller's object
          // graph, in the one process that serves this API, the dashboard and
          // the agent runtime -- which is exactly what `readWriteBody` exists
          // to avoid.
          //
          // BEHAVIOUR CHANGE. The `.catch(() => ({}))` this replaces meant a
          // malformed or ABSENT body became `{}`, so `output` fell to `null`
          // and the step's entry was silently CLEARED with a 200. A body that
          // parsed to a non-object (`[1,2,3]`) did the same, and `null` or `5`
          // threw a TypeError that `trapErrors` turned into a 500. All four are
          // a 400 now. Sending `{}` still clears, which is the documented way
          // (`output: undefined` is the same as null) and what every shipped
          // caller and the existing test do -- but a request that said nothing
          // no longer deletes data.
          const read = await readWriteBody(req, SAMPLE_DATA_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          const body = read.body as { output?: unknown };
          // `output: null` clears the entry; `output: undefined` (missing
          // key) is the same as null. Anything else stores as the entry.
          const output = body.output === undefined ? null : body.output;
          // Soft cap: each step's serialized sample output. Prevents a typo
          // (or a pasted log dump) from bloating flow_version.sample_data
          // into multi-MB JSON we'd parse on every read. 256KB per entry is
          // enough for realistic test payloads (e.g., a Gmail message body)
          // and small enough to keep DB reads fast.
          if (output !== null) {
            const serialized = JSON.stringify(output);
            if (serialized.length > SAMPLE_DATA_ENTRY_MAX_BYTES) {
              return err(
                `sample output for "${stepName}" exceeds ${SAMPLE_DATA_ENTRY_MAX_BYTES} bytes (got ${serialized.length}); store large fixtures elsewhere and reference them by id`,
                413,
              );
            }
          }
          // A value the editor was shown as `[redacted]` and sent back unchanged keeps the stored one.
          const v = withOwnedFlowVersion(id, versionId, () => setSampleDataEntry(versionId, stepName, restoreShownSample(getFlowVersion(versionId), stepName, output)));
          return ok({ versionId: v.id, sampleData: versionAsShown(v).sampleData });
        }),
      DELETE: (req) =>
        trapErrors(() => {
          // Clear ALL sample-data entries on this version, for the editor's
          // "reset all" action. Not sugar over the per-step PATCH -- it
          // replaces the whole map rather than one key -- and it ignores
          // `stepName` entirely, which is why no name check runs here: no key
          // is written.
          const { id, versionId } = (
            req as RequestWithParams<{ id: string; versionId: string; stepName: string }>
          ).params;
          if (!scopedFlow(req, id)) return versionNotInScope();
          const v = withOwnedFlowVersion(id, versionId, () => replaceSampleData(versionId, null));
          return ok({ versionId: v.id, sampleData: versionAsShown(v).sampleData });
        }),
    },

    // Per-step sample INPUT (override applied during test-from-here runs).
    // Mirror of sample-data above but writes to the `sample_input`
    // column. Same DRAFT-only semantic and per-entry size cap.
    "/api/workflows/:id/versions/:versionId/sample-input/:stepName": {
      PATCH: (req) =>
        trapErrors(async () => {
          const { id, versionId, stepName } = (
            req as RequestWithParams<{ id: string; versionId: string; stepName: string }>
          ).params;
          if (!scopedFlow(req, id)) return versionNotInScope();
          const badName = sampleStepNameRefusal(stepName);
          if (badName) return badName;
          // Bounded before the parse, same cap and same behaviour change as
          // the sample-data PATCH above (#635).
          const read = await readWriteBody(req, SAMPLE_DATA_MAX_BODY_BYTES);
          if ("error" in read) return read.error;
          const body = read.body as { input?: unknown };
          // `input: null` clears; `input: undefined` (missing) same as null.
          // Anything else is stored; must be a plain object since it
          // replaces the step's `settings.input` shape at runtime.
          const input = body.input === undefined ? null : body.input;
          if (input !== null) {
            if (typeof input !== "object" || Array.isArray(input)) {
              return err(
                `sample input for "${stepName}" must be a JSON object (replaces settings.input at test time)`,
                400,
              );
            }
            const serialized = JSON.stringify(input);
            if (serialized.length > SAMPLE_DATA_ENTRY_MAX_BYTES) {
              return err(
                `sample input for "${stepName}" exceeds ${SAMPLE_DATA_ENTRY_MAX_BYTES} bytes (got ${serialized.length})`,
                413,
              );
            }
          }
          const v = withOwnedFlowVersion(id, versionId, () => setSampleInputEntry(
            versionId,
            stepName,
            input as Record<string, unknown> | null,
          ));
          return ok({ versionId: v.id, sampleInput: v.sampleInput });
        }),
    },

    // The per-flow CODE-step opt-in. Its own route, taking nothing but the
    // boolean: the permission is never a field on a body that also carries
    // other changes, so no generic flow update can grant or drop it by
    // accident, and granting it is always a deliberate, separate act.
    //
    // Deliberately NOT exposed through `manage_workflow`. The threat the gate
    // exists for is an untrusted LLM-authored FlowVersion, and a tool action
    // that let the model grant itself the permission would be the gate
    // granting its own exception.
    "/api/workflows/:id/code-steps": {
      POST: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          // An empty body is let through so it gets the `enabled` message
          // below, which says what to send, rather than a bare JSON error.
          const read = await readWriteBody(req, FLOW_WRITE_MAX_BODY_BYTES, { allowEmpty: true });
          if ("error" in read) return read.error;
          // Scope again after the body await (#846). A flow deleted while the
          // body was read used to reach the repo write and come back as that
          // function's own error, naming it (`setFlowCodeStepsEnabled: flow
          // not found (id=...)`); this answers the route's own 404 instead, the
          // body every other path gives a missing or foreign flow. No await
          // follows, so nothing can delete it between here and the write.
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const body = read.body as { enabled?: unknown };
          if (typeof body.enabled !== "boolean") {
            return err('enabled must be a boolean ({"enabled": true} permits CODE steps for this flow)', 400);
          }
          // Revoking does not unpublish the version. It takes the permission
          // away from the next publish, enable or run and from every later
          // fire (the trigger manager reads it when a delivery arrives, and
          // the refresh below drops the subscription), and it stops the
          // flow's queued, waiting and executing runs of a version with a
          // CODE step (#1426). The write and the stop are synchronous with no
          // await between them, and every run reads the grant again just
          // before the engine is sent the flow, so no run slips between them.
          const saved = setFlowCodeStepsEnabled(id, body.enabled, "user");
          if (!body.enabled) stopRunsOfRevokedCodeSteps(id);
          refreshTrigger(id);
          return ok(serializeFlow(saved));
        }),
    },

    // The per-flow read list (#1153): hosts an HTTP step's GET or HEAD may
    // reach without asking; a GET to any other host asks as a send. Its own
    // route taking only the list, for the reasons the CODE-step grant has
    // one, and likewise NOT exposed through `manage_workflow`: a model that
    // could list a host could carry data out in a query string to it, which
    // is the whole thing the list exists to stop.
    "/api/workflows/:id/read-hosts": {
      POST: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const read = await readWriteBody(req, FLOW_WRITE_MAX_BODY_BYTES, { allowEmpty: true });
          if ("error" in read) return read.error;
          // Scope again after the body await (#846), as /code-steps does.
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const body = read.body as { hosts?: unknown; expected?: unknown };
          if (!Array.isArray(body.hosts)) {
            return err('hosts must be an array of host names ({"hosts": ["api.example.com"]}; [] clears the list)', 400);
          }
          if (body.expected !== undefined && !Array.isArray(body.expected)) {
            return err("expected must be the list the edit started from, as an array of host names", 400);
          }
          let hosts: string[];
          let expected: string[] | null = null;
          try {
            hosts = normalizeReadHosts(body.hosts);
            const local = hosts.find((host) => localHostRefusal(host, opts.egressPolicy ?? "private-allowed") !== null);
            if (local) return err(`${local}: ${LOCAL_ADDRESS_REFUSAL} Jarvis could never read it, so it is not added to the list.`, 400);
            if (Array.isArray(body.expected)) expected = normalizeReadHosts(body.expected);
          } catch (e) {
            return err(e instanceof Error ? e.message : String(e), 400);
          }
          // Optional precondition: the list the editor started from. A tab
          // opened before another change would otherwise put back a host
          // someone removed meanwhile.
          const current = getFlowReadHosts(id)?.hosts ?? [];
          if (expected && JSON.stringify(expected) !== JSON.stringify(current)) {
            return err("the read list changed since this edit started; reload it and try again", 409);
          }
          setFlowReadHosts(id, hosts, "user");
          return ok(serializeFlow(getFlow(id)!));
        }),
    },

    "/api/workflows/:id/publish": {
      POST: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          // Default semantic: lock the latest draft and set it as published.
          // Body can override with `{ versionId }` for explicit selection.
          const read = await readWriteBody(req, FLOW_WRITE_MAX_BODY_BYTES, { allowEmpty: true });
          if ("error" in read) return read.error;
          const body = read.body as { versionId?: unknown };
          if (body.versionId !== undefined && (typeof body.versionId !== "string" || !body.versionId.trim())) {
            return err("versionId must be a non-empty string", 400);
          }
          const { flow, version } = publishFlowVersion(id, body.versionId);
          refreshTrigger(id);
          // A key typed into a step is stored in plain text and copied into every run.
          // Said at the moment it goes live; never a refusal (see secretLiteralWarnings).
          const warnings = secretLiteralWarnings(version.trigger);
          return ok({ flow: serializeFlow(flow), version: versionAsShown(version), ...(warnings.length ? { warnings } : {}) });
        }),
    },

    // -------------------------------------------------------------------- runs
    "/api/workflows/:id/run": {
      POST: (req) =>
        trapErrors(async () => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          // Pause holds and Kill stops: nothing starts, by hand either (Q-08).
          const held = manualStartRefusal();
          if (held) return err(held, 409);
          // `payload` is one run's trigger input, JSON.stringify'd into
          // `workflow_job.payload`, so this body was unbounded STORAGE, not
          // just parse cost (#649). It is the same kind of thing a resume
          // payload is, so it gets the same cap rather than the flow-write one
          // sized for `{ displayName, metadata }`.
          //
          // A body that is not JSON used to fall back to `{}` and start a
          // production run with an empty payload. It is now a 400: running
          // with input the caller did not send is worse than saying so.
          const read = await readWriteBody(req, WAITPOINT_RESUME_MAX_BODY_BYTES, { allowEmpty: true });
          if ("error" in read) return read.error;
          // Read again after the body await (#846), for the same race as the
          // PATCH route: a flow deleted meanwhile answered 400 "flow has no
          // published or draft version" from the snapshot taken before it. The
          // row is also the one version selection below reads
          // `published_version_id` from, so a publish that landed during the
          // await is the one this run uses rather than the stale pointer.
          const flow = scopedFlow(req, id);
          if (!flow) return err("flow not found", 404);
          if (Object.hasOwn(read.body, 'brief')) {
            let response: Response;
            try {
              const provider = requireWorkflowContext(opts.briefCapabilities, opts.briefWorkflowContext);
              if (provider.projectId !== callerProject(req)) return err('flow not found', 404);
              response = ok(provider.start(id, read.body), 202);
            } catch (e) {
              if (e instanceof WorkflowInspectionError) response = ok({ code: e.code }, e.status);
              else if (e instanceof WorkflowReadinessError || e instanceof CodeStepsRefusedError) response = ok({ code: 'not_ready' }, 409);
              else if (e instanceof Error && (e.message === 'workflow_removed' || e.message === 'workflow_purging')) response = ok({ code: e.message }, 409);
              else response = ok({ code: 'unavailable' }, 503);
            }
            response.headers.set('Cache-Control', 'no-store');
            return response;
          }
          const body = read.body as {
            environment?: unknown;
            triggeredBy?: unknown;
            stepNameToTest?: string;
            payload?: Record<string, unknown>;
            workItemId?: string;
          };
          // Linked work runs on the version and input frozen by its decision,
          // so no other field may accompany it.
          if (body.workItemId !== undefined) {
            if (typeof body.workItemId !== "string" || !body.workItemId) return err("workItemId must be a non-empty string", 400);
            if (Object.keys(body).some((key) => key !== "workItemId")) {
              return err("Linked work uses its accepted version and input; only workItemId is allowed", 400);
            }
            try { return ok(startWorkItemRun(body.workItemId, id), 202); }
            catch (e) { if (e instanceof WorkItemError) return err(e.message, e.status); throw e; }
          }
          // Both were cast and written straight to `flow_run`. A bad
          // `environment` then failed the column's CHECK as a 500, and
          // `triggeredBy` of any size went on to `workflow_effect.provenance`
          // and back to the model through `manage_workflow`'s run summaries.
          if (body.environment !== undefined && !isRunEnvironment(body.environment)) {
            return err("environment must be PRODUCTION or TESTING", 400);
          }
          if (
            body.triggeredBy !== undefined
            && (typeof body.triggeredBy !== "string" || body.triggeredBy.length > RUN_TRIGGERED_BY_MAX_CHARS)
          ) {
            return err(`triggeredBy must be a string of at most ${RUN_TRIGGERED_BY_MAX_CHARS} characters`, 400);
          }
          // Manual starts are capped: past this many of the owner's own runs
          // waiting in this project, a request is refused rather than queued
          // behind them for minutes. Trigger runs are not counted, so a
          // webhook backlog never refuses a run started by hand. Before any
          // run row exists, so nothing is left to clean up.
          let waiting = 0;
          try { waiting = countQueuedOwnerRuns(callerProject(req)); } catch { /* a probe failure must not stop the owner's run */ }
          if (waiting >= MAX_QUEUED_MANUAL_RUNS) {
            return new Response(JSON.stringify({
              error: `${waiting} runs you started are still waiting to start. Try again once some of them have run.`,
            }), {
              status: 429,
              headers: { "Content-Type": "application/json", "Retry-After": "30" },
            });
          }
          // Version selection:
          //   - Test-from-here (stepNameToTest set): prefer DRAFT. The user
          //     is iterating on step definitions + sample data in the editor,
          //     which mutates the draft; running the published version would
          //     test stale state.
          //   - Production runs: prefer PUBLISHED. Drafts are explicitly
          //     unverified; the trigger manager only fires production runs
          //     against published flows.
          const draftId = getLatestDraft(id)?.id ?? null;
          const versionId = body.stepNameToTest
            ? (draftId ?? flow.published_version_id ?? null)
            : (flow.published_version_id ?? draftId ?? null);
          if (!versionId) return err("flow has no published or draft version", 400);
          // Defence in depth, not the primary gate. Publish already refuses a
          // CODE step this flow was not opted into, so no PUBLISHED flow can
          // reach here without the grant and no working automation starts
          // failing. What this catches is the direct-run shortcut: an
          // unpublished draft asked to run once, which is still an authoring
          // moment with someone reading the reply.
          assertCodeStepsAllowed(id, versionId, "run");
          // For test-from-here runs, fetch the version's persisted sampleData
          // so the engine can populate preceding steps' outputs without
          // re-running them. The map is shared by all runs of this version --
          // editing it via the version PATCH route updates it for the next
          // test. Production runs (no stepNameToTest) ignore sampleData
          // entirely.
          let sampleData: Record<string, unknown> | undefined;
          let sampleInputOverride: Record<string, unknown> | undefined;
          if (body.stepNameToTest) {
            const ver = getFlowVersion(versionId);
            if (ver?.sampleData) sampleData = ver.sampleData;
            // Per-step sample input override: forwarded as a SINGLE
            // {stepName -> input} entry, not the whole map -- the engine
            // executor only applies the override for the step under
            // test, never for other steps even if they have an entry.
            // Keeping the wire payload narrow means a copy-paste error
            // in one step's sample input can't bleed into a different
            // step's test run.
            const override = ver?.sampleInput?.[body.stepNameToTest];
            if (override && typeof override === "object" && !Array.isArray(override)) {
              sampleInputOverride = { [body.stepNameToTest]: override as Record<string, unknown> };
            }
          }
          assertVersionReady(id, versionId, body.stepNameToTest ? {
            stepName: body.stepNameToTest,
            inputOverride: sampleInputOverride?.[body.stepNameToTest] as Record<string, unknown> | undefined,
          } : undefined);
          // One transaction: a crash between the two writes must not leave a
          // run QUEUED forever with no job behind it.
          const { environment, triggeredBy } = body;
          const run = getWorkflowDb().transaction(() => {
            const created = createFlowRun({
              flowId: id,
              flowVersionId: versionId,
              environment: environment ?? "PRODUCTION",
              triggeredBy,
              stepNameToTest: body.stepNameToTest,
              startTime: Date.now(),
            });
            enqueue({
              jobType: "RUN_FLOW",
              payload: {
                runId: created.id,
                payload: body.payload ?? {},
                ...(body.stepNameToTest ? { stepNameToTest: body.stepNameToTest } : {}),
                ...(sampleData ? { sampleData } : {}),
                ...(sampleInputOverride ? { sampleInputOverride } : {}),
              },
              flowRunId: created.id,
              flowId: id,
              flowVersionId: versionId,
              // No auto-retry: flow code with side effects (notify, send
              // email, hit API) would duplicate on retry. The user gets a
              // clear FAILED status and clicks Run again if they want.
              maxAttempts: 1,
            });
            return created;
          })();
          return ok(run, 202);
        }),
    },

    // The newest run of each workflow, most recent first, with the workflow's
    // name: "Recently run" in one read, and Today's "Recent activity" with
    // `?environment=PRODUCTION&topLevel=true` (its latest real run, so a test or
    // child run cannot hide it). One bounded read, not a list of every flow and
    // each flow's runs. Identity, status and time only; never step output.
    "/api/workflows/recent-runs": {
      GET: (req) =>
        trapErrors(() => {
          const params = new URL(req.url).searchParams;
          const environment = params.get("environment");
          if (environment !== null && !isRunEnvironment(environment)) return err("environment must be PRODUCTION or TESTING", 400);
          const topLevelParam = params.get("topLevel");
          if (topLevelParam !== null && topLevelParam !== "true" && topLevelParam !== "false") return err("topLevel must be true or false", 400);
          const topLevel = topLevelParam === "true";
          // Today's read keeps the listing page bounds it always had (5, up to
          // 100); every other read keeps Recently run's (6, up to 20).
          const today = environment === "PRODUCTION" && topLevel;
          const limit = today ? clampPage(params, 5).limit
            : Math.max(1, Math.min(20, Math.trunc(numParam(params.get("limit")) ?? 6)));
          return ok({ items: listRecentRunSummaries(callerProject(req), limit, {
            ...(environment ? { environment } : {}), ...(topLevel ? { topLevel } : {}) }) });
        }),
    },

    "/api/workflows/:id/runs": {
      GET: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          // BEHAVIOUR CHANGE (#729): a flow that does not exist used to answer
          // 200 with an empty page. It is a 404 now, the answer a flow in
          // another project gets, which an empty page would have told apart
          // from the 404 every other flow route gives a foreign id.
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const params = new URL(req.url).searchParams;
          const status = params.get("status") as FlowRunStatus | null;
          // Clamped the way the two listings above clamp (#609). #598 clamped
          // the listing it touched and left this one as a separate subject, and
          // it is the more expensive of the two to leave open: `listRuns` has no
          // bound of its own, and `rowToRun` parses each row's `steps` blob --
          // the whole captured output of every step -- and then runs two more
          // queries per row for its machine binding and cancellation. So
          // `limit=1e9` was an unbounded N+1, not one large SELECT. Before the
          // clamp a negative `limit` reached SQLite verbatim as well, where
          // `LIMIT -1` means no limit at all.
          //
          // Paging past the ceiling works -- `offset` has no upper bound -- and
          // it is now STABLE: `listRuns` orders by `created DESC, rowid DESC`
          // (#636), where it used to order by `created DESC` alone, a
          // millisecond timestamp with no tiebreak, so two runs created in the
          // same millisecond could be skipped or repeated across a page
          // boundary.
          //
          // `{ items, nextOffset }`, the shape of the `/readiness` sibling
          // (#652). This was a bare array, so a client had nothing to page
          // with and had to keep incrementing `offset` until a short page came
          // back. Same meaning as the sibling's: `nextOffset` is set when the
          // page came back full, so there may be more, and null when it did
          // not, so there is none. Its two consumers in `ui/`
          // (`useWorkflowsData.ts`, `useFlowRuns.ts`) changed with it.
          //
          // STILL OFFSET PAGING, on purpose. Under concurrent inserts an offset
          // page is unstable in any order -- a new newest-first run shifts
          // every later page down one, so the next page repeats the last item
          // of this one -- and only a keyset cursor fixes that. The natural key
          // is the pair `(created, rowid)`, but `flow_run` has a TEXT primary
          // key, so its `rowid` is implicit and `VACUUM` may renumber it, which
          // would silently invalidate a cursor a client holds; `id` is a nanoid
          // and not time-sortable. So a cursor needs its own stable column: its
          // own design, not a rename of this one.
          const { limit, offset } = clampPage(params, 50);
          const opts: { flowId: string; status?: FlowRunStatus; limit: number; offset: number } = {
            flowId: id,
            limit,
            offset,
          };
          if (status) opts.status = status;
          const graphs = new Map<string, FlowTriggerNode | undefined>();
          const items = listRuns(opts).map(run => { const shown = shownRun(run, graphs); return { ...boundedRunSteps(publicRun(shown)), failure: runFailure(shown), continuedFailures: continuedFailures(shown) }; });
          return ok({ items, nextOffset: items.length === limit ? offset + limit : null });
        }),
    },

    // Q-19: what Today's "Waiting on you" shows, and dismissing it.
    "/api/failures/open": {
      GET: req => trapErrors(() => ok(listOpenFailures(Date.now(), callerProject(req)))),
    },
    "/api/failures/dismiss": {
      POST: req => trapErrors(async () => {
        const read = await readWriteBody(req, 16384);
        if ('error' in read) return read.error;
        return ok({ dismissed: dismissFailures(read.body.keys, Date.now(), callerProject(req)) });
      }),
    },

    "/api/workflow-recovery": {
      GET: req => trapErrors(() => {
        const params = new URL(req.url).searchParams;
        return ok(listRunRecoveries(Number(params.get('limit') ?? '50'), params.get('cursor'), callerProject(req)));
      }),
    },
    "/api/workflow-runs/:runId/recovery": {
      GET: req => trapErrors(() => {
        const { runId } = (req as RequestWithParams<{ runId: string }>).params;
        if (!scopedRun(req, runId)) return err('run not found', 404);
        return ok({ recovery: getRunRecovery(runId) });
      }),
      POST: req => trapErrors(async () => {
        const { runId } = (req as RequestWithParams<{ runId: string }>).params;
        if (!scopedRun(req, runId)) return err('run not found', 404);
        const read = await readWriteBody(req, 8192);
        if ('error' in read) return read.error;
        const receipt = await decideRunRecovery(runId, read.body, { authority: opts.recoveryAuthority, via: 'dashboard', ...(opts.credentialResolver ? { credentials: opts.credentialResolver } : {}) });
        return ok({ receipt, recovery: getRunRecovery(runId) });
      }),
    },
    // Resolve the cross-run identity (HubSpot contact, notification
    // idempotencyKey) an uncertain effect still holds, after checking the
    // provider: mark_done if the write happened, release if it did not. The
    // same audited recovery receipt as the route above; never runs anything.
    "/api/workflow-runs/:runId/effects/:effectId/identity": {
      POST: req => trapErrors(async () => {
        const { runId, effectId } = (req as RequestWithParams<{ runId: string; effectId: string }>).params;
        if (!scopedRun(req, runId)) return err('run not found', 404);
        const read = await readWriteBody(req, 8192);
        if ('error' in read) return read.error;
        const { resolution, ...rest } = read.body;
        if (resolution !== 'mark_done' && resolution !== 'release') return err('resolution must be mark_done or release', 400);
        const receipt = await decideRunRecovery(runId, { ...rest, action: resolution, effectId }, { via: 'dashboard' });
        return ok({ receipt, recovery: getRunRecovery(runId) });
      }),
    },
    // #1261: what the dashboard needs to offer the decision below: each customer
    // onboarding of the run and the state of its two branches now.
    "/api/workflow-runs/:runId/onboarding": {
      GET: req => trapErrors(() => {
        const { runId } = (req as RequestWithParams<{ runId: string }>).params;
        const onboardings = runOnboardingOutcomes(callerProject(req), runId);
        return onboardings ? ok({ runId, onboardings }) : err('run not found', 404);
      }),
    },
    // #1243: a person's decision about a customer onboarding branch whose
    // outcome is unknown, after checking ClickUp or Drive: mark_done with the
    // created resource's ID or link, or release so a later run creates it.
    // Records the decision; never creates or runs anything.
    "/api/workflow-runs/:runId/effects/:effectId/onboarding": {
      POST: req => trapErrors(async () => {
        const { runId, effectId } = (req as RequestWithParams<{ runId: string; effectId: string }>).params;
        if (!scopedRun(req, runId)) return err('run not found', 404);
        const read = await readWriteBody(req, 8192);
        if ('error' in read) return read.error;
        if (Object.keys(read.body).some(k => !['branch', 'resolution', 'resource', 'note'].includes(k))) return err('Unexpected onboarding resolution field', 400);
        try {
          return ok(resolveOnboardingOutcome(callerProject(req), runId, { ...read.body, effectId } as Parameters<typeof resolveOnboardingOutcome>[2], 'dashboard'));
        } catch (e) {
          if (e instanceof OnboardingResolutionError) return err(e.message, e.status);
          throw e;
        }
      }),
    },
    "/api/workflow-runs/:runId/effects": {
      GET: (req) => trapErrors(async () => {
        const { runId } = (req as RequestWithParams<{ runId: string }>).params;
        const run = scopedRun(req, runId);
        if (!run) return err('run not found', 404);
        const { listWorkflowEffects } = await import('../db/repos/workflow-effect');
        // A generated password or an old webhook credential a step sent on is not shown here either.
        const scrub = runScrubber(run, getFlowVersion(run.flowVersionId)?.trigger);
        return ok({ runId, effects: scrubValue(listWorkflowEffects(runId), scrub), children: listChildRuns(runId), recovery: getRunRecovery(runId) });
      }),
    },

    "/api/workflow-runs/:runId": {
      GET: (req) =>
        trapErrors(() => {
          const { runId } = (req as RequestWithParams<{ runId: string }>).params;
          const run = scopedRun(req, runId);
          // The delivery that started it (Q-06): which trigger, when it was due, how late.
          const shown = run ? shownRun(run) : null;
          return shown ? ok({ ...boundedRunSteps(publicRun(shown)), fire: fireForRun(runId), recovery: getRunRecovery(runId), failure: runFailure(shown), continuedFailures: continuedFailures(shown) }) : err("run not found", 404);
        }),
    },

    // Q-06: what became of each scheduled time, webhook delivery, event and
    // continuation: started (with its run's state), delayed, missed, blocked,
    // skipped, or stopped when the workflow was turned off, with how many
    // repeats each absorbed. Newest first; pass `next` back as `cursor` for
    // the older page.
    "/api/workflows/:id/fires": {
      GET: (req) =>
        trapErrors(() => {
          const { id } = (req as RequestWithParams<{ id: string }>).params;
          if (!scopedFlow(req, id)) return err("flow not found", 404);
          const params = new URL(req.url).searchParams;
          const limit = Number(params.get("limit") ?? "50");
          return ok(pageFlowFires(id, { limit, cursor: params.get("cursor") }));
        }),
    },

    // Webhook ingress. Path is /api/webhooks/:flowId.
    "/api/webhooks/:flowId": {
      POST: (req) =>
        trapErrors(async () => {
          if (!opts.triggerManager) return err("webhooks are not enabled in this build", 503);
          const { flowId } = (req as RequestWithParams<{ flowId: string }>).params;
          return opts.triggerManager.webhookManager().handleRequest(flowId, req);
        }),
      // Allow GET too -- some providers (Slack, GitHub URL verification) probe
      // with GET first. The webhook manager treats any method the same.
      GET: (req) =>
        trapErrors(async () => {
          if (!opts.triggerManager) return err("webhooks are not enabled in this build", 503);
          const { flowId } = (req as RequestWithParams<{ flowId: string }>).params;
          return opts.triggerManager.webhookManager().handleRequest(flowId, req);
        }),
    },

    "/api/workflow-inputs": {
      GET: req => trapErrors(() => {
        const refused = decisionsRefusal(); if (refused) return refused;
        // `limit` bounds the pending requests listed; `pendingTotal` counts them all, so a count never depends on the page.
        const raw = new URL(req.url).searchParams.get('limit');
        if (raw !== null && (!/^[0-9]{1,6}$/.test(raw) || Number(raw) < 1 || Number(raw) > HUMAN_INPUT_LIST_MAX)) return err(`limit must be a whole number from 1 to ${HUMAN_INPUT_LIST_MAX}`, 400);
        const project = callerProject(req), { requests, pendingTotal } = humanInputQueue(project, { limit: raw === null ? HUMAN_INPUT_LIST_DEFAULT : Number(raw) });
        // Polled every few seconds: the cursor is an ids-only indexed read, not a second outcome lookup.
        return ok({ requests, pendingTotal, historyCursor: humanInputHistoryCursor(project) });
      }),
    },
    "/api/workflow-inputs/history": {
      GET: req => trapErrors(() => {
        const refused = decisionsRefusal(); if (refused) return refused;
        try { return ok(humanInputHistory(callerProject(req), new URL(req.url).searchParams.get('cursor'))); }
        catch (error) { if (error instanceof Error && error.message === 'Invalid history cursor') return err(error.message, 400); throw error; }
      }),
    },
    "/api/workflow-inputs/:id": {
      GET: req => trapErrors(() => {
        const refused = decisionsRefusal(); if (refused) return refused;
        const { id } = (req as RequestWithParams<{ id: string }>).params;
        const request = getHumanInput(callerProject(req), id);
        return request ? ok({ request }) : err('Request not found', 404);
      }),
      POST: req => trapErrors(async () => {
        const refused = decisionsRefusal(); if (refused) return refused;
        const { id } = (req as RequestWithParams<{ id: string }>).params;
        // This authenticated route is intentionally outside the public webhook prefix.
        // Counted in bytes while it streams in, so a chunked body cannot be buffered whole first.
        const read = await readBoundedText(req, HUMAN_INPUT_MAX_BODY_BYTES);
        if (!read.ok) return read.reason === 'too_large' ? err('Response too large', 413) : err('failed to read request body');
        const raw = read.text;
        let body: unknown; try { body = JSON.parse(raw); } catch { return err('Invalid JSON', 400); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Response object required', 400);
        const { status, ...result } = resolveHumanInput(callerProject(req), id, body as Record<string, unknown>);
        return Response.json(result, { status });
      }),
    },
    // Acknowledges a failed or withdrawn outcome so it leaves Needs you. Same
    // signed-in, project-scoped route family and request generation as the response above.
    "/api/workflow-inputs/:id/dismiss": {
      POST: req => trapErrors(async () => {
        const refused = decisionsRefusal(); if (refused) return refused;
        const { id } = (req as RequestWithParams<{ id: string }>).params;
        const read = await readBoundedText(req, HUMAN_INPUT_DISMISS_MAX_BODY_BYTES);
        if (!read.ok) return read.reason === 'too_large' ? err('Response too large', 413) : err('failed to read request body');
        const raw = read.text;
        let body: unknown; try { body = raw ? JSON.parse(raw) : {}; } catch { return err('Invalid JSON', 400); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Response object required', 400);
        const { status, ...result } = dismissHumanInput(callerProject(req), id, Date.now(), (body as Record<string, unknown>).generation);
        return Response.json(result, { status });
      }),
    },
    "/api/workflow-runs/:runId/cancel": {
      POST: (req) =>
        trapErrors(() => {
          const { runId } = (req as RequestWithParams<{ runId: string }>).params;
          const run = scopedRun(req, runId);
          if (!run) return err("run not found", 404);
          // Acknowledgement closes the durable dispatch fence. It does not
          // claim that an already-dispatched remote effect was rolled back.
          // The ids of the cards it closed are for the daemon's surfaces, not this answer.
          const { closedApprovalIds: _closed, ...result } = cancelFlowRun(run.id);
          return ok({ ok: true, ...result });
        }),
    },

    // Active waitpoints for a flow run. Used by the dashboard's paused-run
    // callout so it can surface real resume URLs ("POST to
    // /api/webhooks/waitpoints/<id>") instead of pointing at the steps JSON.
    "/api/workflow-runs/:runId/waitpoints": {
      GET: (req) =>
        trapErrors(() => {
          const { runId } = (req as RequestWithParams<{ runId: string }>).params;
          const run = scopedRun(req, runId);
          if (!run) return err("run not found", 404);
          const children = listChildRuns(runId);
          const waitpoints = listWaitpointsByFlowRun(runId, /* resumed */ false).map((wp) => ({
            id: wp.id,
            stepName: wp.stepName,
            type: wp.type,
            resumeDateTime: wp.resumeDateTime,
            created: wp.created,
            ...(children.some(child => child.waitpointId === wp.id)
              ? { child: children.find(child => child.waitpointId === wp.id) }
              // A HOLD is released by Jarvis on Resume, a DEFER when its flow
              // has room for its card; never by a URL (Q-08, #1039).
              : { resumeUrl: wp.type === "HOLD" || wp.type === "DEFER" || getWorkflowDb().query('SELECT request_id FROM workflow_human_wait WHERE waitpoint_id=?').get(wp.id) ? null : `/api/webhooks/waitpoints/${wp.id}` }),
          }));
          return ok({ runId, waitpoints });
        }),
    },
  };
}

/**
 * Surface representation of a flow row for the API. Parses metadata JSON and
 * presents booleans where the row uses 0/1.
 *
 * `displayName` is inlined from the flow's latest version (published if
 * available, otherwise latest draft) so list-view clients (the workflows
 * room, the flow_ref picker in the editor) don't have to do a per-flow
 * follow-up fetch just to render a name. The lookup is two indexed SELECTs
 * per flow; the GET /api/workflows handler caps at 100 by default, so the
 * extra round-trip is in the low milliseconds even on cold cache.
 */
function serializeFlow(row: ReturnType<typeof getFlow> | NonNullable<ReturnType<typeof getFlow>>) {
  if (!row) return null;
  const versionId = row.published_version_id ?? getLatestDraft(row.id)?.id ?? null;
  const version = versionId ? getFlowVersion(versionId) : null;
  return {
    id: row.id,
    externalId: row.external_id,
    projectId: row.project_id,
    status: row.status,
    publishedVersionId: row.published_version_id,
    displayName: version?.displayName ?? null,
    metadata: parseFlowMetadata(row),
    // What Today's time saved counts per successful run: the owner's number
    // when set, else this estimate from the steps of the version shown here.
    timeSavedPerRun: row.time_saved_per_run,
    estimatedTimeSavedPerRun: version ? estimateMinutesPerRun(version.trigger) : null,
    // Surfaced so the dashboard can show that this flow may run CODE and,
    // when `grantedBy` is `upgrade`, that the permission was inherited from a
    // flow that already ran one rather than chosen. A grant nobody can see is
    // not much better than no gate at all.
    codeSteps: {
      enabled: flowCodeStepsEnabled(row),
      grantedBy: row.code_steps_grant,
      grantedAt: row.code_steps_granted_at,
    },
    // #1153: the hosts this flow's HTTP reads may reach without asking, and
    // whether a person or the upgrade wrote them.
    readHosts: readHostsOfRow(row as unknown as Record<string, unknown>),
    created: row.created,
    updated: row.updated,
  };
}

function numParam(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Ceiling every listing in this file clamps its `limit` to.
 *
 * `actions/tools/manage-workflow.ts` clamps `list_runs` to the same number so a
 * model and an HTTP caller cannot ask for different amounts of work. It keeps
 * its own copy rather than importing this one: that tool has no business
 * importing the route module, and nothing enforces the equality -- so if this
 * moves, move `LIST_RUNS_MAX_LIMIT` with it.
 */
const LISTING_MAX_LIMIT = 100;

/**
 * A listing's `limit` and `offset`, clamped. Three listings were doing this
 * inline with the same expression and a different default, which is three
 * chances for them to drift apart (#609 found the third had not been done at
 * all). `Math.trunc` is what absorbs a fractional, negative or `NaN` parameter
 * before it reaches SQLite, where `LIMIT -1` means no limit.
 */
function clampPage(params: URLSearchParams, defaultLimit: number): { limit: number; offset: number } {
  return {
    limit: Math.max(1, Math.min(LISTING_MAX_LIMIT, Math.trunc(numParam(params.get("limit")) ?? defaultLimit))),
    offset: Math.max(0, Math.trunc(numParam(params.get("offset")) ?? 0)),
  };
}

/** Why an OAuth2 row's refresh cannot work, as `CredentialResolver.refreshProblem` says it. */
type RefreshProblem = NonNullable<ReturnType<CredentialResolver["refreshProblem"]>>;

/**
 * An OAuth2 row's status plus why its refresh cannot work, when it carries
 * refresh details and the resolver knows they do not (a refresh refused or
 * unanswered, or a token URL this install never connects to).
 */
function withRefreshProblem(
  status: ReturnType<typeof pastedOAuth2Status>,
  problem: RefreshProblem | null | undefined,
): (NonNullable<ReturnType<typeof pastedOAuth2Status>> & { refreshProblem?: RefreshProblem }) | null {
  return status && status.refreshable && problem ? { ...status, refreshProblem: problem } : status;
}

/**
 * Soft validation: connection `value` must contain the fields a piece will
 * read for the given `type`. Returns an error message string on mismatch,
 * or null if the shape looks plausible. Catches user mistakes at the API
 * boundary instead of at flow-run time.
 *
 * `CUSTOM_AUTH` is intentionally permissive (per-piece schema; the engine
 * validates against the piece's auth.props at run time).
 */
function validateConnectionValueShape(
  type: AppConnectionType,
  value: Record<string, unknown>,
): string | null {
  const has = (key: string): boolean =>
    typeof value[key] === "string" && (value[key] as string).length > 0;
  switch (type) {
    case "OAUTH2":
    case "PLATFORM_OAUTH2":
    case "CLOUD_OAUTH2":
      if (!has("access_token")) return `${type}: value.access_token is required`;
      return null;
    case "BASIC_AUTH":
      if (!has("username") || !has("password"))
        return "BASIC_AUTH: value.username + value.password are required";
      return null;
    case "SECRET_TEXT":
      // The engine hands a piece `value.secret_text` (upstream's shape,
      // connection-resolver.ts); a `secret` or `value` key reached the piece as
      // undefined (#1153).
      if (!has("secret_text"))
        return "SECRET_TEXT: value.secret_text is required";
      return null;
    case "CUSTOM_AUTH":
    case "NO_AUTH":
      return null;
    default:
      return null;
  }
}

/**
 * A run as the dashboard is shown it: no generated password and no webhook
 * credential header, also in rows stored before the trigger withheld them
 * (`runAsShown`). Read side only; the stored row is not rewritten. `graphs`
 * caches each version's graph across a page of runs.
 */
function shownRun(run: FlowRun, graphs = new Map<string, FlowTriggerNode | undefined>()): FlowRun {
  if (!graphs.has(run.flowVersionId)) graphs.set(run.flowVersionId, getFlowVersion(run.flowVersionId)?.trigger);
  return runAsShown(run, graphs.get(run.flowVersionId));
}
