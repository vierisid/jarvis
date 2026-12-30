import { ConnectorService, connectorHost } from '../connectors/service.ts';
import { memoryPageResponse } from '../vault/memory-page';
/**
 * REST API Routes
 *
 * Thin handlers over vault functions and daemon services.
 * Returns a routes object for Bun.serve().
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { patchUserProfile, readEditableProfile, ProfileEditError } from '../vault/profile-edit';
import { createOnboardingRoutes } from '../onboarding-next/runtime/routes.ts';
import type { OnboardingRuntime } from '../onboarding-next/runtime/runtime.ts';
import { DEBUG_RPC_HEADER, debugRpcGate, debugRpcTokenMatches } from './debug-rpc-gate.ts';
import type { HealthMonitor } from './health.ts';
import { applyApprovalDecision, applyExecutionResolution, heldApprovalMessage } from './approval-decision.ts';
import { approvalHeldByAwareness, AWARENESS_HELD_APPROVAL_MESSAGE } from '../authority/approval-provenance.ts';
import { executionState } from '../authority/approval.ts';
import { createWorkItemRoutes } from '../goals/work-item-routes.ts';
import { isPermissionName, readSystemPermissions, requestSystemPermission } from './system-permissions.ts';
import { PANEL_SESSION_COOKIE } from '../sidecar/panel-sessions.ts';
import { SIDECAR_LATEST_VERSION } from '../sidecar/compat.ts';
import { SidecarRPCError } from '../sidecar/rpc.ts';
import { getCookie } from '../util/cookie.ts';
import { panelSessionDevice } from '../comms/panel-session-marker.ts';
import { SecretStorageError } from './section-secrets.ts';
import type { AgentService } from './agent-service.ts';
import type { JarvisConfig } from '../config/types.ts';
import { realtimeServedByPlan, resolveRealtimeVoice, DEFAULT_BLOCKED_CATEGORIES } from '../config/realtime.ts';
import { hasUsejarvisAi, isHostedInstall, effectiveSttForBinding, effectiveTtsForBinding, realtimeEnablement, usejarvisVoiceCredentials } from './usejarvis-ai.ts';
import { cachedRealtimeVerdict } from './realtime-gate.ts';
import type { EntityType } from '../vault/entities.ts';
import type { CommitmentPriority, CommitmentStatus } from '../vault/commitments.ts';
import type { ObservationType } from '../vault/observations.ts';
import type { ContentStage, ContentType } from '../vault/content-pipeline.ts';
import type { AuthorityEngine } from '../authority/engine.ts';
import type { ApprovalManager } from '../authority/approval.ts';
import { auditPageLimit, type AuditTrail, type AuthorityDecisionType } from '../authority/audit.ts';
import type { AuthorityLearner } from '../authority/learning.ts';
import type { EmergencyController } from '../authority/emergency.ts';
import type { DeferredExecutor } from '../authority/deferred-executor.ts';
import { applyQuickOverride } from '../authority/quick-override.ts';
import { desktopEnabledFromSection, isScreenCaptureEnabled } from '../actions/tools/desktop-guard.ts';
import { awarenessHistoryHidden as awarenessHistoryHiddenAs } from '../awareness/history-guard.ts';
import type { ActionCategory } from '../roles/authority.ts';
import { authorityConfigPatchError, authorityConfigWarnings, backgroundPatchError, isActionCategory, quickOverrideError } from '../authority/config-validation.ts';

import { findEntities, getEntity, searchEntitiesByName, createEntity, listEntityNames } from '../vault/entities.ts';
import { matchEntityByName } from './room-action-targets.ts';
import { findFacts, createFact, FactInputError, FACT_TEXT_LIMIT } from '../vault/facts.ts';
import { refuseVaultText, cleanVaultText, ENTITY_NAME_MAX_CHARS, FACT_PREDICATE_MAX_CHARS, RELATIONSHIP_TYPE_MAX_CHARS } from '../vault/input-limits.ts';
import { createFactDecisionRoutes } from '../vault/fact-routes.ts';
import { findRelationships, getEntityRelationships, createRelationship } from '../vault/relationships.ts';
import { listAllFlows } from '../workflows/db/repos/flow.ts';
import { getFlowVersion, getLatestDraft } from '../workflows/db/repos/flow-version.ts';

const VALID_ENTITY_TYPES = new Set(['person', 'project', 'tool', 'place', 'concept', 'event']);
import { getDb } from '../vault/schema.ts';
import { findCommitments, getUpcoming, createCommitment, getCommitment, patchCommitment, reorderCommitments } from '../vault/commitments.ts';
import { COMMITMENT_CREATE_MAX_BODY_BYTES, COMMITMENT_PATCH_MAX_BODY_BYTES, readBoundedJson, validateCommitmentCreate, validateCommitmentPatch } from './commitment-patch.ts';
import { getOrCreateConversation, getMessages, getRecentConversation } from '../vault/conversations.ts';
import { telegramAllowList, discordAllowList, channelOwnerId } from '../comms/channels/allow-list.ts';
import { getRecentObservations, summarizeObservation } from '../vault/observations.ts';
import { listAgentActivity, countAgentActivity } from '../vault/agent-activity.ts';
import { listUnreadDashboardNotifications, markDashboardNotificationRead } from '../vault/dashboard-notifications.ts';
import { getPersonality } from '../personality/model.ts';
import { getUserProfile, saveUserProfile } from '../vault/user-profile.ts';
import { forgetUserProfile } from '../onboarding-next/runtime/forget.ts';
import {
  USER_PROFILE_QUESTIONS,
  countAnsweredUserProfileQuestions,
  hasUserProfile,
} from '../user/profile.ts';
import {
  createContent, getContent, findContent, updateContent, deleteContent,
  advanceStage, regressStage,
  addStageNote, getStageNotes,
  addAttachment, getAttachment, getAttachments, deleteAttachment,
  CONTENT_STAGES, CONTENT_TYPES,
} from '../vault/content-pipeline.ts';
import {
  HttpError,
  listPersistentAgents,
  startPersistentAgent,
  terminatePersistentAgent,
} from '../actions/tools/agents.ts';
import { TaskHaltedError, type AsyncTask } from '../agents/task-manager.ts';
import { AgentLifecycleRefusal } from '../agents/lifecycle-gate.ts';

import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isWithin } from '../util/path.ts';
import { externalUrl, resolveExternalOrigin } from '../util/external-origin.ts';
import { GoogleOAuthFlowStore } from '../integrations/google-oauth-flow.ts';

// --- Security helpers ---

/** HTML-escape to prevent XSS in inline HTML responses */
function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** What the owner sees after signing in at a connector's service: the result, and a window that closes itself when it worked. */
function signInPage(ok: boolean, message: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pillow</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:18px;padding:24px;text-align:center;font:500 17px/1.45 'Familjen Grotesk',system-ui,sans-serif;background:light-dark(#fff,#141414);color:light-dark(#141414,#f5f5f6)}
.face{display:flex;gap:9px;align-items:center;justify-content:center;width:64px;height:64px;border-radius:20px;background:#0b0d10}.face i{width:7px;height:${ok ? 16 : 9}px;border-radius:4px;background:#eef1f4}p{margin:0;max-width:44ch;text-wrap:balance}small{color:light-dark(#6b6b70,#979797);font-weight:400;font-size:14px}</style>
<div class="face" aria-hidden="true"><i></i><i></i></div><p>${escapeHtml(message)}</p><small>${ok ? 'You can close this tab.' : 'Go back to Pillow to try again.'}</small>
<script>try{new BroadcastChannel('pillow-connector').postMessage(${ok ? "'connected'" : "'failed'"})}catch{}${ok ? 'setTimeout(function(){window.close()},1200)' : ''}</script>`;
}

/** Sanitize a single path segment — strip directory separators and dot-dot sequences */
function sanitizePathSegment(segment: string): string {
  return path.basename(segment.replace(/\.\./g, ''));
}

/** Escape SQL LIKE wildcard characters in user input */
function escapeLike(s: string): string {
  return s.replace(/[%_\\]/g, '\\$&');
}

/** Sanitize a filename for Content-Disposition headers */
function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\- .]/g, '');
}

const MAX_UPLOAD_SIZE = 50 * 1024 * 1024; // 50 MB

const BLOCKED_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'application/javascript',
  'text/javascript',
  'image/svg+xml',
  'application/x-httpd-php',
  'application/x-sh',
  'application/x-csh',
]);

import type { WebSocketService } from './ws-service.ts';
import type { ChannelService } from './channel-service.ts';

import type { AwarenessService } from '../awareness/service.ts';
import { createOpportunityRoutes } from '../awareness/opportunity-routes.ts';
import { readFileSync } from 'node:fs';
import {
  getCapture,
  getRecentCaptures,
  getCapturesInRange,
} from '../vault/awareness.ts';
import type { SuggestionType } from '../awareness/types.ts';
import {
  getAutostartName,
  isAutostartInstalled,
} from '../cli/autostart.ts';
import { keepaliveRestart, keepaliveRestartDeps } from './restart-after-speech.ts';
import { readBoundedText } from '../util/bounded-body.ts';
import { runWithOrigin } from '../llm/origin.ts';
import { runWithAdmission } from '../llm/background-budget.ts';
import { getGoalApplication, GoalScoreConflict } from '../goals/application-service.ts';
import { readGoalEvents } from '../goals/event-delivery.ts';
import { assertDeadlineNotPast, GoalValidationError, number as goalNumber, keys as goalKeys, record as goalRecord } from '../goals/validation.ts';

import { createSuggestionFeedbackRoutes } from '../awareness/suggestion-feedback-routes.ts';
import { approvalIntentFields } from '../authority/approval-delivery.ts';
import { createBriefRoutes } from '../brief/routes.ts';
import { hostedDashboardDefault } from './hosted-dashboard';
import { createBriefCapabilities } from '../brief/registrations/index.ts';
import type { BriefCapabilities } from '../brief/capabilities.ts';
import type { BriefConversationProvider } from '../brief/conversations.ts';
import { defaultConversationWorkspace } from '../vault/conversation-schema.ts';
import { edgeTtsStatus } from '../comms/edge-tts-client.ts';

export type ApiContext = {
  /** Optional B11 runtime. Default-off; legacy routes remain independent. */
  onboardingNext?: OnboardingRuntime;
  /** Strong readiness for B02, not the legacy background-agent existence test. */
  onboardingServiceReadiness?: () => 'running' | 'stopped' | 'unavailable';
  /** Optional for old callers; F-01 defaults to no installed or enabled features. */
  briefCapabilities?: BriefCapabilities;
  briefConversations?: BriefConversationProvider;
  workflowChats?: import('../brief/workflow-chats').WorkflowChats;
  briefTurnMemories?: import('../brief/turn-memories').TurnMemories;
  briefAttachments?: import('../brief/attachments').BriefAttachmentProvider;
  briefOpportunityActivation?: import('../brief/opportunity-activation').OpportunityActivation;
  briefGoalMeasurements?: import('../brief/goal-measurements').GoalMeasurements;
  briefMemoryStream?: import('../brief/memory-stream').MemoryStream;
  briefMemoryUsage?: import('../vault/memory-usage').MemoryUsageLedger;
  briefMemoryForget?: import('../brief/memory-forget').MemoryForget;
  briefProfileSettings?: import('../brief/profile-settings').ProfileSettings;
  briefWorkflowContext?: import('../brief/workflow-context').WorkflowContext;
  briefConnections?: import('../brief/connected-workspace').ConnectedWorkspace;
  briefWorkflowRemoval?: import('../brief/workflow-removal').WorkflowRemoval;
  briefOutcomes?: import('../brief/outcomes').Outcomes;
  briefDecisionDocuments?: import('../brief/decision-documents').DecisionDocuments;
  briefRecommendations?: import('../brief/recommendations').Recommendations;
  briefDecisions?: import('../brief/decisions').DecisionQueue;
  briefPreparedOpportunities?: import('../awareness/prepared-opportunities').PreparedOpportunities;
  briefWorkflowComposition?: import('../brief/composition').BriefCompositionProvider;
  suggestionComposer?: import('../awareness/suggestion-composer.ts').SuggestionComposer | null;
  /**
   * Daemon process boot time (Date.now() at start). Surfaced via the
   * onboarding-status endpoint so the dashboard can detect when setup
   * was completed AFTER the daemon started — that's the case where
   * the daemon is still in setup-mode and needs a restart for
   * background services (heartbeat / commitments / awareness) to
   * spin up. Until those services can construct in-process at setup
   * completion, the dashboard renders a "Restart Jarvis" banner when
   * `setup_completed_at > daemon_started_at`. (See also issue F2.)
   */
  daemonStartedAt: number;
  /**
   * Persisted identity of the data directory this daemon serves (see
   * ./workspace-id.ts). The dashboard keeps edit buffers across a restart
   * only while it stays the same. Tests may omit it; the id is then per-boot.
   */
  workspaceId?: string;
  healthMonitor: HealthMonitor;
  agentService: AgentService;
  config: JarvisConfig;
  /**
   * Where the Google tokens live. Only set by tests.
   *
   * GoogleAuth otherwise resolves this through os.homedir(), which Bun fixes at
   * process start and no test can redirect — so without this seam the Google
   * status endpoint reads whatever tokens the machine running the tests happens
   * to have, and its reconnect/authenticated branches cannot be exercised at all.
   */
  googleTokensPath?: string;
  wsService?: WebSocketService;
  channelService?: ChannelService;
  authorityEngine?: AuthorityEngine;
  approvalManager?: ApprovalManager;
  auditTrail?: AuditTrail;
  learner?: AuthorityLearner;
  emergencyController?: EmergencyController;
  deferredExecutor?: DeferredExecutor;
  awarenessService?: AwarenessService | null;
  // (legacy workflow engine fields removed; the new runtime is wired
  //  outside this ApiContext via createWorkflowRoutes in daemon/index.ts)
  goalService?: import('../goals/service.ts').GoalService;
  sidecarManager?: import('../sidecar/manager.ts').SidecarManager;
  siteBuilderService?: import('../sites/service.ts').SiteBuilderService;
  /**
   * Bring the LLM-dependent post-setup services (background agent,
   * commitment executor, awareness) online in-process. Wired by the
   * daemon at boot. Called by `/api/onboarding/setup` so the user does
   * not have to restart the daemon at the end of onboarding — critical
   * for Docker / VPS deploys where a process restart is disruptive.
   * Idempotent: a no-op if the services are already running.
   */
  startPostSetupServices?: () => Promise<void>;
  /**
   * Reports whether the post-setup services have come online. Used by
   * the onboarding status endpoint so the dashboard knows whether to
   * show the "Restart Jarvis" fallback banner.
   */
  isPostSetupServicesReady?: () => boolean;
  /**
   * Settings hot reload coordinator. Wired by the daemon at boot; runs
   * per-section appliers so DB-backed settings (channels, STT, Google
   * observers, ...) apply to the running process without a restart.
   */
  settingsReload?: import('./settings-reload.ts').SettingsReloadCoordinator;
  /**
   * Observer service, for the hosted push bridge's doorbell to poll on demand.
   * Absent when observers are not running, which the webhook reports honestly
   * rather than pretending to have synced.
   */
  observerService?: { syncNow(source: 'gmail' | 'calendar'): Promise<string[]> };
};

/**
 * How far out of date a push doorbell may be. Generous, because it is bounded by
 * Pub/Sub's retry window and clock skew between two machines, not by anything
 * precise — the point is to reject a captured notification replayed hours later,
 * not to police seconds.
 */
const NOTIFY_MAX_SKEW_MS = 5 * 60 * 1000;
/**
 * The doorbell body is `{"source":...,"at":<ISO time>}` (usejarvis
 * apps/user-api google-push.ts): 53 bytes today, 56 at the largest Date an ISO
 * string can carry. 4 KiB leaves it room to grow a field or two.
 */
const NOTIFY_MAX_BODY_BYTES = 4096;

// CORS headers — scoped to the dashboard origin, not wildcard
let CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': 'http://localhost:3142',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/** Call once during init to set the correct CORS origin from config */
export function setCorsOrigin(origin: string) {
  CORS = {
    'Access-Control-Allow-Origin': origin.replace(/\/+$/, ''),
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: CORS });
}

function error(message: string, status = 400): Response {
  return json({ error: message }, status);
}

/**
 * The answer to Pause, Resume, Kill or Reset. The state is in effect either
 * way; `saved: false` says it could not be written to disk, so a restart would
 * not keep it, and why (a full disk). The dashboard shows `warning` as is.
 */
function emergencyAnswer(controller: { getState(): string; persistence(): { saved: boolean; reason: string | null } }): Response {
  const state = controller.getState();
  const { saved, reason } = controller.persistence();
  if (saved) return json({ ok: true, state, saved: true });
  const now = state === 'paused' ? 'Jarvis is paused' : state === 'killed' ? 'Jarvis is stopped' : 'Jarvis is back to normal';
  return json({
    ok: true,
    state,
    saved: false,
    warning: `${now}, but Jarvis could not save that because ${reason ?? 'the database could not be written'}. If Jarvis restarts before that is fixed, it will not remember this. Jarvis keeps trying to save it.`,
  });
}

function awarenessHistoryHidden(): Response | null {
  return awarenessHistoryHiddenAs(json);
}

/**
 * A spawn or stop the lifecycle gate did not carry out (#932, #963). Waiting
 * on a card is 202 with the request id, so the dashboard can say so instead of
 * reporting a spawned or stopped agent; a halted system is 409; a refusal is 403.
 */
function lifecycleRefusalResponse(err: AgentLifecycleRefusal): Response {
  if (err.kind === 'approval_required' && err.approvalId) {
    return json({ approval_required: true, approval_id: err.approvalId, message: err.message }, 202);
  }
  return error(err.message, err.kind === 'halted' ? 409 : err.kind === 'too_many_waiting' ? 429 : 403);
}

/**
 * A request body that is not usable JSON. It is an HttpError, so every route
 * that already answers through errorFromException gives a plain 400 for it.
 */
class InvalidJsonBody extends HttpError {
  constructor(message: string) { super(400, message); }
}

/**
 * Read a JSON request body. Invalid JSON, `null`, bare scalars and arrays are
 * refused with a plain 400 instead of reaching the handler and failing as a
 * 500 with the engine's own message, or being read as "no fields set" (an
 * array has no `scope`, so a reset would have fallen back to its default).
 * `optional` treats an empty body as `{}` (routes whose body is a set of
 * optional settings); invalid JSON is still refused. `allowArray` is for the
 * one route whose body is a list (goals reorder, which checks it itself).
 */
async function readJson(req: Request, opts: { optional?: boolean; allowArray?: boolean } = {}): Promise<unknown> {
  let text: string;
  try { text = await req.text(); } catch { throw new InvalidJsonBody('Request body could not be read.'); }
  if (opts.optional && !text.trim()) return {};
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new InvalidJsonBody('Request body must be valid JSON.'); }
  if (body === null || typeof body !== 'object' || (Array.isArray(body) && !opts.allowArray)) {
    throw new InvalidJsonBody('Request body must be a JSON object.');
  }
  return body;
}

/**
 * Whole-number query parameter. Missing, empty, NaN or non-numeric input falls
 * back to `fallback`; a number outside [min, max] is clamped. Never throws, so
 * `?limit=NaN` cannot reach a query as NaN (SQLite refuses it) or as -1
 * (SQLite reads it as "no limit").
 */
function intParam(params: URLSearchParams, name: string, fallback: number, min = 1, max = 1000): number {
  const raw = params.get(name);
  const value = raw !== null && /^\s*[+-]?\d+\s*$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, min), max);
}

/** A failure no route chose a status for. The cause goes to the log, never to the caller. */
function errorFromException(err: unknown): Response {
  if (err instanceof HttpError) return error(err.message, err.status);
  console.error('[API] Unhandled route error:', err);
  return error('Something went wrong on our side. Try again.', 500);
}

/**
 * Failure path shared by the config POST handlers. A malformed body is the
 * caller's fault (400), but a credential the keychain refused is ours: the
 * setting genuinely did not persist, and reporting that as "Invalid request
 * body" would send the user hunting for a typo in a valid request.
 */
function configSaveError(context: string, err: unknown): Response {
  console.error(`[API] ${context}:`, err);
  if (err instanceof SecretStorageError) {
    return json({ ok: false, message: err.message }, 500);
  }
  return error('Invalid request body');
}

function getSearchParams(req: Request): URLSearchParams {
  return new URL(req.url).searchParams;
}

type AgentTaskSnapshot = {
  id: string;
  agentId: string;
  status: string;
  task: string;
  startedAt: number;
  completedAt?: number | null;
  result?: {
    success: boolean;
    response: string;
    toolsUsed: string[];
    terminationReason: string;
  } | null;
};

/** List payloads cap the response so the 5s roster poll never ships a
 *  full research report per agent; /api/agents/tasks/:id returns it
 *  whole and the UI fetches that on expand when `response_truncated`. */
const LIST_RESPONSE_MAX_CHARS = 2000;

/** Serialize a task (with its result, when finished) for API responses.
 *  The result is the ONLY place the sub-agent's final answer lives for
 *  dashboard-spawned tasks -- without it the UI could show that a task
 *  completed but never what it produced. */
function taskToJSON(task: AgentTaskSnapshot, opts: { full?: boolean } = {}) {
  const response = task.result?.response ?? '';
  const truncate = !opts.full && response.length > LIST_RESPONSE_MAX_CHARS;
  return {
    id: task.id,
    status: task.status,
    task: task.task,
    started_at: task.startedAt,
    completed_at: task.completedAt ?? null,
    result: task.result
      ? {
          success: task.result.success,
          response: truncate ? response.slice(0, LIST_RESPONSE_MAX_CHARS) : response,
          response_truncated: truncate,
          tools_used: task.result.toolsUsed,
          termination_reason: task.result.terminationReason,
        }
      : null,
  };
}

function buildAgentSnapshots(ctx: ApiContext) {
  const orchestrator = ctx.agentService.getOrchestrator();
  const taskManager = ctx.agentService.getTaskManager();
  const latestTaskByAgent = new Map<string, AgentTaskSnapshot>();
  const busyAgents = new Set<string>();

  if (taskManager) {
    for (const task of taskManager.listTasks()) {
      if (!task.agentId) continue;
      if (!task.completedAt) {
        busyAgents.add(task.agentId);
      }

      const existing = latestTaskByAgent.get(task.agentId);
      if (!existing || task.startedAt >= existing.startedAt) {
        latestTaskByAgent.set(task.agentId, task);
      }
    }
  }

  const agents = orchestrator.getAllAgents().map((agent) => {
    const base = agent.toJSON();
    const latestTask = latestTaskByAgent.get(agent.id);
    return {
      ...base,
      busy: busyAgents.has(agent.id),
      latest_task: latestTask ? taskToJSON(latestTask) : null,
    };
  });

  return {
    agents,
    latestTaskByAgent,
    taskManager,
  };
}

/** Fact sources a client may label a POST /api/vault/facts write with (#1099). */
const API_FACT_SOURCES: ReadonlySet<string> = new Set(['dashboard', 'user', 'api']);

/**
 * Kill stops Jarvis and Reset brings it back. A rule loosened while it is
 * stopped would silently go live on Reset, so Authority settings are read-only
 * until then, except a Deny quick override, which can only tighten. Pause keeps
 * working as before.
 */
export const AUTHORITY_FROZEN_WHILE_KILLED = 'Jarvis is stopped. Reset it first, then change Authority settings.';

/**
 * Create all API route handlers.
 */
export function createApiRoutes(ctx: ApiContext): Record<string, unknown> {
  const googleOAuthFlows = new GoogleOAuthFlowStore();
  const connectors = new ConnectorService(() => connectorHost(ctx.config), () => ctx.agentService.getOrchestrator().getToolRegistry());
  // Identifies this daemon boot; the workspace id identifies the data it serves.
  const generation = crypto.randomUUID();

  /**
   * POST /api/sidecars/:id/{update-prompt,update}: forward to the sidecar's
   * self-update RPC. 409 when the sidecar is offline, 422 when it does not
   * advertise the feature (older sidecars), 409 with the sidecar's reason when
   * it refuses (nothing to install, an update already running).
   */
  async function sidecarUpdateRoute(
    req: Request,
    feature: 'update_prompt' | 'update_apply',
    method: string,
    params: Record<string, unknown>,
  ): Promise<Response> {
    const parts = new URL(req.url).pathname.split('/');
    const id = parts[parts.length - 2]!;
    try {
      if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
      if (!ctx.sidecarManager.isConnected(id)) {
        return error('Sidecar is not connected', 409);
      }
      const info = ctx.sidecarManager.getSidecar(id);
      if (!info?.features?.includes(feature)) {
        return error('This sidecar cannot do that; update it manually', 422);
      }
      const result = await ctx.sidecarManager.dispatchRPC(id, method, params);
      return json({ ok: true, result });
    } catch (err) {
      // The sidecar's own refusal (nothing to install, already updating):
      // its message, without the code prefix, for the dashboard to show.
      if (err instanceof SidecarRPCError) {
        return json({ error: err.message.replace(/^[A-Z_]+: /, ''), code: err.code }, 409);
      }
      if (ctx.sidecarManager && !ctx.sidecarManager.isConnected(id)) {
        return error('Sidecar disconnected', 409);
      }
      return error(`${err}`, 500);
    }
  }

  return {
    ...createOpportunityRoutes(json),
    ...createBriefRoutes(ctx.briefCapabilities ?? createBriefCapabilities(), json, ctx.briefConversations, ctx.briefAttachments, ctx.briefWorkflowComposition, ctx.briefPreparedOpportunities, ctx.briefOpportunityActivation, ctx.briefDecisions, ctx.briefRecommendations, ctx.briefDecisionDocuments, ctx.briefGoalMeasurements, ctx.briefOutcomes, ctx.briefMemoryStream, ctx.briefMemoryUsage, ctx.briefMemoryForget, ctx.briefWorkflowRemoval, ctx.briefWorkflowContext, ctx.briefConnections, ctx.briefProfileSettings, { generation, workspaceId: ctx.workspaceId ?? generation, installMode: () => isHostedInstall(ctx.config) ? 'hosted' : 'self', dashboard: () => hostedDashboardDefault(ctx.config) }, ctx.workflowChats, ctx.briefTurnMemories),
    // --- Health ---
    '/api/health': {
      GET: () => json(ctx.healthMonitor.getHealth()),
    },

    '/api/system/external-origin': {
      GET: (req: Request) => {
        const resolved = resolveExternalOrigin(ctx.config, req);
        return json({
          public_origin: resolved.httpOrigin,
          websocket_origin: resolved.wsOrigin,
          source: resolved.source,
          proxy_detected: resolved.proxyDetected,
          google_callback: externalUrl(resolved, '/api/auth/google/callback'),
          warnings: resolved.warnings,
        });
      },
    },

    // --- Vault: Entities ---
    '/api/vault/page': { GET: (req: Request) => memoryPageResponse(req, json) },

    '/api/vault/entities': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const type = params.get('type') as EntityType | null;
        const q = params.get('q');
        const query: { type?: EntityType; nameContains?: string } = {};
        if (type) query.type = type;
        if (q) query.nameContains = q;
        return json(findEntities(query));
      },
      // Phase 6.5 — write surface for the Memory Room. Routes through
      // createEntity directly; the LLM-driven extractor pipeline keeps
      // its own internal call site for auto-extraction, this is for
      // explicit user-driven adds (UI button or voice "remember that").
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as {
            name?: string;
            type?: EntityType;
            properties?: Record<string, unknown>;
            source?: string;
          };
          if (!body.name || typeof body.name !== 'string') return error('name is required', 400);
          const badName = refuseVaultText(body.name, 'name', ENTITY_NAME_MAX_CHARS);
          if (badName) return error(badName, 400);
          // Nothing a person can see once the characters that hide text are gone.
          if (!cleanVaultText(body.name, ENTITY_NAME_MAX_CHARS).trim()) return error('name is required', 400);
          if (!body.type || !VALID_ENTITY_TYPES.has(body.type)) {
            return error(`type must be one of: ${Array.from(VALID_ENTITY_TYPES).join(', ')}`, 400);
          }
          // User-entered labels only, as for facts (#1113): an entity labelled
          // `user_profile` is read as the owner's profile entity (the newest
          // one wins), and the automatic labels are how memory tells what it
          // inferred from what it was told.
          const source = body.source ?? 'dashboard';
          if (typeof source !== 'string' || !API_FACT_SOURCES.has(source)) {
            return error(`source must be one of: ${[...API_FACT_SOURCES].join(', ')}`, 400);
          }
          const entity = createEntity(body.type, body.name, body.properties, source);
          return json(entity);
        } catch (err) { return errorFromException(err); }
      },
    },

    // The entity a name means, matched here rather than in the client (#1118):
    // the Memory room's remember_that fetched the whole entity list, every
    // property included, to compare one name. The same matcher the daemon
    // settles a held remember_that with.
    '/api/vault/entity-match': {
      GET: (req: Request) => {
        const name = getSearchParams(req).get('name') ?? '';
        if (!name.trim()) return error('name is required', 400);
        // The bound a task's text has (COMMITMENT_WHAT_MAX_CHARS); a spoken
        // or typed subject is far shorter, and the match costs its length
        // times the number of entities.
        if (name.length > 500) return error('name must be at most 500 characters', 400);
        const match = matchEntityByName(listEntityNames(), name);
        if (match && 'ambiguous' in match) return json({ entity: null, ambiguous: match.ambiguous });
        return json({ entity: match ? match.entity : null });
      },
    },

    '/api/vault/entities/:id': {
      GET: (req: Request & { params: { id: string } }) => {
        const entity = getEntity(req.params.id);
        if (!entity) return error('Entity not found', 404);
        return json(entity);
      },
    },

    '/api/vault/entities/:id/facts': {
      GET: (req: Request & { params: { id: string } }) => {
        return json(findFacts({ subject_id: req.params.id }));
      },
    },

    '/api/vault/entities/:id/relationships': {
      GET: (req: Request & { params: { id: string } }) => {
        return json(getEntityRelationships(req.params.id));
      },
    },

    // --- Vault: Facts ---
    ...createFactDecisionRoutes(json),
    '/api/vault/facts': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const query: Parameters<typeof findFacts>[0] = { includeSuperseded: params.get('include_superseded') === 'true' };
        const subjectId = params.get('subject_id');
        const predicate = params.get('predicate');
        const object = params.get('object');
        if (subjectId) query.subject_id = subjectId;
        if (predicate) query.predicate = predicate;
        if (object) query.object = object;
        // Optional paging. Without `limit` the response is every fact, as before.
        for (const key of ['limit', 'offset'] as const) {
          const raw = params.get(key);
          if (raw === null) continue;
          if (!/^[0-9]{1,9}$/.test(raw) || (key === 'limit' && (Number(raw) < 1 || Number(raw) > 1000))) return error(`${key} must be a whole number${key === 'limit' ? ' from 1 to 1000' : ''}`, 400);
          query[key] = Number(raw);
        }
        if (query.offset !== undefined && query.limit === undefined) return error('offset needs a limit', 400);
        return json(findFacts(query));
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as {
            subject_id?: string;
            predicate?: string;
            object?: string;
            confidence?: number;
            source?: string;
            scope?: string;
            valid_from?: number;
            valid_to?: number;
          };
          if (!body.subject_id || !body.predicate || !body.object) {
            return error('subject_id, predicate, and object are required', 400);
          }
          // Only user-entered labels. Automatic sources (llm_extraction,
          // goal_completion, user_profile) carry replay and Forget semantics,
          // and decision sources (user_correction, user_confirmation) are
          // written only by the confirm/correct routes (#1099).
          const source = body.source ?? 'dashboard';
          if (typeof source !== 'string' || !API_FACT_SOURCES.has(source)) {
            return error(`source must be one of: ${[...API_FACT_SOURCES].join(', ')}`, 400);
          }
          if (typeof body.predicate !== 'string' || typeof body.object !== 'string') {
            return error('predicate and object must be text', 400);
          }
          const badFact = refuseVaultText(body.predicate, 'predicate', FACT_PREDICATE_MAX_CHARS)
            ?? refuseVaultText(body.object, 'object', FACT_TEXT_LIMIT, true);
          if (badFact) return error(badFact, 400);
          const subject = getEntity(body.subject_id);
          if (!subject) return error(`Unknown subject_id: ${body.subject_id}`, 404);
          const fact = createFact(body.subject_id, body.predicate, body.object, {
            confidence: body.confidence,
            source,
            scope: body.scope, validFrom: body.valid_from, validTo: body.valid_to,
          });
          return json(fact);
        } catch (err) { return err instanceof FactInputError ? error(err.message, err.status) : errorFromException(err); }
      },
    },

    // --- Vault: Relationships ---
    '/api/vault/relationships': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const query: { from_id?: string; to_id?: string; type?: string } = {};
        const fromId = params.get('from_id');
        const toId = params.get('to_id');
        const type = params.get('type');
        if (fromId) query.from_id = fromId;
        if (toId) query.to_id = toId;
        if (type) query.type = type;
        return json(findRelationships(query));
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as {
            from_id?: string;
            to_id?: string;
            type?: string;
            properties?: Record<string, unknown>;
          };
          if (!body.from_id || !body.to_id || !body.type) {
            return error('from_id, to_id, and type are required', 400);
          }
          if (typeof body.type !== 'string') return error('type must be text', 400);
          const badType = refuseVaultText(body.type, 'type', RELATIONSHIP_TYPE_MAX_CHARS);
          if (badType) return error(badType, 400);
          const from = getEntity(body.from_id);
          const to = getEntity(body.to_id);
          if (!from) return error(`Unknown from_id: ${body.from_id}`, 404);
          if (!to) return error(`Unknown to_id: ${body.to_id}`, 404);
          const rel = createRelationship(body.from_id, body.to_id, body.type, body.properties);
          return json(rel);
        } catch (err) { return errorFromException(err); }
      },
    },

    // --- Vault: Unified Search ---
    '/api/vault/search': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const q = params.get('q')?.trim() || '';
        const type = params.get('type') as EntityType | null;
        const limit = intParam(params, 'limit', 50, 1, 200);

        const db = getDb();
        const entityIds = new Set<string>();

        if (q) {
          // 1. Search entities by name
          const nameMatches = searchEntitiesByName(q);
          for (const e of nameMatches) entityIds.add(e.id);

          // 2. Search facts by predicate or object
          const safeQ = escapeLike(q);
          const factRows = db.prepare(
            "SELECT DISTINCT subject_id FROM facts WHERE predicate LIKE ? ESCAPE '\\' OR object LIKE ? ESCAPE '\\' LIMIT 200"
          ).all(`%${safeQ}%`, `%${safeQ}%`) as { subject_id: string }[];
          for (const r of factRows) entityIds.add(r.subject_id);

          // 3. Search relationships by type
          const relRows = db.prepare(
            "SELECT from_id, to_id FROM relationships WHERE type LIKE ? ESCAPE '\\' LIMIT 200"
          ).all(`%${safeQ}%`) as { from_id: string; to_id: string }[];
          for (const r of relRows) {
            entityIds.add(r.from_id);
            entityIds.add(r.to_id);
          }
        } else {
          // No query — return all entities
          const allEntities = findEntities(type ? { type } : {});
          for (const e of allEntities) entityIds.add(e.id);
        }

        // Filter by type if specified
        const results: Array<{
          entity: ReturnType<typeof getEntity>;
          facts: ReturnType<typeof findFacts>;
          relationships: Array<{ type: string; target: string; direction: 'from' | 'to' }>;
        }> = [];

        for (const id of entityIds) {
          if (results.length >= limit) break;
          const entity = getEntity(id);
          if (!entity) continue;
          if (type && entity.type !== type) continue;

          const facts = findFacts({ subject_id: id });
          const rels = getEntityRelationships(id);
          const relationships = rels.map(r => ({
            type: r.type,
            target: r.from_id === id ? r.to_entity.name : r.from_entity.name,
            direction: (r.from_id === id ? 'from' : 'to') as 'from' | 'to',
          }));

          results.push({ entity, facts, relationships });
        }

        // Sort by updated_at desc
        results.sort((a, b) => (b.entity!.updated_at) - (a.entity!.updated_at));

        return json(results);
      },
    },

    // --- Vault: Commitments ---
    '/api/vault/commitments': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const status = params.get('status') as CommitmentStatus | null;
        const priority = params.get('priority') as CommitmentPriority | null;
        const assignedTo = params.get('assigned_to');
        const overdue = params.get('overdue');
        const upcoming = params.get('upcoming');

        if (upcoming) {
          return json(getUpcoming(intParam(params, 'upcoming', 10, 1, 100)));
        }

        const query: {
          status?: CommitmentStatus;
          priority?: CommitmentPriority;
          assigned_to?: string;
          overdue?: boolean;
        } = {};
        if (status) query.status = status;
        if (priority) query.priority = priority;
        if (assignedTo) query.assigned_to = assignedTo;
        if (overdue === 'true') query.overdue = true;
        return json(findCommitments(query));
      },
      // The PATCH's rules, which this never had (#1036): one-line text where
      // the commitments tool lists it one task per line, bounded fields and a
      // bounded body, and nothing it does not write.
      POST: async (req: Request) => {
        const read = await readBoundedJson(req, COMMITMENT_CREATE_MAX_BODY_BYTES);
        if (!read.ok) return error(read.error, read.status);
        const parsed = validateCommitmentCreate(read.body);
        if (!parsed.ok) return error(parsed.error);
        const { what, ...opts } = parsed.create;
        let commitment: ReturnType<typeof createCommitment>;
        try {
          commitment = createCommitment(what, opts);
        } catch (err) {
          // Not the request's fault: it used to be reported as a bad body.
          console.error('[api] task create failed:', err);
          return error('Could not create the task', 500);
        }
        ctx.wsService?.broadcastTaskUpdate(commitment, 'created');
        return json(commitment, 201);
      },
    },

    '/api/vault/commitments/reorder': {
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as { items: { id: string; sort_order: number }[] };
          if (!body.items || !Array.isArray(body.items)) return error('Missing "items" array');
          reorderCommitments(body.items);
          return json({ ok: true });
        } catch (err) {
          return error('Invalid request body');
        }
      },
    },

    '/api/vault/commitments/:id': {
      GET: (req: Request & { params: { id: string } }) => {
        const commitment = getCommitment(req.params.id);
        if (!commitment) return error('Commitment not found', 404);
        return json(commitment);
      },
      // Status, priority or assigned_to, alone or together, and nothing else
      // (#1020): the Tasks room sends priority and assigned_to on their own.
      PATCH: async (req: Request & { params: { id: string } }) => {
        // Read no further than a valid patch can be (#1115).
        const read = await readBoundedJson(req, COMMITMENT_PATCH_MAX_BODY_BYTES);
        if (!read.ok) return error(read.error, read.status);
        const parsed = validateCommitmentPatch(read.body);
        if (!parsed.ok) return error(parsed.error);
        let updated: ReturnType<typeof patchCommitment>;
        try {
          updated = patchCommitment(req.params.id, parsed.patch);
        } catch (err) {
          // Not the request's fault, and not for the caller to read: an
          // uncaught throw here answers with Bun's error page and its stack.
          console.error('[api] task update failed:', err);
          return error('Could not update the task', 500);
        }
        if (!updated) return error('Commitment not found', 404);
        ctx.wsService?.broadcastTaskUpdate(updated, 'updated');
        return json(updated);
      },
    },

    // --- Vault: Conversations ---
    '/api/vault/conversations': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const channel = params.get('channel');
        const limit = intParam(params, 'limit', 20, 1, 100);

        const db = getDb();
        let rows;
        if (channel && channel !== 'all') {
          rows = db.prepare(
            'SELECT * FROM conversations WHERE channel = ? AND (workspace_id IS NULL OR workspace_id = ?) ORDER BY last_message_at DESC, id DESC LIMIT ?'
          ).all(channel, defaultConversationWorkspace(db), limit);
        } else {
          rows = db.prepare(
            'SELECT * FROM conversations WHERE workspace_id IS NULL OR workspace_id = ? ORDER BY last_message_at DESC, id DESC LIMIT ?'
          ).all(defaultConversationWorkspace(db), limit);
        }
        return json(rows);
      },
    },

    '/api/vault/conversations/active': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const channel = params.get('channel') ?? 'websocket';

        if (channel === 'all') {
          // Return the most recent conversation per channel: the channel's
          // own (#1123, getRecentConversation), so for telegram and discord,
          // whose conversations each belong to a sender since #884, usually
          // none. Sender threads are listed by /api/vault/conversations.
          const channels = ['websocket', 'telegram', 'discord'];
          const results: Record<string, unknown> = {};
          for (const ch of channels) {
            const result = getRecentConversation(ch);
            if (result) results[ch] = result;
          }
          return json(results);
        }

        const result = getRecentConversation(channel);
        if (!result) return json({ conversation: null, messages: [] });
        return json(result);
      },
    },

    '/api/vault/conversations/:id/messages': {
      GET: (req: Request & { params: { id: string } }) => {
        const db = getDb();
        const owned = db.query('SELECT id FROM conversations WHERE id = ? AND (workspace_id IS NULL OR workspace_id = ?)')
          .get(req.params.id, defaultConversationWorkspace(db));
        if (!owned) return error('Conversation not found', 404);
        const params = getSearchParams(req);
        const limit = intParam(params, 'limit', 100, 1, 1000);
        const messages = getMessages(req.params.id, { limit });
        return json(messages);
      },
    },

    // --- Vault: Observations ---
    '/api/vault/observations': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const type = params.get('type') as ObservationType | undefined;
        const limit = intParam(params, 'limit', 50, 1, 1000);
        const summarized = params.get('summarized') === 'true';
        const obs = getRecentObservations(type, limit);
        if (!summarized) return json(obs);
        // Phase 5B: when ?summarized=true, project each row into the
        // stable {title, summary, type, created_at} shape the dashboard
        // can render uniformly across all observation types.
        return json(obs.map((o) => ({ ...summarizeObservation(o), data: o.data })));
      },
    },

    // --- Calendar (unified view of scheduled commitments + content) ---
    '/api/calendar': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const rangeStart = intParam(params, 'range_start', 0, 0, Number.MAX_SAFE_INTEGER);
        const rangeEnd = intParam(params, 'range_end', 0, 0, Number.MAX_SAFE_INTEGER);

        if (!rangeStart || !rangeEnd) {
          return error('Missing range_start and/or range_end (Unix ms timestamps)');
        }

        const db = getDb();
        const events: Array<{
          id: string;
          type: 'commitment' | 'content';
          title: string;
          timestamp: number;
          status: string;
          priority?: string;
          content_type?: string;
          stage?: string;
          assigned_to?: string;
          has_due_date?: boolean;
        }> = [];

        // Commitments with when_due in range
        const dueRows = db.prepare(
          'SELECT * FROM commitments WHERE when_due IS NOT NULL AND when_due >= ? AND when_due < ?'
        ).all(rangeStart, rangeEnd) as any[];

        for (const row of dueRows) {
          events.push({
            id: row.id,
            type: 'commitment',
            title: row.what,
            timestamp: row.when_due,
            status: row.status,
            priority: row.priority,
            assigned_to: row.assigned_to ?? undefined,
            has_due_date: true,
          });
        }

        // Commitments WITHOUT due date — show on created_at date (pending/active only)
        const noDueRows = db.prepare(
          "SELECT * FROM commitments WHERE when_due IS NULL AND status IN ('pending', 'active') AND created_at >= ? AND created_at < ?"
        ).all(rangeStart, rangeEnd) as any[];

        for (const row of noDueRows) {
          events.push({
            id: row.id,
            type: 'commitment',
            title: row.what,
            timestamp: row.created_at,
            status: row.status,
            priority: row.priority,
            assigned_to: row.assigned_to ?? undefined,
            has_due_date: false,
          });
        }

        // Content items with scheduled_at in range
        const contentRows = db.prepare(
          'SELECT * FROM content_items WHERE scheduled_at IS NOT NULL AND scheduled_at >= ? AND scheduled_at < ?'
        ).all(rangeStart, rangeEnd) as any[];

        for (const row of contentRows) {
          events.push({
            id: row.id,
            type: 'content',
            title: row.title,
            timestamp: row.scheduled_at,
            status: row.stage,
            content_type: row.content_type,
            stage: row.stage,
          });
        }

        // Sort by timestamp
        events.sort((a, b) => a.timestamp - b.timestamp);

        return json(events);
      },
    },

    // --- Agents ---
    '/api/agents': {
      GET: () => {
        return json(buildAgentSnapshots(ctx).agents);
      },
      POST: async (req: Request) => {
        try {
          const taskManager = ctx.agentService.getTaskManager();
          if (!taskManager) return error('Persistent agents are not available.', 503);

          const body = await readJson(req) as { specialist?: string; task?: string; context?: string };
          const deps = {
            orchestrator: ctx.agentService.getOrchestrator(),
            llmManager: ctx.agentService.getLLMManager(),
            specialists: ctx.agentService.getSpecialists(),
            taskManager,
            // Dashboard-spawned tasks used to run with NO progress callback:
            // nothing streamed to the live ticker, nothing persisted to the
            // activity timeline, and the user never learned the task had
            // finished (let alone what it produced). Mirror the wiring the
            // PA's manage_agents tool gets at boot.
            onProgress: (event: { type: 'text' | 'tool_call' | 'done'; agentName: string; agentId: string; data: unknown }) => {
              ctx.wsService?.broadcastSubAgentProgress(event);
            },
            // The completion notification hangs off onTaskComplete, NOT the
            // 'done' progress event: 'done' only fires on the success path
            // inside runSubAgent, so a failed task would never notify at
            // all -- and it carries no success flag to word the message by.
            onTaskComplete: (task: AsyncTask) => {
              const ok = task.result?.success ?? false;
              if (task.status === 'cancelled') {
                ctx.wsService?.broadcastNotification(`**${task.agentName}'s task was stopped.**`, 'normal');
                return;
              }
              ctx.wsService?.broadcastNotification(
                ok
                  ? `**${task.agentName} finished its task.** Open the Agents room to read the result.`
                  : `**${task.agentName} could not complete its task.** Open the Agents room for details.`,
                'normal',
              );
            },
          };

          // Gated at the spawn sink like every other path (#932): a spawn
          // that needs approval raises a card for this whole request (agent
          // AND task) and answers 202 with the request, not a spawned agent.
          const { spawned, assignment } = await startPersistentAgent(deps, {
            specialist: body.specialist ?? '',
            task: body.task,
            context: body.context,
          });

          const latestTask = taskManager.getAgentTask(spawned.agent.id);
          return json({
            ...spawned.agent.toJSON(),
            busy: taskManager.isAgentBusy(spawned.agent.id),
            latest_task: latestTask ? taskToJSON(latestTask) : null,
            spawned: spawned.summary,
            assignment,
          }, 201);
        } catch (err) {
          if (err instanceof AgentLifecycleRefusal) return lifecycleRefusalResponse(err);
          if (err instanceof TaskHaltedError) return error(err.message, 409);
          return errorFromException(err);
        }
      },
    },

    '/api/agents/specialists': {
      GET: () => {
        const specialists = Array.from(ctx.agentService.getSpecialists().values()).map((role) => ({
          id: role.id,
          name: role.name,
          description: role.description,
          authority_level: role.authority_level,
          tools: role.tools,
        }));
        return json({ specialists });
      },
    },

    // Bun.serve matches literal paths (e.g. /api/agents/specialists) before patterns, so order is irrelevant.
    '/api/agents/:id': {
      DELETE: (req: Request & { params: { id: string } }) => {
        try {
          const taskManager = ctx.agentService.getTaskManager();
          if (!taskManager) return error('Persistent agents are not available.', 503);
          const deps = {
            orchestrator: ctx.agentService.getOrchestrator(),
            llmManager: ctx.agentService.getLLMManager(),
            specialists: ctx.agentService.getSpecialists(),
            taskManager,
          };
          // Gated at the stop sink (#963): 202 with the card when stopping
          // needs approval, and the agent keeps running until it is approved.
          return json(terminatePersistentAgent(deps, req.params.id));
        } catch (err) {
          if (err instanceof AgentLifecycleRefusal) return lifecycleRefusalResponse(err);
          return errorFromException(err);
        }
      },
    },

    // Phase 6.3 — per-agent activity history. Persisted snapshot of
    // sub-agent events so the Agents Room shows a meaningful timeline on
    // dashboard load (not just whatever streamed since the WS opened).
    '/api/agents/:id/activity': {
      GET: (req: Request & { params: { id: string } }) => {
        try {
          const url = new URL(req.url);
          const limit = intParam(url.searchParams, 'limit', 50, 1, 500);
          const offset = intParam(url.searchParams, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
          const events = listAgentActivity(req.params.id, { limit, offset });
          const total = countAgentActivity(req.params.id);
          return json({ events, total });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    // Notifications a workflow sent to the dashboard, unread ones first-class so
    // one sent while no dashboard was open is there on the next visit.
    '/api/dashboard-notifications': {
      GET: () => {
        try {
          return json({ notifications: listUnreadDashboardNotifications() });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    '/api/dashboard-notifications/:id/read': {
      POST: (req: Request & { params: { id: string } }) => {
        try {
          return markDashboardNotificationRead(req.params.id) ? json({ ok: true }) : error('Notification not found', 404);
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    '/api/agents/tree': {
      GET: () => {
        const orchestrator = ctx.agentService.getOrchestrator();
        const all = orchestrator.getAllAgents().map((a) => a.toJSON());
        // Build tree structure
        const primary = all.find((a) => !a.parent_id);
        const children = all.filter((a) => a.parent_id);
        return json({
          primary: primary ?? null,
          children,
        });
      },
    },

    '/api/agents/tasks': {
      GET: () => {
        const tm = ctx.agentService.getTaskManager();
        if (!tm) {
          return json({
            active_agents: 0,
            agents: [],
            tasks_total: 0,
            tasks_running: 0,
            tasks: [],
          });
        }
        return json(listPersistentAgents({
          orchestrator: ctx.agentService.getOrchestrator(),
          llmManager: ctx.agentService.getLLMManager(),
          specialists: ctx.agentService.getSpecialists(),
          taskManager: tm,
        }));
      },
    },

    // Full detail for a single async task. Returns the response whole (the
    // agents room fetches it on expand when `response_truncated` is set) and
    // also flattens the fields the sub-pebble's "open full" panel
    // (taskResult room) renders directly.
    '/api/agents/tasks/:id': {
      GET: (req: Request & { params: { id: string } }) => {
        const tm = ctx.agentService.getTaskManager();
        if (!tm) return error('Persistent agents are not available.', 503);
        const task = tm.getTask(req.params.id);
        if (!task) return error(`Task "${req.params.id}" not found.`, 404);
        const elapsedS = Math.round(((task.completedAt ?? Date.now()) - task.startedAt) / 1000);
        return json({
          ...taskToJSON(task, { full: true }),
          agent_id: task.agentId,
          agent_name: task.agentName,
          specialist_id: task.specialistId,
          // Flat fields consumed by the taskResult room panel.
          specialist: task.specialistId,
          elapsed_seconds: elapsedS,
          response: task.result?.response ?? '',
          summary: task.summary,
          tools_used: task.result?.toolsUsed ?? [],
          tokens_used: task.result?.tokensUsed ?? null,
        });
      },
    },

    // Pebble long-answer panel — when a JARVIS response overflows the
    // speaking bubble, the daemon registers it in the answer store and
    // the sidecar shows an "open full ↗" button. Click spawns a panel
    // at `#/_answer_<id>` which fetches from this endpoint.
    '/api/pebble/answers/:id': {
      GET: async (req: Request) => {
        const { pebbleAnswerStore } = await import('./answer-store.ts');
        const url = new URL(req.url);
        const id = decodeURIComponent(url.pathname.split('/').pop() ?? '');
        if (!id) return error('Missing answer id', 400);
        const record = pebbleAnswerStore.get(id);
        if (!record) return error(`Answer ${id} not found`, 404);
        return json(record);
      },
    },

    // --- Personality ---
    '/api/personality': {
      GET: () => json(getPersonality()),
    },

    // --- User Profile Wizard ---
    '/api/user-profile': {
      GET: () => {
        let response: Response;
        try {
          const { profile, revision } = readEditableProfile();
          response = json({ revision, questions: USER_PROFILE_QUESTIONS, profile,
            answered_count: countAnsweredUserProfileQuestions(profile),
            total_questions: USER_PROFILE_QUESTIONS.length, has_profile: hasUserProfile(profile) });
        } catch { response = error('Profile unavailable.', 503); }
        response.headers.set('Cache-Control', 'no-store');
        return response;
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as { answers?: Record<string, unknown>; revision?: unknown };
          if (process.env.JARVIS_BRIEF_PROFILE_SETTINGS === '1' && body.revision === undefined) {
            return error('Reload the profile before saving.', 428);
          }
          const answers = body.answers ?? {};
          // The Settings form resends every answer; an empty form with a current revision is a no-op, not a malformed patch.
          const emptyForm = body.revision !== undefined && typeof answers === 'object' && !Array.isArray(answers) && Object.keys(answers).length === 0;
          if (emptyForm && readEditableProfile().revision !== body.revision) throw new ProfileEditError('revision_conflict', 409);
          const profile = body.revision === undefined ? saveUserProfile(answers)
            : emptyForm ? getUserProfile() : patchUserProfile(body.revision, answers).profile;
          return json({
            ok: true,
            profile,
            revision: readEditableProfile().revision,
            questions: USER_PROFILE_QUESTIONS,
            has_profile: hasUserProfile(profile),
            answered_count: countAnsweredUserProfileQuestions(profile),
            total_questions: USER_PROFILE_QUESTIONS.length,
            message: 'User profile saved.',
          });
        } catch (err) {
          if (err instanceof ProfileEditError) return error(err.code === 'revision_conflict' ? 'Profile changed. Reload before saving; your draft has been kept.'
            : err.code === 'invalid_patch' ? 'Profile answers are invalid or too long.' : 'Profile unavailable.', err.status);
          return error('Failed to save user profile.');
        }
      },
    },

    '/api/user-profile/clear': {
      POST: () => {
        forgetUserProfile();
        const { profile, revision } = readEditableProfile();
        return json({ ok: true, message: 'User profile cleared.', profile, revision,
          questions: USER_PROFILE_QUESTIONS, answered_count: 0,
          total_questions: USER_PROFILE_QUESTIONS.length, has_profile: false });
      },
    },

    // ── Onboarding ──────────────────────────────────────────────────
    // Status + reset endpoints powering the v2 onboarding gate. Reset is
    // intentionally available on
    // demand (not behind a build flag) so users can replay the tour
    // after a Jarvis update or when swapping LLM providers.

    ...(ctx.onboardingNext ? createOnboardingRoutes(ctx.onboardingNext) : {}),

    '/api/onboarding/status': {
      GET: async () => {
        try {
          // ctx.config is the live, DB-merged config; loadConfig() would
          // return defaults here since onboarding is a user-owned section
          // that the file no longer carries.
          const o = ctx.config.onboarding;
          // `getUserProfile` and `hasUserProfile` are already imported
          // at the top of the file. Use `hasUserProfile()` so the
          // check counts wizard answers AND Phase B interview facts —
          // otherwise a user who completed the conversational
          // interview (but never used the wizard) gets reported as
          // "not yet onboarded" and the gate loops them back into
          // the interview.
          const profile = getUserProfile();
          const profileCompleted =
            !!o?.setup_skipped_profile || hasUserProfile(profile);
          return json({
            setup_completed: o?.setup_completed_at != null,
            setup_completed_at: o?.setup_completed_at ?? null,
            setup_skipped_profile: !!o?.setup_skipped_profile,
            profile_completed: profileCompleted,
            tutorial_completed: o?.tutorial_completed_at != null,
            tutorial_completed_at: o?.tutorial_completed_at ?? null,
            tutorial_dismissed: o?.tutorial_dismissed_at != null,
            tutorial_progress_step: o?.tutorial_progress_step ?? null,
            last_reset_at: o?.last_reset_at ?? null,
            // Boot timestamp + post-setup readiness let the dashboard
            // detect whether the background services (bgAgent, commitment
            // executor, awareness) are actually running. With in-process
            // construction at `/api/onboarding/setup`, no restart is
            // needed in the normal flow; the banner only shows if that
            // construction step failed.
            daemon_started_at: ctx.daemonStartedAt,
            post_setup_services_ready: ctx.isPostSetupServicesReady?.() ?? false,
          });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    '/api/onboarding/reset': {
      POST: async (req: Request) => {
        try {
          // A reset clears data, so it needs a JSON object (the dashboard
          // always sends `{ scope }`). Only a left-out scope means "all"; an
          // empty body, `null` or any other value is refused, never read as
          // the widest default.
          const body = (await readJson(req)) as { scope?: unknown };
          const scope = body.scope === undefined ? 'all' : body.scope;
          if (typeof scope !== 'string' || !['all', 'setup', 'profile', 'tutorial'].includes(scope)) {
            return error('Invalid scope. Use all, setup, profile or tutorial.', 400);
          }

          const { saveUserSection } = await import('./user-settings.ts');
          const fresh = ctx.config;
          const o = fresh.onboarding ?? {
            setup_completed_at: null,
            tutorial_completed_at: null,
          };

          const cleared: string[] = [];
          if (scope === 'all' || scope === 'setup') {
            o.setup_completed_at = null;
            cleared.push('setup');
          }
          if (scope === 'all' || scope === 'profile') {
            o.setup_skipped_profile = false;
            forgetUserProfile();
            cleared.push('profile');
          }
          if (scope === 'all' || scope === 'tutorial') {
            o.tutorial_completed_at = null;
            o.tutorial_dismissed_at = null;
            o.tutorial_progress_step = undefined;
            cleared.push('tutorial');
          }
          o.last_reset_at = Date.now();
          fresh.onboarding = o;
          saveUserSection('onboarding', fresh.onboarding);

          // Mirror to in-memory config so the next /status read is
          // immediately consistent (don't wait for daemon restart).
          ctx.config.onboarding = o;

          // localStorage keys the client should also clear after this
          // call. Returned in the response so the UI handler doesn't
          // have to know about cache layers it didn't write.
          const clientCacheKeys = ['jarvis:notif-read', 'jarvis:palette-recent'];
          if (scope === 'all') {
            clientCacheKeys.push('jarvis:v2:workspaces-ui');
            clientCacheKeys.push('jarvis:room-layout');
          }

          return json({
            ok: true,
            scope,
            cleared,
            client_cache_keys: clientCacheKeys,
            message: `Onboarding reset (${cleared.join(', ')}).`,
          });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    /**
     * Skip the ENTIRE onboarding flow from the first setup screen. No LLM
     * is configured, so the daemon stays chat-less until the user wires a
     * provider up in Settings → LLM — but the dashboard becomes reachable
     * immediately. Marks setup complete, opts out of the profile
     * interview, and dismisses the tutorial in one write. Existing
     * timestamps are preserved so a skip after a partial run never
     * regresses state.
     */
    '/api/onboarding/skip': {
      POST: async () => {
        try {
          const { saveUserSection } = await import('./user-settings.ts');
          const fresh = ctx.config;
          const now = Date.now();
          fresh.onboarding = {
            ...fresh.onboarding,
            setup_completed_at: fresh.onboarding?.setup_completed_at ?? now,
            tutorial_completed_at: fresh.onboarding?.tutorial_completed_at ?? null,
            tutorial_dismissed_at: fresh.onboarding?.tutorial_dismissed_at ?? now,
            setup_skipped_profile: true,
          };
          saveUserSection('onboarding', fresh.onboarding);
          ctx.config.onboarding = fresh.onboarding;

          // Best-effort service start so the "Restart Jarvis" banner
          // doesn't nag after a skip. Failure is non-fatal — services
          // that need an LLM just stay idle until one is configured.
          let postSetupStarted = false;
          if (ctx.startPostSetupServices) {
            try {
              await ctx.startPostSetupServices();
              postSetupStarted = true;
            } catch (err) {
              console.warn(
                '[Onboarding] Post-setup services skipped after onboarding skip:',
                err instanceof Error ? err.message : err,
              );
            }
          }

          return json({
            ok: true,
            setup_completed_at: fresh.onboarding.setup_completed_at,
            post_setup_services_started: postSetupStarted,
            message: 'Onboarding skipped. Configure an LLM in Settings to start chatting.',
          });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    /**
     * Phase B — user skipped the conversational profile interview.
     * Sets `setup_skipped_profile: true` so the gate stops re-rendering
     * Phase B. Profile remains empty; user can fill it later via the
     * Settings → Profile wizard or by saying "redo the profile interview".
     */
    '/api/onboarding/profile/skip': {
      POST: async () => {
        try {
          const { saveUserSection } = await import('./user-settings.ts');
          const fresh = ctx.config;
          fresh.onboarding = {
            setup_completed_at: fresh.onboarding?.setup_completed_at ?? null,
            tutorial_completed_at: fresh.onboarding?.tutorial_completed_at ?? null,
            ...fresh.onboarding,
            setup_skipped_profile: true,
          };
          saveUserSection('onboarding', fresh.onboarding);
          ctx.config.onboarding = fresh.onboarding;
          return json({ ok: true, setup_skipped_profile: true });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    // ── Phase C — tutorial completion endpoints ─────────────────────
    // Three small endpoints powering the spotlight walkthrough's
    // persistence: complete (user finished), dismiss (user skipped),
    // progress (resume-from-step support). All three write through
    // the same mutate-then-saveUserSection pattern as the rest
    // of the onboarding routes; the existing reset endpoint with
    // `scope: "tutorial"` already clears all three fields.

    '/api/onboarding/tutorial/complete': {
      POST: async () => {
        try {
          const { saveUserSection } = await import('./user-settings.ts');
          const fresh = ctx.config;
          const now = Date.now();
          fresh.onboarding = {
            setup_completed_at: fresh.onboarding?.setup_completed_at ?? null,
            ...fresh.onboarding,
            tutorial_completed_at: now,
            tutorial_progress_step: undefined,
          };
          saveUserSection('onboarding', fresh.onboarding);
          ctx.config.onboarding = fresh.onboarding;
          return json({ ok: true, tutorial_completed_at: now });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    '/api/onboarding/tutorial/dismiss': {
      POST: async () => {
        try {
          const { saveUserSection } = await import('./user-settings.ts');
          const fresh = ctx.config;
          const now = Date.now();
          fresh.onboarding = {
            setup_completed_at: fresh.onboarding?.setup_completed_at ?? null,
            tutorial_completed_at: fresh.onboarding?.tutorial_completed_at ?? null,
            ...fresh.onboarding,
            tutorial_dismissed_at: now,
          };
          saveUserSection('onboarding', fresh.onboarding);
          ctx.config.onboarding = fresh.onboarding;
          return json({ ok: true, tutorial_dismissed_at: now });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    '/api/onboarding/tutorial/progress': {
      POST: async (req: Request) => {
        try {
          const body = (await readJson(req)) as { stepId?: string };
          const stepId = typeof body.stepId === 'string' ? body.stepId.trim() : '';
          if (!stepId) return error('Missing stepId.', 400);
          const { saveUserSection } = await import('./user-settings.ts');
          const fresh = ctx.config;
          fresh.onboarding = {
            setup_completed_at: fresh.onboarding?.setup_completed_at ?? null,
            tutorial_completed_at: fresh.onboarding?.tutorial_completed_at ?? null,
            ...fresh.onboarding,
            tutorial_progress_step: stepId,
          };
          saveUserSection('onboarding', fresh.onboarding);
          ctx.config.onboarding = fresh.onboarding;
          return json({ ok: true, tutorial_progress_step: stepId });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    /**
     * Atomic Phase A setup endpoint. Saves LLM + STT + TTS config + flips
     * the `onboarding.setup_completed_at` flag in one shot, then hot-
     * reloads the LLM providers and TTS provider so the next chat
     * message goes through real services without a daemon restart.
     *
     * Body shape:
     *   {
     *     llm: {
     *       primary: "anthropic" | "openai" | ... ,
     *       <provider>: { api_key?: string, model?: string, base_url?: string }
     *     },
     *     stt: {
     *       provider: "openai" | "groq" | "local" | "sarvam",
     *       openai?:  { api_key?: string, model?: string },
     *       groq?:    { api_key?: string, model?: string },
     *       sarvam?:  { api_key?: string, model?: string, language?: string },
     *       local?:   { endpoint: string, model?: string,
     *                   server_type?: "whisper_cpp" | "openai_compatible" },
     *     },
     *     tts: {
     *       enabled: boolean,
     *       provider?: "edge" | "elevenlabs" | "sarvam",
     *       voice?: string,
     *       rate?: string,
     *       elevenlabs?: { api_key?: string, voice_id?: string, model?: string },
     *     }
     *   }
     *
     * Each field is optional; missing means "use current/default". The TTS
     * block is required to be present (even if just `{enabled:false}`) so
     * the user explicitly chose during the setup screen; STT is fully
     * optional (omit when the user picks "skip"). Sub-blocks are merged
     * via the shared mergeSTTConfig/mergeTTSConfig helpers so existing
     * api_keys are preserved when the patch omits them.
     */
    '/api/onboarding/setup': {
      POST: async (req: Request) => {
        try {
          const body = (await readJson(req)) as {
            llm?: Record<string, unknown>;
            stt?: Record<string, unknown>;
            tts?: Record<string, unknown>;
          };

          // 0. Hosted installs answer LLM/STT/TTS from the platform, so the
          //    wizard hides those steps and sends no provider config. Enforce
          //    that HERE rather than trusting the client: a stale cached
          //    bundle, a replayed request, or curl would otherwise pin the
          //    account off its own plan — writing llm.default (which makes
          //    effectiveLlmForBinding bail out and disables all four uj-*
          //    tiers) or tts.provider (which marks the user as having chosen,
          //    so the included voice never applies again).
          //
          //    `mode` is the one LLM field a hosted install may set: it
          //    records the architecture choice without naming a provider or a
          //    model, and without it the settings tab misreports multi-tier
          //    as single. Everything else is dropped.
          //    `tts.enabled` is likewise kept: whether the assistant SPEAKS is
          //    not a provider choice, and dropping it would leave a hosted
          //    install mute (DEFAULT_CONFIG has it false) while the wizard
          //    promises the plan includes voice. The provider field is still
          //    stripped, so the row stays silent and the included uj voice
          //    applies.
          // Whatever the guard strips is REPORTED back (`dropped`): a wizard
          // that raced the hosted probe may have collected provider config
          // the guard is about to discard — answering plain ok would let it
          // print "✓ brain · Anthropic" for credentials that were never
          // saved (review pr7#4).
          const dropped: string[] = [];
          if (hasUsejarvisAi(ctx.config)) {
            const llmBody = body.llm as { mode?: unknown; providers?: unknown; default?: unknown } | undefined;
            const mode = llmBody?.mode;
            if (llmBody && (llmBody.providers !== undefined || llmBody.default !== undefined)) dropped.push('llm');
            body.llm = mode === 'single' || mode === 'multi-tier' ? { mode } : undefined;
            if (body.stt !== undefined) dropped.push('stt');
            body.stt = undefined;
            const ttsBody = body.tts as { enabled?: unknown; provider?: unknown } | undefined;
            if (ttsBody && Object.keys(ttsBody).some((k) => k !== 'enabled')) dropped.push('tts');
            const enabled = ttsBody?.enabled;
            body.tts = typeof enabled === 'boolean' ? { enabled } : undefined;
          }

          // 1. LLM settings — same path as /api/config/llm POST.
          if (body.llm && Object.keys(body.llm).length > 0) {
            const { saveLLMSettings, hotReloadLLMProviders } = await import('./llm-settings.ts');
            saveLLMSettings(ctx.config, body.llm as any);
            hotReloadLLMProviders(ctx.config, ctx.agentService.getLLMManager());
            ctx.agentService.syncConversationTier();
          }

          // 2. STT + TTS + the setup-completed flag in ONE config write.
          //    These used to be three sequential load→save round-trips; a
          //    daemon kill (or crash) between them persisted setup HALF-done
          //    — TTS saved but the completion flag lost — and the user was
          //    funneled back into onboarding on the next boot.
          const { saveUserSection, persistUserPatch } = await import('./user-settings.ts');
          const { mergeSTTConfig, mergeTTSConfig } = await import('./config-merge.ts');
          // Everything is merged into LOCALS and published to ctx.config only
          // after all three saves succeeded. saveUserSection throws when the
          // keychain refuses a key, and a half-published config would leave the
          // running daemon reporting setup as complete (GET /api/onboarding/
          // status reads ctx.config) with no key stored.
          const stt = body.stt ? mergeSTTConfig(ctx.config.stt, body.stt) : undefined;
          const tts = body.tts ? mergeTTSConfig(ctx.config.tts, body.tts) : undefined;
          const now = Date.now();
          const onboarding = {
            setup_completed_at: now,
            tutorial_completed_at: ctx.config.onboarding?.tutorial_completed_at ?? null,
            setup_skipped_profile: ctx.config.onboarding?.setup_skipped_profile,
            tutorial_dismissed_at: ctx.config.onboarding?.tutorial_dismissed_at,
            tutorial_progress_step: ctx.config.onboarding?.tutorial_progress_step,
            last_reset_at: ctx.config.onboarding?.last_reset_at,
          };
          // Credential-bearing sections first, the completion flag LAST: a
          // keychain failure throws out of here, and the flag not being written
          // is what we want — setup did not succeed, so the wizard must run
          // again rather than leave the user with a "done" marker and no key.
          //
          // Persist the wizard's PATCHES over the stored rows (not the merged
          // sections): a declined voice step ({enabled:false} with no
          // provider) must not stamp the DEFAULT provider into the row, or
          // every onboarded hosted install would read as "explicitly chose
          // Edge" and never get the included Usejarvis AI default.
          if (body.stt) persistUserPatch('stt', body.stt);
          if (body.tts) persistUserPatch('tts', body.tts);
          saveUserSection('onboarding', onboarding);
          if (stt) ctx.config.stt = stt;
          if (tts) ctx.config.tts = tts;
          ctx.config.onboarding = onboarding;

          // 4. Bring the LLM-dependent services (bgAgent, commitment
          //    executor, awareness) online in-process. Without this the
          //    user would have to restart the daemon — fatal UX on
          //    Docker / VPS. Failure here is non-fatal: chat still works
          //    via the hot-reloaded LLM, just without background features
          //    until the next daemon restart.
          let postSetupStarted = false;
          if (ctx.startPostSetupServices) {
            try {
              await ctx.startPostSetupServices();
              postSetupStarted = true;
            } catch (err) {
              console.error(
                '[Onboarding] Failed to start post-setup services in-process:',
                err instanceof Error ? err.message : err,
              );
            }
          }

          return json({
            ok: true,
            setup_completed_at: now,
            post_setup_services_started: postSetupStarted,
            // Sections the hosted guard stripped from this request, so the
            // wizard can tell the user instead of claiming they were saved.
            dropped,
            message: 'Setup complete. Jarvis is ready.',
          });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    // --- Config (sanitized — no API keys) ---
    '/api/config': {
      GET: () => {
        const config = ctx.config;
        return json({
          daemon: config.daemon,
          // LLM config is DB/keychain-managed (dashboard). Report a sanitized
          // canonical summary - provider names, single-LLM default, and the
          // tier map. The dedicated dashboard endpoint is /api/config/llm.
          llm: {
            // Hosted installs: hide the injected reserved provider, matching
            // getLLMSettings — a client that round-trips this list into a
            // save would hit the managed-provider 400 (pr2 review #9).
            providers: Object.keys(config.llm.providers ?? {}).filter(
              (name) => name !== 'usejarvis_ai' || !hasUsejarvisAi(config),
            ),
            default: config.llm.default ?? null,
            tiers: config.llm.tiers ?? {},
          },
          personality: config.personality,
          authority: config.authority,
          heartbeat: config.heartbeat,
          active_role: config.active_role,
          voice: config.voice ?? { wake_engine: 'openwakeword' },
          // The desktop off switch (#905) as the daemon reads it, so Settings
          // shows what is in force, not just what is stored (#1159).
          desktop: { enabled: desktopEnabledFromSection(config.desktop) },
        });
      },
    },

    /**
     * Turn desktop control (desktop.enabled, #905) on or off from Settings
     * (#1159). It used to be config.yaml only, with a restart, which a hosted
     * install cannot edit at all. Only a real boolean is accepted: this is a
     * privacy switch, and a value the guard would read some other way must not
     * be stored as the user's choice. Persists that one key over the stored row
     * (persistPlainUserPatch), sets the live section the guard is bound to, and
     * runs the desktop applier, so tools, captures and the pebble follow at
     * once.
     */
    '/api/config/desktop': {
      POST: async (req: Request) => {
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return error('Invalid request body');
        }
        const enabled = (body as { enabled?: unknown } | null)?.enabled;
        if (typeof enabled !== 'boolean') return error('enabled must be true or false');
        const { persistPlainUserPatch } = await import('./user-settings.ts');
        const setLive = () => {
          // A section that is there but not a mapping (desktop: false) is
          // replaced, not spread: the choice just made is the whole answer.
          const current = ctx.config.desktop;
          const base = typeof current === 'object' && current !== null && !Array.isArray(current) ? current : {};
          ctx.config.desktop = { ...base, enabled };
        };
        const apply = async () => (ctx.settingsReload ? ctx.settingsReload.applyNow('desktop') : null);
        // Off fails closed (#1159 security review): it takes effect now even if
        // it cannot be saved, so a store that refuses the write does not leave
        // the desktop and clipboard reachable after the user turned them off.
        // On is saved first and applied only once it is.
        let saveFailure: unknown = null;
        if (!enabled) {
          setLive();
          try { persistPlainUserPatch('desktop', { enabled }); } catch (err) { saveFailure = err; }
        } else {
          try { persistPlainUserPatch('desktop', { enabled }); } catch (err) { saveFailure = err; }
          if (saveFailure !== null) {
            console.error('[Config] Could not save desktop.enabled:', saveFailure);
            return error('Desktop control could not be saved, so it was not turned on.', 500);
          }
          setLive();
        }
        const applyErr = await apply();
        if (saveFailure !== null) {
          console.error('[Config] Could not save desktop.enabled:', saveFailure);
          return error('Desktop control is off for now, but the choice could not be saved: it may come back on at the next restart or settings reload.', 500);
        }
        const what = enabled ? 'Desktop control is on.' : 'Desktop control is off.';
        return json(applyErr
          ? { ok: false, enabled, message: `${what} Saved, but applying it failed: ${applyErr.error}` }
          : { ok: true, enabled, message: what });
      },
    },

    // Force a full re-read of the DB-backed settings into the running
    // daemon. Covers edits made outside the process (sqlite3 CLI, another
    // tool); same path as SIGHUP. In-process saves don't need this — the
    // saveUserSection choke point already runs the appliers.
    '/api/config/reload': {
      POST: async () => {
        if (!ctx.settingsReload) return error('Settings hot reload not available', 503);
        try {
          const result = await ctx.settingsReload.reloadAll();
          return json({ ok: result.errors.length === 0, ...result });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return error(`Settings reload failed: ${msg}`, 500);
        }
      },
    },

    /**
     * What the desktop app on this machine has been granted, and how to ask
     * for what it has not. Feeds the onboarding wizard's Permissions screen,
     * which before this could neither read a status nor open a settings pane
     * (see system-permissions.ts for why both halves were broken).
     *
     * Answers about ONE machine, resolved from the panel session this request
     * carries. `available: false` with a reason is a normal answer, not an
     * error: a brain with no desktop app connected, or one that cannot tell
     * which of several is being looked at, genuinely has nothing to say, and
     * the screen renders that case rather than dead buttons.
     */
    '/api/system/permissions': {
      GET: async (req: Request) => {
        if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
        const result = await readSystemPermissions(
          ctx.sidecarManager,
          getCookie(req, PANEL_SESSION_COOKIE),
        );
        return json(result);
      },
    },

    '/api/system/permissions/request': {
      POST: async (req: Request) => {
        if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
        // This route's visible effect is a dialog and a System Settings window
        // on the user's desktop, which makes it the one worth hardening against
        // a drive-by POST. Under auth.insecure_open_access -- the setup-time
        // configuration, i.e. exactly when this screen is on -- there is no
        // cookie to withhold, and a body posted as text/plain is a CORS
        // "simple request" that needs no preflight, so any page the user is
        // browsing could pop TCC prompts. Demanding a JSON content type forces
        // a preflight, which the configured allow-origin then bounds; the
        // Sec-Fetch-Site check catches a browser that sends it. (The request
        // router now applies a Sec-Fetch-Site guard to every non-GET API
        // route, comms/cross-site-guard.ts; this one stays as defence in
        // depth for the route where the effect is a desktop prompt.)
        if (!(req.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
          return error('Content-Type: application/json required', 415);
        }
        if (req.headers.get('sec-fetch-site') === 'cross-site') {
          return error('Cross-site requests are not accepted here', 403);
        }
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return error('Invalid JSON body');
        }
        const name = (body as { name?: unknown } | null)?.name;
        // The name reaches an `open` in the sidecar. It is checked there too;
        // this is the edge of the system and the cheaper place to refuse.
        if (!isPermissionName(name)) {
          return error(`Unknown permission: ${String(name)}`);
        }
        const result = await requestSystemPermission(
          ctx.sidecarManager,
          getCookie(req, PANEL_SESSION_COOKIE),
          name,
        );
        return json(result);
      },
    },

    '/api/system/autostart': {
      GET: () => {
        const installed = isAutostartInstalled();
        const keepaliveSupported = process.platform === 'darwin' || process.platform === 'linux';
        return json({
          platform: process.platform,
          manager: keepaliveSupported ? getAutostartName() : 'unsupported',
          installed,
          keepalive_supported: keepaliveSupported,
          // Not narrowed by a systemctl probe: that is a blocking spawn on
          // every status read. The POST answers 409 when the unit does not
          // run this daemon.
          restart_supported: keepaliveSupported && installed,
        });
      },
    },

    '/api/system/autostart/restart': {
      // Answered now; the restart itself waits for live voice to finish
      // speaking its answer (#1156, restart-after-speech.ts).
      POST: () => {
        const answer = keepaliveRestart(keepaliveRestartDeps());
        return answer.ok ? json({ ok: true, message: answer.message }) : error(answer.error, answer.status);
      },
    },

    // --- LLM Configuration (DB + encrypted keychain) ---
    '/api/config/llm': {
      GET: async () => {
        const { getLLMSettings } = await import('./llm-settings.ts');
        return json(getLLMSettings(ctx.config));
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as Record<string, unknown>;
          const { saveLLMSettings, hotReloadLLMProviders } = await import('./llm-settings.ts');

          saveLLMSettings(ctx.config, body as any);

          // Hot-reload providers on the shared LLMManager
          const llmManager = ctx.agentService.getLLMManager();
          hotReloadLLMProviders(ctx.config, llmManager);
          // Chat's router-first layer is built from the tier map: follow it now.
          ctx.agentService.syncConversationTier();

          return json({ ok: true, message: 'LLM configuration saved and applied.' });
        } catch (err) {
          if (err instanceof HttpError) return error(err.message, err.status);
          const msg = err instanceof Error ? err.message : String(err);
          return error(`Failed to save LLM config: ${msg}`);
        }
      },
    },

    '/api/config/llm/test': {
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as {
            name?: string;
            provider?: string;
            kind?: import('../config/types.ts').LLMProviderKind;
            api_key?: string;
            model?: string;
            base_url?: string;
            auth_header?: string;
          };
          const { testLLMProvider } = await import('./llm-settings.ts');
          const result = await testLLMProvider(body, ctx.config);
          return json(result);
        } catch (err) {
          return error('Invalid request body');
        }
      },
    },

    // Live model catalog for NVIDIA. NVIDIA's `/v1/models` is publicly
    // readable, so this works during onboarding before any key is stored.
    // We pass the user's key through when available so the call still
    // authenticates if NVIDIA ever requires it. Mixes chat / embedding /
    // vision models — the UI shows them all and relies on the connection
    // test to weed out anything that can't speak /v1/chat/completions.
    '/api/config/llm/nvidia/models': {
      GET: async () => {
        try {
          const { NVIDIAProvider } = await import('../llm/nvidia.ts');
          // Key (if any) lives in the keychain, keyed by provider name. NVIDIA's
          // /v1/models is publicly readable, so an empty key still works.
          const { getSecret } = await import('../vault/keychain.ts');
          const key = getSecret('llm.provider.nvidia.api_key') ?? '';
          const provider = new NVIDIAProvider(key);
          const models = await provider.listModels();
          return json({ ok: true, models });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return json({ ok: false, error: msg, models: [] });
        }
      },
    },

    // Live model catalog for Ollama. Unlike the cloud providers, an Ollama
    // install only serves the models the operator actually pulled, and every
    // one of them carries a tag ("qwen2.5:3b"). A curated list can only ever
    // guess, and a guessed *untagged* id ("qwen2.5") resolves to ":latest",
    // which is typically NOT pulled -> `model not found` at first chat.
    // Ask the server instead. `base_url` is a query param because onboarding
    // tests a URL the user has typed but not saved yet; it falls back to the
    // configured entry, then to the default endpoint.
    '/api/config/llm/ollama/models': {
      GET: async (req: Request) => {
        try {
          const { OllamaProvider } = await import('../llm/ollama.ts');
          const typed = new URL(req.url).searchParams.get('base_url')?.trim();
          if (typed && !/^https?:\/\//i.test(typed)) {
            return json({ ok: false, error: 'base_url must be an http(s) URL', models: [] });
          }
          const configured = Object.values(ctx.config.llm.providers ?? {})
            .find((e) => e?.kind === 'ollama')?.base_url;
          const baseUrl = typed || configured || 'http://localhost:11434';
          const models = await new OllamaProvider(baseUrl).listModels();
          return json({ ok: true, models });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return json({ ok: false, error: msg, models: [] });
        }
      },
    },

    // Live Usejarvis AI catalog: the uj-* aliases THIS account's key may
    // call (the proxy filters per key, so there is no hardcoded list). The
    // provider is built from the system-owned config.yaml block — the route
    // takes no credentials and never echoes the base_url or key back.
    /**
     * The owner's billing summary, for Settings -> Billing and the shell banner
     * (control plane: docs/BILLING.md "Billing inside the brain").
     *
     * Read-only. The response carries the parsed summary and the account-page
     * LINKS every change goes through, opened in the system browser; never the
     * endpoint, the instance id or the secret.
     *
     * - self-hosted: 503, like the usage meter — there is no bill to show;
     * - hosted but no billing block, or the read failed: 200 `{ ok: false }`,
     *   with links when the block names a page, so the user still has a way to
     *   their account;
     * - `?fresh=1` re-reads (bounded, see BILLING_FRESH_MIN_MS) for a user who
     *   just came back from changing something.
     */
    '/api/billing': {
      GET: async (req: Request) => {
        const { readHostedBillingConfig, readHostedBilling, billingLinks, withInvoiceLinks } = await import('./hosted-billing.ts');
        const cfg = readHostedBillingConfig(ctx.config);
        if (!cfg) {
          const { isHostedInstall } = await import('./usejarvis-ai.ts');
          if (!isHostedInstall(ctx.config)) {
            return error('Billing is only available on hosted installs.', 503);
          }
          return json({ ok: false, error: 'Billing is unavailable right now', links: null });
        }
        const fresh = new URL(req.url).searchParams.get('fresh') === '1';
        const summary = await readHostedBilling(ctx.config, { fresh });
        const links = billingLinks(cfg.pageUrl);
        // Each invoice opens through the account page's deep link, which fetches
        // a fresh one: the stored links expire about a month after the charge.
        return summary
          ? json({ ok: true, summary: withInvoiceLinks(summary, cfg.pageUrl), links })
          : json({ ok: false, error: 'Billing is unavailable right now', links });
      },
    },

    /**
     * This instance's hosted usage meter — % of each window used and when they
     * reset (docs/LLM.md on the control plane, "Windows + meters").
     *
     * Hosted-only, like its neighbour below: a self-hosted install has no key,
     * no plan and no windows, so 503 is the honest answer rather than zeros.
     *
     * Degrades to `{ ok: false }` rather than throwing, and never carries the
     * upstream body — the control-plane host is withheld here for the same
     * reason the catalog route withholds the proxy's.
     */
    '/api/llm/budget': {
      GET: async () => {
        const { hasUsejarvisAi } = await import('./usejarvis-ai.ts');
        if (!hasUsejarvisAi(ctx.config)) {
          return error('The usage meter is only available on hosted installs.', 503);
        }
        const { readHostedUsage } = await import('./hosted-usage.ts');
        const meter = await readHostedUsage(ctx.config);
        return meter
          ? json({ ok: true, meter })
          : json({ ok: false, error: 'Usage is unavailable right now' });
      },
    },

    '/api/config/llm/usejarvis/models': {
      GET: async () => {
        const { hasUsejarvisAi } = await import('./usejarvis-ai.ts');
        if (!hasUsejarvisAi(ctx.config)) {
          return error('Pillow AI is only available on hosted installs.', 503);
        }
        try {
          const { UsejarvisAIProvider } = await import('../llm/usejarvis.ts');
          const { noteHostedCatalog } = await import('./usejarvis-ai.ts');
          const block = ctx.config.usejarvis_ai!;
          const provider = new UsejarvisAIProvider(block.base_url!.trim(), block.api_key!.trim());
          const { models, degraded } = await provider.listModelsDetailed();
          // A live catalog feeds the save-time allowlist; a degraded one never
          // does (it would shrink the allowlist to the fallback four). The
          // flag lets the dashboard show "plan catalog unreachable — Retry"
          // instead of presenting the fallback as the plan's truth.
          noteHostedCatalog(models, degraded);
          return json({ ok: true, models, degraded });
        } catch (err) {
          // listModels embeds the upstream response body in its errors, and a
          // CDN/proxy error page can echo the hosted base_url hostname this
          // surface deliberately hides — the detail stays in the server log.
          console.warn(
            '[LLM] Pillow AI catalog fetch failed:',
            err instanceof Error ? err.message : err,
          );
          return json({ ok: false, error: 'Pillow AI catalog unavailable', models: [] });
        }
      },
    },

    // Full OmniRoute catalog: provider models, free routes, automatic routes,
    // and user-defined combos. POST keeps an onboarding API key out of the URL
    // and also supports a saved provider by name from Settings.
    '/api/config/llm/omniroute/models': {
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as {
            name?: string;
            base_url?: string;
            api_key?: string;
          };
          // Effective kind is `entry.kind ?? name` (see config-binding.ts) -
          // a provider simply named "omniroute" counts too.
          const providers = ctx.config.llm.providers ?? {};
          const providerName = body.name
            ?? Object.keys(providers).find((name) => (providers[name]?.kind ?? name) === 'omniroute');
          const configured = providerName ? providers[providerName] : undefined;
          if (body.name && (!configured || (configured.kind ?? body.name) !== 'omniroute')) {
            return json({ ok: false, error: 'OmniRoute provider not found', models: [] });
          }
          const requestedBaseUrl = body.base_url?.trim();
          const baseUrl = requestedBaseUrl || configured?.base_url?.trim() || 'http://localhost:20128/v1';
          if (!/^https?:\/\//i.test(baseUrl)) {
            return json({ ok: false, error: 'base_url must be an http(s) URL', models: [] });
          }

          // Saved credentials only travel to the saved base URL - a caller-typed
          // base_url never gets the stored key attached.
          const { getSecret } = await import('../vault/keychain.ts');
          const storedApiKey = requestedBaseUrl
            ? null
            : (providerName ? getSecret(`llm.provider.${providerName}.api_key`) : null) || configured?.api_key;
          const apiKey = body.api_key || storedApiKey || '';
          const { OmniRouteProvider } = await import('../llm/omniroute.ts');
          const models = await new OmniRouteProvider(baseUrl, 'auto', apiKey).listModels();
          return json({ ok: true, models });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return json({ ok: false, error: msg, models: [] });
        }
      },
    },

    // Keep Groq's changing model catalog out of hard-coded UI lists.
    '/api/config/llm/groq/models': {
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as { name?: string; api_key?: string };
          const providers = ctx.config.llm.providers ?? {};
          const providerName = body.name
            ?? Object.keys(providers).find((name) => (providers[name]?.kind ?? name) === 'groq');
          const configured = providerName ? providers[providerName] : undefined;
          if (body.name && (!configured || (configured.kind ?? body.name) !== 'groq')) {
            return json({ ok: false, error: 'Groq provider not found', models: [] });
          }
          const { getSecret } = await import('../vault/keychain.ts');
          const apiKey = body.api_key
            || (providerName ? getSecret(`llm.provider.${providerName}.api_key`) : null)
            || configured?.api_key
            || '';
          if (!apiKey) return json({ ok: false, error: 'Groq API key required', models: [] });

          const { GroqProvider } = await import('../llm/groq.ts');
          const models = await new GroqProvider(apiKey).listModels();
          return json({ ok: true, models });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return json({ ok: false, error: msg, models: [] });
        }
      },
    },

    // --- Usage telemetry ---
    /**
     * Filterable LLM usage query. All query params are optional:
     *   from, to        unix-ms range bounds (default: last 30 days -> now)
     *   tier            CSV: conversation,high,medium,low
     *   model           CSV
     *   subsystem       CSV
     *   provider        CSV
     *   errors_only     "true" | "false" | "" (both)
     *   group_by        tier | model | subsystem | provider | date | none
     *                   default: model
     */
    '/api/usage': {
      GET: async (req: Request) => {
        try {
          const { queryUsage } = await import('../llm/usage.ts');
          const url = new URL(req.url);
          const get = (k: string) => url.searchParams.get(k);

          const parseCsv = (v: string | null): string[] | undefined => {
            if (!v) return undefined;
            const list = v.split(',').map((s) => s.trim()).filter(Boolean);
            return list.length > 0 ? list : undefined;
          };
          const parseInt64 = (v: string | null): number | undefined => {
            if (!v) return undefined;
            const n = Number(v);
            return Number.isFinite(n) ? n : undefined;
          };
          const errorsOnlyRaw = get('errors_only');
          const errorsOnly = errorsOnlyRaw === 'true' ? true : errorsOnlyRaw === 'false' ? false : undefined;
          const groupByRaw = get('group_by') ?? 'model';
          const validGroups = ['tier', 'model', 'subsystem', 'provider', 'date', 'none'] as const;
          const groupBy = (validGroups as readonly string[]).includes(groupByRaw)
            ? (groupByRaw as typeof validGroups[number])
            : 'model';

          const result = queryUsage(
            {
              fromMs: parseInt64(get('from')),
              toMs: parseInt64(get('to')),
              tiers: parseCsv(get('tier')),
              models: parseCsv(get('model')),
              subsystems: parseCsv(get('subsystem')),
              providers: parseCsv(get('provider')),
              errorsOnly,
            },
            groupBy,
          );
          return json(result);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return json({ error: msg, rows: [], total: { calls: 0, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, total_latency_ms: 0, errors: 0 } });
        }
      },
    },

    /** Distinct filter values + date range present in the DB. Used by the
     *  Usage room to populate filter dropdowns with only-extant choices. */
    '/api/usage/filters': {
      GET: async () => {
        try {
          const { listUsageDistinctValues } = await import('../llm/usage.ts');
          return json(listUsageDistinctValues());
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return json({ error: msg, tiers: [], models: [], subsystems: [], providers: [], earliest_ts: null, latest_ts: null });
        }
      },
    },

    /**
     * Paused conv-tier tasks (status === 'needs_input'). Used by the dashboard
     * to surface pending questions after a daemon restart - durability lands
     * them back in the registry on boot, this endpoint makes them visible to
     * the user. The conv LLM separately picks them up via registry context.
     * Returns an empty list when running in classic mode (no task registry).
     */
    '/api/tasks/paused': {
      GET: () => {
        const registry = ctx.agentService.getTaskRegistry();
        if (!registry) return json({ tasks: [] });
        const tasks = registry.inFlight()
          .filter((t) => t.status === 'needs_input')
          .map((t) => ({
            id: t.id,
            template: t.request.template,
            intent: t.request.intent,
            question: t.question ?? '',
            started_at: t.startedAt,
            updated_at: t.updatedAt,
          }));
        return json({ tasks });
      },
    },

    // --- Roles ---
    '/api/roles': {
      GET: () => {
        const orchestrator = ctx.agentService.getOrchestrator();
        const primary = orchestrator.getPrimary();
        return json({
          active_role: primary?.agent.role.name ?? ctx.config.active_role,
          // Note: specialist list is injected via prompt-builder, not directly accessible here
          // We'll return what we can from the agent's role
          role: primary?.agent.role ? {
            id: primary.agent.role.id,
            name: primary.agent.role.name,
            authority_level: primary.agent.role.authority_level,
            tools: primary.agent.role.tools,
            sub_roles: primary.agent.role.sub_roles,
          } : null,
        });
      },
    },

    // --- Content Pipeline ---
    '/api/content': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const stage = params.get('stage') as ContentStage | null;
        const content_type = params.get('type') as ContentType | null;
        const tag = params.get('tag');
        const query: { stage?: ContentStage; content_type?: ContentType; tag?: string } = {};
        if (stage) query.stage = stage;
        if (content_type) query.content_type = content_type;
        if (tag) query.tag = tag;
        return json(findContent(query));
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as {
            title: string;
            body?: string;
            content_type?: ContentType;
            stage?: ContentStage;
            tags?: string[];
            created_by?: string;
          };
          if (!body.title) return error('Missing "title" field');
          const item = createContent(body.title, {
            body: body.body,
            content_type: body.content_type,
            stage: body.stage,
            tags: body.tags,
            created_by: body.created_by,
          });
          ctx.wsService?.broadcastContentUpdate(item, 'created');
          return json(item, 201);
        } catch (err) {
          return error('Invalid request body');
        }
      },
    },

    '/api/content/:id': {
      GET: (req: Request & { params: { id: string } }) => {
        const item = getContent(req.params.id);
        if (!item) return error('Content not found', 404);
        return json(item);
      },
      PATCH: async (req: Request & { params: { id: string } }) => {
        try {
          const body = await readJson(req) as {
            title?: string;
            body?: string;
            content_type?: ContentType;
            stage?: ContentStage;
            tags?: string[];
            scheduled_at?: number | null;
            published_at?: number | null;
            published_url?: string | null;
            sort_order?: number;
          };
          const updated = updateContent(req.params.id, body);
          if (!updated) return error('Content not found', 404);
          ctx.wsService?.broadcastContentUpdate(updated, 'updated');
          return json(updated);
        } catch (err) {
          return error('Invalid request body');
        }
      },
      DELETE: (req: Request & { params: { id: string } }) => {
        const existing = getContent(req.params.id);
        if (!existing) return error('Content not found', 404);
        deleteContent(req.params.id);
        ctx.wsService?.broadcastContentUpdate(existing, 'deleted');
        return json({ ok: true });
      },
    },

    '/api/content/:id/advance': {
      POST: (req: Request & { params: { id: string } }) => {
        const updated = advanceStage(req.params.id);
        if (!updated) return error('Cannot advance (not found or already at last stage)', 400);
        ctx.wsService?.broadcastContentUpdate(updated, 'updated');
        return json(updated);
      },
    },

    '/api/content/:id/regress': {
      POST: (req: Request & { params: { id: string } }) => {
        const updated = regressStage(req.params.id);
        if (!updated) return error('Cannot regress (not found or already at first stage)', 400);
        ctx.wsService?.broadcastContentUpdate(updated, 'updated');
        return json(updated);
      },
    },

    '/api/content/:id/notes': {
      GET: (req: Request & { params: { id: string } }) => {
        const params = getSearchParams(req);
        const stage = params.get('stage') as ContentStage | null;
        return json(getStageNotes(req.params.id, stage ?? undefined));
      },
      POST: async (req: Request & { params: { id: string } }) => {
        try {
          const body = await readJson(req) as {
            stage: ContentStage;
            note: string;
            author?: string;
          };
          if (!body.stage || !body.note) return error('Missing "stage" or "note" field');
          const note = addStageNote(req.params.id, body.stage, body.note, body.author);
          // Broadcast content update so UI refreshes
          const item = getContent(req.params.id);
          if (item) ctx.wsService?.broadcastContentUpdate(item, 'updated');
          return json(note, 201);
        } catch (err) {
          return error('Invalid request body');
        }
      },
    },

    '/api/content/:id/attachments': {
      GET: (req: Request & { params: { id: string } }) => {
        return json(getAttachments(req.params.id));
      },
      POST: async (req: Request & { params: { id: string } }) => {
        try {
          const contentId = req.params.id;
          const item = getContent(contentId);
          if (!item) return error('Content not found', 404);

          const formData = await req.formData();
          const file = formData.get('file') as File | null;
          if (!file) return error('Missing "file" in form data');

          // Enforce upload size limit
          if (file.size > MAX_UPLOAD_SIZE) {
            return error(`File too large. Maximum size is ${MAX_UPLOAD_SIZE / 1024 / 1024}MB`, 413);
          }

          // Block dangerous MIME types
          const mimeType = file.type || 'application/octet-stream';
          if (BLOCKED_MIME_TYPES.has(mimeType)) {
            return error(`File type "${mimeType}" is not allowed`, 415);
          }

          const label = (formData.get('label') as string) || null;

          // Sanitize filename to prevent path traversal
          const safeName = path.basename(file.name);
          if (!safeName || safeName === '.' || safeName === '..') {
            return error('Invalid filename', 400);
          }

          // Save file to ~/.jarvis/content/<id>/
          const baseDir = path.join(os.homedir(), '.jarvis', 'content', contentId);
          if (!existsSync(baseDir)) {
            mkdirSync(baseDir, { recursive: true });
          }

          const diskPath = path.resolve(baseDir, safeName);
          // Verify resolved path stays within the content directory
          if (!isWithin(diskPath, path.resolve(baseDir))) {
            return error('Invalid filename', 400);
          }

          await Bun.write(diskPath, file);

          const attachment = addAttachment(
            contentId,
            safeName,
            diskPath,
            mimeType,
            file.size,
            label ?? undefined,
          );

          ctx.wsService?.broadcastContentUpdate(item, 'updated');
          return json(attachment, 201);
        } catch (err) {
          return error('File upload failed');
        }
      },
    },

    '/api/content/:id/attachments/:aid': {
      DELETE: (req: Request & { params: { id: string; aid: string } }) => {
        // Verify attachment belongs to this content item before deleting
        const attachment = getAttachment(req.params.aid);
        if (!attachment || attachment.content_id !== req.params.id) {
          return error('Attachment not found', 404);
        }
        const deleted = deleteAttachment(req.params.aid);
        if (!deleted) return error('Attachment not found', 404);
        const item = getContent(req.params.id);
        if (item) ctx.wsService?.broadcastContentUpdate(item, 'updated');
        return json({ ok: true });
      },
    },

    '/api/content/files/:contentId/:filename': {
      GET: async (req: Request & { params: { contentId: string; filename: string } }) => {
        // Sanitize path segments to prevent traversal
        const safeContentId = sanitizePathSegment(req.params.contentId);
        const safeFilename = sanitizePathSegment(req.params.filename);
        if (!safeContentId || !safeFilename) {
          return error('Invalid path', 400);
        }

        const baseDir = path.join(os.homedir(), '.jarvis', 'content');
        const filePath = path.resolve(baseDir, safeContentId, safeFilename);

        // Verify resolved path stays within the content directory
        if (!isWithin(filePath, path.resolve(baseDir))) {
          return error('Invalid path', 400);
        }

        const file = Bun.file(filePath);
        if (!await file.exists()) {
          return error('File not found', 404);
        }

        return new Response(file, {
          headers: {
            ...CORS,
            'Content-Disposition': 'attachment',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      },
    },

    // --- Google OAuth Callback ---
    '/api/auth/google/callback': {
      GET: async (req: Request) => {
        const params = getSearchParams(req);
        const code = params.get('code');
        const authError = params.get('error');
        const state = params.get('state');

        // A denial has nothing to protect and nothing to exchange — render it
        // before touching (and burning) the one-time state.
        if (authError) {
          return new Response(
            `<html><body><h1>Authorization Denied</h1><p>${escapeHtml(authError)}</p><p>You can close this tab.</p></body></html>`,
            { headers: { ...CORS, 'Content-Type': 'text/html' } }
          );
        }

        if (!code) {
          return error('Missing authorization code', 400);
        }

        // Top-level browser navigation: state failures get an HTML page, not JSON.
        const pendingFlow = state ? googleOAuthFlows.consume(state) : null;
        if (!pendingFlow) {
          const reason = state
            ? 'This authorization link was already used or has expired.'
            : 'This authorization link is missing its OAuth state.';
          return new Response(
            `<html><body><h1>Authorization Failed</h1><p>${reason}</p><p>Start Google authorization again from the Jarvis dashboard.</p></body></html>`,
            { headers: { ...CORS, 'Content-Type': 'text/html' }, status: 400 }
          );
        }

        // Try to exchange the code using GoogleAuth from context
        const googleConfig = ctx.config.google;
        if (!googleConfig?.client_id || !googleConfig?.client_secret) {
          return error('Google OAuth not configured in config.yaml', 500);
        }

        try {
          // Lazy import to avoid circular deps
          const { GoogleAuth } = await import('../integrations/google-auth.ts');
          const auth = new GoogleAuth(googleConfig.client_id, googleConfig.client_secret, {
            redirectUri: pendingFlow.redirectUri,
          });
          await auth.exchangeCode(code, { codeVerifier: pendingFlow.codeVerifier });

          // The exchange above used a throwaway GoogleAuth that saved the
          // tokens to disk; nudge the hot-reload applier so the daemon's
          // long-lived auth re-reads them and the observers start now
          // (no saveGoogleSettings fires here, so this is explicit).
          ctx.settingsReload?.sectionChanged('google');

          return new Response(
            `<html><body style="font-family:system-ui;text-align:center;padding:60px">
              <h1>JARVIS Google Authorization Complete!</h1>
              <p>Tokens saved. This window will close automatically.</p>
              <script>
                if (window.opener) { window.opener.postMessage('google-auth-complete', window.location.origin); }
                setTimeout(function() { window.close(); }, 2000);
              </script>
            </body></html>`,
            { headers: { ...CORS, 'Content-Type': 'text/html' } }
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return new Response(
            `<html><body><h1>Token Exchange Failed</h1><pre>${escapeHtml(msg)}</pre></body></html>`,
            { headers: { ...CORS, 'Content-Type': 'text/html' }, status: 500 }
          );
        }
      },
    },

    '/api/integrations/clickup/options': {
      GET: async (req: Request) => {
        const {clickUpOptions, ClickUpOptionsError} = await import('../integrations/clickup-options');
        try { return json({options: await clickUpOptions(ctx.config, new URL(req.url).searchParams)}); }
        catch (error) { return json({error: error instanceof ClickUpOptionsError ? error.message : 'Could not load ClickUp choices.'}, error instanceof ClickUpOptionsError ? error.status : 502); }
      },
    },
    '/api/integrations/monday': {
      GET: async () => { const {mondayStatus} = await import('../integrations/monday-connection'); return json(mondayStatus(ctx.config)); },
    },
    '/api/integrations/monday/options': {
      GET: async (req: Request) => {
        const q = new URL(req.url).searchParams, kind = q.get('kind');
        if (kind !== 'boards' && kind !== 'groups' && kind !== 'columns') return json({error: 'Choose boards, groups or columns.'}, 400);
        const {mondayOptions, MondayOptionsInputError} = await import('../integrations/monday-options');
        try { return json(await mondayOptions(ctx.config, kind, q.get('board_id'), q.get('cursor'))); }
        catch (error) {
          if (error instanceof MondayOptionsInputError) return json({error: error.message}, 400);
          return json({error: 'Could not load monday.com choices. Check your connection or enter an ID.'}, 502);
        }
      },
    },
    '/api/integrations/linear/teams': {
      GET: async (req: Request) => {
        const {linearTeamOptions, LinearOptionsInputError} = await import('../integrations/linear-options');
        try { return json(await linearTeamOptions(ctx.config, new URL(req.url).searchParams.get('cursor'))); }
        catch (error) {
          if (error instanceof LinearOptionsInputError) return json({error: error.message}, 400);
          return json({error: 'Could not load Linear teams. Check your connection or enter a team ID.'}, 502);
        }
      },
    },
    '/api/integrations/wrike/folders': {
      GET: async (req: Request) => {
        const {wrikeFolderOptions, WrikeOptionsInputError} = await import('../integrations/wrike-options');
        const query = new URL(req.url).searchParams;
        try { return json(await wrikeFolderOptions(ctx.config, query.get('title'), query.get('cursor'))); }
        catch(error) { return json({error:error instanceof WrikeOptionsInputError ? error.message : 'Could not load Wrike folders. Check your connection or enter an API ID.'}, error instanceof WrikeOptionsInputError ? 400 : 502); }
      },
    },
    '/api/integrations/wrike': {
      GET: async () => {
        const {wrikeStatus} = await import('../integrations/wrike-connection');
        return json(wrikeStatus(ctx.config));
      },
    },
    '/api/integrations/linear': {
      GET: async () => {
        const {linearStatus} = await import('../integrations/linear-connection');
        return json(linearStatus(ctx.config));
      },
    },
    '/api/integrations/typeform': {
      GET: async () => {
        const {typeformStatus} = await import('../integrations/typeform-connection');
        return json(typeformStatus(ctx.config));
      },
    },
    '/api/integrations/airtable/options': {
      GET: async (req: Request) => {
        const {airtableOptions,AirtableOptionsError}=await import('../integrations/airtable-options');
        try {return json(await airtableOptions(ctx.config,new URL(req.url).searchParams));}
        catch(error){return json({error:error instanceof AirtableOptionsError?error.message:'Could not load Airtable choices.'},error instanceof AirtableOptionsError?error.status:502);}
      },
    },
    '/api/integrations/airtable': {
      GET: async () => {
        const {airtableStatus} = await import('../integrations/airtable-connection');
        return json(airtableStatus(ctx.config));
      },
    },
    '/api/integrations/calendly': {
      GET: async () => {
        const {calendlyStatus} = await import('../integrations/calendly-connection');
        return json(calendlyStatus(ctx.config));
      },
    },
    '/api/integrations/todoist': {
      GET: async () => { const {todoistStatus} = await import('../integrations/todoist-connection'); return json(todoistStatus(ctx.config)); },
    },
    '/api/integrations/todoist/options': {
      GET: async (req: Request) => {
        const q = new URL(req.url).searchParams, kind = q.get('kind');
        if (kind !== 'projects' && kind !== 'sections') return json({error: 'Choose projects or sections.'}, 400);
        const {todoistOptions, TodoistOptionsInputError} = await import('../integrations/todoist-options');
        try { return json(await todoistOptions(ctx.config, kind, q.get('project_id'), q.get('cursor'))); }
        catch (error) {
          if (error instanceof TodoistOptionsInputError) return json({error: error.message}, 400);
          return json({error: 'Could not load Todoist choices. Check your connection or enter an ID.'}, 502);
        }
      },
    },
    '/api/integrations/asana/options': {
      GET: async (req: Request) => {
        const {asanaOptions, AsanaOptionsInputError} = await import('../integrations/asana-options');
        try { return json(await asanaOptions(ctx.config, new URL(req.url).searchParams)); }
        catch(error) { return json({error:error instanceof Error ? error.message : 'Could not load Asana projects.'}, error instanceof AsanaOptionsInputError ? 400 : 502); }
      },
    },
    '/api/integrations/figma': {
      GET: async () => { const {figmaStatus} = await import('../integrations/figma-connection'); return json(figmaStatus(ctx.config)); },
    },
    '/api/integrations/zoom': {
      GET: async () => {
        const {zoomStatus} = await import('../integrations/zoom-connection');
        return json(zoomStatus(ctx.config));
      },
    },
    '/api/integrations/help-scout': {
      GET: async () => {
        const {helpScoutStatus} = await import('../integrations/help-scout-connection');
        return json(helpScoutStatus(ctx.config));
      },
    },
    '/api/integrations/gitlab': {
      GET: async () => {
        const {gitlabStatus} = await import('../integrations/gitlab-connection');
        return json(gitlabStatus(ctx.config));
      },
    },
    '/api/integrations/pipedrive': {
      GET: async () => {
        const {pipedriveStatus} = await import('../integrations/pipedrive-connection');
        return json(pipedriveStatus(ctx.config));
      },
    },
    '/api/integrations/webflow': {
      GET: async () => {
        const {webflowStatus} = await import('../integrations/webflow-connection');
        return json(webflowStatus(ctx.config));
      },
    },
    '/api/integrations/webflow/options': {
      GET: async (req: Request) => {
        const {webflowOptions, WebflowOptionsInputError} = await import('../integrations/webflow-options');
        try { return json(await webflowOptions(ctx.config, new URL(req.url).searchParams)); }
        catch (error) {
          if (error instanceof WebflowOptionsInputError) return json({error: error.message}, 400);
          return json({error: 'Could not load Webflow choices. Check your connection or enter an ID.'}, 502);
        }
      },
    },
    '/api/integrations/asana': {
      GET: async () => {
        const {asanaStatus, readAsanaConnection} = await import('../integrations/asana-connection');
        const {asanaNeedsReconnect} = await import('../integrations/asana-refresh');
        const status = asanaStatus(ctx.config), c = readAsanaConnection(ctx.config.daemon.data_dir);
        const reconnect = !!c && asanaNeedsReconnect(ctx.config, c);
        return json({...status, connected: status.connected && !reconnect, reconnect});
      },
    },
    '/api/integrations/dropbox': {
      GET: async () => {
        const {dropboxStatus, readDropboxConnection} = await import('../integrations/dropbox-connection');
        const {dropboxNeedsReconnect} = await import('../integrations/dropbox-refresh');
        const status = dropboxStatus(ctx.config), c = readDropboxConnection(ctx.config.daemon.data_dir);
        const reconnect = !!c && dropboxNeedsReconnect(ctx.config, c);
        return json({...status, connected: status.connected && !reconnect, reconnect});
      },
    },
    '/api/integrations/intercom': {
      GET: async () => {
        const {intercomStatus} = await import('../integrations/intercom-connection');
        return json(intercomStatus(ctx.config));
      },
    },
    '/api/integrations/notion/options': {
      GET: async (req: Request) => {
        const {notionOptions,NotionOptionsError}=await import('../integrations/notion-options');
        try {return json(await notionOptions(ctx.config,new URL(req.url).searchParams));}
        catch(error){return json({error:error instanceof NotionOptionsError?error.message:'Could not load Notion choices.'},error instanceof NotionOptionsError?error.status:502);}
      },
    },
    '/api/integrations/notion': {
      GET: async () => {
        const {notionStatus} = await import('../integrations/notion-connection');
        return json(notionStatus(ctx.config));
      },
    },
    '/api/integrations/clickup': {
      GET: async () => {
        const { clickUpStatus } = await import('../integrations/clickup-connection');
        return json(clickUpStatus(ctx.config));
      },
    },

    '/api/integrations/github/options': {
      GET: async (req: Request) => {
        const {githubOptions, GitHubOptionsError} = await import('../integrations/github-options');
        try { return json(await githubOptions(ctx.config, new URL(req.url).searchParams)); }
        catch (error) { return json({error: error instanceof GitHubOptionsError ? error.message : 'Could not load GitHub choices.'}, error instanceof GitHubOptionsError ? error.status : 502); }
      },
    },
    '/api/integrations/github': {
      GET: async () => {
        const { githubStatus } = await import('../integrations/github-connection');
        return json(githubStatus(ctx.config));
      },
    },
    '/api/integrations/trello/options': {
      GET: async (req: Request) => {
        const {trelloOptions, TrelloOptionsError} = await import('../integrations/trello-options');
        try { return json(await trelloOptions(ctx.config, new URL(req.url).searchParams)); }
        catch (error) { return json({error: error instanceof TrelloOptionsError ? error.message : 'Could not load Trello choices.'}, error instanceof TrelloOptionsError ? error.status : 502); }
      },
    },
    '/api/integrations/trello': {
      GET: async () => {
        const { trelloStatus } = await import('../integrations/trello-connection');
        return json(trelloStatus(ctx.config));
      },
    },
    '/api/integrations/mailchimp/options': {
      GET: async (req: Request) => {
        const {mailchimpOptions, MailchimpOptionsError} = await import('../integrations/mailchimp-options');
        try { return json(await mailchimpOptions(ctx.config, new URL(req.url).searchParams)); }
        catch (error) { return json({error: error instanceof MailchimpOptionsError ? error.message : 'Could not load Mailchimp choices.'}, error instanceof MailchimpOptionsError ? error.status : 502); }
      },
    },
    '/api/integrations/mailchimp': {
      GET: async () => {
        const { mailchimpStatus } = await import('../integrations/mailchimp-connection');
        return json(mailchimpStatus(ctx.config));
      },
    },

    '/api/integrations/slack/options': {
      GET: async (req: Request) => {
        const {slackOptions, SlackOptionsError} = await import('../integrations/slack-options');
        try { return json(await slackOptions(ctx.config, new URL(req.url).searchParams)); }
        catch (error) { return json({error: error instanceof SlackOptionsError ? error.message : 'Could not load Slack choices.'}, error instanceof SlackOptionsError ? error.status : 502); }
      },
    },
    '/api/integrations/slack': {
      GET: async () => {
        const { slackStatus } = await import('../integrations/slack-connection');
        return json(slackStatus(ctx.config));
      },
    },

    // Custom connectors: tool servers the owner adds by hand (src/connectors).
    '/api/connectors': {
      GET: () => json(connectors.read()),
      POST: async (req: Request) => { const answer = await connectors.save(null, await readJson(req)); return json(answer.body, answer.status); },
    },
    // Signing in happens on the service's own page, so the answer is that page's address, or the connector where no sign-in was needed.
    '/api/connectors/sign-in': {
      POST: async (req: Request) => {
        const answer = await connectors.signIn(await readJson(req), externalUrl(resolveExternalOrigin(ctx.config), '/api/auth/connector/callback'));
        return json(answer.body, answer.status);
      },
    },
    '/api/auth/connector/callback': {
      GET: async (req: Request) => {
        const { ok, message } = await connectors.returned(getSearchParams(req));
        return new Response(signInPage(ok, message), { status: ok ? 200 : 400, headers: { ...CORS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      },
    },
    '/api/connectors/test': {
      POST: async (req: Request) => { const answer = await connectors.test(await readJson(req)); return json(answer.body, answer.status); },
    },
    '/api/connectors/:id': {
      PUT: async (req: Request) => {
        const answer = await connectors.save(new URL(req.url).pathname.split('/')[3]!, await readJson(req));
        return json(answer.body, answer.status);
      },
      DELETE: (req: Request) => connectors.remove(new URL(req.url).pathname.split('/')[3]!) ? json({ ok: true }) : error('This connector was removed.', 404),
    },

    // --- Google Auth Management ---
    '/api/auth/google/status': {
      GET: async () => {
        const googleConfig = ctx.config.google;
        const { classifyGoogle, makeGoogleAuth } = await import(
          '../integrations/google-managed-refresh.ts'
        );
        const shape = classifyGoogle(ctx.config);
        // A MANAGED instance has no client credentials by design — the control
        // plane holds them and refreshes on its behalf — so "configured" cannot
        // mean "has credentials" any more, or hosted would always read as
        // not_configured.
        const configured = shape.mode !== 'none';
        // Control-plane managed (GOOGLE.md): the settings UI must show the hosted
        // Connect button instead of the credentials form, because the account is
        // connected THROUGH the control plane and this daemon's own OAuth flow
        // cannot work here.
        //
        // From the CLASSIFIER, not from connect_url. Keyed on connect_url alone
        // this disagreed with `configured` whenever a config had refresh_url and
        // no connect_url: the instance was managed, refresh and the doorbell
        // worked, and the tab still rendered the credentials form — whose save
        // then 409s from the managed guard and whose OAuth button 400s. The
        // control plane now refuses to boot without the link, and this reads the
        // same source of truth the auth builder does.
        const managed = shape.mode === 'managed';
        const managedFields = managed
          ? { managed: true as const, connect_url: googleConfig?.connect_url ?? null }
          : { managed: false as const };

        if (!configured) {
          return json({
            status: 'not_configured',
            configured: false,
            is_authenticated: false,
            scopes: [],
            can_send: false,
            send_available: !managed || ctx.config.google?.gmail_send === true,
            token_expiry: null,
            // A config we REFUSED says why; "no Google here" says nothing.
            ...(shape.reason ? { reason: shape.reason } : {}),
            ...managedFields,
          });
        }

        try {
          const auth = makeGoogleAuth(ctx.config, undefined, ctx.googleTokensPath);
          const tokens = auth?.loadTokens() ?? null;
          // A revoked or expired grant leaves the tokens file exactly where it
          // was, so "we have tokens" is not "Google works". When the grant is
          // known to be gone, report NOT authenticated — that is what puts the
          // Connect button back in front of the user instead of a green
          // "connected" chip over a dead integration.
          const reconnect = auth?.reconnectRequired() ?? null;
          const authenticated = !reconnect && (auth?.isAuthenticated() ?? false);
          // What the grant actually holds (#957), not what was once asked for.
          const { grantedGoogleScopes, googleSendState, shortGoogleScope } = await import('../integrations/google-scopes.ts');
          const send = googleSendState(ctx.config, managed, tokens);

          return json({
            // Managed and not yet authenticated is "waiting for the control
            // plane to deliver", not "save your credentials" — there are none to
            // save here.
            status: reconnect
              ? 'reconnect_required'
              : authenticated
                ? 'connected'
                : managed
                  ? 'not_connected'
                  : 'credentials_saved',
            configured: true,
            is_authenticated: authenticated,
            ...(reconnect ? { reconnect_reason: reconnect } : {}),
            scopes: tokens ? grantedGoogleScopes(tokens).map(shortGoogleScope) : [],
            // Sending needs a grant with gmail.send and, hosted, the system
            // config's leave; every send still asks on an approval card.
            can_send: authenticated && send.canSend,
            send_available: !managed || ctx.config.google?.gmail_send === true,
            token_expiry: tokens?.expiry_date ?? null,
            ...managedFields,
          });
        } catch {
          // managedFields is carried here too: dropping it answered
          // `credentials_saved` with no `managed`, i.e. the self-hosted
          // credentials form on a hosted box — the same wrong UI as above.
          return json({
            status: managed ? 'not_connected' : 'credentials_saved',
            configured: true,
            is_authenticated: false,
            scopes: [],
            can_send: false,
            send_available: !managed || ctx.config.google?.gmail_send === true,
            token_expiry: null,
            ...managedFields,
          });
        }
      },
    },

    '/api/config/google': {
      POST: async (req: Request) => {
        try {
          // MANAGED instances must not accept credentials here (GOOGLE.md).
          // The sibling /api/auth/google/init already refuses; this one did not,
          // and it REPLACES the whole google section — so one POST from a stale
          // tab or a curl dropped refresh_url, instance_id and notify_secret
          // from the running config and persisted a row that then won on every
          // reload: refresh dead, doorbell 404, managed UI gone. Silently.
          const { classifyGoogle } = await import('../integrations/google-managed-refresh.ts');
          if (classifyGoogle(ctx.config).mode === 'managed' || ctx.config.google?.refresh_url) {
            return error(
              'This instance is managed by usejarvis — its Google credentials are held by the control plane and cannot be set here.',
              409,
            );
          }
          const body = await readJson(req) as { client_id: string; client_secret: string };
          if (!body.client_id || !body.client_secret) {
            return error('Missing client_id or client_secret');
          }

          const freshConfig = ctx.config;
          freshConfig.google = { client_id: body.client_id, client_secret: body.client_secret };
          const { saveGoogleSettings } = await import('./user-settings.ts');
          saveGoogleSettings(freshConfig.google);

          // Update in-memory config so callback route sees credentials immediately
          ctx.config.google = freshConfig.google;

          return json({ ok: true });
        } catch (err) {
          if (err instanceof HttpError) return error(err.message, err.status);
          console.error('[API] Failed to save Google config:', err);
          return error('Could not save the Google settings. Try again.', 500);
        }
      },
    },

    '/api/auth/google/init': {
      POST: async (req: Request) => {
        const googleConfig = ctx.config.google;
        // MANAGED instances must not run this flow (GOOGLE.md). Its redirect URI
        // is this instance's own hostname, which is not registered with Google —
        // there is exactly ONE registered URI, on the control plane, precisely so
        // that moving to another host does not break it. Starting the flow here
        // therefore ends at a redirect_uri_mismatch error page, so it is refused
        // at the API rather than only hidden in the UI.
        if (googleConfig?.connect_url) {
          return error(
            `This instance is managed by usejarvis — connect Google from ${googleConfig.connect_url}`,
            409,
          );
        }
        if (!googleConfig?.client_id || !googleConfig?.client_secret) {
          return error('Google credentials not configured. Save client_id and client_secret first.', 400);
        }

        // #957: read-only unless the owner turned sending on for this
        // connection. Only a literal `true` asks for gmail.send; an empty
        // body (older dashboards) stays read-only.
        let send = false;
        try {
          const text = await req.text();
          if (text.trim()) {
            const body = JSON.parse(text) as { send?: unknown } | null;
            if (body === null || typeof body !== 'object' || Array.isArray(body)
              || (body.send !== undefined && typeof body.send !== 'boolean')) {
              return error('send must be true or false', 400);
            }
            send = body.send === true;
          }
        } catch {
          return error('Invalid JSON body', 400);
        }

        try {
          const { GoogleAuth } = await import('../integrations/google-auth.ts');
          const { requestedGoogleScopes } = await import('../integrations/google-scopes.ts');
          const externalOrigin = resolveExternalOrigin(ctx.config);
          const redirectUri = externalUrl(externalOrigin, '/api/auth/google/callback');
          const flow = googleOAuthFlows.start(redirectUri);
          const auth = new GoogleAuth(googleConfig.client_id, googleConfig.client_secret, { redirectUri });
          const scopes = requestedGoogleScopes(send);
          const authUrl = auth.getAuthUrl(scopes, {
            state: flow.state,
            codeChallenge: flow.codeChallenge,
          });
          return json({ auth_url: authUrl, redirect_uri: redirectUri });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return error(`Failed to generate auth URL: ${msg}`, 500);
        }
      },
    },


    /**
     * The push bridge's doorbell (GOOGLE.md "Push bridging"). HOSTED ONLY.
     *
     * PUBLIC route, deliberately, and it has to be: the caller is the control
     * plane, which holds no enrolled-device token and must not. It lives under
     * `/api/webhooks/` because that prefix is already the public, signature-
     * verified machine-to-machine surface (see isPublicRoute) — inventing a new
     * exception for one route would widen the unauthenticated surface for no
     * reason. Two path segments so it cannot be confused with the workflow
     * webhook ingress at `/api/webhooks/:flowId`.
     *
     * Authentication is the HMAC over the exact body, keyed by the per-instance
     * notify_secret from the system config. Constant-time compared: this is a MAC
     * check on attacker-supplied input, and a byte-by-byte early exit is what a
     * forgery attempt measures.
     *
     * The body is a DOORBELL — `{source, at}`, no data — so the worst a forged
     * one achieves is an early poll. That is why the answer is deliberately
     * uninformative about which instance or address exists.
     */
    '/api/webhooks/google/notify': {
      POST: async (req: Request) => {
        const secret = ctx.config.google?.notify_secret;
        // No secret configured = self-hosted, or a hosted instance whose config
        // predates the bridge. Nothing can be verified, so nothing is accepted.
        if (!secret) return error('not configured', 404);

        // Read under a cap while it streams in: this route is public and the
        // signature can only be checked once the body is held (bounded-body.ts).
        const read = await readBoundedText(req, NOTIFY_MAX_BODY_BYTES);
        if (!read.ok) return read.reason === 'too_large' ? error('body too large', 413) : error('bad body', 400);
        const raw = read.text;
        const { INSTANCE_SIGNATURE_HEADER, verifyWithSecret } = await import(
          '../integrations/google-signature.ts'
        );
        // Byte-length compare, via the shared helper: the hand-rolled version
        // here gated on String.length, so a 64-CHARACTER non-ASCII signature got
        // past it and made timingSafeEqual throw — a 500 with a stack instead of
        // a 401, from any unauthenticated caller, on a deliberately public route.
        if (!verifyWithSecret(secret, raw, req.headers.get(INSTANCE_SIGNATURE_HEADER))) {
          return error('bad signature', 401);
        }

        let source: 'gmail' | 'calendar' | null = null;
        let at = 0;
        try {
          const body = JSON.parse(raw) as { source?: unknown; at?: unknown };
          if (body.source === 'gmail' || body.source === 'calendar') source = body.source;
          if (typeof body.at === 'string') at = Date.parse(body.at);
        } catch {
          return error('bad body', 400);
        }
        if (!source) return error('bad body', 400);
        // The timestamp is INSIDE the signed bytes, so a replayed doorbell can be
        // rejected without keeping a nonce store: an old one is either a retry
        // long past being useful or a capture being replayed, and the poll timer
        // covers anything genuinely missed.
        if (!Number.isFinite(at) || Math.abs(Date.now() - at) > NOTIFY_MAX_SKEW_MS) {
          return error('stale', 400);
        }

        if (!ctx.observerService) return json({ ok: true, synced: [] });
        const synced = await ctx.observerService.syncNow(source);
        return json({ ok: true, synced });
      },
    },

    /**
     * Hosting's collab doorbell: the team changed (docs/peers/README.md,
     * "Managed mode"). HOSTED ONLY, and PUBLIC for the same reasons as the
     * Google doorbell above: under `/api/webhooks/`, two segments, so it
     * cannot be taken for the workflow ingress at `/api/webhooks/:flowId`.
     *
     * The HMAC over the exact body, keyed by `usejarvis_collab.doorbell_secret`,
     * compared by bytes in constant time; then `{event: "roster_changed", at}`,
     * with `at` no more than five minutes off and newer than the last ring
     * taken (a replay is a 409). The body carries no data, so a
     * forged one could only cause an early read of the roster. Hosting rings
     * again until it gets a 2xx: an accepted ring is answered at once, and the
     * roster read and the engine's sync happen after (src/peers/managed.ts).
     */
    '/api/webhooks/usejarvis/collab': {
      POST: async (req: Request) => {
        const { MANAGED_DOORBELL_MAX_BYTES, checkManagedDoorbell, readManagedCollab, ringManagedDoorbell } = await import('../peers/managed.ts');
        // The block as it stands now: a rotated doorbell secret lands with SIGHUP.
        const managed = readManagedCollab(ctx.config);
        if (!managed) return error('not configured', 404);
        const read = await readBoundedText(req, MANAGED_DOORBELL_MAX_BYTES);
        if (!read.ok) return read.reason === 'too_large' ? error('body too large', 413) : error('bad body', 400);
        const { INSTANCE_SIGNATURE_HEADER } = await import('../integrations/google-signature.ts');
        const verdict = checkManagedDoorbell(managed.doorbellSecret, read.text, req.headers.get(INSTANCE_SIGNATURE_HEADER));
        if (verdict === 'bad_signature') return error('bad signature', 401);
        if (verdict === 'bad_body') return error('bad body', 400);
        if (verdict === 'stale') return error('stale', 400);
        // The same ring again, or an older one: taken already. Hosting sends a new moment with every ring.
        if (verdict === 'replayed') return error('replayed', 409);
        // Nothing listens while the notch is off: accepted all the same, the roster is read when it starts.
        return json({ ok: true, rung: ringManagedDoorbell() });
      },
    },

    '/api/auth/google/disconnect': {
      POST: async () => {
        try {
          const { googleTokensPath } = await import('../integrations/google-auth.ts');
          const tokensPath = ctx.googleTokensPath ?? googleTokensPath();
          if (existsSync(tokensPath)) {
            const { unlinkSync } = await import('node:fs');
            unlinkSync(tokensPath);
          }
          // The google applier drops the daemon's in-memory tokens and
          // restarts the observers, so the disconnect takes effect now.
          if (!ctx.settingsReload) {
            return json({ ok: true, message: 'Disconnected. Restart to deactivate observers (hot reload unavailable).' });
          }
          const applyErr = await ctx.settingsReload.applyNow('google');
          if (applyErr) {
            return json({ ok: false, message: `Disconnected, but deactivating observers failed: ${applyErr.error}` });
          }
          return json({ ok: true, message: 'Disconnected. Google observers deactivated.' });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return error(`Failed to disconnect: ${msg}`, 500);
        }
      },
    },

    // --- Channels ---
    '/api/channels/status': {
      GET: () => {
        if (!ctx.channelService) return json({ channels: {}, stt: null });
        // Binding view, like the /api/config/stt GET: after a provider reset
        // on a hosted install the raw section has no (or an empty sentinel)
        // provider while transcription runs happily on 'usejarvis' — the raw
        // read blanked the Channels header on a working install.
        const sttBinding = effectiveSttForBinding(ctx.config);
        return json({
          channels: ctx.channelService.getChannelStatus(),
          // Per connected channel: whether approval requests and
          // notifications have anywhere to go (#890).
          recipients: ctx.channelService.getRecipientStatus(),
          stt: sttBinding?.provider || ctx.config.stt?.provider || null,
        });
      },
    },

    '/api/config/channels': {
      GET: () => {
        const cfg = ctx.config.channels;
        // The saved list is reported as the adapters read it (#883): the ids
        // that name someone, plus what was ignored and why, so a hand-edited
        // value that names nobody shows up on the settings page instead of
        // only as a bot that never answers. The raw value could be any shape,
        // and the page's `.join` on a string crashed the Channels tab.
        const tgList = telegramAllowList(cfg?.telegram?.allowed_users);
        const dcList = discordAllowList(cfg?.discord?.allowed_users);
        return json({
          telegram: {
            enabled: cfg?.telegram?.enabled ?? false,
            has_token: !!cfg?.telegram?.bot_token,
            allowed_users: tgList.ids,
            allowed_users_rejected: tgList.rejected,
            allowed_users_problems: tgList.problems,
            allowed_users_entries: tgList.entries,
            // The first entry, when it is a valid id (#916): see channelOwnerId.
            owner_id: channelOwnerId('telegram', cfg?.telegram?.allowed_users),
          },
          discord: {
            enabled: cfg?.discord?.enabled ?? false,
            has_token: !!cfg?.discord?.bot_token,
            allowed_users: dcList.ids,
            allowed_users_rejected: dcList.rejected,
            allowed_users_problems: dcList.problems,
            allowed_users_entries: dcList.entries,
            owner_id: channelOwnerId('discord', cfg?.discord?.allowed_users),
            guild_id: cfg?.discord?.guild_id ?? null,
          },
        });
      },
      POST: async (req: Request) => {
        try {
          let body: unknown;
          try {
            body = await req.json();
          } catch {
            return error('Expected a JSON body');
          }
          // Every key checked, unknown ones refused, nothing saved unless the
          // whole body is valid (#883). This was spread over the section with
          // `as any`, so `allowed_users: "12345"` was saved and made the chat
          // gate a substring match.
          const { validateChannelsPatch } = await import('./channels-config-patch.ts');
          const checked = validateChannelsPatch(body);
          if (!checked.ok) return error(checked.error);
          const { saveUserSection } = await import('./user-settings.ts');

          // Merge into a LOCAL copy: saveUserSection throws when the keychain
          // refuses the token, and mutating ctx.config first would leave the
          // running daemon holding a credential the API just reported as not
          // saved (GET would answer has_token: true) until the next restart.
          const merged: NonNullable<JarvisConfig['channels']> = { ...ctx.config.channels };
          if (checked.patch.telegram) {
            merged.telegram = {
              enabled: false, bot_token: '', allowed_users: [],
              ...merged.telegram,
              ...checked.patch.telegram,
            };
          }
          if (checked.patch.discord) {
            const { guild_id, ...rest } = checked.patch.discord;
            const discord: NonNullable<NonNullable<JarvisConfig['channels']>['discord']> = {
              enabled: false, bot_token: '', allowed_users: [],
              ...merged.discord,
              ...rest,
            };
            if (guild_id === null) delete discord.guild_id;
            else if (guild_id !== undefined) discord.guild_id = guild_id;
            merged.discord = discord;
          }

          // An enabled channel must name somebody (#908). Checked on the MERGED
          // result, not the patch, because a patch is partial in both
          // directions: `{telegram: {enabled: true}}` says nothing about the
          // saved list, and `{telegram: {allowed_users: []}}` reaches the same
          // open state on a channel that is already enabled. Only the merge
          // knows what the save would actually leave behind.
          //
          // Why this is refused rather than warned: at the default authority
          // level an unlisted sender's turn gets run_command, read_file,
          // write_file and browser_navigate with requiresApproval false, and
          // taint gating does not engage because their message IS the user
          // turn. So an enabled channel with an empty list is shell access for
          // anyone who can reach the bot -- any member of a Discord guild it is
          // in, with no discovery needed. Refusing at save time means there is
          // no window in which the channel is enabled and open.
          // Only the channels this save TOUCHES, the same scope #890's warning
          // below uses. Scanning both would let one channel's pre-#908 state
          // block an unrelated save -- including the save that disables it --
          // and a config already holding that state is the startup path's job,
          // which refuses to start such a channel and says why.
          const openChannel = (['telegram', 'discord'] as const).find((name) => {
            if (!checked.patch[name]) return false;
            const ch = merged[name];
            return ch?.enabled === true && (ch.allowed_users ?? []).length === 0;
          });
          if (openChannel) {
            return error(
              `${openChannel}.allowed_users must name at least one user before the channel can be enabled. ` +
              'An enabled channel with an empty list lets anyone who can reach the bot run commands and ' +
              'read or write files with your authority.',
            );
          }
          saveUserSection('channels', merged);
          ctx.config.channels = merged;

          if (!ctx.settingsReload) {
            return json({ ok: true, message: 'Channel config saved. Restart to apply (hot reload unavailable).' });
          }
          const applyErr = await ctx.settingsReload.applyNow('channels');
          if (applyErr) {
            return json({ ok: false, message: `Channel config saved, but applying it failed: ${applyErr.error}` });
          }
          // Say so now if the save left a channel with nowhere to send
          // approval requests, e.g. the recipient was just removed (#890).
          const { recipientWarning } = await import('./channel-service.ts');
          // Only the channels this save touched: saving Discord says nothing
          // about Telegram.
          const status = ctx.channelService?.getRecipientStatus() ?? {};
          const touched = Object.fromEntries(Object.entries(status).filter(([name]) => name in (checked.patch as Record<string, unknown>)));
          const warning = recipientWarning(touched);
          return json({ ok: true, message: warning ? `Channel config saved and applied. ${warning}` : 'Channel config saved and applied.' });
        } catch (err) {
          return configSaveError('Error saving channels config', err);
        }
      },
    },

    '/api/config/stt': {
      GET: () => {
        const stt = ctx.config.stt;
        // `provider` reports the BINDING view: on hosted installs where the
        // user never chose, it reads 'usejarvis' (what actually transcribes)
        // while the persisted cfg.stt row stays untouched. No key material —
        // the hosted credentials live only in the system config.
        const effective = effectiveSttForBinding(ctx.config);
        return json({
          provider: effective?.provider ?? stt?.provider ?? 'openai',
          usejarvis_available: hasUsejarvisAi(ctx.config),
          // Empty string = auto-detect (the language param is omitted from
          // provider requests). Surfaced so hosted users — who have no shell
          // access to config.yaml — can change it from the dashboard.
          language: stt?.language ?? '',
          has_openai_key: !!stt?.openai?.api_key,
          has_groq_key: !!stt?.groq?.api_key,
          has_sarvam_key: !!stt?.sarvam?.api_key,
          sarvam_language: stt?.sarvam?.language ?? 'unknown',
          local_endpoint: stt?.local?.endpoint ?? null,
          local_server_type: stt?.local?.server_type ?? 'whisper_cpp',
        });
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as Record<string, unknown>;
          const { persistUserPatch, clearProviderChoice } = await import('./user-settings.ts');
          const { mergeSTTConfig } = await import('./config-merge.ts');

          // `provider: null` means "reset to the plan default": drop the
          // recorded choice so the row is silent again and
          // effectiveSttForBinding fills it with the included uj stack.
          // Writing 'usejarvis' instead would record a choice and pin them.
          // Runs BEFORE provider validation: null is a command, not a
          // provider value. Hosted only: on a self-hosted install there is no
          // plan default to fall back TO, so clearing the choice would leave
          // createSTTProvider with nothing to build and silently kill
          // transcription.
          if (body.provider === null) {
            if (!hasUsejarvisAi(ctx.config)) {
              return error('No plan default to reset to on a self-hosted install');
            }
            const cleared = clearProviderChoice('stt');
            if (!cleared) {
              return json({ ok: true, message: 'Nothing to reset — no transcription choice is recorded, so your plan default already applies.' });
            }
            if (ctx.config.stt) delete (ctx.config.stt as Record<string, unknown>).provider;
            if (!ctx.settingsReload) {
              return json({ ok: true, message: 'Reset to your plan default. Restart to apply.' });
            }
            const resetErr = await ctx.settingsReload.applyNow('stt');
            return json(resetErr
              ? { ok: false, message: `Reset saved, but applying it failed: ${resetErr.error}` }
              : { ok: true, message: 'Reset to your plan default.' });
          }

          // Validate before anything persists: an unknown provider (or
          // 'usejarvis' on a self-hosted install, where createSTTProvider can
          // never construct it) previously saved fine and answered ok:true —
          // then STT was silently dead on every surface with only a console
          // line to show for it.
          const STT_PROVIDERS = ['openai', 'groq', 'local', 'sarvam', 'usejarvis'];
          if (body.provider !== undefined) {
            if (typeof body.provider !== 'string' || !STT_PROVIDERS.includes(body.provider)) {
              return json({ ok: false, message: `Unknown STT provider: ${String(body.provider)}` }, 400);
            }
            if (body.provider === 'usejarvis' && !hasUsejarvisAi(ctx.config)) {
              return json({ ok: false, message: 'Pillow AI transcription is only available on hosted installs.' }, 400);
            }
          }
          // The hosted credentials never live in cfg.stt — a 'usejarvis'
          // sub-block in the patch would persist a key into the plaintext
          // settings row, the exact leak the credential split exists to stop.
          delete body.usejarvis;

          // Merged locally and published only once the save succeeded (a
          // throwing keychain must not leave the live config holding a key the
          // API reported as rejected), but what gets PERSISTED is the request
          // patch, not the merged section: the merge carries DEFAULT_CONFIG
          // fills, and storing those would stamp a provider choice the user
          // never made and permanently defeat the hosted-default silence
          // detection. Appliers run on a scheduled tick, so they observe the
          // published config below rather than this frame.
          const merged = mergeSTTConfig(ctx.config.stt, body);
          persistUserPatch('stt', body);
          ctx.config.stt = merged;

          if (!ctx.settingsReload) {
            return json({ ok: true, message: 'STT config saved. Restart to apply (hot reload unavailable).' });
          }
          const applyErr = await ctx.settingsReload.applyNow('stt');
          if (applyErr) {
            return json({ ok: false, message: `STT config saved, but applying it failed: ${applyErr.error}` });
          }
          return json({ ok: true, message: 'STT config saved and applied.' });
        } catch (err) {
          return configSaveError('Error saving STT config', err);
        }
      },
    },

    '/api/config/tts': {
      GET: () => {
        const tts = ctx.config.tts;
        // Same shape as GET /api/config/stt: `provider` is the BINDING view
        // (hosted installs with no recorded choice read 'usejarvis'), the
        // persisted cfg.tts row stays pure user intent, no key material.
        const effective = effectiveTtsForBinding(ctx.config);
        return json({
          enabled: tts?.enabled ?? false,
          provider: effective?.provider ?? tts?.provider ?? 'edge',
          usejarvis_available: hasUsejarvisAi(ctx.config),
          // Microsoft's service refused this install's last Edge request
          // (#1166): Settings says so instead of leaving voice silent.
          edge_unavailable: edgeTtsStatus().unavailable,
          voice: tts?.voice ?? 'en-US-AriaNeural',
          rate: tts?.rate ?? '+0%',
          volume: tts?.volume ?? '+0%',
          elevenlabs: tts?.elevenlabs ? {
            has_api_key: !!tts.elevenlabs.api_key,
            voice_id: tts.elevenlabs.voice_id ?? null,
            model: tts.elevenlabs.model ?? 'eleven_flash_v2_5',
            stability: tts.elevenlabs.stability ?? 0.5,
            similarity_boost: tts.elevenlabs.similarity_boost ?? 0.75,
          } : null,
          sarvam: tts?.sarvam ? {
            has_api_key: !!tts.sarvam.api_key,
            model: tts.sarvam.model ?? 'bulbul:v3',
            language: tts.sarvam.language ?? 'en-IN',
            speaker: tts.sarvam.speaker ?? 'anushka',
            sampling_rate: tts.sarvam.sampling_rate ?? 48000,
          } : null,
        });
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as Record<string, unknown>;
          const { persistUserPatch, clearProviderChoice } = await import('./user-settings.ts');

          // `provider: null` resets to the plan default, mirroring the STT
          // route: a command, handled before provider validation.
          if (body.provider === null) {
            if (!hasUsejarvisAi(ctx.config)) {
              return error('No plan default to reset to on a self-hosted install');
            }
            const cleared = clearProviderChoice('tts');
            if (!cleared) {
              return json({ ok: true, message: 'Nothing to reset — no voice choice is recorded, so your plan default already applies.' });
            }
            if (ctx.config.tts) delete (ctx.config.tts as Record<string, unknown>).provider;
            if (!ctx.settingsReload) {
              return json({ ok: true, message: 'Reset to your plan default. Restart to apply.' });
            }
            const resetErr = await ctx.settingsReload.applyNow('tts');
            return json(resetErr
              ? { ok: false, message: `Reset saved, but applying it failed: ${resetErr.error}` }
              : { ok: true, message: 'Reset to your plan default.' });
          }

          // Validate the provider before anything persists: an unknown string
          // (or 'usejarvis' on a self-hosted install, where no hosted
          // credentials exist to bind it) would be recorded as a choice that
          // createTTSProvider can never construct — voice silently dead with
          // an ok:true toast.
          if (body.provider !== undefined) {
            const VALID_TTS_PROVIDERS = ['edge', 'elevenlabs', 'sarvam', 'usejarvis'];
            if (typeof body.provider !== 'string' || !VALID_TTS_PROVIDERS.includes(body.provider)) {
              return json({ ok: false, error: `Unknown TTS provider: ${String(body.provider)}` }, 400);
            }
            if (body.provider === 'usejarvis' && !hasUsejarvisAi(ctx.config)) {
              return json({ ok: false, error: 'The Pillow AI voice is only available on hosted installs; pick edge, elevenlabs or sarvam.' }, 400);
            }
          }
          const { mergeTTSConfig } = await import('./config-merge.ts');

          // Same discipline as /api/config/stt POST above: single merge,
          // persist the request patch over the STORED row, publish only after
          // the persist succeeded. Without patch-over-row persistence, the
          // "Enable TTS" toggle (whose body carries no explicit choice) would
          // stamp the DEFAULT provider 'edge' into the row as user intent.
          const merged = mergeTTSConfig(ctx.config.tts, body);
          persistUserPatch('tts', body);
          ctx.config.tts = merged;

          return json({ ok: true, message: 'TTS config saved.' });
        } catch (err) {
          return configSaveError('Error saving TTS config', err);
        }
      },
    },

    // --- Voice (wake engine + premium realtime gpt-realtime-2) ---
    '/api/config/voice': {
      GET: () => {
        const voice = ctx.config.voice;
        const rt = voice?.realtime;
        // The BINDING view, not the raw field: on a hosted install a tenant who
        // never chose gets realtime on, and reporting the stored false here
        // would show an off toggle for a feature that is actually running.
        const enablement = realtimeEnablement(ctx.config);
        const enabledNow = enablement !== 'off';
        // Whether realtime would actually resolve, so the UI can show its state
        // without exposing secrets. The plan gate is part of "available": this
        // flag is what puts the browser into raw-PCM capture mode, so reporting
        // true for a plan that excludes uj-realtime makes client and server
        // disagree about the wire format for a whole utterance.
        //
        // Read through the CACHE-ONLY gate, which never stalls this poll. It
        // does now start a background fetch on a miss or a stale entry — that
        // changed when the boot warm turned out not to cover a cache cleared by
        // SIGHUP — but the entry it writes ends the misses, so the ceiling is
        // one request per cache-empty poll rather than one per poll. An unknown
        // verdict still reads as available, matching the gate's advisory stance.
        let available = false;
        try {
          const res = resolveRealtimeVoice(ctx.config, enablement);
          available = res.ok && cachedRealtimeVerdict(res.resolved) !== false;
        } catch { available = false; }
        // NOT derived from the resolution above: that is computed under the
        // CURRENT enablement, so a tenant with realtime off resolves ok:false
        // and would be told they are billed by OpenAI — next to the toggle
        // they are deciding whether to flip. Who would serve a session is a
        // property of the install, not of whether one is switched on.
        const hostedRealtime = realtimeServedByPlan(ctx.config);
        return json({
          wake_engine: voice?.wake_engine ?? 'openwakeword',
          realtime: {
            enabled: enabledNow,
            model: rt?.model ?? 'gpt-realtime-2',
            voice: rt?.voice ?? null,
            reasoning_effort: rt?.reasoning_effort ?? 'low',
            max_session_minutes: rt?.max_session_minutes ?? 10,
            monthly_budget_usd: rt?.monthly_budget_usd ?? null,
            // Report the EFFECTIVE backstop, not the raw field. When unset the
            // resolver applies DEFAULT_BLOCKED_CATEGORIES, so returning `[]`
            // here would both misreport ("nothing blocked" while payments/etc.
            // are blocked) and let a read-modify-write round-trip persist `[]`,
            // silently disabling the safe default. `default` flags which case
            // it is so a client can tell "using the default" from an explicit set.
            blocked_categories: rt?.blocked_categories ?? DEFAULT_BLOCKED_CATEGORIES,
            blocked_categories_default: rt?.blocked_categories === undefined,
            // WHY it is on, so the tab can stop telling a hosted tenant they
            // are billed by OpenAI at $0.30/min for something their plan
            // includes, and can name the real reason it is unavailable ("not
            // in your plan") instead of "no OpenAI provider is configured".
            // Same shape as blocked_categories_default above: the effective
            // value plus a flag saying whose answer it is.
            enabled_default: enablement === 'hosted-default',
            // Who would actually SERVE a session, not merely whether this
            // install is hosted. The tab's billing copy keys off this: saying
            // "included in your plan" while a BYO key was about to be charged
            // is the assurance that made the billing bug worse than silent.
            served_by_plan: hostedRealtime,
            hosted: hasUsejarvisAi(ctx.config),
            // true when enabled AND an OpenAI provider key resolves (via
            // llm.providers or env) - reflects whether realtime would actually
            // start if voice_start arrived right now.
            available,
          },
        });
      },
      POST: async (req: Request) => {
        try {
          const body = await readJson(req) as Record<string, unknown>;
          const { persistUserPatch } = await import('./user-settings.ts');
          const { mergeVoiceConfig, validateVoicePatch } = await import('./config-merge.ts');

          const validation = validateVoicePatch(body);
          if (!validation.ok) return error(validation.error, 400);

          // Persist the PATCH over the stored row, never the merged in-memory
          // section: the latter always carries DEFAULT_CONFIG's
          // `realtime.enabled: false`, and writing that back reads as the user
          // explicitly declining realtime. The in-memory config is still
          // updated below for the next voice_start — the two differ on purpose.
          persistUserPatch('voice', validation.patch as Record<string, unknown>);
          const freshConfig = ctx.config;
          freshConfig.voice = mergeVoiceConfig(freshConfig.voice, validation.patch);
          // Update in-memory config so the next voice_start resolves with the
          // new settings — resolveRealtimeVoice reads ctx.config live, so no
          // provider hot-reload is needed (unlike TTS/LLM).
          ctx.config.voice = freshConfig.voice;
          return json({ ok: true, message: 'Voice config saved.' });
        } catch (err) {
          console.error('[API] Error saving voice config:', err);
          return error('Invalid request body');
        }
      },
    },

    // --- TTS Voices ---
    '/api/tts/voices': {
      GET: async (req: Request) => {
        const params = getSearchParams(req);
        const provider = params.get('provider') ?? 'edge';

        if (provider === 'elevenlabs') {
          const apiKey = ctx.config.tts?.elevenlabs?.api_key;
          if (!apiKey) return error('ElevenLabs API key not configured', 400);

          try {
            const { listElevenLabsVoices } = await import('../comms/voice.ts');
            const voices = await listElevenLabsVoices(apiKey);
            return json(voices);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return error(`Failed to fetch ElevenLabs voices: ${msg}`, 500);
          }
        }

        // Edge TTS: return hardcoded voice list
        return json([
          { voice_id: 'en-US-AriaNeural', name: 'Aria (US Female)', category: 'neural' },
          { voice_id: 'en-US-GuyNeural', name: 'Guy (US Male)', category: 'neural' },
          { voice_id: 'en-GB-SoniaNeural', name: 'Sonia (UK Female)', category: 'neural' },
          { voice_id: 'en-AU-NatashaNeural', name: 'Natasha (AU Female)', category: 'neural' },
          { voice_id: 'en-US-JennyNeural', name: 'Jenny (US Female)', category: 'neural' },
          { voice_id: 'en-US-DavisNeural', name: 'Davis (US Male)', category: 'neural' },
        ]);
      },
    },

    /**
     * Synthesize a short sample with the given voice params and return the
     * raw MP3 bytes, so the UI (onboarding + settings) can PLAY a preview
     * directly instead of relying on the WS/Pebble broadcast path. The config
     * passed here is EPHEMERAL — nothing is saved, so it never disturbs the
     * live TTS. For ElevenLabs this doubles as a real key test: a synthesis
     * call exercises the same TTS path (and scope) the app actually uses, so
     * a key that lacks `voices_read` but can synthesize still passes.
     */
    '/api/tts/preview': {
      POST: async (req: Request) => {
        try {
          const body = (await readJson(req, { optional: true })) as {
            provider?: string; voice?: string; api_key?: string; voice_id?: string; model?: string; text?: string;
          };
          const text = (typeof body.text === 'string' && body.text.trim() ? body.text.trim() : "Hi, I'm Jarvis. This is how I'll sound.").slice(0, 280);
          const cfg: Record<string, unknown> = {
            enabled: true,
            provider: body.provider === 'elevenlabs' || body.provider === 'usejarvis' ? body.provider : 'edge',
          };
          if (body.provider === 'elevenlabs') {
            if (!body.api_key) return error('ElevenLabs API key required.', 400);
            cfg.elevenlabs = {
              api_key: body.api_key,
              voice_id: typeof body.voice_id === 'string' ? body.voice_id : undefined,
              model: typeof body.model === 'string' ? body.model : undefined,
            };
          } else if (body.provider === 'usejarvis') {
            // Hosted preview: no key in the body — the factory gets the
            // system-owned proxy credentials as its separate argument below.
            if (!hasUsejarvisAi(ctx.config)) return error('Pillow AI is not available on this install.', 400);
            if (typeof body.voice === 'string' && body.voice) {
              // Reject Edge neural names outright instead of letting the
              // factory silently preview 'alloy' — the sample the user hears
              // must be the voice they asked for.
              if (/Neural$/i.test(body.voice)) {
                return error(`"${body.voice}" is an Edge TTS voice - Pillow AI uses OpenAI-style voices (e.g. alloy).`, 400);
              }
              cfg.voice = body.voice;
            }
          } else {
            cfg.voice = body.voice || 'en-US-AriaNeural';
          }
          const { createTTSProvider } = await import('../comms/voice.ts');
          const provider = createTTSProvider(cfg as never, usejarvisVoiceCredentials(ctx.config));
          if (!provider) return error('Could not build a TTS provider from those settings.', 400);
          const audio = await provider.synthesize(text);
          return new Response(new Uint8Array(audio), { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
        } catch (err) {
          // A bad body is the caller's 400, not a provider failure (502).
          if (err instanceof HttpError) return error(err.message, err.status);
          const msg = err instanceof Error ? err.message : String(err);
          return error(msg, 502);
        }
      },
    },

    // --- Authority & Autonomy ---
    '/api/authority/status': {
      GET: () => {
        const engine = ctx.authorityEngine;
        const emergency = ctx.emergencyController;
        const approvals = ctx.approvalManager;
        if (!engine || !emergency) return json({ enabled: false });

        return json({
          enabled: true,
          emergency_state: emergency.getState(),
          emergency_saved: emergency.persistence?.().saved ?? true,
          pending_approvals: approvals?.getPending().length ?? 0,
          // Approved before a restart and never receipted; they need a decision too.
          unresolved_approvals: approvals?.getUnresolved().length ?? 0,
          config: engine.getConfig(),
        });
      },
    },

    '/api/authority/approvals': {
      GET: (req: Request) => {
        if (!ctx.approvalManager) return json([]);
        const params = getSearchParams(req);
        const status = params.get('status');
        const rows =
          status === 'pending'
            ? ctx.approvalManager.getPending()
            : status === 'unresolved'
              ? ctx.approvalManager.getUnresolved()
              : ctx.approvalManager.getHistory({
                  limit: intParam(params, 'limit', 50, 1, 1000),
                  action: (params.get('action') as ActionCategory) || undefined,
                  agentId: params.get('agent_id') || undefined,
                  status: (params.get('status') as any) || undefined,
                });

        // Phase 5B audit fix: enrich the REST response with the same
        // `intent` + `impact` fields the WS broadcasts already carry, so
        // dashboard rehydration on reconnect doesn't have to derive them
        // client-side from `tool_name` + `action_category`.
        const { impactFromCategory } = require('../roles/authority.ts');
        const enriched = rows.map((r) => ({
          ...r,
          execution_state: executionState(r),
          // A screen-derived request while screen awareness is off: approving waits (#1314 follow-up).
          held: r.status === 'pending' && approvalHeldByAwareness(r) ? AWARENESS_HELD_APPROVAL_MESSAGE : null,
          impact: impactFromCategory(r.action_category as ActionCategory),
          // `intent` is the joined sentence; since #792 `intent_action` and
          // `intent_reason` carry its two parts apart, so a card can show the
          // reason in its own element.
          ...approvalIntentFields(r),
        }));

        return json(enriched);
      },
    },

    '/api/authority/approvals/:id/approve': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.approvalManager || !ctx.deferredExecutor) {
          return error('Authority system not configured', 500);
        }
        const outcome = await applyApprovalDecision('approve', req.params.id, 'dashboard', {
          approvalManager: ctx.approvalManager,
          deferredExecutor: ctx.deferredExecutor,
          wsService: ctx.wsService,
          auditTrail: ctx.auditTrail,
          decidedDevice: panelSessionDevice(req),
        });
        if (outcome.status === 'already_decided') return error('Request not found or already decided', 404);
        if (outcome.status === 'held') return error(heldApprovalMessage(outcome.state), 409);
        if (outcome.status !== 'approved') return error('Unexpected decision outcome', 500);
        // What the receipt says happened, so a refused or failed run does not read as done (Q-08).
        return json({ ok: true, result: outcome.result.slice(0, 500), state: executionState(outcome.request) });
      },
    },

    '/api/authority/approvals/:id/deny': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.approvalManager || !ctx.deferredExecutor) {
          return error('Authority system not configured', 500);
        }
        const outcome = await applyApprovalDecision('deny', req.params.id, 'dashboard', {
          approvalManager: ctx.approvalManager,
          deferredExecutor: ctx.deferredExecutor,
          wsService: ctx.wsService,
          auditTrail: ctx.auditTrail,
          decidedDevice: panelSessionDevice(req),
        });
        if (outcome.status === 'already_decided') return error('Request not found or already decided', 404);
        return json({ ok: true });
      },
    },

    // An approval a restart left without a receipt. `execute` runs it once,
    // and only when nothing happened; `close` resolves it without running.
    '/api/authority/approvals/:id/execute': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.approvalManager || !ctx.deferredExecutor) {
          return error('Authority system not configured', 500);
        }
        const outcome = await applyExecutionResolution('execute', req.params.id, 'dashboard', {
          approvalManager: ctx.approvalManager,
          deferredExecutor: ctx.deferredExecutor,
          wsService: ctx.wsService,
        });
        if (outcome.status === 'not_unresolved') return error('Request not found or not left unresolved by a restart', 404);
        if (outcome.status === 'not_executable') return error(outcome.reason, 409);
        if (outcome.status !== 'executed') return error('Unexpected resolution outcome', 500);
        return json({ ok: true, result: outcome.result.slice(0, 500) });
      },
    },

    '/api/authority/approvals/:id/close': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.approvalManager || !ctx.deferredExecutor) {
          return error('Authority system not configured', 500);
        }
        // No body, an empty body or a non-object body all mean "no note".
        const body = (await req.json().catch(() => null)) as unknown;
        const rawNote = body && typeof body === 'object' ? (body as { note?: unknown }).note : undefined;
        if (rawNote !== undefined && typeof rawNote !== 'string') return error('note must be a string', 400);
        const note = rawNote?.slice(0, 500);
        const outcome = await applyExecutionResolution('close', req.params.id, 'dashboard', {
          approvalManager: ctx.approvalManager,
          deferredExecutor: ctx.deferredExecutor,
          wsService: ctx.wsService,
        }, note);
        if (outcome.status === 'not_unresolved') return error('Request not found or not left unresolved by a restart', 404);
        if (outcome.status !== 'closed') return error('Unexpected resolution outcome', 500);
        return json({ ok: true });
      },
    },

    /**
     * Palette recent picks — daemon-side LRU surviving reload + cross-device.
     * The UI also keeps a localStorage cache as an offline fallback.
     */
    '/api/palette/recent': {
      GET: (req: Request) => {
        const { listRecentObjects } = require('../vault/recent-objects.ts');
        const params = getSearchParams(req);
        const limit = intParam(params, 'limit', 5, 1, 50);
        const rows = listRecentObjects(limit) as Array<{
          object_type: string;
          object_id: string;
          title: string;
          summary: string | null;
          meta: string | null;
          picked_at: number;
        }>;
        return json({
          recent: rows.map((r) => ({
            type: r.object_type,
            id: r.object_id,
            ref: r.object_id,
            title: r.title,
            summary: r.summary ?? undefined,
            meta: r.meta ?? undefined,
            pickedAt: r.picked_at,
          })),
        });
      },
      POST: async (req: Request) => {
        try {
          const body = (await readJson(req)) as {
            type?: string;
            id?: string;
            title?: string;
            summary?: string;
            meta?: string;
          };
          if (!body.type || !body.id || !body.title) {
            return error('type, id, and title are required', 400);
          }
          const { recordRecentObject } = require('../vault/recent-objects.ts');
          recordRecentObject({
            object_type: body.type,
            object_id: body.id,
            title: body.title,
            summary: body.summary,
            meta: body.meta,
          });
          return json({ ok: true });
        } catch (err) {
          return errorFromException(err);
        }
      },
    },

    /**
     * Tool registry exposure for the ⌘K palette and the Phase 6 Tools Room.
     * Returns every registered tool with its category, impact classification,
     * and parameter list. Impact is derived via the same `tool-action-map` +
     * `impactFromCategory` chain the orchestrator uses at gate time, so the
     * Room shows exactly the impact the user would actually face on call.
     */
    '/api/tools': {
      GET: () => {
        const orchestrator = ctx.agentService.getOrchestrator();
        const registry = orchestrator.getToolRegistry();
        if (!registry) return json([]);
        const { getActionForTool } = require('../authority/tool-action-map.ts');
        const { impactFromCategory } = require('../roles/authority.ts');
        const tools = registry.list().map((t) => {
          const actionCategory = getActionForTool(t.name, t.category);
          const impact = impactFromCategory(actionCategory);
          return {
            name: t.name,
            category: t.category,
            actionCategory,
            impact,
            description: t.description,
            parameters: Object.entries(t.parameters).map(([k, v]) => ({
              name: k,
              type: v.type,
              description: v.description,
              required: v.required,
            })),
          };
        });
        return json(tools);
      },
    },

    /**
     * W4 — palette panel picks. The dashboard's `_palette` panel-mode
     * page POSTs here when the user picks a Room or hits Esc; the daemon
     * forwards the call through the registered palette handler so the
     * room-spawn / panel-close logic stays in `index.ts` where the panel
     * tracking lives. 204 on success, 503 if no handler registered.
     */
    '/api/palette/pick': {
      POST: async (req: Request) => {
        const body = (await req.json().catch(() => null)) as
          | { kind?: unknown; key?: unknown; openInRoom?: unknown }
          | null;
        // A non-string key used to pass `!body.key` (a number, an object) and
        // was then dropped silently downstream with a 204. Checked before the
        // handler lookup, so a malformed pick is a 400 whatever the state.
        if (!body || (body.kind !== 'room' && body.kind !== 'object') || typeof body.key !== 'string' || !body.key || body.key.length > 256) {
          return error('kind ("room"|"object") and key (a string of at most 256 characters) are required', 400);
        }
        const { getPaletteHandler } = await import('./palette-controller.ts');
        const h = getPaletteHandler();
        if (!h) return error('Palette handler not registered', 503);
        try {
          await h.pick({ kind: body.kind, key: body.key, openInRoom: !!body.openInRoom });
        } catch (err) {
          return error(`pick failed: ${(err as Error).message}`, 500);
        }
        return new Response(null, { status: 204 });
      },
    },

    '/api/palette/close': {
      POST: async () => {
        const { getPaletteHandler } = await import('./palette-controller.ts');
        const h = getPaletteHandler();
        if (!h) return error('Palette handler not registered', 503);
        try {
          await h.close();
        } catch (err) {
          return error(`close failed: ${(err as Error).message}`, 500);
        }
        return new Response(null, { status: 204 });
      },
    },

    /**
     * Unified palette search aggregator. Merges all six object types into a
     * single `PaletteResult[]` shape that maps directly to `<InlineCard>`
     * props on the UI side. Each type is bounded so a single overflowing
     * type can't crowd out the others.
     *
     * Empty `q` returns a small "recent / popular" slice per type so the
     * palette has something useful to show on first open.
     *
     * Substring matching is case-insensitive. Client-side fuzzy ranking
     * (`fuse.js`) refines order on top of these results.
     */
    '/api/palette/search': {
      GET: (req: Request) => {
        const params = getSearchParams(req);
        const q = (params.get('q') ?? '').trim();
        const perType = intParam(params, 'per_type', 6, 1, 20);
        const ql = q.toLowerCase();
        const matches = (s: string | undefined | null): boolean =>
          !ql || (typeof s === 'string' && s.toLowerCase().includes(ql));

        type PaletteResult = {
          type: 'workflow' | 'memory' | 'tool' | 'agent' | 'authority' | 'log';
          id: string;
          ref: string;
          title: string;
          summary?: string;
          meta?: string;
          status?: { label: string; tone: 'ok' | 'warn' | 'neutral' | 'accent' };
        };

        const results: PaletteResult[] = [];

        // 1. Workflows. Pulls from the new engine-backed flow tables. The
        // display name lives on the latest version row (published, or draft
        // if there is no published yet), so we resolve per-flow.
        try {
          const flows = listAllFlows();
          let added = 0;
          for (const f of flows) {
            if (added >= perType) break;
            const version = f.published_version_id
              ? getFlowVersion(f.published_version_id)
              : getLatestDraft(f.id);
            const title = version?.displayName ?? f.external_id;
            if (!matches(title)) continue;
            const metaParts: string[] = [];
            if (version?.schemaVersion) metaParts.push(`v${version.schemaVersion}`);
            results.push({
              type: 'workflow',
              id: f.id,
              ref: f.id,
              title,
              meta: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
              status: f.status === 'ENABLED'
                ? { label: 'Enabled', tone: 'ok' }
                : { label: 'Disabled', tone: 'neutral' },
            });
            added++;
          }
        } catch (err) {
          console.warn('[palette] workflow search failed:', err);
        }

        // 2. Memory entities (vault)
        try {
          const entityResults = ql
            ? searchEntitiesByName(q).slice(0, perType * 2)
            : findEntities({}).slice(0, perType);
          let added = 0;
          for (const e of entityResults) {
            if (added >= perType) break;
            const props = (e.properties ?? {}) as Record<string, unknown>;
            const desc = typeof props.description === 'string' ? props.description : undefined;
            results.push({
              type: 'memory',
              id: e.id,
              ref: e.id,
              title: e.name,
              summary: desc,
              meta: e.type,
            });
            added++;
          }
        } catch (err) {
          console.warn('[palette] memory search failed:', err);
        }

        // 3. Tools (from the orchestrator registry)
        try {
          const orchestrator = ctx.agentService.getOrchestrator();
          const registry = orchestrator.getToolRegistry();
          if (registry) {
            let added = 0;
            for (const t of registry.list()) {
              if (added >= perType) break;
              if (!matches(t.name) && !matches(t.description)) continue;
              results.push({
                type: 'tool',
                id: t.name,
                ref: t.name,
                title: t.name,
                summary: t.description,
                meta: t.category,
              });
              added++;
            }
          }
        } catch (err) {
          console.warn('[palette] tool search failed:', err);
        }

        // 4. Agents
        try {
          const agents = buildAgentSnapshots(ctx).agents as Array<{
            id: string;
            role?: { name?: string; description?: string };
            status?: string;
            isBusy?: boolean;
          }>;
          let added = 0;
          for (const a of agents) {
            if (added >= perType) break;
            const name = a.role?.name ?? a.id;
            const desc = a.role?.description;
            if (!matches(name) && !matches(desc)) continue;
            results.push({
              type: 'agent',
              id: a.id,
              ref: a.id,
              title: name,
              summary: desc,
              meta: a.status,
              status: a.isBusy
                ? { label: 'Busy', tone: 'warn' }
                : { label: 'Idle', tone: 'neutral' },
            });
            added++;
          }
        } catch (err) {
          console.warn('[palette] agent search failed:', err);
        }

        // 5. Authority — pending approvals
        try {
          const mgr = ctx.approvalManager;
          if (mgr) {
            const pending = mgr.getPending();
            let added = 0;
            for (const a of pending) {
              if (added >= perType) break;
              if (!matches(a.reason) && !matches(a.tool_name) && !matches(a.action_category)) continue;
              results.push({
                type: 'authority',
                id: a.id,
                ref: a.id,
                title: a.reason || a.tool_name,
                summary: `${a.tool_name} · ${a.action_category}`,
                meta: a.urgency,
                status: { label: 'Pending', tone: 'warn' },
              });
              added++;
            }
            // Approved before a restart and never receipted: still a decision.
            for (const a of mgr.getUnresolved()) {
              if (added >= perType) break;
              if (!matches(a.reason) && !matches(a.tool_name) && !matches(a.action_category)) continue;
              results.push({
                type: 'authority',
                id: a.id,
                ref: a.id,
                title: a.reason || a.tool_name,
                summary: `${a.tool_name} · ${a.action_category}`,
                meta: a.urgency,
                status: { label: a.execution_outcome === 'unknown' ? 'Interrupted' : 'Not started', tone: 'warn' },
              });
              added++;
            }
          }
        } catch (err) {
          console.warn('[palette] authority search failed:', err);
        }

        // 6. Logs (recent observations) — normalized via summarizeObservation
        try {
          const obs = getRecentObservations(undefined, perType * 4);
          let added = 0;
          for (const o of obs) {
            if (added >= perType) break;
            const sum = summarizeObservation(o);
            if (!matches(sum.title) && !matches(sum.summary)) continue;
            results.push({
              type: 'log',
              id: o.id,
              ref: o.id,
              title: sum.title,
              summary: sum.summary || undefined,
              meta: new Date(o.created_at).toLocaleTimeString(),
            });
            added++;
          }
        } catch (err) {
          console.warn('[palette] log search failed:', err);
        }

        return json({ q, results });
      },
    },

    /**
     * Voice clarifier / repeat-back resolution.
     * The daemon holds a pending utterance when the classifier confidence is
     * <0.85; the dashboard renders a clarifier or repeat-back card; this
     * endpoint resolves it. `confirm` runs a held room action (#973), or
     * else forwards the held transcript to the chat agent; `cancel` drops
     * the request silently (the user-voice ThreadItem stays in the thread,
     * no assistant reply follows).
     */
    /**
     * The ids of the voice confirmations still waiting (#1011). A dashboard
     * whose socket dropped missed the notices that took cards down meanwhile,
     * and its own holds were dropped when it went; it reads this on reconnect
     * and takes down every card not listed.
     */
    '/api/voice/confirmations': {
      GET: () => {
        if (!ctx.wsService) return error('WS service not configured', 500);
        // `at` is when the list was read, on the clock the cards' own
        // timestamps use, so a card that arrives after it is not taken down.
        return json({ ids: ctx.wsService.pendingVoiceConfirmationIds(), at: Date.now() });
      },
    },
    '/api/voice/clarifier/:id/confirm': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.wsService) return error('WS service not configured', 500);
        const result = await ctx.wsService.resolveVoiceConfirmation(req.params.id, 'confirm');
        if (!result.ok) return error(result.reason ?? 'resolve failed', 404);
        return json({ ok: true });
      },
    },
    '/api/voice/clarifier/:id/cancel': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.wsService) return error('WS service not configured', 500);
        const result = await ctx.wsService.resolveVoiceConfirmation(req.params.id, 'cancel');
        if (!result.ok) return error(result.reason ?? 'resolve failed', 404);
        return json({ ok: true });
      },
    },
    '/api/voice/repeat-back/:id/confirm': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.wsService) return error('WS service not configured', 500);
        const result = await ctx.wsService.resolveVoiceConfirmation(req.params.id, 'confirm');
        if (!result.ok) return error(result.reason ?? 'resolve failed', 404);
        return json({ ok: true });
      },
    },
    '/api/voice/repeat-back/:id/cancel': {
      POST: async (req: Request & { params: { id: string } }) => {
        if (!ctx.wsService) return error('WS service not configured', 500);
        const result = await ctx.wsService.resolveVoiceConfirmation(req.params.id, 'cancel');
        if (!result.ok) return error(result.reason ?? 'resolve failed', 404);
        return json({ ok: true });
      },
    },

    /**
     * LLM-quality "Try saying" suggestions for the voice rail. Body:
     * `{ recentTurns: [{ role: 'user'|'assistant', text: string }, ...] }`.
     * Returns `{ suggestions: string[] }` (3–5 items, never destructive).
     * Empty array on cold-start or any LLM failure — the client falls back
     * to its heuristic in that case.
     */
    '/api/voice/suggestions': {
      POST: async (req: Request) => {
        try {
          const body = (await req.json()) as { recentTurns?: unknown };
          const llm = ctx.agentService.getLLMManager();
          const turns = Array.isArray(body.recentTurns)
            ? body.recentTurns
                .filter(
                  (t): t is { role: 'user' | 'assistant'; text: string } =>
                    !!t && typeof t === 'object'
                    && (((t as { role?: unknown }).role === 'user') || ((t as { role?: unknown }).role === 'assistant'))
                    && typeof (t as { text?: unknown }).text === 'string',
                )
                .slice(-5)
            : [];

          const { generateVoiceSuggestions } = await import('../agents/voice-suggestions.ts');
          const suggestions = await runWithOrigin('user', () => generateVoiceSuggestions(turns, llm));
          return json({ suggestions });
        } catch (err) {
          console.warn('[api] voice suggestions error:', err);
          return json({ suggestions: [] });
        }
      },
    },

    '/api/authority/audit': {
      GET: (req: Request) => {
        if (!ctx.auditTrail) return json([]);
        const params = getSearchParams(req);
        const filters = {
          agentId: params.get('agent_id') || undefined,
          action: (params.get('action') as ActionCategory) || undefined,
          tool: params.get('tool') || undefined,
          decision: (params.get('decision') as AuthorityDecisionType) || undefined,
          since: params.get('since') ? intParam(params, 'since', 0, 0, Number.MAX_SAFE_INTEGER) : undefined,
          // Bounded for both views: at most AUDIT_PAGE_MAX entries or rows.
          limit: auditPageLimit(intParam(params, 'limit', 100, 0, 1000)),
        };
        // One entry per side effect with its real outcome; `rows=all` is every row written.
        return json(params.get('rows') === 'all' ? ctx.auditTrail.query(filters) : ctx.auditTrail.queryEntries(filters));
      },
    },

    '/api/authority/audit/stats': {
      GET: (req: Request) => {
        if (!ctx.auditTrail) return json({ total: 0, allowed: 0, denied: 0, approvalRequired: 0, byCategory: {}, byOutcome: {} });
        const params = getSearchParams(req);
        const since = params.get('since') ? intParam(params, 'since', 0, 0, Number.MAX_SAFE_INTEGER) : undefined;
        return json(ctx.auditTrail.getStats(since));
      },
    },

    '/api/authority/emergency/pause': {
      POST: () => {
        if (!ctx.emergencyController) return error('Emergency controller not configured', 500);
        ctx.emergencyController.pause();
        return emergencyAnswer(ctx.emergencyController);
      },
    },

    '/api/authority/emergency/resume': {
      POST: () => {
        if (!ctx.emergencyController) return error('Emergency controller not configured', 500);
        ctx.emergencyController.resume();
        return emergencyAnswer(ctx.emergencyController);
      },
    },

    '/api/authority/emergency/kill': {
      POST: () => {
        if (!ctx.emergencyController) return error('Emergency controller not configured', 500);
        ctx.emergencyController.kill();
        return emergencyAnswer(ctx.emergencyController);
      },
    },

    '/api/authority/emergency/reset': {
      POST: () => {
        if (!ctx.emergencyController) return error('Emergency controller not configured', 500);
        ctx.emergencyController.reset();
        return emergencyAnswer(ctx.emergencyController);
      },
    },

    '/api/authority/config': {
      GET: () => {
        if (!ctx.authorityEngine) return json({});
        // `background` is not part of the engine's config: it is the extra
        // restriction set the background agent's profile is built from.
        const config = ctx.authorityEngine.getConfig();
        const warnings = authorityConfigWarnings({ ...config, background: ctx.config.authority?.background });
        return json({ ...config, background: ctx.config.authority?.background, ...(warnings.length ? { warnings } : {}) });
      },
      POST: async (req: Request) => {
        if (!ctx.authorityEngine) return error('Authority engine not configured', 500);
        if (ctx.emergencyController?.getState() === 'killed') return error(AUTHORITY_FROZEN_WHILE_KILLED, 409);
        try {
          const body = await readJson(req) as Record<string, unknown>;
          // Again once the body is in: a Kill may have landed while it was read.
          if (ctx.emergencyController?.getState() === 'killed') return error(AUTHORITY_FROZEN_WHILE_KILLED, 409);
          // Checked before anything is applied: a level that is not a number
          // used to pass every level check (Q-08).
          const invalid = authorityConfigPatchError(body, ctx.authorityEngine.getConfig());
          if (invalid) return error(invalid);
          if (body.background !== undefined) {
            const badBackground = backgroundPatchError(body.background);
            if (badBackground) return error(badBackground);
          }
          const currentConfig = ctx.authorityEngine.getConfig();

          // Merge updates into current config
          if (body.governed_categories) currentConfig.governed_categories = body.governed_categories as ActionCategory[];
          if (body.default_level !== undefined) currentConfig.default_level = body.default_level as number;
          if (body.overrides) currentConfig.overrides = body.overrides as any[];
          if (body.context_rules) currentConfig.context_rules = body.context_rules as any[];
          if (body.learning) currentConfig.learning = { ...currentConfig.learning, ...body.learning as any };

          ctx.authorityEngine.updateConfig(currentConfig);

          // Background-agent restrictions: validated by buildBackgroundProfile
          // on apply; here only the shape is checked so a bad body is a 400.
          let background = ctx.config.authority?.background;
          if (body.background !== undefined) {
            const b = body.background as Record<string, unknown>;
            // Merge over the stored value so sending one field keeps the other.
            background = {
              ...background,
              ...(b.governed_categories !== undefined ? { governed_categories: (b.governed_categories as unknown[]).map(String) } : {}),
              ...(b.level_cap !== undefined ? { level_cap: b.level_cap as number } : {}),
            };
          }

          // Persist to the user settings store; saving the section triggers
          // the 'authority' reload applier, which rebuilds the background profile.
          const { saveUserSection } = await import('./user-settings.ts');
          const freshConfig = ctx.config;
          freshConfig.authority = {
            ...freshConfig.authority,
            default_level: currentConfig.default_level,
            governed_categories: currentConfig.governed_categories,
            overrides: currentConfig.overrides,
            context_rules: currentConfig.context_rules,
            learning: currentConfig.learning,
            ...(background !== undefined ? { background } : {}),
          };
          saveUserSection('authority', freshConfig.authority);

          return json({ ok: true, config: { ...currentConfig, background } });
        } catch (err) {
          return error('Invalid request body');
        }
      },
    },

    /**
     * Phase 6.6 — voice-friendly grant/revoke. Adds (or updates) a single
     * per-action override to the authority config without exposing the
     * full schema. Used by the Authority Room voice actions
     * "grant_access" and "revoke_access" so the user can say
     * "grant Jarvis email access" and have it persist.
     *
     * Body: { action: ActionCategory, allow: boolean, role_id?: string }
     * Returns: { ok: true, config: AuthorityConfig }
     *
     * Idempotent: if a global override for the action already exists,
     * its `allowed` flag is updated. Otherwise a new entry is appended.
     * Role-scoped overrides (when `role_id` is provided) are matched by
     * (action, role_id) tuple.
     */
    '/api/authority/config/quick-override': {
      POST: async (req: Request) => {
        if (!ctx.authorityEngine) return error('Authority engine not configured', 500);
        try {
          const body = await readJson(req) as { action?: ActionCategory; allow?: boolean; role_id?: string };
          if (!body.action) return error('Missing "action" field', 400);
          if (typeof body.allow !== 'boolean') return error('Missing "allow" boolean', 400);
          // During Kill only a Deny gets through: it is checked before every
          // other rule, so it can only tighten what Reset brings back.
          if (body.allow && ctx.emergencyController?.getState() === 'killed') return error(AUTHORITY_FROZEN_WHILE_KILLED, 409);

          const validActions: ReadonlyArray<ActionCategory> = [
            'read_data', 'write_data', 'delete_data',
            'send_message', 'send_email',
            'execute_command', 'install_software',
            'make_payment', 'modify_settings',
            'spawn_agent', 'terminate_agent',
            'access_browser', 'control_app',
          ];
          if (!validActions.includes(body.action)) {
            return error(`Invalid action: ${body.action}`, 400);
          }
          const badRole = quickOverrideError(body);
          if (badRole) return error(badRole, 400);

          // Single source of truth for the merge logic - shared with
          // the unit test in quick-override.test.ts so they can't drift.
          const currentConfig = applyQuickOverride(ctx.authorityEngine.getConfig(), {
            action: body.action,
            allow: body.allow,
            role_id: body.role_id,
          });
          ctx.authorityEngine.updateConfig(currentConfig);

          // Persist to config.yaml — same path as the full POST.
          const { saveUserSection } = await import('./user-settings.ts');
          const freshConfig = ctx.config;
          freshConfig.authority = {
            ...freshConfig.authority,
            overrides: currentConfig.overrides,
          };
          saveUserSection('authority', freshConfig.authority);

          return json({ ok: true, config: currentConfig });
        } catch (err) {
          return error(`quick-override failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      },
    },

    '/api/authority/learning/suggestions': {
      GET: () => {
        if (!ctx.learner) return json([]);
        return json(ctx.learner.getSuggestions());
      },
    },

    '/api/authority/learning/accept': {
      POST: async (req: Request) => {
        if (!ctx.learner || !ctx.authorityEngine) {
          return error('Learning system not configured', 500);
        }
        if (ctx.emergencyController?.getState() === 'killed') return error(AUTHORITY_FROZEN_WHILE_KILLED, 409);
        try {
          const body = await readJson(req) as { action: ActionCategory; tool_name: string };
          if (ctx.emergencyController?.getState() === 'killed') return error(AUTHORITY_FROZEN_WHILE_KILLED, 409);
          if (!body.action) return error('Missing "action" field');
          // Only a suggestion the learner actually made can be accepted: this
          // writes an "always allow" override (Q-08).
          if (!isActionCategory(body.action)) return error('Unknown action category');
          if (!ctx.learner.getSuggestions().some((s) => s.actionCategory === body.action)) {
            return error('There is no learning suggestion for that action');
          }

          // Add the override to the engine
          ctx.authorityEngine.addOverride({
            action: body.action,
            allowed: true,
            requires_approval: false,
          });

          // Mark suggestion as sent
          ctx.learner.markSuggestionSent(body.action, body.tool_name ?? '');

          // Persist
          const { saveUserSection } = await import('./user-settings.ts');
          const freshConfig = ctx.config;
          // Only the overrides this accept changed: persisting the whole engine
          // config also wrote its copy of the emergency state, which could
          // turn a Kill back to normal across a restart (Q-08).
          freshConfig.authority = {
            ...freshConfig.authority,
            overrides: ctx.authorityEngine.getConfig().overrides,
          } as typeof freshConfig.authority;
          saveUserSection('authority', freshConfig.authority);

          return json({ ok: true });
        } catch (err) {
          return error('Invalid request body');
        }
      },
    },

    '/api/authority/learning/dismiss': {
      POST: async (req: Request) => {
        if (!ctx.learner) return error('Learning system not configured', 500);
        try {
          const body = await readJson(req) as { action: ActionCategory; tool_name: string };
          if (!body.action) return error('Missing "action" field');
          ctx.learner.resetPattern(body.action, body.tool_name ?? '');
          return json({ ok: true });
        } catch (err) {
          return error('Invalid request body');
        }
      },
    },

    // --- Awareness (M13) ---
    '/api/awareness/status': {
      GET: () => {
        if (!ctx.awarenessService) return error('Awareness service not running', 503);
        return json({
          status: ctx.awarenessService.status(),
          enabled: ctx.awarenessService.isEnabled(),
          liveContext: isScreenCaptureEnabled() ? ctx.awarenessService.getLiveContext() : null,
          usageEstimate: ctx.awarenessService.getUsageEstimate(),
        });
      },
    },

    '/api/awareness/context': {
      GET: () => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        if (!ctx.awarenessService) return error('Awareness service not running', 503);
        return json(ctx.awarenessService.getLiveContext());
      },
    },

    '/api/awareness/captures': {
      GET: (req: Request) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        const params = getSearchParams(req);
        const limit = intParam(params, 'limit', 50, 1, 500);
        const app = params.get('app') ?? undefined;
        return json(getRecentCaptures(limit, app));
      },
    },

    '/api/awareness/captures/:id': {
      GET: (req: Request & { params: { id: string } }) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        const capture = getCapture(req.params.id);
        if (!capture) return error('Capture not found', 404);
        return json(capture);
      },
    },

    '/api/awareness/captures/:id/image': {
      GET: async (req: Request & { params: { id: string } }) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        const capture = getCapture(req.params.id);
        if (!capture || !capture.image_path) return error('Image not found', 404);

        // Legacy rows (pre-Phase-7) have null sidecar_id and an image_path that
        // points to brain-local disk. Serve from there as a fallback.
        if (!capture.sidecar_id) {
          const jarvisDir = path.join(os.homedir(), '.jarvis');
          if (!isWithin(path.resolve(capture.image_path), path.resolve(jarvisDir))) {
            return error('Image not found', 404);
          }
          try {
            const imageData = readFileSync(capture.image_path);
            return new Response(new Uint8Array(imageData), {
              headers: { ...CORS, 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' },
            });
          } catch {
            return error('Image file not found on disk', 404);
          }
        }

        if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);

        try {
          const result = await ctx.sidecarManager.dispatchRPC(
            capture.sidecar_id,
            'fetch_capture',
            { path: capture.image_path }
          ) as (Record<string, unknown> & { _binary?: { type?: string; data?: string } | Buffer }) | undefined;

          const binary = result?._binary;
          let imageData: Buffer | null = null;
          if (binary && typeof binary === 'object' && 'data' in binary && typeof binary.data === 'string') {
            imageData = Buffer.from(binary.data, 'base64');
          } else if (Buffer.isBuffer(binary)) {
            imageData = binary;
          }
          if (!imageData) return error('Image data unavailable', 502);

          return new Response(new Uint8Array(imageData), {
            headers: { ...CORS, 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' },
          });
        } catch (err) {
          console.error('[API] /captures/:id/image fetch_capture failed:', err instanceof Error ? err.message : err);
          return error('Image fetch failed', 502);
        }
      },
    },

    '/api/awareness/sessions': {
      GET: (req: Request) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        if (!ctx.awarenessService) return error('Awareness service not running', 503);
        const params = getSearchParams(req);
        const limit = intParam(params, 'limit', 20, 1, 500);
        return json(ctx.awarenessService.getSessionHistory(limit));
      },
    },

    '/api/awareness/suggestions': {
      GET: (req: Request) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        if (!ctx.awarenessService) return error('Awareness service not running', 503);
        const params = getSearchParams(req);
        const limit = intParam(params, 'limit', 20, 1, 500);
        const type = params.get('type') as SuggestionType | null;
        return json(ctx.awarenessService.getRecentSuggestionsList(limit, type ?? undefined));
      },
    },

    ...createSuggestionFeedbackRoutes(() => ctx.suggestionComposer),

    '/api/awareness/report': {
      GET: async (req: Request) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        if (!ctx.awarenessService) return error('Awareness service not running', 503);
        const params = getSearchParams(req);
        const date = params.get('date') ?? undefined;
        try {
          const report = await ctx.awarenessService.generateReport(date);
          return json(report);
        } catch (err) {
          return error(`Report generation failed: ${err instanceof Error ? err.message : err}`, 500);
        }
      },
    },

    '/api/awareness/stats': {
      GET: (req: Request) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        const params = getSearchParams(req);
        const start = intParam(params, 'start', Date.now() - 24 * 60 * 60 * 1000, 0, Number.MAX_SAFE_INTEGER);
        const end = intParam(params, 'end', Date.now(), 0, Number.MAX_SAFE_INTEGER);
        return json(getCapturesInRange(start, end));
      },
    },

    '/api/awareness/report/weekly': {
      GET: async (req: Request) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        const awareness = ctx.awarenessService;
        if (!awareness) return error('Awareness service not available', 503);
        try {
          const params = getSearchParams(req);
          const weekStart = params.get('weekStart') ?? undefined;
          // Background ORIGIN like the rest of awareness: the report is built
          // from screen-derived session summaries, not from anything typed. But
          // someone clicked for it and is waiting, so it is FOREGROUND for the
          // background budget (src/llm/background-budget.ts) and never refused.
          const report = await runWithAdmission('foreground',
            () => runWithOrigin('background', () => awareness.generateWeeklyReport(weekStart)));
          return json(report);
        } catch (err) {
          return error(`Weekly report error: ${err instanceof Error ? err.message : err}`);
        }
      },
    },

    '/api/awareness/insights': {
      GET: (req: Request) => {
        const hidden = awarenessHistoryHidden(); if (hidden) return hidden;
        if (!ctx.awarenessService) return error('Awareness service not available', 503);
        try {
          const params = getSearchParams(req);
          const days = intParam(params, 'days', 7, 1, 365);
          const insights = ctx.awarenessService.getBehavioralInsights(days);
          return json(insights);
        } catch (err) {
          return error(`Insights error: ${err instanceof Error ? err.message : err}`);
        }
      },
    },

    /**
     * Turn screen awareness on or off. The same switch as the pebble
     * long-press: it sets awareness.enabled live and persists it as the
     * user's choice, then runs the awareness applier, which starts or stops
     * the service, closes switched-off workflow cards and pushes the pebble
     * glyph and the observer pause to every sidecar. Toggling only the service
     * left the setting (and every guard that reads it: screen reads, history,
     * held research) and the sidecar observers saying the opposite.
     */
    '/api/awareness/toggle': {
      POST: async (req: Request) => {
        // After a boot with awareness off there is no service yet: the
        // awareness applier starts it when this turns awareness on. Without a
        // settings coordinator only a running service can be switched.
        if (!ctx.settingsReload && !ctx.awarenessService) return error('Awareness service not available', 503);
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return error('Invalid request body');
        }
        // Only a real true or false. Screen watching must never start from a
        // string like "false" that happens to be truthy.
        const enabled = (body as { enabled?: unknown } | null)?.enabled;
        if (typeof enabled !== 'boolean') return error('enabled must be true or false', 400);
        const { persistAwarenessChoice } = await import('./user-settings.ts');
        const setLive = () => {
          const current = ctx.config.awareness;
          if (typeof current === 'object' && current !== null) current.enabled = enabled;
          else (ctx.config as { awareness?: unknown }).awareness = { enabled };
        };
        const apply = async () => {
          if (ctx.settingsReload) return ctx.settingsReload.applyNow('awareness');
          ctx.awarenessService?.toggle(enabled);
          return null;
        };
        // Off fails closed, like desktop control: it takes effect now even if
        // it cannot be saved. On is saved first and applied only once it is.
        let saveFailure: unknown = null;
        if (!enabled) {
          setLive();
          try { persistAwarenessChoice(enabled); } catch (err) { saveFailure = err; }
        } else {
          try { persistAwarenessChoice(enabled); } catch (err) { saveFailure = err; }
          if (saveFailure !== null) {
            console.error('[Awareness] Could not save awareness.enabled:', saveFailure);
            return error('Screen awareness could not be saved, so it was not turned on.', 500);
          }
          setLive();
        }
        const applyErr = await apply();
        if (saveFailure !== null) {
          console.error('[Awareness] Could not save awareness.enabled:', saveFailure);
          return error('Screen awareness is off for now, but the choice could not be saved: it may come back on at the next restart or settings reload.', 500);
        }
        return json(applyErr
          ? { ok: false, enabled, message: `Saved, but applying it failed: ${applyErr.error}` }
          : { ok: true, enabled });
      },
    },


    // ── Goals (M16) ─────────────────────────────────────────────────

    '/api/goals': {
      GET: (req: Request) => {
        try {
          const url = new URL(req.url);
          const status = url.searchParams.get('status') ?? undefined;
          const level = url.searchParams.get('level') ?? undefined;
          const tag = url.searchParams.get('tag') ?? undefined;
          const health = url.searchParams.get('health') ?? undefined;
          const parent_id = url.searchParams.get('parent_id');
          const limit = intParam(url.searchParams, 'limit', 100, 1, 1000);
          const goals = require('../vault/goals.ts');
          return json(goals.findGoals({
            status: status as any,
            level: level as any,
            tag,
            health: health as any,
            parent_id: parent_id === 'null' ? null : parent_id ?? undefined,
            limit,
          }));
        } catch (err) { return error(`${err}`); }
      },
      POST: async (req: Request) => {
        try {
          const body = goalRecord(await readJson(req), 'request');
          const { mode, title, level = 'task', ...options } = body;
          if (mode !== undefined && mode !== 'quick' && mode !== 'propose' && mode !== 'create_from_proposal') return error('Unknown goal creation mode', 400);

          // Natural language → OKR proposal (uses LLM)
          if (mode === 'propose') {
            goalKeys(body, ['mode', 'text', 'parent_id'], 'request');
            const text = body.text;
            if (typeof text !== 'string' || !text.trim()) return error('text is required for propose mode', 400);
            const { NLGoalBuilder } = await import('../goals/nl-builder.ts');
            const llmManager = ctx.agentService.getLLMManager();
            const builder = new NLGoalBuilder(llmManager, { timezone: ctx.config.timezone });
            const proposal = await runWithOrigin('user', () => builder.parseGoal(text.trim(), body.parent_id as string | undefined));
            return json(proposal);
          }

          // Create goals from a confirmed proposal
          if (mode === 'create_from_proposal') {
            goalKeys(body, ['mode', 'proposal', 'parent_id'], 'request');
            const proposal = body.proposal;
            const { NLGoalBuilder } = await import('../goals/nl-builder.ts');
            const builder = new NLGoalBuilder(undefined, { timezone: ctx.config.timezone });
            const created = builder.createFromProposal(proposal, body.parent_id as string | undefined);
            return json(created, 201);
          }

          // Quick create (direct)
          assertDeadlineNotPast(options.deadline);
          const goal = getGoalApplication().createGoal(title, level, options);
          return json(goal, 201);
        } catch (err) {
          if (err instanceof GoalValidationError) return json({ error: err.message, code: 'INVALID_GOAL', path: err.path }, 400);
          return errorFromException(err);
        }
      },
    },

    '/api/goals/events': {
      GET: (req: Request) => {
        try {
          const params = new URL(req.url).searchParams;
          // An absent parameter takes its default; a present but blank one is invalid, not 0.
          const param = (name: string, fallback: number) => {
            const raw = params.get(name);
            return raw === null ? fallback : raw.trim() ? Number(raw) : NaN;
          };
          const after = goalNumber(param('after', 0), 'after', 0, Number.MAX_SAFE_INTEGER, true);
          const limit = goalNumber(param('limit', 100), 'limit', 1, 100, true);
          const events = readGoalEvents(after, limit);
          return json({ events, nextCursor: events.at(-1)?.sequence ?? after });
        } catch (err) {
          if (err instanceof GoalValidationError) return json({ error: err.message, code: 'INVALID_GOAL', path: err.path }, 400);
          return error('Goal event history unavailable', 503);
        }
      },
    },

    '/api/goals/roots': {
      GET: () => {
        try {
          const goals = require('../vault/goals.ts');
          return json(goals.getRootGoals());
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/goals/overdue': {
      GET: () => {
        try {
          const goals = require('../vault/goals.ts');
          return json(goals.getOverdueGoals());
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/goals/metrics': {
      GET: () => {
        try {
          const goals = require('../vault/goals.ts');
          return json(goals.getGoalMetrics());
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/goals/reorder': {
      POST: async (req: Request) => {
        try {
          const body = await readJson(req, { allowArray: true }) as { id: string; sort_order: number }[];
          getGoalApplication().reorderGoals(body);
          return json({ ok: true });
        } catch (err) {
          if (err instanceof GoalValidationError) return json({ error: err.message, code: 'INVALID_GOAL', path: err.path }, 400);
          return errorFromException(err);
        }
      },
    },

    '/api/goals/check-ins': {
      GET: (req: Request) => {
        try {
          const url = new URL(req.url);
          const type = url.searchParams.get('type') as any;
          const limit = intParam(url.searchParams, 'limit', 10, 1, 500);
          const goals = require('../vault/goals.ts');
          return json(goals.getRecentCheckIns(type ?? undefined, limit));
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/goals/daily-actions': {
      GET: () => {
        try {
          const goals = require('../vault/goals.ts');
          // Keep the legacy goal-row contract; Today uses /api/work-items?today=true.
          return json(goals.findGoals({ level: 'daily_action', status: 'active', limit: 20 }));
        } catch (err) { return error(`${err}`); }
      },
    },

    ...createWorkItemRoutes(json),

    '/api/goals/:id': {
      GET: (req: Request) => {
        try {
          const url = new URL(req.url);
          const id = url.pathname.split('/').pop()!;
          const goals = require('../vault/goals.ts');
          const goal = goals.getGoal(id);
          if (!goal) return error('Goal not found', 404);
          return json(goal);
        } catch (err) { return error(`${err}`); }
      },
      PATCH: async (req: Request) => {
        try {
          const url = new URL(req.url);
          const id = url.pathname.split('/').pop()!;
          const body = await readJson(req) as Record<string, unknown>;
          // Only a deadline that is being moved must be in the future: an overdue goal keeps its date while other fields change.
          if (body && typeof body === 'object' && body.deadline !== undefined && body.deadline !== require('../vault/goals.ts').getGoal(id)?.deadline) assertDeadlineNotPast(body.deadline);
          const updated = getGoalApplication().updateGoal(id, body);
          if (!updated) return error('Goal not found', 404);
          return json(updated);
        } catch (err) {
          if (err instanceof GoalValidationError) return json({ error: err.message, code: 'INVALID_GOAL', path: err.path }, 400);
          return errorFromException(err);
        }
      },
      DELETE: (req: Request) => {
        try {
          const url = new URL(req.url);
          const id = url.pathname.split('/').pop()!;
          const deleted = getGoalApplication().deleteGoal(id);
          if (!deleted) return error('Goal not found', 404);
          return json({ ok: true });
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/goals/:id/tree': {
      GET: (req: Request) => {
        try {
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 2]!;
          const goals = require('../vault/goals.ts');
          return json(goals.getGoalTree(id));
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/goals/:id/children': {
      GET: (req: Request) => {
        try {
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 2]!;
          const goals = require('../vault/goals.ts');
          return json(goals.getGoalChildren(id));
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/goals/:id/score': {
      POST: async (req: Request) => {
        try {
          const id = new URL(req.url).pathname.split('/').at(-2)!;
          const body = goalRecord(await readJson(req), 'request');
          goalKeys(body, ['score', 'reason', 'source', 'expected_updated_at'], 'request');
          if (body.source === 'daily_review') throw new GoalValidationError('source', 'Automatic goal reviews require a verified measurement-to-score mapping');
          if (body.source !== undefined && body.source !== 'user') throw new GoalValidationError('source', 'Manual score requests must use source user');
          // Optional so older clients keep last-write-wins; the dashboard always sends the revision its draft was based on.
          const updated = getGoalApplication().scoreGoal(id, body.score as number, (body.reason === undefined ? '' : body.reason) as string,
            'user', body.expected_updated_at as number | undefined);
          if (!updated) return error('Goal not found', 404);
          return json(updated);
        } catch (err) {
          if (err instanceof GoalScoreConflict) return json({ error: err.message, code: 'SCORE_CONFLICT', goal: err.goal }, 409);
          if (err instanceof GoalValidationError) return json({ error: err.message, code: 'INVALID_GOAL', path: err.path }, 400);
          return errorFromException(err);
        }
      },
    },

    '/api/goals/:id/status': {
      POST: async (req: Request) => {
        try {
          const id = new URL(req.url).pathname.split('/').at(-2)!;
          const body = goalRecord(await readJson(req), 'request');
          goalKeys(body, ['status'], 'request');
          const updated = getGoalApplication().updateStatus(id, body.status as any);
          if (!updated) return error('Goal not found', 404);
          return json(updated);
        } catch (err) {
          if (err instanceof GoalValidationError) return json({ error: err.message, code: 'INVALID_GOAL', path: err.path }, 400);
          return errorFromException(err);
        }
      },
    },

    '/api/goals/:id/health': {
      POST: async (req: Request) => {
        try {
          const id = new URL(req.url).pathname.split('/').at(-2)!;
          const body = goalRecord(await readJson(req), 'request');
          goalKeys(body, ['health'], 'request');
          const updated = getGoalApplication().updateHealth(id, body.health as any);
          if (!updated) return error('Goal not found', 404);
          return json(updated);
        } catch (err) {
          if (err instanceof GoalValidationError) return json({ error: err.message, code: 'INVALID_GOAL', path: err.path }, 400);
          return errorFromException(err);
        }
      },
    },

    '/api/goals/:id/progress': {
      GET: (req: Request) => {
        try {
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 2]!;
          const limit = intParam(url.searchParams, 'limit', 50, 1, 500);
          const goals = require('../vault/goals.ts');
          return json(goals.getProgressHistory(id, limit));
        } catch (err) { return error(`${err}`); }
      },
    },

    // --- Documents ---
    '/api/documents': {
      GET: (req: Request) => {
        try {
          const { findDocuments } = require('../vault/documents.ts');
          const url = new URL(req.url);
          const format = url.searchParams.get('format') || undefined;
          const tag = url.searchParams.get('tag') || undefined;
          const search = url.searchParams.get('search') || undefined;
          const query = (format || tag || search) ? { format, tag, search } : undefined;
          return json(findDocuments(query));
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/documents/:id': {
      GET: (req: Request) => {
        try {
          const { getDocument } = require('../vault/documents.ts');
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 1]!;
          const doc = getDocument(id);
          if (!doc) return error('Document not found', 404);
          return json(doc);
        } catch (err) { return error(`${err}`); }
      },
      DELETE: (req: Request) => {
        try {
          const { deleteDocument } = require('../vault/documents.ts');
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 1]!;
          const deleted = deleteDocument(id);
          if (!deleted) return error('Document not found', 404);
          return json({ ok: true });
        } catch (err) { return error(`${err}`); }
      },
    },

    '/api/documents/:id/download': {
      GET: (req: Request) => {
        try {
          const { getDocument } = require('../vault/documents.ts');
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 2]!;
          const doc = getDocument(id);
          if (!doc) return error('Document not found', 404);

          const ext: Record<string, string> = {
            markdown: '.md', plain: '.txt', html: '.html',
            json: '.json', csv: '.csv', code: '.txt',
          };
          // Serve all formats as safe MIME types to prevent XSS via inline rendering
          const mime: Record<string, string> = {
            markdown: 'text/markdown', plain: 'text/plain', html: 'text/plain',
            json: 'application/json', csv: 'text/csv', code: 'text/plain',
          };

          const filename = doc.title.replace(/[^a-zA-Z0-9_\- ]/g, '').replace(/\s+/g, '_') + (ext[doc.format] || '.txt');

          return new Response(doc.body, {
            headers: {
              'Content-Type': mime[doc.format] || 'text/plain',
              'Content-Disposition': `attachment; filename="${filename}"`,
              'X-Content-Type-Options': 'nosniff',
            },
          });
        } catch (err) { return error(`${err}`); }
      },
    },

    // --- Sidecars ---
    '/api/sidecars': {
      GET: () => {
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          return json(ctx.sidecarManager.listSidecars());
        } catch (err) { return error(`${err}`); }
      },
    },

    // Raw sidecar RPC passthrough for the control-plane bench harness
    // (bench/control/acceptance.ts). It reaches any RPC a sidecar registered
    // (shell, files, clipboard, browser JavaScript, desktop input) and skips
    // routeToSidecar's capability checks, the authority engine and the audit
    // trail; only the sidecar's own capability registry and command blocklist
    // still apply. Hence the double gate: the route does not exist unless the
    // daemon resolved a JARVIS_DEBUG_RPC secret of at least 16 characters at
    // startup (never on a hosted install), and the caller must echo it back
    // (compared in constant time). The HTTP server may be bound beyond
    // loopback. See debug-rpc-gate.ts.
    '/api/debug/rpc': {
      POST: async (req: Request) => {
        const gate = debugRpcGate();
        if (!gate || !debugRpcTokenMatches(req.headers.get(DEBUG_RPC_HEADER), gate)) {
          return error('Not found', 404);
        }
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          const body = await readJson(req) as {
            target?: string;
            method?: string;
            params?: Record<string, unknown>;
          };

          // The bench harness lists sidecars THROUGH this endpoint (which is
          // reachable with just the debug secret) so it never needs the
          // access-token-gated /api/sidecars.
          if (body.method === '__list_sidecars') {
            // `os` is the sidecar's GOOS. The harness needs it because some
            // checks can only pass on one platform (get_window_tree's
            // `semantic` flag is read on Windows only), and without it a
            // missing surface is indistinguishable from a stale build.
            return json(ctx.sidecarManager.listSidecars().map((s) => ({
              id: s.id, name: s.name, connected: s.connected, capabilities: s.capabilities, os: s.os,
            })));
          }

          if (!body.method) return error('Missing "method" field');

          const sidecars = ctx.sidecarManager.listSidecars();
          const target = body.target
            ? sidecars.find((s) => s.id === body.target || s.name.toLowerCase() === body.target!.toLowerCase())
            : sidecars.find((s) => s.connected);
          if (!target) return error(body.target ? `No sidecar matching "${body.target}"` : 'No connected sidecar', 409);
          if (!target.connected) return error(`Sidecar "${target.name}" is offline`, 409);

          // The only trace these calls leave: they never reach the audit trail.
          console.log('[DebugRPC]', JSON.stringify(body.method), '->', target.name);
          const started = Date.now();
          const result = await ctx.sidecarManager.dispatchRPC(
            target.id,
            body.method,
            body.params ?? {},
            { initial: 60_000, max: 120_000 },
          );
          return json({
            sidecar: target.name,
            method: body.method,
            elapsed_ms: Date.now() - started,
            detached: result === 'detached',
            result: result === 'detached' ? null : result,
          });
        } catch (err) {
          return err instanceof HttpError ? error(err.message, err.status) : json({ error: err instanceof Error ? err.message : String(err) }, 500);
        }
      },
    },

    /**
     * Enroll a device from the dashboard. SELF-HOSTED ONLY.
     *
     * This mints a long-lived enrollment JWT and hands it to the page, which
     * shows it once and tells the user to run `jarvis --token <jwt>` on the
     * target machine. That is one self-hosted way to add a device -- the other,
     * and the one docs/SELF_HOSTING.md calls primary, is `jarvis enroll <name>`
     * on the brain host. Refusing here therefore never strands anyone.
     *
     * On a hosted install it is neither needed nor wanted:
     *
     *  - It is not the flow. A hosted user adds a device by installing Jarvis
     *    there and signing in; the control plane runs `jarvis enroll` over SSH
     *    on their behalf (ONBOARDING.md). Nobody is meant to copy a JWT, and
     *    the copy here tells them to run a CLI flag they never touch.
     *  - It is an escalation. Every route under /api is authorized by a PANEL
     *    SESSION -- a cookie in a webview, bounded by that session's cap. This
     *    one turns that cookie into a permanent enrollment credential under a
     *    NEW sid, which revoking the original device does not touch. It is the
     *    only route on the data plane that can do that.
     *
     * Refusing here removes the escalation without costing a hosted user
     * anything: their device list and revoke live in the hosting dashboard,
     * authorized by their ACCOUNT rather than by a cookie.
     *
     * Gated on `isHostedInstall`, NOT on `hasUsejarvisAi` alone. The feature
     * paths in this file ask the latter because a missing hosted-LLM block just
     * means the feature is off. A deny-gate needs the opposite bias, and that
     * block is renderable as null: a hosting deployment with no LLM proxy
     * configured would read as self-hosted and reopen this route on every
     * tenant it re-rendered. `daemon.listen: unix:` cannot be absent on a
     * hosted instance, so the predicate ORs the two.
     */
    '/api/sidecars/enroll': {
      POST: async (req: Request) => {
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          if (isHostedInstall(ctx.config)) {
            // 403 rather than 409: the request is well-formed and the route
            // exists, the caller simply may not do this here. 409 already means
            // two other things on this route (name taken, name invalid), so it
            // would carry no information.
            return error(
              'Adding a device from the dashboard is disabled on hosted installs. '
                + 'Install Jarvis on the new device and sign in there with your Usejarvis '
                + 'account -- it enrols itself. On a self-hosted brain, run: jarvis enroll <name>',
              403,
            );
          }
          const body = await readJson(req) as { name?: string };
          if (!body.name) return error('Missing "name" field');
          const result = await ctx.sidecarManager.enrollSidecar(body.name);
          return json(result, 201);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('already enrolled') || msg.includes('may only contain')) {
            return error(msg, 409);
          }
          return error(msg);
        }
      },
    },

    '/api/sidecars/.well-known/jwks.json': {
      GET: () => {
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          return json(ctx.sidecarManager.getJwks());
        } catch (err) { return error(`${err}`); }
      },
    },

    // Sidecar self-update. The dashboard's update hint opens the sidecar's own
    // native prompt (update-prompt) where the sidecar has one, and installs
    // directly (update) where it does not (Linux). Either way the sidecar
    // decides what is installable: the version passed here is only checked
    // against the one it confirmed itself.
    '/api/sidecars/:id/update-prompt': {
      POST: async (req: Request) => sidecarUpdateRoute(req, 'update_prompt', 'sidecar.update_prompt', {}),
    },

    '/api/sidecars/:id/update': {
      POST: async (req: Request) =>
        sidecarUpdateRoute(req, 'update_apply', 'sidecar.update_apply', { version: SIDECAR_LATEST_VERSION }),
    },

    '/api/sidecars/:id/config': {
      GET: async (req: Request) => {
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 2]!;
          if (!ctx.sidecarManager.isConnected(id)) {
            return error('Sidecar is not connected', 409);
          }
          const result = await ctx.sidecarManager.dispatchRPC(id, 'get_config', {});
          return json(result);
        } catch (err) { return error(`${err}`, 500); }
      },
      PATCH: async (req: Request) => {
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          const url = new URL(req.url);
          const parts = url.pathname.split('/');
          const id = parts[parts.length - 2]!;
          if (!ctx.sidecarManager.isConnected(id)) {
            return error('Sidecar is not connected', 409);
          }
          let body: unknown;
          try {
            body = await req.json();
          } catch {
            return error('Invalid JSON body');
          }
          if (typeof body !== 'object' || body === null || Array.isArray(body)) {
            return error('Body must be a JSON object');
          }
          const patch = body as Record<string, unknown>;
          delete patch.token;
          const result = await ctx.sidecarManager.dispatchRPC(id, 'update_config', patch);
          return json(result);
        } catch (err) { return error(`${err}`, 500); }
      },
    },

    '/api/sidecars/:id': {
      GET: (req: Request) => {
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          const url = new URL(req.url);
          const id = url.pathname.split('/').pop()!;
          const sidecar = ctx.sidecarManager.getSidecar(id);
          if (!sidecar) return error('Sidecar not found', 404);
          return json(sidecar);
        } catch (err) { return error(`${err}`); }
      },
      DELETE: (req: Request) => {
        try {
          if (!ctx.sidecarManager) return error('Sidecar manager not available', 503);
          const url = new URL(req.url);
          const id = url.pathname.split('/').pop()!;
          const revoked = ctx.sidecarManager.revokeSidecar(id);
          if (!revoked) return error('Sidecar not found or already revoked', 404);
          return json({ success: true });
        } catch (err) { return error(`${err}`); }
      },
    },

    // --- Site Builder ---
    '/api/sites/templates': {
      GET: () => {
        const { TEMPLATES } = require('../sites/templates.ts');
        return json(TEMPLATES);
      },
    },

    '/api/sites/git/check': {
      GET: async () => {
        const { GitManager } = require('../sites/git-manager.ts');
        const installed = await GitManager.isInstalled();
        if (!installed) return json({ installed: false, authorName: null, authorEmail: null });
        const author = await GitManager.getGlobalAuthor();
        return json({ installed: true, authorName: author.name, authorEmail: author.email });
      },
    },

    '/api/sites/projects': {
      GET: async () => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const projects = await ctx.siteBuilderService.listProjectsWithStatus();
        return json(projects);
      },
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        try {
          const body = await readJson(req) as { name: string; template: string; gitAuthor?: { name: string; email: string; global: boolean } };
          if (!body.name || !body.template) return error('name and template are required');
          const project = await ctx.siteBuilderService.projectManager.createProject(body.name, body.template, body.gitAuthor);
          return json(project, 201);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id': {
      GET: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const project = await ctx.siteBuilderService.getProjectWithStatus(id);
        if (!project) return error('Project not found', 404);
        return json(project);
      },
      DELETE: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        try {
          await ctx.siteBuilderService.stopProject(id);
          await ctx.siteBuilderService.projectManager.deleteProject(id);
          return json({ ok: true });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/start': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        try {
          const project = await ctx.siteBuilderService.startProject(id);
          return json(project);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/stop': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        try {
          await ctx.siteBuilderService.stopProject(id);
          return json({ ok: true });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/logs': {
      GET: (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const limit = intParam(getSearchParams(req), 'limit', 100, 1, 1000);
        const logs = ctx.siteBuilderService.devServerManager.getLogs(id, limit);
        return json({ logs });
      },
    },

    '/api/sites/projects/:id/files': {
      GET: (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        try {
          const tree = ctx.siteBuilderService.projectManager.getFileTree(id);
          return json(tree);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/file': {
      GET: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const filePath = getSearchParams(req).get('path');
        if (!filePath) return error('path query parameter is required');
        try {
          const content = await ctx.siteBuilderService.projectManager.readFile(id, filePath);
          return json({ path: filePath, content });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err), 404);
        }
      },
      PUT: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        try {
          const body = await readJson(req) as { path: string; content: string };
          if (!body.path || body.content === undefined) return error('path and content are required');
          await ctx.siteBuilderService.projectManager.writeFile(id, body.path, body.content);

          // Auto-commit if enabled (sites.auto_commit). The save stands even
          // when git is off for the project (#523): the file is written either way.
          const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
          if (projectPath) {
            await ctx.siteBuilderService.autoCommitIfEnabled(projectPath, `Update ${body.path}`);
          }

          return json({ ok: true });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    // --- Site Builder: Git ---
    '/api/sites/projects/:id/git/branches': {
      GET: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const branches = await ctx.siteBuilderService.gitManager.getBranches(projectPath);
          return json(branches);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const body = await readJson(req) as { name: string };
          if (!body.name) return error('name is required');
          await ctx.siteBuilderService.gitManager.createBranch(projectPath, body.name);
          return json({ ok: true, branch: body.name });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/git/branch': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const body = await readJson(req) as { name: string };
          if (!body.name) return error('name is required');
          await ctx.siteBuilderService.gitManager.switchBranch(projectPath, body.name);
          return json({ ok: true, branch: body.name });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/git/log': {
      GET: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        const limit = intParam(getSearchParams(req), 'limit', 50, 1, 500);
        try {
          const commits = await ctx.siteBuilderService.gitManager.getLog(projectPath, limit);
          return json(commits);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/git/diff': {
      GET: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const diff = await ctx.siteBuilderService.gitManager.getDiff(projectPath);
          return json({ diff });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/git/commit': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const body = await readJson(req) as { message: string };
          if (!body.message) return error('message is required');
          const commit = await ctx.siteBuilderService.gitManager.autoCommit(projectPath, body.message);
          if (!commit) return json({ ok: false, message: 'Nothing to commit' });
          return json({ ok: true, commit });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/git/merge': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const body = await readJson(req) as { branch: string; strategy?: 'merge' | 'rebase' };
          if (!body.branch) return error('branch is required');

          const result = body.strategy === 'rebase'
            ? await ctx.siteBuilderService.gitManager.rebase(projectPath, body.branch)
            : await ctx.siteBuilderService.gitManager.merge(projectPath, body.branch);

          return json(result);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    // --- Site Builder: GitHub Integration ---
    '/api/sites/github/token': {
      GET: async () => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const gh = ctx.siteBuilderService.githubManager;
        if (!gh.hasToken()) return json({ hasToken: false, username: null });
        const { valid, username } = await gh.validateToken();
        return json({ hasToken: valid, username });
      },
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        try {
          const body = await readJson(req) as { token: string };
          if (!body.token) return error('token is required');
          const gh = ctx.siteBuilderService.githubManager;
          gh.setToken(body.token);
          const { valid, username, scopes } = await gh.validateToken();
          if (!valid) {
            gh.deleteToken();
            return error('Invalid token — could not authenticate with GitHub', 401);
          }
          return json({ ok: true, username, scopes });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
      DELETE: () => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        ctx.siteBuilderService.githubManager.deleteToken();
        return json({ ok: true });
      },
    },

    '/api/sites/github/repos': {
      GET: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        try {
          const page = intParam(getSearchParams(req), 'page', 1, 1, 1000);
          const repos = await ctx.siteBuilderService.githubManager.listUserRepos(page);
          return json(repos);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/github/repo': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const body = await readJson(req) as {
            name?: string; description?: string; private?: boolean;
            existingRepo?: string; // "owner/repo" format
          };
          const gh = ctx.siteBuilderService.githubManager;
          let owner: string, repo: string, cloneUrl: string, htmlUrl: string;

          if (body.existingRepo) {
            // Connect to existing repo
            const [o, r] = body.existingRepo.split('/');
            if (!o || !r) return error('existingRepo must be in "owner/repo" format');
            const info = await gh.getRepo(o, r);
            owner = info.owner; repo = info.repo; cloneUrl = info.cloneUrl; htmlUrl = info.htmlUrl;
          } else {
            // Create new repo
            if (!body.name) return error('name is required (or provide existingRepo)');
            const info = await gh.createRepo({
              name: body.name,
              description: body.description,
              private: body.private ?? true,
            });
            owner = info.owner; repo = info.repo; cloneUrl = info.cloneUrl; htmlUrl = info.htmlUrl;
          }

          // Add/update remote origin
          await gh.addRemote(projectPath, cloneUrl);

          // Persist GitHub metadata
          await ctx.siteBuilderService.projectManager.updateGitHubMeta(id, {
            owner, repo, remoteUrl: cloneUrl, lastPushedAt: null,
          });

          const project = await ctx.siteBuilderService.getProjectWithStatus(id);
          return json(project, 201);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
      DELETE: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          await ctx.siteBuilderService.githubManager.removeRemote(projectPath);
          await ctx.siteBuilderService.projectManager.updateGitHubMeta(id, null);
          return json({ ok: true });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/github/push': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const body = await readJson(req, { optional: true }) as { force?: boolean };
          const result = await ctx.siteBuilderService.githubManager.push(projectPath, undefined, body.force);
          if (!result.success) return error(result.error ?? 'Push failed');

          // The push has happened; failing to record it must not report it as failed.
          try {
            ctx.siteBuilderService.projectManager.markPushed(id);
          } catch (err) {
            console.error('[SiteBuilder] Could not record the push time:', err);
          }

          return json({ ok: true });
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/github/pull': {
      POST: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const result = await ctx.siteBuilderService.githubManager.pull(projectPath);
          return json(result);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    '/api/sites/projects/:id/github/status': {
      GET: async (req: Request) => {
        if (!ctx.siteBuilderService) return error('Site builder not available', 503);
        const id = new URL(req.url).pathname.split('/')[4]!;
        const projectPath = ctx.siteBuilderService.projectManager.getProjectPath(id);
        if (!projectPath) return error('Project not found', 404);
        try {
          const status = await ctx.siteBuilderService.githubManager.getRemoteStatus(projectPath);
          return json(status);
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      },
    },

    // --- CORS preflight ---
    '/api/*': {
      OPTIONS: () => new Response(null, { status: 204, headers: CORS }),
    },
  };
}
