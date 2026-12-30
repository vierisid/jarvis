/**
 * Agent Service — The Brain
 *
 * Owns the LLM manager, agent orchestrator, and personality state.
 * Builds dynamic system prompts each turn with role context, personality,
 * commitments, and observations.
 */

import { connectorHost } from '../connectors/service.ts';
import { syncConnectorTool } from '../connectors/tool.ts';
import { withMemoryRecall, bindMemoryRecallStream } from '../vault/memory-use-context';
import { join } from 'node:path';
import type { Service, ServiceStatus } from './services.ts';
import type { JarvisConfig } from '../config/types.ts';
import type { LLMStreamEvent, LLMMessage, LLMErrorCode } from '../llm/provider.ts';
import type { RoleDefinition } from '../roles/types.ts';
import type { PersonalityModel } from '../personality/model.ts';

import { LLMManager } from '../llm/manager.ts';
import { activeTurns, DrainingError } from './active-turns.ts';
import { registerLLMProviders, configureLLMTiers } from '../llm/config-binding.ts';
import { hostedRestrictionLookup } from './hosted-usage.ts';
import { effectiveLlmForBinding } from './usejarvis-ai.ts';

/** Wrap a turn's stream so the in-flight count is released when it settles
 *  (exhausted, errored, or the consumer breaks). `endTurn` is idempotent. */
async function* trackTurnStream(
  inner: AsyncIterable<LLMStreamEvent>,
  endTurn: () => void,
): AsyncGenerator<LLMStreamEvent> {
  try {
    yield* inner;
  } finally {
    endTurn();
  }
}
import { getDb } from '../vault/schema.ts';
import { AgentOrchestrator } from '../agents/orchestrator.ts';
import { loadRole } from '../roles/loader.ts';
import { ToolRegistry } from '../actions/tools/registry.ts';
import { scopeSystemNote, type TurnToolScope } from '../actions/tools/tool-scope.ts';
import { withTurnScopeId } from '../actions/tools/turn-scope-store.ts';
import { desktopOffSystemNote, screenAwarenessOffSystemNote } from '../actions/tools/desktop-guard.ts';
import { BUILTIN_TOOLS, browser } from '../actions/tools/builtin.ts';
import { createDelegateTool, type DelegateToolDeps } from '../actions/tools/delegate.ts';
import { createManageAgentsTool, type AgentToolDeps } from '../actions/tools/agents.ts';
import { contentPipelineTool } from '../actions/tools/content.ts';
import { commitmentsTool } from '../actions/tools/commitments.ts';
import { researchQueueTool } from '../actions/tools/research.ts';
import { documentTool } from '../actions/tools/documents.ts';
import { AgentTaskManager } from '../agents/task-manager.ts';
import { discoverSpecialists, formatSpecialistList } from '../agents/role-discovery.ts';
import { buildSystemPromptParts, type PromptContext, type SystemPromptParts } from '../roles/prompt-builder.ts';
import { piecesManagedByHost } from '../workflows/pieces-library/shared.ts';
import { resolveSharedRuntimePaths } from '../workflows/runtime/shared-runtime-paths.ts';
import type { ProgressCallback } from '../agents/sub-agent-runner.ts';
import {
  getPersonality,
  savePersonality,
} from '../personality/model.ts';
import {
  getChannelPersonality,
  personalityToPrompt,
} from '../personality/adapter.ts';
import {
  extractSignals,
  applySignals,
  recordInteraction,
} from '../personality/learner.ts';
import { getDueCommitments, getUpcoming } from '../vault/commitments.ts';
import { findContent } from '../vault/content-pipeline.ts';
import { getRecentObservations, describeObservationForPrompt } from '../vault/observations.ts';
import { extractAndStore } from '../vault/extractor.ts';
import { getKnowledgeForMessage, getKnowledgeParts } from '../vault/retrieval.ts';
import { formatUserProfileForPrompt } from '../user/profile.ts';
import { getUserProfileForPrompt } from '../vault/user-profile.ts';
import { buildSkillIndex } from '../actions/tools/skills.ts';
import type { ResearchQueue } from './research-queue.ts';
import type { IAgentService } from './agent-service-interface.ts';
import type { AuthorityEngine } from '../authority/engine.ts';
import { familyLabel, osFamily } from '../util/execution-environment.ts';
import { collectExecutionTargets } from '../actions/tools/sidecar-route.ts';
import type { ToolGuideMachine } from '../roles/tool-guide.ts';
import { ConvOrchestrator } from '../agents/conv/conv-orchestrator.ts';
import { TaskRegistry } from '../agents/conv/task-registry.ts';
import { TaskDispatcher, type TaskRunner } from '../agents/conv/task-dispatcher.ts';
import { DialogueCompactor } from '../agents/conv/dialogue-compactor.ts';
import type { ConvTaskEvent } from '../agents/conv/conv-orchestrator.ts';
import { getRecentConversation, getMessages, forwardedMessageIds, frameForward, holdsRecentForward, FORWARDED_MESSAGE_SOURCE, GUEST_MESSAGE_SOURCE, briefTurnMessageIds } from '../vault/conversations.ts';
import { checkpointExecution } from '../actions/execution-scope.ts';
import { CHANNEL_GUEST_CONVERSATION_SOURCE, withChannelConversationTaint } from './channel-service.ts';
import { PEBBLE_CHANNEL, PEBBLE_DIALOGUE_WINDOW_MS, recordPebbleExchange } from './pebble-dialogue.ts';
import { runWithOrigin } from '../llm/origin.ts';
import type { ScopedChatInput } from '../brief/chat-transport.ts';
import { commitmentPromptLine } from '../vault/commitment-text.ts';
import { TurnTaintCarry, taintCarryKey, type TurnTaintLink } from '../agents/turn-taint-carry.ts';
import { currentStanding, ownersOwnWords } from '../authority/standing.ts';

/**
 * What the router is told about a turn from the notch: one of two fixed
 * sentences, by who wrote the turn's words, or nothing for any other turn.
 */
function notchRouting(): { ownerDirect?: true; ownerShown?: true } {
  const standing = currentStanding();
  if (!standing) return {};
  return ownersOwnWords(standing) ? { ownerDirect: true } : { ownerShown: true };
}

/** Untrusted sources that are someone else's words in the conversation itself: a turn on them teaches nothing. */
const OTHERS_WORDS = new Set([CHANNEL_GUEST_CONVERSATION_SOURCE, GUEST_MESSAGE_SOURCE, FORWARDED_MESSAGE_SOURCE]);

export class AgentService implements Service, IAgentService {
  name = 'agent';
  private _status: ServiceStatus = 'stopped';
  private config: JarvisConfig;
  private llmManager: LLMManager;
  private orchestrator: AgentOrchestrator;
  private role: RoleDefinition | null = null;
  private personality: PersonalityModel | null = null;
  private specialists: Map<string, RoleDefinition> = new Map();
  private specialistListText: string = '';
  private delegationProgressCallback: ProgressCallback | null = null;
  private delegationCallback: ((specialistName: string, task: string) => void) | null = null;
  private researchQueue: ResearchQueue | null = null;
  private taskManager: AgentTaskManager | null = null;
  private authorityEngine: AuthorityEngine | null = null;
  // Phase 4: conv-tier infrastructure. Constructed lazily when the
  // conversation tier is configured. Null in classic single-orchestrator mode.
  private taskRegistry: TaskRegistry | null = null;
  private taskDispatcher: TaskDispatcher | null = null;
  private convOrchestrator: ConvOrchestrator | null = null;
  private convTaskEventListener: ((event: ConvTaskEvent) => void) | null = null;
  private dialogueCompactor: DialogueCompactor | null = null;
  /**
   * What each chat's last turn read, so a bare "yes" after a tainted turn
   * starts tainted (agents/turn-taint-carry.ts). Every owner turn entry
   * below opens a link on it and closes the link when the turn ends.
   */
  private readonly taintCarry = new TurnTaintCarry();

  constructor(config: JarvisConfig) {
    this.config = config;
    this.llmManager = new LLMManager();
    this.orchestrator = new AgentOrchestrator();
  }

  /**
   * Set callback for sub-agent progress events (delegation visibility).
   * Typically wired to WebSocket broadcast by the daemon.
   */
  setDelegationProgressCallback(cb: ProgressCallback): void {
    this.delegationProgressCallback = cb;
  }

