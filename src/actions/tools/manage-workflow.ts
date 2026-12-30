import { noteExecutionRef } from '../progress-context';
import { draftRevision, stepNameRefusal, updateSavedDraft } from './workflow-draft-update';
import { workflowSafeguards } from '../../workflows/runtime/workflow-safeguards';
import { decideRunRecovery, getRunRecovery } from '../../workflows/runtime/recovery';
import { getWorkflowDb } from '../../workflows/db';
import { assistantWebhookSecretRefusal } from '../../workflows/runner/triggers/webhook-secret';
import { secretLiteralWarnings } from './secret-literals';
import { redactFailedStepMessage, runAsShown, versionAsModelSees } from '../../workflows/runtime/step-credentials';
import { resolveOnboardingOutcome } from '../../workflows/runtime/onboarding-service';
import { onboardingResource } from '../../workflows/runtime/customer-onboarding';
import { randomUUID } from 'node:crypto';
/**
 * Manage Workflow Tool — chat-driven workflow CRUD + run management.
 *
 * Replaces the legacy `manage_workflow` tool that was deleted alongside the
 * old engine. This version drives the new activepieces-based runtime through
 * its repos / queue directly (in-process; no HTTP round-trip).
 *
 * Actions:
 *   list                   flows, newest first, bounded by a character budget
 *                          ({ returned, total, truncated, flows })
 *   update                 validate and patch an existing selected draft in place
 *   get                    detail view of a flow + its latest version
 *   run                    queue a flow run, optionally with a payload
 *   create                 create an empty flow with a manual trigger
 *   enable / disable       toggle flow status
 *   publish                lock the latest draft and set as published_version
 *   delete                 remove a flow
 *   list_runs              recent runs for a flow (or globally)
 *   get_run                run detail with step outputs
 *
 * Flow references accept either a display name (case-insensitive) or an id.
 * Runs are referenced strictly by id.
 */

import { createHash } from "node:crypto";
import type { ToolDefinition } from "./registry.ts";
import type { TriggerManager } from "../../workflows/runner/triggers/manager.ts";
import type { PieceLookup } from "../../workflows/runtime/piece-catalog.ts";
import type { ComposerLlmClient } from "./workflow-composer.ts";
import { composePersistedFlow, type LibraryInstaller, type PersistedComposeDeps } from "./persisted-workflow-composer.ts";
import { recheckJobContract, type JobContract } from "./job-contract.ts";
import { getWorkflowComposition, latestSetupComposition, composedFlowId, compositionInProgress } from "../../workflows/db/repos/workflow-composition.ts";

/**
 * Minimal tool-registry shape the composer surfaces in its planner prompt.
 * Lists names + tool descriptions; doesn't drive execution. Kept inline
 * instead of importing the deleted legacy `PieceToolRegistry` type.
 */
export interface ComposerToolRegistry {
  listNames(category?: string): string[];
  /**
   * Optional richer listing: each tool with its parameter schema. When present
   * the composer surfaces required params to the LLM and validates them, so a
   * `jarvis-tool:invoke` step can't omit a tool's required param (e.g. `action`)
   * and 500 at runtime. Falls back to `listNames` when not provided.
   */
  listDetailed?(category?: string): ComposerToolSpec[];
}
import {
  createFlow,
  getFlow,
  getFlowInProject,
  listFlows,
  listAllFlows,
  parseFlowMetadata,
  updateFlowStatus,
  type FlowRow,
} from "../../workflows/db/repos/flow.ts";
import {
  createDraftVersion,
  getFlowVersion,
  getLatestDraft,
  type FlowTriggerNode,
} from "../../workflows/db/repos/flow-version.ts";
import { publishFlowVersion } from "../../workflows/db/repos/flow-publication.ts";
import { compileWorkflow } from '../../workflows/runtime/workflow-readiness';
import { workflowReadinessServices } from '../../workflows/db/repos/readiness-services';
import { assertVersionReady, versionReadiness } from '../../workflows/db/repos/flow-readiness';
import { stopRunsOfTurnedOffFlow } from '../../workflows/db/repos/flow-turn-off';
import { deleteWorkflow } from '../../workflows/db/repos/flow-deletion';
import { listFlowFires } from '../../workflows/db/repos/trigger-fire';
import { bindingChangesToAccept } from '../../workflows/db/repos/binding-pins';
import { assertCodeStepsAllowed } from "../../workflows/db/repos/flow-code-steps.ts";
import { manualStartRefusal } from "../../workflows/runtime/emergency-hold.ts";
import {
  createFlowRun,
  getFlowRunInProject,
  listRuns,
  type FlowRun,
} from "../../workflows/db/repos/flow-run.ts";
import { DEFAULT_IDS } from "../../workflows/db/schema.ts";
import { enqueue } from "../../workflows/db/repos/job-queue.ts";
import { RUN_FLOW } from "../../workflows/runner/handler.ts";
import {
  flowOsWarnings,
  osCheckContextFor,
  type ExecutionTarget,
} from "../../util/execution-environment.ts";
import type {
  ComposedFlow,
  ComposerLibraryEntry,
  ComposerSpecialistRole,
  ComposerToolSpec,
} from "./workflow-composer.ts";
import { forCard } from "../../util/card-text.ts";
import { wrapUntrusted } from "../../roles/untrusted.ts";
import { nameTooLongMessage, workflowNameProblem } from "../../workflows/display-name.ts";

export interface ManageWorkflowDeps {
  /** When provided, a refresh is fired after status / publish / delete so cron+webhook+event subs reconcile. */
  triggerManager?: TriggerManager;
  /** Required for the `compose` action: lets the LLM build a draft flow from a description. */
  llm?: ComposerLlmClient;
  /** Required for the `compose` action: catalog of pieces the LLM can pick from. */
  pieceRegistry?: PieceLookup;
  /**
   * Optional. When provided, the composer surfaces the names of registered
   * Jarvis tools so the LLM can wire `jarvis-tool { toolName: '...' }` correctly
   * for asks like "send a Gmail" or "search the vault".
   */
  toolRegistry?: ComposerToolRegistry;
  /**
   * Optional. When provided, the composer lists the valid specialist sub-agent
   * roles in its prompt and rejects a `jarvis-agent:delegate` step whose `role`
   * isn't one of them. A thunk (not a snapshot) so it reflects specialists
   * discovered after this tool is constructed. See ComposeDeps.specialistRoles.
   */
  specialistRoles?: () => ComposerSpecialistRole[];
  /**
   * Optional. Compact index of the community piece library. When provided,
   * the composer's tool loop can search it and suggest installs (surfaced as
   * `suggestedInstalls` when setup remains unavailable) instead of forcing a request
   * through the wrong piece when the right one just isn't installed yet.
   *
   * OMIT on a host-managed install: the whole catalog is already present, so
   * the only pieces this index could ever surface as "not installed" are the
   * ones whose metadata extraction failed on the HOST -- which the user
   * cannot install and cannot fix. Omitting it also drops the suggest-install
   * wording from this tool's description and from the composer's prompt.
   */
  library?: ComposerLibraryEntry[];
  installLibraryPiece?: LibraryInstaller;
  /**
   * Optional. The machines a composed step can execute on -- the enrolled
   * sidecars plus the brain's own host. When provided, the composer knows
   * which OS it is writing commands for instead of guessing (the `notepad.exe`
   * composed for a Mac-only fleet), and rejects a step bound to an OS nothing
   * here runs. A thunk, not a snapshot: sidecars enroll, connect, and report
   * their OS long after this tool is constructed.
   */
  executionTargets?: () => ExecutionTarget[];
  /**
   * The workflow project every action acts in (#844): what `list` and
   * `list_runs` show, what `create` and `compose` write to, and the only
   * project a flow or run id is resolved in. One source, so a listing and a
   * resolve-by-id can never disagree about scope -- the defect #692 fixed for
   * the connections routes and #729 for the flow, version and run routes, on
   * the model-facing path.
   *
   * A thunk with no argument because this tool has no request to read a
   * project from. Unset in production, which resolves to
   * `DEFAULT_IDS.project`: the same answer `callerProjectId` gives every HTTP
   * request in production (`workflows/api/routes.ts`), and the project this
   * tool already wrote to before #844 -- `createFlow()` with no project, and
   * `listFlows(undefined)` -- so for a single-project store the only thing
   * that changes is that a foreign id is no longer found.
   *
   * NOT YET RIGHT FOR A WORKFLOW CALLER, and stated because the gap is
   * invisible from here. A workflow reaches this tool two ways: a
   * `jarvis-tool` invoke step calls it by name (`toolsInvoke` in
   * `workflows/runtime/service-backends.ts`), and a `jarvis-agent` step's
   * sub-agent can call it (see `framedForModel` below). Either way its
   * project should be its run's. No ambient context carries the run to a
   * tool's `execute` today (the machine scope carries a sidecar policy, the
   * execution scope a checkpoint, the LLM origin only the word "workflow"),
   * so such a call acts in this project too. Harmless while there is one
   * project; the day there are more, that run context is what has to be
   * added, and `withWorkflowMachineBinding` in service-backends, which wraps
   * both paths with the run in hand, is where it would be entered.
   */
  callerProjectId?: () => string;
}

