import type { RoleDefinition } from '../roles/types.ts';
import { checkpointExecution } from '../actions/execution-scope.ts';
import type { SystemPromptParts } from '../roles/prompt-builder.ts';
import type { LLMMessage, LLMResponse, LLMStreamEvent, LLMToolCall, LLMTool, ContentBlock } from '../llm/provider.ts';
import { capTextBlocks, guardImageSize, malformedArgumentsResult } from '../llm/provider.ts';
import { truncateWithNote } from '../util/truncate.ts';
import { LLMManager } from '../llm/manager.ts';
import type { Tier } from '../llm/tiers.ts';
import { AgentInstance, canSpawnChildren } from './agent.ts';
import { AgentHierarchy } from './hierarchy.ts';
import { ToolRegistry, type ToolDefinition, isToolResult } from '../actions/tools/registry.ts';
import { toolDefToLLMTool, BUILTIN_TOOLS } from '../actions/tools/builtin.ts';
import type { ActionCategory } from '../roles/authority.ts';
import type { AuthorityEngine, AuthorityProfile } from '../authority/engine.ts';
import { markUntrustedToolResult, markUntrustedToolBlocks, markUntrustedToolFailure, isTaintSourceTool, splitToolReturn, toolReturnText } from '../roles/untrusted.ts';
import { ActionOutcomeError } from '../actions/action-outcome.ts';
import { taintProfile, mergeProfiles, TAINT_PROFILE_LABEL, type TaintGating } from '../authority/taint-gating.ts';
import { appOpenNeedsNoApproval } from '../authority/app-open.ts';
import { OWNER_WORD_REASON, noteTurnLoop, ownerWord, ownerWordAsks, ownerWordLineOf, withOutsideContent } from '../authority/owner-word.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { RealtimeTaint } from './realtime-taint.ts';
import type { TurnTaintLink } from './turn-taint-carry.ts';
import { memoryTaintSource } from '../vault/memory-use-context.ts';

/**
 * Memory the owner did not enter themselves is outside content: a turn that was
 * handed any is tainted from its first call, as after a clipboard read, so a
 * model that obeys an injected fact meets an approval card. The mark names the
 * source ("memory") in the card's reason.
 */
function noteMemoryTaint(taint: Set<string> | undefined): void {
  const source = taint ? memoryTaintSource() : null;
  if (source) taint!.add(source);
  // Every loop of a turn passes here with its set: kept so that a bare yes
  // to what the turn asked back knows whether it had read outside content
  // (authority/owner-word.ts). Only for a turn the owner started on the notch.
  if (taint) noteTurnLoop(taint, (mark) => !mark.startsWith('declined-intent:'));
}

/**
 * Whether a resumed task buffer holds a browser read whose element ids the
 * model may act on (#827): a call to one of the two tools that fill the id map.
 */
export function historyHoldsBrowserRead(history: LLMMessage[] | undefined): boolean {
  return (history ?? []).some((m) => m.role === 'assistant'
    && (m.tool_calls ?? []).some((tc) => tc.name === 'browser_snapshot' || tc.name === 'browser_navigate'));
}

/**
 * Rebuild a turn's taint from a resumed conversation: every tool call the
 * assistant made earlier in it that reads outside content counts, whether or
 * not its result was wrapped (delegate_task's is not).
 */
export function seedTaintFromHistory(history: LLMMessage[], taint: Set<string>, registry: ToolRegistry | null): void {
  for (const m of history) {
    if (m.role !== 'assistant' || !m.tool_calls) continue;
    for (const tc of m.tool_calls) {
      if (isTaintSourceTool(tc.name, registry?.get(tc.name)?.category)) taint.add(tc.name);
    }
  }
}
import type { ApprovalManager, ApprovalRequest } from '../authority/approval.ts';
import type { AuditTrail } from '../authority/audit.ts';
import type { DeferredExecutor } from '../authority/deferred-executor.ts';
import type { EmergencyController } from '../authority/emergency.ts';
import { getActionForTool, resolveToolGate, gateContext, freezeToolArguments, substituteAboveLevel } from '../authority/tool-action-map.ts';
import { isActionCategory } from '../authority/config-validation.ts';
import { decideTools, realtimeToolDecision } from '../actions/tools/tool-relevance/filter.ts';
import { DISCOVER_TOOLS, ToolExposureLedger } from '../actions/tools/tool-relevance/ledger.ts';
import {
  admissionAuditName, interceptDiscovery, interceptOffList, DISCOVER_TOOLS_LLM, type DiscoveryContext,
} from '../actions/tools/tool-relevance/discover.ts';
import { getToolFilterPolicy } from '../actions/tools/tool-relevance/policy.ts';
import { toolsInScope, toolInScope, outOfScopeMessage, type TurnToolScope } from '../actions/tools/tool-scope.ts';
import { desktopRefusal } from '../actions/tools/desktop-guard.ts';
import { withTurnScopeId } from '../actions/tools/turn-scope-store.ts';
import { newSnapshotReadLog, withSnapshotReadLog } from '../actions/tools/snapshot-read-log.ts';
import type { LLMProviderEntry } from '../config/types.ts';
import { combineDecisions, decisionAuthor, type AuthorityDecision } from '../authority/engine.ts';
import { progressAcknowledgement } from './progress.ts';
import { runWithOrigin } from '../llm/origin.ts';
import { runAsApproved } from '../authority/approved-action-scope.ts';
import { AgentLifecycleRefusal, askLifecycleApproval, gateLifecycle, type LifecycleAction, type LifecycleGateDeps, type LifecycleVia } from './lifecycle-gate.ts';
import { actingAgent } from './acting-agent.ts';

/**
 * Tighten-only merge of `profiles` (`mergeProfiles`), with each label part
 * kept once. An agent's restrictions reach a run along more than one route
 * (inherited at its spawn, and again as its caller's when that caller asks
 * for the run), and repeated label parts grew with every generation (#1014
 * review).
 */
function tighten(...profiles: Array<AuthorityProfile | null>): AuthorityProfile | null {
  const merged = profiles.reduce<AuthorityProfile | null>((acc, p) => mergeProfiles(acc, p), null);
  if (!merged?.label) return merged;
  return { ...merged, label: [...new Set(merged.label.split('; '))].join('; ') };
}

/**
 * Convert a system prompt (legacy string or static/dynamic parts) into the
 * leading system messages of a conversation.
 *
 * Parts form: the static half is marked as a provider cache boundary
 * (`cache: true`) - it is byte-stable turn-over-turn, so Anthropic can cache
 * tools + static prompt across requests. The dynamic half follows unmarked.
 *
 * Legacy string form: a single unmarked system message. It may embed per-turn
 * volatile content, so marking it would pay cache-write premiums with no
 * reads; within-loop caching still applies via the provider's last-message
 * breakpoint.
 */
function toSystemMessages(systemPrompt: string | SystemPromptParts): LLMMessage[] {
  if (typeof systemPrompt === 'string') {
    return [{ role: 'system', content: systemPrompt }];
  }
  const messages: LLMMessage[] = [{ role: 'system', content: systemPrompt.static, cache: true }];
  if (systemPrompt.dynamic) {
    messages.push({ role: 'system', content: systemPrompt.dynamic });
  }
  return messages;
}

/**
 * Provider calls one turn may spend on tool rounds. Raised from 25 to 200 on
 * purpose (#13) so long tool work can finish in one turn. A turn that reaches
 * it stops in plain words as stopped, never as a completed turn with a marker.
 */
const MAX_TOOL_ITERATIONS = 200;
/** What a person is told when a turn stops at that limit. Plain words, no markers. */
const TOOL_LOOP_STOPPED_TEXT =
  `I stopped after ${MAX_TOOL_ITERATIONS} steps without finishing. Check what was done so far, then ask me to carry on.`;
const MAX_TOOL_RESULT_CHARS = 6000; // Cap individual tool results to control context size

/**
 * A tool result's OUTSIDE text cut to MAX_TOOL_RESULT_CHARS, with a note
 * saying how long it was. Applied to the payload BEFORE it is framed, never to
 * a framed string: `wrapUntrusted` promises a block is never partially framed,
 * and a cut made after the frame is drawn would drop its closing line.
 */
function capToolResult(text: string): string {
  return truncateWithNote(text, MAX_TOOL_RESULT_CHARS);
}
// How long the authority gate blocks waiting for the user to approve a
// gated tool call before falling back to the deferred (fire-and-forget)
// path. Long enough to click a permission panel, short enough that an
// ignored panel doesn't hang the conversation turn indefinitely.
const APPROVAL_WAIT_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * Special tool exposed only on processTaskCall. The orchestrator intercepts
 * calls to this name and returns a paused state instead of dispatching it
 * through the tool registry. Lets a task-tier LLM signal "I need more info
 * from the user before I can continue" without ending the work it's done so
 * far - the conversation buffer is captured for later resume.
 */
const ASK_FOR_CLARIFICATION_TOOL: LLMTool = {
  name: 'ask_for_clarification',
  description:
    "Pause this task and ask the user a clarifying question. Use this ONLY when the user's intent is genuinely ambiguous and a single concrete question would unblock you (e.g., 'Which Sarah - Chen or Park?'). Do not use this for general chit-chat or to avoid making reasonable inferences. When you call this, the task pauses; the conversation agent will read the question to the user and resume your task with the user's answer appended.",
  parameters: {
    type: 'object',
    required: ['question'],
    properties: {
      question: {
        type: 'string',
        description: 'The exact question to ask the user. Should be specific and answerable in one sentence.',
      },
    },
  },
};

/**
 * Prepended to the task tier's own system prompt (fresh calls only, and only
 * when the caller sets `requireToolUse`). The task tier is handed the FULL
 * conversational role prompt - persona included - and some model families
 * anchor on that persona and answer the way a chat assistant would: by
 * acknowledging the request. This says, at the position closest to the user
 * message, that there is nobody to acknowledge.
 */
const TASK_EXECUTOR_FRAMING =
  'You are not talking to anyone right now. You are running as a BACKGROUND ' +
  'TASK EXECUTOR: the text you produce is stored as this task\'s result and is ' +
  'read only once you stop. Nothing you merely announce gets carried out ' +
  'afterwards - if you end your turn without calling a tool, the task ends ' +
  'having done nothing at all. Call the tools you need first; your final ' +
  'message reports what they actually returned. If one detail is genuinely ' +
  'missing, call ask_for_clarification.';

/**
 * Pushed back at a task-tier model that answered without calling a single
 * tool while nothing had been done yet. Such an answer is almost always an
 * ANNOUNCEMENT of intent ("On it - I'll open Notepad, then verify it's in the
 * foreground"), and `processTaskCall` would otherwise hand it to the
 * dispatcher as the task's result - which the conversation tier then reads
 * back to the user as a progress note instead of an outcome.
 *
 * Measured against the hosted medium tier while its upstream was swapped
 * between families: across 25 tasks the split is clean and model-determined,
 * not random. Every GPT-era task returned an announcement after ONE call in
 * 1.9-6.4s; every task on the other families ran a real tool loop (3 or more
 * calls, 7-147s) on the same intents, including the same "open notepad"
 * wording. So the tools, the prompt and the wire format are all fine - the
 * behaviour has to be corrected in the loop rather than assumed away.
 */
const NO_WORK_NUDGE =
  'You replied with a message and did not call a single tool, so nothing has ' +
  'been done yet. You are running as a BACKGROUND TASK EXECUTOR: nobody sees ' +
  'this text while the task runs and there is no one to reply to it - it is ' +
  'stored verbatim as the task result. Do the work now using the tools in ' +
  'your registry, then report only what actually happened (what you called, ' +
  'what came back). If one detail is genuinely missing, call ' +
  'ask_for_clarification instead. If your previous message really was the ' +
  'complete final result and no tool was needed, repeat it as your answer.';

/** How many times a single task may be pushed back before its answer stands. */
const MAX_NO_WORK_NUDGES = 2;

/**
 * Result of a task-tier call. Either completed (final assistant text +
 * the whole conversation buffer) or paused (the LLM called the
 * `ask_for_clarification` tool; the conversation is captured so the task
 * can resume from this exact point when the user replies).
 */
export type TaskCallResult =
  | { kind: 'completed'; text: string; conversation: LLMMessage[] }
  | { kind: 'paused'; question: string; conversation: LLMMessage[] };

/** Prefix of a turn mark recording an intent the person did not approve (Q-08). */
const DECLINED_INTENT = 'declined-intent:';

/**
 * Whether a role's tool entry -- a category or, since #1314, one tool by
 * name -- is within `entries`: the same entry, or a named tool whose
 * category `entries` allows.
 */
function withinToolEntries(entries: readonly string[], entry: string): boolean {
  return entries.includes(entry) || BUILTIN_TOOLS.some((t) => t.name === entry && entries.includes(t.category));
}

export class AgentOrchestrator {
  private hierarchy: AgentHierarchy;
  private llmManager: LLMManager | null;
  private toolRegistry: ToolRegistry | null;

  // Authority engine components
  private authorityEngine: AuthorityEngine | null = null;
  private approvalManager: ApprovalManager | null = null;
  private deferredExecutor: DeferredExecutor | null = null;
  /** Runs the approved calls of a watched turn (setWatchedExecutor). It makes no other turn wait. */
  private watchedExecutor: DeferredExecutor | null = null;
  private auditTrail: AuditTrail | null = null;
  private emergencyController: EmergencyController | null = null;
  private temporaryGrants: Map<string, ActionCategory[]> = new Map();
  private onApprovalNeeded: ((request: ApprovalRequest) => void) | null = null;
  private onApprovalWithdrawn: ((request: ApprovalRequest) => void) | null = null;
  /** Per-orchestrator restrictions passed into every authority check. */
  private authorityProfile: AuthorityProfile | null = null;
  /** Taint gating config (main agent); null = off. */
  private taintGating: TaintGating | null = null;
  /**
   * Per-turn taint. Each turn owns a Set that executeTool enters via
   * AsyncLocalStorage, so concurrent turns (a Telegram message alongside a
   * dashboard stream, two dispatched tasks) neither see nor reset each
   * other's taint, and a tool running inside the turn (delegate_task) can
   * read the parent turn's taint through getEffectiveProfile().
   */
  private taintStore = new AsyncLocalStorage<Set<string>>();
  /** Logged once: tools ran with no authority engine wired (tests, embedded use). */
  private warnedNoAuthority = false;
  /**
   * Grow-only tool exposure, one ledger per conversation (keyed by agent id).
   * Empty and inert unless the relevance filter is switched on.
   */
  private exposureLedgers = new Map<string, ToolExposureLedger>();
  private conversationLedgers = new Map<string, ToolExposureLedger>();
  /**
   * Provider entries from the post-DB-merge `llm` config, for model-class
   * eligibility. Absent is safe: the classifier then reads a provider's KIND
   * from its NAME, which is correct for the canonical entries and fails
   * closed (ineligible, so unfiltered) for custom-named ones.
   */
  private toolFilterProviders: Record<string, LLMProviderEntry | undefined> | undefined;

  constructor() {
    this.hierarchy = new AgentHierarchy();
    this.llmManager = null;
    this.toolRegistry = null;
  }

  setLLMManager(llm: LLMManager): void {
    this.llmManager = llm;
  }