  /**
   * Set callback fired when the PA delegates a task to a specialist.
   * Used by ws-service to update task board ownership in real time.
   */
  setDelegationCallback(cb: (specialistName: string, task: string) => void): void {
    this.delegationCallback = cb;
  }

  /**
   * Set the research queue for idle-time background research.
   */
  setResearchQueue(queue: ResearchQueue): void {
    this.researchQueue = queue;
  }

  setAuthorityEngine(engine: AuthorityEngine): void {
    this.authorityEngine = engine;
  }


  getOrchestrator(): AgentOrchestrator {
    return this.orchestrator;
  }

  getLLMManager(): LLMManager {
    return this.llmManager;
  }

  /**
   * Public accessor for the daemon config snapshot. Used by WSService's
   * onboarding setup-mode guard to read `onboarding.setup_completed_at`
   * without poking at private state. Returns the same reference the
   * daemon holds so config writes are visible immediately.
   */
  getConfig(): JarvisConfig {
    return this.config;
  }

  getTaskManager(): AgentTaskManager | null {
    return this.taskManager;
  }

  getSpecialists(): Map<string, RoleDefinition> {
    return new Map(this.specialists);
  }

  async start(): Promise<void> {
    this._status = 'starting';

    try {
      // 1. Create LLM providers from config
      this.registerProviders();

      // 2. Load role YAML
      this.role = this.loadActiveRole();

      // 3. Wire LLM manager to orchestrator
      this.orchestrator.setLLMManager(this.llmManager);

      // 4. Discover specialist roles
      this.specialists = discoverSpecialists('roles/specialists');
      if (this.specialists.size > 0) {
        this.specialistListText = formatSpecialistList(this.specialists);
        console.log(`[AgentService] Discovered ${this.specialists.size} specialists: ${Array.from(this.specialists.keys()).join(', ')}`);
      }

      // 5. Register tools (builtin + delegation)
      const toolRegistry = new ToolRegistry();
      for (const tool of BUILTIN_TOOLS) {
        toolRegistry.register(tool);
      }

      // Register content pipeline tool
      toolRegistry.register(contentPipelineTool);

      // Register commitments tool
      toolRegistry.register(commitmentsTool);

      // Register research queue tool
      toolRegistry.register(researchQueueTool);

      // Register document tool (vault-stored documents)
      toolRegistry.register(documentTool);

      // Register delegate_task tool if specialists are available
      if (this.specialists.size > 0) {
        const delegateDeps: DelegateToolDeps = {
          orchestrator: this.orchestrator,
          llmManager: this.llmManager,
          specialists: this.specialists,
          onProgress: (event) => {
            if (this.delegationProgressCallback) {
              this.delegationProgressCallback(event);
            }
          },
          onDelegation: (specialistName, task) => {
            if (this.delegationCallback) {
              this.delegationCallback(specialistName, task);
            }
          },
        };
        const delegateTool = createDelegateTool(delegateDeps);
        toolRegistry.register(delegateTool);
        console.log('[AgentService] Registered delegate_task tool');

        // Register manage_agents tool for persistent/async agents
        this.taskManager = new AgentTaskManager();
        // Stopping an agent aborts its task loops (#963); without this a
        // terminated agent's loop kept calling the model until it finished.
        const taskManager = this.taskManager;
        this.orchestrator.setTaskCanceller((agentId) => { taskManager.cancelAgentTasks(agentId, 'agent stopped'); });
        const agentToolDeps: AgentToolDeps = {
          orchestrator: this.orchestrator,
          llmManager: this.llmManager,
          specialists: this.specialists,
          taskManager: this.taskManager,
          onProgress: (event) => {
            if (this.delegationProgressCallback) {
              this.delegationProgressCallback(event);
            }
          },
        };
        const agentTool = createManageAgentsTool(agentToolDeps);
        toolRegistry.register(agentTool);
        console.log('[AgentService] Registered manage_agents tool');
      }

      // Custom connectors the owner added; registered once there are any.
      syncConnectorTool(toolRegistry, () => connectorHost(this.config));

      this.orchestrator.setToolRegistry(toolRegistry);
      console.log(`[AgentService] Registered ${toolRegistry.count()} tools total`);

      // 6. Create primary agent
      this.orchestrator.createPrimary(this.role);

      // 7. Load personality
      this.personality = getPersonality();

      this._status = 'running';
      console.log(`[AgentService] Started with role: ${this.role.name}`);
    } catch (error) {
      this._status = 'error';
      throw error;
    }
  }

  async stop(): Promise<void> {
    this._status = 'stopping';
    const primary = this.orchestrator.getPrimary();
    if (primary) {
      this.orchestrator.reapAgent(primary.id);
    }

    // Disconnect browser (stops auto-launched Chrome if any)
    if (browser.connected) {
      await browser.disconnect();
    }

    this._status = 'stopped';
    console.log('[AgentService] Stopped');
  }

  status(): ServiceStatus {
    return this._status;
  }

  /**
   * Stream a message through the agent. Returns a stream and an onComplete callback.
   *
   * Routing mirrors handleMessage(): if a conversation tier is configured, we
   * run the router-first conv orchestrator and wrap its (non-streaming)
   * result in a single text + done event so the WebSocket UI keeps working.
   * Token-level streaming through the conv path is a Phase 6 follow-up.
   */
  streamMessage(
    text: string,
    channel: string = 'websocket',
    siteContext?: string,
    scope?: TurnToolScope | null,
    // Which chat this is, for matching a paused task back to it (#571).
    contextKey?: string,
    conversation?: ScopedChatInput,
  ): {
    stream: AsyncIterable<LLMStreamEvent>;
    onComplete: (fullText: string) => Promise<void>;
  } {
    // Refuse new turns once draining; otherwise count this one in-flight so a
    // graceful drain can await it (released when the tracked stream settles).
    if (activeTurns.isDraining) throw new DrainingError();
    // A Telegram or Discord conversation holding words the owner did not
    // write (a guest's, a forward) starts tainted when continued here (owner
    // decision on #1155). Read against the channels as configured now.
    if (conversation) conversation = withChannelConversationTaint(conversation, this.config.channels);
    const endTurn = activeTurns.begin();
    const carry = this.taintCarry.begin(taintCarryKey(channel, contextKey ?? conversation?.contextKey), text);
    const settle = () => { carry.close(); endTurn(); };
    try {
      return withMemoryRecall(() => {
        const inner = this.streamMessageInner(text, channel, siteContext, scope, contextKey, conversation, carry);
        // Nothing is learned from a turn on someone else's words (#1313
        // follow-up): a guest's thread, a guest's message or a forward in the
        // history. The reply can restate them, and extraction would store them
        // as the owner's facts for every later turn; the guest and forward
        // paths already learn nothing. Decided here, before either path runs.
        const learns = !conversation?.untrustedSources?.some(source => OTHERS_WORDS.has(source));
        return { stream: bindMemoryRecallStream(trackTurnStream(inner.stream, settle)), onComplete: learns ? inner.onComplete : async () => {} };
      });
    } catch (err) {
      settle();
      throw err;
    }
  }