export function createManageWorkflowTool(deps: ManageWorkflowDeps = {}): ToolDefinition {
  // No library index => the composer has no search_library tool and can never
  // return suggestedInstalls, so the paragraph describing them is dropped
  // rather than left as advice the agent cannot act on. A host-managed
  // install is the case that matters: the daemon withholds the library there
  // because the whole catalog is already present and the install API is gone,
  // and "ask the user to install it from the Library page" would be a
  // dead-end instruction.
  const hasLibrary = (deps.library?.length ?? 0) > 0;
  /**
   * What a compose / continue_setup / create call would install: its
   * `install` IDs the catalog does not already have, narrowed by a pin. Null
   * when the call installs nothing at all. The stored setup decides a
   * continue_setup: it installs nothing into a saved draft, an unknown or
   * completed setup, one with a live attempt (refused), or one started with
   * install_missing: false that this call does not override. A failed read
   * throws, and the caller escalates the gate to a card.
   */
  const plannedInstalls = (params: Record<string, unknown>): { pending: string[]; workflowName?: string } | null => {
    const action = String(params.action ?? "");
    if (action === "create" && !(typeof params.description === "string" && params.description.trim())) return null;
    let ids: string[];
    try { ids = requestedInstalls(params.install); } catch { return null; }
    if (!ids.length || params.install_missing === false || !deps.installLibraryPiece || !hasLibrary) return null;
    let workflowName = typeof params.name === "string" && params.name.trim() ? params.name : undefined;
    if (action === "continue_setup") {
      const chain = setupChain(String(params.composition_id ?? ""), deps.callerProjectId?.() ?? DEFAULT_IDS.project);
      if (!chain || chain.flowId || chain.current.state === "VALIDATED" || compositionInProgress(chain.current)) return null;
      if (params.install_missing === undefined && chain.installMissing === false) return null;
      workflowName = chain.current.specification.name;
    }
    const pin = Array.isArray(params.pinned_installs) ? params.pinned_installs : null;
    const pending = ids.filter(id => {
      const entry = deps.library!.find(e => e.id === id);
      return (!entry || !deps.pieceRegistry?.get(entry.npmPackage)) && (!pin || pin.includes(id));
    });
    return { pending, ...(workflowName ? { workflowName } : {}) };
  };
  return {
    name: "manage_workflow",
    description: [
      "Create, run, and manage the user's Jarvis workflows (automations).",
      "compose { name, description } builds the requested graph. Preserve every requirement; never substitute a diagnostic-only scaffold.",
      "Save supported graphs as Setup required. Use continue_setup for answers; connect accounts securely in Connected workspace.",
      "Use real schemas; never invent IDs or credentials. Notifications use dashboard. If needed, verify browser tools, computer, permissions and login for an authorized alternative.",
      "Composed flows are DISABLED; publish enables them and requires user confirmation. Draft-only limits do not ban future actions.",
      "create requires empty: true for an explicitly blank canvas; otherwise compose.",
      "update repairs the saved draft, or a new draft of the live version (get revision first); never compose a replacement.",
      "CODE steps: publish/enable/run are REFUSED without user permission for that flow; no tool action grants it. Never bypass.",
      "validate_fixtures: local synthetic tests of the saved draft; mock auth, no network or installs. Page to nextCursor:null.",
      ...(hasLibrary ? [deps.installLibraryPiece ? "A missing Library connector returns setup.continueWith with install; call it so the user approves that install under software-install Authority. install_missing:false opts out. Account connection is separate." : "Relay suggestedInstalls from the Library page; retry after installation, never unchanged."] : []),
    ].join("\n"),
    category: "automation",
    /**
     * This tool's THROW paths carry outside text, so the dispatch frames a
     * failure as data before the model reads it (#608). The matching half of
     * `framedForModel` below, which frames the nine actions that RETURN.
     *
     * The three that matter are `run`, `enable` and `publish`:
     * `assertVersionReady` raises a `WorkflowReadinessError` whose message
     * interpolates `i.node`, a step name read back out of the stored graph
     * (`workflows/db/repos/flow-readiness.ts`), and `assertCodeStepsAllowed`
     * raises `refusalMessage(flowId, intent, stepNames)` from the same graph
     * (`workflows/db/repos/flow-code-steps.ts`). Those names are written by the
     * composer LLM or by a `POST /api/workflows/:id/versions` body -- the same
     * writer class as the `metadata` #598 capped.
     *
     * Declared for the WHOLE tool rather than for those three actions, which is
     * the same rule #559 set and #598 followed for the returns: framing that
     * depends on which branch a tool took is the hazard, not the fix. A
     * parameter error pays a preamble it does not need; that is the cost of not
     * having the frame depend on a code path.
     *
     * WHAT THIS DOES NOT DO: #608's framing does not make the tool throw
     * anything different, which is why the ~15 `rejects.toThrow` assertions
     * across `manage-workflow.test.ts`, `flow-code-steps.test.ts` and
     * `workflow-readiness.test.ts` are untouched, and why `trapErrors` in
     * `workflows/api/routes.ts` still maps a `WorkflowReadinessError` to its own
     * 4xx with the raw `e.message`.
     *
     * This used to say the message is "byte-identical", and since #633 that is
     * no longer true of a `WorkflowReadinessError`: its constructor now names at
     * most 10 issues and cuts each one's `node`, `path` and `message`, so a
     * refusal from a wide graph or one with long node names is SHORTER than the
     * text #608 framed. None of those assertions moved -- every fixture behind
     * them produces exactly one issue, with a node of 7 characters at most --
     * but the claim belonged to #608's framing, not to the message's content,
     * and it is corrected here rather than left to mislead the next reader.
     * Framing a throw by catching it and returning
     * the text -- the shape #607 assumed this fix would take -- would have turned
     * a failure into a success value for every caller, including the workflow
     * runtime, where a rejection is how a step is marked failed. Framing at the
     * model boundary instead costs none of that.
     */
    failureIsOutsideContent: true,
    parameters: {
      action: {
        type: "string",
        description: "What to do.",
        enum: ["compose", "continue_setup", "create", "update", "list", "get", "validate_fixtures", "run", "enable", "disable", "publish", "delete", "list_runs", "get_run", "resolve_effect", "resolve_onboarding"],
        required: true,
      },
      flow: {
        type: "string",
        description: "Name or ID; required for get/run/enable/disable/publish/delete; optional list_runs filter.",
        required: false,
      },
      view: { type: "string", enum: ["definition", "validation"], description: "get: paged JSON; join all page content to nextCursor:null.", required: false },
      version_id: { type: "string", description: "get/update: version", required: false },
      cursor: { type: "string", description: "get/validate_fixtures: prior nextCursor", required: false },
      expected_revision: { type: "string", description: "update: from get", required: false },
      patches: { type: "array", items: { type: "object", properties: { op: { type: "string", enum: ["add", "replace", "remove"] }, path: { type: "string" }, value: {} }, required: ["op", "path"] }, description: "update: JSON Patch on trigger", required: false },
      name: {
        type: "string",
        description: "Display name: compose/create/update.",
        required: false,
      },
      fixture_input: { type: "object", description: "validate_fixtures: routing/JSON setup/cases (tool guide).", required: false },
      payload: {
        type: "object",
        description: "run: trigger input.",
        required: false,
      },
      run_id: {
        type: "string",
        description: "get_run: ID from run/list_runs.",
        required: false,
      },
      // resolve_effect: the system prompt's tool guide (roles/tool-guide.ts)
      // explains these, and a blocked run's error names the effect, so the
      // schema stays short (#504 budget).
      effect_id: { type: "string", description: "resolve_effect: wfe_ ID", required: false },
      resolution: { type: "string", enum: ["mark_done", "release"], description: "resolve_effect: happened or not", required: false },
      note: { type: "string", description: "resolve_effect: what the user checked", required: false },
      branch: { type: "string", enum: ["clickup", "drive"], description: "resolve_onboarding", required: false },
      resource: { type: "string", description: "resolve_onboarding mark_done: ID or link", required: false },
      description: {
        type: "string",
        description:
          "compose: the user's complete request, including trigger, outputs and restrictions.",
        required: false,
      },
      composition_id: {
        type: "string", description: "continue_setup: prior compositionRecordId.", required: false,
      },
      answers: {
        type: "object", description: "continue_setup: new non-secret setup answers; retains prior answers.", required: false,
      },
      install_missing: {
        type: "boolean",
        description: "Offer to install needed Library connectors (default true); false never installs. No account connection or execution.",
        required: false,
      },
      install: {
        type: "string",
        description: "compose/continue_setup: comma-separated Library IDs to install first, from setup.continueWith (max 3). The user approves them.",
        required: false,
      },
      contract: {
        type: "object",
        description:
          "compose: explicit future-run constraints, known schemas only. trigger {kind,cron,every,timezone,eventType,piece,trigger}; timezone only when the person names one (a bare time is Jarvis's zone: omit it); sources/outputs [{notify:{channels}}|{tool,params}|{piece,action,target}]; recipients; forbidden {effects,pieces,actions,tools,channels,agents}; review. Unknown choices stay in description.",
        required: false,
      },
      limit: {
        type: "number",
        description: "Cap for list_runs (default 25).",
        required: false,
      },
      empty: {
        type: "boolean",
        description:
          "create: explicitly blank canvas only; otherwise compose. Default false.",
        required: false,
      },
    },
    /**
     * Per-action Authority, because one category cannot be honest for all
     * actions.
     *
     * The TOOL_ACTION_MAP entry is the FLOOR (write_data) and covers the
     * ordinary mutating actions. This raises the two that reach further:
     * `run` queues a flow and is execute_command; `delete` removes one for
     * good and is delete_data, the same category manage_skills gives its own
     * delete. Reads return null and pay the floor only.
     *
     * `confirm: 'above_level'` is what keeps an honest category from becoming
     * a dead end: at the gate, a pure level shortfall on a category ABOVE the
     * floor the agent already clears is substituted for an approval card
     * rather than a refusal. Without it, `delete` (level 9) would simply be
     * denied for every shipped role.
     *
     * Kept total and dependency-free -- it switches on `params.action` and
     * nothing else. A gate that throws is caught at the call site and
     * escalated to confirm: 'always', so a DB read in here would turn a
     * transient error into a mandatory card. The exceptions are `enable`
     * and `publish` (Q-05): whether they accept a changed connection or
     * computer is only known from the flow's pins, and `continue_setup` with
     * `install`: whether it installs anything is only known from the stored
     * setup. In both a card on a failed read is the safe side.
     */
    /**
     * Pins which Library entries this call may install, as `pinned_installs`,
     * before the gate runs, so the card and the action agree: an entry that
     * was installed when the card was raised, then uninstalled while it
     * waited, is not installed under a card that did not name it. Always
     * overwritten here; on a path that does not freeze, a model-supplied pin
     * can only narrow what execute installs, never widen it.
     */
    freezeArguments: (params) => {
      const action = String(params.action ?? "");
      if (action !== "compose" && action !== "continue_setup" && action !== "create") return params;
      const { pinned_installs: _ignored, ...unpinned } = params;
      return { ...params, pinned_installs: plannedInstalls(unpinned)?.pending ?? [] };
    },
    authorityGate: (params) => {
      const action = String(params.action ?? "");
      switch (action) {
        case "compose":
        case "continue_setup":
        case "create":
        {
          // Raised only when this call will actually install a connector:
          // the composer itself never installs (it reports what is missing
          // as setup.continueWith.install), so a compose that needs nothing
          // new asks for nothing. The card names exactly the entries the
          // action may install: pinned_installs, frozen before this gate runs.
          const planned = plannedInstalls(params);
          if (!planned?.pending.length) return null;
          const labels = planned.pending.map(id => {
            const entry = deps.library!.find(e => e.id === id);
            return entry ? `${forCard(entry.displayName, 80)} (${forCard(id, 80)})` : forCard(id, 80);
          });
          return { actionCategory: "install_software", confirm: "above_level",
            intent: `Install Library connector${planned.pending.length > 1 ? "s" : ""} ${labels.join(", ")} ${planned.workflowName ? `to set up workflow: ${forCard(planned.workflowName)}` : "for workflow setup"}` };
        }
        case "enable":
        case "publish": {
          // Q-05: enabling or publishing accepts the connections and computer
          // the flow runs with now. When that would accept a change since a
          // person last accepted them (another account under a connection's
          // name, another computer), a person sees it and approves first: the
          // model never accepts one on its own. Otherwise both stay at the
          // floor, for the reasons below.
          const changes = bindingChangesForGate(params, deps.callerProjectId?.() ?? DEFAULT_IDS.project);
          return changes.length ? { actionCategory: "write_data", confirm: "always",
            intent: `${action === "enable" ? "Enable" : "Publish"} workflow ${forCard(params.flow)} and accept: ${changes.join(" ")}` } : null;
        }
        case "run": {
          // A published workflow that is turned off can still be run by hand,
          // but only on purpose (#1422): a person is asked every time, as the
          // dashboard asks, and the card says it stays off.
          let off = false;
          try {
            const flow = requireFlowIn(deps.callerProjectId?.() ?? DEFAULT_IDS.project, params);
            off = isOffAndPublished(flow);
          } catch { /* An unknown flow fails in execute; the card stays the plain one. */ }
          return off
            ? { actionCategory: "execute_command", confirm: "always",
              intent: `Run workflow ${forCard(params.flow)} once. It is turned off and stays off.` }
            : { actionCategory: "execute_command", confirm: "above_level",
              intent: `Run workflow: ${forCard(params.flow)}` };
        }
        case "delete":
          return { actionCategory: "delete_data", confirm: "above_level",
            intent: `Permanently delete workflow: ${forCard(params.flow)}` };
        case "resolve_effect":
          // A person's decision about an outside write the runtime cannot
          // confirm: it reopens (release) or settles (mark_done) a fence that
          // stops duplicates, so the model never takes it on its own.
          return { actionCategory: "write_data", confirm: "always",
            intent: `${params.resolution === "mark_done" ? "Mark done (it happened)" : params.resolution === "release" ? "Release (it did not happen)" : "Resolve"} the uncertain write ${forCard(params.effect_id)} of workflow run ${forCard(params.run_id)}` };
        case "resolve_onboarding":
          // A person's finding about an onboarding write the runtime cannot
          // confirm (#1243): it settles (mark_done) or reopens (release) a
          // branch later runs would otherwise never retry or always reuse.
          return { actionCategory: "write_data", confirm: "always",
            intent: `${params.resolution === "mark_done" ? `Record that it was created (${forCard(onboardingResourceText(params.branch, params.resource))})` : params.resolution === "release" ? "Record that it was not created, so the next run for this customer creates it" : "Resolve"}: the ${params.branch === "drive" ? "Drive folder" : params.branch === "clickup" ? "ClickUp task" : forCard(params.branch)} of customer onboarding in workflow run ${forCard(params.run_id)}${params.effect_id !== undefined ? ` (${forCard(params.effect_id)})` : ""}` };
        default:
          // list / get / list_runs / get_run are reads; compose / create /
          // enable / disable / publish are writes the floor already covers.
          //
          // `publish` and `enable` (when they accept no binding change, above)
          // are the arguable ones: enabling registers
          // the flow's cron/webhook, so they ARM the same execution that
          // `run` is raised for. They stay at the floor because the exposure
          // is bounded twice over -- CODE steps are refused at publish,
          // enable AND run unless a human opted that flow in, and every
          // effect a flow dispatches is re-gated at the workflow effect
          // boundary, which refuses opaque tools outright. Raising them would
          // put an approval card in front of ordinary workflow authoring for
          // no authority gained.
          return null;
      }
    },
    execute: async (params) => {
      const action = String(params.action ?? "");
      // Resolved once per call, so every read and write this action makes is
      // in the same project (#844).
      const project = deps.callerProjectId?.() ?? DEFAULT_IDS.project;
      const requireFlowParam = (p: Record<string, unknown>) => requireFlowIn(project, p);
      // The chat offers to open a workflow this call made or changed.
      const touched = <T extends Record<string, unknown>>(result: T): T => {
        const id = (result.flow as { id?: unknown } | undefined)?.id ?? result.flowId ?? result.id;
        if (typeof id === "string") noteExecutionRef({ kind: "workflow", id });
        return result;
      };
      switch (action) {
        case "update": {
          const flow = requireFlowParam(params);
          const result = updateSavedDraft({
            projectId: project, flowId: flow.id, versionId: requireString(params, 'version_id'),
            expectedRevision: requireString(params, 'expected_revision'), patches: params.patches, name: params.name,
            context: { ...workflowReadinessServices(), pieces: deps.pieceRegistry ?? workflowReadinessServices()?.pieces },
            validateContract(graph) {
              const report = contractRecheck(flow, graph);
              if (report?.violations.length) throw new Error('update: saved job contract would be violated: ' + report.violations.slice(0, 5).join('; '));
            },
          });
          if (result.changed) noteExecutionRef({ kind: 'workflow', id: flow.id });
          return framedForModel({ ok: true, changed: result.changed, flowId: flow.id, versionId: result.version.id,
            revision: draftRevision(result.version), status: flow.status, publishedVersionId: flow.published_version_id,
            ...validationSummary(flow.id, result.version.id),
            definition: { action: 'get', flow: flow.id, version_id: result.version.id, view: 'definition' },
            validationReport: { action: 'get', flow: flow.id, version_id: result.version.id, view: 'validation' },
            note: 'Updated the draft only (started from the published version when there was none). A published version keeps running unchanged until the user publishes this draft. Missing setup stays unconfigured; no new workflow/version, publication, activation or execution. Functional testing is separate: validate_fixtures on this saved draft.',
          }, 'an updated workflow draft');
        }
        case "validate_fixtures": {
          // Local synthetic component checks of the saved draft. Read-only:
          // setup is substituted into an in-memory copy, auth is mocked, and
          // nothing installs, connects, resolves credentials or uses the network.
          const flow = requireFlowParam(params), draft = getLatestDraft(flow.id);
          if (!draft) throw new Error("No saved draft to validate");
          const validation = compileWorkflow(draft.trigger, { pieces: workflowReadinessServices()?.pieces ?? deps.pieceRegistry, phase: 'composition' });
          if (!validation.ready) throw new Error('Saved draft has structural errors; fix them before fixture validation');
          if (draft.trigger.nextAction?.settings?.pieceName === '@jarvispieces/piece-jarvis-report' && draft.trigger.nextAction.settings.actionName === 'quarterly_hubspot_report') {
            const {validateQuarterlyFixtures}=await import('../../workflows/runtime/quarterly-report-fixtures');
            return framedForModel(fixtureReportPage({flowId:flow.id,versionId:draft.id,...await validateQuarterlyFixtures(draft.trigger,params.fixture_input)},params),'local synthetic quarterly fixture results');
          }
          if (draft.trigger.settings?.pieceName === 'schedule') {
            const {validateScheduleFixtures}=await import('../../workflows/runtime/schedule-fixtures');
            return framedForModel(fixtureReportPage({flowId:flow.id,versionId:draft.id,...await validateScheduleFixtures(draft.trigger,params.fixture_input)},params),'local synthetic schedule fixture results');
          }
          if (draft.trigger.nextAction?.settings?.pieceName === '@activepieces/piece-json') {
            const {validateJsonMappingFixtures}=await import('../../workflows/runtime/json-mapping-fixtures');
            return framedForModel(fixtureReportPage({flowId:flow.id,versionId:draft.id,...await validateJsonMappingFixtures(draft.trigger,params.fixture_input)},params),'local synthetic JSON mapping fixture results');
          }
          if (draft.trigger.nextAction?.settings?.pieceName === '@jarvispieces/piece-jarvis-subflow') {
            const {validateSubflowFixtures}=await import('../../workflows/runtime/subflow-fixtures');
            const childId=draft.trigger.nextAction?.settings?.input?.flow;
            const child=typeof childId==='string'?getFlowInProject(project,childId):null;
            const childDraft=child?getLatestDraft(child.id):null;
            if(!childDraft)throw new Error('Select a real saved child workflow in this project before testing the pair');
            return framedForModel(fixtureReportPage({flowId:flow.id,versionId:draft.id,childFlowId:child!.id,childVersionId:childDraft.id,...await validateSubflowFixtures(draft.trigger,childDraft.trigger)},params),'local synthetic parent/child fixture results');
          }
          if (draft.trigger.nextAction?.settings?.pieceName === '@jarvispieces/piece-jarvis-batch') {
            const {validateBatchFixtures}=await import('../../workflows/runtime/batch-fixtures');
            return framedForModel(fixtureReportPage({flowId:flow.id,versionId:draft.id,...await validateBatchFixtures(draft.trigger)},params),'local synthetic lead batch fixture results');
          }
          if (draft.trigger.nextAction?.settings?.pieceName === '@jarvispieces/piece-jarvis-onboarding') {
            const {validateOnboardingFixtures}=await import('../../workflows/runtime/onboarding-fixtures');
            return framedForModel(fixtureReportPage({flowId:flow.id,versionId:draft.id,...await validateOnboardingFixtures(draft.trigger)},params),'local synthetic onboarding fixture results');
          }
          if (params.fixture_input !== undefined) {
            const { validateSupportRoutingFixtures } = await import('../../workflows/runtime/support-routing-fixtures');
            return framedForModel(fixtureReportPage({ flowId: flow.id, versionId: draft.id, ...await validateSupportRoutingFixtures(draft.trigger, params.fixture_input) }, params), 'local synthetic routing fixture results');
          }
          const { validateRefundFixtures } = await import('../../workflows/runtime/refund-fixtures');
          return framedForModel(fixtureReportPage({ flowId: flow.id, versionId: draft.id, ...await validateRefundFixtures(draft.trigger) }, params), 'local synthetic fixture results');
        }
        case "list":
          return framedForModel(actList(project), "the workflow list and its stored metadata");
        case "get":
          return framedForModel(
            actGet(requireFlowParam(params), params),
            "a workflow definition and its captured sample data",
          );
        case "run": {
          const flow = requireFlowParam(params);
          const started = actRun(flow, params.payload as Record<string, unknown> | undefined);
          // The chat shows how the run it started went.
          noteExecutionRef({ kind: "run", id: String(started.run_id) });
          return JSON.stringify(isOffAndPublished(flow)
            ? { ...started, workflow_off: true, note: "This workflow is turned off. One run was started by hand; the workflow stays off." }
            : started);
        }
        case "create": {
          // Two-step gate to keep small / local LLMs honest:
          //   - If `description` is passed, reroute to `compose` so the
          //     workflow gets built out with steps. The verb "create" in
          //     the user's message lexically matches this action name,
          //     so weak models pick it even when the user described what
          //     the flow should do.
          //   - Otherwise require an explicit `empty: true` flag. Forces
          //     the caller to confirm "I really want a blank canvas" and
          //     short-circuits the silent-empty-flow failure mode the
          //     user reported. The error message walks the agent toward
          //     the right next call.
          const name = requireWorkflowName(params, "create");
          const description = typeof params["description"] === "string" ? params["description"].trim() : "";
          if (description.length > 0) {
            const composed = touched(await actCompose(name, description, deps, project, params["contract"], params["install_missing"] !== false, undefined, approvedInstalls(params, deps)));
            // ACCEPTED COST of one block per action: `note` is repo-authored
            // guidance to the model, and framing the whole return puts it under
            // a preamble that says not to follow instructions inside the block.
            // A model that honours the frame discounts the nudge.
            //
            // Taken deliberately rather than worked around. The mechanism for
            // trusted text that must render OUTSIDE a block exists
            // (`withTrustedTrailer`), but `untrusted-import-guard.test.ts` pins
            // its callers to exactly one file on the argument that minting
            // repo-authored trust is a privilege, so reaching for it here needs
            // its own case -- and what is at stake is an advisory nudge, not a
            // control. The alternative, framing only the `composed` half, is
            // the branch-dependent framing #559 warns against.
            return framedForModel(
              {
                ...composed,
                routedFrom: "create",
                note: "Rerouted to `compose` because a description was provided. Future calls: use `compose` directly when the user describes what the workflow should do.",
              },
              "a composed workflow and the composer's text",
            );
          }
          const empty = params["empty"] === true;
          if (!empty) {
            throw new Error(
              "create: refusing to make an empty workflow without confirmation. " +
                "If the user described what the workflow should DO, call `compose` with that description. " +
                'If the user really wants a blank canvas to edit in the UI, retry with empty: true.',
            );
          }
          return framedForModel(touched(actCreate(name, project)), "a new workflow and its stored metadata");
        }
        case "enable":
          return framedForModel(
            touched(actSetStatus(requireFlowParam(params), "ENABLED", deps)),
            "a workflow's status and stored metadata",
          );
        case "disable":
          return framedForModel(
            touched(actSetStatus(requireFlowParam(params), "DISABLED", deps)),
            "a workflow's status and stored metadata",
          );
        case "publish":
          return framedForModel(
            touched(actPublish(requireFlowParam(params), deps)),
            "a published workflow and its warnings",
          );
        case "delete":
          return JSON.stringify(await actDelete(requireFlowParam(params), deps, project));
        case "list_runs":
          return framedForModel(
            actListRuns(project, params.flow as string | undefined, asLimit(params.limit)),
            "workflow run history",
          );
        case "get_run":
          return framedForModel(
            actGetRun(project, requireString(params, "run_id")),
            "a workflow run's captured step output",
          );
        case "resolve_effect":
          return framedForModel(
            await actResolveEffect(project, params),
            "a workflow recovery receipt",
          );
        case "resolve_onboarding":
          return framedForModel(
            resolveOnboardingOutcome(project, requireString(params, "run_id"), { branch: params.branch, resolution: params.resolution,
              ...(params.effect_id !== undefined ? { effectId: params.effect_id } : {}),
              ...(params.resource !== undefined ? { resource: params.resource } : {}),
              ...(typeof params.note === "string" && params.note.trim() ? { note: params.note } : {}) }, "manage_workflow"),
            "a customer onboarding resolution",
          );
        case "continue_setup":
          return framedForModel(
            touched(await actContinueSetup(requireString(params, "composition_id"), params.answers, params.install_missing, deps, project, approvedInstalls(params, deps))),
            "workflow setup and the composer's text",
          );
        case "compose":
          return framedForModel(
            touched(await actCompose(requireWorkflowName(params, "compose"), requireString(params, "description"), deps, project, params["contract"], params["install_missing"] !== false, undefined, approvedInstalls(params, deps))),
            "a composed workflow and the composer's text",
          );
        default:
          throw new Error(`unknown action "${action}"`);
      }
    },
  };
}

