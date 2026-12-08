import { dropboxStatus } from "../integrations/dropbox-connection";
import { heldComposition } from '../awareness/history-guard.ts';
import { registerNavigationCompatibility } from '../brief/registrations/navigation-compatibility';
import { registerReconciliation } from '../brief/registrations/reconciliation';
import { registerOnboarding } from '../brief/registrations/onboarding';
import { ConnectedWorkspace } from '../brief/connected-workspace';
import { MIN_BUN_VERSION, versionAtLeast } from '../util/bun-minimum.ts';
import { PILLOW_BANNER, PILLOW_BANNER_LINE } from '../util/banner.ts';
import { mailchimpStatus } from "../integrations/mailchimp-connection";
import { githubStatus } from '../integrations/github-connection';
import { trelloStatus } from "../integrations/trello-connection";
import { figmaStatus } from '../integrations/figma-connection';
import { zoomStatus } from '../integrations/zoom-connection';
import { gitlabStatus } from '../integrations/gitlab-connection';
import { pipedriveStatus } from '../integrations/pipedrive-connection';
import { helpScoutStatus } from '../integrations/help-scout-connection';
import { webflowStatus } from '../integrations/webflow-connection';
import { asanaStatus } from '../integrations/asana-connection';
import { todoistStatus } from '../integrations/todoist-connection';
import { wrikeStatus } from '../integrations/wrike-connection';
import { linearStatus } from '../integrations/linear-connection';
import { typeformStatus } from '../integrations/typeform-connection';
import { intercomStatus } from '../integrations/intercom-connection';
import { mondayStatus } from '../integrations/monday-connection';
import { calendlyStatus } from '../integrations/calendly-connection';
import { slackStatus } from "../integrations/slack-connection";
import { airtableStatus } from "../integrations/airtable-connection";
import { notionStatus } from "../integrations/notion-connection";
import { clickUpStatus } from '../integrations/clickup-connection';
import { connectedGoogle } from '../brief/connected-workspace-runtime';
import { registerConnections } from '../brief/registrations/connections';
import { WorkflowContext } from '../brief/workflow-context';
import { registerWorkflowContext } from '../brief/registrations/workflow-context';
import { WorkflowRemoval } from '../brief/workflow-removal';
import { registerWorkflowRemoval } from '../brief/registrations/workflow-removal';
import { MemoryForget } from '../brief/memory-forget';
import { registerMemoryForget } from '../brief/registrations/memory-forget';
import { getMemoryUsageLedger } from '../vault/memory-usage';
import { registerMemoryUsage } from '../brief/registrations/memory-usage';
import { MemoryStream } from '../brief/memory-stream';
import { registerMemoryStream } from '../brief/registrations/memory-stream';
import { Outcomes } from '../brief/outcomes';
import { registerOutcomes } from '../brief/registrations/outcomes';
import { GoalMeasurements } from '../brief/goal-measurements';
import { registerGoalMeasurements } from '../brief/registrations/goal-measurements';
import { documentFactBindings } from '../brief/decision-document-bindings';
import { DecisionDocuments } from '../brief/decision-documents';
import { registerDecisionEdits } from '../brief/registrations/decision-edits';
import { Recommendations } from '../brief/recommendations';
import { nextActionPlanner } from '../brief/recommendation-planner';
import { registerRecommendations } from '../brief/registrations/recommendations';
import { DecisionQueue } from '../brief/decisions';
import { registerDecisions } from '../brief/registrations/decisions';
import { AwarenessDeliveryPolicy } from './awareness-delivery-policy';
import { registerQuietAwareness } from '../brief/registrations/quiet-awareness';
import { OpportunityActivation } from '../brief/opportunity-activation';
import { registerOpportunityActivation } from '../brief/registrations/opportunity-activation';
import { PreparedOpportunities } from '../awareness/prepared-opportunities';
import { loadPreparedQualityGate } from '../awareness/prepared-quality-adapter';
import { registerPreparedOpportunities } from '../brief/registrations/prepared-opportunities';
import { registerCompositionIngredients } from '../brief/registrations/composition-ingredients';
import { registerChatAttachments } from '../brief/registrations/chat-attachments';
import { registerChatProgress } from '../brief/registrations/chat-progress';
import { BriefAttachmentProvider } from '../brief/attachments';
import { BriefCompositionProvider } from '../brief/composition';
import { registerWorkflowComposition } from '../brief/registrations/workflow-composition';
/**
 * J.A.R.V.I.S. Daemon
 *
 * Main entry point for the JARVIS daemon process.
 * Initializes database, registers real services (Agent, Observer, WebSocket),
 * starts health monitoring, and handles graceful shutdown.
 */

import { ProfileSettings } from '../brief/profile-settings';
import { registerProfileSettings } from '../brief/registrations/profile-settings';
import { configureWorkflowReadiness } from '../workflows/db/repos/flow-readiness';
import { switchedOffCard, workflowToolDeclarationRefusal, workflowToolSwitchRefusal } from '../workflows/runtime/workflow-ui-tools';
import { setDeletedWorkflowCardListener } from '../workflows/db/repos/flow-deletion';
import { pinUnpinnedEnabledFlows } from '../workflows/db/repos/binding-pins';
import { mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { siteProjectsDir } from "../util/jarvis-dirs.ts";
import { initDatabase, closeDb } from "../vault/schema.ts";
import { flushWindowState } from "./window-state.ts";
import { ServiceRegistry } from "./services.ts";
import { HealthMonitor } from "./health.ts";
import { absoluteDbPath, loadConfig, oldDbKeptNotice, resolveDataPaths } from "../config/loader.ts";
import { installLogFileSink, logFileIsProcessStdio } from "../util/log-file.ts";
import { resolveEngineCacheRetention, resolveEngineIdleTtlMs, resolvePlanningPolicy } from "./config-merge.ts";
import { activeTurns } from "./active-turns.ts";
import { writeLockedPort } from "./pid.ts";
import { AgentService } from "./agent-service.ts";
import { initDebugRpcGate, MIN_SECRET_LENGTH } from "./debug-rpc-gate.ts";
import { hardenProcessInspection } from "./process-hardening.ts";
import { modelExecDaemonWarning } from "../util/model-exec-marker.ts";
import { getRecorder, parseInteractionEvent } from "../skills/recorder.ts";
import { endRecordingForDesktopOff, onRecordingStopped } from "../actions/tools/skills.ts";
import { createObservation } from "../vault/observations.ts";
import { ObserverService, mapEventType } from "./observer-service.ts";
import { WebSocketService } from "./ws-service.ts";
import { warmRealtimeGateFor } from './realtime-gate.ts';
import { resolveRealtimeVoice } from "../config/realtime.ts";
import { isHostedInstall, realtimeEnablement } from "./usejarvis-ai.ts";
import { configureHostedDashboard, hostedDashboardDefault } from './hosted-dashboard';
import { EventReactor } from "./event-reactor.ts";
import { EventCoalescer } from "./event-coalescer.ts";
import { CommitmentExecutor } from "./commitment-executor.ts";
import { classifyEvent } from "./event-classifier.ts";
import { createApiRoutes, setCorsOrigin } from "./api-routes.ts";
import { loadWorkspaceId } from "./workspace-id.ts";
import { createPostSetupServices } from "./post-setup-services.ts";
import { createDaemonOnboardingAssembly } from "../onboarding-next/runtime/daemon-assembly.ts";
import { runtimeModules } from "../onboarding-next/runtime/generated/catalog.ts";
import { createBriefCapabilities } from '../brief/registrations/index.ts';
import { registerConversations } from '../brief/registrations/conversations.ts';
import { BriefConversationProvider } from '../brief/conversations.ts';
import { BriefChatTransport } from '../brief/chat-transport.ts';
import { registerChatTransport } from '../brief/registrations/chat-transport.ts';
import { registerChatState } from '../brief/registrations/chat-state.ts';
import type { BriefCapabilityId } from '../brief/capabilities.ts';
import { GoogleAuth } from "../integrations/google-auth.ts";
import { classifyGoogle, googleIdentity, makeGoogleAuth } from "../integrations/google-managed-refresh.ts";
import { ResearchQueue } from "./research-queue.ts";
import { setResearchQueueRef } from "../actions/tools/research.ts";
import { collectExecutionTargets } from "../actions/tools/sidecar-route.ts";
import { ChannelService, isChannelGuestThread } from "./channel-service.ts";
import { BackgroundAgentService } from "./background-agent-service.ts";
import { AuthorityEngine } from "../authority/engine.ts";
import { authorityConfigWarnings } from "../authority/config-validation.ts";
import { ApprovalManager, executionState, onApprovalDeadlineExpired, UNANSWERED_APPROVAL_TTL_MS, type ApprovalRequest } from "../authority/approval.ts";
import { applyEmergencyState } from "./emergency-state.ts";
import { AuditTrail } from "../authority/audit.ts";
import { isUpdateAvailable, SIDECAR_LATEST_VERSION, SIDECAR_RECOMMENDED_VERSION } from "../sidecar/compat.ts";
import { AuthorityLearner } from "../authority/learning.ts";
import { EmergencyController, setActiveEmergencyController } from "../authority/emergency.ts";
import { ApprovalDelivery, approvalToast, taskCompleteBody } from "../authority/approval-delivery.ts";
import { DeferredExecutor } from "../authority/deferred-executor.ts";
import { buildBackgroundProfile } from "../authority/background-profile.ts";
import { buildTaintGating } from "../authority/taint-gating.ts";
import { channelApprovalReply, notificationApprovalDecision, notificationDecisionNote } from "./approval-decision.ts";
import { approvalHeldByAwareness, approvalIsWatched } from "../authority/approval-provenance.ts";
import { sendDesktopNotificationReceipt } from "../comms/desktop-notify.ts";
import { channelLabel, failureText, projectFailure } from "../failures/projection.ts";
import { bindingRefusalNotifier, workflowRunNotice } from "../workflows/runtime/binding-refusals.ts";
import { ensureUiBuilt } from "./ui-autobuild.ts";
import { localIntegrationEnabled, buildLocalIntegrationUi } from "./local-integration.ts";
import { SidecarManager, buildEnrollmentUrls } from "../sidecar/manager.ts";
import { initNotchDemoGate } from "../notch/demo-gate.ts";
import { initScriptedModelGate } from "../llm/scripted.ts";
import { notchTurnNote } from "./notch-asks.ts";
import { notchAgentRung } from "./notch-agents.ts";
import { createNotch, notchApiRoutes, notchIsUp, notchRefreshWhere, notchShowing, notchSuggestionsNow, notchTurnsReady, setNotchAttachments, setNotchFinishSetup, setNotchSetWatching, startNotch, stopNotchFirst } from "./notch-wiring.ts";
import { PeerSetup } from "../peers/setup.ts";
import { resolveExternalOrigin } from "../util/external-origin.ts";
import { ensureWorkflowSchema } from "../workflows/db/index.ts";
import { Worker as WorkflowWorker, WORKFLOW_WORKER_CONCURRENCY } from "../workflows/queue/worker.ts";
import { recoverOrphanedJobs } from "../workflows/db/repos/job-queue.ts";
import { TimerWaitpointScheduler } from "../workflows/timer-scheduler.ts";
import { createRunFlowHandler, RUN_FLOW } from "../workflows/runner/handler.ts";
import { createWorkflowRoutes } from "../workflows/api/routes.ts";
import { TriggerManager } from "../workflows/runner/triggers/manager.ts";
import { OBSERVER_EVENT_TYPE_MAP } from "../workflows/runtime/event-types.ts";
import { WorkflowEventBus } from "../workflows/runtime/event-bus.ts";
import { WorkflowEventBuffer } from "../workflows/runtime/event-buffer.ts";
import { createComposerLlmClient } from "../actions/tools/composer-llm.ts";
import { composePersistedFlow } from '../actions/tools/persisted-workflow-composer.ts';
import { activePlanningPolicy, configurePlanningPolicy } from '../actions/tools/composition-provenance.ts';
import { SuggestionComposer } from '../awareness/suggestion-composer.ts';
import {
  bootstrapWorkflowEngine,
  type BootstrapWorkflowEngineResult,
} from "../workflows/runtime/engine-bootstrap.ts";
import { CredentialResolver } from "../workflows/credentials/adapter.ts";
import { createPieceLibraryChangeHandler } from "../workflows/runtime/piece-library-catalog.ts";
import { resolveSharedRuntimePaths } from "../workflows/runtime/shared-runtime-paths.ts";
import { buildSandboxServiceBackends } from "../workflows/runtime/service-backends.ts";
import { humanInputRefusal } from "../workflows/runtime/human-input-contract.ts";
import { workflowStepToolRefusal } from "../workflows/runtime/effect-capabilities.ts";
import { EngineFlowExecutor } from "../workflows/runner/engine-runtime/engine-flow-executor.ts";
import { forCard } from "../util/card-text.ts";
import { rebuildPanelInventory, trackPanelIn, untrackPanelIn, type PanelEntry } from "./panel-inventory.ts";
import { startChannelMessageRetention } from "./channel-message-retention.ts";
import { makePalettePick } from "./pebble-nav-tool.ts";
import { observerPause, pebbleBlinded, pushObserverPause, pushPebbleBlinded, whileAsleep, type ObserverPause } from "./pebble-blind.ts";
import { captureMayBeKept } from "../awareness/capture-guard.ts";
import { createSidecarOfflineNotifier } from "./sidecar-offline-notice.ts";
import { skipGenericSidecarEvent } from "./sidecar-event-routing.ts";
import { bindDesktopSwitch, bindScreenCaptureSwitch, desktopEnabledFromSection, desktopValueNeedsWarning, isDesktopEnabled } from "../actions/tools/desktop-guard.ts";
import { isNoLocalTools } from "../actions/tools/local-tools-guard.ts";

// Constants
const DEFAULT_PORT = 3142;  // JARVIS port

export interface DaemonConfig {
  port: number;
  dbPath: string;
  dataDir: string;
  healthCheckInterval?: number;  // ms
  noLocalTools?: boolean;        // disable local tool execution
  /**
   * Absolute path to a root-owned system config file (hosted mode, Phase 1
   * of usejarvis #66). When set, the loader reads EXCLUSIVELY from this
   * path - a missing/unreadable file is fatal (see validateSystemConfigPath)
   * rather than falling back to ~/.jarvis/config.yaml. Undefined for
   * self-host installs, which keep the forgiving loader defaults.
   */
  systemConfigPath?: string;
  /** Owner asked for a fresh database even though other install state exists (`--new-database`). */
  allowNewDatabase?: boolean;
}

let shutdownInProgress = false;
let suggestionComposer: SuggestionComposer | null = null;
let briefOpportunityActivation: OpportunityActivation | null = null;
let briefPreparedOpportunities: PreparedOpportunities | null = null;
let briefWorkflowComposition: BriefCompositionProvider | null = null;
let onboardingAssembly: ReturnType<typeof createDaemonOnboardingAssembly> | null = null;
let onboardingComposer: (() => import('../actions/tools/workflow-composer').ComposeDeps) | null = null;
/** What the workflow tool was built with, for the notch's agents (pass 11). Null until it has been. */
let notchWorkflowDeps: import('../actions/tools/manage-workflow.ts').ManageWorkflowDeps | null = null;
let registry: ServiceRegistry | null = null;
let healthMonitor: HealthMonitor | null = null;
let commitmentExecutor: CommitmentExecutor | null = null;
let bgAgent: BackgroundAgentService | null = null;
/** The program that talks to other people's Jarvises (src/peers/setup.ts). Null unless hosting manages them. */
let peerSetup: PeerSetup | null = null;
let awarenessService: import('../awareness/service.ts').AwarenessService | null = null;
// Starts the awareness service when screen awareness is turned on after a boot
// with it off (owner decision 2026-11-11); a no-op until post-setup is wired.
let startAwarenessIfNeeded: () => Promise<void> = async () => {};
// The awareness start in flight, if any: shutdown waits for it, so a start
// begun from the switch cannot leave a service running after stop.
let awarenessStarting: Promise<void> | null = null;
let goalService: import('../goals/service.ts').GoalService | null = null;
let workflowWorker: WorkflowWorker | null = null;
let triggerManager: TriggerManager | null = null;
let briefWorkflowRemoval: WorkflowRemoval | null = null;
let workflowEngineShutdown: (() => Promise<void>) | null = null;
let systemCron: import('./system-cron.ts').SystemCronService | null = null;
let usageAlerts: import('./usage-alerts-service.ts').UsageAlertsService | null = null;
let timerScheduler: TimerWaitpointScheduler | null = null;
let settingsReload: import('./settings-reload.ts').SettingsReloadCoordinator | null = null;
/** Graceful-drain deadline (ms), set from config at boot. Default 75s. */
let drainDeadlineMs = 75_000;

/**
 * Parse command line arguments
 */
export function parseArgs(argv: string[] = process.argv.slice(2)): Partial<DaemonConfig> {
  const args = argv;
  const config: Partial<DaemonConfig> = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case '--port':
        config.port = parseInt(args[++i]!, 10);
        break;
      case '--db-path':
        config.dbPath = args[++i]!;
        break;
      case '--data-dir':
        config.dataDir = args[++i]!;
        break;
      case '--health-interval':
        config.healthCheckInterval = parseInt(args[++i]!, 10);
        break;
      case '--no-local-tools':
        config.noLocalTools = true;
        break;
      case '--new-database':
        config.allowNewDatabase = true;
        break;
      case '--system-config': {
        // Hosted-mode flag (usejarvis #66): pin the config read to a
        // root-owned path. A missing value, or one that looks like another
        // flag, is a misinvocation - the loader's forgiving fallback is
        // exactly what must NOT engage here, so refuse the daemon rather
        // than quietly reading ~/.jarvis/config.yaml. startDaemon does the
        // fail-closed readability check once the value is in hand.
        const value = args[++i];
        if (!value || value.startsWith('-')) {
          console.error('[Daemon] --system-config requires a path');
          process.exit(1);
        }
        config.systemConfigPath = value;
        break;
      }
      case '--help':
      case '-h':
        console.log(`
J.A.R.V.I.S. Daemon

Usage:
  bun run src/daemon/index.ts [options]

Options:
  --port <number>          WebSocket server port (default: ${DEFAULT_PORT})
  --db-path <path>         Database file path (default: ~/.jarvis/jarvis.db)
  --data-dir <path>        Data directory (default: ~/.jarvis)
  --health-interval <ms>   Health check interval in ms (default: 30000)
  --new-database           Create an empty database even though this data directory has
                           other saved state (a missing or empty jarvis.db otherwise
                           stops the start so you can run jarvis restore)
  --no-local-tools         Keep the general tools (run_command, read_file, desktop, browser...) off
                           this host: they only run on a connected sidecar, i.e. your machine.
                           The site builder still builds and runs projects on this host.
  --system-config <path>   Read system config from an absolute, root-owned path
                           (hosted mode). A missing/unreadable file is fatal;
                           without the flag, the daemon reads ~/.jarvis/config.yaml.
  --help, -h               Show this help message

Example:
  bun run src/daemon/index.ts --port 3142 --data-dir ~/.jarvis
        `);
        process.exit(0);
    }
  }

  // Reject --system-config=<path>: the main scan above matches only the
  // exact token `--system-config`, so the `=` form would slip through as
  // `undefined` and let the daemon fall back to ~/.jarvis/config.yaml --
  // the fail-open mode the whole flag exists to prevent. No other flag in
  // this parser supports `=`, so loud refusal keeps the shape uniform.
  if (args.some(a => a.startsWith('--system-config='))) {
    console.error('[Daemon] --system-config takes a space-separated path, not --system-config=<path>');
    process.exit(1);
  }

  return config;
}

/**
 * Ensure data directory exists
 */
function ensureDataDir(dataDir: string): void {
  if (!existsSync(dataDir)) {
    console.log(`[Daemon] Creating data directory: ${dataDir}`);
    mkdirSync(dataDir, { recursive: true });
  }
}

/**
 * Log timestamp helper
 */