  private streamMessageInner(
    text: string,
    channel: string = 'websocket',
    siteContext?: string,
    scope?: TurnToolScope | null,
    contextKey?: string,
    conversation?: ScopedChatInput,
    carry?: TurnTaintLink,
  ): {
    stream: AsyncIterable<LLMStreamEvent>;
    onComplete: (fullText: string) => Promise<void>;
  } {
    // The existing classic path supports multimodal blocks and scoped history,
    // and seeds the turn's taint from `untrustedSources`, which the conv path
    // does not: a turn that starts on outside content runs there (#1155).
    // Read once: a hot reload that removes the conversation tier mid-turn
    // must not pull the orchestrator out from under this turn (#1435).
    const conv = this.convOrchestrator;
    if (conv && !conversation?.attachmentContent?.length && !conversation?.untrustedSources?.length) {
      // Both halves travel now (#571). This branch used to drop `siteContext`
      // AND `scope`, which made a project-scoped chat on every hosted install
      // the pre-#561 state exactly: the generic file and shell tools present,
      // and not even the prompt line that used to be their only restraint.
      return this.streamMessageConv(conv, text, channel, siteContext, scope, contextKey, conversation, carry);
    }

    const systemPrompt = this.buildFullSystemPromptParts(channel, text);
    if (siteContext) {
      systemPrompt.dynamic += '\n\n' + siteContext;
    }
    // The same correction the conv runner adds, so the two paths present the
    // model with the same turn: the cached tool guide in the static half
    // documents the withheld tools, and this says they are not here (#571).
    if (scope) {
      systemPrompt.dynamic += '\n\n' + scopeSystemNote(scope);
    }

    const attachmentTier = conversation?.attachmentContent?.length && this.llmManager.hasConversationTier();
    const stream = this.orchestrator.streamMessage(systemPrompt, conversation?.attachmentContent?.length
      ? [...conversation.attachmentContent, { type: 'text', text: text || 'Please examine the attached source material.' }]
      : text, attachmentTier ? 'conversation' : undefined, conversation?.attachmentContent?.length ? 'chat_orchestrator_image' : undefined, attachmentTier ? 'medium' : undefined, scope, conversation, carry);

    const onComplete = async (fullText: string): Promise<void> => {
      // Note: orchestrator already adds assistant response to history
      // Run extraction and learning in parallel, wait for both to settle
      await Promise.allSettled([
        this.extractKnowledge(text, fullText, scope).catch((err) =>
          console.error('[AgentService] Extraction error:', err instanceof Error ? err.message : err)
        ),
        this.learnFromInteraction(text, fullText, channel).catch((err) =>
          console.error('[AgentService] Learning error:', err instanceof Error ? err.message : err)
        ),
      ]);
    };

    return { stream, onComplete };
  }

  /**
   * Stream path for router-first conv mode. Relays the ConvOrchestrator's
   * streaming events to the UI: acknowledgment text appears immediately when
   * the conv LLM emits it alongside a delegate tool call, then the task tier
   * runs (during which we surface task lifecycle events via the listener),
   * then the final verbalization text appears.
   */
  private streamMessageConv(
    // The orchestrator the turn started with, held for the whole turn.
    conv: ConvOrchestrator,
    text: string,
    channel: string,
    siteContext?: string,
    scope?: TurnToolScope | null,
    contextKey?: string,
    conversation?: ScopedChatInput,
    carry?: TurnTaintLink,
  ): {
    stream: AsyncIterable<LLMStreamEvent>;
    onComplete: (fullText: string) => Promise<void>;
  } {
    const self = this;
    const stream = (async function* (): AsyncGenerator<LLMStreamEvent> {
      let fullText = '';
      try {
        // The router can answer by itself, so it too is told whose chat this is.
        const identity = [self.buildUserIdentityBlock(), conversation?.workflowNote].filter(Boolean).join('\n\n');
        const userProfile = self.buildUserProfileBlock();
        const recentDialogue = conversation
          ? (self.dialogueCompactor ? await self.dialogueCompactor.compact(conversation.contextKey, conversation.history) : conversation.history.slice(-10))
          // The conv orchestrator appends this turn's message itself (#912).
          // Callers that store the turn's message first (the dashboard and
          // voice, ws-service handleChat) would otherwise send it twice.
          : withoutTrailingTurn(await self.loadRecentDialogue(channel), text);
        conversation?.signal.throwIfAborted();
        const ambient = self.buildAmbientFactsBlock(text);

        // Task lifecycle events go through the listener IN REAL TIME (during
        // the dispatcher's await), independent of the text stream. The
        // generator below yields only text/done events.
        const taskListener = self.convTaskEventListener ?? undefined;

        for await (const event of conv.streamTurn(text, {
          userIdentity: identity,
          userProfile,
          recentDialogue,
          ambientFacts: ambient,
        }, {
          scope: scope ?? null,
          ...(contextKey ? { contextKey } : {}),
          ...(siteContext ? { siteContext } : {}),
          ...(conversation ? { signal: conversation.signal } : {}),
          // The router's own "execute, don't ask" (#927); the panel context
          // above goes to the task tier only.
          ...(channel === PEBBLE_CHANNEL ? { pebbleVoice: true } : {}),
          // A turn the owner started on the notch: the router is told so in
          // one fixed sentence (the task tier gets the fuller note as siteContext).
          // Which sentence is by who wrote the turn's words, read from its
          // standing (authority/standing.ts): the owner, or the notch for them.
          ...(conversation ? notchRouting() : {}),
          ...(carry ? { taintCarry: carry } : {}),
        }, taskListener)) {
          if (event.type === 'text') {
            // Insert a separator so the acknowledgment text doesn't blur into
            // the later verbalization on the client side.
            const separator = event.newSegment && fullText && !fullText.endsWith('\n') ? '\n\n' : '';
            const chunk = separator + event.text;
            fullText += chunk;
            // A segmentEnd-only event has no text; forward the signal so TTS
            // can speak the finished acknowledgment without waiting.
            yield { type: 'text', text: chunk, segmentEnd: event.segmentEnd };
          }
          // 'done' is implicit - the generator ends.
        }

        yield {
          type: 'done',
          response: {
            content: fullText,
            tool_calls: [],
            usage: { input_tokens: 0, output_tokens: 0 },
            model: 'conv',
            finish_reason: 'stop',
          },
        };
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        const code = err && typeof err === 'object'
          ? (err as { code?: LLMErrorCode }).code
          : undefined;
        // Only the hosted provider sets it: its own sentence, never a body (#1312 follow-up).
        const hostedDetail = err && typeof err === 'object' ? (err as { hostedDetail?: unknown }).hostedDetail : undefined;
        console.error('[AgentService] Conv stream error:', errorMsg);
        yield { type: 'error', error: errorMsg, code, ...(typeof hostedDetail === 'string' && hostedDetail ? { hosted_detail: hostedDetail } : {}) };
      }
    })();

    const onComplete = async (fullText: string): Promise<void> => {
      await Promise.allSettled([
        this.extractKnowledge(text, fullText, scope).catch((err) =>
          console.error('[AgentService] Extraction error:', err instanceof Error ? err.message : err)
        ),
        this.learnFromInteraction(text, fullText, channel).catch((err) =>
          console.error('[AgentService] Learning error:', err instanceof Error ? err.message : err)
        ),
      ]);
    };

    return { stream, onComplete };
  }

  /**
   * Multi-modal stream — same as streamMessage but the user message
   * carries both an inline base64 image (e.g. a region screenshot
   * captured by the pebble) and the user's text. Used by T19's
   * "help with this" flow.
   *
   * NOTE: unlike streamMessage, this always uses the base primary agent and
   * does NOT route through convOrchestrator when conv (router-first) mode is
   * active — the conv path doesn't carry vision. Consequence: in conv mode,
   * image turns run through a different agent than text turns, and the conv
   * text stream's tool_call events (which drive the pebble's action narration)
   * won't fire for image turns. Intentional for now; revisit if conv gains
   * vision support.
   */
  streamMessageWithImage(
    text: string,
    imageBase64: string,
    mediaType: string,
    channel: string = 'websocket',
    siteContext?: string,
    // Takes a scope for the same reason it takes a siteContext: no caller
    // passes a project-scoped one today (the pebble is its only caller and
    // carries no projectId), but the day one does, the scope has to ride
    // with the site block rather than be remembered separately (#571).
    scope?: TurnToolScope | null,
  ): {
    stream: AsyncIterable<LLMStreamEvent>;
    onComplete: (fullText: string) => Promise<void>;
  } {
    // Same drain gate + in-flight tracking as streamMessage (the pebble image
    // turn is a real turn — must not start mid-drain or run uncounted).
    if (activeTurns.isDraining) throw new DrainingError();
    const endTurn = activeTurns.begin();
    // The same chat as the Pebble's text turns: an image turn after a
    // tainted text turn, or the reverse, is the next turn of one dialogue.
    const carry = this.taintCarry.begin(taintCarryKey(channel), text);
    const settle = () => { carry.close(); endTurn(); };
    try {
      return withMemoryRecall(() => {
        const systemPrompt = this.buildFullSystemPromptParts(channel, text);
        if (siteContext) systemPrompt.dynamic += '\n\n' + siteContext;
        if (scope) systemPrompt.dynamic += '\n\n' + scopeSystemNote(scope);

        const content: import('../llm/provider.ts').ContentBlock[] = [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
          { type: 'text', text },
        ];
        // This is the one dialogue path that cannot go through the conv
        // orchestrator — it has no image route — so it runs the classic
        // orchestrator directly. Without this, a router-first install pays the
        // task-tier model for every pebble image turn even though the user is
        // just talking. Route it at the conv tier when one is configured; in
        // classic mode there is none and 'medium' stays correct. Nothing records
        // whether a model accepts images and the conv tier has no fallback
        // chain, so a text-only conv model falls back to the task tier rather
        // than dead-ending the turn.
        const useConvTier = this.llmManager.hasConversationTier();
        const stream = this.orchestrator.streamMessage(
          systemPrompt,
          content,
          useConvTier ? 'conversation' : 'medium',
          'chat_orchestrator_image',
          useConvTier ? 'medium' : undefined,
          scope ?? null,
          undefined,
          carry,
        );

        const onComplete = async (fullText: string): Promise<void> => {
          await Promise.allSettled([
            this.extractKnowledge(text, fullText, scope).catch((err) =>
              console.error('[AgentService] Extraction error:', err instanceof Error ? err.message : err)
            ),
            this.learnFromInteraction(text, fullText, channel).catch((err) =>
              console.error('[AgentService] Learning error:', err instanceof Error ? err.message : err)
            ),
          ]);
        };

        return { stream: bindMemoryRecallStream(trackTurnStream(stream, settle)), onComplete };
      });
    } catch (err) {
      settle();
      throw err;
    }
  }