/* --------------------------------------------------- the model boundary */

/**
 * Cap for the JSON payload that goes INSIDE a framed block, applied here
 * rather than left to the dispatch.
 *
 * Every dispatch already caps a tool result at `MAX_TOOL_RESULT_CHARS` (6000,
 * declared in agents/orchestrator.ts and agents/sub-agent-runner.ts), and it
 * does that BEFORE `markUntrustedToolResult` runs -- which is exactly what keeps
 * `wrapUntrusted`'s "never partially framed" invariant true at that boundary:
 * the cap slices the payload, then the frame is drawn around the sliced text.
 *
 * Framing HERE inverts that order. This tool is not in `UNTRUSTED_TOOL_NAMES`
 * (see the taint note below), so the dispatch's framing step is a no-op for it
 * and the only thing left upstream is the cap -- which would now slice a string
 * that already carries the open delimiter and drop the close line off the end.
 * An unterminated block is worse than the bug this fixes: it tells the model
 * everything after it is data and never says where that stops.
 *
 * So the payload is capped here, low enough that the whole framed return
 * (preamble + open line + payload + truncation note + close line) stays well
 * inside 6000 and no upstream slice can reach the close delimiter.
 * `manage-workflow.test.ts` asserts the whole framed return stays within the
 * smaller of the two `MAX_TOOL_RESULT_CHARS` copies, and it READS both
 * constants out of the source rather than spelling 6000, so lowering or
 * renaming either one fails that test instead of silently shipping
 * unterminated blocks.
 *
 * RESIDUAL, NOW CLOSED (#609). Three consumers persisted a PREFIX of a tool
 * result, which lands inside a ~4300-char framed return and keeps the open
 * delimiter while dropping the close: `authority/deferred-executor.ts` and
 * `runtime/effect-boundary.ts` at 2000 characters, and
 * `workflows/adapters/m7-agent-delegator.ts` at 1000 -- which this comment did
 * not know about, and which therefore fired more often than either site it did
 * name. Block overhead is ~267-327 characters at these labels, so a 2000-char
 * prefix held a COMPLETE block only while the payload stayed under ~1,700, and
 * for `list` that is the ordinary case on any real install: ~1,700 characters is
 * about 8 flow summaries.
 *
 * What a dangling open delimiter cost was NOT the tail of its own payload --
 * nothing of that payload survives the cut. It was whatever the CONSUMER
 * concatenates afterwards: the receipt is replayed as a tool message
 * (`agents/orchestrator.ts`), and `daemon/commitment-executor.ts` joins
 * `execution_result` values into a commitment `result` that
 * `actions/tools/commitments.ts` renders into a MULTI-ITEM listing, unframed, so
 * one item's dangling open line disclaimed the other items' text -- and that
 * path truncates a SECOND time, which made a half block more likely there rather
 * than less.
 *
 * Fixed AT THE SLICE, which is the option this comment used to argue against.
 * `roles/untrusted.ts`'s `boundedReceiptText` rewrites the marker to its inert
 * spelling before the cut, so a stored prefix carries no delimiter at all while
 * keeping the preamble line that says the payload is data. The objection
 * recorded here was that such a helper "would have to LOCATE an open line",
 * which `untrusted-import-guard.test.ts` forbids in production for good reason
 * (#560). It does not: it rewrites a token wherever it appears and never decides
 * where a boundary is -- which is also why it still works on
 * `effect-boundary`'s value, where `canonicalJson` has escaped the block onto a
 * single line and there are no lines left to match.
 *
 * So `FRAMED_PAYLOAD_MAX_CHARS` no longer has a second constituency, and the
 * other way out this comment offered is now a mistake to make: do NOT lower it
 * toward ~1,650 so that a 2000-char prefix holds a whole block. That trade is
 * gone, and paying it would cost the model roughly two thirds of its own
 * workflow listing for nothing.
 *
 * What is left, deliberately. Two operator-facing cuts read the RAW result and
 * are not model boundaries, so they keep a dangling open line and that is the
 * right call: `daemon/index.ts`'s `[EXECUTED]` notification and the approval
 * execute route in `daemon/api-routes.ts`.
 *
 * The third item here used to be `runtime/piece-effects.ts`'s `bound()`, which
 * cuts a governed piece's input strings to 512 for review -- a flow author can
 * wire this tool's framed result into one with `{{ }}`. That is now CLOSED by
 * #634, on the daemon side, by `runtime/piece-effect-receipt.ts`. The
 * invalidation cost this comment worried about was real and was paid: a pending
 * governed-piece approval whose input carries a marker spelling, or ill-formed
 * UTF-16, fails its `requestDigest` fence on resume and its run must be
 * restarted. Every other projection is byte-identical, which
 * `governed-pieces.test.ts` pins against a fixed digest.
 */