function logWithTimestamp(message: string): void {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] ${message}`);
}

/**
 * Exit status per fatal reason, following the workflow engine's shape
 * (src/workflows/activepieces/packages/server/engine/src/main.ts, which exits 3
 * and 4 for the same two reasons).
 *
 * The status is the ONLY thing a supervisor sees: the generated systemd unit
 * uses `Restart=on-failure` (src/cli/autostart.ts), and a crash that exits 0
 * left Jarvis down until someone restarted it by hand (#543). Anything not
 * listed here shuts down with 0 on purpose -- a signal, a drain, `jarvis stop`.
 */
const FATAL_EXIT_CODES: Partial<Record<ShutdownReason, number>> = {
  uncaughtException: 3,
  unhandledRejection: 4,
};

/**
 * Why the daemon is shutting down. A closed set, so a reason that is meant to
 * be fatal cannot become a silent clean exit through a typo -- the #543 bug.
 */
type ShutdownReason = 'SIGINT' | 'SIGTERM' | 'uncaughtException' | 'unhandledRejection';

/**
 * Teardown budget on a fatal path, instead of the configured `drainDeadlineMs`
 * (75s by default). The process is already in an undefined state, so there is
 * nothing to be gained by holding it there: give the durable parts a bounded
 * chance to finish and let the supervisor start a healthy daemon. Best effort,
 * not a guarantee -- the teardown awaits service stops that nothing bounds, and
 * armFatalExit is what makes sure the process leaves either way.
 */
const FATAL_DRAIN_DEADLINE_MS = 10_000;

/**
 * Grace on top of that budget before a fatal shutdown is forced. The drain
 * awaits several service `stop()`s that are not individually bounded, so a
 * handler that hangs there would leave the process alive-but-broken and
 * `Restart=on-failure` would never fire.
 */
const FATAL_FLUSH_GRACE_MS = 10_000;

/**
 * Make every exit from here on a failure, and guarantee one happens.
 *
 * `process.exitCode` covers an exit we do not reach on purpose (the loop
 * emptying, a later `process.exit()` with no argument). The timer covers the
 * drain hanging or throwing on its way out; it is deliberately NOT unref'd, so
 * an empty loop cannot exit 0 out from under it.
 */
function armFatalExit(code: number, budgetMs: number): void {
  process.exitCode = code;
  setTimeout(() => {
    console.error(`[Daemon] shutdown did not finish within ${budgetMs}ms; exiting ${code}`);
    process.exit(code);
  }, budgetMs);
}

/**
 * Handle graceful shutdown
 */
async function handleShutdown(signal: ShutdownReason): Promise<void> {
  // undefined for every deliberate shutdown, which must keep exiting 0:
  // something depends on `jarvis stop` succeeding.
  const fatalCode = FATAL_EXIT_CODES[signal];

  if (shutdownInProgress) {
    // A repeated SIGNAL means the operator/user wants to force-quit now. Status
    // 0, because this is still a shutdown they asked for: `jarvis drain` takes
    // up to 85s, a `jarvis stop` during it sends the second SIGTERM, and under
    // Restart=on-failure a non-zero status here brought JARVIS back five seconds
    // after the CLI reported it stopped (#543).
    if (signal === 'SIGINT' || signal === 'SIGTERM') {
      console.log('\n[Daemon] Second signal - forcing immediate exit');
      process.exit(0);
    }
    // But an internal error (uncaughtException/unhandledRejection) while we're
    // already draining -- e.g. a stray rejection from a still-streaming turn --
    // must NOT abort the drain (that would skip teardown + lose window state).
    // Nor does it change the status: a crash on the way out of a shutdown we
    // asked for is still a shutdown we asked for.
    console.warn(`[Daemon] ${signal} during drain (ignored; drain continues)`);
    return;
  }

  shutdownInProgress = true;
  const budgetMs = fatalCode === undefined ? drainDeadlineMs : Math.min(drainDeadlineMs, FATAL_DRAIN_DEADLINE_MS);
  // Before anything that can throw or hang, including the stop() below.
  if (fatalCode !== undefined) {
    armFatalExit(fatalCode, budgetMs + FATAL_FLUSH_GRACE_MS);
    // The cheap write, up front: on a fatal path the teardown that normally
    // reaches it sits behind service stops that nothing bounds, so the last
    // ~400ms of debounced per-room window bounds would be the first thing lost.
    // A no-op when nothing touched window state, it swallows its own I/O errors
    // (window-state.ts), and phase 3 still calls it on the way out.
    flushWindowState();
  }
  briefOpportunityActivation?.stop();
  briefOpportunityActivation = null;
  // The notch first, before the turns are waited for (./notch-wiring.ts).
  stopNotchFirst(() => commitmentExecutor?.stop());
  // Told to leave, so that it closes its line to the server in order. It would end with the brain anyway.
  // An organisation's server that runs here goes down with it, and comes back with the next brain.
  peerSetup?.stop();
  peerSetup = null;
  await briefPreparedOpportunities?.close();
  briefPreparedOpportunities = null;
  suggestionComposer?.stop();
  suggestionComposer = null;
  onboardingAssembly?.stop();
  await onboardingAssembly?.idle();
  onboardingAssembly = null; onboardingComposer = null;
  briefWorkflowComposition?.stop();
  briefWorkflowComposition = null;
  console.log(`\n[Daemon] Received ${signal}, draining gracefully (deadline ${budgetMs}ms)...`);

  try {
    // One wall-clock budget for the whole drain (turns + workflow), kept under
    // the supervisor's SIGKILL grace.
    const drainUntil = Date.now() + budgetMs;

    // ---- Phase 1: QUIESCE -- stop accepting NEW work; keep in-flight alive ----
    // New agent turns are refused (agent-service throws DrainingError); stop the
    // timer/event SOURCES that would spawn turns or workflow jobs. The agent, WS,
    // sidecar, and workflow worker stay UP so in-flight work can finish + stream.
    activeTurns.quiesce();

    // Stop the TIMER scheduler so it doesn't enqueue new resume jobs mid-drain.
    if (timerScheduler) {
      timerScheduler.stop();
      timerScheduler = null;
    }

    // Stop system cron (publishes cron.* events on the shared bus)
    if (systemCron) {
      systemCron.stop();
      systemCron = null;
    }

    // Stop the hosted usage threshold check
    if (usageAlerts) {
      usageAlerts.stop();
      usageAlerts = null;
    }

    // Stop commitment executor
    if (commitmentExecutor) {
      commitmentExecutor.stop();
      commitmentExecutor = null;
    }

    // Stop goal service
    if (goalService) {
      await goalService.stop();
      goalService = null;
    }

    // Stop awareness service (one still starting first finishes, then stops)
    await awarenessStarting;
    if (awarenessService) {
      await awarenessService.stop();
      awarenessService = null;
    }

    // Stop background agent (separate browser)
    if (bgAgent) {
      await bgAgent.stop();
      bgAgent = null;
    }

    // Stop the trigger manager so no NEW RUN_FLOW jobs get enqueued while we
    // drain (in-flight runs already claimed keep going).
    briefWorkflowRemoval?.stop();
    briefWorkflowRemoval = null;
    if (triggerManager) {
      await triggerManager.stop();
      triggerManager = null;
    }

    // Begin stopping the workflow worker NOW, unawaited: stop() flips
    // `running=false` synchronously so it won't claim a FRESH job during the
    // drain window (which would then get only a sliver of budget and orphan),
    // while its already-in-flight run keeps going. Awaited, bounded, in phase 3.
    const workerStopping = workflowWorker ? workflowWorker.stop() : null;

    // ---- Phase 2: DRAIN -- await in-flight agent turns up to the deadline ----
    // Per UPDATES.md a turn is NOT checkpointed mid-flight: if it overruns we
    // abandon it (the process exits, the user re-asks). Workflow runs ARE
    // durable (per-step checkpoint + resume), so they're handled in teardown.
    //
    // Which is why a fatal shutdown does not wait here at all: the turn would be
    // abandoned either way, and everything it waited would come off the workflow
    // worker's share of the budget in phase 3, where the wait CAN save a run.
    const turnBudget = fatalCode === undefined ? Math.max(0, drainUntil - Date.now()) : 0;
    const active = activeTurns.active;
    if (active > 0 && turnBudget > 0) console.log(`[Drain] waiting for ${active} in-flight turn(s)...`);
    const { drained, remaining } = await activeTurns.drain(turnBudget);
    if (drained) {
      if (active > 0) console.log('[Drain] all in-flight turns completed');
    } else if (turnBudget > 0) {
      console.log(`[Drain] deadline reached; abandoning ${remaining} in-flight turn(s) (user re-asks)`);
    } else {
      console.log(`[Drain] ${signal}: abandoning ${remaining} in-flight turn(s) at once (a turn cannot be resumed anyway)`);
    }

    // ---- Phase 3: TEARDOWN ----
    // Stop health monitor
    if (healthMonitor) {
      healthMonitor.stop();
    }

    // Stop all services (reverse order: websocket -> observers -> agent).
    // On a deliberate shutdown the turns above are drained first, so this drops
    // nothing live. On a fatal one they are deliberately NOT waited for, and
    // this still tears down under a running turn: AgentService.stop terminates
    // the primary agent anyway, so the turn ends here either way -- waiting for
    // it would only have spent the budget that phase 3 can still use.
    if (registry) {
      await registry.stopAll();
    }

    // Stop the workflow worker (drains its in-flight run, then exits the poll
    // loop) -- but bounded by the remaining budget. If a long run overruns, we
    // leave it RUNNING; the next boot's recoverOrphanedJobs retires it with
    // reconciliation guidance, since its effects cannot safely be replayed.
    if (workflowWorker) {
      const wfBudget = Math.max(2000, drainUntil - Date.now());
      const stopped = await Promise.race([
        (workerStopping ?? Promise.resolve()).then(() => true),
        new Promise<boolean>((r) => {
          const t = setTimeout(() => r(false), wfBudget);
          t.unref?.();
        }),
      ]);
      if (!stopped) {
        console.log('[Drain] workflow worker over deadline; in-flight run left RUNNING for boot-recovery');
      }
      workflowWorker = null;
    }

    // Stop the engine SandboxApi server (after the worker has drained, since
    // an in-flight engine subprocess may still be calling back to it).
    if (workflowEngineShutdown) {
      try { await workflowEngineShutdown(); } catch (e) {
        console.warn(`[Daemon] Workflow engine shutdown failed: ${(e as Error).message}`);
      }
      workflowEngineShutdown = null;
    }

    // Flush any debounced per-room window bounds before we exit, otherwise a
    // panel moved within the last 400 ms (the write debounce) is lost on quit.
    // Safe no-op if window-state was never touched this session.
    flushWindowState();

    // Close the shared DB. `closeWorkflowDb` aliases `closeDb` since the
    // workflow tables live in the same file -- one call is enough.
    closeDb();
    console.log('[Daemon] Database closed');

    console.log('[Daemon] Shutdown complete');
    process.exit(fatalCode ?? 0);
  } catch (error) {
    // Logged, but not a failure status on a deliberate shutdown: the daemon is
    // going down because it was asked to, and a non-zero status here would have
    // Restart=on-failure start it again right after `jarvis stop` reported
    // success (#543). A crash still carries its own code out.
    console.error('[Daemon] Error during shutdown:', error);
    process.exit(fatalCode ?? 0);
  }
}

/**
 * Print startup banner
 */
function printBanner(config: DaemonConfig): void {
  console.log(`\n${PILLOW_BANNER}\n\n${PILLOW_BANNER_LINE}\n  `);
  // Warn, not refuse: an older Bun still runs everything but HTTPS through the
  // workflow egress guard, and `jarvis doctor` reports it as a failure.
  if (!versionAtLeast(Bun.version, MIN_BUN_VERSION)) {
    console.warn(`[Daemon] Bun ${Bun.version} is older than ${MIN_BUN_VERSION}, which Jarvis needs: HTTPS from workflow HTTP steps and connection refresh cannot verify certificates. Run: bun upgrade`);
  }
  console.log('[Daemon] Configuration:');
  console.log(`  Port:      ${config.port}`);
  console.log(`  Data Dir:  ${config.dataDir}`);
  console.log(`  DB Path:   ${config.dbPath}`);
  console.log('');
}

/**
 * Start the JARVIS daemon
 */
export async function startDaemon(userConfig?: Partial<DaemonConfig>): Promise<void> {
  // Hosted-mode (usejarvis #66): when --system-config is set, the file at
  // that path is the sole authority. Fail-closed here BEFORE loadConfig runs:
  // a missing/unreadable file must NOT engage the loader's forgiving
  // ~/.jarvis/config.yaml fallback (that is what Phase 1 exists to prevent).
  // Self-host installs pass no flag and keep today's behavior.
  const systemConfigPath = userConfig?.systemConfigPath;
  if (systemConfigPath !== undefined) {
    const { validateSystemConfigPath } = await import('./system-config.ts');
    const check = await validateSystemConfigPath(systemConfigPath);
    if (!check.ok) {
      console.error(check.message);
      process.exit(1);
    }
  }

  // Load config from YAML (with defaults)
  let jarvisConfig;
  try {
    jarvisConfig = await loadConfig(systemConfigPath);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // "Failed to load", not "Failed to parse": loadConfig also rejects a value
    // it CAN parse but cannot honour, such as a daemon.port that is not a port
    // (#550), and "fix the YAML syntax or delete it" is bad advice for a working
    // config with one bad key. The message already says which one.
    console.error(`\n[Daemon] Failed to load config file: ${message}`);
    // Two advice lines: in hosted mode the file is root-owned and lives at
    // /etc/jarvis-host/instances/u_<id>/config.yaml, so "delete the file to
    // use defaults" names exactly the forgiving fallback this whole flag
    // exists to prevent -- and the tenant could not delete it anyway.
    if (systemConfigPath !== undefined) {
      console.error(`[Daemon] Fix the reported value in ${systemConfigPath} and restart; this file is managed by the hosting platform.\n`);
    } else {
      console.error(`[Daemon] Fix the reported value in ~/.jarvis/config.yaml, or delete the file to use defaults.\n`);
    }
    process.exit(1);
  }

  const localIntegration = localIntegrationEnabled(jarvisConfig);
  configureHostedDashboard(jarvisConfig);
  if (localIntegration) console.log("[Daemon] Local development: connected dashboard, real providers, persistent local data");

  // Resolve the bench debug gate once, before any service starts: it refuses a
  // hosted install and deletes JARVIS_DEBUG_RPC from process.env so explicit
  // `{ ...process.env }` spawns stop copying it (defense in depth only, see
  // debug-rpc-gate.ts). The outcome is logged next to the sidecar manager (6c).
  const debugRpcState = initDebugRpcGate({ hosted: isHostedInstall(jarvisConfig) });
  // The notch's demo gate, resolved at the same moment and for the same reason.
  const notchDemoState = initNotchDemoGate({ hosted: isHostedInstall(jarvisConfig) });
  // The stand-in model (src/llm/scripted.ts): only on an isolated development
  // brain with that gate open, and only once a script is loaded into it.
  initScriptedModelGate({ hosted: isHostedInstall(jarvisConfig), localIntegration, devGate: notchDemoState === 'open' });

  // File sink, installed here - the first thing after the config is readable
  // and before anything else boots - so the log captures startup too. A hosted
  // brain is a plain systemd process with no `StandardOutput=`, so without this
  // there is no per-instance file for the control plane to read (docs/LOGS.md).
  // Unset log_file_path = no file, which is the self-host default.
  const logFilePath = jarvisConfig.daemon.log_file_path?.trim();
  if (logFilePath) {
    // Skip the sink when the launcher ALREADY has our stdout/stderr open on
    // that exact file - `jarvis start -d`, `jarvis update`'s restart, the
    // launchd plist's StandardOutPath, a StandardOutput=append: someone put in
    // their own unit. Those hand us a descriptor bound to an inode, and the
    // sink's first compaction renames a new file over the path, leaving fds
    // 1/2 writing into an unlinked inode that grows without bound and that
    // `ls` cannot show (measured: 4 KB visible, 226 KB orphaned, nlink=0).
    // fstat on dev+ino rather than a string compare in each launcher, so this
    // covers launchers we have not written yet and is immune to symlinks,
    // bind mounts and $JARVIS_HOME spellings of the same file.
    if (logFileIsProcessStdio(logFilePath)) {
      console.log(`[Daemon] Log file: ${logFilePath} (written directly by the launcher; in-process sink not needed)`);
    } else {
      installLogFileSink({ path: logFilePath, maxBytes: jarvisConfig.daemon.log_file_max_bytes });
      // Logged AFTER the install so the file's own first line says where it is.
      console.log(`[Daemon] Log file: ${logFilePath}`);
    }
  }

  // Close this daemon's own /proc entries to every other process running as
  // this user (#546): its environment, its open files, its memory, ptrace
  // attach and core dumps. Linux only, a no-op elsewhere, and never fatal --
  // see process-hardening.ts for what survives and why engine reaping does.
  //
  // HERE in the order, and not earlier, because it needs the config to know
  // whether the operator turned it off, and not later because everything after
  // this point boots services, opens the database and spawns subprocesses.
  // Nothing between loadConfig() and this line reads /proc/self/environ,
  // /proc/self/io or /proc/self/fd: the config is YAML, the debug-RPC gate and
  // the model-exec marker read `process.env` in memory, and the log sink's
  // "are we already writing to this file" test is fstat on fds 1 and 2. After
  // the sink, so the outcome lands in the configured log file too.
  hardenProcessInspection({ allowInspection: jarvisConfig.daemon.allow_process_inspection });

  // Started from a command the assistant ran (#514): its env was stripped of
  // the daemon's secrets. After the file sink, so the configured log has it.
  const modelExecWarning = modelExecDaemonWarning();
  if (modelExecWarning) console.warn(`[Daemon] ${modelExecWarning}`);

  // Drain budget: default 75s; a non-positive value falls back; cap at 85s so a
  // misconfig can't push the drain past the supervisor's kill grace (systemd
  // TimeoutStopSec=90) and get SIGKILLed mid-drain.
  const configuredDrain = jarvisConfig.daemon.drain_deadline_ms;
  drainDeadlineMs = configuredDrain && configuredDrain > 0 ? configuredDrain : 75_000;
  if (drainDeadlineMs > 85_000) {
    console.warn(`[Daemon] drain_deadline_ms=${drainDeadlineMs} exceeds the safe ceiling; capping at 85000`);
    drainDeadlineMs = 85_000;
  }

  // Data dir and database: CLI args > config file (and JARVIS_HOME) > default.
  // Shared with `jarvis start`'s first-run check (resolveDataPaths).
  const dataPaths = resolveDataPaths(jarvisConfig.daemon, { dataDir: userConfig?.dataDir, dbPath: userConfig?.dbPath });
  const { dataDir, dbPath } = dataPaths;
  // browser_upload_file never sends files from here, wherever it is (#521), and
  // sends them only from the allowed roots (#527).
  {
    const uploadPolicy = await import('../actions/browser/upload-policy.ts');
    uploadPolicy.registerJarvisDataDir(dataDir);
    uploadPolicy.registerUploadRoots(jarvisConfig.browser?.upload_roots);
    // The refusal message tells the assistant to put files here, so it has to
    // exist. 0700: what is queued for upload is nobody else's business.
    uploadPolicy.ensureUploadStagingDir();
  }

  // Merge configuration
  const port = userConfig?.port ?? jarvisConfig.daemon.port ?? DEFAULT_PORT;
  const config: DaemonConfig = {
    port,
    dataDir,
    dbPath,
    healthCheckInterval: userConfig?.healthCheckInterval ?? 30000,
    noLocalTools: userConfig?.noLocalTools ?? false,
    systemConfigPath,
  };

  if (localIntegration && (dataDir !== jarvisConfig.daemon.data_dir || dbPath !== jarvisConfig.daemon.db_path || port !== jarvisConfig.daemon.port)) {
    throw new Error("Local integration cannot override its isolated vault or port through daemon arguments");
  }

  // Resolve the listen spec ONCE, before anything is persisted: a malformed
  // `daemon.listen` must fail fast here, not after the lockfile write (a
  // stale TCP lockfile from a mid-boot crash would mislead `jarvis stop`).
  const { resolveListen } = await import('../config/loader.ts');
  let listen: import('../config/loader.ts').ListenSpec;
  try {
    listen = resolveListen({ port, listen: jarvisConfig.daemon.listen });
  } catch (err) {
    console.error(`\n[Daemon] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  // A taken port is found now, in a moment, rather than after the whole boot
  // as a raw EADDRINUSE stack. Unix-socket mode binds no TCP port.
  if (listen.kind === 'tcp') {
    const { assertPortFree, PortUnavailableError } = await import('./port-check.ts');
    try {
      await assertPortFree(port, localIntegration ? '127.0.0.1' : undefined);
    } catch (err) {
      if (err instanceof PortUnavailableError) {
        console.error(`\n[Daemon] ${err.message}\n`);
        process.exit(1);
      }
      throw err;
    }
  }

  // Record the actual bound port in the lockfile so `jarvis stop` knows which
  // port to verify even when the daemon was started with --port, JARVIS_PORT,
  // or a mid-run config change. No-op if we don't hold the lock (e.g. tests).
  // In unix-socket mode no TCP port exists to verify, so nothing is recorded
  // and `jarvis stop` is pid-only (resolveStopPort returns port null).
  if (listen.kind === 'tcp') {
    writeLockedPort(port);
  }

  // If dbPath is relative, make it absolute within dataDir
  config.dbPath = absoluteDbPath(config.dbPath, config.dataDir);

  printBanner(config);
  // An install whose database never moved into its data dir keeps using it
  // where it is (resolveDataPaths); say so every start until it is moved.
  for (const line of oldDbKeptNotice(dataPaths) ?? []) console.warn(`[Daemon] ${line}`);

  try {
    // 1. Ensure data directory exists
    ensureDataDir(config.dataDir);

    // 2. Initialize database. An install that has other state but no database
    // (deleted, emptied) is lost data, not a new install: refuse rather than
    // start empty and lock out every enrolled device. `--new-database` is the
    // owner asking for a fresh one.
    const { assertDatabaseUsable, watchDatabaseFile } = await import('../vault/db-guard.ts');
    assertDatabaseUsable(config.dbPath, config.dataDir, { allowNew: userConfig?.allowNewDatabase });
    logWithTimestamp(`Initializing database at ${config.dbPath}`);
    initDatabase(config.dbPath);
    // Notice the file being deleted, emptied or swapped while running: writes
    // then stop with a loud error instead of going to a file that is gone.
    watchDatabaseFile(config.dbPath);
    const { syncInterviewProfileKnowledgeAtStartup } = await import('../vault/user-profile.ts');
    syncInterviewProfileKnowledgeAtStartup((message) => logWithTimestamp(message));
    logWithTimestamp('Database initialized successfully');

    // 2.0. Wire LLM usage tracking to the vault DB so every chatTier/streamTier
    // call appends an llm_usage row. Best-effort: tracking failures never break
    // the LLM call itself. Pass a resolver so DB reopens are picked up.
    const { setUsageDatabase } = await import('../llm/usage.ts');
    const { getDb } = await import('../vault/schema.ts');
    setUsageDatabase(() => {
      try { return getDb(); } catch { return null; }
    });

    const { BackgroundBudget, setBackgroundBudget, backgroundBudgetStatus } = await import('../llm/background-budget');
    setBackgroundBudget(new BackgroundBudget(() => getDb()));

    // 2.0b. Relocate a workflow encryption key still sitting in `cache/` into
    // the data-dir root, BEFORE the workflow schema check below and before any
    // credential is read. `cache/` is documented as disposable and is excluded
    // from `jarvis export`, so a key left there is absent from every backup of
    // the database it protects. Resolution still reads the old path, so this
    // having failed is never fatal: worst case the key stays where it is.
    const { migrateWorkflowEncryptionKeyToDataDir } = await import('../workflows/db/encryption.ts');
    try {
      migrateWorkflowEncryptionKeyToDataDir();
    } catch (err) {
      console.error('[Daemon] Workflow encryption key relocation failed; continuing with the existing path:', err);
    }

    // 2.1. Add workflow tables (flow / flow_run / flow_version /
    // app_connection / waitpoint / store_entry / workflow_file /
    // workflow_job / trigger_event) to the shared Jarvis DB. Idempotent.
    // Single file => single backup unit.
    ensureWorkflowSchema();
    logWithTimestamp('Workflow schema ready');

    // 2.1a. Opt-in strict credential encryption. Off unless the operator sets
    // JARVIS_REQUIRE_ENCRYPTED_CREDENTIALS=1, because every release from
    // v0.6.0 to v0.13.7 wrote plaintext `app_connection.value` rows and
    // refusing those before a deployment has converted would lock it out of
    // credentials it still needs. The gate refuses if unconverted rows
    // remain, and that refusal reaches the startup catch below, so the daemon
    // does not come up on a false assertion. See the helper for why.
    const { applyStrictCredentialEncryptionSetting } = await import('../workflows/db/credential-migration.ts');
    const { getWorkflowDb } = await import('../workflows/db/index.ts');
    if (applyStrictCredentialEncryptionSetting(getWorkflowDb())) {
      logWithTimestamp('Strict credential encryption enabled (plaintext credentials refused)');
    }

    // 2a. Seed webapp templates (upserts, safe to run every startup)
    // Under the data dir, so an instance with its own JARVIS_HOME needs nothing from $HOME.
    // A failure here is logged and skipped: the built-in templates are optional context.
    try {
      const { seedWebappTemplates } = await import('../vault/webapp-template-seeds.ts');
      seedWebappTemplates({ dataDir: jarvisConfig.daemon.data_dir.replace(/^~(?=$|[\\/])/, os.homedir()) });
    } catch (err) {
      logWithTimestamp(`Webapp templates were not seeded: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 2a-bis. Relocate a pre-JARVIS_HOME keychain into the data dir before
    // anything reads a credential, so hydration below sees the moved store and
    // a data-dir backup finally includes it. No-op on a normal ~/.jarvis
    // install, and it never removes the legacy pair unless the copy verified.
    const { migrateKeychainToDataDir } = await import('../vault/keychain.ts');
    try {
      migrateKeychainToDataDir();
    } catch (err) {
      console.error('[Daemon] Keychain relocation failed; continuing with the existing store:', err);
    }

    // 2a-ter. Seed the starter skills (structural replacement for templates).
    // Only fills absent skills, so recorded skills are preserved. Signing
    // needs the keychain, which is why this runs after the relocation above.
    try {
      const { seedSkills } = await import('../skills/seeds.ts');
      seedSkills();
    } catch (err) {
      console.error('[Daemon] Seeding starter skills failed; continuing without them:', err);
    }

    // 2b. Load all LLM settings (providers, credentials, single-LLM default,
    // tiers) from the DB + encrypted keychain. This is the sole source of LLM
    // config - config.yaml and env vars contribute nothing.
    const { mergeLLMSettingsIntoConfig } = await import('./llm-settings.ts');
    mergeLLMSettingsIntoConfig(jarvisConfig);
    logWithTimestamp('LLM settings loaded from database');

    // 2c. User-owned settings (personality, voice, authority, channels,
    // onboarding, ...) follow the same rule: the DB is the sole authority,
    // config.yaml is read-only system config the brain never writes. A
    // legacy file that still carries user sections seeds the DB exactly
    // once, then env overrides are re-applied so JARVIS_* still wins.
    const { importLegacyUserSettings, mergeUserSettingsIntoConfig } = await import('./user-settings.ts');
    const { readRawConfigFile, applyEnvOverrides } = await import('../config/loader.ts');
    const rawConfigFile = await readRawConfigFile(systemConfigPath).catch(() => null);
    const importedSections = importLegacyUserSettings(rawConfigFile);
    if (importedSections.length > 0) {
      logWithTimestamp(`Imported legacy config.yaml sections into the DB: ${importedSections.join(', ')}`);
    }
    mergeUserSettingsIntoConfig(jarvisConfig);
    applyEnvOverrides(jarvisConfig);
    logWithTimestamp('User settings loaded from database');

    // 2d. Cron timezone: hosted brains run on UTC VPSs, so every cron in the
    // process evaluates in the user's IANA timezone from the system config.
    if (jarvisConfig.timezone) {
      try {
        const { setCronTimezone } = await import('../lib/cron-scheduler.ts');
        setCronTimezone(jarvisConfig.timezone);
        logWithTimestamp(`Cron timezone: ${jarvisConfig.timezone}`);
      } catch {
        console.warn(`[Daemon] Invalid timezone "${jarvisConfig.timezone}" in config - using machine local time`);
      }
    }

    // 3. Create service registry
    registry = new ServiceRegistry();

    // 3a. Settings hot reload: constructed right after DB hydration so every
    // later block can register per-section appliers as its targets come into
    // scope (pebble providers, channels, observers, ...). The choke-point
    // listener makes EVERY saveUserSection/saveGoogleSettings — HTTP route,
    // voice intent, pebble toggle — schedule the section's appliers.
    const { SettingsReloadCoordinator } = await import('./settings-reload.ts');
    const { setSectionSavedListener } = await import('./user-settings.ts');
    const { reloadUsejarvisAiBlock, reloadUsejarvisBillingBlock, reloadUsejarvisIntegrationsBlock, reloadUsejarvisCollabBlock } = await import('../config/loader.ts');
    settingsReload = new SettingsReloadCoordinator(jarvisConfig, {
      // File-authoritative SYSTEM sections are re-read on every reloadAll so
      // a provisioner rotation of the usejarvis_ai key (or un-hosting) takes
      // effect on SIGHUP / POST /api/config/reload without a restart. Same
      // for the billing read's block, the hosted integrations link and the
      // hosted collab block (its secrets; managed peers read it live).
      reloadSystemSections: async (cfg) => {
        // Thread the --system-config path through: SIGHUP and POST
        // /api/config/reload must re-read the SAME root-owned file the boot
        // path read, never fall back to ~/.jarvis/config.yaml.
        await reloadUsejarvisAiBlock(cfg, systemConfigPath);
        await reloadUsejarvisBillingBlock(cfg, systemConfigPath);
        await reloadUsejarvisIntegrationsBlock(cfg, systemConfigPath);
        await reloadUsejarvisCollabBlock(cfg, systemConfigPath);
      },
    });
    setSectionSavedListener((section) => settingsReload?.sectionChanged(section));

    // 3b. Anonymous usage telemetry (opt-out). Constructed here so it can be
    //     registered before the LLM-dependent services and counts installs
    //     even while the daemon is still in onboarding/setup mode.
    const { TelemetryService } = await import('../telemetry/index.ts');
    const telemetryService = new TelemetryService({
      config: jarvisConfig,
      packageRoot: path.join(import.meta.dir, '..', '..'),
    });

    // 4. Create proactive modules
    const heartbeatConfig = jarvisConfig.heartbeat;
    const reactor = new EventReactor();
    const coalescer = new EventCoalescer();

    // 4b. Create GoogleAuth if configured
    let googleAuth: GoogleAuth | null = null;
    // The config the Google section was last applied from: whether the
    // connection may send (#957) reads the hosted leave from it.
    let googleConfigApplied: typeof jarvisConfig = jarvisConfig;
    // Managed instances have NO client credentials — the control plane holds
    // them — so this cannot key on their presence or hosted Google would never
    // start.
    googleAuth = makeGoogleAuth(jarvisConfig);
    // A config we REFUSED (a mis-rendered managed block) is logged HERE, once,
    // rather than by the classifier: that runs on every status poll too, and
    // logging inside it printed the same line twice per poll forever.
    const googleShape = classifyGoogle(jarvisConfig);
    if (googleShape.mode === 'none' && googleShape.reason) {
      console.error(`[Daemon] Google is disabled: ${googleShape.reason}`);
    }
    if (googleAuth) {
      if (googleAuth.isAuthenticated()) {
        console.log('[Daemon] Google OAuth: authenticated (Gmail + Calendar observers enabled)');
      } else {
        console.log('[Daemon] Google OAuth: credentials found but not authenticated');
        console.log('[Daemon] Run: bun run src/scripts/google-setup.ts to authorize');
      }
    }

    // 4c. Create research queue
    const researchQueue = new ResearchQueue();
    setResearchQueueRef(researchQueue);

    // 5. Create real services
    const agentService = new AgentService(jarvisConfig);
    // Assigned once the approval manager exists (#1314 m6); a switch turned
    // off before then has no workflow cards of this process to close.
    let closeSwitchedOffWorkflowCards: () => void = () => {};
    agentService.setResearchQueue(researchQueue);
    const observerService = config.noLocalTools
      ? null
      : new ObserverService(reactor, coalescer, googleAuth ?? undefined, config.dataDir);
    // Hosted push bridge targets (GOOGLE.md). All absent on self-hosted, where
    // the observers' own poll timers are the whole story.
    observerService?.setPushTargets({
      pubsubTopic: jarvisConfig.google?.pubsub_topic,
      pushCallback: jarvisConfig.google?.push_callback,
      channelToken: jarvisConfig.google?.channel_token,
    });
    // Hosted mode: daemon.listen = unix:/run/jarvis/u_<id>.sock binds a unix
    // socket and no TCP port at all (Caddy is the only way in). `listen` was
    // resolved (and validated) once, before the lockfile write above.
    const wsService = new WebSocketService(
      config.port,
      agentService,
      listen.kind === 'unix' ? listen.path : undefined,
      localIntegration ? '127.0.0.1' : undefined,
    );

    // 5b. Create channel service for external comms (Telegram, Discord)
    const channelService = new ChannelService(jarvisConfig, agentService);

    // 5c. Create commitment executor (notify-then-execute)
    const aggressiveness = heartbeatConfig?.aggressiveness ?? 'moderate';
    const executor = new CommitmentExecutor(aggressiveness as any);

    // 6. Wire reactor callback for WebSocket notifications
    reactor.setReactionCallback((text, priority) => {
      wsService.broadcastNotification(text, priority);
    });
    // Note: reactor.setAgentService + executor.setAgentService wired to bgAgent after startAll (step 10c)

    // 6b. Wire delegation progress to WebSocket for sub-agent visibility
    agentService.setDelegationProgressCallback((event) => {
      wsService.broadcastSubAgentProgress(event);
    });

    // 6b'. Phase 4: surface conv-tier task lifecycle events to the UI so it can
    // render status pills while a delegated task is in flight. No-op when the
    // user has not configured llm.tiers.conversation (classic orchestrator mode).
    agentService.setConvTaskEventListener((event) => {
      // Derive a stable `status` from the event TYPE so it matches what the
      // event actually represents (the record's mutable `status` field may
      // have advanced by the time this fires - e.g., a snapshotted
      // task_started event shouldn't claim status='completed').
      const statusForEvent =
        event.type === 'task_started' ? 'running' :
        event.type === 'task_completed' ? 'completed' :
        event.type === 'task_failed' ? 'failed' :
        'cancelled';
      wsService.broadcastTaskEvent({
        type: event.type,
        task_id: event.record.id,
        template: event.record.request.template,
        intent: event.record.request.intent,
        status: statusForEvent,
        elapsedMs: Date.now() - event.record.startedAt,
        summary: 'envelope' in event ? event.envelope.summary : undefined,
      });
    });

    // 6c. Create sidecar manager
    const sidecarManager = new SidecarManager(jarvisConfig.daemon.data_dir.replace('~', os.homedir()));
    const pebbleBlindDeps = { connected: () => sidecarManager.listConnected(), dispatchRPC: sidecarManager.dispatchRPC.bind(sidecarManager) };
    // Sleep means it sees nothing (notch pass 6). With the notch on, while
    // everything is stopped (Esc twice, the tray's Pause) the desktop apps'
    // observers are paused too: the pause used to freeze what Jarvis does and
    // leave it watching. Set once the pause controller exists, below.
    let asleepNow: () => boolean = () => false;
    const asleepPause = (pause: ObserverPause): ObserverPause => whileAsleep(pause, asleepNow());
    // A sidecar keeps its observer pause only in memory and starts unpaused:
    // tell every machine that connects (#1159).
    sidecarManager.onSidecarConnected((sc) => {
      const awarenessOn = (jarvisConfig.awareness as { enabled?: boolean } | undefined)?.enabled !== false;
      void pushObserverPause(pebbleBlindDeps, asleepPause(observerPause(awarenessOn, isDesktopEnabled())), sc.id);
    });

    // The bench harness backdoor must never be on quietly. Say so at startup,
    // every time, and say why a set secret did not enable it.
    if (debugRpcState === 'open') {
      console.warn('[Daemon] JARVIS_DEBUG_RPC is set: /api/debug/rpc is OPEN (secret-gated). Whoever holds the secret can call any RPC on every connected sidecar (shell commands, file read/write, clipboard, browser JavaScript, desktop input) with no approval step or audit trail. This exists for the control-plane acceptance harness only; unset it for normal use.');
    } else if (debugRpcState === 'too-short') {
      console.warn(`[Daemon] JARVIS_DEBUG_RPC is set but shorter than ${MIN_SECRET_LENGTH} characters; /api/debug/rpc stays disabled.`);
    } else if (debugRpcState === 'refused-hosted') {
      console.warn('[Daemon] JARVIS_DEBUG_RPC is ignored because this install counts as hosted (a usejarvis_ai block is configured, or daemon.listen is a unix: socket); /api/debug/rpc stays disabled.');
    }
    // Public-origin precedence: env > public_url > legacy brain_domain >
    // local fallback. Re-check env only to attribute the startup log source.
    const externalOrigin = resolveExternalOrigin(jarvisConfig);
    for (const warning of externalOrigin.warnings) {
      console.warn(`[ExternalOrigin] ${warning}`);
    }
    const brainSource: 'env' | 'config' | 'public_url' | 'default' = externalOrigin.source === 'public_url'
      ? (process.env.JARVIS_PUBLIC_URL ? 'env' : 'public_url')
      : externalOrigin.source === 'brain_domain'
        ? (process.env.JARVIS_BRAIN_DOMAIN ? 'env' : 'config')
        : 'default';
    const brainDomain = externalOrigin.httpOrigin;
    sidecarManager.setBrainUrl(brainDomain, brainSource);

    // Panel webviews must render the same brain origin the JWT pins: the sidecar
    // rejects any panel URL whose host differs from its brain claim, and serves
    // its token only to that origin. Derive the panel origin from the same
    // brain claim the manager signs so localhost / 127.0.0.1 / remote all agree.
    const pebbleBrainWs = buildEnrollmentUrls(brainDomain).brainWs;
    const pebblePanelOrigin = `${pebbleBrainWs.startsWith('wss') ? 'https' : 'http'}://${new URL(pebbleBrainWs).host}`;
    // The notch: its surface and its demo, before any desktop app connects (./notch-wiring.ts).
    createNotch({ sidecarManager, wsService, pebblePanelOrigin, notchDemoState });

    // 6d. Wire sidecar manager to WebSocket server for WS routing
    wsService.getServer().setSidecarManager(sidecarManager);

    // 6e. The desktop app's side of the brain, beyond the notch. The Pebble
    // that followed the cursor, its voice loop, its sub-pebble rail and its
    // hotkeys were removed on 8 December 2026: the notch replaced them. What
    // is left: a Pebble still up from an older brain is closed, the notch's
    // "May I watch?" switch, the skill recorder, and the room panels the
    // palette pick opens (tracked so their window bounds are kept).
    // `JARVIS_AMBIENT_UI=0` turns all of it off (headless servers, CI).
    if (process.env.JARVIS_AMBIENT_UI !== '0') {
      const closedOn = new Set<string>();
      sidecarManager.onSidecarConnected(async (sidecar) => {
        if (!sidecar.capabilities.includes('pebble') || closedOn.has(sidecar.id)) return;
        closedOn.add(sidecar.id);
        try {
          await sidecarManager.dispatchRPC(sidecar.id, 'pebble.close', {});
        } catch { /* none was up, or an older desktop app: nothing to close */ }
      });
      sidecarManager.onSidecarDisconnected((sidecarId) => { closedOn.delete(sidecarId); });

      // The notch's day one asks "May I watch?", and its answer is the
      // awareness switch: kept, applied in place, and shown on every machine.
      setNotchSetWatching(async (nextEnabled: boolean): Promise<boolean> => {
        const { persistAwarenessChoice } = await import('./user-settings.ts');
        (jarvisConfig.awareness as { enabled?: boolean }).enabled = nextEnabled;
        persistAwarenessChoice(nextEnabled);
        if (awarenessService) awarenessService.toggle(nextEnabled);
        if (!nextEnabled) closeSwitchedOffWorkflowCards();
        void pushPebbleBlinded(pebbleBlindDeps, pebbleBlinded(nextEnabled, isDesktopEnabled())).catch(() => {});
        void pushObserverPause(pebbleBlindDeps, asleepPause(observerPause(nextEnabled, isDesktopEnabled())));
        notchRefreshWhere();
        console.log(`[notch] watching was switched ${nextEnabled ? 'on' : 'off'} from the notch`);
        return nextEnabled && isDesktopEnabled();
      });

      // Skill recorder: while a record_skill session is live, the sidecar
      // emits ui_interaction events (each click/commit + the acted element's
      // SemanticRef). Buffer them for the compiler. Redaction happens inside
      // the recorder at push time, and this is the ONLY consumer: the
      // generic listener below skips these types, so the raw value never
      // reaches a dashboard socket or the coalescer. A malformed event is
      // dropped, never coerced into a click.
      sidecarManager.onEvent(async (_sidecarId, event) => {
        if (event.event_type === 'ui_recording') {
          const p = (event.payload ?? {}) as { state?: string; reason?: string };
          if (p.state === 'stopped') onRecordingStopped(typeof p.reason === 'string' ? p.reason : 'sidecar');
          return;
        }
        if (event.event_type !== 'ui_interaction') return;
        const rec = getRecorder();
        if (!rec.isRecording()) return;
        // desktop.enabled was turned off mid-recording (#905): stop it and
        // keep nothing it captured.
        if (!isDesktopEnabled()) {
          endRecordingForDesktopOff();
          return;
        }
        const interaction = parseInteractionEvent(event.payload);
        if (!interaction) {
          console.warn('[Daemon] Dropped malformed ui_interaction event from the sidecar');
          return;
        }
        rec.push(interaction);
      });

      // The room panels the palette pick opens (/api/palette/pick), tracked
      // per machine so each room's window bounds are remembered.
      const dashboardURL = (key: string): string => {
        // _panel_<key> renders ONLY the RoomBody inside the spawned native
        // window (no AppShell, no voice handlers) so the pebble's sidecar-
        // side voice loop is the single voice surface — no double voice.
        // Use _room_<key> in the dashboard SPA when the user wants the full
        // takeover with thread + rail context.
        return `${pebblePanelOrigin}/#/_panel_${key}`;
      };

      // W3-T3 — restore last-known bounds for a room (voice / palette
      // open). Saved values come from `~/.jarvis/window-state.json`,
      // populated by the panel.bounds_changed handler above. Fallback
      // is the room's catalog default with a sentinel x/y of -1 so the
      // sidecar picks a position near the cursor (the existing behaviour
      // for first-ever opens). Saved positions are NOT clamped here —
      // doing so requires knowing the active monitor layout from the
      // sidecar, which we don't have inline. Off-monitor saves still
      // work because Win11 re-snaps windows whose top-left lands in the
      // void to the primary monitor; the worst case is a one-time
      // re-position on the next user drag, which immediately re-saves.
      const boundsForRoom = (key: string, fallbackW: number, fallbackH: number): { x: number; y: number; w: number; h: number } => {
        const saved = (windowState).getRoomBounds(key);
        if (saved) return saved;
        return { x: -1, y: -1, w: fallbackW, h: fallbackH };
      };

      // Per-sidecar list of currently-open panels (oldest first; LAST is
      // the most recent). We resolve pronoun commands ("expand it") to
      // the last entry, and named commands ("expand the workflows
      // window") by searching back-to-front for a matching key — so
      // when two of the same room are open, the most-recent one wins.
      const panelsBySidecar = new Map<string, PanelEntry[]>();
      const trackPanel = (sidecarId: string, entry: PanelEntry): void => trackPanelIn(panelsBySidecar, sidecarId, entry);
      const untrackPanel = (sidecarId: string, id: string): void => untrackPanelIn(panelsBySidecar, sidecarId, id);

      // W3-T2 — persist per-room window bounds to ~/.jarvis/window-state.json
      // so reopening a room lands it where the user last left it. Bounds
      // come from the sidecar's 1 Hz poll as `panel.bounds_changed`
      // events; we resolve panel id → room key against the tracked
      // inventory above (palette + voice opens both register here).
      const windowState = await import('./window-state.ts');
      const { setRoomBounds } = windowState;
      sidecarManager.onEvent((sidecarId, event) => {
        if (event.event_type !== 'panel.bounds_changed') return;
        const payload = (event.payload ?? {}) as { panel_id?: string; x?: number; y?: number; w?: number; h?: number };
        if (!payload.panel_id || typeof payload.x !== 'number' || typeof payload.y !== 'number'
            || typeof payload.w !== 'number' || typeof payload.h !== 'number') {
          return;
        }
        const list = panelsBySidecar.get(sidecarId);
        const tracked = list?.find((e) => e.id === payload.panel_id);
        if (!tracked) return; // untracked panel (e.g. palette itself) — don't persist
        setRoomBounds(tracked.key, { x: payload.x, y: payload.y, w: payload.w, h: payload.h });
      });

      const panelsClosedDuringRebuild = new Map<string, Set<string>>();
      sidecarManager.onSidecarConnected((sidecar) => {
        if (!sidecar.capabilities.includes('windows')) return;
        const closed = new Set<string>();
        panelsClosedDuringRebuild.set(sidecar.id, closed);
        void rebuildPanelInventory(sidecar.id, panelsBySidecar,
          (id) => sidecarManager.dispatchRPC(id, 'panel.list', {}),
          () => panelsClosedDuringRebuild.get(sidecar.id) === closed ? closed : null)
          .then((added) => { if (added) console.log(`[ambient-ui] Found ${added} open window(s) on ${sidecar.id} after it connected`); })
          .catch((err) => console.warn(`[ambient-ui] panel.list on ${sidecar.id} failed:`, err instanceof Error ? err.message : err))
          .finally(() => { if (panelsClosedDuringRebuild.get(sidecar.id) === closed) panelsClosedDuringRebuild.delete(sidecar.id); });
      });

      sidecarManager.onEvent((sidecarId, event) => {
        if (event.event_type !== 'panel.closed') return;
        const payload = (event.payload ?? {}) as { panel_id?: string };
        if (!payload.panel_id) return;
        untrackPanel(sidecarId, payload.panel_id);
        panelsClosedDuringRebuild.get(sidecarId)?.add(payload.panel_id);
      });
      sidecarManager.onSidecarDisconnected((sidecarId) => {
        panelsBySidecar.delete(sidecarId);
        panelsClosedDuringRebuild.delete(sidecarId);
      });

      // The handler api-routes forwards a palette pick into: the room opens
      // as a tracked panel on the first connected machine.
      const { setPaletteHandler } = await import('./palette-controller.ts');
      setPaletteHandler({
        pick: makePalettePick({
          dispatchRPC: (sidecarId, method, params) => sidecarManager.dispatchRPC(sidecarId, method, params),
          dashboardURL,
          boundsForRoom,
          trackPanel,
          pickSidecar: () => sidecarManager.listSidecars().find((s) => s.connected)?.id ?? null,
          closePalette: async () => {},
        }),
        async close() {},
      });
    }

    // 7. Register services in startup order
    //    Agent first (needs DB), Observers second, Channels third, Sidecar, WebSocket last (needs Agent)
    registry.register(telemetryService);
    registry.register(agentService);
    if (observerService) registry.register(observerService);
    registry.register(channelService);
    registry.register(sidecarManager);
    registry.register(wsService);

    // 8. Start health monitor (before services, so API routes can reference it)
    healthMonitor = new HealthMonitor(registry, config.dbPath);

    // 8b. Wire channel service to WebSocket for cross-channel broadcasts
    wsService.setChannelService(channelService);

    // 8c. Wire TTS provider if configured
    if (jarvisConfig.tts?.enabled) {
      const { createTTSProvider } = await import('../comms/voice.ts');
      const { effectiveTtsForBinding, usejarvisVoiceCredentials } = await import('./usejarvis-ai.ts');
      const ttsBinding = effectiveTtsForBinding(jarvisConfig);
      const ttsProvider = ttsBinding
        ? createTTSProvider(ttsBinding, usejarvisVoiceCredentials(jarvisConfig))
        : null;
      if (ttsProvider) {
        wsService.setTTSProvider(ttsProvider);
        console.log(`[Daemon] TTS enabled: ${ttsBinding?.provider ?? 'edge'} (${jarvisConfig.tts.voice ?? 'en-US-AriaNeural'})`);
      }
    }

    // 8d. Wire STT provider for voice input via dashboard. Guard on the
    // BINDING result, not on config.stt existing (like channel-service):
    // the hosted default applies even when the section is absent.
    {
      const { createSTTProvider } = await import('../comms/voice.ts');
      const { effectiveSttForBinding, usejarvisVoiceCredentials } = await import('./usejarvis-ai.ts');
      const sttBinding = effectiveSttForBinding(jarvisConfig);
      const sttProvider = sttBinding
        ? createSTTProvider(sttBinding, usejarvisVoiceCredentials(jarvisConfig))
        : null;
      if (sttProvider) {
        wsService.setSTTProvider(sttProvider);
        console.log(`[Daemon] STT for voice input: ${sttBinding!.provider}`);
      }
    }

    // 8e. Wire Authority & Autonomy Engine
    const authorityConfig = jarvisConfig.authority ?? { default_level: 3 };
    const authorityEngine = new AuthorityEngine({
      default_level: authorityConfig.default_level,
      governed_categories: (authorityConfig.governed_categories ?? ['send_email', 'send_message', 'make_payment']) as any,
      overrides: (authorityConfig.overrides ?? []) as any,
      context_rules: (authorityConfig.context_rules ?? []) as any,
      learning: authorityConfig.learning ?? { enabled: true, suggest_threshold: 5 },
      emergency_state: authorityConfig.emergency_state ?? 'normal',
    });
    // A saved value the engine has to clamp is reported, never refused.
    for (const warning of authorityConfigWarnings(authorityConfig)) console.warn(`[Authority] ${warning}`);
    const approvalManager = new ApprovalManager();
    // A workflow card for a tool a switch just turned off (desktop control,
    // or screen awareness for the screenshot tools) is closed, not left
    // waiting to be approved into a refusal (#1314 m6).
    closeSwitchedOffWorkflowCards = () => {
      approvalManager.closeWorkflowCards(switchedOffCard(agentService?.getOrchestrator().getToolRegistry()), 'switched-off');
    };
    const auditTrail = new AuditTrail();
    const learner = new AuthorityLearner(authorityConfig.learning?.suggest_threshold ?? 5);
    const emergencyController = new EmergencyController();
    asleepNow = () => emergencyController.getState() !== 'normal';
    emergencyController.subscribe(() => {
      const awarenessOn = (jarvisConfig.awareness as { enabled?: boolean } | undefined)?.enabled !== false;
      void pushObserverPause(pebbleBlindDeps, asleepPause(observerPause(awarenessOn, isDesktopEnabled())));
    });
    const approvalDelivery = new ApprovalDelivery();
    const deferredExecutor = new DeferredExecutor(approvalManager, auditTrail);
    deferredExecutor.setLearner(learner);
    // Approved actions must respect the kill switch too, not just the gate.
    deferredExecutor.setEmergencyController(emergencyController);
    // ...and the permissions in force when they run, not when they were asked (Q-08).
    deferredExecutor.setAuthorityEngine(authorityEngine);
    // Tool dispatch, the workflow worker, triggers and continuations read the
    // same controller (Q-08).
    setActiveEmergencyController(emergencyController);
    // Startup reconciliation. Inline requests are owned by an authority gate
    // blocked in-process; any that survived a restart have no gate anymore,
    // so they go to the deferred path. An approved request that never got a
    // receipt either never started (nothing happened) or was interrupted
    // (it may have). Neither is run here; both wait for the user in Authority.
    const reconciled = approvalManager.reconcileAfterRestart();
    if (reconciled.demotedInline > 0) {
      console.log(`[Daemon] Demoted ${reconciled.demotedInline} orphaned inline approval(s) to deferred`);
    }
    if (reconciled.notStarted > 0 || reconciled.interrupted > 0) {
      console.log(`[Daemon] Approved actions left unresolved by the last shutdown: ${reconciled.notStarted} never started, ${reconciled.interrupted} interrupted. Awaiting a decision in Authority.`);
    }
    // A chat or background card nobody answered stops being approvable after
    // 24 hours, instead of never (Q-08). Workflow approvals are left alone.
    const expireUnanswered = () => {
      try {
        const expired = approvalManager.expireUnanswered(UNANSWERED_APPROVAL_TTL_MS);
        // Drop the cards from the dashboard, which would otherwise still offer them.
        for (const request of expired) wsService.broadcastApprovalUpdate(request);
        if (expired.length > 0) console.log(`[Daemon] ${expired.length} unanswered approval request(s) expired after 24 hours`);
      } catch (err) {
        console.error('[Daemon] Could not expire unanswered approvals:', err);
      }
    };
    expireUnanswered();
    setInterval(expireUnanswered, 10 * 60_000).unref?.();
    // Channel conversation messages are kept forever unless the owner set a
    // retention (#1167); then a daily sweep deletes the older ones.
    startChannelMessageRetention(jarvisConfig);
    // Finished workflow runs are kept forever unless the owner chose a limit in
    // Brief Settings; a finished job's stored input is dropped after a week.
    const { startRunHistoryRetention } = await import('../workflows/db/repos/run-retention.ts');
    startRunHistoryRetention();
    // A workflow card past its explicit deadline leaves the dashboard the same way.
    onApprovalDeadlineExpired(request => wsService.broadcastApprovalUpdate(request));
    // Phase 6.3.5b — let WS service resolve approvals from voice intents.
    wsService.setApprovalManager(approvalManager);
    wsService.setDeferredExecutor(deferredExecutor);
    // Voice-channel audit tagging for forensic separation from click path.
    wsService.setAuditTrail(auditTrail);

    startNotch({
      sidecarManager, agentService, wsService, getDb, dataDir, pebblePanelOrigin, notchDemoState, jarvisConfig, emergencyController,
      approvalManager, approvalDelivery, deferredExecutor, auditTrail, executor,
      googleAuthNow: () => googleAuth, bgAgentNow: () => bgAgent, workflowDepsNow: () => notchWorkflowDeps,
      setPeerSetup: (setup) => { peerSetup = setup; },
    });

    // Restore emergency state from config
    const savedEmergencyState = authorityConfig.emergency_state ?? 'normal';
    if (savedEmergencyState === 'paused') emergencyController.pause();
    else if (savedEmergencyState === 'killed') emergencyController.kill();

    // Pause holds promises too: nothing is announced or run while Jarvis is
    // paused or stopped, and each is announced again after Resume. Told the
    // state as it stands now as well: the restore above was before anyone
    // was listening.
    emergencyController.subscribe((state) => executor.onEmergency(state));
    executor.onEmergency(emergencyController.getState());

    // Persist emergency state changes to the DB settings store. The stop takes
    // effect in memory first; a failed save (a full disk) is retried and the
    // routes tell the owner it will not survive a restart until it works.
    const { saveUserSection: saveEmergencySection } = await import('./user-settings.ts');
    const { createEmergencyPersister } = await import('../authority/emergency-persistence.ts');
    const { noteStorageFailure, isStorageFullError } = await import('../vault/storage-health.ts');
    const persistEmergencyState = createEmergencyPersister({
      controller: emergencyController,
      save: (state) => {
        if (!jarvisConfig.authority) jarvisConfig.authority = { default_level: 3 } as any;
        jarvisConfig.authority.emergency_state = state;
        saveEmergencySection('authority', jarvisConfig.authority);
      },
      describe: (err) => isStorageFullError(err) ? 'the disk is full' : 'the database could not be written',
      onFailure: (err) => { noteStorageFailure(err); },
    });
    emergencyController.setStateChangeCallback((state) => {
      wsService.broadcastEmergencyState(state);
      // Pause holds, Kill stops (Q-08): stop runs and deny approvals on Kill,
      // release held steps on Resume, keep the engine's copy of the state.
      applyEmergencyState(state, { authorityEngine, approvalManager, auditTrail,
        onApprovalDenied: (request) => wsService.broadcastApprovalUpdate(request) });
      persistEmergencyState();
    });

    // 8f. Settings hot reload: per-section appliers. Everything they need
    // (wsService, channelService, registry, observers, authority) is in
    // scope here. Appliers are idempotent — routes that already apply a
    // change by hand (LLM, TTS) can keep doing so; a second run is harmless.
    settingsReload.setBroadcast((p) => wsService.broadcastSettingsApplied(p));

    // channels — Telegram/Discord adapters bake tokens (and the STT
    // provider) into their constructors, so restart-in-place is the apply.
    // Debounced so back-to-back saves reconnect the bots once.
    settingsReload.registerApplier('channels', async () => {
      await registry!.stopService('channels');
      await registry!.startService('channels');
    }, { debounceMs: 400 });

    // stt — swap the dashboard voice-input provider; live channel adapters
    // captured the old provider at construction, so chain a channels
    // restart when any channel is connected.
    settingsReload.registerApplier('stt', async (cfg) => {
      const { createSTTProvider } = await import('../comms/voice.ts');
      const { effectiveSttForBinding, usejarvisVoiceCredentials } = await import('./usejarvis-ai.ts');
      const sttBinding = effectiveSttForBinding(cfg);
      wsService.setSTTProvider(sttBinding ? createSTTProvider(sttBinding, usejarvisVoiceCredentials(cfg)) : null);
      if (Object.values(channelService.getChannelStatus()).some(Boolean)) {
        settingsReload!.sectionChanged('channels');
      }
    });

    // tts — same swap the /api/config/tts route already does by hand; this
    // also covers voice-command toggles and reloadAll, and clears the
    // provider on disable.
    settingsReload.registerApplier('tts', async (cfg) => {
      const { createTTSProvider } = await import('../comms/voice.ts');
      const { effectiveTtsForBinding, usejarvisVoiceCredentials } = await import('./usejarvis-ai.ts');
      const ttsBinding = cfg.tts?.enabled ? effectiveTtsForBinding(cfg) : undefined;
      wsService.setTTSProvider(ttsBinding ? createTTSProvider(ttsBinding, usejarvisVoiceCredentials(cfg)) : null);
    });

    // google — refresh the auth (disconnect unlinks the tokens file; the
    // null-first reload drops the stale in-memory tokens), hand it to the
    // observers and restart them so EmailSync/CalendarSync re-capture it.
    let lastGoogleCreds = googleIdentity(jarvisConfig);
    settingsReload.registerApplier('google', async (cfg) => {
      googleConfigApplied = cfg;
      const creds = googleIdentity(cfg);
      if (!creds) {
        googleAuth = null;
      } else if (googleAuth && creds === lastGoogleCreds) {
        googleAuth.reloadTokensFromDisk();
      } else {
        googleAuth = makeGoogleAuth(cfg);
      }
      lastGoogleCreds = creds;
      if (observerService) {
        observerService.setGoogleAuth(googleAuth);
        // Re-read alongside the auth so the watches are armed from the live
        // config rather than whatever booted. (The notify secret and channel
        // token are keyed by the INSTANCE id, which a migration preserves, so
        // those two do not actually change on a move — the topic and callback
        // can, if the deployment's config did.)
        observerService.setPushTargets({
          pubsubTopic: cfg.google?.pubsub_topic,
          pushCallback: cfg.google?.push_callback,
          channelToken: cfg.google?.channel_token,
        });
        await registry!.stopService('observers');
        await registry!.startService('observers');
      }
    });

    // llm — routes keep their synchronous hotReloadLLMProviders call for an
    // accurate response; this covers reloadAll/SIGHUP (external DB edits).
    settingsReload.registerApplier('llm', async (cfg) => {
      const { hotReloadLLMProviders } = await import('./llm-settings.ts');
      hotReloadLLMProviders(cfg, agentService.getLLMManager());
      agentService.syncConversationTier();
      // `mergeLLMSettingsIntoConfig` REPLACES `config.llm.providers` rather
      // than mutating it, so the orchestrator's boot-time reference is
      // detached on every reload. Re-hand it, or the tool filter keeps
      // classifying provider kinds from a snapshot that no longer matches
      // the tier map it is being asked about -- and a provider re-pointed
      // from a local endpoint to a remote one would still read as local.
      agentService.getOrchestrator().setToolFilterProviders(cfg.llm?.providers);
      bgAgent?.getOrchestrator().setToolFilterProviders(cfg.llm?.providers);
    });

    // authority — keep the engine's construction-time snapshot in sync on a
    // full reload (mirror of the POST /api/authority/config mapping).
    // emergency_state is excluded: EmergencyController owns it.
    settingsReload.registerApplier('authority', async (cfg) => {
      const a = cfg.authority;
      if (!a) return;
      const current = authorityEngine.getConfig();
      authorityEngine.updateConfig({
        ...current,
        default_level: a.default_level ?? current.default_level,
        governed_categories: (a.governed_categories ?? current.governed_categories) as any,
        overrides: (a.overrides ?? current.overrides) as any,
        context_rules: (a.context_rules ?? current.context_rules) as any,
        learning: a.learning ?? current.learning,
      });
      // The background agent's extra restrictions live beside the shared
      // config; rebuild its profile so a dashboard/file edit applies live.
      bgAgent?.setAuthorityProfile(buildBackgroundProfile(a.background));
      agentService.getOrchestrator().setTaintGating(buildTaintGating(a.taint_gating));
    });

    // awareness — the service snapshots its sub-config at construction; the
    // enabled flag is the one knob with a live setter today.
    settingsReload.registerApplier('awareness', async (cfg) => {
      // Off at boot left no service to toggle: turning it on starts one.
      if (awarenessService) awarenessService.toggle(cfg.awareness?.enabled !== false);
      else if (cfg.awareness?.enabled !== false) await startAwarenessIfNeeded();
      if (cfg.awareness?.enabled === false) closeSwitchedOffWorkflowCards();
      // Back on: the screen-derived approval cards held while it was off go out now.
      else void approvalDelivery.resumeHeld((id) => approvalManager.getRequest(id));
      // The glyph follows the stored choice too, on every pebble (#1157).
      // Not awaited: appliers run in one serialized queue, and a sidecar RPC can take 30s to give up.
      void pushPebbleBlinded(pebbleBlindDeps, pebbleBlinded(cfg.awareness?.enabled !== false, isDesktopEnabled()));
      void pushObserverPause(pebbleBlindDeps, asleepPause(observerPause(cfg.awareness?.enabled !== false, isDesktopEnabled())));
      notchRefreshWhere();
    });
    // desktop (#905): Settings writes it at run time (POST /api/config/desktop,
    // #1159). Tools, captures and the prompt read the switch live; what is
    // already running is stopped here: a skill recording's input hooks on the
    // sidecar. The pebble glyph follows too, as it does for awareness.
    settingsReload.registerApplier('desktop', async (cfg) => {
      if (!isDesktopEnabled()) closeSwitchedOffWorkflowCards();
      if (!isDesktopEnabled() && endRecordingForDesktopOff()) {
        console.log('[Tools] desktop.enabled turned off: the running skill recording was stopped and discarded.');
      }
      // Not awaited, like the awareness applier's push. The sidecar observers
      // follow desktop.enabled too (#1159).
      void pushPebbleBlinded(pebbleBlindDeps, pebbleBlinded(cfg.awareness?.enabled !== false, isDesktopEnabled()));
      void pushObserverPause(pebbleBlindDeps, asleepPause(observerPause(cfg.awareness?.enabled !== false, isDesktopEnabled())));
      notchRefreshWhere();
    });
    // voice: resolveRealtimeVoice reads live config per call, so it needs no
    // applier.

    // ── Tray menu live data (design: usejarvis-tray §00) ──
    // Push a status snapshot to each connected sidecar every few seconds so the
    // tray menu (read on open) shows pending approvals, pause state, health, and
    // the recent-activity block. The pebble state is pushed separately by the
    // ambient-ui loop, deduped.
    const trayRelTime = (ts: number): string => {
      const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
      if (s < 60) return 'just now';
      const m = Math.floor(s / 60);
      if (m < 60) return `${m}m`;
      const h = Math.floor(m / 60);
      if (h < 24) return `${h}h`;
      return `${Math.floor(h / 24)}d`;
    };
    // Humanize a tool_name ("send_email") into a short activity label ("Send email").
    const trayHumanizeTool = (tool: string): string => {
      const words = tool.replace(/[_-]+/g, ' ').trim();
      return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Action';
    };
    // Recent activity = the last few actions Jarvis actually carried out, newest
    // first. Sourced from approvals that were approved/executed (the actions the
    // user cares about); auto-approved low-risk actions aren't gated so don't
    // appear here. Best-effort — never let it break the heartbeat.
    const buildTrayRecent = (): string[] => {
      try {
        return approvalManager
          .getHistory({ limit: 8 })
          // Carried out means a receipt that says so: an approval not yet run,
          // or one refused, failed or uncertain, is not (Q-08).
          .filter((r) => r.status === 'executed' && (r.execution_outcome ?? 'committed') === 'committed')
          .slice(0, 3)
          .map((r) => `${trayHumanizeTool(r.tool_name)} · ${trayRelTime(r.executed_at ?? r.decided_at ?? r.created_at)}`);
      } catch {
        return [];
      }
    };
    const trayStatusTimer = setInterval(() => {
      try {
        const connected = sidecarManager.getConnectedSidecars();
        if (connected.length === 0) return;
        const enrolled = sidecarManager.listSidecars().length || connected.length;
        const payload = {
          waiting: approvalManager.getPending().length + approvalManager.getUnresolved().length,
          paused: emergencyController.getState() === 'paused',
          brain_online: true,
          port: config.port,
          sidecars: `${connected.length}/${enrolled}`,
          recent: buildTrayRecent(),
        };
        for (const sc of connected) {
          void sidecarManager.dispatchRPC(sc.id, 'tray.status', payload).catch(() => {});
        }
      } catch {
        /* best-effort heartbeat */
      }
    }, 4000);
    trayStatusTimer.unref?.(); // the heartbeat must not keep the process alive

    // Tray → brain: the "Pause Jarvis" toggle drives the emergency controller.
    // ("Mute microphone" is mic control the sidecar owns locally, not here.)
    sidecarManager.onEvent((_sidecarId, event) => {
      if (event.event_type !== 'tray.set_pause') return;
      const paused = (event.payload as { paused?: boolean } | undefined)?.paused === true;
      if (paused) emergencyController.pause();
      else emergencyController.resume();
    });

    // ── Outbound OS notifications (design: usejarvis-tray §01) ──
    // The four reasons Jarvis interrupts: it needs your OK (approval), it
    // finished (done), a machine dropped (sidecar), or an update is ready
    // (update). Each is raised natively by the sidecar via notify.show; the
    // user's choice returns as a notify.action event. Book 08 originally held
    // Approve/Deny to ordinary actions and gave irreversible ones "Review in
    // Jarvis" only; the founder opted to allow Approve/Deny on every approval
    // notification (the impact still shows in the body's meta as a risk cue).
    // A payment is the exception since 12 November: it is approved on the
    // dashboard only (approvalDashboardOnly), so its toast is review-only.
    // Since #791 a toast too long to read whole is review-only whatever its
    // impact (approvalToast, TOAST_APPROVABLE_MAX_COLUMNS).
    // All four reasons are wired: approval, done (an approved action finished),
    // sidecar-offline, and update (a connecting sidecar that is behind and
    // cannot update itself; see the onSidecarConnected handler below).
    // Returns whether any computer was connected to show it: a caller that
    // tells something only once must not count a notice nobody saw (#1080).
    const notifyAll = (payload: Record<string, unknown>): boolean => {
      const connected = sidecarManager.getConnectedSidecars();
      for (const sc of connected) {
        void sidecarManager.dispatchRPC(sc.id, 'notify.show', payload).catch(() => {});
      }
      return connected.length > 0;
    };

    // Whole, readable requests can be approved from a notification. On-screen
    // review uses main's approval_review kind, including on macOS. A held
    // decision can redisplay the card with an explanation in its meta.
    const notifyApproval = (req: ApprovalRequest, note?: string): void => {
      const { approvable: _approvable, ...toast } = approvalToast(req);
      // Keep the full action description; any refusal explains the existing card.
      notifyAll(note ? { ...toast, meta: `${toast.meta} · ${note}` } : toast);
    };

    // New pending approvals → one notification each, deduped and recent-only so a
    // sidecar reconnect doesn't blast the whole backlog. The same poll also
    // catches approvals that just finished executing → the "done" notification.
    const notifiedApprovalIds = new Set<string>();
    const notifiedDoneIds = new Set<string>();
    const approvalNotifyTimer = setInterval(() => {
      try {
        if (sidecarManager.getConnectedSidecars().length === 0) return;
        // While a notch is up it is the one that asks and the one that says
        // "done": a toast for the same thing would ask twice. The ids are
        // still marked as told, so a notch that goes away does not release
        // a backlog of toasts.
        const notchTells = notchShowing();
        for (const req of approvalManager.getPending()) {
          if (notifiedApprovalIds.has(req.id)) continue;
          // Held while screen awareness is off (#1314 follow-up): not shown,
          // and not marked as notified, so it is if awareness comes back soon.
          if (approvalHeldByAwareness(req)) continue;
          notifiedApprovalIds.add(req.id);
          // A step of a job the owner watches on the notch: it is asked there, with the job, and by no toast.
          if (approvalIsWatched(req)) continue;
          if (notchTells) continue;
          if (Date.now() - req.created_at > 60_000) continue; // skip the backlog
          // Approve/Deny only when the toast can show the full request.
          // Requests requiring on-screen review remain dashboard-only.
          notifyApproval(req);
        }
        if (notifiedApprovalIds.size > 200) {
          const pending = new Set(approvalManager.getPending().map((r) => r.id));
          for (const id of notifiedApprovalIds) if (!pending.has(id)) notifiedApprovalIds.delete(id);
        }

        // Approved actions that finished → the "Task complete" (done) notification
        // — the design's own example (the send_email you approved, sent). Scoped
        // to executed approvals for now: a bounded, non-naggy source (you approved
        // them); broader task-done hooks can feed the same path later. Ordered by
        // creation, but approvals execute shortly after creation, so the recent
        // window catches them.
        const executed = approvalManager.getHistory({ status: 'executed', limit: 12 });
        for (const req of executed) {
          if (notifiedDoneIds.has(req.id)) continue;
          notifiedDoneIds.add(req.id);
          if (notchTells) continue;
          // Only a run whose receipt says it happened is "complete" (Q-08).
          if ((req.execution_outcome ?? 'committed') !== 'committed') continue;
          const doneAt = req.executed_at ?? req.decided_at ?? req.created_at;
          if (Date.now() - doneAt > 60_000) continue; // skip the backlog
          notifyAll({
            id: `done:${req.id}`,
            kind: 'done',
            title: 'Task complete',
            // What it did, not why it needed approval (#813).
            body: taskCompleteBody(req) || `${trayHumanizeTool(req.tool_name)} finished.`,
            actions: [
              { id: 'view', label: 'View', primary: true },
              { id: 'dismiss', label: 'Dismiss' },
            ],
          });
        }
        if (notifiedDoneIds.size > 200) {
          const recent = new Set(executed.map((r) => r.id));
          for (const id of notifiedDoneIds) if (!recent.has(id)) notifiedDoneIds.delete(id);
        }
      } catch {
        /* best-effort */
      }
    }, 3000);
    approvalNotifyTimer.unref?.();

    // A machine dropped -> tell the other connected sidecars (below). On
    // connect we also fire the "update" notification when the sidecar is
    // behind: below SIDECAR_RECOMMENDED_VERSION ('suggested'), or behind the
    // sidecar this brain ships with. Only for sidecars that predate
    // self-update (no update_* feature): newer ones prompt natively at
    // startup or get the dashboard hint, and a second nudge would be noise.
    // Sent only to that machine, deduped per (id, version) for this brain
    // process so a reconnect flap can't nag.
    const notifiedUpdateKeys = new Set<string>();
    sidecarManager.onSidecarConnected((sc) => {
      const behind = sc.updateStatus === 'suggested' || isUpdateAvailable(sc.version);
      const selfUpdating = sc.features?.some((f) => f === 'update_prompt' || f === 'update_apply') ?? false;
      if (behind && !selfUpdating) {
        const key = `${sc.id}:${sc.version}`;
        if (!notifiedUpdateKeys.has(key)) {
          notifiedUpdateKeys.add(key);
          const target = sc.updateStatus === 'suggested' && !isUpdateAvailable(sc.version)
            ? `${SIDECAR_RECOMMENDED_VERSION} is recommended`
            : `${SIDECAR_LATEST_VERSION} is available`;
          void sidecarManager.dispatchRPC(sc.id, 'notify.show', {
            id: `update:${sc.id}`,
            kind: 'update',
            title: 'Update Jarvis',
            body: `This machine is on ${sc.version}; ${target}.`,
            destructive: false,
            actions: [
              { id: 'review', label: 'Open Jarvis', primary: true },
              { id: 'later', label: 'Later' },
            ],
          }).catch(() => {});
        }
      }
    });
    // Offline toasts: grace timer, per-machine cooldown armed only by a
    // notice someone received (sidecar-offline-notice.ts, #1160).
    const offlineNotifier = createSidecarOfflineNotifier({ notify: notifyAll });
    sidecarManager.onSidecarConnected((sc) => offlineNotifier.connected(sc.id, sc.name));
    sidecarManager.onSidecarDisconnected((id) => offlineNotifier.disconnected(id));

    // The user's choice from a notification. Only the approval buttons act on the
    // brain (Approve/Deny, mirroring the dashboard endpoint); 'review'/'dismiss'
    // are handled sidecar-side (it opened the app) so there's nothing to do here.
    sidecarManager.onEvent((_sidecarId, event) => {
      if (event.event_type !== 'notify.action') return;
      void notificationApprovalDecision(event.payload, { approvalManager, deferredExecutor, wsService, auditTrail })
        .then((outcome) => {
          if (!outcome) return;
          const note = notificationDecisionNote(outcome);
          if (note && (outcome.status === 'needs_dashboard' || outcome.status === 'held')) notifyApproval(outcome.request, note);
        })
        .catch((err) => console.error('[Daemon] notification approval decision failed:', err));
    });

    // Wire authority engine into orchestrator
    const orchestrator = agentService.getOrchestrator();
    orchestrator.setAuthorityEngine(authorityEngine);
    orchestrator.setApprovalManager(approvalManager);
    // Inline approval execution: the authority gate blocks on the user's
    // decision and executes the approved tool itself, so results flow back
    // through the task envelope to the conversation tier.
    orchestrator.setDeferredExecutor(deferredExecutor);
    orchestrator.setAuditTrail(auditTrail);
    orchestrator.setEmergencyController(emergencyController);
    // Within a turn that read outside content, machine-changing actions
    // stop for approval. The level itself is untouched.
    orchestrator.setTaintGating(buildTaintGating(jarvisConfig.authority?.taint_gating));

    // Wire approval callback: when orchestrator needs approval, deliver to user
    orchestrator.setApprovalCallback((request) => {
      approvalDelivery.deliver(request).catch(err =>
        console.error('[Daemon] Approval delivery error:', err)
      );
    });
    // A card withdrawn with its cancelled task leaves the dashboard too.
    orchestrator.setApprovalWithdrawnCallback((request) => wsService.broadcastApprovalUpdate(request));

    // Wire authority engine into agent-service for prompt context
    agentService.setAuthorityEngine(authorityEngine);

    // Wire deferred executor tool registry (after start, tools are registered)
    // Note: toolRegistry set after startAll() below

    // Wire channel approval handler
    channelService.setApprovalHandler((action, shortId, channel, deciderId) =>
      channelApprovalReply(action, shortId, channel, { approvalManager, deferredExecutor, wsService, auditTrail }, deciderId));

    console.log(`[Daemon] Authority engine initialized (governed: ${authorityEngine.getConfig().governed_categories.join(', ')})`);

    // 9. Ensure UI is built (auto-build if ui/dist is missing or empty)
    const repoRoot = path.join(import.meta.dir, '../..');
    const uiDistDir = localIntegration ? buildLocalIntegrationUi(repoRoot) : path.join(repoRoot, 'ui', 'dist');
    if (!localIntegration) ensureUiBuilt(repoRoot, logWithTimestamp);

    // 9b. Set up API routes + dashboard static files
    const briefGoalMeasurements = new GoalMeasurements(getDb());
    const briefOutcomes = new Outcomes(getDb());
    const briefMemoryUsage = getMemoryUsageLedger();
    const briefMemoryForget = new MemoryForget(getDb());
    briefWorkflowRemoval = new WorkflowRemoval(getDb());
    const briefProfileSettings = new ProfileSettings(jarvisConfig, settingsReload ? () => settingsReload!.applyNow('tts') : undefined);
    const briefWorkflowContext = new WorkflowContext(getDb());
    let connectedPieces: import('../workflows/runtime/piece-catalog').PieceLookup | null = null;
    const briefConnections = new ConnectedWorkspace(getDb(), {
      devices: () => sidecarManager.listSidecars(),
      google: () => connectedGoogle(jarvisConfig),
      clickup: () => clickUpStatus(jarvisConfig),
      dropbox: () => dropboxStatus(jarvisConfig),
      mailchimp: () => mailchimpStatus(jarvisConfig),
      github: () => githubStatus(jarvisConfig),
      trello: () => trelloStatus(jarvisConfig),
      asana: () => asanaStatus(jarvisConfig),
      todoist: () => todoistStatus(jarvisConfig),
      typeform: () => typeformStatus(jarvisConfig),
      intercom: () => intercomStatus(jarvisConfig),
      monday: () => mondayStatus(jarvisConfig),
      calendly: () => calendlyStatus(jarvisConfig),
      figma: () => figmaStatus(jarvisConfig),
      webflow: () => webflowStatus(jarvisConfig),
      zoom: () => zoomStatus(jarvisConfig),
      gitlab: () => gitlabStatus(jarvisConfig),
      pipedrive: () => pipedriveStatus(jarvisConfig),
      "help-scout": () => helpScoutStatus(jarvisConfig),
      slack: () => slackStatus(jarvisConfig),
      wrike: () => wrikeStatus(jarvisConfig),
      linear: () => linearStatus(jarvisConfig),
      airtable: () => airtableStatus(jarvisConfig),
      notion: () => notionStatus(jarvisConfig),
      channels: () => {
        const status = channelService.getChannelStatus();
        return Object.fromEntries((['telegram', 'discord'] as const).map(name => [name, {
          enabled: jarvisConfig.channels?.[name]?.enabled === true, connected: status[name] === true,
          authentication: channelService.getManager().getChannel(name)?.authenticationState?.() ?? 'unknown',
        }]));
      },
      pieces: () => connectedPieces,
      hosted: () => isHostedInstall(jarvisConfig),
    });
    const briefMemoryStream = new MemoryStream(getDb(), briefMemoryUsage, briefMemoryForget, () => true);
    const briefDecisions = new DecisionQueue(getDb(), { approvalManager, deferredExecutor, wsService, auditTrail });
    const briefDecisionDocuments = new DecisionDocuments(getDb(), briefDecisions,
      { approvalManager, deferredExecutor, wsService, auditTrail }, documentFactBindings());
    const briefRecommendations = new Recommendations(getDb(), briefDecisions,
      process.env.JARVIS_BRIEF_RECOMMENDATIONS === '1' ? nextActionPlanner() : null);
    const briefConversations = new BriefConversationProvider();
    const briefChatTransport = new BriefChatTransport({
      db: getDb(),
      runner: {
        ready: () => agentService.status() === 'running' && !activeTurns.isDraining,
        // A turn started on the notch is told so, in the per-turn part of
        // the prompt (notchTurnNote). Every other turn gets nothing, as before.
        stream: input => agentService.streamMessage(input.text, 'websocket', notchTurnNote(), null, input.contextKey, input),
      },
      send: (client, message) => wsService.getServer().sendToClient(client, message),
      // No tts: a reply is shown, never spoken (the notch replaced the voice).
      // Which Telegram or Discord threads are a guest's, against the channel
      // owner as configured now (#1313 follow-up): their rows are framed. A
      // forward in the owner's own thread is framed on its own (holdsForward).
      isGuestConversation: id => isChannelGuestThread(id, agentService.getConfig().channels),
    });
    // Instructions given on the notch run as turns of this same store. What
    // the last run left open is closed now, and answers nobody closed come back.
    notchTurnsReady(briefChatTransport);
    const briefAttachments = new BriefAttachmentProvider(getDb(), sidecarManager);
    setNotchAttachments(briefAttachments);
    briefWorkflowComposition = new BriefCompositionProvider(getDb());
    briefPreparedOpportunities = new PreparedOpportunities(getDb());
    briefOpportunityActivation = new OpportunityActivation(getDb());
    // With the notch on, a suggestion does not pop up and is not spoken: it
    // joins the count and is said when the person asks what waits. Only the
    // two toast senders and the proactive voice are swapped. The dashboard
    // card, the chat line and every other toast are as they were.
    const notchSuggestions = notchSuggestionsNow();
    const awarenessDelivery = new AwarenessDeliveryPolicy({
      sockets: notchSuggestions ? {
        broadcastAwarenessEvent: (event) => wsService.broadcastAwarenessEvent(event),
        broadcastNotification: (text, priority) => wsService.broadcastNotification(text, priority),
        getServer: () => wsService.getServer(),
        // Nothing is spoken back (decision C).
        broadcastProactiveVoice: async () => 0,
      } : wsService,
      ...(notchSuggestions ? { desktop: notchSuggestions.toast, desktopWithReceipt: notchSuggestions.toastWithReceipt } : {}),
      channels: channelService, reactor, coalescer, agent: () => bgAgent,
      // The workflow bus is initialized before awareness starts, after API setup.
      eventBus: { publish: (type, payload) => sharedEventBus.publish(type, payload) },
    }, process.env.JARVIS_BRIEF_QUIET_AWARENESS);
    const briefEnabled: BriefCapabilityId[] = [];
    if (process.env.JARVIS_BRIEF_NAVIGATION_COMPATIBILITY === '1') briefEnabled.push('navigationCompatibility');
    if (process.env.JARVIS_BRIEF_RECONCILIATION === '1') briefEnabled.push('reconciliation');
    if (process.env.JARVIS_BRIEF_ONBOARDING === '1') briefEnabled.push('onboarding');
    if (process.env.JARVIS_BRIEF_GOAL_MEASUREMENTS === '1') briefEnabled.push('goalMeasurements');
    if (process.env.JARVIS_BRIEF_MEMORY_STREAM === '1') briefEnabled.push('memoryStream');
    if (process.env.JARVIS_BRIEF_MEMORY_USAGE === '1') briefEnabled.push('memoryUsage');
    if (process.env.JARVIS_BRIEF_MEMORY_FORGET === '1') briefEnabled.push('memoryForget');
    if (process.env.JARVIS_BRIEF_PROFILE_SETTINGS === '1') briefEnabled.push('profileSettings');
    if (process.env.JARVIS_BRIEF_CONNECTIONS === '1') briefEnabled.push('connections');
    if (process.env.JARVIS_BRIEF_WORKFLOW_CONTEXT === '1') briefEnabled.push('workflowContext');
    if (process.env.JARVIS_BRIEF_WORKFLOW_REMOVAL === '1') briefEnabled.push('workflowRemoval');
    if (process.env.JARVIS_BRIEF_OUTCOMES === '1') briefEnabled.push('outcomes');
    if (process.env.JARVIS_BRIEF_RECOMMENDATIONS === '1') briefEnabled.push('recommendations');
    if (process.env.JARVIS_BRIEF_DECISION_EDITS === '1') briefEnabled.push('decisionEdits');
    if (process.env.JARVIS_BRIEF_DECISIONS === '1') briefEnabled.push('decisions');
    if (awarenessDelivery.quiet) briefEnabled.push('quietAwareness');
    if (process.env.JARVIS_BRIEF_CONVERSATIONS === '1') briefEnabled.push('conversations');
    if (process.env.JARVIS_BRIEF_CHAT_TRANSPORT === '1') briefEnabled.push('chatTransport');
    if (process.env.JARVIS_BRIEF_CHAT_ATTACHMENTS === '1') briefEnabled.push('chatAttachments');
    if (process.env.JARVIS_BRIEF_CHAT_STATE === '1') briefEnabled.push('chatState');
    if (process.env.JARVIS_BRIEF_CHAT_PROGRESS === '1') briefEnabled.push('chatProgress');
    if (process.env.JARVIS_BRIEF_COMPOSITION_INGREDIENTS === '1') briefEnabled.push('compositionIngredients');
    if (process.env.JARVIS_BRIEF_PREPARED_OPPORTUNITIES === '1') briefEnabled.push('preparedOpportunities');
    if (process.env.JARVIS_BRIEF_OPPORTUNITY_ACTIVATION === '1') briefEnabled.push('opportunityActivation');
    if (process.env.JARVIS_BRIEF_WORKFLOW_COMPOSITION === '1') briefEnabled.push('workflowComposition');
    const briefCapabilities = createBriefCapabilities([
      ...registerConversations(briefConversations), ...registerChatTransport(briefChatTransport),
      ...registerChatState(briefConversations, briefChatTransport),
      ...registerChatAttachments(briefAttachments),
      ...registerChatProgress(briefChatTransport),
      ...registerWorkflowComposition(briefWorkflowComposition),
      ...registerPreparedOpportunities(briefPreparedOpportunities),
      ...registerOpportunityActivation(briefOpportunityActivation),
      ...registerQuietAwareness(awarenessDelivery),
      ...registerDecisions(briefDecisions),
      ...registerDecisionEdits(briefDecisionDocuments),
      ...registerRecommendations(briefRecommendations),
      ...registerGoalMeasurements(briefGoalMeasurements),
      ...registerOutcomes(briefOutcomes),
      ...registerMemoryStream(briefMemoryStream),
      ...registerMemoryUsage(briefMemoryUsage),
      ...registerMemoryForget(briefMemoryForget),
      ...registerWorkflowRemoval(briefWorkflowRemoval),
      ...registerWorkflowContext(briefWorkflowContext),
      ...registerConnections(briefConnections),
      ...registerProfileSettings(briefProfileSettings),
      ...registerCompositionIngredients(briefWorkflowComposition),
      // DashboardRoot is the matching compiled host. Keep activation explicit;
      // live dependencies still withdraw readiness during shutdown/replacement.
      ...registerNavigationCompatibility(() => ({ destinations: !!settingsReload,
        guardedNavigation: !!settingsReload, roomIntents: !!wsService.getServer(), notificationsOutsideChat: !!wsService.getServer() })),
      ...registerReconciliation(() => ({ snapshots: briefConversations.readiness() === 'ready',
        sharedSocket: !!wsService.getServer(), identityLifecycle: briefConversations.readiness() === 'ready' })),
      ...registerOnboarding(() => ({ targets: briefWorkflowContext.readiness() === 'ready',
        progress: briefConversations.readiness() === 'ready', draftHandoff: briefWorkflowComposition?.readiness() === 'ready' })),
    ], briefEnabled);
    wsService.setBriefChatTransport(briefChatTransport, briefCapabilities);
    const apiContext: import('./api-routes.ts').ApiContext & Record<string, unknown> = {
      briefDecisions,
      briefGoalMeasurements,
      briefOutcomes,
      briefMemoryStream,
      briefMemoryUsage,
      briefMemoryForget,
      briefWorkflowRemoval,
      briefWorkflowContext,
      briefConnections,
      briefProfileSettings,
      briefDecisionDocuments,
      briefRecommendations,
      briefConversations,
      briefAttachments,
      briefWorkflowComposition,
      briefPreparedOpportunities,
      briefOpportunityActivation,
      briefCapabilities,
      daemonStartedAt: Date.now(),
      workspaceId: loadWorkspaceId(config.dataDir),
      healthMonitor,
      agentService,
      config: jarvisConfig,
      wsService,
      channelService,
      authorityEngine,
      approvalManager,
      auditTrail,
      learner,
      emergencyController,
      deferredExecutor,
      awarenessService: null as any,
      goalService: undefined,
      sidecarManager,
      settingsReload,
      // Lets the hosted push bridge's doorbell poll on demand. `?? undefined`
      // rather than a cast: when observers are not running there is genuinely
      // nothing to sync, and the webhook says so.
      observerService: observerService ?? undefined,
    };
    setCorsOrigin(externalOrigin.httpOrigin);
    wsService.getServer().setCorsOrigin(externalOrigin.httpOrigin);

    // Construct the workflow runtime's shared collaborators early so the
    // route table can carry a TriggerManager reference (used for cron /
    // webhook / on_event registration after API mutations) and the worker
    // can pass the SAME event bus + runner instances into piece services.
    const sharedEventBus = new WorkflowEventBus();

    // Recent-events buffer: the daemon mirrors every workflow-bus publish
    // into this so the engine-managed `on_event` polling trigger sees the
    // same stream that legacy direct subscribers do.
    // Ids start from a boot-unique base, so a trigger cursor saved before a
    // restart never hides new events and ids never repeat (Q-06).
    const workflowEventBuffer = new WorkflowEventBuffer({ firstId: Date.now() * 1000 });
    sharedEventBus.setObserver((eventType, payload) => {
      workflowEventBuffer.publish(eventType, payload);
    });

    // System cron: publishes `cron.morning` / `cron.evening` / `cron.hourly`
    // events onto the shared bus. Phase 2 hooks the goal system / commitment
    // executor / chat-stale watcher onto these so the 15-min heartbeat can
    // be deleted; for now nothing subscribes and the events are inert.
    const { SystemCronService } = await import('./system-cron.ts');
    systemCron = new SystemCronService(sharedEventBus, jarvisConfig.cron);
    systemCron.start();

    // Hosted usage warnings: three-quarters used, and used up, for each of the
    // two windows the proxy enforces. Registered even on a self-hosted install
    // — the reader answers null there, so the pass is a no-op and costs one
    // config read every 15 minutes, which is cheaper than deciding whether to
    // register it from a config that can change under SIGHUP.
    const { UsageAlertsService } = await import('./usage-alerts-service.ts');
    usageAlerts = new UsageAlertsService({
      getConfig: () => jarvisConfig,
      notify: notifyAll,
      canNotify: () => sidecarManager.getConnectedSidecars().length > 0,
    });
    usageAlerts.start();
    // A pass with no sidecar connected leaves its flags unset on purpose, so
    // the warning survives — but it would then wait up to fifteen minutes for
    // the next tick. Re-check as soon as a machine appears, which is exactly
    // when someone is there to read it. The 60s reader cache makes a reconnect
    // storm cost one upstream request, and the flags make a duplicate pass a
    // no-op.
    sidecarManager.onSidecarConnected(() => {
      void usageAlerts?.check().catch(() => {});
    });

    // Prime the realtime plan verdict before anyone speaks. Realtime is now on
    // by default for hosted tenants, so the gate decides for every hosted
    // install — and with a cold cache GET /api/config/voice reports
    // "available", which puts the browser into raw-PCM capture. On a plan
    // WITHOUT realtime that first utterance is refused and its frames dropped,
    // so the user speaks and nothing happens. One catalog request at boot
    // removes it, and it is issued here — well before registry.startAll()
    // binds any listener — so the dashboard's first poll already has a verdict.
    const warmRealtime = () => warmRealtimeGateFor(() => {
      const rtCfg = agentService.getConfig();
      return resolveRealtimeVoice(rtCfg, realtimeEnablement(rtCfg));
    });
    warmRealtime();
    // And again after every SIGHUP reload, which clears the verdict cache. A
    // reload arriving BEFORE this line is registered simply has no warm; the
    // miss-triggered fetch in cachedRealtimeVerdict covers that gap, which is
    // why that fetch exists rather than warming being the only defence.
    settingsReload.setWarmRealtime(warmRealtime);

    // The composer's planning policy: JARVIS_PLANNING_POLICY, else the
    // workflows.planningPolicy setting, read at each composition so a settings
    // reload applies a change to the next one (Q-03).
    configurePlanningPolicy(() => resolvePlanningPolicy(jarvisConfig.workflows?.planningPolicy));
    activePlanningPolicy(); // logs the starting policy and its source

    // Bootstrap the workflow engine: build/locate the bundle, compile pieces,
    // start the loopback SandboxApi, construct the EngineRuntime, extract the
    // canonical PieceCatalog. /v1/jarvis/* service backends are wired below
    // after registry.startAll() so toolRegistry + notifier dependencies are
    // ready; until then each backend returns 503 (mutation via
    // api.setServices propagates to live route handlers).
    //
    // Bootstrap failure is non-fatal for the daemon as a whole: workflows
    // are one feature among many (agent, vault, observers, sidecar) and a
    // bundle / extraction failure shouldn't take all of them offline. We log
    // a structured error with hints, leave `engineBoot` null, and the
    // workflow routes / trigger manager / executor are skipped below; other
    // services keep running.
    let engineBoot: BootstrapWorkflowEngineResult | null = null;
    const bootstrapStart = Date.now();
    // Build the credential resolver early so we can register Jarvis-managed
    // sources (Google OAuth file, etc.) before pieces start asking for
    // connections. Each `jarvis:<source>` external id dispatches to the
    // matching source; non-prefixed ids fall through to the `app_connection`
    // repo (encrypted at rest). A pasted OAuth2 row's token refresh (#954)
    // connects under the same egress rule as the workflow HTTP step (#961).
    const credentialResolver = new CredentialResolver({
      egressPolicy: isHostedInstall(jarvisConfig) ? 'public-only' : 'private-allowed',
    });
    {
      // Registered unconditionally with a getter reading the live
      // `googleAuth` binding: the settings hot-reload google applier
      // reassigns it (connect mid-run, cred rotation, disconnect), and the
      // source resolves to null while it's absent/unauthenticated.
      const { JarvisGoogleConnectionSource } = await import(
        "../workflows/credentials/google-source.ts"
      );
      const { googleSendState } = await import("../integrations/google-scopes.ts");
      credentialResolver.register(new JarvisGoogleConnectionSource(() => googleAuth, () =>
        googleSendState(googleConfigApplied, classifyGoogle(googleConfigApplied).mode === 'managed', googleAuth?.getTokens())));
      const { JarvisClickUpConnectionSource } = await import("../workflows/credentials/clickup-source");
      credentialResolver.register(new JarvisClickUpConnectionSource(jarvisConfig.daemon.data_dir));
      const { JarvisMailchimpConnectionSource } = await import("../workflows/credentials/mailchimp-source");
      credentialResolver.register(new JarvisMailchimpConnectionSource(jarvisConfig.daemon.data_dir));
      const { JarvisMondayConnectionSource } = await import("../workflows/credentials/monday-source");
      credentialResolver.register(new JarvisMondayConnectionSource(jarvisConfig));
      const { JarvisTodoistConnectionSource } = await import("../workflows/credentials/todoist-source");
      credentialResolver.register(new JarvisTodoistConnectionSource(jarvisConfig));
      const { JarvisAsanaConnectionSource } = await import("../workflows/credentials/asana-source");
      credentialResolver.register(new JarvisAsanaConnectionSource(jarvisConfig));
      const { JarvisFigmaConnectionSource } = await import("../workflows/credentials/figma-source");
      credentialResolver.register(new JarvisFigmaConnectionSource(jarvisConfig));
      const { JarvisWebflowConnectionSource } = await import("../workflows/credentials/webflow-source");
      credentialResolver.register(new JarvisWebflowConnectionSource(jarvisConfig));
      const { JarvisZoomConnectionSource } = await import("../workflows/credentials/zoom-source");
      credentialResolver.register(new JarvisZoomConnectionSource(jarvisConfig));
      const { JarvisGitLabConnectionSource } = await import("../workflows/credentials/gitlab-source");
      credentialResolver.register(new JarvisGitLabConnectionSource(jarvisConfig));
      const { JarvisPipedriveConnectionSource } = await import("../workflows/credentials/pipedrive-source");
      credentialResolver.register(new JarvisPipedriveConnectionSource(jarvisConfig));
      const { JarvisHelpScoutConnectionSource } = await import("../workflows/credentials/help-scout-source");
      credentialResolver.register(new JarvisHelpScoutConnectionSource(jarvisConfig));
      const { JarvisGitHubConnectionSource } = await import("../workflows/credentials/github-source");
      credentialResolver.register(new JarvisGitHubConnectionSource(jarvisConfig.daemon.data_dir));
      const { JarvisDropboxConnectionSource } = await import("../workflows/credentials/dropbox-source");
      credentialResolver.register(new JarvisDropboxConnectionSource(jarvisConfig));
      const { JarvisTrelloConnectionSource } = await import("../workflows/credentials/trello-source");
      credentialResolver.register(new JarvisTrelloConnectionSource(jarvisConfig.daemon.data_dir));
      const { JarvisWrikeConnectionSource } = await import("../workflows/credentials/wrike-source");
      credentialResolver.register(new JarvisWrikeConnectionSource(jarvisConfig));
      const { JarvisLinearConnectionSource } = await import("../workflows/credentials/linear-source");
      credentialResolver.register(new JarvisLinearConnectionSource(jarvisConfig));
      const { JarvisTypeformConnectionSource } = await import("../workflows/credentials/typeform-source");
      credentialResolver.register(new JarvisTypeformConnectionSource(jarvisConfig));
      const { JarvisAirtableConnectionSource } = await import("../workflows/credentials/airtable-source");
      credentialResolver.register(new JarvisAirtableConnectionSource(jarvisConfig));
      const { JarvisSlackConnectionSource } = await import("../workflows/credentials/slack-source");
      credentialResolver.register(new JarvisSlackConnectionSource(jarvisConfig.daemon.data_dir));
      const { JarvisIntercomConnectionSource } = await import("../workflows/credentials/intercom-source");
      credentialResolver.register(new JarvisIntercomConnectionSource(jarvisConfig));
      const { JarvisCalendlyConnectionSource } = await import("../workflows/credentials/calendly-source");
      credentialResolver.register(new JarvisCalendlyConnectionSource(jarvisConfig));
      const { JarvisNotionConnectionSource } = await import("../workflows/credentials/notion-source");
      credentialResolver.register(new JarvisNotionConnectionSource(jarvisConfig));
      logWithTimestamp(
        "Workflow credential resolver: registered jarvis:google source",
      );
    }
    // jarvis:telegram bridges the same bot token the daemon's Telegram
    // adapter is using -- pieces (activepieces telegram-bot, custom flows)
    // can reference `jarvis:telegram` instead of asking the user to create
    // a separate app_connection. The closure reads from the live config so
    // a token rotation + daemon restart picks up automatically.
    if (jarvisConfig.channels?.telegram?.enabled && jarvisConfig.channels.telegram.bot_token) {
      const { JarvisTelegramConnectionSource } = await import(
        "../workflows/credentials/telegram-source.ts"
      );
      credentialResolver.register(
        new JarvisTelegramConnectionSource(
          () => jarvisConfig.channels?.telegram?.bot_token ?? null,
        ),
      );
      logWithTimestamp(
        "Workflow credential resolver: registered jarvis:telegram source",
      );
    }
    // Ready-made workflow-runtime artifact paths (workflows.engine_dir /
    // pieces_dir / piece_metadata_cache, with ${version} expansion; env vars
    // as fallback). Resolved ONCE and passed everywhere (bootstrap, Library
    // routes, uninstall revert) so the whole daemon agrees on the paths.
    const sharedRuntime = resolveSharedRuntimePaths(jarvisConfig);
    for (const w of sharedRuntime.warnings) {
      logWithTimestamp(`[shared-runtime] WARNING: ${w}`);
    }
    // The engine's file sandbox (#1154): config.yaml's workflows.sandbox, else
    // JARVIS_WORKFLOW_SANDBOX, else prefer. Set once for every EngineRuntime.
    {
      const { configureEngineSandbox, describeSandbox, resolveSandboxMode } = await import(
        "../workflows/runner/engine-runtime/sandbox.ts"
      );
      const sandboxMode = resolveSandboxMode(jarvisConfig.workflows?.sandbox, process.env, (m) => logWithTimestamp(m));
      configureEngineSandbox(sandboxMode);
      logWithTimestamp(describeSandbox(sandboxMode));
    }
    try {
      engineBoot = await bootstrapWorkflowEngine({
        // #961: a self-hosted install's HTTP steps may reach its own private
        // network; a hosted one's reach public addresses only.
        egressPolicy: isHostedInstall(jarvisConfig) ? 'public-only' : 'private-allowed',
        services: {
          credentialResolver,
          // eventsPoll is the only backend safely wireable up front (no
          // dependency on toolRegistry / agentService). The rest land via
          // api.setServices() after registry.startAll().
          eventsPoll: async (req) => {
            const reply = workflowEventBuffer.poll(req);
            return {
              events: reply.events.map((ev) => ({
                id: String(ev.id),
                eventType: ev.eventType,
                payload: ev.payload,
                timestamp: ev.timestamp,
              })),
              cursor: reply.cursor,
            };
          },
        },
        log: (line) => console.log(`[Daemon] ${line}`),
        engineIdleTtlMs: resolveEngineIdleTtlMs(jarvisConfig.workflows?.engineIdleTtlMs),
        engineCacheRetention: resolveEngineCacheRetention({
          ...(jarvisConfig.workflows?.engineCacheMaxBundles !== undefined
            ? { maxBundles: jarvisConfig.workflows.engineCacheMaxBundles }
            : {}),
          ...(jarvisConfig.workflows?.engineCacheMaxAgeDays !== undefined
            ? { maxAgeDays: jarvisConfig.workflows.engineCacheMaxAgeDays }
            : {}),
        }),
        sharedPiecesDir: sharedRuntime.piecesDir,
        sharedCacheFile: sharedRuntime.metadataCacheFile,
        engineCacheRoot: sharedRuntime.engineCacheRoot,
      });
      workflowEngineShutdown = engineBoot.shutdown;
      logWithTimestamp(
        `Workflow engine bootstrap: ${engineBoot.catalog.list().length} piece(s) catalog'd, ${engineBoot.failures.length} failure(s) in ${Date.now() - bootstrapStart}ms`,
      );
      // Surface the artifact identity so users who forgot to rebuild
      // after editing a piece or the framework see a stale hash at a
      // glance. Fix is documented in the build:workflows script.
      logWithTimestamp(
        `Workflow engine artifacts: bundle=${engineBoot.bundleHash} catalog-cache-key=${engineBoot.catalogCacheKey.slice(0, 16)} (rebuild: bun run build:workflows)`,
      );
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.error(
        [
          `[Daemon] Workflow engine failed to start (${Date.now() - bootstrapStart}ms): ${err.message}`,
          `         Common causes:`,
          `           - Engine bundle / pieces stale or build failed: rerun \`bun install\` then \`bun run build:workflows\``,
          `           - Vendored Activepieces tree out of sync: rerun \`bun run scripts/sync-activepieces.ts\``,
          `           - Disk full or ~/.jarvis/cache unwriteable`,
          `         Workflow features (/api/workflows/*, manage_workflow tool, cron + on_event triggers) are disabled.`,
          `         The rest of the daemon (agent, vault, observers) continues to run.`,
        ].join("\n"),
      );
      if (err.stack) console.error(err.stack);
    }

    // Local var is the concrete `PieceCatalog` (not the structural `PieceLookup`)
    // so the `onPieceLibraryChanged` callback can call `upsert()` / `remove()`
    // after runtime installs.
    const workflowPieceCatalog = engineBoot?.catalog ?? null;
    connectedPieces = workflowPieceCatalog;
    configureWorkflowReadiness({
      pieces: workflowPieceCatalog ?? undefined,
      credentials: credentialResolver,
      tool: name => {
        const tool = agentService.getOrchestrator().getToolRegistry()?.list().find(t => t.name === name);
        return tool ? { params: Object.entries(tool.parameters).map(([name, param]) => ({ name, ...param })),
          workflowRefusal: workflowToolDeclarationRefusal(tool), switchRefusal: workflowToolSwitchRefusal(tool),
          unsupported: params => workflowStepToolRefusal(tool, params) } : null;
      },
      roles: () => new Set(agentService.getSpecialists().keys()),
      roleTools: (id) => agentService.getSpecialists().get(id)?.tools ?? null,
      // Q-05: the computers a workflow can be pinned to, and whether this one may run local tools.
      // `--no-local-tools` reaches the tools only later in startup (9b), after
      // the pin pass below, so the flag is read here as well.
      machines: () => sidecarManager.listSidecars(),
      localTools: () => !config.noLocalTools && !isNoLocalTools(),
      // A step that asks a person cannot be answered while Brief decisions is
      // off or the legacy dashboard is chosen, so such a workflow is not ready;
      // the same refusal the step itself gives at run time.
      humanInputUnavailable: () => humanInputRefusal(briefCapabilities.snapshot().capabilities.decisions, hostedDashboardDefault(jarvisConfig)),
    });
    // Q-05: an enabled flow without pins (one enabled before this build) is
    // pinned to the bindings it runs against now, before any trigger fires.
    try {
      const pinned = pinUnpinnedEnabledFlows();
      if (pinned) console.log(`[Daemon] Pinned the connections and computer of ${pinned} enabled workflow(s)`);
    } catch (error) {
      console.error('[Daemon] Could not pin enabled workflows:', (error as Error).message);
    }
    const workflowEngineRuntime = engineBoot?.runtime ?? null;
    const workflowSandboxApi = engineBoot?.api ?? null;

    // Build the trigger manager. With the engine runtime present, polling
    // triggers go through EXECUTE_TRIGGER_HOOK(ON_ENABLE); without it the
    // manager's `engineRuntime` slot is unset and on_event flows fall back
    // to direct event-bus subscription.
    triggerManager = new TriggerManager({
      eventBus: sharedEventBus,
      onRegistrationBlocked: ({ runId, message }) =>
        // Q-19: the sentence Runs and Today show for this run.
        notifyAll({
          id: `workflow-readiness:${runId}`, kind: 'workflow',
          // #1080: names the workflow; the body is the run's Q-19 sentence.
          ...workflowRunNotice(runId, `A workflow could not start: ${message}. See its failed run for details.`),
          actions: [{ id: 'review', label: 'Open Jarvis', primary: true }, { id: 'dismiss', label: 'Dismiss' }],
        }),
      ...(workflowEngineRuntime ? { engineRuntime: workflowEngineRuntime } : {}),
    });

    // Mount the daemon's existing routes plus the workflow runtime's routes.
    // The legacy in-house workflow routes that lived at /api/workflows/* were
    // removed in the Phase 6 cutover; the new runtime now owns those paths.
    // onPieceLibraryChanged: extract metadata for a newly-installed piece
    // and upsert into the running catalog so the flow editor picks it up
    // without a daemon restart. Skipped if either the catalog or the engine
    // runtime is missing (engine bootstrap failed earlier -- the install
    // route still mutated disk; the next daemon start reconciles).
    const onPieceLibraryChanged = workflowPieceCatalog && workflowEngineRuntime
      ? createPieceLibraryChangeHandler(workflowPieceCatalog, workflowEngineRuntime)
      : undefined;

    onboardingAssembly = createDaemonOnboardingAssembly(apiContext, runtimeModules, {
      origin: externalOrigin.httpOrigin, composer: () => onboardingComposer?.() ?? null,
      localIntegration,
      roomStatus: (_scope, step) => {
        const required: Partial<Record<typeof step, BriefCapabilityId[]>> = {
          today: ['decisions', 'outcomes', 'goalMeasurements'], workflows: ['workflowComposition'],
          opportunities: ['preparedOpportunities', 'opportunityActivation'], 'needs-you': ['decisions', 'decisionEdits'],
          goals: ['goalMeasurements'], memory: ['memoryStream', 'memoryUsage'], 'connected-workspace': ['connections'],
          profile: ['profileSettings'], settings: ['profileSettings'], pebble: ['conversations', 'chatTransport'],
        };
        const snapshot = briefCapabilities.snapshot();
        return (required[step] ?? []).every(id => snapshot.capabilities[id].enabled) ? 'ready' : 'unavailable';
      },
    });
    apiContext.onboardingNext = onboardingAssembly.runtime;

    const apiRoutes = {
      ...createApiRoutes(apiContext),
      ...notchApiRoutes({ sidecarManager, agentService, googleAuthNow: () => googleAuth }),
      ...createWorkflowRoutes({
        egressPolicy: isHostedInstall(jarvisConfig) ? 'public-only' : 'private-allowed',
        recoveryAuthority: authorityEngine,
        briefWorkflowContext, briefCapabilities,
        triggerManager,
        credentialResolver,
        ...(workflowPieceCatalog ? { pieceRegistry: workflowPieceCatalog } : {}),
        sharedPiecesDir: sharedRuntime.piecesDir,
        ...(onPieceLibraryChanged ? { onPieceLibraryChanged } : {}),
        getEventBufferDropped: () => workflowEventBuffer.dropped(),
        // A rotated key pauses the enabled workflows that run on it until they
        // are published again: tell the owner now, not at the next failed fire.
        onConnectionReplaced: ({ connectionId, displayName, message }) => {
          notifyAll({
            id: `workflow-connection-replaced:${connectionId}:${Date.now()}`, kind: 'workflow',
            title: `Workflows paused: ${forCard(displayName, 40)} key changed`, body: message,
            actions: [{ id: 'review', label: 'Open Jarvis', primary: true }, { id: 'dismiss', label: 'Dismiss' }],
          });
        },
        // Lets the editor's publish (version lock) report a step whose
        // command can't run on any machine it could land on -- the one OS
        // check a hand-drawn flow gets, since it never meets the composer.
        // A thunk: sidecars enroll and report their OS long after boot.
        executionTargets: () => collectExecutionTargets(),
      }),
    };
    wsService.setApiRoutes(apiRoutes);

    // Serve dashboard from ui/dist/
    wsService.setStaticDir(uiDistDir);

    // Serve public assets (wake word models, WASM) from ui/public/
    const uiPublicDir = path.join(import.meta.dir, '../../ui/public');
    wsService.setPublicDir(uiPublicDir);

    // 9c. Access model. JWT-only by default: the dashboard and every API
    // route require a valid enrolled-device token. The one escape hatch is
    // auth.insecure_open_access (system config), meant ONLY for first-time
    // self-host setup before a device is enrolled.
    if (jarvisConfig.auth?.insecure_open_access === true) {
      wsService.setInsecureOpenAccess(true);
      console.warn('[Daemon] ============================================================');
      console.warn('[Daemon] WARNING: auth.insecure_open_access is enabled.');
      console.warn('[Daemon] The dashboard and API accept requests WITHOUT authentication');
      console.warn('[Daemon] from anyone who can reach this machine. Enroll your device');
      console.warn('[Daemon] (`jarvis enroll "<device-name>"`, paste the token into the');
      console.warn('[Daemon] sidecar) and remove this flag from config.yaml as soon as');
      console.warn('[Daemon] enrollment is done.');
      console.warn('[Daemon] ============================================================');
    } else {
      console.log('[Daemon] JWT-only access: routes require an enrolled device token (default)');
    }
    // Upgrade UX: the shared dashboard token was removed (JWT-only). A config
    // still carrying auth.token would otherwise be silently ignored while the
    // operator's bookmarked ?token= URL just 401s.
    if ((jarvisConfig.auth as Record<string, unknown> | undefined)?.token !== undefined) {
      console.warn('[Daemon] auth.token is no longer supported and was ignored. Access is JWT-only:');
      console.warn('[Daemon] enroll a device (`jarvis enroll`) or, for setup only, set auth.insecure_open_access.');
    }

    // 9b. Apply --no-local-tools flag if set
    if (config.noLocalTools) {
      const { setNoLocalTools } = await import('../actions/tools/builtin.ts');
      setNoLocalTools(true);
    }

    // 9b-ter. desktop.enabled (#905). Bound to the live config object, which
    // Settings changes in place (#1159): see desktop-guard.ts.
    bindDesktopSwitch(jarvisConfig);
    // Screen awareness covers the screenshot tools too (#1314 m6): read live, like the desktop switch.
    bindScreenCaptureSwitch(jarvisConfig as { awareness?: unknown });
    {
      const stored: unknown = jarvisConfig.desktop;
      if (desktopValueNeedsWarning(stored)) {
        console.warn(`[Tools] desktop is ${JSON.stringify(stored)}, not { enabled: true | false }; reading it as ${desktopEnabledFromSection(stored) ? 'ON' : 'OFF'}.`);
      }
      if (!desktopEnabledFromSection(stored)) {
        console.log('[Tools] Desktop control is off (desktop.enabled: false). Desktop tools, screen capture, clipboard tools and events, desktop UI reads and awareness captures are refused.');
      }
    }

    // 9b-bis. What the generic file tools must know about this install
    // (#522): the site projects dir, whose git internals they refuse --
    // registered whether or not the site builder is on or starts, since old
    // projects keep their .git and pre-#511 reflogs either way (same `~`
    // expansion ProjectManager applies) -- and the dirs whose contents the
    // daemon loads or runs, where a write is rated execute_command.
    {
      const { setSiteProjectsDir, setDaemonDataRoots } = await import('../actions/tools/file-path-policy.ts');
      setSiteProjectsDir(siteProjectsDir(jarvisConfig.sites?.projects_dir));
      // Where the keychain and the workflow key really are, which
      // JARVIS_SECRETS_DIR can put outside every data dir. Resolved through the
      // owning modules rather than recomputed, and tolerated failing: a read of
      // a secret is refused by the policy's own env fallback either way, and a
      // boot must not fail because a key file is unreadable (#528).
      const secretsDirs: Array<string | null> = [];
      try {
        const { keychainDir } = await import('../vault/keychain.ts');
        secretsDirs.push(keychainDir());
      } catch { /* the policy falls back to JARVIS_SECRETS_DIR / JARVIS_HOME / ~/.jarvis */ }
      // The workflow key is deliberately NOT resolved here. It lives in the same
      // directory keychainDir() returns (both are JARVIS_SECRETS_DIR ||
      // JARVIS_HOME || ~/.jarvis), and an explicit
      // JARVIS_WORKFLOW_ENCRYPTION_KEY_FILE is read by the policy itself. Boot
      // takes exactly one thing from encryption.ts -- the relocation -- so that
      // a fresh install cannot plant a key a later restore could not replace,
      // and encryption-key-path.test.ts pins that list.
      setDaemonDataRoots({
        // The engine bundle cache is under ~/.jarvis whatever the data dir.
        dataDirs: [config.dataDir, path.join(os.homedir(), '.jarvis')],
        codeRoots: [sharedRuntime.engineCacheRoot, sharedRuntime.piecesDir, sharedRuntime.metadataCacheFile],
        secretsDirs,
      });
    }

    // 9b'. browser.local: false (system config) - never launch a local
    // Chrome on this machine. Hosted instances set this so no CDP port can
    // open on a shared VPS; browser actions route to a sidecar browser
    // (launchChrome is the enforcement choke point).
    if (jarvisConfig.browser?.local === false) {
      const { setLocalBrowserDisabled } = await import('../actions/tools/local-tools-guard.ts');
      setLocalBrowserDisabled(true);
    }

    // 10. Start all services
    await registry.startAll();

    // 10a-post. Wire authority components that need running services
    // Tool relevance filtering (docs/tool-relevance-filtering.md). Resolved
    // once here from the SYSTEM-owned `tools:` config section plus
    // JARVIS_TOOL_FILTER; absent config means OFF, and `=off` beats
    // everything. Only the POLICY is frozen -- which model a tier resolves
    // to is classified per call, because `llm` is hot-reloadable.
    {
      const { toolFilterPolicyFromConfig, setToolFilterPolicy } = await import('../actions/tools/tool-relevance/policy.ts');
      const policy = toolFilterPolicyFromConfig(jarvisConfig);
      setToolFilterPolicy(policy);
      orchestrator.setToolFilterProviders(jarvisConfig.llm?.providers);
      if (policy.enabled) {
        console.warn('[Daemon] Tool relevance filtering is ON. It is default-off and '
          + 'unbenchmarked; set JARVIS_TOOL_FILTER=off to disable.');
      }
    }

    const toolRegistry = orchestrator.getToolRegistry();
    if (toolRegistry) {
      deferredExecutor.setToolRegistry(toolRegistry);

      // Register the request_approval intent-gating tool now that approval
      // infrastructure is wired. Registered here (not in agent-service) because
      // the tool needs both approvalManager and approvalDelivery, which are
      // owned by the daemon composition root.
      const { createRequestApprovalTool } = await import('../actions/tools/approval-tool.ts');
      const requestApprovalTool = createRequestApprovalTool({
        approvalManager,
        approvalDelivery,
        getCurrentAgent: () => {
          const primary = orchestrator.getPrimary();
          if (!primary) return null;
          return { id: primary.id, name: primary.agent.role.name };
        },
        taintGating: () => orchestrator.getTaintGating(),
      });
      if (!toolRegistry.has('request_approval')) {
        toolRegistry.register(requestApprovalTool);
        console.log('[Daemon] Registered request_approval intent-gate tool');
      }

      // Register manage_workflow so the primary agent can list / run / create
      // workflows from chat. Wired here so the trigger manager (constructed
      // earlier in step 10.1) is in scope and refreshes happen on enable /
      // disable / publish / delete.
      const { createManageWorkflowTool } = await import('../actions/tools/manage-workflow.ts');
      // Build the composer's LLM client + a tool-registry shim. The client
      // lives in its own module (composer-llm.ts) so the tier it runs on is a
      // reviewable, testable decision rather than a line buried in boot.
      const llmManager = agentService.getLLMManager();
      const composeLlm = createComposerLlmClient(llmManager);
      // Compact community-library index for the composer's search_library
      // tool: interactive chat can install a matching entry with the software-install
      // gate; background callers can only suggest the missing dependency.
      //
      // Withheld on a HOST-MANAGED install, where that suggestion is a
      // dead end. The host installed the whole catalog, so every piece the
      // engine could actually run is already in the registry list_pieces
      // reads; the only ids this index could still flag "not installed" are
      // ones whose metadata extraction failed on the host — which the tenant
      // can neither install (the API answers 403) nor repair. Passing no
      // library also strips search_library from the composer's tool loop and
      // the suggest-install wording from both prompts, so the agent stops
      // telling hosted users to visit a Library page that has no button.
      const { CATALOG: piecesLibraryCatalog } = await import('../workflows/pieces-library/catalog.ts');
      const { piecesManagedByHost } = await import('../workflows/pieces-library/shared.ts');
      const composerLibrary = piecesManagedByHost(sharedRuntime.piecesDir)
        ? []
        : piecesLibraryCatalog.map((e) => ({
            id: e.id,
            npmPackage: e.npmPackage,
            displayName: e.displayName,
            description: e.description,
          }));
      const composerToolRegistry = toolRegistry
        ? {
            listNames: (cat?: string) => toolRegistry.list(cat).map((t) => t.name),
            // Surface each tool's parameter schema so the composer can wire
            // correct `params` and reject a jarvis-tool:invoke step that omits a
            // required param (e.g. content_pipeline needs `action`).
            listDetailed: (cat?: string) =>
              toolRegistry.list(cat).map((t) => ({
                name: t.name,
                description: t.description,
                workflowRefusal: workflowToolDeclarationRefusal(t) ?? workflowToolSwitchRefusal(t)?.message ?? null,
                params: Object.entries(t.parameters).map(([name, p]) => ({
                  name,
                  type: p.type,
                  required: p.required,
                  description: p.description,
                  enum: p.enum,
                })),
              })),
          }
        : undefined;
      const { installPiece, withLibraryLock } = await import('../workflows/pieces-library/installer.ts');
      const installComposerLibraryPiece = composerLibrary.length && onPieceLibraryChanged
        ? async (id: string, signal?: AbortSignal) => withLibraryLock(async () => {
            signal?.throwIfAborted();
            if (piecesManagedByHost(sharedRuntime.piecesDir)) throw new Error('This Library is managed by the host.');
            if (!composerLibrary.some(entry => entry.id === id)) throw new Error('Unknown Library entry.');
            // The signal bounds the install (composePersistedFlow aborts it on
            // timeout): it kills the bun install child, and a call still
            // queued on the lock when it fires never starts.
            const result = await installPiece(id, { signal });
            // Finished anyway: the Library changed, so say so even if the
            // composition that asked has stopped waiting.
            await onPieceLibraryChanged({ kind: 'installed', piece: result.piece });
          })
        : undefined;
      const manageWorkflowDeps: import('../actions/tools/manage-workflow.ts').ManageWorkflowDeps = {
        triggerManager: triggerManager ?? undefined,
        llm: composeLlm,
        ...(workflowPieceCatalog ? { pieceRegistry: workflowPieceCatalog } : {}),
        // Surface tool names to the composer so the LLM can compose flows
        // that integrate with services that aren't first-class pieces (e.g.,
        // Gmail/Calendar via Jarvis tools).
        ...(composerToolRegistry ? { toolRegistry: composerToolRegistry } : {}),
        // Surface the discovered specialist roles so a composed delegate step
        // can only reference a sub-agent that exists (the LLM otherwise guesses
        // ids like "researcher" that have no role file). Thunk so it reflects
        // whatever agentService discovered, regardless of init ordering.
        specialistRoles: () =>
          Array.from(agentService.getSpecialists().values()).map((r) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            tools: r.tools,
          })),
        library: composerLibrary,
        installLibraryPiece: installComposerLibraryPiece,
        // Give the composer the machine inventory (sidecars + this host, each
        // with its OS and arch) so it writes commands for the machine the step
        // actually lands on. Without it the model guesses -- "open notepad"
        // composed as `notepad.exe` for a fleet whose only machine is a Mac,
        // failing on the first run. A thunk: sidecars enroll and report their
        // OS long after this tool is built.
        executionTargets: () => collectExecutionTargets(),
      };
      const manageWorkflowTool = createManageWorkflowTool(manageWorkflowDeps);
      // The notch's agents are built with the same composer (notch-agents.ts).
      notchWorkflowDeps = manageWorkflowDeps;
      if (!toolRegistry.has('manage_workflow')) {
        toolRegistry.register(manageWorkflowTool);
        console.log('[Daemon] Registered manage_workflow tool');
      }
      if (workflowPieceCatalog) {
        const pieceRegistry = workflowPieceCatalog;
        const compositionDependencies = () => ({
          llm: composeLlm, pieceRegistry,
          tools: composerToolRegistry?.listDetailed(),
          specialistRoles: Array.from(agentService.getSpecialists().values()).map(r => ({
            id: r.id, name: r.name, description: r.description, tools: r.tools,
          })),
          library: composerLibrary, executionTargets: collectExecutionTargets(),
        });
        onboardingComposer = compositionDependencies;
        briefWorkflowComposition?.configure(compositionDependencies, () => llmManager.getProviderNames().length > 0);
        if (process.env.JARVIS_BRIEF_PREPARED_OPPORTUNITIES === '1') {
          const quality = await loadPreparedQualityGate({ authority: authorityEngine,
            tool: name => toolRegistry.get(name) ?? null,
            targets: () => collectExecutionTargets().filter(t => !t.isHost).map(t => ({ ...t,
              unavailableCapabilities: sidecarManager.listSidecars().find(s => s.id === t.id)?.unavailable_capabilities?.map(c => c.name),
            })), credentials: credentialResolver,
          }, engineBoot?.bundlePath, engineBoot?.bundleDigest);
          briefPreparedOpportunities?.configure(compositionDependencies, quality, () => backgroundBudgetStatus().state === 'ready');
          briefPreparedOpportunities?.start();
        }
        suggestionComposer = new SuggestionComposer(
          // Every model call of a composition stops once awareness is off (#1314 review).
          heldComposition(compositionDependencies, composePersistedFlow),
          undefined,
          () => backgroundBudgetStatus().state === 'ready',
        );
        apiContext.suggestionComposer = suggestionComposer;
        suggestionComposer.start();
      }
    }
    approvalDelivery.setBroadcaster(wsService);
    approvalDelivery.setChannelSender(channelService);
    channelService.setDeliveryFailureHandler(({ channel, error, mayHaveArrived }) => {
      // 'normal', not 'urgent': urgent notifications are echoed back to
      // external channels, which would loop the failure into the channel
      // that just failed. The dashboard is the fallback the user still has.
      // Q-19: a send that may have arrived reads as unconfirmed, never as
      // not sent, and the evidence shown is redacted.
      const failure = projectFailure({ source: 'delivery', channels: [{ channel, result: mayHaveArrived ? 'unknown' : 'failed', error }] },
        { label: `A message to ${channelLabel(channel)}`, sideEffects: true }, { channel });
      wsService.broadcastNotification(failureText(failure, { detail: true }), 'normal');
    });
    deferredExecutor.setResultCallback((requestId, request, result) => {
      // Notify via WS and channels that an approved action was executed.
      // Skip for intent-only approvals — they have no deferred execution.
      // Skip for inline approvals too: their result returns through the
      // task loop and the conversation tier verbalizes it, so a raw
      // notification would duplicate it in the chat.
      if (request.tool_name === 'request_approval') return;
      if (request.execution_mode === 'inline') return;
      // Labelled by what the receipt says, not by the fact that it was tried (Q-08).
      const current = approvalManager.getRequest(requestId);
      const state = current ? executionState(current) : 'committed';
      const label = state === 'committed' ? '[EXECUTED]' : state === 'blocked' ? '[NOT RUN]' : state === 'unknown' ? '[UNCERTAIN]' : '[FAILED]';
      const text = `${label} ${request.tool_name}: ${result.slice(0, 200)}`;
      wsService.broadcastNotification(text, 'normal');
    });

    // 10.1. Workflow runtime: wire `/v1/jarvis/*` service backends and start
    // the worker that drains workflow_job, driven by the engine-backed
    // executor. Skipped entirely when `workflowEngineRuntime` is null (engine
    // bootstrap failed earlier; we logged a structured error there).
    if (workflowSandboxApi && workflowEngineRuntime) {
      // M7 hookup: pass orchestrator + specialists + authority components so
      // `jarvis-agent.delegate` runs the full sub-agent loop (LLM + tool
      // calls + authority gate). Falls back to single-shot LLM mode inside
      // buildSandboxServiceBackends if any of these are missing.
      const agentSpecialists = agentService.getSpecialists();
      const backends = buildSandboxServiceBackends({
        // The rule the engine's HTTP step connects under, so a request it would refuse is refused before a card.
        egressPolicy: isHostedInstall(jarvisConfig) ? 'public-only' : 'private-allowed',
        decisionDocumentsEnabled: briefCapabilities.snapshot().capabilities.decisionEdits.enabled,
        // Input and approval requests are answered in Needs you (#1266): with
        // decisions off nothing could answer one, so a step that asks fails now.
        humanInputUnavailable: () => humanInputRefusal(briefCapabilities.snapshot().capabilities.decisions, hostedDashboardDefault(jarvisConfig)),
        credentialResolver: workflowSandboxApi.services.credentialResolver,
        llmManager: agentService.getLLMManager(),
        ...(toolRegistry ? { toolRegistry } : {}),
        channelService,
        wsService,
        eventBuffer: workflowEventBuffer,
        sendDesktop: async (title, body) => {
          const receipt = await sendDesktopNotificationReceipt(title, body, { urgency: 'normal' });
          return receipt === 'unknown' ? 'unknown' : receipt === 'shown';
        },
        agentOrchestrator: agentService.getOrchestrator(),
        agentSpecialists,
        authorityEngine,
        auditTrail,
        emergencyController,
        approvalManager,
        onWorkflowApproval: request => approvalDelivery.deliver(request),
        // The rung the owner put one workflow on, on the notch (pass 11,
        // decision F).
        agentRung: notchAgentRung(getDb()),
        // A card the boundary closed with its blocked effect (#1152).
        onWorkflowCardClosed: (approvalId) => {
          const request = approvalManager.getRequest(approvalId);
          if (request) wsService.broadcastApprovalUpdate(request);
        },
        // Give the jarvis-ask piece the same Jarvis-flavoured system
        // prompt the chat agent uses, so workflow LLM calls answer as
        // Jarvis rather than as the bare base model. `"workflow"` is the
        // channel slug -- not a real channel, just a key for personality
        // overrides if any are configured.
        buildJarvisSystemPrompt: (userMessage) =>
          agentService.buildFullSystemPromptParts("workflow", userMessage),
      });
      workflowSandboxApi.setServices(backends);
      logWithTimestamp("Workflow engine service backends wired (llm/tools/pieces/notify/context/agent/events/workflows)");

      // Boot recovery retires interrupted workflows for reconciliation.
      // Only other retryable job types can be re-queued automatically.
      const recovered = recoverOrphanedJobs();
      if (recovered > 0) logWithTimestamp(`Re-queued ${recovered} interrupted retryable job(s)`);

      const flowExecutor = new EngineFlowExecutor(workflowEngineRuntime);
      workflowWorker = new WorkflowWorker({
        // A child that just ended, or a parent that just parked, continues its
        // parent now; the scheduler's poll remains the safety net.
        onJobSettled: (job) => { timerScheduler?.afterJobSettled(job); },
        handlers: { [RUN_FLOW]: createRunFlowHandler({ executor: flowExecutor,
          // #1080: a run refused for what it is bound to (its computer, a
          // recipient) tells the owner once per workflow and reason.
          onRunEnded: bindingRefusalNotifier((notice) => notifyAll(notice)),
          // A card closed because its run ended before the effect could send (G-6).
          onCardClosed: (approvalId) => {
            const request = approvalManager.getRequest(approvalId);
            if (request) wsService.broadcastApprovalUpdate(request);
          } }) },
      });
      workflowWorker.start({ concurrency: WORKFLOW_WORKER_CONCURRENCY });

      // Resume TIMER waitpoints whose delay has elapsed (incl. during downtime).
      // A card the sweep closes for a run that ended before it parked is
      // dropped from the dashboard, as an expired one is (#1039). A card
      // already sent to a channel stays there; a reply to it is refused.
      timerScheduler = new TimerWaitpointScheduler(undefined, (approvalId) => {
        const request = approvalManager.getRequest(approvalId);
        if (request) wsService.broadcastApprovalUpdate(request);
      });
      timerScheduler.start();
    } else {
      console.warn("[Daemon] Workflow worker not started -- engine unavailable; queued RUN_FLOW jobs will pile up");
    }

    // Start the trigger manager: scan ENABLED flows and register cron /
    // webhook / on_event subscriptions. From this point on, any flow whose
    // status flips ENABLED via the v2 API gets reconciled by the route
    // hooks calling `triggerManager.refresh(flowId)`.
    await triggerManager.start();
    // A purge (#1096) and an ordinary delete drop the cards of the runs they
    // stopped from the dashboard.
    const broadcastClosedCard = (approvalId: string) => {
      const request = approvalManager.getRequest(approvalId);
      if (request) wsService.broadcastApprovalUpdate(request);
    };
    briefWorkflowRemoval.start(triggerManager, { onCardClosed: broadcastClosedCard });
    setDeletedWorkflowCardListener(broadcastClosedCard);
    if (process.env.JARVIS_BRIEF_OPPORTUNITY_ACTIVATION === '1' && process.env.JARVIS_BRIEF_PREPARED_OPPORTUNITIES === '1') {
      briefOpportunityActivation?.configure(briefPreparedOpportunities!, triggerManager);
      briefOpportunityActivation?.start();
    }
    logWithTimestamp(`Trigger manager started with ${triggerManager.list().length} active subscription(s)`);

    // 10.2. Republish observer events onto the workflow event bus so flows
    // with `on_event` triggers can fire. Event-type strings follow the
    // canonical taxonomy in src/workflows/runtime/event-types.ts: each
    // observer event becomes `observer.<observer_type>` (where the observer's
    // raw `type` is normalized to snake_case via mapObserverEventType).
    if (observerService) {
      const warnedRawTypes = new Set<string>();
      observerService.setForwardCallback((event) => {
        const mapped = OBSERVER_EVENT_TYPE_MAP[event.type];
        const canonical = mapped ?? `observer.${event.type}`;
        if (!mapped && !warnedRawTypes.has(event.type)) {
          warnedRawTypes.add(event.type);
          console.warn(
            `[Daemon] Observer emitted unknown raw type "${event.type}" — publishing as "${canonical}" but it is not in WORKFLOW_EVENT_TYPES; add a mapping in src/workflows/runtime/event-types.ts so the composer surfaces it.`,
          );
        }
        sharedEventBus.publish(canonical, { ...event.data, _timestamp: event.timestamp });
      });
    }

    // Phase A — onboarding setup-mode guard for LLM-dependent services.
    // While `setup_completed_at === null` the user hasn't saved an LLM
    // provider/key/model yet, so the heartbeat-driven background agent,
    // commitment executor, and awareness service have nothing to call.
    //
    // The construction logic lives in `startPostSetupServices` below so it
    // can be invoked in TWO places: here at boot (when setup was already
    // completed in a prior run) AND from the `/api/onboarding/setup`
    // endpoint right after the user finishes onboarding — so the daemon
    // does NOT need to be restarted for background services to come
    // online. Critical for Docker/VPS deploys where a process restart
    // breaks WS connections, sidecars, and watchers.
    const inSetupMode = !jarvisConfig.onboarding?.setup_completed_at;
    if (inSetupMode) {
      console.log('[Daemon] Setup mode — bgAgent / executor / awareness will start when onboarding completes');
      // The notch's fixture promise needs no model: it is kept by its own
      // runner. With the demo gate open the executor runs for those alone.
      // Nothing else is announced or run, because nothing here could run it.
      if (notchIsUp() && notchDemoState === 'open') {
        executor.start();
        console.warn('[notch] setup is not complete, so the promise executor is running for notch fixture promises only');
      }
    }

    // Idempotent constructor for the LLM-dependent services. Safe to call
    // multiple times; returns immediately if `bgAgent` is already running.
    const startCorePostSetupServices = async (): Promise<void> => {
      if (bgAgent) return; // already running

      // 10b. Background agent (needs LLM providers from agentService.start())
      const bgAgentService = new BackgroundAgentService(jarvisConfig, agentService.getLLMManager());
      bgAgentService.setResearchQueue(researchQueue);
      // Same engine, approvals, audit and kill switch as the main agent, plus
      // the background profile: this agent acts on ambient input (screen
      // text, email snippets, clipboard) with no user turn, so anything that
      // changes the machine stops for approval. Wired BEFORE start() so no
      // reaction can ever run against an ungated orchestrator.
      bgAgentService.setAuthority({
        engine: authorityEngine,
        profile: buildBackgroundProfile(jarvisConfig.authority?.background),
        approvalManager,
        auditTrail,
        emergencyController,
        // For a colleague's request that the owner watches being done (daemon/notch-peers.ts): its steps run inside the turn.
        watchedExecutor: deferredExecutor,
        onApprovalNeeded: (request) => {
          approvalDelivery.deliver(request).catch(err =>
            console.error('[Daemon] Background approval delivery error:', err)
          );
        },
      });
      await bgAgentService.start();
      bgAgent = bgAgentService;
      console.log('[Daemon] Background agent started (separate browser for heartbeat/reactions)');

      // 10c. Wire reactor + executor to background agent
      reactor.setAgentService(bgAgentService);
      executor.setAgentService(bgAgentService);
      // Commitments parked on a background approval close from its outcome.
      executor.setApprovalLookup((id) => approvalManager.getRequest(id));

      // 10d. Wire executor broadcast (needs wsServer running) and start
      executor.setBroadcast((msg) => wsService.getServer().broadcast(msg));
      executor.setEventBus(sharedEventBus);
      wsService.setCommitmentExecutor(executor);
      executor.start();
      commitmentExecutor = executor;
    };

    // Awareness service construction extracted so the post-setup helper
    // can call it conditionally. Closes over the same boot-scope deps as
    // the original inline block.
    // One start at a time: boot, onboarding and a switch turned on can race,
    // and each start would wire its own sidecar listeners.
    const startAwarenessService = (): Promise<void> => {
      if (awarenessService) return Promise.resolve();
      awarenessStarting ??= startAwarenessServiceNow().finally(() => { awarenessStarting = null; });
      return awarenessStarting;
    };
    const startAwarenessServiceNow = async (): Promise<void> => {
      if (awarenessService) return;
      try {
        const { AwarenessService } = await import('../awareness/service.ts');
        const svc = new AwarenessService(
          jarvisConfig,
          agentService.getLLMManager(),
          (event) => {
            awarenessDelivery.handleEvent(event);

            // M16: Route awareness events to goal auto-detection
            if (goalService && (event.type === 'context_changed' || event.type === 'session_ended')) {
              try {
                const { recordGoalAwarenessActivity } = require('../goals/awareness-bridge.ts');
                recordGoalAwarenessActivity(event);
              } catch (err) {
                // Silently ignore — goal matching is best-effort
              }
            }
          },
          // Delegating wrapper (not the instance): the settings hot-reload
          // google applier reassigns `googleAuth`, and the suggestion engine
          // holds this reference for the service's whole lifetime.
          {
            isAuthenticated: () => googleAuth?.isAuthenticated() ?? false,
            getAccessToken: () => {
              if (!googleAuth) return Promise.reject(new Error('Google not configured'));
              return googleAuth.getAccessToken();
            },
          },
          async (sidecarId: string, imagePath: string) => {
            try {
              const result = await sidecarManager.dispatchRPC(sidecarId, 'fetch_capture', { path: imagePath }) as
                | (Record<string, unknown> & { _binary?: { type?: string; data?: string } | Buffer })
                | undefined;
              const binary = result?._binary;
              if (binary && typeof binary === 'object' && 'data' in binary && typeof binary.data === 'string') {
                return Buffer.from(binary.data, 'base64');
              }
              if (Buffer.isBuffer(binary)) {
                return binary;
              }
              return null;
            } catch (err) {
              console.error('[Daemon] fetch_capture RPC failed:', err instanceof Error ? err.message : err);
              return null;
            }
          },
          async (cutoffMs: number) => {
            const all = sidecarManager.listSidecars();
            const connected = all.filter(s => s.connected);
            const offline = all.length - connected.length;

            let totalFiles = 0;
            let totalDirs = 0;
            await Promise.all(connected.map(async (s) => {
              try {
                const result = await sidecarManager.dispatchRPC(s.id, 'cleanup_captures', { before_ms: cutoffMs }) as
                  | { files_deleted?: number; dirs_removed?: number }
                  | undefined;
                totalFiles += result?.files_deleted ?? 0;
                totalDirs += result?.dirs_removed ?? 0;
              } catch (err) {
                console.error(`[Daemon] cleanup_captures on ${s.id} failed:`, err instanceof Error ? err.message : err);
              }
            }));

            if (totalFiles > 0 || totalDirs > 0) {
              console.log(`[Daemon] Sidecar capture cleanup: ${totalFiles} files, ${totalDirs} dirs across ${connected.length} sidecar(s)`);
            }
            if (offline > 0) {
              console.log(`[Daemon] Sidecar capture cleanup: skipped ${offline} offline sidecar(s); their files will be pruned on reconnect`);
            }
          },
          suggestion => awarenessDelivery.deliverOpportunity(suggestion),
        );
        await svc.start();
        awarenessService = svc;
        apiContext.awarenessService = svc;
        // Turned off while it was starting: the applier saw no service then.
        if (jarvisConfig.awareness?.enabled === false) svc.toggle(false);
        console.log('[Daemon] Awareness service started (event-driven OCR + context tracking)');

        // Wire sidecar awareness events to awareness service
        sidecarManager.onEvent((sidecarId, event) => {
          if (['screen_capture', 'context_changed', 'idle_detected'].includes(event.event_type)) {
            svc.handleSidecarEvent(sidecarId, event).catch(err =>
              console.error('[Daemon] Awareness sidecar event error:', err instanceof Error ? err.message : err)
            );
          }
        });

        // On (re)connect, prune any capture files older than the longest
        // retention tier — catches files that piled up while the sidecar
        // was offline.
        sidecarManager.onConnect((sidecarId) => {
          const cfg = jarvisConfig.awareness;
          if (!cfg) return;
          const cutoffMs = Date.now() - cfg.retention.key_moment_hours * 60 * 60 * 1000;
          sidecarManager.dispatchRPC(sidecarId, 'cleanup_captures', { before_ms: cutoffMs })
            .then((result) => {
              const r = result as { files_deleted?: number; dirs_removed?: number } | undefined;
              const files = r?.files_deleted ?? 0;
              const dirs = r?.dirs_removed ?? 0;
              if (files > 0 || dirs > 0) {
                console.log(`[Daemon] On-connect cleanup on ${sidecarId}: ${files} files, ${dirs} dirs`);
              }
            })
            .catch((err) => {
              console.error(`[Daemon] On-connect cleanup_captures on ${sidecarId} failed:`, err instanceof Error ? err.message : err);
            });
        });

        // (Removed) The old-dashboard awareness overlay widget used to
        // auto-launch a Chromium window pointed at /overlay. It connected as a
        // WebSocket client, which made the daemon's proactive TTS play THROUGH
        // it — talking over the native pebble's realtime voice. The native
        // pebble is the awareness surface now, so the overlay is gone.
      } catch (err) {
        console.error('[Daemon] Awareness service failed to start:', err instanceof Error ? err.message : err);
        // Non-fatal — daemon continues without awareness
      }
    };

    // Expose the helper to the API layer so /api/onboarding/setup can
    // bring services online at the end of onboarding without a restart.
    const postSetupServices = createPostSetupServices({
      startCore: startCorePostSetupServices,
      coreRunning: () => bgAgent?.status() === 'running' && agentService.status() === 'running',
      noLocalTools: config.noLocalTools,
      awareness: {
        enabled: () => jarvisConfig.awareness?.enabled,
        start: startAwarenessService,
        running: () => apiContext.awarenessService?.status() === 'running',
      },
    });
    apiContext.startPostSetupServices = postSetupServices.start;
    // Day one on the notch is the first setup, with the notch on (pass 12).
    // When an AI is in, it marks that setup as done the way the dashboard's
    // own "skip" does (the profile and the tour are the dashboard's, and are
    // not asked again), and starts what was waiting for it. Nothing happens
    // on a brain that is set up already.
    setNotchFinishSetup(async () => {
      if (jarvisConfig.onboarding?.setup_completed_at) return;
      const { saveUserSection } = await import('./user-settings.ts');
      const now = Date.now();
      jarvisConfig.onboarding = {
        ...jarvisConfig.onboarding,
        setup_completed_at: now,
        tutorial_completed_at: jarvisConfig.onboarding?.tutorial_completed_at ?? null,
        tutorial_dismissed_at: jarvisConfig.onboarding?.tutorial_dismissed_at ?? now,
        setup_skipped_profile: true,
      };
      saveUserSection('onboarding', jarvisConfig.onboarding);
      apiContext.config.onboarding = jarvisConfig.onboarding;
      console.log('[notch] day one has an AI: the first setup is marked as done, and what waited for it starts');
      try { await apiContext.startPostSetupServices?.(); } catch (err) {
        console.warn('[notch] what waits for the setup could not be started; it starts with the next start of the brain:', err instanceof Error ? err.message : err);
      }
    });
    startAwarenessIfNeeded = postSetupServices.startAwarenessIfNeeded;
    apiContext.isPostSetupServicesReady = () => bgAgent !== null;
    apiContext.onboardingServiceReadiness = postSetupServices.readiness;

    // Boot-time path: setup was completed in a prior run, so spin services
    // up now. Skipped in setup mode — the onboarding endpoint will call
    // the same helper when the user finishes.
    if (!inSetupMode) {
      await apiContext.startPostSetupServices();
    }

    // 10a-2. Site Builder Service
    if (jarvisConfig.sites?.enabled !== false) {
      try {
        const { SiteBuilderService } = await import('../sites/service.ts');
        // The folder projects have always lived in; inside the data dir only
        // when the home one cannot be written and JARVIS_HOME is set. The
        // config defaults always fill in sites.projects_dir, so the default
        // value is resolved here rather than taken literally.
        const sitesConfig = {
          ...(jarvisConfig.sites ?? {
            enabled: true,
            port_range_start: 4000,
            port_range_end: 4999,
            auto_commit: true,
            max_concurrent_servers: 3,
          }),
          projects_dir: siteProjectsDir(jarvisConfig.sites?.projects_dir),
        };
        const siteBuilderService = new SiteBuilderService(sitesConfig);
        // Site projects stay uploadable even inside the data dir (#521).
        (await import('../actions/browser/upload-policy.ts')).registerSiteProjectsDir(sitesConfig.projects_dir);
        await siteBuilderService.start();
        // --no-local-tools keeps the general tools off this host; the site
        // builder is deliberately outside it (projects live here, and
        // site_run_command, scaffolding and `make dev` run their code here).
        // Say so, since the flag reads as if nothing runs locally.
        // Documented in docs/SELF_HOSTING.md.
        if (config.noLocalTools) {
          console.warn('[Daemon] --no-local-tools is set, but the site builder is enabled: site projects are built and run '
            + 'on THIS host (site_run_command, scaffolding, make dev). Set sites.enabled: false if this host must not run '
            + 'model-written code.');
        }
        apiContext.siteBuilderService = siteBuilderService;
        registry.register(siteBuilderService);

        // Wire proxy into WebSocket server for dev server HTTP/WS forwarding
        wsService.getServer().setSiteProxy(siteBuilderService.proxy);

        // Register builder tools into the agent's tool registry
        const { createSiteBuilderTools } = await import('../sites/builder-tools.ts');
        const builderTools = createSiteBuilderTools(siteBuilderService.projectManager, siteBuilderService.gitManager, siteBuilderService.githubManager);
        const toolReg = orchestrator.getToolRegistry();
        if (toolReg) {
          for (const tool of builderTools) toolReg.register(tool);
          console.log(`[Daemon] Registered ${builderTools.length} site builder tools`);
        }

        // Wire site builder into WebSocket service for project-scoped chat
        wsService.setSiteBuilderService(siteBuilderService);

        console.log('[Daemon] Site builder service started');
      } catch (err) {
        console.error('[Daemon] Site builder failed to start:', err instanceof Error ? err.message : err);
      }
    }

    // 10b. (legacy workflow engine deleted; the new runtime initialized above
    //       in step 10.1 owns all workflow execution.)

    // 10f. Goal service and durable event recovery, even when autonomous rhythms are disabled.
    const goalsConfig = jarvisConfig.goals;
    {
      try {
        const { GoalService } = await import('../goals/service.ts');
        const goalSvc = new GoalService(goalsConfig ?? {
          enabled: true,
          morning_window: { start: 7, end: 9 },
          evening_window: { start: 20, end: 22 },
          accountability_style: 'drill_sergeant',
          escalation_weeks: { pressure: 1, root_cause: 3, suggest_kill: 4 },
          auto_decompose: true,
          calendar_ownership: false,
        }, sharedEventBus);
        goalSvc.setEventCallback((event) => {
          wsService.broadcastGoalEvent(event);
        });
        await goalSvc.start();
        goalService = goalSvc;
        apiContext.goalService = goalSvc;

        // (Goal -> workflow bridge for daily rhythm has been removed alongside
        // the legacy engine. Re-add as native flows in the new system if the
        // morning-plan / evening-review crons are still desired.)

        // Register manage_goals tool for chat agent
        try {
          const goalToolRegistry = orchestrator.getToolRegistry();
          if (goalToolRegistry && goalsConfig?.enabled !== false) {
            const { createManageGoalsTool } = await import('../actions/tools/goals.ts');
            const { NLGoalBuilder } = await import('../goals/nl-builder.ts');
            const { GoalEstimator } = await import('../goals/estimator.ts');
            const { DailyRhythm } = await import('../goals/rhythm.ts');
            const { AccountabilityEngine } = await import('../goals/accountability.ts');
            const llm = agentService.getLLMManager();
            const style = goalsConfig?.accountability_style ?? 'drill_sergeant';
            const escWeeks = goalsConfig?.escalation_weeks ?? { pressure: 1, root_cause: 3, suggest_kill: 4 };
            const goalNlBuilder = new NLGoalBuilder(llm, { timezone: jarvisConfig.timezone });
            const goalEstimator = new GoalEstimator(llm);
            const goalRhythm = new DailyRhythm(llm, style);
            const goalAccountability = new AccountabilityEngine(llm, style, escWeeks);
            const manageGoalsTool = createManageGoalsTool({
              goalService: goalSvc,
              nlBuilder: goalNlBuilder,
              estimator: goalEstimator,
              rhythm: goalRhythm,
              accountability: goalAccountability,
            });
            goalToolRegistry.register(manageGoalsTool);
            console.log('[Daemon] manage_goals tool registered for chat agent');

            // Wire DailyRhythm + chat delivery into GoalService for proactive reminders
            goalSvc.setRhythm(goalRhythm);
            goalSvc.setChatCallback((text) => wsService.broadcastHeartbeat(text));
          }
        } catch (err) {
          console.error('[Daemon] Failed to register manage_goals tool:', err instanceof Error ? err.message : err);
        }

        console.log('[Daemon] Goal application ready; autonomous rhythms', goalsConfig?.enabled === false ? 'disabled' : 'enabled');
      } catch (err) {
        console.error('[Daemon] Goal service failed to start:', err instanceof Error ? err.message : err);
        // Non-fatal — daemon continues without goals
      }
    }

    // 10g. Inject sidecar manager into tool routing layer
    {
      const { setSidecarManagerRef } = await import('../actions/tools/sidecar-route.ts');
      setSidecarManagerRef(sidecarManager);
      console.log('[Daemon] Sidecar routing enabled for run_command, read_file, write_file, list_directory');
    }

    // 10h. Wire sidecar events into the event pipeline (skip awareness events —
    // already handled by the awareness service).
    // Host-sensing observers (clipboard, file watch, process monitor,
    // notifications) now run in the SIDECAR — the agent that actually lives on
    // the user's machine — instead of the brain. Map each sidecar event_type
    // back to the brain's raw observer type so the classifier rules, vault
    // observation types, and the `observer.*` workflow bus all keep working
    // exactly as they did when these observers ran in-process in the brain.
    const sidecarObserverTypeMap: Record<string, string> = {
      clipboard_change: 'clipboard',
      file_change: 'file_change',
      process_started: 'process_started',
      process_stopped: 'process_stopped',
      notification: 'notification',
    };
    const observerWarnedTypes = new Set<string>();

    // Recorder events carry the committed value of the field the person just
    // typed into. They are consumed by the recorder listener alone; a
    // dashboard broadcast or a coalescer slot would bypass its redaction.
    const recorderEventTypes = ['ui_interaction', 'ui_recording'];
    // Self-update progress is bookkeeping the sidecar manager records on the
    // connection (surfaced through /api/sidecars); it is not an observation.
    const internalSidecarEventTypes = ['update_progress'];
    // What is typed into the notch, and its recordings, are for the notch
    // alone (src/notch/surface.ts, src/notch/talk.ts): an instruction is not
    // an observation to pass round the dashboards.
    // notch.look carries what was read off the screen where the person
    // pointed: for the notch's question about it, and for nothing else.
    // notch.watch is the shape of what the person's hands do: for the notch's
    // offer to take a repeated job over, and for nothing else.
    const notchSidecarEventTypes = ['notch.message', 'notch.talk', 'notch.where', 'notch.around', 'notch.look', 'notch.watch', 'notch.call'];

    sidecarManager.onEvent((sidecarId, event) => {
      // Skip events already routed to awareness service to avoid double
      // processing, and screen events altogether while desktop.enabled is off
      // (#905): sidecar-event-routing.ts.
      if (skipGenericSidecarEvent(event.event_type, !!awarenessService)) return;
      if (recorderEventTypes.includes(event.event_type)) return;
      if (internalSidecarEventTypes.includes(event.event_type)) return;
      if (notchSidecarEventTypes.includes(event.event_type)) return;
      // Not kept while that machine looks away, never watches this app, or
      // Jarvis is asleep (awareness/capture-guard.ts).
      if (!captureMayBeKept(sidecarId, event)) return;

      const payloadObj: Record<string, unknown> =
        typeof event.payload === 'object' && event.payload !== null
          ? (event.payload as Record<string, unknown>)
          : { payload: event.payload };
      const ts = event.timestamp ?? Date.now();

      // Host-sensing observer event: full parity with the removed brain-local
      // ObserverService — vault observation + classify (under the real observer
      // type so the rules fire) → reactor/coalescer + republish onto the
      // `observer.*` workflow bus.
      const observerType = sidecarObserverTypeMap[event.event_type];
      if (observerType) {
        const observerEvt = { type: observerType, data: payloadObj, timestamp: ts };

        try {
          createObservation(mapEventType(observerType), payloadObj);
        } catch (err) {
          console.error('[Daemon] Observer vault write failed:', err instanceof Error ? err.message : err);
        }

        try {
          const classified = classifyEvent(observerEvt);
          if (classified.priority === 'critical' || classified.priority === 'high') {
            reactor.react(classified).catch(err =>
              console.error('[Daemon] Observer reactor error:', err)
            );
          } else {
            coalescer.addEvent(classified);
          }
        } catch (err) {
          console.error('[Daemon] Observer classify failed:', err instanceof Error ? err.message : err);
        }

        const mapped = OBSERVER_EVENT_TYPE_MAP[observerType];
        const canonical = mapped ?? `observer.${observerType}`;
        if (!mapped && !observerWarnedTypes.has(observerType)) {
          observerWarnedTypes.add(observerType);
          console.warn(
            `[Daemon] Sidecar observer "${observerType}" not in OBSERVER_EVENT_TYPE_MAP; publishing as "${canonical}". Add a mapping in src/workflows/runtime/event-types.ts.`,
          );
        }
        try {
          sharedEventBus.publish(canonical, { ...payloadObj, _timestamp: ts });
        } catch (err) {
          console.error('[Daemon] Observer bus publish failed:', err instanceof Error ? err.message : err);
        }

        // Keep the dashboard broadcast (parity with prior sidecar event handling).
        wsService.broadcastSidecarEvent(sidecarId, {
          type: `sidecar_${event.event_type}`,
          data: { sidecar_id: sidecarId, ...payloadObj },
          timestamp: ts,
        });
        return;
      }

      // Any other sidecar event: generic classify + dashboard broadcast.
      const eventType = `sidecar_${event.event_type}`;
      const eventData = { sidecar_id: sidecarId, ...payloadObj };
      const observerEvent = { type: eventType, data: eventData, timestamp: ts };

      const classified = classifyEvent(observerEvent);
      if (classified.priority === 'critical' || classified.priority === 'high') {
        reactor.react(classified).catch(err =>
          console.error('[Daemon] Sidecar event reaction error:', err)
        );
      } else {
        coalescer.addEvent(classified);
      }

      wsService.broadcastSidecarEvent(sidecarId, observerEvent);
    });

    // 11. Start health monitoring
    healthMonitor.start(config.healthCheckInterval);

    // 12. The 15-min heartbeat that called bgAgent.handleHeartbeat() has been
    // deleted. It was the single largest idle LLM cost in the daemon. What
    // changed for each thing the heartbeat used to do:
    //   - commitment.overdue / commitment.due_soon workflow events:
    //       now emitted by CommitmentExecutor on state transitions (one-shot
    //       per id rather than every 15 min). Better semantics for on_event
    //       triggers; no behavior change for any current subscriber.
    //   - EventReactor.react() calls on each commitment event (LLM):
    //       REMOVED. CommitmentExecutor fires its own MANDATORY execution
    //       prompt when the cancel deadline elapses, which is the same LLM
    //       work without the duplicate "react" step the heartbeat added.
    //   - Coalesced low-priority events flushed to the LLM:
    //       REMOVED. Observer events still route through the reactor at the
    //       moment they're classified critical/high; low-priority events no
    //       longer get a periodic summary digest. EventReactor's per-event
    //       handling for observer events (file/clipboard/process/etc.)
    //       continues to work because those paths never went through the
    //       heartbeat - they were already event-driven.
    //   - Generic "review your responsibilities" LLM prompt:
    //       REMOVED. Phase 4 will reintroduce purposeful background work via
    //       the conversation-tier orchestrator if it proves needed.
    //
    // `heartbeatConfig.aggressiveness` is still read by CommitmentExecutor.
    // `heartbeatConfig.interval_minutes` and `active_hours` are now ignored.

    logWithTimestamp(`JARVIS daemon running on port ${config.port}`);
    console.log('');
    console.log('Press Ctrl+C to stop');
    console.log('');

    // Print initial health status
    console.log(healthMonitor.formatHealth());
    console.log('');

  } catch (error) {
    // A database problem or a taken port arrives as plain words with the next
    // step; a stack trace would only bury it.
    const { DatabaseProblemError } = await import('../vault/db-guard.ts');
    const { PortUnavailableError } = await import('./port-check.ts');
    if (error instanceof DatabaseProblemError || error instanceof PortUnavailableError) console.error(`\n[Daemon] ${error.message}\n`);
    else console.error('[Daemon] Fatal error during startup:', error);
    process.exit(1);
  }
}