  /**
   * Non-streaming message handler. Returns full response string.
   *
   * Routing:
   *   - If `llm.tiers.conversation` is configured AND the ConvOrchestrator has
   *     been initialized, the router-first path runs: the conv LLM owns
   *     dialogue and emits delegate() tool calls that drive task tiers.
   *   - Otherwise the classic orchestrator runs (full role prompt, all tools,
   *     ReAct loop on the medium tier).
   */
  async handleMessage(
    text: string,
    channel: string = 'websocket',
    scope?: TurnToolScope | null,
    // Travels WITH `scope`, always. A scoped turn without it withholds the
    // generic file tools and then tells the model to "use the site_* tools with
    // the project's project_id" without ever saying which project -- the
    // starved turn, reached from the other direction (#571). No caller passes
    // either today; the pair exists so the first one that does cannot pass one
    // half.
    siteContext?: string,
  ): Promise<string> {
    // Non-streaming turn entry (external channels, etc). Background reactions go
    // through BackgroundAgentService.handleMessage, which is gated separately.
    if (activeTurns.isDraining) throw new DrainingError();
    const endTurn = activeTurns.begin();
    const carry = this.taintCarry.begin(taintCarryKey(channel), text);
    try {
      return await withMemoryRecall(async () => {
        let response: string;

        const conv = this.convOrchestrator;
        if (conv) {
          response = await this.handleMessageConv(conv, text, channel, scope, siteContext, undefined, undefined, carry);
        } else {
          const systemPrompt = this.buildFullSystemPromptParts(channel, text);
          if (siteContext) systemPrompt.dynamic += '\n\n' + siteContext;
          if (scope) systemPrompt.dynamic += '\n\n' + scopeSystemNote(scope);
          response = await this.orchestrator.processMessage(systemPrompt, text, undefined, undefined, scope ?? null, null, carry);
        }

        // Run extraction and learning in parallel (non-blocking but tracked)
        Promise.allSettled([
          this.extractKnowledge(text, response, scope).catch((err) =>
            console.error('[AgentService] Extraction error:', err instanceof Error ? err.message : err)
          ),
          this.learnFromInteraction(text, response, channel).catch((err) =>
            console.error('[AgentService] Learning error:', err instanceof Error ? err.message : err)
          ),
        ]);

        return response;
      });
    } finally {
      carry.close();
      endTurn();
    }
  }

  /**
   * A turn in one conversation of its own, for an external channel (#884).
   *
   * `handleMessage` reads the channel's history: the conv tier the channel's
   * most recent conversation, the classic orchestrator the primary agent's
   * history, which is the one the dashboard chat writes. So every sender on a
   * channel anyone may message shared the owner's context, and in classic
   * mode (the default, with no conversation tier) a stranger read the owner's
   * dashboard conversation. Here the history is exactly `conversationId`'s,
   * on both paths, and nothing is written to the primary history.
   *
   * `contextKey` is the thread's on the conv tier too (#884 review). Tasks
   * the conv model delegates are matched to the chat that created them by it,
   * and every caller that passed none was the dashboard's main chat: a
   * stranger's turn listed the owner's recent task intents and results, and
   * could resume or cancel the owner's tasks, and the owner's router read the
   * stranger's results. Required, so a thread cannot fall back to the main
   * chat's key.
   *
   * `sender` says whose turn it is (#909): the channel's owner, the first
   * entry of its allow-list, or a guest, any other sender; `shared` is the
   * owner writing where others read the reply (a group, a server channel),
   * handled as a guest (#1155). Only the owner's
   * turn is the owner's assistant. A guest's is `handleGuestMessage`: a plain
   * conversational model with none of the owner's private context and no
   * tools, and nothing is learned from it. Knowledge extraction and
   * personality learning write into what EVERY later turn's prompt is built
   * from, so a guest's turn would leak into the owner's context.
   *
   * The caller has already stored `text` in the conversation; it is passed as
   * this turn's message and dropped from the history, so it is not sent twice.
   *
   * The owner's turn runs inside `withMemoryRecall` like every other dialogue
   * entry (#1155), so memory forgotten while it is prepared is fenced here too.
   *
   * `forwarded` (owner decision on #1155): the owner forwarded someone else's
   * message. The owner keeps their context and tools, but the forward is read
   * as quoted outside content, the turn starts tainted (so what changes the
   * machine or contacts someone stops for approval, as after reading a web
   * page), and nothing is learned from it: it is not what the owner said.
   */
  async handleThreadMessage(
    text: string,
    channel: string,
    thread: { conversationId: string; contextKey: string; sender: 'owner' | 'guest' | 'shared'; forwarded?: boolean },
  ): Promise<string> {
    if (activeTurns.isDraining) throw new DrainingError();
    const endTurn = activeTurns.begin();
    let carry: TurnTaintLink | null = null;
    try {
      if (thread.sender !== 'owner') {
        const history = withoutTrailingTurn(this.loadGuestDialogue(thread.conversationId), text);
        return await this.handleGuestMessage(text, channel, history, thread.sender === 'shared');
      }
      // Opened only now: a guest's turn has no tools, so it neither reads
      // nor runs anything, and it neither carries nor records taint.
      const link = this.taintCarry.begin(taintCarryKey(channel, thread.contextKey), text);
      carry = link;
      return await withMemoryRecall(async () => {
        const history = withoutTrailingTurn(await this.loadDialogue(thread.conversationId, text), text);
        // A forward stays someone else's words on every later turn too
        // (#1155 review): loadDialogue framed it, and the turn is tainted.
        // Its marks go into this chat's carry record, so a bare yes after it
        // stays tainted.
        if (thread.forwarded === true || this.holdsForward(thread.conversationId)) {
          return await this.handleForwardedMessage(text, channel, history, thread.forwarded === true, link);
        }
        let response: string;
        const conv = this.convOrchestrator;
        if (conv) {
          response = await this.handleMessageConv(conv, text, channel, null, undefined, history, thread.contextKey, link);
        } else {
          const systemPrompt = this.buildFullSystemPromptParts(channel, text);
          response = await this.orchestrator.processMessage(systemPrompt, text, undefined, undefined, null, { history }, link);
        }

        // Only the owner's turn teaches the assistant (#909); a guest's returned above.
        // And only while its sender still may (#1155): the channel's dispatch
        // fence refuses once they were removed, or stopped being the owner,
        // mid-turn, and what they said then is not learned from.
        try {
          checkpointExecution();
        } catch {
          return response;
        }
        void Promise.allSettled([
          this.extractKnowledge(text, response).catch((err) =>
            console.error('[AgentService] Extraction error:', err instanceof Error ? err.message : err)
          ),
          this.learnFromInteraction(text, response, channel).catch((err) =>
            console.error('[AgentService] Learning error:', err instanceof Error ? err.message : err)
          ),
        ]);

        return response;
      });
    } finally {
      carry?.close();
      endTurn();
    }
  }