const FRAMED_PAYLOAD_MAX_CHARS = 4000;

/** Preserve complete fixture evidence instead of slicing JSON mid-assertion. */
function fixtureReportPage(report: Record<string, unknown>, params: Record<string, unknown>): Record<string, unknown> {
  const text = JSON.stringify(report);
  if (text.length <= FRAMED_PAYLOAD_MAX_CHARS && params.cursor === undefined) return report;
  const hash = createHash('sha256').update(text).update(JSON.stringify(params.fixture_input ?? null)).digest('hex');
  let offset = 0;
  if (params.cursor !== undefined) {
    const match = typeof params.cursor === 'string' && /^([a-f0-9]{64}):(\d+)$/.exec(params.cursor);
    if (!match || match[1] !== hash) throw new Error('Fixture report changed or cursor is invalid; restart without a cursor');
    offset = Number(match[2]);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= text.length) throw new Error('Fixture cursor offset is out of range');
  }
  let end = Math.min(offset + 2000, text.length);
  for (;;) {
    const page = {flowId:report.flowId,versionId:report.versionId,view:'fixture_results',passed:report.passed,externalActions:0,
      totalChars:text.length,offset,nextCursor:end < text.length ? hash + ':' + end : null,content:text.slice(offset,end)};
    if (JSON.stringify(page).length <= FRAMED_PAYLOAD_MAX_CHARS) return page;
    if (--end <= offset) throw new Error('Fixture result envelope exceeds its size budget');
  }
}

/**
 * Render an action's result for the chat model, framed as data.
 *
 * #582 framed the three READ actions. #598 framed the six that carry
 * `summarizeFlow`, so NINE of the eleven actions come through here now; the
 * list of what does not is at the bottom of this comment and is load bearing.
 *
 * #582. `get_run`'s `steps`, `list_runs`' `failedStep` and the `sample_data`
 * riding inside the `FlowVersion` a plain `get` returns are all captured step
 * output: a page's text, an app window's on-screen fields, a failing skill's
 * error string. #581 decided with evidence that the frame does NOT belong at
 * the workflow adapter -- in a flow the dominant consumer of a step result is
 * code, so a frame there writes delimiters into files, every run, unattended,
 * and `safe-expression.ts` gives the flow author no way to strip them. It
 * belongs at each MODEL boundary instead, and these three are those boundaries:
 * this tool's return IS the text the chat model reads.
 *
 * #598 is the follow-up #582 filed against itself, and it is the more routine
 * exposure of the two. `summarizeFlow`'s `metadata` is a raw `JSON.parse` of a
 * column that `workflows/api/routes.ts` writes unvalidated and uncapped, so
 * whatever an API caller puts there arrived as trusted-looking tool output on
 * every `list` -- a far more frequent call than `get_run`. Its `name` is a
 * `displayName`, which is not simply operator-written either: two of its three
 * writers are the uncapped `POST /api/workflows` body and the composer LLM's own
 * `displayName` on `compose`. One block per action makes the distinction moot,
 * which is the point -- the whole JSON is inside the block however each field
 * was written.
 *
 * ONE BLOCK PER ACTION, wrapping the action's whole JSON, rather than
 * `wrapUntrusted` on each field. Per-field framing reads like the cheaper
 * option and is not:
 *
 *   1. `list_runs` returns up to `limit` runs (25 by default), each with its own
 *      `failedStep`. An empty block costs 229 characters of preamble and
 *      delimiters with a one-character source label, and 267 with the label
 *      this action actually passes, so 25 of them come to ~6,675 before a
 *      single character of payload -- past the 6000-char dispatch cap, which
 *      then slices the last block in half. There is no per-field budget that
 *      makes a 25-row listing work.
 *   2. This tool's return is a JSON document. A framed block used as a field
 *      VALUE is escaped by `JSON.stringify`, so the preamble and both
 *      delimiters lose their own lines and the model reads one long run of
 *      `\n`-escaped text. The nonce still holds, but the boundary stops being
 *      visible, which is the whole point of drawing it.
 *
 * `goals/rhythm.ts` is the precedent #582 cites and it does exactly this: one
 * block around `JSON.stringify(bundle)`, structural fields included. Framing
 * ids and statuses along with the captured output costs a preamble and
 * disclaims some of our own text; leaving the captured output unframed costs
 * the mitigation. It also subsumes the other outside-derived fields these three
 * actions carry, which is worth more than the precision: `triggeredBy` and
 * `environment` are unvalidated caller strings written by
 * `workflows/api/routes.ts`, and a `displayName` can carry page text into a flow
 * composed from a snapshot.
 *
 * Framing the whole JSON also subsumes, for free, the three boundaries #582
 * enumerated as lower value and deferred. They are fields of the same document,
 * so they cost no extra code and get no separate decision:
 *
 *   - `publish`'s `warnings`, which interpolate sidecar-self-reported machine
 *     names and step parameter values (`util/execution-environment.ts`).
 *   - `compose`'s `errors` and `rawResponse`, the composer LLM's own text
 *     (already capped at `RAW_RESPONSE_CAP`).
 *   - `compose`'s `suggestedInstalls`, which #582 did not enumerate at all:
 *     `displayName` comes from the community piece catalog -- third-party
 *     package metadata -- and `reason` is the composer LLM's.
 *
 * NOT FRAMED, enumerated on purpose -- this decision is only safe while the
 * list of model boundaries is complete, the same standard #581 set:
 *
 *   - `run` and `delete`, whose RETURNS are ids and literals this file
 *     produced: `{ run_id, status: "QUEUED", flow_id }` and `{ id, deleted }`.
 *     Neither reads a caller-written column and neither carries a
 *     `summarizeFlow`, so a frame there would spend ~290 characters of preamble
 *     disclaiming our own ids.
 *
 * NOT FRAMED HERE, BUT FRAMED: the THROW paths. `run`, `enable` and `publish`
 * can fail with outside-derived text -- `assertVersionReady` /
 * `assertFlowReady` raise a `WorkflowReadinessError` whose message interpolates
 * `i.node`, a step name (`workflows/db/repos/flow-readiness.ts`), and
 * `assertCodeStepsAllowed` raises `refusalMessage(flowId, intent, stepNames)`
 * (`workflows/db/repos/flow-code-steps.ts`), and step names come from the
 * composer LLM or a `POST /api/workflows/:id/versions` body. This function never
 * sees those, because they throw. Since #608 (PR #628) they are framed at the
 * model boundary instead: the tool declares `failureIsOutsideContent` (see its
 * definition above), and every dispatch that turns a failure into prompt text
 * -- `agents/orchestrator.ts`'s text and realtime dispatches and its inline
 * approval gate, and `agents/sub-agent-runner.ts`'s dispatch and its
 * `governedText` -- passes that flag to `markUntrustedToolFailure`, which then
 * caps and frames the message.
 *
 * So do not catch a throw here to frame it. The tool still THROWS, and the
 * framing never changes what it throws -- that is the point: the workflow
 * runtime marks a step failed by the rejection, the same
 * `WorkflowReadinessError` (422) and `CodeStepsRefusedError` (403) are what
 * `trapErrors` serves with their raw message on the HTTP path (so the frame
 * belongs at neither source), and the `rejects.toThrow` assertions across
 * `manage-workflow.test.ts`, `flow-code-steps.test.ts` and
 * `workflow-readiness.test.ts` pin that contract. Nor does this need
 * `UNTRUSTED_TOOL_NAMES`, whose membership also moves `outsideReach`,
 * `FRAMED_ACTORS` and the tool filter's I1 union repair; the flag moves only
 * the failure framing. `registry.ts`'s `failureIsOutsideContent` doc lists
 * where it is honoured and, as deliberately, where it is not.
 *
 * TAINT: NO, decided separately and against, the way #581 asks. These are reads
 * of stored data, and `isTaintSourceTool` keys on the tool NAME -- one name over
 * `list / get / run / create / enable / disable / publish / delete / list_runs /
 * get_run / compose` -- so there is no way to taint the reads without tainting
 * `publish` and `delete` too. #581's point about the gate applies as well: the
 * approval card reviews frozen ARGUMENTS before dispatch, so it never sees the
 * result that would have made it fire. And the frequency argument
 * `TAINT_EXEMPT_TOOLS` exists for lands hard here -- a workflow read is routine,
 * and a card on every one teaches the owner to approve without reading.
 *
 * Consequently NO `UNTRUSTED_TOOL_NAMES` change either, so `outsideReach`,
 * `FRAMED_ACTORS` and the tool filter's I1 union repair are untouched: none of
 * the knock-on effects that made #529 and #559 delicate.
 */
function framedForModel(payload: unknown, source: string): string {
  const json = JSON.stringify(payload);
  const capped = json.length > FRAMED_PAYLOAD_MAX_CHARS
    ? json.slice(0, FRAMED_PAYLOAD_MAX_CHARS) + `\n... (truncated, was ${json.length} chars)`
    : json;
  // Framed at READ time, and this file writes nothing back: `summarizeRun` and
  // `actGet` read, and the framed string is built after the read and returned.
  // That is what keeps a per-message nonce (#567) out of the run record and out
  // of the version's `sample_data`, where a stale one would be replayed as step
  // input forever.
  //
  // It does NOT mean no consumer stores one. Several do, benignly, and all are
  // outside this file -- the list below is what was found, not a proof of
  // exhaustiveness:
  //
  //   - the delegation effect record: a `jarvis-agent` step's sub-agent may
  //     call this tool (`runtime/service-backends.ts` refuses only OPAQUE and
  //     GATED names) and `runtime/effect-boundary.ts` saves the result for
  //     replay;
  //   - `tasks.paused_conversation`, which persists a task turn's tool results
  //     verbatim (`agents/conv/task-dispatcher.ts` documents that it replays
  //     framed content framed);
  //   - indirectly, `sample_data` after all: a sub-agent that QUOTES a framed
  //     block in its own answer puts a nonce in the step result, which
  //     `runner/handler.ts` then merges in. Nothing this file did, and the
  //     reason the claim above is about what THIS code writes.
  //
  // All of them replay ONE COMPLETE block with one nonce, so nothing is reused
  // for a different block and the payload's author never learns the nonce drawn
  // after it.
  return wrapUntrusted(capped, source);
}