  getLLMManager(): LLMManager | null {
    return this.llmManager;
  }

  setToolRegistry(registry: ToolRegistry): void {
    this.toolRegistry = registry;
  }

  getToolRegistry(): ToolRegistry | null {
    return this.toolRegistry;
  }

  /**
   * Public tool schema for realtime voice sessions. Same shared `LLMTool[]`
   * the text providers consume (decision #3 — single source of truth).
   */
  getRealtimeTools(): LLMTool[] {
    if (!this.toolRegistry || this.toolRegistry.count() === 0) return [];
    // Routed through the same gate as every other call site so the decision
    // is explicit and testable rather than realtime simply being forgotten
    // the way it was in #475 -- but the gate always says no here. A realtime
    // session's tools are fixed when buildSessionUpdate runs, so a filter
    // would break per-turn re-filtering AND the escape hatch at once:
    // `discover_tools` could not take effect, because the session's tool
    // list cannot change. A dead-end hatch is worse than no filter.
    return realtimeToolDecision(this.toolRegistry.list()).tools.map(toolDefToLLMTool);
  }

  /**
   * Provider entries for model-class eligibility. Called by the daemon after
   * the DB merge; also re-callable on an `llm` hot reload, since the tier
   * map and the provider set can both change under a running orchestrator.
   */
  setToolFilterProviders(providers: Record<string, LLMProviderEntry | undefined> | undefined): void {
    this.toolFilterProviders = providers;
  }

  /**
   * The same provider entries, for the sub-agent launchers to hand to
   * `runSubAgent`. Without them the sub-agent gate falls back to reading
   * the provider NAME as its kind, so a custom-named ollama provider is
   * never eligible there -- safe, but the call sites then disagree.
   */
  getToolFilterProviders(): Record<string, LLMProviderEntry | undefined> | undefined {
    return this.toolFilterProviders;
  }

  // --- Authority setters ---

  setAuthorityEngine(engine: AuthorityEngine): void {
    this.authorityEngine = engine;
  }

  setApprovalManager(manager: ApprovalManager): void {
    this.approvalManager = manager;
  }

  /**
   * Enables inline approval execution: the authority gate blocks on the
   * user's decision and runs the approved tool itself, so the result flows
   * back through the task loop instead of a detached notification.
   */
  setDeferredExecutor(executor: DeferredExecutor): void {
    this.deferredExecutor = executor;
  }

  /**
   * For a turn that is watched step by step (`hold.watched` in
   * processMessage): each of its calls that needs a yes waits for it here,
   * runs when it is given, and its result goes back into the turn. Unlike
   * setDeferredExecutor it changes no other turn: one that is not watched
   * still gets AWAITING_APPROVAL at once and goes on.
   */
  setWatchedExecutor(executor: DeferredExecutor): void {
    this.watchedExecutor = executor;
  }

  setAuditTrail(trail: AuditTrail): void {
    this.auditTrail = trail;
  }

  setEmergencyController(controller: EmergencyController): void {
    this.emergencyController = controller;
  }

  setApprovalCallback(cb: (request: ApprovalRequest) => void): void {
    this.onApprovalNeeded = cb;
  }

  /** Told when a card is withdrawn because its task was cancelled, so the dashboard drops it (Q-08). */
  setApprovalWithdrawnCallback(cb: (request: ApprovalRequest) => void): void {
    this.onApprovalWithdrawn = cb;
  }

  /**
   * Restrictions layered on the shared engine for THIS orchestrator only.
   * The engine and its config stay the single source of truth (dashboard
   * edits, overrides, emergency state all still apply); the profile can only
   * tighten the outcome. Pass null to clear.
   */
  setAuthorityProfile(profile: AuthorityProfile | null): void {
    this.authorityProfile = profile;
  }

  getAuthorityProfile(): AuthorityProfile | null {
    return this.authorityProfile;
  }

  /**
   * Audit-trail name. Both orchestrators run the same role, so the profile
   * label is what tells a background-originated action from a chat one.
   */
  private auditAgentName(roleName: string): string {
    const label = this.authorityProfile?.label;
    return label ? `${roleName} (${label})` : roleName;
  }

  // --- Taint gating ---

  /** Enable or disable taint gating; see src/authority/taint-gating.ts. */
  setTaintGating(gating: TaintGating | null): void {
    this.taintGating = gating;
  }

  /**
   * The taint set of the turn or realtime voice session currently executing.
   * Outside both there is no taint to read and nowhere to keep it: a fresh
   * empty set, so a background or workflow path neither inherits marks a voice
   * session read nor leaves its own for one to find (#928).
   */
  private currentTaint(): Set<string> {
    return this.taintStore.getStore() ?? new Set<string>();
  }

  /** Sources of outside content read so far in the calling turn (or voice session). */
  getTurnTaint(): ReadonlySet<string> {
    return new Set([...this.currentTaint()].filter((mark) => !mark.startsWith(DECLINED_INTENT)));
  }

  /**
   * Sources of outside content a realtime voice session has read, for a check
   * made outside its tool calls (a dashboard room action the session asked
   * for, #973).
   */
  getRealtimeSessionTaint(session: RealtimeTaint): ReadonlySet<string> {
    return new Set([...session.marks].filter((mark) => !mark.startsWith(DECLINED_INTENT)));
  }

  /**
   * An intent the person did not approve (`request_approval` denied, expired
   * or unanswered) governs its category for the rest of the turn: a later
   * call in it needs its own approval, so a denial cannot be walked around
   * through a tool the level allows (Q-08). Kept in the turn's taint set
   * under a prefix, which gives it exactly the turn's lifetime.
   */
  private noteDeclinedIntent(category: unknown): void {
    // Trimmed as request_approval trims it, so the card and the rule agree.
    const trimmed = typeof category === 'string' ? category.trim() : category;
    if (isActionCategory(trimmed)) this.currentTaint().add(`${DECLINED_INTENT}${trimmed}`);
  }

  /** The categories an unapproved intent governs in the current turn or session (Q-08). */
  private declinedIntentCategories(): Set<string> {
    return new Set([...this.currentTaint()].filter((mark) => mark.startsWith(DECLINED_INTENT))
      .map((mark) => mark.slice(DECLINED_INTENT.length)));
  }

  private noteTaint(toolName: string, category: string | undefined): void {
    if (isTaintSourceTool(toolName, category)) this.currentTaint().add(toolName);
  }

  /**
   * Static profile plus, while the calling turn is tainted, the taint
   * profile. Tighten-only. Public so tools that spawn sub-agents inside a
   * turn (delegate_task, manage_agents) can hand the sub-agent the same
   * restrictions the parent is under.
   */
  getEffectiveProfile(): AuthorityProfile | null {
    const marks = [...this.currentTaint()];
    const sources = new Set(marks.filter((mark) => !mark.startsWith(DECLINED_INTENT)));
    const declined = marks.filter((mark) => mark.startsWith(DECLINED_INTENT))
      .map((mark) => mark.slice(DECLINED_INTENT.length) as ActionCategory);
    const declinedProfile: AuthorityProfile | null = declined.length
      ? { label: 'an intent the user did not approve this turn', governed_categories: declined }
      : null;
    return mergeProfiles(mergeProfiles(this.authorityProfile, taintProfile(this.taintGating, sources)), declinedProfile);
  }

  // --- Accessors for tools that run sub-agents ---

  getAuthorityEngine(): AuthorityEngine | null {
    return this.authorityEngine;
  }

  getAuditTrail(): AuditTrail | null {
    return this.auditTrail;
  }

  getEmergencyController(): EmergencyController | null {
    return this.emergencyController;
  }

  getTemporaryGrants(): Map<string, ActionCategory[]> {
    return this.temporaryGrants;
  }

  getTaintGating(): TaintGating | null {
    return this.taintGating;
  }

  /**
   * Grant a temporary permission to a specific agent (for parent escalation).
   */
  grantTemporary(agentId: string, action: ActionCategory): void {
    const existing = this.temporaryGrants.get(agentId) ?? [];
    if (!existing.includes(action)) {
      existing.push(action);
      this.temporaryGrants.set(agentId, existing);
    }
  }

  /**
   * Revoke a temporary permission from an agent.
   */
  revokeTemporary(agentId: string, action: ActionCategory): void {
    const existing = this.temporaryGrants.get(agentId);
    if (existing) {
      this.temporaryGrants.set(agentId, existing.filter(a => a !== action));
    }
  }

  /**
   * Clear all temporary grants for an agent (called when task completes).
   */
  clearTemporaryGrants(agentId: string): void {
    this.temporaryGrants.delete(agentId);
  }

  /**
   * Create the primary agent from a role.
   * No inline system prompt — the AgentService builds a rich dynamic prompt each turn.
   */
  createPrimary(role: RoleDefinition): AgentInstance {
    const existing = this.hierarchy.getPrimary();
    if (existing) {
      throw new Error('Primary agent already exists. Terminate it first.');
    }

    const agent = new AgentInstance(role);
    this.hierarchy.addAgent(agent);
    return agent;
  }

  /**
   * What the lifecycle gate needs from this orchestrator; see lifecycle-gate.ts.
   * `restrictions` are the acting sub-agent's, tightening the live profile.
   */
  private lifecycleDeps(restrictions: AuthorityProfile | null = null): LifecycleGateDeps {
    return {
      engine: this.authorityEngine,
      approvalManager: this.approvalManager,
      auditTrail: this.auditTrail,
      emergency: this.emergencyController,
      toolRegistry: this.toolRegistry,
      temporaryGrants: this.temporaryGrants,
      profile: tighten(this.getEffectiveProfile(), restrictions),
      onApprovalNeeded: this.onApprovalNeeded,
      auditName: (roleName) => this.auditAgentName(roleName),
    };
  }

  /**
   * Restrictions an agent started by a sub-agent carries for life (#1014):
   * the profile its caller ran under and the taint its caller had read, as
   * of the spawn. Keyed by agent id, removed when the agent is.
   */
  private inheritedRestrictions = new Map<string, AuthorityProfile>();

  /**
   * The roles whose restrictive overrides bind an agent (#1043): the role of
   * every agent that started it, directly or through agents of its own, and
   * of its hierarchy parent. Kept as role ids and read against the engine
   * whenever a run starts or a lifecycle decision is made, so an override the
   * owner adds later applies from the agent's next run; a run already going
   * keeps the profile it started with, and Pause is the immediate lever. One
   * the owner removes later stops binding an agent the primary or the
   * dashboard started from its next run, but NOT one a sub-agent started:
   * that agent also inherited its caller's restrictions as of the spawn
   * (`inheritedRestrictions`), which carried the override then, and keeps
   * them for its life. Removed when the agent is.
   */
  private starterRoles = new Map<string, string[]>();

  /** Who started each agent: the agent that asked, else its hierarchy parent (#1044). */
  private startedBy = new Map<string, string>();

  /** Told the id of every agent removed, so state kept elsewhere goes with it (#1044). */
  private reapListeners = new Set<(agentId: string) => void>();

  onAgentReaped(listener: (agentId: string) => void): () => void {
    this.reapListeners.add(listener);
    return () => { this.reapListeners.delete(listener); };
  }

  /**
   * Whether whoever is acting may read `agentId`'s status, tasks and results
   * (#1044). Nobody but the primary or the person acting: yes, everything. A
   * sub-agent: only itself and the agents it started, directly or through
   * agents of its own. A call that has returned, or an agent that is gone,
   * reads nothing.
   */
  mayInspectAgent(agentId: string): boolean {
    const acting = actingAgent();
    if (!acting) return true;
    if (acting.settled || !this.hierarchy.getAgent(acting.agentId)) return false;
    const seen = new Set<string>();
    for (let id: string | undefined = agentId; id !== undefined && !seen.has(id); id = this.startedBy.get(id)) {
      if (id === acting.agentId) return true;
      seen.add(id);
    }
    return false;
  }

  /**
   * The deny and requires-approval overrides scoped to a role that started
   * `agentId`, as a profile (#1043, owner decision): a deny becomes a denied
   * category and a requires-approval a governed one. An allow is never
   * carried, so this only tightens, and a profile is applied after the
   * child's own decision, so it wins over the child's role-specific allow.
   * Global overrides are not carried here: the engine already applies them to
   * every role.
   */
  private roleOverrideRestrictions(agentId: string): AuthorityProfile | null {
    return this.restrictiveRoleOverrides(this.starterRoles.get(agentId) ?? []);
  }

  /** The deny and requires-approval overrides scoped to any of `roles`, as a profile. */
  private restrictiveRoleOverrides(roles: readonly string[]): AuthorityProfile | null {
    if (!roles.length || !this.authorityEngine) return null;
    const binding = this.authorityEngine.getConfig().overrides
      .filter((o) => o.role_id !== undefined && roles.includes(o.role_id) && (!o.allowed || o.requires_approval));
    if (binding.length === 0) return null;
    const denied = [...new Set(binding.filter((o) => !o.allowed).map((o) => o.action))];
    const governed = [...new Set(binding.filter((o) => o.allowed && o.requires_approval).map((o) => o.action))];
    const from = [...new Set(binding.map((o) => o.role_id!))];
    return {
      label: `an override on a role above it (${from.join(', ')})`,
      ...(governed.length ? { governed_categories: governed } : {}),
      ...(denied.length ? { denied_categories: denied } : {}),
    };
  }

  /**
   * The sub-agent whose tool call is running, and the restrictions it is
   * under: the profile its run was given, and its taint judged by THIS
   * orchestrator's taint gating, whether or not its own run gates on taint
   * (every run started here does, and a workflow delegation does since
   * #1041; an embedded caller may not). Null when nobody but the primary or
   * the person is acting.
   *
   * Also carried since #1043: the deny and requires-approval overrides the
   * owner scoped to the role of an agent that started this one
   * (`roleOverrideRestrictions`). Never an allow. What is carried is
   * everything the caller's run is restricted by as a profile, plus its
   * level and tools.
   */
  private actingCaller(action: LifecycleAction, subject: string): { agent: AgentInstance; restrictions: AuthorityProfile | null } | null {
    const acting = actingAgent();
    if (!acting) return null;
    // Fail closed: an act asked for by a call that has returned, or by an
    // agent that is gone, is nobody's. Never the primary's. Audited as the
    // gate audits its own refusals, under the id that asked.
    const agent = acting.settled ? undefined : this.hierarchy.getAgent(acting.agentId);
    if (!agent) {
      try {
        this.auditTrail?.log({ agent_id: acting.agentId, agent_name: this.auditAgentName('sub-agent'),
          tool_name: `${action}(${subject})`, action_category: action, authority_decision: 'denied', executed: false });
      } catch (err) {
        console.warn(`[Lifecycle] could not audit ${action}(${subject}):`, err instanceof Error ? err.message : err);
      }
      throw new AgentLifecycleRefusal(action, 'denied', acting.settled
        ? 'The tool call that asked for this has already finished, so nothing was done.'
        : 'The agent that asked for this is no longer running, so nothing was done.');
    }
    return { agent, restrictions: tighten(acting.profile, this.roleOverrideRestrictions(agent.id),
      taintProfile(this.taintGating, new Set(acting.taint))) };
  }