// Register signal handlers
process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

// SIGHUP = reload settings from the DB (daemon convention). Covers settings
// edited outside the daemon process (sqlite3 CLI, hosted control plane);
// same path as POST /api/config/reload. Registering the handler also stops
// the default terminate-on-HUP, which is what we want for a daemon.
if (process.platform !== 'win32') {
  process.on('SIGHUP', () => {
    if (!settingsReload) {
      console.log('[Daemon] SIGHUP received before boot finished — ignoring');
      return;
    }
    console.log('[Daemon] SIGHUP — reloading settings from DB');
    settingsReload.reloadAll()
      .then((r) => {
        const changed = r.changed.length > 0 ? r.changed.join(', ') : 'nothing';
        console.log(`[Daemon] SIGHUP reload done — changed: ${changed}${r.errors.length ? `, errors: ${r.errors.length}` : ''}`);
        // The pebble realtime re-advertisement runs inside reloadAll's
        // post-reload hook, shared with POST /api/config/reload.
      })
      .catch((err) => console.error('[Daemon] SIGHUP reload failed:', err));
  });
}

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  console.error('[Daemon] Uncaught exception:', error);
  handleShutdown('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  // Guarded: a rejection value whose `message` getter or `toString` throws would
  // otherwise throw HERE, before the fatal exit is armed. (It would come back as
  // an uncaughtException, so the status would still be non-zero, but this path
  // is the one the daemon is supposed to leave through.)
  let msg: string;
  try {
    msg = reason instanceof Error ? reason.message : String(reason);
  } catch {
    msg = '<rejection value could not be described>';
  }

  // Browser timeouts and CDP errors should NOT crash the daemon
  if (msg.includes('Timeout waiting for') || msg.includes('CDP')) {
    console.warn('[Daemon] Non-fatal browser error (ignoring):', msg);
    return;
  }

  console.error('[Daemon] Unhandled rejection:', reason);
  handleShutdown('unhandledRejection');
});

// Run as CLI if executed directly
if (import.meta.main) {
  const args = parseArgs();
  await startDaemon(args);
}