/* ------------------------------------------------------------ resolution */

/**
 * A flow by id or display name, in `project` only (#844). Both halves are
 * scoped: the id lookup used to be a bare `getFlow` while the name scan listed
 * the default project, so a foreign id resolved while a foreign name did not.
 * A foreign id now gets the same "workflow not found" a missing one does.
 */
function resolveFlow(project: string, ref: string): FlowRow {
  const direct = getFlowInProject(project, ref);
  if (direct) return direct;
  const target = ref.trim().toLowerCase();
  // Match against the display name on the latest published or draft version.
  for (const flow of listAllFlows(project)) {
    const versionId = flow.published_version_id ?? getLatestDraft(flow.id)?.id ?? null;
    if (!versionId) continue;
    const version = getFlowVersion(versionId);
    if (version && version.displayName.toLowerCase() === target) return flow;
  }
  throw new Error(`workflow not found: ${ref}`);
}

function requireFlowIn(project: string, params: Record<string, unknown>): FlowRow {
  const ref = params.flow;
  if (typeof ref !== "string" || ref.length === 0) {
    throw new Error("'flow' parameter is required (display name or id)");
  }
  return resolveFlow(project, ref);
}

/**
 * `name` under the shared rule (`workflows/display-name.ts`): trimmed, never
 * without a visible character, at most 512 characters like the routes. The
 * read side (`FLOW_NAME_MAX_CHARS`) still bounds what reaches the model, for
 * rows the editor wrote or written before the cap.
 */
function requireWorkflowName(params: Record<string, unknown>, action: string): string {
  const check = workflowNameProblem(params["name"]);
  if (check.ok) return check.name;
  if (check.problem === "too_long") throw new Error(`${action}: ${nameTooLongMessage("the workflow name", check.length)}`);
  throw new Error("'name' parameter is required and must be a non-empty string");
}

function requireString(params: Record<string, unknown>, key: string): string {
  const v = params[key];
  if (typeof v !== "string" || v.length === 0) {
    throw new Error(`'${key}' parameter is required and must be a non-empty string`);
  }
  return v;
}

/**
 * `list_runs`' row cap, clamped at BOTH ends (#609).
 *
 * The floor and the finite check were already here; the ceiling was not, so
 * `list_runs { limit: 1e9 }` asked `listRuns` for every run the install has
 * ever recorded, each row carrying its `steps`. The framed payload cap meant the
 * model never SAW more than a few, which is exactly why this was easy to miss:
 * the cost was the query and the result in memory, not the prompt.
 *
 * 100 is the same ceiling `/api/workflows/:id/runs` clamps to, so the model and
 * the HTTP caller cannot ask for different amounts of work. Nothing enforces
 * that equality across the two files; if one moves, move the other.
 */
const LIST_RUNS_MAX_LIMIT = 100;

/**
 * Exported for its test, which cannot reach the ceiling through the tool: a
 * 100-run listing is past `FRAMED_PAYLOAD_MAX_CHARS`, so `list_runs` truncates
 * it and the model-facing JSON cannot be parsed to count rows. The clamp's
 * effect is on how much the DATABASE is asked for, which only the function
 * itself shows.
 */
export function asLimit(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 25;
  return Math.min(LIST_RUNS_MAX_LIMIT, Math.floor(raw));
}

/* --------------------------------------------------------------- actions */

/**
 * Cap for ONE flow's `metadata` on its way to the chat model, applied here and
 * deliberately nowhere else (#598).
 *
 * `flow.metadata` is a verbatim caller-controlled JSON document of unbounded
 * size: `POST /api/workflows` and `PATCH /api/workflows/:id` both cast the body
 * and pass `body.metadata` straight to `JSON.stringify`, with no type check, no
 * key whitelist and no size limit. #598 also caps it on the way IN, but a write
 * cap does nothing for a row that is already over it, so the read cap is what
 * keeps a legacy row out of the prompt -- and together with `FLOW_NAME_MAX_CHARS`
 * it is what bounds ONE row's contribution to a `list`, which is a different
 * property from bounding the listing (see `actList`). Capping only `metadata`
 * was not enough: `name` is caller-written too, and while it was uncapped the
 * listing had no bound at all.
 *
 * Capping HERE and not in the repo is what makes it safe. `summarizeFlow` has
 * no caller outside this file, so the shortened copy is seen by the chat prompt
 * alone. The API and the dashboard keep reading the full value through
 * `serializeFlow` (`workflows/api/routes.ts`), and so does the flow engine
 * through `workflows/sandbox-api/routes/flows.ts`. Nothing legitimate loses
 * access to a byte.
 *
 * Sized against the real population, not guessed. Every in-repo writer is
 * small: `actCompose` writes `{ compositionRecordId }` and
 * `awareness/suggestion-composer.ts` writes
 * `{ opportunityId, compositionId, feedbackId, compositionRecordId }` at ~190
 * characters, which is the largest. A cap of 128 or 256 would have replaced our
 * own provenance metadata with a marker on every awareness-composed flow, so
 * `manage-workflow.test.ts` pins that the 4-key object survives intact.
 *
 * 512 rather than the 1000 this started at, because the cap is also what sets
 * `actList`'s worst case: a row may cost roughly this plus the name cap plus the
 * structural fields, so at 1000 a hostile writer could hold a whole listing to
 * about three rows. 512 is still ~2.7x the largest real writer.
 */
const FLOW_METADATA_MAX_CHARS = 512;

/**
 * Cap for a flow's `name` on its way to the model.
 *
 * `name` is a `displayName`, and it is NOT simply operator-written -- which is
 * the half of #598 that is easy to wave through because a workflow name looks
 * benign. Three routes write it and none of them bounded it: `POST
 * /api/workflows` checked only that it was a non-empty string, `POST
 * /api/workflows/:id/versions` checked only truthiness, and `PATCH
 * /api/workflows/:id/versions/:versionId` passed it to `updateDraftVersion` with
 * no validation at all. `compose` sets it from the composer LLM's own
 * `displayName`. #598 now validates all three routes, but as with `metadata` a
 * write cap does nothing for a row already over it.
 *
 * This is load bearing for more than budget: without it `actList`'s first row
 * was unbounded, so a single 20,000-character `displayName` overran
 * `LIST_PAYLOAD_MAX_CHARS`, made the payload invalid JSON, and -- because the
 * counters used to be emitted after `flows` -- deleted the very
 * `truncated` / `total` fields that tell the model rows were withheld. A
 * version PATCH also bumps `flow.updated` through `touchFlow`, so one request
 * both sets the long name and moves the row to the head of `ORDER BY updated
 * DESC`. That made the suppression primitive silent again, at 4000 instead of
 * 6000. 200 characters is far above any real workflow name.
 *
 * Bounds a `list` ROW, and only that. `actGet` spreads `summarizeFlow` but also
 * returns `latestDraft` and `published`, whose own `displayName` is the full
 * uncapped string, so on `get` this cap is cosmetic and the payload is bounded
 * by `FRAMED_PAYLOAD_MAX_CHARS` exactly as it was under #582. Unchanged
 * behaviour, not a hole this opened.
 */
const FLOW_NAME_MAX_CHARS = 200;

function summarizeFlow(flow: FlowRow): Record<string, unknown> {
  const draft = getLatestDraft(flow.id);
  const published = flow.published_version_id ? getFlowVersion(flow.published_version_id) : null;
  const displayName = draft?.displayName ?? published?.displayName ?? flow.id;
  // Code units, which is the unit `FLOW_METADATA_MAX_CHARS` compares against and
  // the unit the write-side refusal reports, so the two halves of #598 cannot
  // disagree about a document's size. Named `chars` for that reason: a `bytes`
  // that was really a UTF-16 length would under-report a CJK or emoji document
  // by up to 3x.
  const metadataChars = flow.metadata?.length ?? 0;
  const omitMetadata = metadataChars > FLOW_METADATA_MAX_CHARS;
  const longName = displayName.length > FLOW_NAME_MAX_CHARS;
  return {
    id: flow.id,
    name: longName ? displayName.slice(0, FLOW_NAME_MAX_CHARS) : displayName,
    // Truncated rather than withheld, because a name is what the model resolves
    // a flow BY (`resolveFlow` matches on it) and an absent one would be
    // useless; the id beside it is always exact, so nothing depends on the
    // shortened copy.
    ...(longName ? { nameTruncated: { chars: displayName.length } } : {}),
    status: flow.status,
    publishedVersionId: flow.published_version_id,
    metadata: omitMetadata ? null : parseFlowMetadata(flow),
    // A SIBLING of `metadata`, never a key inside it. The writer controls that
    // object's contents, so any notice placed in there would be forgeable by a
    // caller whose metadata is small enough to pass the cap -- letting them show
    // the model a fake "withheld, see the API" line, or train it to disbelieve a
    // real one. The key set AROUND the value is ours. Worded as a fact rather
    // than an instruction, for the same reason.
    ...(omitMetadata ? { metadataOmitted: { chars: metadataChars } } : {}),
    updated: flow.updated,
  };
}

/**
 * How many rows `actList` will even look at. Unchanged from the `limit: 1000`
 * this function has always passed; the budget below is what actually decides
 * how many are returned.
 */
const LIST_SCAN_MAX_FLOWS = 1000;

/**
 * Character budget for the `flows` array, so `list` is bounded BY
 * CONSTRUCTION rather than by `framedForModel`'s slice (#598).
 *
 * This exists because framing `list` without it would have been a regression.
 * A `summarizeFlow` row measures ~144 characters with `metadata: null`, ~206
 * published with a `{compositionRecordId}`, and ~323 with the 4-key awareness
 * object, so `FRAMED_PAYLOAD_MAX_CHARS` would start slicing MID-OBJECT at
 * somewhere between 12 and 27 workflows -- handing the model a severed JSON
 * document on an ordinary install. Emitting whole rows until the budget is
 * spent keeps the payload parseable and means the truncation branch in
 * `framedForModel` never fires for this action at all.
 *
 * It also closes a LISTING-SUPPRESSION primitive, which is the sharper half.
 * `listFlows` is `ORDER BY updated DESC`, and both `updateFlowMetadata` and a
 * version write (through `touchFlow`) bump `updated`, so an API caller can push
 * their own rows to the head of the listing at will and shove legitimate flows
 * off the end. That is true today at the 6000-char dispatch cap and framing
 * would have tightened it to 4000. What defuses it is not the budget but
 * `truncated` / `total`: the model is TOLD rows were withheld instead of
 * silently seeing a short inventory. A row-count limit could not have done
 * this -- a per-row cost is what has to be bounded, and with a loose metadata
 * cap 25 rows can still be 10 KB.
 *
 * Both halves are needed, and the counters are emitted BEFORE `flows` for that
 * reason: `JSON.stringify` preserves insertion order, so counters placed after
 * the array are the first thing any truncation deletes -- which is exactly how
 * the first version of this failed review. With the array last, the worst a
 * future overrun can do is cut rows, and the count of what was withheld
 * survives.
 *
 * Set below `FRAMED_PAYLOAD_MAX_CHARS` with room for the object around the
 * array.
 */
const LIST_PAYLOAD_MAX_CHARS = 3600;

function actList(project: string): Record<string, unknown> {
  const rows = listFlows(project, { limit: LIST_SCAN_MAX_FLOWS });
  const flows: Array<Record<string, unknown>> = [];
  let used = 0;
  for (const row of rows) {
    const summary = summarizeFlow(row);
    // Measured on the EMITTED serialization, not on the stored column, so the
    // budget is exact and does not depend on a round trip being length-stable.
    // +1 for the comma that will separate it from the previous element; the
    // first row is charged a comma it will not emit, which is conservative.
    const cost = JSON.stringify(summary).length + 1;
    // The first row is emitted whatever it costs, so one oversized flow cannot
    // make the listing empty. That exception is only sound because a row's cost
    // is now bounded at BOTH of its caller-written fields -- `metadata` by
    // `FLOW_METADATA_MAX_CHARS` and `name` by `FLOW_NAME_MAX_CHARS`. While
    // `name` was uncapped this was the hole that let one row overrun the budget
    // entirely.
    if (flows.length > 0 && used + cost > LIST_PAYLOAD_MAX_CHARS) break;
    flows.push(summary);
    used += cost;
  }
  return {
    returned: flows.length,
    // Accurate up to LIST_SCAN_MAX_FLOWS. Past that it reads as exactly the
    // scan limit, which understates -- the same bound this function has always
    // had, now at least visible to the caller.
    total: rows.length,
    truncated: flows.length < rows.length,
    flows,
  };
}