  /**
   * The profile an agent's run is restricted by: the live effective profile,
   * what the agent inherited from a sub-agent that started it, and, when a
   * sub-agent is the one asking for this run (a `delegate_task` it made, a
   * task it assigns), that sub-agent's restrictions. Tighten-only, so a run
   * never has fewer restrictions than whoever asked for it (#1014).
   */
  getProfileFor(agentId: string): AuthorityProfile | null {
    // An assign is gated as a start (`manageAgentsGate`), so it is refused as one.
    const caller = this.actingCaller('spawn_agent', this.hierarchy.getAgent(agentId)?.agent.role.id ?? agentId);
    // And a sub-agent asking for this run binds it by its OWN role's
    // overrides too (#1043 review): a task it assigns to an agent somebody
    // else started would otherwise run free of them. On a spawn the actor's
    // role is in the child's starter roles already; this is for an assign.
    return tighten(this.getEffectiveProfile(), this.inheritedRestrictions.get(agentId) ?? null,
      this.roleOverrideRestrictions(agentId), caller?.restrictions ?? null,
      caller ? this.restrictiveRoleOverrides([caller.agent.agent.role.id]) : null);
  }

  /**
   * Why the acting sub-agent may not direct `agentId` (give it a task), or
   * null when it may (#1014). It may direct only an agent it could have
   * started itself: one below its level, with no tool it lacks and every tool
   * it is denied also denied. Otherwise a task it wrote would run with more
   * authority than it has. Null when no sub-agent is acting.
   */
  delegationShortfall(agentId: string): string | null {
    const target = this.hierarchy.getAgent(agentId);
    const caller = this.actingCaller('spawn_agent', target?.agent.role.id ?? agentId);
    if (!caller || !target) return null;
    const mine = caller.agent.agent.authority;
    const theirs = target.agent.authority;
    const extra = theirs.allowed_tools.filter((t) => !withinToolEntries(mine.allowed_tools, t));
    const undenied = mine.denied_tools.filter((t) => !theirs.denied_tools.includes(t));
    if (theirs.max_authority_level < mine.max_authority_level && extra.length === 0 && undenied.length === 0) return null;
    const why = theirs.max_authority_level >= mine.max_authority_level
      ? `level ${theirs.max_authority_level}, not below ${mine.max_authority_level}`
      : extra.length > 0 ? `the tools ${extra.join(', ')}` : `the tools ${undenied.join(', ')} it is denied`;
    return `${target.agent.role.name} has more authority than ${caller.agent.agent.role.name}, the agent asking (${why}); `
      + 'a sub-agent can only give tasks to agents it could have started itself.';
  }

  /**
   * Spawn a sub-agent under a parent.
   *
   * This is the SINK for starting an agent, so it is where the gate lives
   * (#932), not at each path that reaches it: the tool layer, the dashboard
   * spawn dialog, the pebble's voice fast path, a workflow step. See
   * lifecycle-gate.ts for what is decided. The authority engine is the PRIME
   * decider: the user's explicit configuration wins over the role-derived
   * capability flag in BOTH directions, and the flag is only the fallback when
   * no engine is wired (tests, embedded use).
   *
   * A decision that needs approval is satisfied only by an approval already
   * given for this act (the tool layer's card, run inside its scope). Otherwise
   * it throws `AgentLifecycleRefusal`, after raising a card for `via` when the
   * caller supplied the call that redoes the spawn once approved.
   */
  spawnSubAgent(
    parentId: string,
    role: RoleDefinition,
    opts?: { memory_scope?: string[]; via?: LifecycleVia }
  ): AgentInstance {
    const parent = this.hierarchy.getAgent(parentId);
    if (!parent) {
      throw new Error(`Parent agent not found: ${parentId}`);
    }

    // Who is asking (#1014). A sub-agent's tool call names its agent: the
    // spawn is judged as that agent, under its restrictions and taint, and
    // the child is capped by it as well as by `parent`, so whatever parent a
    // tool names, the child never has more than the agent that asked for it.
    // `parent` stays the hierarchy parent: the child's lifetime and who it
    // reports to are unchanged, only its authority is bounded.
    const caller = this.actingCaller('spawn_agent', role.id);
    const actor = caller?.agent ?? parent;
    // And no deferred card for it: one runs later with nobody acting, as the
    // primary, so approving it would start the child with the primary's
    // authority. A sub-agent's spawn that needs approval takes the approval
    // its own call was made under (a workflow per-call card), or is refused.
    const via = caller && opts?.via ? { toolName: opts.via.toolName } : opts?.via;
    const recordSpawn = gateLifecycle(this.lifecycleDeps(caller?.restrictions ?? null), {
      action: 'spawn_agent', actor, subject: role.id, via,
    }, {
      // Both: a sub-agent cannot spawn where the parent's role could not.
      allowed: parent.agent.authority.can_spawn_children && actor.agent.authority.can_spawn_children,
      message: `Agent role "${actor.agent.role.id}" cannot spawn sub-agents: the role declares neither the "delegation" tool nor any sub_roles. Add "delegation" to the role's tools list to enable delegation.`,
    });

    // Create child agent with reduced authority: below both the hierarchy
    // parent and the agent that asked.
    const bounds = [parent.agent.authority, actor.agent.authority];
    const childAuthority = {
      max_authority_level: Math.min(role.authority_level, ...bounds.map((b) => b.max_authority_level - 1)),
      // An entry is a category or, since #1314, one tool by name: a named
      // tool is within a bound that allows it by name or allows its category.
      allowed_tools: role.tools.filter((tool) => bounds.every((b) => withinToolEntries(b.allowed_tools, tool))),
      denied_tools: [...new Set(bounds.flatMap((b) => b.denied_tools))],
      max_token_budget: Math.floor(Math.min(...bounds.map((b) => b.max_token_budget)) / 2),
      can_spawn_children: canSpawnChildren(role),
    };

    const agent = new AgentInstance(role, {
      parent_id: parentId,
      authority: childAuthority,
      memory_scope: opts?.memory_scope ?? [],
    });

    this.hierarchy.addAgent(agent);
    // Every run the child ever makes is restricted by what its caller was
    // (`getProfileFor`), including a task the primary assigns it later.
    const inherited = tighten(caller?.restrictions ?? null, this.inheritedRestrictions.get(actor.id) ?? null);
    if (inherited) this.inheritedRestrictions.set(agent.id, inherited);
    // And by the overrides on the role of whoever started it, and on every
    // role above that one (#1043): the agent that asked and the hierarchy
    // parent, as the child's authority is capped by both.
    const starters = [...new Set([actor, parent].flatMap((a) => [...(this.starterRoles.get(a.id) ?? []), a.agent.role.id]))];
    this.starterRoles.set(agent.id, starters);
    this.startedBy.set(agent.id, actor.id);
    recordSpawn();

    // Add system message with role context for sub-agents. Communication
    // style is optional - only inject the line when the role declares one.
    const styleLine = role.communication_style
      ? `\n\nCommunication style: ${role.communication_style.tone} tone, ${role.communication_style.verbosity} verbosity, ${role.communication_style.formality} formality.`
      : '';
    agent.addMessage(
      'system',
      `You are ${role.name}, spawned by ${parent.agent.role.name}. ${role.description}\n\nResponsibilities:\n${role.responsibilities.map((r) => `- ${r}`).join('\n')}\n\nYou report to: ${parent.agent.role.name}.${styleLine}`,
    );

    return agent;
  }

  /**
   * Stops the background task loops an agent is running; set by the agent
   * service, which owns the task manager. Without it a terminated agent's loop
   * kept calling the model until it finished (#963).
   */
  private taskCanceller: ((agentId: string) => void) | null = null;

  setTaskCanceller(cancel: ((agentId: string) => void) | null): void {
    this.taskCanceller = cancel;
  }

  /**
   * Stop an agent at someone's request: the SINK for stopping one (#963),
   * gated as `terminate_agent` for the agent asking (the primary). A hard deny
   * throws; a decision that needs approval is satisfied only by a card already
   * approved for this act, otherwise a card is raised for `via` and this throws
   * `AgentLifecycleRefusal`. When it goes ahead, the agent's running task loops
   * are aborted, not just its record removed.
   *
   * Cleanup of an agent the caller itself spawned and whose run is over is
   * `reapAgent`, which is not a decision anyone needs to approve.
   */
  terminateAgent(agentId: string, opts?: { via?: LifecycleVia }): void {
    const agent = this.hierarchy.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    // Judged as the sub-agent asking, when one is (#1014), under its
    // restrictions; otherwise as the primary, for the person. Unlike a spawn,
    // a sub-agent's stop keeps its deferred card and may name any managed
    // agent: a stop takes authority away rather than exercising it, it is the
    // safety lever #963 keeps reachable, and the card names the exact agent
    // and task and runs nothing but that stop, so running it later as the
    // primary widens nothing. A deny still refuses before any card.
    const caller = this.actingCaller('terminate_agent', agent.agent.role.id);
    const actor = caller?.agent ?? this.getPrimary() ?? agent;
    const recordStop = gateLifecycle(this.lifecycleDeps(caller?.restrictions ?? null), {
      action: 'terminate_agent', actor, subject: agent.agent.role.id, via: opts?.via,
    }, { allowed: true, message: '' });
    this.reapAgent(agentId);
    recordStop();
  }

  /**
   * Raise a card to stop `agentId` without stopping it, whatever the engine
   * would allow: voice may stop an agent only through a card (#963). Returns
   * the request; throws `AgentLifecycleRefusal` on a hard deny or when there
   * is nobody to ask.
   */
  requestTerminationApproval(agentId: string, via: Required<LifecycleVia>): ApprovalRequest {
    const agent = this.hierarchy.getAgent(agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    return askLifecycleApproval(this.lifecycleDeps(), {
      action: 'terminate_agent', actor: this.getPrimary() ?? agent, subject: agent.agent.role.id, via,
    });
  }

  /**
   * Remove an agent and its children, aborting any task loop they run. Not
   * gated: for an agent the caller spawned itself and has finished with
   * (delegate_task, a workflow delegation, shutdown). Anything stopping an
   * agent on someone's behalf goes through `terminateAgent`.
   */
  reapAgent(agentId: string): void {
    const agent = this.hierarchy.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }

    // Recursively terminate children first
    const children = this.hierarchy.getChildren(agentId);
    for (const child of children) {
      this.reapAgent(child.id);
    }

    try {
      this.taskCanceller?.(agentId);
    } catch (err) {
      console.warn(`[Orchestrator] could not cancel the tasks of ${agentId}:`, err instanceof Error ? err.message : err);
    }

    // Terminate this agent
    agent.terminate();
    this.hierarchy.removeAgent(agentId);
    // The exposure ledger is keyed by agent id and only ever grows, so a
    // terminated agent's entry would otherwise sit in the map for the life
    // of the process.
    this.exposureLedgers.delete(agentId);
    this.inheritedRestrictions.delete(agentId);
    this.starterRoles.delete(agentId);
    this.startedBy.delete(agentId);
    for (const listener of this.reapListeners) {
      try {
        listener(agentId);
      } catch (err) {
        console.warn(`[Orchestrator] a reap listener failed for ${agentId}:`, err instanceof Error ? err.message : err);
      }
    }
  }

  getPrimary(): AgentInstance | undefined {
    return this.hierarchy.getPrimary();
  }

  getAgent(agentId: string): AgentInstance | undefined {
    return this.hierarchy.getAgent(agentId);
  }

  getAllAgents(): AgentInstance[] {
    return this.hierarchy.getAllAgents();
  }

  getHierarchy(): AgentHierarchy {
    return this.hierarchy;
  }