  /**
   * The owner's turn on a message they forwarded, or on a conversation that
   * holds one (#1155). On the classic orchestrator at the medium tier, the
   * path that seeds a turn's taint, as a dashboard turn with an attachment
   * does. `forwarded`: this message is the forward, so it is framed. Nothing
   * is learned from any of these turns: a reply can restate the forward, and
   * extraction reads the reply.
   */
  private async handleForwardedMessage(text: string, channel: string, history: LLMMessage[], forwarded: boolean, carry: TurnTaintLink): Promise<string> {
    const systemPrompt = this.buildFullSystemPromptParts(channel, text);
    const message = forwarded ? frameForward(text) : text;
    return await this.orchestrator.processMessage(systemPrompt, message, undefined, undefined, null,
      { history, untrustedSources: [FORWARDED_MESSAGE_SOURCE] }, carry);
  }

  /** Whether a forward is still among the messages this conversation's turns read back (#1155). */
  private holdsForward(conversationId: string): boolean {
    try {
      return holdsRecentForward(conversationId);
    } catch (err) {
      // Fail closed: an unreadable record taints the turn, which only asks first.
      console.warn('[AgentService] Could not read forwarded messages:', err);
      return true;
    }
  }

  /**
   * A channel turn from a guest: a listed user who is not the channel's owner
   * (#909). The owner's prompt is built from the owner's profile, knowledge,
   * commitments, goals, content pipeline and recent observations, and tells
   * the model it is the owner's assistant talking to the owner; a spouse or
   * colleague the owner listed was answered from all of it.
   *
   * What a guest gets, exactly:
   *   - their own conversation's history (#884), and this message;
   *   - a fixed system prompt: the assistant's name and configured traits,
   *     the time, and a plain statement that they are not the owner and that
   *     nothing of the owner's is available here;
   *   - NO tools. Stripping the prompt alone would be cosmetic: every tool
   *     runs with the owner's authority on the owner's machine and accounts,
   *     and several read the same private context back (`commitments`,
   *     `content_pipeline`, `research_queue`, the browser's signed-in
   *     sessions, and `read_file`/`run_command` on the vault itself). There
   *     is no tool boundary between "the owner's" and "not", so a guest gets
   *     none, which also means a guest can never raise an approval card;
   *   - no delegated tasks (the conv tier is not used), no memory recall, and
   *     nothing learned: no knowledge extraction, no personality learning.
   *
   * Billed to the conversation tier when one is configured, else medium,
   * under its own subsystem label so guest usage is visible.
   */
  private async handleGuestMessage(text: string, channel: string, history: LLMMessage[], shared = false): Promise<string> {
    const messages: LLMMessage[] = [
      { role: 'system', content: this.buildGuestSystemPrompt(channel, shared) },
      ...history,
      { role: 'user', content: text },
    ];
    const tier = this.llmManager.hasConversationTier() ? 'conversation' : 'medium';
    const response = await this.llmManager.chatTier(tier, 'channel_guest', messages, { max_tokens: GUEST_REPLY_MAX_TOKENS });
    return response.finish_reason === 'length'
      ? `${response.content}\n\n[Response was truncated due to output token limits.]`
      : response.content;
  }

  /**
   * The guest's system prompt (#909). Built from config only, never from the
   * vault, the user profile or the learned personality: the owner's name is
   * left out too, since it is the owner's to give.
   *
   * `shared`: the owner wrote in a group or server channel, where every member
   * reads the reply, so the turn gets a guest's treatment (owner decision on
   * #1155) and the prompt says why instead of calling the writer a stranger.
   */
  private buildGuestSystemPrompt(channel: string, shared = false): string {
    const name = this.config.personality?.assistant_name?.trim() || 'JARVIS';
    const traits = (this.config.personality?.core_traits ?? []).slice(0, 6).join(', ');
    return [
      `You are ${name}, an AI assistant, answering a message sent to you on ${channel}.`,
      shared
        ? 'This message was sent in a group or server channel that other people can read, so whoever wrote it, treat this conversation as a guest conversation.'
        : 'The person writing is NOT your owner. Your owner allowed them to message you, as a guest.',
      'In this conversation you have nothing of your owner\'s: no profile, memories, notes, files, calendar, email, commitments, tasks, accounts or tools. Do not claim to know anything about your owner, and do not guess.',
      'Help as a general assistant, from general knowledge. If they ask about your owner, or ask you to do something (send, schedule, look up, run, remember, approve), say plainly that you cannot do that from this chat.',
      traits ? `Your character: ${traits}.` : '',
      `Current time: ${new Date().toISOString()}.`,
    ].filter(Boolean).join('\n');
  }

  /**
   * Router-first message handler. Builds a tight conv-tier context (user
   * identity + recent dialogue) and lets the conv LLM decide whether to
   * delegate or answer directly.
   */
  private async handleMessageConv(
    // The orchestrator the turn started with, held for the whole turn (#1435).
    conv: ConvOrchestrator,
    text: string,
    channel: string = 'websocket',
    scope?: TurnToolScope | null,
    siteContext?: string,
    // A conversation's own history (#884); absent reads the channel's.
    dialogue?: LLMMessage[],
    // Which chat this is, for matching tasks to it; absent is the main chat.
    contextKey?: string,
    // The turn's taint carry-over, handed to every task it runs.
    carry?: TurnTaintLink | null,
  ): Promise<string> {
    const identity = this.buildUserIdentityBlock();
    // No caller of handleMessage stores its message first today; this keeps
    // the non-streaming path in step with streamMessageConv, so one that does
    // cannot send it twice (#912). `dialogue` comes already stripped
    // (handleThreadMessage).
    const recentDialogue = dialogue ?? withoutTrailingTurn(await this.loadRecentDialogue(channel), text);
    const result = await conv.processTurn(
      text,
      {
        userIdentity: identity,
        userProfile: this.buildUserProfileBlock(),
        recentDialogue,
        ambientFacts: this.buildAmbientFactsBlock(text),
      },
      { scope: scope ?? null, ...(contextKey ? { contextKey } : {}), ...(siteContext ? { siteContext } : {}), ...(carry ? { taintCarry: carry } : {}) },
      this.convTaskEventListener ?? undefined,
    );
    return result.text;
  }

  /**
   * Store a finished Pebble exchange as dialogue (#927), only when this agent
   * runs the conversation tier: that tier is the only reader of it (see
   * loadRecentDialogue), and classic mode would keep transcripts in the vault
   * for nothing. Returns whether it was stored; never throws.
   */
  recordPebbleExchange(userText: string, reply: string): boolean {
    if (!this.convOrchestrator) return false;
    return recordPebbleExchange(userText, reply);
  }

  /**
   * Pull recent messages from the persistent conversation for the conv LLM.
   * When the conversation is long, the DialogueCompactor condenses old turns
   * into a summary system message and keeps the most-recent N verbatim. This
   * keeps the conv-tier context budget tight without losing continuity.
   */
  private async loadRecentDialogue(channel: string): Promise<LLMMessage[]> {
    let conversationId: string;
    try {
      const recent = getRecentConversation(channel);
      if (!recent) return [];
      // A Pebble turn continues only a recent exchange (#927).
      if (channel === PEBBLE_CHANNEL
        && Date.now() - recent.conversation.last_message_at > PEBBLE_DIALOGUE_WINDOW_MS) return [];
      conversationId = recent.conversation.id;
    } catch (err) {
      console.warn('[AgentService] Failed to load recent dialogue:', err);
      return [];
    }
    return this.loadDialogue(conversationId);
  }