/**
 * A version as the model may see it: the Webhook trigger's signing secret
 * (#961) is the credential that authorizes a request to start the flow, so it
 * is replaced, not shown. Everything else is the stored version.
 */
export function versionForModel<V extends { trigger?: unknown } | null | undefined>(version: V): V {
  // HTTP and GraphQL steps take tokens and passwords as plain props, and
  // their recorded sample data carries the input it ran with (#1153).
  return version ? versionAsModelSees(version as NonNullable<V> & { sampleData?: unknown; sampleInput?: unknown }) as V : version;
}

/** Recompute readiness on read; the stored valid bit is only a historical hint. No execution. */
function checkedVersion(flowId: string, version: ReturnType<typeof getFlowVersion>) {
  if (!version) return null;
  const readiness = versionReadiness(flowId, version.id);
  return { ...version, revision: draftRevision(version), valid: readiness.ready, readiness };
}

function actGet(flow: FlowRow, params: Record<string, unknown> = {}): Record<string, unknown> {
  if (params.view !== undefined) return workflowDocumentPage(flow, params);
  if (params.cursor !== undefined || params.version_id !== undefined) throw new Error("get: view is required when using cursor or version_id");
  const summary = summarizeFlow(flow);
  const draft = getLatestDraft(flow.id);
  const published = flow.published_version_id ? getFlowVersion(flow.published_version_id) : null;
  const result = {
    ...summary,
    latestDraft: versionForModel(checkedVersion(flow.id, draft)),
    published: versionForModel(checkedVersion(flow.id, published)),
    // Q-06: what became of its latest scheduled times, deliveries and events,
    // so "why didn't it run?" has an answer: missed, blocked, skipped,
    // delayed, or the run's own state, with how many repeats each absorbed.
    recentDeliveries: listFlowFires(flow.id, { limit: 10 }).map((fire) => ({
      at: fire.observedAt,
      source: fire.source,
      outcome: fire.label,
      ...(fire.scheduledFor !== null ? { scheduledFor: fire.scheduledFor } : {}),
      ...(fire.runId ? { runId: fire.runId } : {}),
      ...(fire.repeats ? { repeats: fire.repeats } : {}),
      ...(typeof fire.detail?.reason === "string" ? { reason: fire.detail.reason } : {}),
    })),
  };
  if (JSON.stringify(result).length <= FRAMED_PAYLOAD_MAX_CHARS) return result;
  const version = draft ?? published;
  return {
    ...summary, detailPaged: true,
    latestDraft: draft ? { id: draft.id, state: draft.state, revision: draftRevision(draft) } : null,
    published: published ? { id: published.id, state: published.state } : null,
    ...(version ? { ...validationSummary(flow.id, version.id),
      definition: { action: "get", flow: flow.id, version_id: version.id, view: "definition" },
      validationReport: { action: "get", flow: flow.id, version_id: version.id, view: "validation" },
    } : {}),
    note: "Full definition and validation are paged. Read content pages until nextCursor is null; concatenate and parse JSON. No steps or checks are silently discarded.",
  };
}

/** Pages measure the serialized envelope, including escaped text, before framing. */
function workflowDocumentPage(flow: FlowRow, params: Record<string, unknown>): Record<string, unknown> {
  if (params.view !== 'definition' && params.view !== 'validation') throw new Error('get: unknown view');
  const version = typeof params.version_id === 'string' ? getFlowVersion(params.version_id) : getLatestDraft(flow.id) ?? (flow.published_version_id ? getFlowVersion(flow.published_version_id) : null);
  if (!version || version.flowId !== flow.id) throw new Error('Version not found in this workflow');
  const document = params.view === 'definition' ? { ...versionForModel(version), revision: draftRevision(version) } : {
    ...validationSummary(flow.id, version.id),
    structure: compileWorkflow(version.trigger, { pieces: workflowReadinessServices()?.pieces, phase: 'composition' }),
    readiness: versionReadiness(flow.id, version.id),
    runtimeSafeguards: workflowSafeguards(version.trigger),
  };
  const text = JSON.stringify(document);
  const hash = createHash('sha256').update(flow.id + version.id + params.view + text).digest('hex');
  let offset = 0;
  if (params.cursor !== undefined) {
    const match = typeof params.cursor === 'string' && /^([a-f0-9]{64}):(\d+)$/.exec(params.cursor);
    if (!match || match[1] !== hash) throw new Error('Readback changed or cursor is invalid; restart this view without a cursor');
    offset = Number(match[2]);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= text.length) throw new Error('get: cursor offset is out of range');
  }
  let end = Math.min(offset + 2000, text.length);
  for (;;) {
    const result = { flowId: flow.id, versionId: version.id, revision: draftRevision(version), view: params.view, totalChars: text.length,
      offset, nextCursor: end < text.length ? hash + ':' + end : null, content: text.slice(offset, end) };
    if (JSON.stringify(result).length <= FRAMED_PAYLOAD_MAX_CHARS) return result;
    if (--end <= offset) throw new Error('Readback envelope exceeds its size budget');
  }
}

function validationSummary(flowId: string, versionId: string) {
  const readiness = versionReadiness(flowId, versionId);
  const structure = compileWorkflow(getFlowVersion(versionId)?.trigger, { pieces: workflowReadinessServices()?.pieces, phase: 'composition' });
  return { validation: { structureValid: structure.ready, readyToRun: readiness.ready,
    structureIssueCount: structure.issues.length, setupIssueCount: structure.setupIssues?.length ?? 0,
    readinessIssueCount: readiness.issues.length, runtimeCheckCount: readiness.runtimeChecks.length,
    functionalTesting: "not_performed" } };
}

/** A published workflow that is turned off: a run by hand is asked for, and says it stays off. */
function isOffAndPublished(flow: FlowRow): boolean {
  return flow.status === "DISABLED" && !!flow.published_version_id;
}

function actRun(flow: FlowRow, payload?: Record<string, unknown>): Record<string, unknown> {
  const versionId = flow.published_version_id ?? getLatestDraft(flow.id)?.id ?? null;
  if (!versionId) throw new Error("workflow has no draft or published version to run");
  // Same gate the HTTP `/run` route applies, for the same reason: this action
  // will happily run an UNPUBLISHED draft, so without it the publish refusal
  // would be one `run` call wide. The thrown message goes straight back to the
  // model as the tool result, so it relays the opt-in instruction to the user
  // instead of retrying.
  // Pause holds and Kill stops: nothing starts (Q-08).
  const held = manualStartRefusal();
  if (held) throw new Error(held);
  assertCodeStepsAllowed(flow.id, versionId, "run");
  assertVersionReady(flow.id, versionId);
  // One transaction: a crash between the run row and its job must not leave a
  // run QUEUED forever with nothing to start it.
  const run = getWorkflowDb().transaction(() => {
    const created = createFlowRun({
      flowId: flow.id,
      flowVersionId: versionId,
      triggeredBy: "assistant:manage_workflow",
      startTime: Date.now(),
    });
    // The queue's shared RUN_FLOW policy enforces one attempt for chat too.
    enqueue({
      jobType: RUN_FLOW,
      payload: { runId: created.id, payload: payload ?? {} },
      flowRunId: created.id,
      flowId: flow.id,
      flowVersionId: versionId,
    });
    return created;
  })();
  return { run_id: run.id, status: "QUEUED", flow_id: flow.id };
}

function actCreate(displayName: string, project: string): Record<string, unknown> {
  const flow = createFlow({ projectId: project });
  createDraftVersion({
    flowId: flow.id,
    displayName,
    trigger: {
      name: "trigger",
      type: "EMPTY",
      displayName: "Manual",
      settings: {},
    },
  });
  return summarizeFlow(flow);
}

function actSetStatus(
  flow: FlowRow,
  status: "ENABLED" | "DISABLED",
  deps: ManageWorkflowDeps,
): Record<string, unknown> {
  // Turning a workflow off stops its queued and waiting runs (Q-06).
  const stoppedRuns = updateFlowStatus(flow.id, status, { requireSteps: true }).turnedOff ? stopRunsOfTurnedOffFlow(flow.id) : 0;
  void deps.triggerManager?.refresh(flow.id).catch(e => console.warn(`[manage-workflow] triggerManager.refresh failed: ${(e as Error).message}`));
  const updated = getFlow(flow.id);
  if (!updated) return { error: "flow vanished after update" };
  // Enabling runs the published version, so that is the graph rechecked.
  const published = status === "ENABLED" && updated.published_version_id ? getFlowVersion(updated.published_version_id) : null;
  const report = published ? contractRecheck(updated, published.trigger) : null;
  const summary = stoppedRuns ? { ...summarizeFlow(updated), stoppedRuns } : summarizeFlow(updated);
  return report ? { contractReport: report, ...summary } : summary;
}

/**
 * The job contract a flow was composed under, rechecked against the graph
 * about to run, so the user sees what still holds and what to confirm when
 * publishing or enabling, even after the draft was edited. Advisory, like the
 * OS warnings: the user may have changed the job on purpose. Null for a flow
 * composed without a contract.
 */
function contractRecheck(flow: FlowRow, trigger: FlowTriggerNode): ReturnType<typeof recheckJobContract> {
  const recordId = parseFlowMetadata(flow)?.compositionRecordId;
  if (typeof recordId !== "string") return null;
  return recheckJobContract(trigger, getWorkflowComposition(recordId, flow.project_id)?.specification.contract);
}

/**
 * What enabling or publishing `params.flow` would accept that a person has not
 * (Q-05). Empty when it accepts nothing new, or when the flow does not resolve:
 * the action reports that itself.
 */
function bindingChangesForGate(params: Record<string, unknown>, project: string): string[] {
  let flow: FlowRow;
  try { flow = requireFlowIn(project, params); } catch { return []; }
  const versionId = params.action === "publish"
    ? getLatestDraft(flow.id)?.id ?? flow.published_version_id
    : flow.published_version_id ?? getLatestDraft(flow.id)?.id;
  return versionId ? bindingChangesToAccept(flow.id, versionId) : [];
}