  /**
   * Process a user message through the primary agent (non-streaming).
   * Includes the tool execution loop: LLM → tool_calls → execute → re-call → repeat.
   *
   * @param tier Which task tier runs the LLM call (default 'medium' for
   *   classic mode). Conv-tier delegation passes through with the requested
   *   tier so delegated work uses the full primary tool registry on the
   *   chosen model.
   * @param subsystem Usage-tracking label for the tier call.
   */
  async processMessage(
    systemPrompt: string | SystemPromptParts,
    message: string,
    tier: Tier = 'medium',
    subsystem: string = 'chat_orchestrator',
    // Tools this KIND of turn does not have, for the whole turn. Same
    // contract as `streamMessage`: passed, never stored, because one
    // orchestrator serves every caller. This is the loop a commitment
    // executed later runs in (daemon/commitment-executor.ts via
    // BackgroundAgentService), which is how a commitment written in a site
    // chat gets its originating scope back (#571).
    scope?: TurnToolScope | null,
    // A conversation of the caller's own instead of the primary agent's
    // history (#884). An external channel passes each sender's thread here:
    // the primary history is the one the dashboard chat writes, so a stranger
    // messaging the bot read the owner's dashboard conversation. The thread
    // is read, never written: the caller persists the turn itself.
    // `untrustedSources` seed the turn's taint, as streamMessage's do: a
    // message the owner forwarded is outside content from the start (#1155).
    thread?: { history: LLMMessage[]; untrustedSources?: string[] } | null,
    // This chat's taint carry-over (agents/turn-taint-carry.ts): the turn's
    // taint set comes from it, so a bare "yes" after a tainted turn starts
    // tainted. The caller closes it when the turn ends.
    carry?: TurnTaintLink | null,
    // A turn whose permission to send can lapse mid-turn (screen-derived
    // background research once awareness is turned off, #1314 follow-up):
    // `llm` replaces the manager for this turn's model calls (a held client
    // refuses them itself), and `checkpoint` is asked before each tool run
    // and throws to end the turn. Passed, never stored, like `scope`.
    //
    // `signal` and `watched`: a turn the person watches step by step and can
    // stop (a colleague's request that asks for something to be done,
    // daemon/notch-peers.ts). Each call that needs a yes waits for it and
    // runs inside the turn, a call that is waiting when the signal goes is
    // withdrawn, and none is ever left behind to be approved later.
    hold?: { llm?: Pick<LLMManager, 'chatTier'>; checkpoint?: () => void; signal?: AbortSignal; watched?: boolean } | null,
  ): Promise<string> {
    const primary = this.getPrimary();
    if (!primary) {
      throw new Error('No primary agent exists. Create one first.');
    }
    const ownThread = thread ?? null;

    // A message from the user is the turn boundary for taint gating: this
    // turn's reads gate this turn's later calls and nothing else, unless the
    // message is a bare "yes" to a tainted turn (agents/turn-taint-carry.ts).
    // The thread's untrusted sources join the same set, so they are recorded
    // in the carry too: a bare yes after a forward stays tainted (#1155).
    const turnTaint = carry?.open() ?? new Set<string>();
    noteMemoryTaint(turnTaint);
    for (const source of ownThread?.untrustedSources ?? []) turnTaint.add(source);
    // The browser snapshots THIS loop reads (remote #827, local #1161), entered around each of its tool
    // calls, so a browser card it raises binds the snapshot it read and not
    // the newest one another channel or the voice route took (#827,
    // actions/tools/snapshot-read-log.ts).
    const turnReads = newSnapshotReadLog();
    const turnScope = scope ?? null;

    // Add user message to persistent history
    if (!ownThread) primary.addMessage('user', message);

    // If no LLM manager, return placeholder
    if (!this.llmManager) {
      const response = `[No LLM configured] Received: ${message}`;
      if (!ownThread) primary.addMessage('assistant', response);
      return response;
    }

    // Build local messages array for this turn (system + history)
    const messages: LLMMessage[] = [
      ...toSystemMessages(systemPrompt),
      ...(ownThread ? [...ownThread.history, { role: 'user' as const, content: message }] : primary.getMessages()),
    ];

    // Decided once for the turn and held across the loop. Recomputing per
    // iteration would invalidate the provider's cached prefix every time,
    // because the tool list sits at the head of it.
    const ledger = this.ledgerFor(primary.id);
    let decided = this.decideTurnTools(messages, tier, ledger, undefined, turnScope);
    let tools = decided.llm;
    let finalText = '';
    let answered = false;

    const llm = hold?.llm ?? this.llmManager;

    // Tool execution loop
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      const llmResponse: LLMResponse = await llm.chatTier(tier, subsystem, messages, { tools });

      if (llmResponse.finish_reason === 'tool_use' && llmResponse.tool_calls.length > 0) {
        // Add assistant message with tool calls to local messages
        messages.push({
          role: 'assistant',
          content: llmResponse.content,
          tool_calls: llmResponse.tool_calls,
        });

        // Execute each tool and add results
        let widened = false;
        for (const tc of llmResponse.tool_calls) {
          // Unreadable arguments: answered first, so neither discovery nor an
          // off-list admission nor the tool reads the empty stand-in arguments.
          if (tc.argumentsError !== undefined) {
            messages.push({ role: 'tool', content: malformedArgumentsResult(tc), tool_call_id: tc.id });
            continue;
          }
          const discovery = this.handleDiscoveryCall(tc, decided.exposed, ledger, turnScope);
          if (discovery) {
            widened ||= discovery.grew;
            messages.push({ role: 'tool', content: discovery.result, tool_call_id: tc.id });
            continue;
          }
          // A tool the model was not offered: admitted and recomputed, and
          // not run at all if running it would strand outside content
          // unframed. See interceptOffList.
          const offList = this.handleOffListCall(tc, decided.exposed, ledger, turnScope);
          if (offList) widened = true;
          if (offList?.refusal) {
            messages.push({ role: 'tool', content: offList.refusal, tool_call_id: tc.id });
            continue;
          }
          // Everything the model actually calls stays exposed for the rest
          // of the conversation, so a later turn cannot strip a tool an
          // in-flight task is using.
          this.noteToolUse(ledger, tc.name, turnScope);
          // A tool call's arguments came from this turn's prompt: none runs once the turn may no longer send.
          hold?.checkpoint?.();
          // A turn that is watched step by step runs its calls by a method of its own, so that every call of
          // executeTool still ends in the scope it decided on (actions/tools/tool-scope.test.ts pins that).
          const result = await withSnapshotReadLog(turnReads, () => (hold?.watched === true
            ? this.executeToolWatched(tc, hold.signal, turnTaint, turnScope)
            : this.executeTool(tc, hold?.signal, turnTaint, turnScope)));
          messages.push({
            role: 'tool',
            content: result,
            tool_call_id: tc.id,
          });
          const logStr = typeof result === 'string' ? result.slice(0, 100) : `[${result.length} content blocks]`;
          console.log(`[Orchestrator] Tool ${tc.name} → ${logStr}...`);
          // No document-marker scan here any more. This loop used to regex an
          // HTML comment carrying a document id out of the framed tool result,
          // which read past the untrusted delimiters on purpose and let any
          // page text in a tool result forge a download card (#584). The marker
          // is gone entirely -- see actions/tools/documents.ts for why it was
          // deleted rather than made structural, and for how to add the
          // affordance back (a typed stream event, not a marker in prose).
        }

        // Only a widening justifies recomputing the tool list mid-turn: an
        // admission (the escape hatch would be pointless if the admitted
        // tools only appeared on the next user turn), or a call to a tool
        // the model was not offered (see interceptOffList).
        if (widened) {
          decided = this.decideTurnTools(messages, tier, ledger, undefined, turnScope);
          tools = decided.llm;
        }

        // Continue loop to re-call LLM with tool results
        continue;
      }

      // No tool calls — this is the final response
      finalText = llmResponse.content;

      // Warn on truncation
      if (llmResponse.finish_reason === 'length') {
        finalText += '\n\n[Response was truncated due to output token limits. If you asked for long content, ask to continue or use shorter chunks.]';
      }

      answered = true;
      break;
    }

    // Still calling tools at the limit: say so instead of returning nothing.
    if (!answered) finalText = TOOL_LOOP_STOPPED_TEXT;