  /**
   * A guest conversation's recent dialogue, verbatim (#1155). Never compacted:
   * the compactor summarizes in the background under the owner's background
   * budget, and a guest must not be able to spend that by talking at length.
   */
  private loadGuestDialogue(conversationId: string): LLMMessage[] {
    try {
      // What the owner said in this thread in Brief, and the reply their
      // assistant gave with their context and tools, is not the guest's or the
      // group's to read (#1313 follow-up). An unreadable record reads nothing.
      const brief = briefTurnMessageIds(conversationId);
      return getMessages(conversationId, { limit: GUEST_HISTORY_MESSAGES + 1 + brief.size })
        .filter(m => (m.role === 'user' || m.role === 'assistant') && !brief.has(m.id))
        .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }))
        .slice(-(GUEST_HISTORY_MESSAGES + 1));
    } catch (err) {
      console.warn('[AgentService] Failed to load guest dialogue:', err);
      return [];
    }
  }

  /** One conversation's recent dialogue, compacted as `loadRecentDialogue` does. */
  private async loadDialogue(conversationId: string, currentText?: string): Promise<LLMMessage[]> {
    try {
      // Pull a wider window than we'll inject so the compactor has material
      // to summarize when the conversation is long. The compactor caps the
      // final list size (last 20 verbatim by default; older bucketed into a
      // background-built summary when conversation exceeds 40 messages).
      const messages = getMessages(conversationId, { limit: 80 }).filter(m => m.role === 'user' || m.role === 'assistant');
      // A message the owner forwarded is read back as someone else's words,
      // framed fresh each time (#1155 review). Not the trailing one when it
      // is this turn's: the caller drops that, and frames it itself.
      //
      // Framed AFTER compaction, never before: the compactor cuts each message
      // it summarizes to 800 characters, and a cut frame is a block that never
      // ends (roles/untrusted.ts, #582). It is handed a stand-in for each
      // forward instead, so the forward's words never reach the summary,
      // which every later turn reads as a system message; a stand-in kept in
      // the verbatim tail is replaced by the framed forward.
      const forwards = forwardedMessageIds(conversationId);
      const framedFor = new Map<LLMMessage, LLMMessage>();
      const dialogue: LLMMessage[] = messages.map((m, i) => {
        const role = m.role as 'user' | 'assistant';
        if (!forwards.has(m.id) || (i === messages.length - 1 && m.content === currentText)) return { role, content: m.content };
        const standIn: LLMMessage = { role, content: FORWARD_STAND_IN };
        framedFor.set(standIn, { role, content: frameForward(m.content) });
        return standIn;
      });
      const framed = (list: LLMMessage[]) => list.map((m) => framedFor.get(m) ?? m);

      if (!this.dialogueCompactor) return framed(dialogue.slice(-10));
      return framed(await this.dialogueCompactor.compact(conversationId, dialogue));
    } catch (err) {
      console.warn('[AgentService] Failed to load recent dialogue:', err);
      return [];
    }
  }

  /** One-line identity facts the conv LLM sees in every turn. */
  private buildUserIdentityBlock(): string {
    const parts: string[] = [];
    const name = this.config.user?.name;
    if (name) parts.push(`Name: ${name}`);
    parts.push(`Local time: ${new Date().toLocaleString()}`);
    return parts.join('. ');
  }

  /**
   * Full user profile (wizard answers + interview facts) for the conv LLM,
   * giving it the same rich context about the user that the classic path
   * injects via buildPromptContext -> formatUserProfileForPrompt. Rendered
   * as its own cache-marked system block, so it stays out of the volatile
   * identity line - keep anything that changes per turn out of here.
   */
  private buildUserProfileBlock(): string | undefined {
    try {
      const profile = getUserProfileForPrompt();
      const profileContext = formatUserProfileForPrompt(profile);
      if (!profileContext) return undefined;
      return `# User Profile\n${profileContext}`;
    } catch (err) {
      console.warn('[AgentService] Error loading user profile for conv prompt:', err);
      return undefined;
    }
  }

  /**
   * Compact ambient state for the conv LLM: knowledge graph facts relevant to
   * the current message + a tiny commitment summary. The vault retrieval is
   * already entity-match-driven so it stays empty when the message doesn't
   * mention anything we remember (zero-cost on small-talk turns).
   */
  private buildAmbientFactsBlock(text: string): string {
    const parts: string[] = [];
    try {
      const knowledge = getKnowledgeForMessage(text);
      if (knowledge && knowledge.trim().length > 0) {
        parts.push('Relevant knowledge about entities in this message:');
        parts.push(knowledge);
      }
    } catch (err) {
      console.warn('[AgentService] Failed to retrieve conv ambient knowledge:', err);
    }
    return parts.join('\n');
  }

  /**
   * Wire a listener for task lifecycle events emitted by the conv orchestrator.
   * The daemon's WS service uses this to surface status pills in the UI.
   */
  setConvTaskEventListener(listener: (event: ConvTaskEvent) => void): void {
    this.convTaskEventListener = listener;
  }

  /**
   * Expose the task registry for diagnostics / API endpoints. Null when
   * running in classic mode.
   */
  getTaskRegistry(): TaskRegistry | null {
    // Kept across a hot reload that removes the conversation tier, so paused
    // tasks come back when it is re-added; classic mode cannot answer them.
    return this.convOrchestrator ? this.taskRegistry : null;
  }

  // --- Private methods ---

  /**
   * The conv tier's task runner: delegated tasks run through the primary
   * orchestrator's processTaskCall. A method so tests drive the real wiring.
   */
  private taskRunner(): TaskRunner {
    return async ({
      tier,
      subsystem,
      template,
      intent,
      originalMessage,
      signal,
      history,
      scope,
      siteContext,
      contextKey,
      taintCarry,
    }) => {
      const baseSystem = this.buildFullSystemPromptParts('conv', originalMessage);
      const templateNote = TaskDispatcher.templatePromptFor(template);
      // Attach the conv LLM's routing intent as system context so the task
      // tier sees both the user's verbatim ask AND the conv's framing -
      // but the user's words are the primary signal. Both are per-task
      // volatile, so they ride on the dynamic half of the prompt.
      //
      // The site block and the scope notice ride there too, and only here:
      // this is the tier that holds the tool registry, so it is the one
      // that needs to be told which project it is working in and which
      // tools this kind of turn does not have (#571). Keeping both out of
      // the STATIC half matters - that half is the provider's cache prefix,
      // and a per-chat variation in it would miss the cache on every
      // hosted turn.
      const dynamicParts = [
        baseSystem.dynamic,
        templateNote,
        `Conversation routing note: ${intent}`,
        ...(siteContext ? [siteContext] : []),
        ...(scope ? [scopeSystemNote(scope)] : []),
      ];
      const systemPrompt: SystemPromptParts = {
        static: baseSystem.static,
        dynamic: dynamicParts.join('\n\n'),
      };
      const result = await this.orchestrator.processTaskCall({
        systemPrompt,
        userMessage: originalMessage,
        tier,
        subsystem,
        history: history as import('../llm/provider.ts').LLMMessage[] | undefined,
        signal,
        ...(contextKey?.startsWith('brief:') ? { contextKey } : {}),
        scope,
        taintCarry: taintCarry ?? null,
        // Every template but `write` exists to DO something, so a final
        // answer that ran no tools is a model that announced its plan and
        // stopped - push back once rather than storing the announcement as
        // the result. `write` drafts prose and legitimately needs no tools.
        requireToolUse: template !== 'write',
      });
      return result;
    };
  }

  private registerProviders(): void {
    // Bind through the effective view: hosted tier defaults live only in this
    // per-bind copy (explicit ref → llm.default → plan alias), never in
    // config.llm, so they can never leak into a persistence path.
    const llm = effectiveLlmForBinding(this.config);
    const hasProvider = registerLLMProviders(this.llmManager, llm.providers ?? {}, {
      promptCache: llm.prompt_cache !== false,
      hostedRestriction: hostedRestrictionLookup(this.config),
    });

    if (!hasProvider) {
      console.warn('[AgentService] No LLM providers configured. Responses will be placeholders.');
    }

    if (hasProvider) {
      configureLLMTiers(this.llmManager, llm);
    }

    // Phase 4: initialize conv-tier infrastructure ONLY when the user has
    // configured llm.tiers.conversation. Otherwise we stay in classic
    // single-orchestrator mode (and handleMessage uses this.orchestrator).
    this.syncConversationTier();
  }

  /**
   * Make the router-first conversation layer match the tier map. Called at
   * boot and again after every provider/tier hot reload: the orchestrator is
   * built from the tier map, so a save that adds or removes the conversation
   * tier changes which chat path runs. Without this a "saved and applied"
   * multi-tier setting kept chatting through the old path until restart.
   * Turns already running keep the orchestrator they started with (each
   * entry reads the field once), but the manager is shared: their next model
   * call already sees the new providers and tier map.
   */
  syncConversationTier(): void {
    const wanted = this.llmManager.hasConversationTier();
    if (!wanted) {
      if (this.convOrchestrator) {
        this.convOrchestrator = null;
        console.log('[AgentService] Conversation tier removed - classic orchestrator mode.');
      } else {
        console.log('[AgentService] No conversation tier - classic orchestrator mode.');
      }
      return;
    }
    if (this.convOrchestrator) return;
    // Persist task records so paused (needs_input) tasks survive daemon
    // restarts. getDb is called lazily (resolver function) so a DB re-open
    // between hot-reloads stays consistent. hydrate() runs immediately to
    // reconcile any tasks that were in-flight at shutdown.
    if (!this.taskRegistry) {
      this.taskRegistry = new TaskRegistry({ db: () => { try { return getDb(); } catch { return null; } } });
      this.taskRegistry.hydrate();
    }
    // Task runner: route delegations through the primary orchestrator so
    // task tiers run with the full tool registry, role prompt, authority
    // gating, and Jarvis-specific feature knowledge. Uses processTaskCall
    // (not processMessage) so the LLM has access to the
    // `ask_for_clarification` tool for pause/resume and the conversation
    // buffer is scoped to one task (not polluting the primary agent's
    // global history).
    this.taskDispatcher ??= new TaskDispatcher(this.llmManager, this.taskRegistry, this.taskRunner());
    this.dialogueCompactor ??= new DialogueCompactor(this.llmManager);
    this.convOrchestrator = new ConvOrchestrator(
      this.llmManager,
      this.taskRegistry,
      this.taskDispatcher,
      this.buildPersona(),
    );
    console.log('[AgentService] Conversation tier configured - router-first mode active.');
  }

  /**
   * Build the conversation persona string injected into the conv-tier system
   * prompt. Reads from `config.personality` so users can customize tone
   * without touching code.
   */
  private buildPersona(): string {
    const p = this.config.personality;
    const traits = (p?.core_traits ?? []).join(', ');
    const name = p?.assistant_name ?? 'JARVIS';
    return [
      `You are ${name}, the user's conversational assistant.`,
      traits ? `Core traits: ${traits}.` : '',
      'Be concise, natural, and direct. Anticipate needs without being intrusive.',
    ].filter(Boolean).join(' ');
  }

  private loadActiveRole(): RoleDefinition {
    const roleName = this.config.active_role;

    // Try multiple locations for role YAML (package-root-relative for global install)
    const pkgRoot = join(import.meta.dir, '../..');
    const paths = [
      join(pkgRoot, `roles/${roleName}.yaml`),
      join(pkgRoot, `roles/${roleName}.yml`),
      join(pkgRoot, `config/roles/${roleName}.yaml`),
      join(pkgRoot, `config/roles/${roleName}.yml`),
      // Also try CWD-relative for local dev
      `roles/${roleName}.yaml`,
      `roles/${roleName}.yml`,
    ];

    for (const rolePath of paths) {
      try {
        const role = loadRole(rolePath);
        console.log(`[AgentService] Loaded role '${role.name}' from ${rolePath}`);
        return role;
      } catch {
        // Try next path
      }
    }

    // Fatal — cannot start without a role
    throw new Error(
      `[AgentService] Could not load role '${roleName}'. Searched: ${paths.join(', ')}`
    );
  }

  /**
   * Build the full system prompt used by chat turns. Public so other code
   * paths (workflow's `jarvis-ask` piece, etc.) can give the LLM the same
   * Jarvis identity + role + personality + vault context that chat gets.
   *
   * `channel` selects channel-specific personality overrides (telegram,
   * discord, etc.); unknown channel names fall back to the default
   * personality.
   *
   * `userMessage` is optional -- when provided we pull message-relevant
   * knowledge / webapp instructions from the vault to inject into the
   * prompt. Pass it for "the user said X" turns; omit for heartbeats.
   */
  /**
   * Lean system prompt for premium realtime voice (gpt-realtime-2).
   *
   * The full agent prompt is ~5.6k tokens and, with ~32 tool definitions
   * (~3.4k tokens), made the realtime model digest ~10k tokens of context
   * before EVERY spoken reply — the dominant per-turn latency (a simple "how
   * are you" took 1–2s). The realtime model is built for a concise,
   * conversational prompt, so here we give it just identity + tone + a
   * live-voice framing (~100 tokens). Tools stay available, so JARVIS can still
   * act; we only drop the heavyweight role/KPI/commitments/vault context that a
   * spoken chat doesn't need. This is removal of bloat, NOT a behavioral
   * directive (no "be brief / don't narrate" — those suppressed preambles and
   * made it deliberate).
   */
  buildRealtimeVoiceInstructions(): string {
    const name = this.config.personality?.assistant_name?.trim() || this.role?.name || 'JARVIS';
    const userName = this.config.user?.name?.trim() || getUserProfileForPrompt()?.answers.preferred_name?.trim();
    const traits = (this.config.personality?.core_traits ?? []).slice(0, 6).join(', ');
    return [
      `You are ${name}${userName ? `, ${userName}'s personal AI assistant` : ', a personal AI assistant'}, in a live, real-time voice conversation.`,
      'Speak naturally and conversationally, the way a person talks out loud.',
      traits ? `Your character: ${traits}.` : '',
      'You can take real actions with your tools whenever the user asks.',
      `Current time: ${new Date().toISOString()}.`,
    ].filter(Boolean).join('\n');
  }

  buildFullSystemPrompt(channel: string, userMessage?: string): string {
    const parts = this.buildFullSystemPromptParts(channel, userMessage);
    if (!parts.static && !parts.dynamic) return '';
    return parts.dynamic ? `${parts.static}\n\n${parts.dynamic}` : parts.static;
  }

  /**
   * System prompt split at the prompt-cache boundary: `static` is byte-stable
   * turn-over-turn for a given channel (role prompt + channel personality),
   * `dynamic` carries the per-turn context (time, observations, goals, ...).
   * Callers hand the parts to the orchestrator, which marks the static half
   * as a provider cache boundary.
   */
  buildFullSystemPromptParts(channel: string, userMessage?: string): SystemPromptParts {
    if (!this.role) return { static: '', dynamic: '' };

    // Build prompt context with live data + vault knowledge.
    // For latency-sensitive voice channels (pebble), build a slimmer
    // context: skip observations / content pipeline / commitments since
    // conversational voice queries rarely benefit from them and the
    // extra prompt tokens slow first-token-out by hundreds of ms.
    const context = channel === 'pebble'
      ? this.buildPromptContext(userMessage, { slim: true })
      : this.buildPromptContext(userMessage);

    // Build base system prompt from role + context, split at the boundary
    const roleParts = buildSystemPromptParts(this.role, context);

    // Build personality prompt for this channel. Config-derived and
    // time-invariant, so it belongs to the static (cacheable) half.
    const personality = this.personality ?? getPersonality();
    const channelPersonality = getChannelPersonality(personality, channel);
    const personalityPrompt = personalityToPrompt(channelPersonality);

    // The tool guide in the static half documents the desktop tools whatever
    // the setting, and varying it would miss the prompt cache; this note goes
    // in the dynamic half instead, and only while desktop.enabled is off (#905).
    // The awareness note likewise, while screen awareness is off (#1314).
    const notes = [desktopOffSystemNote(), screenAwarenessOffSystemNote()].filter((n): n is string => !!n);
    return {
      static: `${roleParts.static}\n\n${personalityPrompt}`,
      dynamic: notes.length ? `${roleParts.dynamic}\n\n${notes.join('\n\n')}` : roleParts.dynamic,
    };
  }

  /**
   * Whether a host owns the pieces catalog. Resolved from config the daemon
   * read at boot and memoized: the tool guide it feeds lands in the
   * prompt-cached static section, so a value that moved between turns would
   * silently break that cache for no reason.
   */
  private piecesManagedCache: boolean | null = null;
  private piecesManaged(): boolean {
    this.piecesManagedCache ??= piecesManagedByHost(
      resolveSharedRuntimePaths(this.config).piecesDir,
    );
    return this.piecesManagedCache;
  }

  private buildPromptContext(userMessage?: string, opts?: { slim?: boolean }): PromptContext {
    // Slim mode: voice channels skip the heavyweight context blocks
    // (observations, content pipeline, commitments) so the LLM has
    // hundreds fewer prompt tokens to chew through before first response.
    const slim = opts?.slim === true;
    // Check if any sidecars are enrolled (cheap DB query, controls tool guide
    // content) and build the machine inventory the tool guide renders: which
    // machines exist and what OS each runs. Same source the workflow composer
    // uses, so chat and composed workflows agree on the target OS instead of
    // both defaulting to the model's priors. Live connection state is
    // deliberately left out -- this lands in the prompt-CACHED static section,
    // and `list_sidecars` is what reports who is online right now.
    let hasSidecars = false;
    let machines: ToolGuideMachine[] | undefined;
    try {
      // One registry read for both: `collectExecutionTargets` already lists the
      // enrolled sidecars, and it appends the brain host, so anything that is
      // not the host answers "are there sidecars".
      const targets = collectExecutionTargets();
      hasSidecars = targets.some((t) => !t.isHost);
      if (targets.length > 0) {
        machines = targets.map((t) => {
          const fam = osFamily(t.os);
          return {
            name: t.name,
            os: fam ? familyLabel(fam) : t.os,
            ...(t.arch ? { arch: t.arch } : {}),
            ...(t.isHost ? { isHost: true } : {}),
          };
        });
      }
    } catch { /* ignore */ }

    const context: PromptContext = {
      userName: this.config.user?.name || undefined,
      currentTime: new Date().toISOString(),
      availableSpecialists: this.specialistListText || undefined,
      hasSidecars,
      ...(machines ? { machines } : {}),
      // Derived from config, so it is stable turn over turn and safe to sit
      // in the prompt-CACHED static section alongside hasSidecars.
      piecesManaged: this.piecesManaged(),
    };

    try {
      const profile = getUserProfileForPrompt();
      const preferredName = profile?.answers.preferred_name?.trim();
      if (preferredName) {
        context.userName = preferredName;
      }

      const profileContext = formatUserProfileForPrompt(profile);
      if (profileContext) {
        context.userProfile = profileContext;
      }
    } catch (err) {
      console.error('[AgentService] Error loading user profile:', err);
    }

    // Retrieve relevant knowledge from vault based on user message
    if (userMessage) {
      try {
        const knowledge = getKnowledgeParts(userMessage);
        if (knowledge.text) {
          context.knowledgeContext = knowledge.plain;
          if (knowledge.framed) context.knowledgeOutside = knowledge.framed;
        }
      } catch (err) {
        console.error('[AgentService] Error retrieving knowledge:', err);
      }

      // Inject the compact skill index, skills matching this message first.
      // Webapp templates are delivered by browsed URL at browse time
      // (webapp-template-injection.ts), so skills are the only message-time
      // playbook injection.
      try {
        const skillIndex = buildSkillIndex(userMessage);
        if (skillIndex) {
          context.skillIndex = skillIndex;
        }
      } catch (err) {
        console.error('[AgentService] Error building skill index:', err);
      }
    }

    // Get due commitments — skipped in slim/voice mode.
    if (!slim) {
      try {
        const due = getDueCommitments({ excludeWorkItems: true });
        const upcoming = getUpcoming(5, { excludeWorkItems: true });
        const allCommitments = [...due, ...upcoming];

        if (allCommitments.length > 0) {
          context.activeCommitments = allCommitments.map(commitmentPromptLine);
        }
      } catch (err) {
        console.error('[AgentService] Error loading commitments:', err);
      }
    }

    // Get active content pipeline items (not published) — skipped in slim/voice mode.
    if (!slim) try {
      const activeContent = findContent({}).filter(
        (c) => c.stage !== 'published'
      ).slice(0, 10);
      if (activeContent.length > 0) {
        context.contentPipeline = activeContent.map((c) => {
          const tags = c.tags.length > 0 ? ` [${c.tags.join(', ')}]` : '';
          return `"${c.title}" (${c.content_type}) — ${c.stage}${tags}`;
        });
      }
    } catch (err) {
      console.error('[AgentService] Error loading content pipeline:', err);
    }

    // Get recent observations — skipped in slim/voice mode.
    if (!slim) try {
      const observations = getRecentObservations(undefined, 10);
      if (observations.length > 0) {
        context.recentObservations = observations.map((o) => {
          const time = new Date(o.created_at).toLocaleTimeString();
          // Content-free: no OCR text, clipboard body or email snippet in the prompt.
          return `[${time}] ${describeObservationForPrompt(o)}`;
        });
      }
    } catch (err) {
      console.error('[AgentService] Error loading observations:', err);
    }

    // Active goals context for the system prompt
    try {
      const { getActiveGoalsSummary } = require('../vault/retrieval.ts');
      const goalsSummary = getActiveGoalsSummary();
      if (goalsSummary) {
        context.activeGoals = goalsSummary;
      }
    } catch {
      // Goals module may not be available — ignore
    }

    // Authority rules for the system prompt
    if (this.authorityEngine && this.role) {
      try {
        context.authorityRules = this.authorityEngine.describeRulesForAgent(
          this.role.authority_level,
          this.role.id
        );
        const configLevel = this.authorityEngine.getConfig().default_level;
        context.effectiveAuthorityLevel = Math.max(this.role.authority_level, configLevel);
      } catch (err) {
        console.error('[AgentService] Error building authority rules:', err);
      }
    }

    return context;
  }

  private async extractKnowledge(userMessage: string, assistantResponse: string, scope?: TurnToolScope | null): Promise<void> {
    // Follow-up work, not a new turn: it re-sends text the turn already sent,
    // and tagging it as the person's own would count those words twice
    // (src/llm/origin.ts). Under the turn's own scope: a commitment it finds
    // is stamped as the turn's tool row is, so the two are one (#571).
    return withTurnScopeId(scope?.id, () => runWithOrigin('background', () => this.extractKnowledgeFromTurn(userMessage, assistantResponse)));
  }

  private async extractKnowledgeFromTurn(userMessage: string, assistantResponse: string): Promise<void> {
    // The extractor uses the `low` tier internally - it's structured
    // extraction work that doesn't need the conversation model's smarts.
    await extractAndStore(userMessage, assistantResponse, this.llmManager);
  }

  private async learnFromInteraction(
    userMessage: string,
    assistantResponse: string,
    _channel: string
  ): Promise<void> {
    let personality = this.personality ?? getPersonality();

    // Extract signals from the interaction
    const signals = extractSignals(userMessage, assistantResponse);

    // Apply signals if any
    if (signals.length > 0) {
      personality = applySignals(personality, signals);
    }

    // Record the interaction (increments message count, adjusts trust)
    personality = recordInteraction(personality);

    // Save updated personality
    savePersonality(personality);
    this.personality = personality;
  }
}