function actPublish(flow: FlowRow, deps: ManageWorkflowDeps): Record<string, unknown> {
  const target = getLatestDraft(flow.id);
  if (!target) {
    // Nothing new to publish: publishing again is a person accepting the
    // connections and computer the published version runs with now (Q-05).
    if (!flow.published_version_id) throw new Error("no draft version to publish");
    const { flow: updated, version } = publishFlowVersion(flow.id, flow.published_version_id);
    void deps.triggerManager?.refresh(flow.id).catch(e => console.warn(`[manage-workflow] triggerManager.refresh failed: ${(e as Error).message}`));
    // Publishing again runs the published version, so that is the graph rechecked, as on enable.
    const report = contractRecheck(updated, version.trigger);
    return report ? { contractReport: report, ...summarizeFlow(updated) } : summarizeFlow(updated);
  }
  // Publish is the last gate before a flow starts running for real, and it is
  // the ONLY one a hand-built flow passes through -- a flow drawn in the
  // visual editor never meets the composer's validation. Re-check OS fit here
  // so a `notepad.exe` step someone typed by hand is called out before it
  // starts failing on a schedule.
  //
  // Warnings, not a refusal: the draft may deliberately target a machine that
  // is not enrolled yet, and blocking someone's publish over a heuristic would
  // be worse than the mismatch it prevents.
  // A key typed into a step is stored in plain text: said as it goes live, as
  // the publish route says it (never a refusal; see secretLiteralWarnings).
  const warnings = [...publishOsWarnings(target.trigger, deps), ...secretLiteralWarnings(target.trigger)];
  const report = contractRecheck(flow, target.trigger);
  const { flow: updated } = publishFlowVersion(flow.id, target.id);
  void deps.triggerManager?.refresh(flow.id).catch(e => console.warn(`[manage-workflow] triggerManager.refresh failed: ${(e as Error).message}`));
  return {
    ...(report ? { contractReport: report } : {}),
    ...summarizeFlow(updated),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/**
 * OS-fit warnings for a version about to be published. Empty whenever the
 * check can't be trusted -- no machine inventory, or a machine whose OS was
 * never reported.
 */
function publishOsWarnings(trigger: unknown, deps: ManageWorkflowDeps): string[] {
  if (!deps.executionTargets) return [];
  const ctx = osCheckContextFor(deps.executionTargets());
  return ctx ? flowOsWarnings(trigger, ctx) : [];
}

async function actDelete(flow: FlowRow, deps: ManageWorkflowDeps, project: string): Promise<Record<string, unknown>> {
  // The flow was resolved in the caller's project; the delete scopes by it
  // again itself, as #692 made the connections UPDATE carry one. It stops the
  // runs, waits for their in-flight effects, and removes the run logs, step
  // files, store keys and cards the flow leaves (#1154).
  const outcome = await deleteWorkflow(project, flow.id);
  if (outcome.status === "not_found") throw new Error(`workflow not found: ${flow.id}`);
  if (outcome.status === "stopping") {
    void deps.triggerManager?.refresh(flow.id).catch(e => console.warn(`[manage-workflow] triggerManager.refresh failed: ${(e as Error).message}`));
    throw new Error(`workflow ${flow.id} is still finishing an action its stopped run started, so it was turned off but not deleted yet. Try the delete again in a moment.`);
  }
  void deps.triggerManager?.refresh(flow.id).catch(e => console.warn(`[manage-workflow] triggerManager.refresh failed: ${(e as Error).message}`));
  return { id: flow.id, deleted: true };
}

/**
 * The same actions for a caller inside the product that is not a model: the
 * notch's agents (src/daemon/notch-agents.ts), where the owner's own yes on
 * their own machine is what asks for them. Each answers with what the model
 * would have been given, unframed. No Authority gate is run here, as none is
 * when the owner presses the same buttons in the dashboard.
 */
export function workflowActions(deps: ManageWorkflowDeps, project: string = DEFAULT_IDS.project) {
  const flowOf = (flowId: string): FlowRow => {
    const flow = getFlowInProject(project, flowId);
    if (!flow) throw new Error(`workflow not found: ${flowId}`);
    return flow;
  };
  return {
    /** Builds a workflow from a description and saves it switched off. Nothing is installed for it. */
    compose: (name: string, description: string) => actCompose(name, description, deps, project, undefined, false),
    publish: (flowId: string) => actPublish(flowOf(flowId), deps),
    setStatus: (flowId: string, status: 'ENABLED' | 'DISABLED') => actSetStatus(flowOf(flowId), status, deps),
    run: (flowId: string) => actRun(flowOf(flowId)),
    remove: (flowId: string) => actDelete(flowOf(flowId), deps, project),
    /** What was built since a moment, newest first: what it is called, whether it is on, and whether it could run. */
    madeSince(at: number): { id: string; name: string; enabled: boolean; ready: boolean; missing: string }[] {
      const out: { id: string; name: string; enabled: boolean; ready: boolean; missing: string }[] = [];
      for (const flow of listFlows(project, { limit: 50 })) {
        if (flow.created < at) continue;
        const versionId = flow.published_version_id ?? getLatestDraft(flow.id)?.id ?? null;
        if (!versionId) continue;
        const readiness = versionReadiness(flow.id, versionId);
        out.push({
          id: flow.id, name: String(summarizeFlow(flow).name ?? flow.id), enabled: flow.status === 'ENABLED',
          ready: readiness.ready, missing: readiness.ready ? '' : String(readiness.issues[0]?.message ?? 'something in it is not set up'),
        });
      }
      return out;
    },
    /** What a workflow is called and whether it is on. Null when it is gone. */
    look(flowId: string): { name: string; enabled: boolean } | null {
      const flow = getFlowInProject(project, flowId);
      if (!flow) return null;
      const summary = summarizeFlow(flow);
      return { name: String(summary.name ?? flowId), enabled: flow.status === 'ENABLED' };
    },
  };
}

const RAW_RESPONSE_CAP = 4096;

async function actCompose(
  name: string,
  description: string,
  deps: ManageWorkflowDeps,
  project: string,
  contract?: unknown,
  installMissing = true,
  context?: Record<string, unknown>,
  /** Library IDs this call's Authority gate named; see approvedInstalls. */
  preinstall: string[] = [],
): Promise<Record<string, unknown>> {
  // Before the LLM is spent on it. create and compose checked `name` already;
  // continue_setup arrives here with the name its setup was started under,
  // which may predate the cap.
  const named = workflowNameProblem(name);
  if (!named.ok && named.problem === "too_long") {
    const nameRefusal = nameTooLongMessage("the workflow name", named.length);
    throw new Error(context?.workflowSetup
      ? `continue_setup: ${nameRefusal}; this setup cannot be continued, so compose it again under a shorter name`
      : `compose: ${nameRefusal}`);
  }
  if (!deps.llm) {
    throw new Error("compose: an LLM client is not configured for this build");
  }
  if (!deps.pieceRegistry) {
    throw new Error("compose: piece registry is not configured for this build");
  }

  // Reject up-front when a flow with the same display name already exists.
  // Auto-suffixing silently ("My Flow (2)") is more annoying than helpful;
  // the assistant can rename and call again.
  const collision = findFlowByDisplayName(project, name);
  if (collision) {
    return {
      ok: false,
      errors: [`a workflow named "${name}" already exists (id=${collision.id}); pick a different name`],
      rawResponse: null,
    };
  }

  const composeDeps: PersistedComposeDeps = {
    llm: deps.llm,
    pieceRegistry: deps.pieceRegistry,
  };
  if (deps.toolRegistry) {
    // Prefer the richer schema listing so the composer can validate invoke
    // params; fall back to bare names when the registry doesn't supply it.
    const detailed = deps.toolRegistry.listDetailed?.();
    if (detailed && detailed.length > 0) {
      composeDeps.tools = detailed;
    } else {
      composeDeps.toolNames = deps.toolRegistry.listNames();
    }
  }
  if (deps.specialistRoles) {
    const roles = deps.specialistRoles();
    if (roles.length > 0) composeDeps.specialistRoles = roles;
  }
  if (deps.library && deps.library.length > 0) composeDeps.library = deps.library;
  // Only the entries the gate named, installed before composing. The
  // composer's tool loop never receives an installer, so it cannot install a
  // connector nobody approved; it reports one as suggestedInstalls instead.
  if (preinstall.length && deps.installLibraryPiece) composeDeps.installLibraryPiece = deps.installLibraryPiece;
  if (deps.executionTargets) {
    const targets = deps.executionTargets();
    if (targets.length > 0) composeDeps.executionTargets = targets;
  }
  // Keep the flow and its composition journal in the caller's project.
  // The composer validates the contract and checks every candidate against it.
  // A null contract, as some models send for an unused optional parameter, is none.
  const stated = contract ?? undefined;
  const setupContext = installMissing ? context : { ...context, workflowSetup: { ...(context?.workflowSetup as Record<string, unknown> ?? {}), installMissing: false } };
  let result: Awaited<ReturnType<typeof composePersistedFlow>>;
  try {
    result = await composePersistedFlow(composeDeps, { name, description, ...(setupContext ? { context: setupContext } : {}), ...(stated !== undefined ? { contract: stated as JobContract } : {}) }, project, undefined, preinstall);
  } catch (error) {
    // A connector installed before the composer failed stays installed; say
    // so with the error rather than leaving it to the journal. Cancellation
    // is rethrown as is.
    const installed = (error as { installedPieces?: unknown } | null)?.installedPieces;
    if (!Array.isArray(installed) || !installed.length || (error as { name?: unknown }).name === "AbortError") throw error;
    throw Object.assign(new Error(`${error instanceof Error ? error.message : String(error)} (installedConnectors: ${installed.join(", ")}; they stay installed)`, { cause: error }),
      { installedConnectors: installed });
  }
  const installReport = {
    ...(result.installedPieces?.length ? { installedConnectors: result.installedPieces } : {}),
    ...(result.alreadyInstalledPieces?.length ? { alreadyInstalledConnectors: result.alreadyInstalledPieces } : {}),
    ...(result.installationErrors?.length ? { installationErrors: result.installationErrors } : {}),
  };

  if (!result.ok) {
    // A connector that failed to install in this call is not offered again:
    // the failure is the blocker to report, not something to retry. One that
    // was already installed did not fail.
    const failed = new Set(preinstall.filter(id => !result.installedPieces?.includes(id) && !result.alreadyInstalledPieces?.includes(id)));
    const missing = result.suggestedInstalls ?? [];
    const gaps = result.capabilityGaps ?? [];
    // A real capability gap is not fixed by installing a connector, so no
    // install is offered alongside one: approving it would leave the user
    // just as blocked.
    const offer = installMissing && deps.installLibraryPiece && !gaps.length
      ? missing.filter(s => !failed.has(s.id)).slice(0, MAX_INSTALLS_PER_CALL) : [];
    const missingNames = missing.map(s => s.displayName ? `${s.displayName} (${s.id})` : s.id);
    const offerNames = offer.map(s => s.displayName ? `${s.displayName} (${s.id})` : s.id);
    const blockedQuestion = gaps.length && missingNames.length
      ? `This workflow is blocked by a missing capability: ${gaps.join("; ")}. It also needs the Library connector${missingNames.length > 1 ? "s" : ""} ${missingNames.join(", ")}, but installing ${missingNames.length > 1 ? "them" : "it"} alone would not unblock it.`
      : undefined;
    return {
      ok: false,
      errors: result.errors,
      ...(result.blocked ? { blocked: true } : {}),
      ...(result.configurationQuestions?.length ? { configurationQuestions: result.configurationQuestions } : {}),
      ...(result.capabilityGaps?.length ? { capabilityGaps: result.capabilityGaps } : {}),
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      ...(result.configurationQuestions?.length || missing.length ? { setup: {
        status: gaps.length ? "blocked" : missing.length ? "needs_installation" : "needs_input",
        label: "Setup required",
        ...(missing.length ? { missingConnectors: missingNames } : {}),
        nextQuestion: blockedQuestion ?? (offer.length
          ? `This workflow needs the Library connector${offer.length > 1 ? "s" : ""} ${offerNames.join(", ")}. Install ${offer.length > 1 ? "them" : "it"} now? You will be asked to approve the install.`
          : result.configurationQuestions?.[0] ?? `Install ${missingNames.join(", ")} from the Library page, then continue setup.`),
        ...(result.configurationQuestions?.length ? { questions: result.configurationQuestions } : {}),
        continueWith: { action: "continue_setup", composition_id: result.compositionRecordId,
          ...(offer.length ? { install: offer.map(s => s.id).join(",") } : {}), ...(installMissing ? {} : { install_missing: false }) },
        accountSetup: ACCOUNT_SETUP_GUIDANCE,
      } } : {}),
      ...installReport,
      rawResponse: capRawResponse(result.rawResponse),
      compositionRecordId: result.compositionRecordId,
      ...(result.suggestedInstalls && result.suggestedInstalls.length > 0
        ? { suggestedInstalls: result.suggestedInstalls }
        : {}),
    };
  }

  // Persist as a fresh flow + draft version. The flow is created DISABLED;
  // the user must publish + enable explicitly.
  // One transaction: a draft the save rules refuse (a webhook secret under
  // the floor, #1153) leaves no empty flow behind.
  // The composer's own name for the flow, unless it is blank or over the cap
  // the caller's name was held to.
  const composerName = workflowNameProblem(result.flow.displayName);
  const flowName = composerName.ok ? composerName.name : name;
  // A secret the composer wrote meets the floor however the store would treat it (#1153).
  const secretRefusal = assistantWebhookSecretRefusal(null, result.flow.trigger);
  if (secretRefusal) throw new Error(secretRefusal);
  // Step names are held to the same cap as an update's; nothing is saved.
  const stepRefusal = stepNameRefusal(null, result.flow.trigger);
  if (stepRefusal) throw new Error(`compose: the composed workflow's ${stepRefusal}; nothing was saved, compose it again`);
  const { flow, version } = getWorkflowDb().transaction(() => {
    const flow = createFlow({ projectId: project, metadata: { compositionRecordId: result.compositionRecordId } });
    return { flow, version: createDraftVersion({ flowId: flow.id, displayName: flowName, trigger: result.flow.trigger }) };
  })();
  return {
    ok: true,
    // What the contract check proved, and what the user should confirm. First,
    // so the framed payload's length cap cuts the flow summary, not this.
    ...(result.contractReport ? { contractReport: result.contractReport } : {}),
    flow: summarizeFlow(getFlow(flow.id) ?? flow),
    versionId: version.id,
    ...setupReadiness(flow.id, version.id, result.compositionRecordId),
    compositionRecordId: result.compositionRecordId,
    ...installReport,
  };
}

const MAX_INSTALLS_PER_CALL = 3;

/**
 * The Library IDs one compose / continue_setup call asks to install. The
 * Authority gate and the action both read `install` through this, so the card
 * names exactly what the action installs.
 */
function requestedInstalls(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (typeof value !== "string") throw new Error("install must be a comma-separated list of Library IDs");
  const ids = [...new Set(value.split(",").map(id => id.trim()).filter(Boolean))];
  if (ids.length > MAX_INSTALLS_PER_CALL) throw new Error(`install accepts at most ${MAX_INSTALLS_PER_CALL} Library connectors per call`);
  return ids;
}

/** requestedInstalls, refused before anything runs when this call cannot install them. */
function approvedInstalls(params: Record<string, unknown>, deps: ManageWorkflowDeps): string[] {
  const ids = requestedInstalls(params.install);
  if (!ids.length) return ids;
  if (params.install_missing === false) throw new Error("install cannot be combined with install_missing: false");
  if (!deps.installLibraryPiece || !deps.library?.length) throw new Error("Library installation is not available here; the user can install connectors from the Library page");
  const unknown = ids.filter(id => !deps.library!.some(e => e.id === id));
  if (unknown.length) throw new Error(`Unknown Library ID: ${unknown.join(", ")}. Use the IDs from setup.continueWith.install.`);
  // A pin (frozen when the card was raised) narrows the install to what the
  // card named; an entry that became missing since then is not installed.
  const pin = Array.isArray(params.pinned_installs) ? params.pinned_installs : null;
  return pin ? ids.filter(id => pin.includes(id)) : ids;
}


const ACCOUNT_SETUP_GUIDANCE = "Use Connected workspace for secure connector account setup, then select that saved account in the workflow step. Follow the connector's actual setup requirements. Never paste passwords, API keys or OAuth tokens into chat.";

function setupReadiness(flowId: string, versionId: string, compositionId: string) {
  const readiness = versionReadiness(flowId, versionId);
  const structure = compileWorkflow(getFlowVersion(versionId)?.trigger, { pieces: workflowReadinessServices()?.pieces, phase: 'composition' });
  const structureValid = structure.ready;
  // A missing (uninstalled) connector is a setup gap: install it from the
  // Library page. Only a genuine structural error needs the graph repaired.
  const state = structure.issues.some(i => i.code !== "PIECE")
    ? { status: "needs_repair", label: "Validation failed" } : { status: "needs_configuration", label: "Setup required" };
  const full = { validation: { structureValid, readyToRun: readiness.ready }, readiness, ...(!readiness.ready ? { setup: {
    ...state, fields: readiness.issues,
    editor: { flowId, versionId }, nextQuestion: readiness.issues.some(i => i.code === "CONNECTION_BINDING")
      ? ACCOUNT_SETUP_GUIDANCE : readiness.issues[0]?.message,
    accountSetup: ACCOUNT_SETUP_GUIDANCE,
    nextStep: SAVED_DRAFT_GUIDANCE,
    recheckWith: { action: "continue_setup", composition_id: compositionId },
  } } : {}) };
  if (JSON.stringify(full).length <= 1800) return full;
  return { ...validationSummary(flowId, versionId),
    validationReport: { action: "get", flow: flowId, version_id: versionId, view: "validation" },
    definition: { action: "get", flow: flowId, version_id: versionId, view: "definition" },
    ...(!readiness.ready ? { setup: { ...state,
      issueCount: readiness.issues.length, editor: { flowId, versionId }, accountSetup: ACCOUNT_SETUP_GUIDANCE,
      nextStep: SAVED_DRAFT_GUIDANCE,
      recheckWith: { action: "continue_setup", composition_id: compositionId },
    } } : {}) };
}

/**
 * The draft exists, so setup answers and connector installs are no longer
 * collected through chat: the remaining fields are the draft's own inputs, set
 * in the workflow editor. continue_setup then only rechecks readiness.
 */
const SAVED_DRAFT_GUIDANCE = "The draft is saved. Set the remaining fields in the workflow editor (setup.editor) and install connectors from the Library page; continue_setup only rechecks readiness and does not accept answers or installs for a saved draft.";

/** Where a setup chain stands: its latest attempt and the draft it saved, if any. Null when not found in this project. */
function setupChain(compositionId: string, project: string) {
  const requested = getWorkflowComposition(compositionId, project);
  if (!requested) return null;
  const root = (requested.specification.context?.workflowSetup as Record<string, unknown> | undefined)?.rootCompositionId;
  const rootId = typeof root === "string" ? root : requested.id;
  if (!getWorkflowComposition(rootId, project)) return null;
  const current = latestSetupComposition(rootId, project)!;
  const prior = current.specification.context?.workflowSetup as Record<string, unknown> | undefined;
  return { rootId, current, prior, installMissing: prior?.installMissing !== false, flowId: composedFlowId(current.id, project) };
}

async function actContinueSetup(compositionId: string, givenAnswers: unknown, installOption: unknown, deps: ManageWorkflowDeps, project: string, preinstall: string[] = []): Promise<Record<string, unknown>> {
  // Models send null or {} for an unused optional parameter: neither is an answer.
  const rawAnswers = givenAnswers === null || (typeof givenAnswers === "object" && !Array.isArray(givenAnswers) && !Object.keys(givenAnswers as object).length)
    ? undefined : givenAnswers;
  const chain = setupChain(compositionId, project);
  if (!chain) throw new Error("Workflow setup not found in this project");
  const { rootId, current, prior } = chain;
  // A journal left COMPOSING by a crash or an earlier process, or one that
  // stopped checkpointing long ago, no longer blocks the chain.
  if (compositionInProgress(current)) throw new Error("This workflow setup is already being prepared; wait for its current result");
  if (chain.flowId) {
    // Answers and installs are never silently dropped: a saved draft is
    // configured in the editor, so say so instead of returning ok.
    if (rawAnswers !== undefined || preinstall.length) {
      throw new Error(`This workflow's draft is already saved (flow ${chain.flowId}); continue_setup does not apply answers or installs to it, and nothing was installed or changed. Set these fields in the workflow editor (setup.editor) and install connectors from the Library page; call continue_setup with only composition_id to recheck readiness.`);
    }
    const flow = getFlowInProject(project, chain.flowId)!;
    const version = getLatestDraft(flow.id) ?? (flow.published_version_id ? getFlowVersion(flow.published_version_id) : null);
    if (!version) throw new Error("The saved workflow no longer has a version");
    return { ok: true, flow: summarizeFlow(flow), versionId: version.id, compositionRecordId: current.id,
      ...setupReadiness(flow.id, version.id, current.id) };
  }
  if (current.state === "VALIDATED") throw new Error("This setup already completed but its draft is unavailable; inspect the workflow list before starting another");
  if (rawAnswers !== undefined && (!rawAnswers || typeof rawAnswers !== "object" || Array.isArray(rawAnswers))) throw new Error("Setup answers must be a JSON object containing non-secret configuration");
  const answers = { ...(prior?.answers as Record<string, unknown> ?? {}), ...(rawAnswers as Record<string, unknown> ?? {}) };
  if (JSON.stringify(answers).length > 16000) throw new Error("Setup answers exceed 16,000 characters; provide a small redacted sample");
  const install = installOption === undefined ? prior?.installMissing !== false : installOption !== false;
  // A setup started with install_missing: false installs nothing unless this
  // call overrides it. The Authority gate reads the same stored setup and
  // raises no card for it; the refusal says so in case a card was raised
  // anyway (a failed read in the gate escalates to one).
  if (preinstall.length && !install) throw new Error("Nothing was installed, even if an install was just approved: this setup was started with install_missing: false. Ask the user whether connectors may now be installed; if so, continue_setup with install_missing: true and install");
  return actCompose(current.specification.name, current.specification.description, deps, project, current.specification.contract, install,
    { ...current.specification.context, workflowSetup: { rootCompositionId: rootId, previousCompositionId: current.id, answers, installMissing: install } }, preinstall);
}

function findFlowByDisplayName(project: string, name: string): FlowRow | null {
  const target = name.trim().toLowerCase();
  if (!target) return null;
  for (const flow of listAllFlows(project)) {
    const versionId = flow.published_version_id ?? getLatestDraft(flow.id)?.id ?? null;
    if (!versionId) continue;
    const version = getFlowVersion(versionId);
    if (version && version.displayName.toLowerCase() === target) return flow;
  }
  return null;
}

function capRawResponse(raw: string | null): string | null {
  if (raw === null) return null;
  if (raw.length <= RAW_RESPONSE_CAP) return raw;
  return raw.slice(0, RAW_RESPONSE_CAP) + `\n... (truncated, ${raw.length - RAW_RESPONSE_CAP} more chars)`;
}

/** Re-export for tests so they can inspect the parser output without going through the LLM. */
export type { ComposedFlow };

function actListRuns(project: string, flowRef: string | undefined, limit: number): Array<Record<string, unknown>> {
  const flow = flowRef ? resolveFlow(project, flowRef) : null;
  // Scoped even with no flow named (#844): this used to list every project's
  // runs, captured `failedStep` text included.
  const opts: Parameters<typeof listRuns>[0] = { limit, projectId: project };
  if (flow) opts.flowId = flow.id;
  const graphs = new Map<string, FlowTriggerNode | undefined>();
  return listRuns(opts).map((r) => summarizeRun(r, false, graphs));
}

function actGetRun(project: string, runId: string): Record<string, unknown> {
  // Through the run's FLOW's project, as the HTTP route does (#729).
  const run = getFlowRunInProject(project, runId);
  if (!run) throw new Error(`run not found: ${runId}`);
  const recovery = getRunRecovery(run.id);
  return { ...summarizeRun(run, true), ...(recovery ? { recovery } : {}) };
}

/** The link a resolution would store, as the card shows it; the raw text when it would be refused. */
function onboardingResourceText(branch: unknown, resource: unknown): unknown {
  try { return branch === 'clickup' || branch === 'drive' ? onboardingResource(branch, resource).url : resource; } catch { return resource; }
}

/** The same audited recovery decision as the dashboard's, made after the
 * person approved this call's card (see authorityGate). */
async function actResolveEffect(project: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const runId = requireString(params, "run_id");
  const run = getFlowRunInProject(project, runId);
  if (!run) throw new Error(`run not found: ${runId}`);
  const resolution = params.resolution;
  if (resolution !== "mark_done" && resolution !== "release") throw new Error("resolve_effect: resolution must be mark_done or release");
  const revision = getRunRecovery(run.id)?.revision;
  if (!revision) throw new Error("resolve_effect: only a finished, incomplete run can be resolved");
  const receipt = await decideRunRecovery(run.id, { requestId: "tool_" + randomUUID().replace(/-/g, ""), revision, action: resolution,
    effectId: requireString(params, "effect_id"), ...(typeof params.note === "string" && params.note.trim() ? { note: params.note } : {}) }, { via: "manage_workflow" });
  return { receipt };
}

function summarizeRun(stored: FlowRun, includeSteps = false, graphs = new Map<string, FlowTriggerNode | undefined>()): Record<string, unknown> {
  // Generated passwords and webhook credential headers, including those in
  // rows stored before the trigger withheld them, are not shown (read side).
  // A list caches each version's graph; a run with no failure message and no
  // steps to show is not walked at all.
  if (!graphs.has(stored.flowVersionId)) graphs.set(stored.flowVersionId, getFlowVersion(stored.flowVersionId)?.trigger);
  const trigger = graphs.get(stored.flowVersionId);
  const run = includeSteps || stored.failedStep?.errorMessage ? runAsShown(stored, trigger) : stored;
  // Q-05: a connection that changed under the run is refused by the engine's
  // fetch, which reports only a bare loading error; the reason lives here.
  const bindingRefusals = (run.connectionBindings ?? []).filter(binding => binding.refusal)
    .map(binding => ({ connection: binding.externalId, reason: binding.refusal!.message }));
  return {
    id: run.id,
    flow_id: run.flowId,
    status: run.status,
    environment: run.environment,
    triggeredBy: run.triggeredBy,
    startTime: run.startTime,
    finishTime: run.finishTime,
    durationMs: run.startTime && run.finishTime ? run.finishTime - run.startTime : null,
    stepsCount: run.stepsCount,
    failedStep: run.failedStep?.errorMessage
      ? { ...run.failedStep, errorMessage: redactFailedStepMessage(run.failedStep.name, run.failedStep.errorMessage, trigger) }
      : run.failedStep,
    ...(bindingRefusals.length ? { bindingRefusals } : {}),
    // Rows recorded before the worker handler redacted step inputs still hold them (#1153).
    ...(includeSteps ? { steps: run.steps } : {}),
  };
}