    // Add final response to persistent history
    if (!ownThread) primary.addMessage('assistant', finalText);
    return finalText;
  }

  /**
   * Task-tier call with pause/resume semantics. Runs the same tool execution
   * loop as `processMessage`, but:
   *   - Does NOT touch the primary agent's persistent history (task tier
   *     conversations are scoped to a single task, not the global thread).
   *   - Exposes the `ask_for_clarification` tool to the LLM so it can pause
   *     execution and request user input.
   *   - Accepts an optional `history` so a paused task can be resumed by
   *     re-entering the loop with the saved messages + a new user reply.
   *
   * Returns either a completed result (text + final conversation snapshot)
   * or a paused result (the question + the conversation up to the pause).
   * In the paused case, the caller stores the conversation on the task
   * record so a subsequent `resume` can continue from the same buffer.
   */
  async processTaskCall(opts: {
    systemPrompt: string | SystemPromptParts;
    userMessage: string;
    tier: Tier;
    subsystem: string;
    /** When resuming, pass the conversation captured at the pause + the new user reply. */
    history?: LLMMessage[];
    signal?: AbortSignal;
    contextKey?: string;
    /**
     * Opt in to the two anti-announcement layers: TASK_EXECUTOR_FRAMING on
     * the way in, and the bounded NO_WORK_NUDGE push-back when the model
     * still produces final text before any tool has run. Off by default so
     * callers that expect a pure text answer keep their single-call
     * behaviour.
     */
    requireToolUse?: boolean;
    /**
     * Tools this KIND of turn does not have (#571). This is the ROUTER-FIRST
     * path's tool executor: on a hosted install `streamMessage` never runs
     * the loop that #570 threaded the scope through, and everything reaching
     * the registry from a site chat arrives here instead.
     *
     * REQUIRED, like `scope` on `decideTurnTools` and `executeTool` below and
     * for the same reason: this is a public method, and an optional control
     * field means the next caller compiles clean and runs with the full
     * registry. `null` is the explicit "this turn has no scope".
     */
    scope: TurnToolScope | null;
    /**
     * The dispatching turn's taint carry-over (agents/turn-taint-carry.ts):
     * this task's taint set is opened from it, so a task a bare "yes"
     * delegated starts with what the turn before it read, and what this task
     * reads counts toward the turn's record.
     */
    taintCarry?: TurnTaintLink | null;
  }): Promise<TaskCallResult> {
    if (!this.llmManager) {
      return { kind: 'completed', text: '[No LLM configured]', conversation: [] };
    }

    // Decided once, here, and passed down rather than stored: one
    // orchestrator serves every chat, so a field would let a general turn
    // clear a site turn's scope mid-loop (same reason as `streamMessage`).
    const turnScope = opts.scope ?? null;

    // Fresh call or a resume with the user's reply. On a resume the earlier
    // tool results are still in the history, and a page could have said
    // "ask first, then run it", so the taint is rebuilt from the history
    // instead of starting clean.
    const turnTaint = opts.taintCarry?.open() ?? new Set<string>();
    noteMemoryTaint(turnTaint);
    // The browser snapshots THIS loop reads (remote #827, local #1161), entered around each of its tool
    // calls, so a browser card it raises binds the snapshot it read and not
    // the newest one another channel or the voice route took (#827,
    // actions/tools/snapshot-read-log.ts). A resume replays snapshot replies
    // whose generations were not kept across the pause, so a buffer that
    // holds one fails closed until the loop snapshots again.
    const turnReads = newSnapshotReadLog({ resumedWithReads: historyHoldsBrowserRead(opts.history) });
    if (opts.history) seedTaintFromHistory(opts.history, turnTaint, this.toolRegistry);

    // Build the running conversation buffer. On a fresh call: system + user
    // message. On resume: prior conversation + a new user message (the
    // clarification reply).
    //
    // On resume the system messages are REBUILT rather than replayed (#571).
    // The saved buffer used to carry the ones captured at pause time, and this
    // branch never called `toSystemMessages` at all, so everything per-turn in
    // the prompt was frozen at the moment of the pause -- the site block with
    // its repo-written file listing, the scope notice, the clock. The
    // dispatcher now strips system messages before persisting, and they go
    // back on here, in the same position, so the assistant/tool sequence the
    // provider needs is unchanged and the per-turn material is actually per
    // turn. `.filter` covers a buffer persisted by an older build.
    const systemMessages: LLMMessage[] = [
      ...toSystemMessages(opts.systemPrompt),
      ...(opts.requireToolUse
        ? [{ role: 'system', content: TASK_EXECUTOR_FRAMING } satisfies LLMMessage]
        : []),
    ];
    const messages: LLMMessage[] = opts.history
      ? [
          ...systemMessages,
          ...opts.history.filter((m) => m.role !== 'system'),
          { role: 'user', content: opts.userMessage },
        ]
      : [...systemMessages, { role: 'user', content: opts.userMessage }];

    // Include the standard tools plus the special clarification tool.
    //
    // The task path's buffer IS durable -- it is persisted whole onto the
    // task record and replayed as opts.history -- so the ledger can be
    // seeded from it, which restores admissions across a pause/resume.
    //
    // The ledger is the PRIMARY's, not a fresh one per task. This loop is the
    // router-first path's tool executor, and it sees only the user's latest
    // message (the dialogue rides in as system context, which selection does
    // not read), so a fresh ledger per task was #483's mid-task stripping
    // again: task 1 "open example.com" uses browser_navigate, task 2 "now do
    // the same for the second result" is offered none of it. Grow-only, so
    // concurrent tasks sharing it can only widen each other.
    const primaryAgent = this.getPrimary();
    const ledger = opts.contextKey ? this.conversationLedgerFor(opts.contextKey)
      : primaryAgent ? this.ledgerFor(primaryAgent.id) : new ToolExposureLedger();
    // Seeding writes into the long-lived primary ledger, so it follows the
    // same rule as noteToolUse: nothing at all while the filter is off.
    if (getToolFilterPolicy().enabled) {
      // Scope-gated. `seedFromMessages` deliberately DOES seed a
      // NOT_RUN_MARKER refusal -- for an off-list refusal that is right,
      // because the live loop admitted and audited that name. An out-of-scope
      // refusal is the opposite of an admission, and the ledger it would be
      // written into is the PRIMARY's, shared process-wide by every chat, so
      // seeding it would force-offer the tool in the next non-site turn with
      // no audit row anywhere (#571).
      ledger.seedFromMessages(
        opts.history,
        (n) => (this.toolRegistry?.has(n) ?? false) && toolInScope(turnScope, n),
      );
    }
    let decided = this.decideTurnTools(messages, opts.tier, ledger, undefined, turnScope);
    // ask_for_clarification is appended AFTER the filter, and is therefore
    // never part of its accounting. #475's fail-open guard counted it as
    // though it were a registry tool, which is half of why that guard could
    // never fire.
    let tools: LLMTool[] = [...(decided.llm ?? []), ASK_FOR_CLARIFICATION_TOOL];

    let finalText = '';
    // Seeded from the resumed buffer, not 0: a task that ran tools before it
    // paused HAS done work, and the push-back below would otherwise tell it
    // "nothing has been done yet ... do the work now" - an instruction to
    // re-run side-effecting tools it already ran (re-send the mail, re-create
    // the workflow).
    let toolsExecuted = opts.history?.some((m) => m.role === 'tool') ? 1 : 0;
    let nudges = 0;
    let taskAnswered = false;

    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      if (opts.signal?.aborted) {
        return { kind: 'completed', text: finalText, conversation: messages };
      }

      const llmResponse: LLMResponse = await this.llmManager.chatTier(
        opts.tier,
        opts.subsystem,
        messages,
        { tools, signal: opts.signal },
      );
      opts.signal?.throwIfAborted();

      if (llmResponse.finish_reason === 'tool_use' && llmResponse.tool_calls.length > 0) {
        // First, scan tool calls for `ask_for_clarification` - that breaks
        // the loop and returns a paused result without executing anything
        // else in this batch. We DO record the assistant message + the
        // clarification call in the conversation so resume can replay the
        // LLM's "I need more info" turn.
        // A clarification whose arguments did not parse is not a question: it
        // is answered as malformed below, rather than pausing on a made-up one.
        const clarifyCall = llmResponse.tool_calls.find((tc) => tc.name === ASK_FOR_CLARIFICATION_TOOL.name
          && tc.argumentsError === undefined);
        if (clarifyCall) {
          const args = clarifyCall.arguments as { question?: string };
          const question = (args.question ?? '').trim() || 'I need more information to continue.';
          messages.push({
            role: 'assistant',
            content: llmResponse.content,
            tool_calls: llmResponse.tool_calls,
          });
          // The tool result is a stub that says "asked the user" - lets the
          // model see what it asked when it resumes.
          messages.push({
            role: 'tool',
            content: `[Paused: asked user "${question}" - resume will append the user's reply.]`,
            tool_call_id: clarifyCall.id,
          });
          // Every OTHER call in the same batch needs a result too. The
          // assistant message above carries the whole tool_calls array, and
          // a tool_use with no matching tool_result is rejected by the
          // providers when this conversation is replayed on resume. Latent
          // before `discover_tools` existed; likely now, because a confused
          // small model will ask for a tool and say "I need more info" in
          // the same batch.
          for (const other of llmResponse.tool_calls) {
            if (other.id === clarifyCall.id) continue;
            messages.push({
              role: 'tool',
              content: '[Not run: the task paused to ask the user a question first.]',
              tool_call_id: other.id,
            });
          }
          return { kind: 'paused', question, conversation: messages };
        }

        messages.push({
          role: 'assistant',
          content: llmResponse.content,
          tool_calls: llmResponse.tool_calls,
        });

        let widened = false;
        for (const tc of llmResponse.tool_calls) {
          // Unreadable arguments: answered first, before discovery, off-list
          // admission or the tool, and not counted as work done.
          if (tc.argumentsError !== undefined) {
            messages.push({ role: 'tool', content: malformedArgumentsResult(tc), tool_call_id: tc.id });
            continue;
          }
          // Scope-filtered on both: the catalogue must not REVEAL a withheld
          // tool, and the off-list interceptor must not ADMIT one -- an
          // admission adds the name to the shared primary ledger, which
          // force-offers it in every later turn including other chats' (#571).
          const discovery = this.handleDiscoveryCall(tc, decided.exposed, ledger, turnScope);
          if (discovery) {
            widened ||= discovery.grew;
            messages.push({ role: 'tool', content: discovery.result, tool_call_id: tc.id });
            continue;
          }
          const offList = this.handleOffListCall(tc, decided.exposed, ledger, turnScope);
          if (offList) widened = true;
          if (offList?.refusal) {
            messages.push({ role: 'tool', content: offList.refusal, tool_call_id: tc.id });
            continue;
          }
          this.noteToolUse(ledger, tc.name, turnScope);
          // The enforcement point. The candidate set and the discovery
          // catalogue below only decide what is OFFERED; an off-list call to
          // a registered tool is otherwise admitted and RUN, and on a hosted
          // install the filter does not engage at all (the tier models are
          // frontier-vetoed), so this check is the only thing that refuses.
          const result = await withSnapshotReadLog(turnReads, () => this.executeTool(tc, opts.signal, turnTaint, turnScope));
          toolsExecuted++;
          messages.push({
            role: 'tool',
            content: result,
            tool_call_id: tc.id,
          });
        }
        if (widened) {
          decided = this.decideTurnTools(messages, opts.tier, ledger, undefined, turnScope);
          tools = [...(decided.llm ?? []), ASK_FOR_CLARIFICATION_TOOL];
        }
        continue;
      }

      // Final text before anything was actually done - see NO_WORK_NUDGE.
      // Bounded, and only when the caller asked for it: a task that
      // legitimately needs no tools (drafting prose) must still be able to
      // answer in a single call.
      const strandedToolCalls = (llmResponse.tool_calls?.length ?? 0) > 0;
      if (
        opts.requireToolUse
        && toolsExecuted === 0
        && nudges < MAX_NO_WORK_NUDGES
        // Calls the provider reported without a `tool_use` finish reason land
        // here (Gemini marks every function call `STOP` - see its
        // `tool_calls_present`). The model DID call a tool, so telling it that
        // it did not is both false and destructive: the push-back would drop
        // the calls from the buffer it re-sends.
        && !strandedToolCalls
        // A truncated or filtered turn is not an announcement. Nudging burns
        // two more expensive generations and loses the truncation marker
        // appended below.
        && llmResponse.finish_reason !== 'length'
        && llmResponse.finish_reason !== 'error'
      ) {
        nudges++;
        // Only when it actually said something: an empty assistant message is
        // re-sent on the next iteration, and providers reject empty content
        // (AnthropicProvider.convertMessages passes assistant turns through
        // verbatim). Before this loop re-sent the buffer, an empty final
        // message was harmless.
        if (llmResponse.content.trim()) {
          messages.push({ role: 'assistant', content: llmResponse.content });
        }
        messages.push({ role: 'user', content: NO_WORK_NUDGE });
        continue;
      }

      finalText = llmResponse.content;
      if (llmResponse.finish_reason === 'length') {
        finalText += '\n\n[Response was truncated due to output token limits.]';
      }
      messages.push({ role: 'assistant', content: finalText });
      taskAnswered = true;
      break;
    }

    if (!taskAnswered) {
      finalText = TOOL_LOOP_STOPPED_TEXT;
      messages.push({ role: 'assistant', content: finalText });
    }
    return { kind: 'completed', text: finalText, conversation: messages };
  }

  /**
   * Stream one tier call, retrying on `fallbackTier` if the requested tier
   * fails before emitting any content.
   *
   * `streamTier` reports total failure as a terminal `error` event rather than
   * throwing, and it only crosses the provider boundary for errors that name
   * model availability — a "this model does not support images" 400 is not one
   * of them. Combined with `TIER_FALLBACK.conversation` being empty, a
   * conv-tier model that cannot see would otherwise dead-end the caller with
   * no recourse. Retrying only when nothing has been emitted keeps a mid-
   * stream failure honest instead of silently restarting a partial answer.
   */
  private async *streamTierWithFallback(
    tier: Tier,
    fallbackTier: Tier | undefined,
    subsystem: string,
    messages: LLMMessage[],
    options: import('../llm/provider.ts').LLMOptions,
    onFallback?: () => void,
  ): AsyncIterable<LLMStreamEvent> {
    if (!this.llmManager) return;
    if (!fallbackTier || fallbackTier === tier) {
      yield* this.llmManager.streamTier(tier, subsystem, messages, options);
      return;
    }

    let emittedContent = false;
    for await (const event of this.llmManager.streamTier(tier, subsystem, messages, options)) {
      if (event.type === 'error' && !emittedContent) {
        console.warn(
          `[Orchestrator] ${tier} tier failed for ${subsystem} before any output (${event.error}) — retrying on ${fallbackTier}.`,
        );
        onFallback?.();
        yield* this.llmManager.streamTier(fallbackTier, subsystem, messages, options);
        return;
      }
      if (event.type === 'text' || event.type === 'tool_call') emittedContent = true;
      yield event;
    }
  }

  /**
   * Stream a message through the primary agent with tool execution loop.
   * Yields text/tool_call events through all iterations.
   * Only emits 'done' when the final response is complete.
   *
   * @param tier Which tier runs the stream. Defaults to 'medium' — the classic
   *   single-orchestrator mode runs the full ReAct loop here, and that is task
   *   work. Callers that are really carrying a *dialogue* turn (the pebble
   *   image path, which bypasses the conv orchestrator because it has no
   *   image route) pass 'conversation' so those turns bill the chat model
   *   instead of the task model.
   * @param subsystem Usage-tracking label for the tier call.
   * @param fallbackTier Tier to retry on when `tier` dies before producing any
   *   output. Needed because `conversation` has an empty fallback chain — see
   *   streamTierWithFallback().
   */
  async *streamMessage(
    systemPrompt: string | SystemPromptParts,
    message: string | import('../llm/provider.ts').ContentBlock[],
    tier: Tier = 'medium',
    subsystem: string = 'chat_orchestrator_stream',
    fallbackTier?: Tier,
    // Tools this KIND of turn does not have, for the whole turn: the
    // candidate set, the discovery catalogue and dispatch all honour it.
    // Passed rather than stored, like `turnTaint` below, because one
    // orchestrator serves every chat and a field would let a general turn
    // clear a site turn's scope mid-loop (#561).
    scope?: TurnToolScope | null,
    conversation?: { history: LLMMessage[]; contextKey: string; signal: AbortSignal; untrustedSources?: string[] },
    // This chat's taint carry-over, as on processMessage.
    carry?: TurnTaintLink | null,
  ): AsyncIterable<LLMStreamEvent> {
    const primary = this.getPrimary();
    if (!primary) {
      throw new Error('No primary agent exists. Create one first.');
    }

    // A message from the user is the turn boundary for taint gating: this
    // turn's reads gate this turn's later calls and nothing else, unless the
    // message is a bare "yes" to a tainted turn (agents/turn-taint-carry.ts).
    const turnTaint = carry?.open() ?? new Set<string>();
    noteMemoryTaint(turnTaint);
    for (const source of conversation?.untrustedSources ?? []) turnTaint.add(source);
    // The browser snapshots THIS loop reads (remote #827, local #1161), entered around each of its tool
    // calls, so a browser card it raises binds the snapshot it read and not
    // the newest one another channel or the voice route took (#827,
    // actions/tools/snapshot-read-log.ts).
    const turnReads = newSnapshotReadLog();
    // The public entry point may leave the scope out; everything below it
    // requires the decision to be explicit, so it is made once here.
    const turnScope = scope ?? null;

    // Add user message to persistent history
    conversation?.signal.throwIfAborted();
    if (!conversation) primary.addMessage('user', message);

    // If no LLM manager, yield placeholder
    if (!this.llmManager) {
      const stub = typeof message === 'string' ? message : '[image+text content]';
      const response = `[No LLM configured] Received: ${stub}`;
      if (!conversation) primary.addMessage('assistant', response);
      yield { type: 'text', text: response };
      yield {
        type: 'done',
        response: {
          content: response,
          tool_calls: [],
          usage: { input_tokens: 0, output_tokens: 0 },
          model: 'none',
          finish_reason: 'stop',
        },
      };
      return;
    }

    // Build local messages array for this turn
    const messages: LLMMessage[] = [
      ...toSystemMessages(systemPrompt),
      ...(conversation ? [...conversation.history, { role: 'user' as const, content: message }] : primary.getMessages()),
    ];

    // `fallbackTier` MUST reach the gate. It is a caller-supplied retry
    // tier, not a TIER_FALLBACK one -- agent-service passes 'medium' here
    // with tier 'conversation', and TIER_FALLBACK.conversation is
    // deliberately empty. Without it the gate would clear a small local
    // conversation model and then hand the filtered list to the frontier
    // task model the instant the local one died before first output.
    const ledger = conversation ? this.conversationLedgerFor(conversation.contextKey) : this.ledgerFor(primary.id);
    let decided = this.decideTurnTools(messages, tier, ledger, fallbackTier, turnScope);
    let tools = decided.llm;
    const totalUsage = { input_tokens: 0, output_tokens: 0 };
    let finalText = '';
    let responseModel = 'unknown';
    let acknowledgedWork = false;
    let separateNextText = false;
    // Once a tier has proved it cannot handle this conversation, stay off it.
    // The tool loop re-enters the stream per iteration with the SAME messages
    // (image included), so without this a blind conv model would be re-asked —
    // and re-billed — on every iteration.
    let activeTier = tier;

    // Tool execution loop
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      conversation?.signal.throwIfAborted();
      let accumulatedText = '';
      const toolCalls: LLMToolCall[] = [];
      let doneResponse: LLMResponse | null = null;

      // Stream from LLM
      for await (const event of this.streamTierWithFallback(
        activeTier,
        fallbackTier,
        subsystem,
        messages,
        { tools, signal: conversation?.signal },
        () => { activeTier = fallbackTier!; },
      )) {
        conversation?.signal.throwIfAborted();
        if (event.type === 'text') {
          accumulatedText += event.text;
          // Prose written after a tool round is a new paragraph for every chat
          // surface (Brief, dashboard, pebble). The separator is display-only:
          // it goes to clients and the turn's text, never back to the model.
          if (separateNextText && event.text) {
            separateNextText = false;
            if (finalText && !/\n\s*\n$/.test(finalText) && !/^\s*\n\s*\n/.test(event.text)) {
              finalText += '\n\n';
              yield { ...event, text: '\n\n' + event.text };
              continue;
            }
          }
          yield event; // Forward text chunks to client
        } else if (event.type === 'tool_call') {
          toolCalls.push(event.tool_call);
          yield event; // Forward tool_call events to client
        } else if (event.type === 'done') {
          doneResponse = event.response;
          totalUsage.input_tokens += event.response.usage.input_tokens;
          totalUsage.output_tokens += event.response.usage.output_tokens;
          responseModel = event.response.model;
          // Don't yield done yet — may need more iterations
        } else if (event.type === 'error') {
          yield event;
          return;
        }
      }

      // Ensure doneResponse is never null (stream may end without 'done' event)
      if (!doneResponse) {
        doneResponse = {
          content: accumulatedText,
          tool_calls: toolCalls,
          usage: { input_tokens: 0, output_tokens: 0 },
          model: responseModel,
          finish_reason: 'stop',
        };
      }

      // No tool calls — this is the final response
      if (toolCalls.length === 0) {
        finalText += accumulatedText;

        // Check if we stopped due to token limit (truncation)
        const wasLength = doneResponse?.finish_reason === 'length';
        if (wasLength && !finalText.includes('[SYSTEM WARNING')) {
          const truncWarning = '\n\n[Response was truncated due to output token limits. If you asked for long content, ask to continue or use shorter chunks.]';
          finalText += truncWarning;
          yield { type: 'text', text: truncWarning };
        }

        yield {
          type: 'done',
          response: {
            content: finalText,
            tool_calls: [],
            usage: totalUsage,
            model: responseModel,
            finish_reason: wasLength ? 'length' : 'stop',
          },
        };
        // Add final response to persistent history (only user-facing text)
        if (!conversation) primary.addMessage('assistant', finalText);
        return;
      }

      // Tool calls present — execute them
      if (!accumulatedText.trim() && !acknowledgedWork) {
        // Display-only activity narration for a model that called tools
        // silently. It trails a blank line so the answer that follows doesn't
        // run into it, and it stays out of `messages` — the model never said
        // this, and attributing it back to the model would make the next turn
        // reason from words it didn't write.
        const narration = progressAcknowledgement(toolCalls) + '\n\n';
        acknowledgedWork = true;
        yield { type: 'text', text: narration, segmentEnd: true };
        finalText += narration;
      }
      if (accumulatedText.trim()) acknowledgedWork = true;
      finalText += accumulatedText;
      separateNextText = true;

      // Add assistant message with tool calls to local messages
      messages.push({
        role: 'assistant',
        content: accumulatedText,
        tool_calls: toolCalls,
      });

      // Execute each tool and add results
      let widened = false;
      for (const tc of toolCalls) {
        conversation?.signal.throwIfAborted();
        // Unreadable arguments: answered first (see processMessage).
        if (tc.argumentsError !== undefined) {
          messages.push({ role: 'tool', content: malformedArgumentsResult(tc), tool_call_id: tc.id });
          continue;
        }
        const discovery = this.handleDiscoveryCall(tc, decided.exposed, ledger, turnScope);
        if (discovery) {
          widened ||= discovery.grew;
          messages.push({ role: 'tool', content: discovery.result, tool_call_id: tc.id });
          continue;
        }
        const offList = this.handleOffListCall(tc, decided.exposed, ledger, turnScope);
        if (offList) widened = true;
        if (offList?.refusal) {
          messages.push({ role: 'tool', content: offList.refusal, tool_call_id: tc.id });
          continue;
        }
        this.noteToolUse(ledger, tc.name, turnScope);
        const result = await withSnapshotReadLog(turnReads, () => this.executeTool(tc, conversation?.signal, turnTaint, turnScope));
        conversation?.signal.throwIfAborted();
        messages.push({
          role: 'tool',
          content: result,
          tool_call_id: tc.id,
        });
        const logStr = typeof result === 'string' ? result.slice(0, 100) : `[${result.length} content blocks]`;
        console.log(`[Orchestrator] Tool ${tc.name} → ${logStr}...`);
        // The second of the two deleted document-marker scans (#584); see the
        // note in the non-streaming loop above.
      }

      if (widened) {
        decided = this.decideTurnTools(messages, activeTier, ledger, fallbackTier, turnScope);
        tools = decided.llm;
      }

      // Continue loop — will stream next LLM response
    }

    // Limit reached: the turn did not finish, and it is reported as stopped
    // rather than completed. What it already said is kept.
    if (!conversation && finalText.trim()) primary.addMessage('assistant', finalText);
    yield { type: 'error', error: TOOL_LOOP_STOPPED_TEXT, code: 'tool_loop_limit' };
  }

  /**
   * Heartbeat: let the primary agent check for proactive actions.
   */
  async heartbeat(systemPrompt: string): Promise<string | null> {
    const primary = this.getPrimary();
    if (!primary || !this.llmManager) {
      return null;
    }

    const messages: LLMMessage[] = [
      { role: 'system', content: systemPrompt },
      ...primary.getMessages(),
    ];

    const llmResponse: LLMResponse = await this.llmManager.chatTier('medium', 'chat_orchestrator_subagent', messages);

    if (llmResponse.content && llmResponse.content.trim().length > 0) {
      primary.addMessage('assistant', llmResponse.content);
      return llmResponse.content;
    }

    return null;
  }

  // --- Private helpers ---

  /**
   * The grow-only exposure ledger for one conversation.
   *
   * Held here rather than derived from the history because neither
   * `processMessage` nor `streamMessage` persists tool calls at all:
   * `AgentInstance.addMessage` takes only user/assistant/system text, so the
   * assistant-with-tool_calls messages and every tool result live in the
   * loop-local buffer and are gone when the turn ends. Reading "tools
   * already used" back out of `getMessages()` would always come up empty,
   * which is #483's mid-task stripping defect exactly. See ledger.ts.
   */
  private ledgerFor(agentId: string): ToolExposureLedger {
    let l = this.exposureLedgers.get(agentId);
    if (!l) {
      l = new ToolExposureLedger();
      this.exposureLedgers.set(agentId, l);
    }
    return l;
  }

  /** Bounded, conversation-specific cache; never share the primary history/ledger. */
  private conversationLedgerFor(key: string): ToolExposureLedger {
    const ledger = this.conversationLedgers.get(key) ?? new ToolExposureLedger();
    this.conversationLedgers.delete(key);
    this.conversationLedgers.set(key, ledger);
    if (this.conversationLedgers.size > 100) this.conversationLedgers.delete(this.conversationLedgers.keys().next().value!);
    return ledger;
  }

  /**
   * Decide the tool list for ONE TURN. Call before the tool loop and hold
   * the result across it; see filter.ts on why this is not per iteration.
   */
  private decideTurnTools(
    messages: readonly LLMMessage[],
    tier: Tier,
    ledger: ToolExposureLedger,
    fallbackTier: Tier | undefined,
    // Required, like `taint`: the compiler is the only thing that catches a
    // tool loop which forgets it, and one that forgets it is a turn running
    // unscoped. `null` is the explicit "this turn has no scope" (#561).
    scope: TurnToolScope | null,
  ): { llm: LLMTool[] | undefined; exposed: ReadonlySet<string> } {
    if (!this.toolRegistry || this.toolRegistry.count() === 0) {
      // undefined, not []: the providers treat the two differently.
      return { llm: undefined, exposed: new Set() };
    }
    // The turn's scope narrows the CANDIDATES, not the offered set: a tool
    // this kind of turn does not have must not be selectable, discoverable or
    // admissible on an off-list call (#561). See actions/tools/tool-scope.ts.
    const all = toolsInScope(this.toolRegistry.list(), scope);
    const decision = decideTools({
      all,
      messages,
      ledger,
      tier,
      fallbackTier,
      // Also given to the filter, which uses it to keep the categories the
      // turn cannot work without (a site chat's site tools).
      scope,
      // Guarded: embedded and test callers pass a minimal LLM manager stub,
      // and the filter must never be the thing that breaks a call site. No
      // tier map means no tier resolves, which the gate reads as
      // ineligible -- unfiltered, the correct fallback.
      tiers: (() => {
        const fn = (this.llmManager as Partial<LLMManager> | null)?.getTierMap;
        if (typeof fn !== 'function' || !this.llmManager) return {};
        try { return fn.call(this.llmManager) ?? {}; } catch { return {}; }
      })(),
      providers: this.toolFilterProviders,
    });
    // The escape hatch goes on the wire as DISCOVER_TOOLS_LLM, not through
    // toolDefToLLMTool: the converter drops `items` from an array parameter
    // (ToolParameter has no such field), and Gemini rejects an ARRAY with no
    // element type.
    const llm = decision.tools.map((t) =>
      (t.name === DISCOVER_TOOLS ? DISCOVER_TOOLS_LLM : toolDefToLLMTool(t)));
    return { llm, exposed: decision.exposed };
  }

  /**
   * Intercept `discover_tools` before dispatch.
   *
   * Returns null when this is not a discovery call. Otherwise it handles the
   * call inline -- the tool is synthetic and is never in the registry -- and
   * returns the tool result plus whether the exposed set grew, which tells
   * the loop to recompute its tool list before the next provider call.
   *
   * Two things the `ask_for_clarification` precedent does NOT give us and
   * that are done explicitly here: the emergency-stop check (a halted system
   * must not enumerate its catalogue) and an audit row. `discover_tools`
   * takes model-authored input and durably widens the exposed set.
   */
  private handleDiscoveryCall(
    tc: LLMToolCall,
    exposed: ReadonlySet<string>,
    ledger: ToolExposureLedger,
    scope: TurnToolScope | null,
  ): { result: string; grew: boolean } | null {
    // Checked here, before the context is built, so the default-off path
    // allocates nothing per tool call.
    if (tc.name !== DISCOVER_TOOLS || !getToolFilterPolicy().enabled) return null;
    return interceptDiscovery(tc.name, tc.arguments, this.discoveryContext(exposed, ledger, scope));
  }

  /**
   * Intercept a call to a registered tool the model was not offered.
   *
   * Returns null for an ordinary call. Otherwise the call has been admitted
   * into the ledger (and audited), `grew` asks the loop to recompute, and a
   * non-null `refusal` is the tool result to hand back INSTEAD of
   * dispatching: an unframed fetch the offered set was keeping away from
   * hidden framed readers is not run. See `interceptOffList`.
   */
  private handleOffListCall(
    tc: LLMToolCall,
    exposed: ReadonlySet<string>,
    ledger: ToolExposureLedger,
    scope: TurnToolScope | null,
  ): { refusal: string | null; grew: boolean } | null {
    if (!getToolFilterPolicy().enabled || exposed.has(tc.name)) return null;
    return interceptOffList(tc.name, this.discoveryContext(exposed, ledger, scope));
  }

  /**
   * One denied row for a call refused because desktop.enabled is off (#905),
   * named like out_of_scope(...) so it never reads as a gate decision on the
   * tool itself. An audit failure must not take the turn down.
   */
  private auditDesktopOff(name: string, channel?: 'voice'): void {
    try {
      const agent = this.getPrimary();
      this.auditTrail?.log({
        agent_id: agent?.id ?? 'unknown',
        agent_name: this.auditAgentName(agent?.agent.role.name ?? 'unknown'),
        tool_name: `desktop_disabled(${name})`,
        action_category: getActionForTool(name, this.toolRegistry?.get(name)?.category ?? 'unknown'),
        authority_decision: 'denied',
        executed: false,
        ...(channel ? { channel } : {}),
      });
    } catch (err) {
      console.warn('[Orchestrator] could not audit a desktop-off refusal:', err instanceof Error ? err.message : err);
    }
  }

  /** What both interceptors need: the gate, the emergency check, the audit hook. */
  private discoveryContext(
    exposed: ReadonlySet<string>,
    ledger: ToolExposureLedger,
    scope: TurnToolScope | null,
  ): DiscoveryContext {
    return {
      all: toolsInScope(this.toolRegistry?.list() ?? [], scope),
      ledger,
      exposed,
      filterEnabled: getToolFilterPolicy().enabled,
      haltedState: () =>
        (this.emergencyController && !this.emergencyController.canExecute()
          ? this.emergencyController.getState()
          : null),
      onAdmitted: (admitted, via) => {
        const agent = this.getPrimary();
        try {
          this.auditTrail?.log({
            agent_id: agent?.id ?? 'unknown',
            agent_name: this.auditAgentName(agent?.agent.role.name ?? 'unknown'),
            tool_name: admissionAuditName(admitted, via),
            action_category: 'read_data',
            authority_decision: 'allowed',
            executed: true,
          });
        } catch (err) {
          // An audit failure must not take the turn down, but it must be
          // visible: this row is the only record that the exposed set grew.
          console.warn('[Orchestrator] could not audit a discover_tools admission:',
            err instanceof Error ? err.message : err);
        }
      },
      onRefused: (tool) => {
        const agent = this.getPrimary();
        try {
          this.auditTrail?.log({
            agent_id: agent?.id ?? 'unknown',
            agent_name: this.auditAgentName(agent?.agent.role.name ?? 'unknown'),
            tool_name: tool.name,
            action_category: getActionForTool(tool.name, tool.category),
            authority_decision: 'denied',
            executed: false,
          });
        } catch (err) {
          console.warn('[Orchestrator] could not audit an off-list refusal:',
            err instanceof Error ? err.message : err);
        }
      },
    };
  }

  /**
   * Record a dispatched tool in the conversation's exposure ledger.
   *
   * Two guards, both learned the hard way:
   *   - only REGISTERED names, so a model that emits nonsense tool names
   *     cannot grow an unbounded set of strings that lives as long as the
   *     process;
   *   - nothing at all when the filter is off, so the default posture is a
   *     genuine no-op rather than "inert except for the bookkeeping".
   */
  private noteToolUse(ledger: ToolExposureLedger, name: string, scope: TurnToolScope | null): void {
    if (!getToolFilterPolicy().enabled) return;
    if (!this.toolRegistry?.has(name)) return;
    // Not a tool this turn has, so not a use. Every loop calls this BEFORE
    // dispatch, where the out-of-scope refusal lives, and the ledger is the
    // PRIMARY agent's -- one set for the whole process, shared by every chat,
    // and `decideTools` keeps anything in it unconditionally. Without this
    // check a site chat's model reaching for `run_command` got refused and
    // thereby pinned `run_command` into the next NON-site turn's offered set,
    // permanently and with no audit row: the scope's own enforcement widening
    // the neighbouring chat. `scope` is required for the same reason it is
    // required on executeTool -- so the compiler catches a fourth loop (#571).
    if (!toolInScope(scope, name)) return;
    ledger.add(name);
  }

  /**
   * Execute a single tool call via the ToolRegistry.
   * Includes authority gate: checks emergency state, authority level, and governed categories.
   * Returns a string for text-only results, or ContentBlock[] for multi-modal results (images).
   *
   * `signal` (task-tier calls) lets a cancelled task break out of the
   * blocking approval wait instead of holding the dispatch open.
   */
  /**
   * `taint` is required so a tool loop cannot forget its turn set (tsc
   * catches a missed call site); the fallback only guards an untyped caller.
   */
  private executeTool(
    toolCall: LLMToolCall,
    signal: AbortSignal | undefined,
    taint: Set<string>,
    scope: TurnToolScope | null,
  ): Promise<string | ContentBlock[]> {
    return this.executeToolAs(toolCall, signal, taint, scope, false);
  }

  /**
   * The same, for a turn the person watches step by step (`hold.watched`): a
   * call that waits for an approval is run by the executor kept for watched
   * turns, and is withdrawn when nobody decides it. The scope is its last
   * argument here too.
   */
  private executeToolWatched(
    toolCall: LLMToolCall,
    signal: AbortSignal | undefined,
    taint: Set<string>,
    scope: TurnToolScope | null,
  ): Promise<string | ContentBlock[]> {
    return this.executeToolAs(toolCall, signal, taint, scope, true);
  }

  private async executeToolAs(
    toolCall: LLMToolCall,
    signal: AbortSignal | undefined,
    taint: Set<string>,
    scope: TurnToolScope | null,
    watched: boolean,
  ): Promise<string | ContentBlock[]> {
    // Enter the turn's taint set for the duration of the call so noteTaint,
    // getEffectiveProfile and any sub-agent spawned by the tool see it.
    //
    // And the turn's SCOPE ID, for the one thing that cannot be handed it as an
    // argument: `commitments` writes a row the executor picks up on a later
    // turn, and stamping the originating scope on that row is what keeps the
    // escalation from a scoped chat to an unscoped background turn visible
    // (#571, actions/tools/turn-scope-store.ts). Ambient rather than passed
    // because `createCommitment` has six callers, four with no turn in hand.
    // Nothing reads it to grant anything.
    noteMemoryTaint(taint);
    // Arguments the model wrote that are not valid JSON: nothing ran, and the
    // model is told so and can send the call again. Before the gate, like an
    // unknown tool name: a call that cannot run is not a governance decision.
    if (toolCall.argumentsError !== undefined) return malformedArgumentsResult(toolCall);
    // The same set is what the owner's word reads to know whether the turn
    // has read outside content (authority/owner-word.ts). An intent that was
    // not approved is a mark of the turn and not something that was read.
    const marks = taint ?? new Set<string>();
    return withTurnScopeId(scope?.id, () =>
      this.taintStore.run(marks, () => withOutsideContent(marks,
        () => this.executeToolInner(toolCall, signal, scope, watched), (mark) => !mark.startsWith(DECLINED_INTENT))));
  }

  private async executeToolInner(
    toolCall: LLMToolCall,
    signal: AbortSignal | undefined,
    scope: TurnToolScope | null,
    watched = false,
  ): Promise<string | ContentBlock[]> {
    signal?.throwIfAborted();
    // The caller's dispatch fence, before the gate (#1155): a channel turn
    // whose sender was removed mid-turn must not raise an approval card for a
    // call the registry would then refuse. The registry checks again. A
    // refusal here ends the whole turn (it throws out of the loop), as an
    // abort does, rather than coming back to the model as a tool error.
    checkpointExecution();
    if (!this.toolRegistry) {
      return `Error: No tool registry configured`;
    }

    // --- Authority Gate ---

    // 1. Emergency check
    if (this.emergencyController && !this.emergencyController.canExecute()) {
      const state = this.emergencyController.getState();
      return `[SYSTEM ${state.toUpperCase()}] All tool execution is currently suspended. The user has ${state} the system.`;
    }

    // 1a. Bypass for the intent-gating tool itself.
    // request_approval IS the authority mechanism — gating it would recurse.
    // Its arguments carry the semantic action_category, so auditing happens
    // inside the tool on resolution.
    if (toolCall.name === 'request_approval') {
      try {
        const raw = await this.toolRegistry.execute(toolCall.name, toolCall.arguments);
        // Not approved -- denied, expired or not answered in time: the
        // category needs its own approval for the rest of the turn (Q-08).
        const verdict = isToolResult(raw) ? '' : toolReturnText(raw);
        if (!verdict.startsWith('[APPROVED]') && !verdict.startsWith('[ERROR]')) {
          this.noteDeclinedIntent(toolCall.arguments.action_category);
        }
        if (isToolResult(raw)) return raw.content.map(guardImageSize);
        // `toolReturnText`, not `JSON.stringify`: request_approval cannot return
        // a trusted-trailer carrier today, and this is the one dispatch that
        // bypasses framing entirely, so it must not be the place where a carrier
        // would silently serialise to `{"untrusted":...}`. Uniform handling
        // everywhere a tool return becomes text is cheaper than a rule that only
        // holds while this tool stays what it is.
        return toolReturnText(raw);
      } catch (err) {
        return `Error executing request_approval: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    // 2. Authority check
    const primary = this.getPrimary();
    if (!this.authorityEngine && !this.warnedNoAuthority) {
      // Every production orchestrator must be wired (see daemon/index.ts).
      // An unwired one executes every tool call ungated and unaudited, which
      // is what the background agent silently did before it got a profile.
      this.warnedNoAuthority = true;
      console.warn(`[Orchestrator] Executing "${toolCall.name}" with NO authority engine wired: tool calls are ungated and unaudited`);
    }
    if (this.authorityEngine && !primary) {
      // Fail closed: a wired gate with nobody to evaluate for must not run the tool.
      return `[AUTHORITY DENIED] Cannot execute ${toolCall.name}: no primary agent is active.`;
    }
    // A name the registry does not hold is not a governance decision. Dispatch
    // would throw "not found in registry" a few lines below anyway, so gating
    // it first only produces a misleading [AUTHORITY DENIED] (which reads to
    // the model as "you lack the authority" rather than "that tool does not
    // exist"), an audit row for a call that cannot happen, and -- since the
    // unmapped default is execute_command, a governed category under the
    // background and taint profiles -- a real approval card for an invented
    // tool. A model steered by injected page text can emit those at will.
    // A tool this KIND of turn does not have is answered the same way, and
    // here rather than at the gate for the same reason: it is not a
    // governance decision, and "[AUTHORITY DENIED]" would read as "get this
    // approved" and invite a retry. This is the enforcement point -- the
    // filter and the discovery hatch only decide what is OFFERED, and an
    // off-list call to a registered tool is otherwise admitted and run (#561).
    if (scope && !toolInScope(scope, toolCall.name) && this.toolRegistry.has(toolCall.name)) {
      // Audited. An off-list refusal and a discover_tools admission both
      // leave a row, and this is the same class of event -- a model in the
      // chat with the highest injection risk reaching for the generic shell.
      // Without a row that attempt is the one thing in the turn that leaves
      // no trace at all.
      try {
        const agent = this.getPrimary();
        this.auditTrail?.log({
          agent_id: agent?.id ?? 'unknown',
          agent_name: this.auditAgentName(agent?.agent.role.name ?? 'unknown'),
          tool_name: `out_of_scope(${toolCall.name})`,
          action_category: getActionForTool(toolCall.name, this.toolRegistry.get(toolCall.name)?.category ?? 'unknown'),
          authority_decision: 'denied',
          executed: false,
        });
      } catch (err) {
        // The refusal stands without its row; an audit failure must not take
        // the turn down.
        console.warn('[Orchestrator] could not audit an out-of-scope call:',
          err instanceof Error ? err.message : err);
      }
      return outOfScopeMessage(scope, toolCall.name);
    }
    if (!this.toolRegistry.has(toolCall.name)) {
      // Point at discover_tools only when it is answered. With the filter
      // off it is neither offered nor intercepted, so the hint sent the
      // model round a loop: call it, be told it does not exist, be told to
      // call it.
      return getToolFilterPolicy().enabled
        ? `Error: no tool named "${toolCall.name}" is available. Call discover_tools to see what is.`
        : `Error: no tool named "${toolCall.name}" is available.`;
    }

    // desktop.enabled: false (#905). Before the gate for the same reason as the
    // scope check above: a switched-off surface is not a governance decision,
    // and raising an approval card for a call that would then be refused only
    // asks the person to approve nothing. The registry refuses it again.
    const desktopOff = desktopRefusal(this.toolRegistry.get(toolCall.name), toolCall.arguments);
    if (desktopOff) {
      this.auditDesktopOff(toolCall.name);
      return desktopOff;
    }

    // Pin what the tool would otherwise resolve at run time (a relative file
    // path against the site chat's cwd), so the gate, an approval card and a
    // run after that card is clicked all mean the same file (#522).
    toolCall = { ...toolCall, arguments: freezeToolArguments(this.toolRegistry.get(toolCall.name), toolCall.arguments) };

    if (this.authorityEngine && primary) {
      const tool = this.toolRegistry.get(toolCall.name);
      // What this call reaches: the tool's static category, raised by its
      // own per-call gate when it has one (run_skill classifies the stored
      // steps it is about to replay).
      const gate = resolveToolGate(tool, toolCall.name, toolCall.arguments);
      // Saying it is the approval (authority/owner-word.ts): in a turn the
      // owner started on the notch a call is not asked about, unless it reads
      // as a delete or a payment, or the turn has read outside content and
      // the call is a send, a command, an install or a change of settings
      // that the owner's words did not ask for.
      // With the product's guard for outside content switched off, what the notch asks about because of outside
      // content is not asked about either (the owner, 3 December 2026: "off means off").
      const word = await ownerWord(toolCall.name, toolCall.arguments, gate, undefined, this.taintGating);
      const onOwnersWord = word === 'go';
      const check = (category: ActionCategory): AuthorityDecision => this.authorityEngine!.checkAuthority({
        agentId: primary.id,
        agentAuthorityLevel: primary.agent.authority.max_authority_level,
        agentRoleId: primary.agent.role.id,
        toolName: toolCall.name,
        toolCategory: tool?.category ?? 'unknown',
        actionCategory: category,
        temporaryGrants: this.temporaryGrants,
        // Opening an app the owner asked for on the notch is not held back
        // by outside content read earlier in the turn: the configured
        // profile alone applies to it (authority/app-open.ts).
        // The same holds for everything else the owner's word covers.
        profile: onOwnersWord || appOpenNeedsNoApproval(toolCall.name, toolCall.arguments) ? this.authorityProfile : this.getEffectiveProfile(),
      });

      // The call must clear every category it reaches (a skill that clicks
      // and sends a message is checked as control_app AND send_message).
      let decision = combineDecisions(gate.categories.map(check));

      // A gated call (above_level or mandatory review) whose worst case is
      // above the agent's level turns into an approval instead of a denial,
      // provided the agent clears the tool's floor on its own: the same
      // substitution request_approval makes for a declared intent. Shared
      // with the sub-agent and workflow gates; see substituteAboveLevel.
      decision = substituteAboveLevel(decision, gate, check);

      // A call that must be confirmed by the person is never auto-allowed,
      // whatever the level, the overrides or the learned approvals say.
      if (gate.confirm === 'always' && decision.allowed && !decision.requiresApproval) {
        decision = { ...decision, requiresApproval: true, reason: `${toolCall.name} requires user approval` };
      }

      // ...except by the person themselves, who has: they asked for it on the
      // notch. A call the product refuses outright stays refused.
      if (onOwnersWord && decision.allowed && decision.requiresApproval) {
        decision = { ...decision, requiresApproval: false, reason: OWNER_WORD_REASON };
        console.log(`[Authority] ${toolCall.name} (${decision.actionCategory}) goes ahead: ${OWNER_WORD_REASON}`);
      }
      // The other half of the same decision: what deletes or pays is asked
      // about, also where the ordinary rules would have let it run unasked.
      // So is a raw click on a screen that could not be read first, and what
      // the owner's words did not ask for after outside content was read:
      // those say so, also where the ordinary rules would have asked anyway.
      const asks = ownerWordAsks(word, { toolName: toolCall.name, params: toolCall.arguments });
      // (A delete keeps the ordinary rules' reason where they ask anyway, unless it names the line typed into a terminal.)
      if (asks && decision.allowed && (!decision.requiresApproval || word !== 'ask' || ownerWordLineOf(asks) !== null)) {
        decision = { ...decision, requiresApproval: true, reason: `${toolCall.name}: ${asks}` };
      }

      // The category the decision was made on: the worst case when allowed,
      // the one that denied or asked for approval otherwise. The audit row
      // and the card carry it.
      const actionCategory = decision.actionCategory;

      // Determine decision type for audit
      const decisionType = decision.allowed
        ? (decision.requiresApproval ? 'approval_required' as const : 'allowed' as const)
        : 'denied' as const;

      // 3. Log to audit trail
      this.auditTrail?.log({
        agent_id: primary.id,
        agent_name: this.auditAgentName(primary.agent.role.name),
        tool_name: toolCall.name,
        action_category: actionCategory,
        authority_decision: decisionType,
        approval_id: null,
        executed: decision.allowed && !decision.requiresApproval,
        execution_time_ms: null,
        // What decided (rule, Authority level, delegated grant or policy).
        decided_by: decisionAuthor(decision),
      });

      // 4. Denied
      if (!decision.allowed) {
        return `[AUTHORITY DENIED] Cannot execute ${toolCall.name}: ${decision.reason}. Your authority level is insufficient for ${actionCategory} actions.`;
      }

      // 5. Requires approval
      if (decision.requiresApproval && this.approvalManager) {
        const urgency = this.determineUrgency(actionCategory);
        // Inline mode: block here until the user decides, then execute the
        // tool ourselves so the result returns through the task loop (and
        // from there to the conversation tier), instead of being executed
        // detached on approval and broadcast as a raw notification.
        // Deferred mode is the fallback when no executor is wired.
        // A watched turn waits too, with the executor that is kept for it.
        const executor = this.deferredExecutor ?? (watched ? this.watchedExecutor : null);
        const inline = executor !== null;
        const request = this.approvalManager.createRequest({
          agentId: primary.id,
          agentName: this.auditAgentName(primary.agent.role.name),
          toolName: toolCall.name,
          toolArguments: toolCall.arguments,
          actionCategory,
          urgency,
          reason: decision.reason,
          context: gateContext(gate, toolCall.name, toolCall.arguments),
          executionMode: inline ? 'inline' : 'deferred',
          toolRegistry: this.toolRegistry,
          // Who it is asked for: the executor judges the approved call again
          // as this agent, under the permissions in force when it runs (Q-08).
          principal: {
            agentRoleId: primary.agent.role.id,
            agentAuthorityLevel: primary.agent.authority.max_authority_level,
            profile: this.getEffectiveProfile(),
          },
        });

        // Emit approval request event
        this.onApprovalNeeded?.(request);

        if (!inline) {
          return `[AWAITING_APPROVAL] Request #${request.id.slice(0, 8)} submitted. ` +
                 `Action: ${toolCall.name} (${actionCategory}). ` +
                 `Reason: ${decision.reason}. ` +
                 `The user will be notified and can approve or deny this action.`;
        }

        const resolved = await this.approvalManager.waitForResolution(request.id, {
          timeoutMs: APPROVAL_WAIT_TIMEOUT_MS,
          signal,
        });

        // Approved results are still outside content when the tool reads it.
        const frame = (text: string): string => {
          this.noteTaint(toolCall.name, tool?.category);
          return markUntrustedToolResult(toolCall.name, tool?.category, text);
        };

        /**
         * Run the approved call and frame what comes back, which for a FAILURE
         * is not the same question (#608).
         *
         * `frame` above frames by tool NAME, which is a no-op for the tool whose
         * failures carry outside content -- it is deliberately outside
         * `UNTRUSTED_TOOL_NAMES` (#595). So this is the fourth model boundary,
         * and the frame is drawn HERE rather than inside the executor because
         * the executor's one string also feeds the dashboard notification, a
         * chat-channel relay and the execute route's HTTP body. A frame carries
         * a per-message nonce; those three must never be handed one.
         */
        const runApproved = async (): Promise<string | ContentBlock[]> => {
          const receipt = await executor!.executeApprovedWithReceipt(request.id, 'inline-gate');
          // Held by screen awareness (#1314 follow-up): nothing ran, and the
          // card is pending again for the person, not a result for the model.
          if (receipt.held) {
            return `[AWAITING_APPROVAL] Request #${request.id.slice(0, 8)} is held while screen awareness is off. ` +
              `Action: ${toolCall.name} (${actionCategory}). It did not run; the user can approve it once screen awareness is back on.`;
          }
          if (receipt.failed && tool?.failureIsOutsideContent === true) {
            this.noteTaint(toolCall.name, tool?.category);
            return markUntrustedToolFailure(toolCall.name, tool?.category, receipt.outside ?? receipt.result, MAX_TOOL_RESULT_CHARS, true)
              + (receipt.trailer ?? '');
          }
          // A picture (#709): the blocks, sized, capped (#876) and framed exactly
          // as the ungated path below hands them over, rather than the receipt's text
          // form, which names the image and does not carry it. An approved
          // screenshot is often the very thing the person approved acting on.
          if (receipt.content) {
            this.noteTaint(toolCall.name, tool?.category);
            return markUntrustedToolBlocks(toolCall.name, tool?.category,
              capTextBlocks(receipt.content, MAX_TOOL_RESULT_CHARS).map(guardImageSize));
          }
          // A trusted trailer (#708): the tool's own repo-authored sentence,
          // placed AFTER the block the way the ungated path below places it,
          // instead of inside it with the rest of the receipt -- and, like
          // that path, with the OUTSIDE half capped before it is framed, so
          // the cap never competes with the trailer and never cuts a frame.
          // The executor hands a trailer over only when the tool returned a
          // carrier, which no reply from another machine can produce.
          if (receipt.trailer) {
            return frame(capToolResult(receipt.outside ?? '')) + receipt.trailer;
          }
          // Capped BEFORE it is framed, as the ungated path caps a plain
          // result (#828; content blocks are capped the same way since #876).
          // Uncapped, an approved `browser_navigate` or
          // `desktop_snapshot` -- page- and screen-sized results, and exactly
          // the tools that take a card -- reached the model whole; and the
          // order matters as much as the cap, because a cut made after the
          // frame is drawn would drop its closing line.
          return frame(capToolResult(receipt.result));
        };

        // Every return below is a single string except one: an approved call
        // that returned a picture comes back as blocks (#709), which the
        // executor hands over separately from its receipt text. The other
        // thing the executor hands over beside its receipt text is a trusted
        // trailer (#708), placed after the block above. Anything else is
        // still collapsed into the one receipt string, which would drop any
        // other out-of-band metadata a tool tried to hand over here. #584 briefly made that a gap -- an approved `create_document`
        // would have lost its download card while an ungated one kept it -- and
        // then removed the card entirely, so there is nothing left to lose. If
        // a tool ever does need to hand structured metadata to the chat loop,
        // this branch is where it would have to be plumbed through.

        switch (resolved.status) {
          case 'approved':
            // The approve endpoints skip execution for inline requests; we
            // are the single executor. executeApproved handles markExecuted,
            // audit, and approval learning.
            return runApproved();
          case 'executed':
            // Another path already ran it (shouldn't happen for inline
            // requests; tolerated for robustness). Surface its result -- the
            // STORED receipt, which carries no trusted trailer (#829: the
            // executor drops it there, so it is absent rather than framed and
            // disclaimed) and is already bounded to RECEIPT_MAX_CHARS.
            return frame(resolved.execution_result ?? `[EXECUTED] ${toolCall.name} completed.`);
          case 'denied':
            return `[APPROVAL DENIED] The user denied permission to execute ${toolCall.name}. ` +
                   `Do not retry the action. Briefly tell the user it was not performed.`;
          case 'expired':
            return `[APPROVAL EXPIRED] The approval request for ${toolCall.name} expired before the user decided. ` +
                   `Ask the user whether they still want this done.`;
          case 'pending':
          default: {
            // The task was cancelled while it waited: its card is withdrawn,
            // not handed on, so a later click cannot run the action of a task
            // the person stopped (Q-08). A deny only lands while the request
            // is still pending; an approve that won the race runs below.
            // A watched turn's call is withdrawn when nobody decided it in time, too: it is a step of
            // something the person watches, and is never left to be approved after that has ended.
            const withdrawn = signal?.aborted || watched ? this.approvalManager.deny(request.id, 'task-cancelled') : null;
            if (withdrawn) {
              this.onApprovalWithdrawn?.(withdrawn);
              return `[APPROVAL WITHDRAWN] The task was cancelled, so the approval request for ${toolCall.name} was withdrawn and nothing was run.`;
            }
            // Timed out waiting. Hand the request to the deferred path so a
            // late click still executes it. demoteToDeferred only succeeds
            // while the request is still pending, so it cannot race an approve
            // into a double execution: if the user approved in the meantime,
            // the demotion fails and we execute inline after all.
            if (!this.approvalManager.demoteToDeferred(request.id)) {
              const recheck = this.approvalManager.getRequest(request.id);
              if (recheck?.status === 'approved') {
                return runApproved();
              }
              if (recheck?.status === 'executed') {
                return frame(recheck.execution_result ?? `[EXECUTED] ${toolCall.name} completed.`);
              }
              if (recheck?.status === 'denied') {
                return `[APPROVAL DENIED] The user denied permission to execute ${toolCall.name}. ` +
                       `Do not retry the action. Briefly tell the user it was not performed.`;
              }
            }
            return `[AWAITING_APPROVAL] Request #${request.id.slice(0, 8)} submitted. ` +
                   `Action: ${toolCall.name} (${actionCategory}). ` +
                   `Reason: ${decision.reason}. ` +
                   `The user has not responded yet. They can still approve or deny it later; ` +
                   `if approved later, it will be executed and the user will be notified.`;
          }
        }
      } else if (decision.requiresApproval) {
        // Fail closed. A gate that asks for approval with nobody to ask must
        // not fall through to execution.
        this.auditTrail?.log({
          agent_id: primary.id,
          agent_name: this.auditAgentName(primary.agent.role.name),
          tool_name: toolCall.name,
          action_category: actionCategory,
          authority_decision: 'approval_required',
          approval_id: null,
          executed: false,
          execution_time_ms: null,
        });
        return `[APPROVAL UNAVAILABLE] ${toolCall.name} (${actionCategory}) requires user approval but no approval channel is configured. ` +
               `The action was not performed; tell the user what you wanted to do.`;
      }
    }

    // --- Normal execution ---
    try {
      const startTime = Date.now();
      const raw = await this.toolRegistry.execute(toolCall.name, toolCall.arguments);
      const executionTimeMs = Date.now() - startTime;

      // Update audit entry with execution time (for allowed actions)
      // We already logged above; for simplicity we log execution separately if needed

      const category = this.toolRegistry.get(toolCall.name)?.category;
      // From here on this turn has read outside content (if the tool does).
      this.noteTaint(toolCall.name, category);

      // Multi-modal result (e.g. screenshot with image data)
      if (isToolResult(raw)) {
        // Text capped before it is framed, as a plain result is below (#876).
        return markUntrustedToolBlocks(toolCall.name, category,
          capTextBlocks(raw.content, MAX_TOOL_RESULT_CHARS).map(guardImageSize));
      }

      // Plain text result, plus any repo-authored trailer the tool handed over
      // out of band (the webapp template's site instructions). The trailer is
      // appended AFTER the block closes, by this trusted code -- which is what
      // replaced searching the page for a seam (#560).
      const { outside, trailer } = splitToolReturn(raw);
      let result = outside;

      // Cap tool result size to control context growth. The cap bounds the
      // OUTSIDE half only; the trailer is repo-authored and bounded by the
      // template, so it is added on top rather than competing with page text for
      // the budget.
      result = truncateWithNote(result, MAX_TOOL_RESULT_CHARS);

      // Outside content (pages, screen text, clipboard, files) is framed as data.
      return markUntrustedToolResult(toolCall.name, category, result) + trailer;
    } catch (err) {
      // A typed failure carries the same text the tool used to RETURN, so it
      // gets the same treatment: an offline sidecar's message is harmless, a
      // remote handler's rejection is content from the other trust domain.
      const failing = this.toolRegistry.get(toolCall.name);
      if (err instanceof ActionOutcomeError) {
        const category = failing?.category;
        this.noteTaint(toolCall.name, category);
        return markUntrustedToolFailure(toolCall.name, category, err.message, MAX_TOOL_RESULT_CHARS,
          failing?.failureIsOutsideContent === true) + err.trustedTrailer;
      }
      const message = err instanceof Error ? err.message : String(err);
      // A PLAIN Error never reached the framing step at all: this branch is the
      // one `markUntrustedToolFailure` was never called on, so a tool whose
      // refusal quotes stored or remote text handed the model that text
      // unframed AND uncapped -- the cap lives on the typed branch above
      // (#608). A tool that declares its failures as outside content now takes
      // the same capped-then-framed path; one that does not keeps this branch
      // byte for byte, including its absence of a cap, because capping 49 other
      // tools' errors is a separate decision from framing this one's.
      if (failing?.failureIsOutsideContent === true) {
        // Framed as outside content, so it taints as the typed branch does (#1156).
        this.noteTaint(toolCall.name, failing.category);
        return `Error executing ${toolCall.name}: `
          + markUntrustedToolFailure(toolCall.name, failing.category, message, MAX_TOOL_RESULT_CHARS, true);
      }
      return `Error executing ${toolCall.name}: ${message}`;
    }
  }

  /**
   * Execute a tool call originating from a premium realtime (gpt-realtime-2)
   * voice session. Mirrors `executeTool`'s authority gate BUT auto-approves:
   * a spoken command is the authorization, so a `requiresApproval` decision is
   * treated as granted and the audio loop is never blocked (decision #2, see
   * docs/GPT_REALTIME_2_INTEGRATION.md §4 Phase 3; confirmed by the owner on
   * 14 October).
   *
   * Still enforced: emergency state, explicit hard denies, the user-configured
   * `blockedCategories` backstop, cards that must be clicked, and approvals a
   * tainted session's profile asks for. With no primary agent to judge for,
   * nothing runs. Every call is written to the audit trail tagged
   * `channel:'voice'`; an auto-approved call is recorded as
   * `approval_required` + `executed:true` so the trail shows no human confirmed it.
   *
   * Always returns a string (the tool result or an error/denial marker) — the
   * realtime session feeds this straight back to the model as function output.
   */
  async executeRealtimeToolCall(
    name: string,
    args: Record<string, unknown>,
    opts: { blockedCategories?: readonly string[]; taint: RealtimeTaint },
  ): Promise<string> {
    // A realtime voice session is the person talking (src/llm/origin.ts). The
    // call runs inside the session's own taint (#928), as a text turn's tool
    // runs inside the turn's: what it reads taints this session only, and a
    // sub-agent it starts inherits this session's marks, not another's.
    return runWithOrigin('user', () =>
      this.taintStore.run(opts.taint.marks, () => this.executeRealtimeToolCallInner(name, args, opts)));
  }

  private async executeRealtimeToolCallInner(
    name: string,
    args: Record<string, unknown>,
    opts: { blockedCategories?: readonly string[] },
  ): Promise<string> {
    if (!this.toolRegistry) return 'Error: No tool registry configured';

    // 1. Emergency check (same as text path).
    if (this.emergencyController && !this.emergencyController.canExecute()) {
      const state = this.emergencyController.getState();
      return `[SYSTEM ${state.toUpperCase()}] Tool execution is currently suspended.`;
    }

    // Same reason as the task path: an unknown name is not a governance
    // decision, and on an open mic it must not become a blocked-category
    // announcement about a tool that does not exist.
    if (!this.toolRegistry.has(name)) {
      return `Error: no tool named "${name}" is available.`;
    }
    // As on the task path: a switched-off desktop is answered before the gate (#905).
    const desktopOff = desktopRefusal(this.toolRegistry.get(name), args);
    if (desktopOff) {
      this.auditDesktopOff(name, 'voice');
      return desktopOff;
    }

    const primary = this.getPrimary();
    // Fail closed, as on the task path: a wired gate with nobody to judge for
    // must not run the tool ungated and unaudited (Q-08).
    if (this.authorityEngine && !primary) {
      return `[AUTHORITY DENIED] Cannot execute ${name}: no primary agent is active.`;
    }
    const tool = this.toolRegistry.get(name);
    // As on the task path: pin a relative file path before it is judged (#522).
    args = freezeToolArguments(tool, args);
    const gate = resolveToolGate(tool, name, args);
    const actionCategory = gate.actionCategory;

    const logAudit = (decision: 'allowed' | 'denied' | 'approval_required', executed: boolean) => {
      if (!primary) return;
      this.auditTrail?.log({
        agent_id: primary.id,
        agent_name: primary.agent.role.name,
        tool_name: name,
        action_category: actionCategory,
        authority_decision: decision,
        approval_id: null,
        executed,
        channel: 'voice',
      });
    };

    // 2. User backstop: categories that stay blocked even under auto-approve.
    const blocked = gate.categories.find((c) => opts.blockedCategories?.includes(c));
    if (blocked) {
      logAudit('denied', false);
      return `[BLOCKED] ${name} (${blocked}) is in the realtime blocked-categories list and was not executed.`;
    }

    // 2b. A call the person must confirm on a card cannot be auto-approved by
    // a voice session. Refuse, and let the model say so.
    if (gate.confirm === 'always') {
      logAudit('denied', false);
      return `[BLOCKED] ${name} needs the user's confirmation in the dashboard and cannot be started from a voice session. Tell the user what you wanted to do and ask them to confirm it there.`;
    }

    // 2c. Stopping an agent is never auto-approved by a voice session
    // (#963): voice may stop one only through a card, which the person clicks
    // (terminate_agent is destructive, so the card cannot be approved by voice
    // either). Raised here, deferred, so the audio loop does not block.
    if (gate.categories.includes('terminate_agent') && primary) {
      // Only a real sub-agent, and only the canonical stop call: a card for an
      // invented id, or carrying extra keys, would be noise on every approval
      // surface (and defeat the dedupe of a card already waiting).
      const target = typeof args.agent_id === 'string' ? this.getAgent(args.agent_id) : undefined;
      if (name !== 'manage_agents' || !target || target.id === primary.id) {
        logAudit('denied', false);
        return `Error: there is no background agent "${String(args.agent_id ?? '')}" to stop.`;
      }
      const toolArguments = { action: 'terminate', agent_id: target.id,
        ...(typeof args.task_id === 'string' ? { task_id: args.task_id } : {}) };
      try {
        // askLifecycleApproval writes the audit row, whichever way it goes.
        const card = askLifecycleApproval(this.lifecycleDeps(), {
          action: 'terminate_agent', actor: primary, subject: target.agent.role.id,
          via: { toolName: name, toolArguments },
        });
        return `[AWAITING_APPROVAL] Request #${card.id.slice(0, 8)} submitted. Stopping an agent needs the user to click the approval card in the dashboard; it keeps running until they do. Tell them that.`;
      } catch (err) {
        return `[AUTHORITY DENIED] Cannot execute ${name}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    // 3. Authority check — hard denies enforced; approval auto-granted.
    // The categories auto-granted here, for the lifecycle sinks the call may
    // reach (#932): without the scope, a voice `manage_agents spawn` the
    // realtime policy auto-approved would be refused again at the spawn sink.
    let autoApproved: ActionCategory[] | null = null;
    if (this.authorityEngine && primary) {
      const perCategory = gate.categories.map((category) => this.authorityEngine!.checkAuthority({
        agentId: primary.id,
        agentAuthorityLevel: primary.agent.authority.max_authority_level,
        agentRoleId: primary.agent.role.id,
        toolName: name,
        toolCategory: tool?.category ?? 'unknown',
        actionCategory: category,
        temporaryGrants: this.temporaryGrants,
        profile: this.getEffectiveProfile(),
      }));
      const decision = combineDecisions(perCategory);

      if (!decision.allowed) {
        logAudit('denied', false);
        return `[AUTHORITY DENIED] Cannot execute ${name}: ${decision.reason}.`;
      }

      // A category the person just declined on a request_approval card
      // (Q-08, #1156) is not auto-approved by voice either, whatever asked
      // for the approval: the denial is the person's answer, and a spoken
      // command right after it is the model's, not theirs.
      const declined = this.declinedIntentCategories();
      const refusedIntent = decision.requiresApproval
        ? perCategory.find((d) => d.requiresApproval && declined.has(d.actionCategory))
        : undefined;
      if (refusedIntent) {
        logAudit('denied', false);
        return `[BLOCKED] ${name} (${refusedIntent.actionCategory}) was not run: the user did not approve that kind of action when asked, and voice cannot approve it now. `
          + 'Tell the user it was not done; they can ask for it again as a fresh request, in their own words: a plain yes is not enough.';
      }

      // Taint-gated approvals cannot be auto-approved: the whole point is
      // that content the session read must not turn into an action without
      // the user. Refuse, and let the model say so out loud.
      if (decision.requiresApproval && decision.profileLabel?.includes(TAINT_PROFILE_LABEL)) {
        logAudit('denied', false);
        return `[BLOCKED] ${name} (${actionCategory}) was not run: this session read outside content (${[...this.getTurnTaint()].join(', ')}) and voice cannot approve it. ` +
               `Tell the user what you wanted to do and ask them to say it again as a fresh request, in their own words: a plain yes is not enough.`;
      }

      // Other requiresApproval -> auto-approved in realtime; audited as such.
      logAudit(decision.requiresApproval ? 'approval_required' : 'allowed', true);
      // Only the categories that asked for approval were auto-approved.
      if (decision.requiresApproval) autoApproved = perCategory.filter((d) => d.requiresApproval).map((d) => d.actionCategory);
    }

    // 4. Execute.
    try {
      const registry = this.toolRegistry;
      const raw = await (autoApproved
        ? runAsApproved({ categories: autoApproved, approvalId: null, source: 'realtime_auto' },
          () => registry.execute(name, args))
        : registry.execute(name, args));
      const category = tool?.category;
      this.noteTaint(name, category);
      // As on the task path: an intent the person did not approve (denied,
      // expired or unanswered) governs its category for the rest of the
      // session's turn (Q-08, #1156). Cleared with the session's other marks
      // by the person's next words.
      if (name === 'request_approval') {
        const verdict = isToolResult(raw) ? '' : toolReturnText(raw);
        if (!verdict.startsWith('[APPROVED]') && !verdict.startsWith('[ERROR]')) this.noteDeclinedIntent(args.action_category);
      }
      if (isToolResult(raw)) {
        // Realtime function output is text; flatten non-text blocks to a tag.
        // The text is capped before flattening and framing, like the block
        // paths above (#876), so the [image] tags do not count against it.
        const flat = capTextBlocks(raw.content, MAX_TOOL_RESULT_CHARS)
          .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
        return markUntrustedToolResult(name, category, flat);
      }
      const { outside, trailer } = splitToolReturn(raw);
      let result = outside;
      result = truncateWithNote(result, MAX_TOOL_RESULT_CHARS);
      return markUntrustedToolResult(name, category, result) + trailer;
    } catch (err) {
      if (err instanceof ActionOutcomeError) {
        this.noteTaint(name, tool?.category);
        return markUntrustedToolFailure(name, tool?.category, err.message, MAX_TOOL_RESULT_CHARS,
          tool?.failureIsOutsideContent === true) + err.trustedTrailer;
      }
      const message = err instanceof Error ? err.message : String(err);
      // The realtime path, same shape and the same reasoning as the text path's
      // plain-Error branch above (#608).
      if (tool?.failureIsOutsideContent === true) {
        // Framed as outside content, so it taints as the typed branch does (#1156).
        this.noteTaint(name, tool.category);
        return `Error executing ${name}: `
          + markUntrustedToolFailure(name, tool.category, message, MAX_TOOL_RESULT_CHARS, true);
      }
      return `Error executing ${name}: ${message}`;
    }
  }

  /**
   * Determine urgency for an approval request based on action category.
   */
  private determineUrgency(actionCategory: ActionCategory): 'urgent' | 'normal' {
    // Financial actions are always urgent
    if (actionCategory === 'make_payment') return 'urgent';
    return 'normal';
  }
}