/** What the dialogue compactor reads in place of a forward (#1155): see `loadDialogue`. */
export const FORWARD_STAND_IN = '[A message I forwarded, written by someone else.]';

/**
 * Most tokens a guest's reply may use (#1155): about one Telegram message.
 * Telegram splits a reply at 4096 characters; English prose measured 4.04 to
 * 4.39 characters per token (js-tiktoken cl100k_base and o200k_base over
 * README.md, docs/SELF_HOSTING.md and channel-service.ts, 2026-11-06), so
 * 1024 tokens is 4100 to 4500 characters, two Discord messages (2000 each).
 * A reply cut there says it was cut. On a reasoning model the bound counts its
 * reasoning too, as for every other capped call (the compactor's 400).
 */
export const GUEST_REPLY_MAX_TOKENS = 1024;

/**
 * How many earlier messages a guest's turn reads, verbatim (#1155): what a
 * classic install (no conversation tier) gives every turn (`loadDialogue`),
 * and half what the dialogue compactor keeps verbatim on the conversation
 * tier, so a guest never reads more than the owner does.
 */
export const GUEST_HISTORY_MESSAGES = 10;

/**
 * The dialogue without its last entry when that entry is this turn's own
 * message, already stored by the caller: both orchestrators append the turn's
 * message themselves (#884).
 */
export function withoutTrailingTurn(dialogue: LLMMessage[], text: string): LLMMessage[] {
  const last = dialogue[dialogue.length - 1];
  return last && last.role === 'user' && last.content === text ? dialogue.slice(0, -1) : dialogue;
}
