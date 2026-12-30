/** Loopback integration assembly. Canonical stores, routes and controllers;
 * deterministic model replies and no external Google/device/service effects.
 * Run only with an explicit new HOME and LOCAL_INTEGRATION_DIR. */
import { mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import html from '../../ui/local-integration.html';
import { initWorkflowDb, getWorkflowDb, DEFAULT_IDS } from '../../src/workflows/db';
import { DEFAULT_CONFIG } from '../../src/config/types';
import { createApiRoutes, setCorsOrigin, type ApiContext } from '../../src/daemon/api-routes';
import { configureHostedDashboard } from '../../src/daemon/hosted-dashboard';
import { createWorkflowRoutes } from '../../src/workflows/api/routes';
import { createOnboardingAssembly } from '../../src/onboarding-next/runtime/assembly';
import { createOnboardingRuntime } from '../../src/onboarding-next/runtime/runtime';
import { runtimeModules } from '../../src/onboarding-next/runtime/generated/catalog';
import { createStagedInterviewer } from '../../src/onboarding-next/interview-profile';
import { LLMManager } from '../../src/llm/manager';
import { setUsageDatabase } from '../../src/llm/usage';
import { AgentOrchestrator } from '../../src/agents/orchestrator';
import { PreparedOpportunities } from '../../src/awareness/prepared-opportunities';
import { OpportunityActivation } from '../../src/brief/opportunity-activation';
import { loadPreparedQualityGate } from '../../src/awareness/prepared-quality-adapter';
import { buildEngineBundle } from '../../src/workflows/runner/engine-runtime/build';
import { buildAllJarvisPieces } from '../../src/workflows/runner/engine-runtime/build-pieces';
import { TriggerManager } from '../../src/workflows/runner/triggers/manager';
import { WorkflowEventBus } from '../../src/workflows/runtime/event-bus';
import { SandboxApi } from '../../src/workflows/sandbox-api/server';
import { CredentialResolver } from '../../src/workflows/credentials/adapter';
import { EngineRuntime } from '../../src/workflows/runner/engine-runtime/engine-runtime';
import { EngineFlowExecutor } from '../../src/workflows/runner/engine-runtime/engine-flow-executor';
import { Worker } from '../../src/workflows/queue/worker';
import { createRunFlowHandler } from '../../src/workflows/runner/handler';
import { publishFlowVersion } from '../../src/workflows/db/repos/flow-publication';
import { PieceCatalog, metadataToCatalogEntry, type PieceCatalogEntry } from '../../src/workflows/runtime/piece-catalog';
import { seedOpportunity } from './opportunity-fixture';
import { sampleBill, sampleMeter, sampleModels, seedConversation, seedRuns, seedUsage } from './sample-chat';
import { STORY_WORKFLOW } from './sample-story';
import { sampleCatalog } from '../../src/workflows/runtime/test-fixtures';
import { configureWorkflowReadiness } from '../../src/workflows/db/repos/flow-readiness';
import { PanelSessionStore, PANEL_SESSION_COOKIE } from '../../src/sidecar/panel-sessions';
import { getCookie } from '../../src/util/cookie';
import { BriefCapabilities, type BriefRegistration } from '../../src/brief/capabilities';
import { BriefConversationProvider } from '../../src/brief/conversations';
import { WorkflowChats } from '../../src/brief/workflow-chats';
import { TurnMemories } from '../../src/brief/turn-memories';
import { extractAndStore } from '../../src/vault/extractor';
import { observeToolExecution } from '../../src/actions/progress-context';
import { NotchAgentStore } from '../../src/notch/agents';
import { notchAskDeps } from '../../src/daemon/notch-asks';
import { agentRunEnds } from '../../src/workflows/runtime/agent-rung';
import { BriefChatTransport } from '../../src/brief/chat-transport';
import { BriefAttachmentProvider } from '../../src/brief/attachments';
import { BriefCompositionProvider } from '../../src/brief/composition';
import { GoalMeasurements } from '../../src/brief/goal-measurements';
import { Outcomes } from '../../src/brief/outcomes';
import { MemoryStream } from '../../src/brief/memory-stream';
import { MemoryUsageLedger } from '../../src/vault/memory-usage';
import { MemoryForget } from '../../src/brief/memory-forget';
import { WorkflowContext } from '../../src/brief/workflow-context';
import { WorkflowRemoval } from '../../src/brief/workflow-removal';
import { ConnectedWorkspace } from '../../src/brief/connected-workspace';
import { connectedGoogle } from '../../src/brief/connected-workspace-runtime';
import type { SidecarInfo } from '../../src/sidecar/types';
import { ProfileSettings } from '../../src/brief/profile-settings';
import { DecisionQueue } from '../../src/brief/decisions';
import { DecisionDocuments } from '../../src/brief/decision-documents';
import { documentFactBindings } from '../../src/brief/decision-document-bindings';
import { Recommendations } from '../../src/brief/recommendations';
import { nextActionPlanner } from '../../src/brief/recommendation-planner';
import { ApprovalManager } from '../../src/authority/approval';
import { DeferredExecutor } from '../../src/authority/deferred-executor';
import { AuditTrail } from '../../src/authority/audit';
import { AuthorityEngine } from '../../src/authority/engine';
import { EmergencyController, setActiveEmergencyController } from '../../src/authority/emergency';
import { ToolRegistry } from '../../src/actions/tools/registry';
import { createGoal } from '../../src/vault/goals';
import { createEntity } from '../../src/vault/entities';
import { createFact } from '../../src/vault/facts';
import { createWorkItem } from '../../src/goals/work-items';
import { createFlow, getFlow } from '../../src/workflows/db/repos/flow';
import { createManageWorkflowTool } from '../../src/actions/tools/manage-workflow';
import { draftRevision } from '../../src/actions/tools/workflow-draft-update';
import { createDraftVersion, getFlowVersion, getLatestDraft, listVersions } from '../../src/workflows/db/repos/flow-version';
import { saveUserSection, loadUserSection } from '../../src/daemon/user-settings';
import { registerChatState } from '../../src/brief/registrations/chat-state';
import { registerNavigationCompatibility } from '../../src/brief/registrations/navigation-compatibility';
import { registerReconciliation } from '../../src/brief/registrations/reconciliation';
import { seedStory, storyReply } from './sample-story';
import { registerOnboarding } from '../../src/brief/registrations/onboarding';

const story = process.env.LOCAL_INTEGRATION_STORY === '1';
const supplied = process.env.LOCAL_INTEGRATION_DIR;
if (!supplied || !process.env.HOME || resolve(process.env.HOME) !== join(resolve(supplied), 'home')) throw Error('Use a dedicated integration HOME');
const directory = resolve(supplied); mkdirSync(directory, { recursive: true }); mkdirSync(join(directory, 'home'), { recursive: true });
// Exercises the normal, prebuilt production entry against isolated real routes.
// Hosted identity and model replies are synthetic; this is not fleet acceptance.
function sampleApps(): PieceCatalogEntry[] {
  return [
    { name: '@activepieces/piece-notion', displayName: 'Notion', version: '1.0.0', description: 'Pages and databases.', actions: {},
      auth: { type: 'SECRET_TEXT', displayName: 'Integration secret', description: 'In Notion, open **Settings**, then **Integrations**, and copy the secret.' } },
    { name: '@activepieces/piece-wordpress', displayName: 'WordPress', version: '1.0.0', description: 'Posts and pages on your site.', actions: {},
      auth: { type: 'CUSTOM_AUTH', fields: [
        { name: 'username', label: 'Username', required: true, kind: 'text' },
        { name: 'password', label: 'Application password', description: 'Not your normal password: make one under Users, Profile.', required: true, kind: 'secret' },
        { name: 'website_url', label: 'Website address', required: true, kind: 'text' },
        { name: 'proxy', label: 'Use a proxy', required: false, kind: 'boolean' } ] } },
  ];
}
/** Two made-up computers that remember what is changed on them until this server stops. */
function sampleComputers() {
  const list: Record<string, unknown>[] = [
    { id: 'sample-laptop', name: 'Work laptop', enrolled_at: '2026-01-01T00:00:00Z', last_seen_at: null, status: 'enrolled', connected: true, hostname: 'work-laptop.local', os: 'macOS', version: '0.9.0',
      latest_version: '0.9.1', update_available: true, features: ['update_prompt'], unavailable_capabilities: [{ name: 'desktop', reason: 'Needs the Accessibility permission on this computer' }] },
    { id: 'sample-desktop', name: 'Office desktop', enrolled_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-12-01T09:30:00Z', status: 'enrolled', connected: false, os: 'Windows', version: '0.9.1' } ];
  const settings: Record<string, any> = { capabilities: ['terminal', 'filesystem', 'browser', 'system_info'], terminal: { blocked_commands: ['rm -rf'], default_shell: '/bin/zsh', timeout_ms: 30000 },
    filesystem: { blocked_paths: [], max_file_size_kb: 10240 }, browser: { cdp_port: 9222, profile_dir: '' },
    awareness: { screen_interval_ms: 7000, window_interval_ms: 1000, min_change_threshold: 0.02, stuck_threshold_ms: 120000 } };
  const find = (id: string) => list.find(item => item.id === id);
  return {
    listSidecars: () => structuredClone(list) as unknown as SidecarInfo[],
    getSidecar: (id: string) => find(id) ?? null, isConnected: (id: string) => find(id)?.connected === true,
    async enrollSidecar(name: string) {
      const sidecar = { id: crypto.randomUUID(), name, enrolled_at: new Date().toISOString(), last_seen_at: null, status: 'enrolled', connected: false };
      list.push(sidecar); return { token: 'sample-token-that-opens-nothing', sidecar };
    },
    revokeSidecar(id: string) { const at = list.findIndex(item => item.id === id); if (at < 0) return false; list.splice(at, 1); return true; },
    async dispatchRPC(_id: string, method: string, patch: Record<string, any> = {}) {
      if (method === 'update_config') for (const [key, value] of Object.entries(patch)) settings[key] = Array.isArray(value) ? value : { ...settings[key], ...value };
      return structuredClone(settings);
    },
  };
}
const hostedUi = process.env.LOCAL_INTEGRATION_UI === 'hosted', ownComputer = process.env.LOCAL_INTEGRATION_OWN_COMPUTER === '1';
const productionUi = resolve(import.meta.dir, '../../ui/dist');
if (hostedUi && !existsSync(join(productionUi, 'index.html'))) throw Error('Run bun run build:ui first');
process.env.JARVIS_HOME = join(directory, 'home', '.jarvis');
process.env.JARVIS_SECRETS_DIR = join(directory, 'secrets');
for (const key of ['PROFILE_SETTINGS', 'WORKFLOW_REMOVAL']) process.env[`JARVIS_BRIEF_${key}`] = '1';
// Defense against an accidental new external request in a tested path.
const nativeFetch = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: any, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
  // Looking by hand, a person may click Connect and go on to the service's own sign-in page. Tests never set this.
  if (story && url.protocol === 'https:' && ownComputer) return nativeFetch(input, init);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('External network disabled in local integration');
  return nativeFetch(input, init);
}, { preconnect: nativeFetch.preconnect }) as typeof fetch;
const port = Number(process.env.LOCAL_INTEGRATION_PORT ?? 3198), origin = `http://localhost:${port}`;
setCorsOrigin(origin);
initWorkflowDb(join(directory, 'vault.sqlite'));
const db = getWorkflowDb(), config = structuredClone(DEFAULT_CONFIG), catalog = new PieceCatalog(sampleCatalog().list().map(entry => ({ ...entry, name: '@jarvispieces/piece-' + entry.name })));
if (hostedUi) {
  config.daemon.listen = 'unix:/synthetic/hosted.sock'; configureHostedDashboard(config);
  // The same dashboard as on a person's own computer, where connectors may be local programs.
  if (ownComputer) delete config.daemon.listen;
}
config.daemon.port = port;
config.onboarding = { setup_completed_at: 42, tutorial_completed_at: null };
configureWorkflowReadiness({ pieces: catalog });
const sessions = new PanelSessionStore(), bootstrap = crypto.randomUUID();
writeFileSync(join(directory, 'bootstrap-url.txt'), `${origin}/__local/session/${bootstrap}`, { mode: 0o600 });
const authorize = (request: Request) => sessions.get(getCookie(request, PANEL_SESSION_COOKIE) ?? '') ? { actorId: DEFAULT_IDS.user, projectId: DEFAULT_IDS.project } : null;
let modelCalls = 0;
const llm = new LLMManager();
llm.registerProvider({ name: 'local-deterministic', async chat() { modelCalls++; return { content: 'What repeats each week?', tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 }, model: 'local', finish_reason: 'stop' }; },
  async *stream() { yield { type: 'text', text: 'Local integration reply.' } as const; }, async listModels() { return ['local']; } });
llm.setTierMap({ medium: { provider: 'local-deterministic', model: 'local' } });
const compose = { pieceRegistry: catalog, maxAttempts: 1, llm: { async chat() { modelCalls++; return { text: story ? JSON.stringify(STORY_WORKFLOW) : JSON.stringify({ displayName: 'Weekly brief', trigger: { name: 'trigger', type: 'EMPTY',
  nextAction: { name: 'draft', type: 'PIECE', settings: { pieceName: '@jarvispieces/piece-jarvis-ask', actionName: 'ask', input: { prompt: 'Prepare a weekly brief.' } } } } }) }; } } };
const workflowTool = createManageWorkflowTool(compose);
const composition = new BriefCompositionProvider(db); composition.configure(() => compose);
const conversations = new BriefConversationProvider(db);
const chats = new WorkflowChats({ db, conversations: conversations.repository, runs: agentRunEnds,
  look: id => { const flow = getFlow(id); return flow ? { job: listVersions(id)[0]?.displayName ?? '', enabled: flow.status === 'ENABLED' } : null; } });
let turnMemories: TurnMemories | undefined;
const chat = new BriefChatTransport({ db, remembered: (id, turnId) => turnMemories?.saved(id, turnId) ?? false, send: (socket, frame) => socket.send(JSON.stringify(frame)), runner: { ready: () => true,
  stream(input) { return { onComplete: async reply => {
    // The real extractor and memory, with a synthetic model answer: "Remember that Sam prefers short emails".
    const [, name, verb, rest] = input.text.match(/\bremember(?: that)? (\w+) (\w+) (.+?)[.!]?$/i) ?? [];
    if (!name || !verb || !rest) return;
    const extraction = new LLMManager();
    extraction.registerProvider({ name: 'local-extraction', async chat() { return { content: JSON.stringify({ entities: [{ name, type: 'person' }],
      facts: [{ subject: name, predicate: verb, object: rest, confidence: 0.9, user_quote: input.text }], relationships: [], commitments: [] }), tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 }, model: 'local', finish_reason: 'stop' }; },
      async *stream() {}, async listModels() { return ['local']; } });
    extraction.setTierMap({ low: { provider: 'local-extraction', model: 'local' }, medium: { provider: 'local-extraction', model: 'local' } });
    await extractAndStore(input.text, reply, extraction);
  }, stream: (async function* () { modelCalls++; input.signal.throwIfAborted();
    if (hostedUi) {
      await Bun.sleep(1200);
      for (const tool of ['recall', 'web_search']) await observeToolExecution(tool, () => Bun.sleep(1200));
      input.signal.throwIfAborted();
      // The real workflow tool with a synthetic model: "workflow" builds one in Pillow's chat, and beside an open one adds a step to it.
      const flowId = (db.query('SELECT agent_id FROM conversations WHERE id = ?').get(input.conversationId) as { agent_id: string | null } | null)?.agent_id;
      const manage = async (params: Record<string, unknown>) => {
        const result = await observeToolExecution('manage_workflow', () => workflowTool.execute(params), params.action);
        // The synthetic model reads no answers, so a refusal is only seen here.
        const answer = typeof result === 'string' ? result : JSON.stringify(result);
        if (!answer.includes('"ok":true')) console.log('[sample] manage_workflow:', answer.slice(0, 1200));
      };
      if (flowId && getFlow(flowId)) {
        const current = getLatestDraft(flowId) ?? getFlowVersion(getFlow(flowId)!.published_version_id ?? '');
        if (current && /\badd\b/i.test(input.text)) await manage({ action: 'update', flow: flowId, version_id: current.id, expected_revision: draftRevision(current),
          patches: [{ op: 'add', path: '/nextAction', value: { name: `ask_${current.updated}`, type: 'PIECE', displayName: 'Check it first', settings: { pieceName: '@jarvispieces/piece-jarvis-ask', actionName: 'ask', input: { prompt: input.text } }, ...(current.trigger.nextAction ? { nextAction: current.trigger.nextAction } : {}) } }] });
      } else if (story && /\brun\b/i.test(input.text)) {
        const named = db.query<{ id: string; name: string }, []>("SELECT f.id AS id, v.display_name AS name FROM flow f JOIN flow_version v ON v.id = f.published_version_id WHERE f.status = 'ENABLED'").all()
          .find(row => input.text.toLowerCase().includes(row.name.toLowerCase()));
        if (named) await manage({ action: 'run', flow: named.id });
      } else if (story && /\bsend\b.*\bsam\b/i.test(input.text)) {
        // Asks first, like a real send, and waits for the answer given in the chat. Nothing is ever sent.
        const request = approvalManager.createRequest({ agentId: 'pillow', agentName: 'Pillow', toolName: 'send_email', toolArguments: { to: 'sam@northwind.example', subject: 'Pricing for the pilot' },
          actionCategory: 'send_email', urgency: 'normal', reason: 'Sends an email to Sam in your name', context: 'Hi Sam, here is the pricing we talked about. The pilot is 1,900 euro for four weeks. Shall we start on Monday?' });
        chat.approval(request);
        for (let status = request.status; status === 'pending';) { await Bun.sleep(400); input.signal.throwIfAborted(); const now = approvalManager.getRequest(request.id); if (!now) break; status = now.status; if (status !== 'pending') chat.approval(now); }
      } else if (/\bworkflow\b/i.test(input.text)) {
        const names = new Set((db.query('SELECT DISTINCT display_name FROM flow_version').all() as { display_name: string }[]).map(row => row.display_name));
        const plain = story ? 'Weekly report' : 'Weekly brief'; let name = plain;
        for (let n = 2; names.has(name); n++) name = `${plain} ${n}`;
        await manage({ action: 'compose', name, description: input.text });
      }
    }
    const about = chats.note(input.conversationId)?.match(/instruction for this turn: "(.+?)"\./)?.[1];
    const said = story ? storyReply(input.text, about) : `Local reply: ${input.text}`;
    if (story) for (const word of said.split(/(?<= )/)) { yield { type: 'text', text: word } as const; await Bun.sleep(25); }
    else yield { type: 'text', text: `${about ? `About ${about}. ` : ''}${said}` } as const;
    yield { type: 'done', response: { content: said, tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 }, model: 'local', finish_reason: 'stop' } } as const;
  })() }; } } });
const attachments = new BriefAttachmentProvider(db), goals = new GoalMeasurements(db), outcomes = new Outcomes(db), usage = new MemoryUsageLedger(db, () => true); usage.start();
const forget = new MemoryForget(db, () => true), memory = new MemoryStream(db, usage, forget, () => true), context = new WorkflowContext(db, DEFAULT_IDS.project, () => true);
turnMemories = new TurnMemories(db, conversations.repository, memory);
const removal = new WorkflowRemoval(db); removal.start({ refresh: async () => {} });
const profile = new ProfileSettings(config); // No TTS service: the real provider reports restart_required.
// On a person's own computer every setup form in Connections can be tried: the saves are real, the computers are made up.
const computers = sampleComputers();
if (ownComputer) for (const entry of sampleApps()) catalog.upsert(entry);
const connections = new ConnectedWorkspace(db, { devices: () => ownComputer ? computers.listSidecars() : [],
  google: () => ownComputer ? connectedGoogle(config) : ({ mode: 'none', authenticated: false, reconnect: false, canSetup: false }),
  channels: () => ownComputer ? { telegram: { enabled: !!config.channels?.telegram?.enabled, connected: false }, discord: { enabled: !!config.channels?.discord?.enabled, connected: false } } : {},
  pieces: () => catalog, hosted: () => hostedUi && !ownComputer }, DEFAULT_IDS.project, DEFAULT_IDS.user, () => true);
const approvalManager = new ApprovalManager(), audit = new AuditTrail(), deferred = new DeferredExecutor(approvalManager, audit);
deferred.setToolRegistry(new ToolRegistry());
const authority = new AuthorityEngine({ default_level: config.authority.default_level, governed_categories: [], overrides: [], context_rules: [], learning: { ...config.authority.learning }, emergency_state: 'normal' }), emergency = new EmergencyController(); setActiveEmergencyController(emergency);
const bundle = await buildEngineBundle(); await buildAllJarvisPieces();
process.env.JARVIS_WORKFLOW_DATA_DIR = directory;
const sandbox = new SandboxApi({ services: { credentialResolver: new CredentialResolver(), llmChat: async request => {
  modelCalls++; return { text: story ? 'Two offers were agreed and the new price list is almost done. Sam is waiting for the pricing.' : `Local workflow reply: ${request.prompt}` };
}, ...(story ? { notify: async () => ({ delivered: ['dashboard'], failed: [], unknown: [] }) } : {}) } });
await sandbox.start({ port: 0 });
const engine = new EngineRuntime({ api: sandbox, bundlePath: bundle.bundlePath, expectedDigest: bundle.digest });
const metadata = await engine.acquire({ runId: 'local-metadata', projectId: DEFAULT_IDS.project });
try { catalog.upsert(metadataToCatalogEntry(await metadata.extractPieceMetadata({ pieceName: '@jarvispieces/piece-jarvis-test', pieceVersion: '0.0.1' }))); }
finally { await metadata.release(); }
const workflowWorker = new Worker({ handlers: { RUN_FLOW: createRunFlowHandler({ executor: new EngineFlowExecutor(engine) }) }, pollIntervalMs: 100, log: () => {} });
workflowWorker.start();
if (!story && !existsSync(join(directory, 'echo-seeded'))) {
  const flow = createFlow();
  const version = createDraftVersion({ flowId: flow.id, displayName: 'Local engine echo', trigger: { name: 'trigger', type: 'EMPTY', nextAction: {
    name: 'echo', type: 'PIECE', settings: { pieceName: '@jarvispieces/piece-jarvis-test', pieceVersion: '0.0.1', actionName: 'echo', input: { value: { message: 'Local integration echo' } } },
  } } });
  publishFlowVersion(flow.id, version.id); writeFileSync(join(directory, 'echo-seeded'), flow.id);
}
const quality = await loadPreparedQualityGate({ authority, tool: () => null, targets: () => [] }, bundle.bundlePath, bundle.digest);
if (!quality) throw Error('Local Q13 qualifier is unavailable');
const prepared = new PreparedOpportunities(db), activation = new OpportunityActivation(db);
prepared.configure(() => ({ pieceRegistry: catalog, llm: { async chat() { modelCalls++; return { text: JSON.stringify({ displayName: 'Local invoice review',
  trigger: { name: 'trigger', type: 'EMPTY', nextAction: { name: 'report', type: 'PIECE', settings: { pieceName: '@jarvispieces/piece-jarvis-notify', actionName: 'notify', input: { message: 'Draft report', channels: ['dashboard'] } } } } }) }; } } }), quality);
const triggers = new TriggerManager({ eventBus: new WorkflowEventBus(), log: () => {} });
activation.configure(prepared, triggers);
const decisionDeps = { approvalManager, deferredExecutor: deferred }, decisions = new DecisionQueue(db, decisionDeps), documents = new DecisionDocuments(db, decisions, decisionDeps, documentFactBindings()), recommendations = new Recommendations(db, decisions, nextActionPlanner());
const providers = { preparedOpportunities: prepared, opportunityActivation: activation, conversations, chatTransport: chat, chatAttachments: attachments, chatProgress: chat, workflowComposition: composition, compositionIngredients: composition,
  decisions, decisionEdits: documents, recommendations, goalMeasurements: goals, outcomes, memoryStream: memory, memoryUsage: usage, memoryForget: forget, workflowContext: context, workflowRemoval: removal, connections, profileSettings: profile };
const registrations: BriefRegistration[] = [ ...Object.entries(providers).map(([id, provider]) => ({ id, provider }) as BriefRegistration), ...registerChatState(conversations, chat),
  ...registerNavigationCompatibility(() => ({ destinations: true, guardedNavigation: true, roomIntents: true, notificationsOutsideChat: true })),
  ...registerReconciliation(() => ({ snapshots: true, sharedSocket: true, identityLifecycle: true })),
  ...registerOnboarding(() => ({ targets: true, progress: true, draftHandoff: true })) ];
const capabilities = new BriefCapabilities(registrations, registrations.map(r => r.id));
const assembly = createOnboardingAssembly({ owner: { actorId: DEFAULT_IDS.user, projectId: DEFAULT_IDS.project }, database: db, authorize,
  readLegacy: () => ({ setup_completed: false, setup_skipped_profile: false, profile_completed: false, tutorial_completed: false, tutorial_dismissed: false, tutorial_progress_step: null }),
  setup: { store: { read: () => ({ installMode: 'self', configured: true, completedAt: 42 }), completeHosted: () => 42 }, services: { read: async () => 'running', start: async () => {} } },
  google: () => ({ id: 'local-google-unconnected', owner: { actorId: DEFAULT_IDS.user, projectId: DEFAULT_IDS.project }, installMode: 'self', readGrant: async () => ({ state: 'absent' }) }),
  interviewer: createStagedInterviewer({ llmForScope: () => llm }), intent: () => ({ id: 'local-intent', access: async () => 'ready', resolve: async () => ({ availability: 'unavailable' }), assess: async () => ({ schemaVersion: 1, issues: [] }) }),
  composer: () => compose, resolveContext: async () => ({}), roomStatus: () => 'ready', ready: () => true, workerIntervalMs: 100 });
assembly.start();
const onboarding = createOnboardingRuntime({ enabled: true, modules: runtimeModules, bindings: assembly.bindings, authorize, installMode: () => 'self', authorizeIntegration: () => true });
const orchestrator = new AgentOrchestrator(); orchestrator.setLLMManager(llm);
const ctx = { config, daemonStartedAt: Date.now(), healthMonitor: { getHealth: () => ({ status: 'healthy' }) },
  agentService: { getLLMManager: () => llm, getOrchestrator: () => orchestrator, getTaskManager: () => null,
    getSpecialists: () => new Map(), getTaskRegistry: () => null,
    // This server has no router-first chat layer to rebuild after a model change.
    syncConversationTier: () => {} },
  sidecarManager: { resolvePanelSession: (id: string) => sessions.get(id), getSidecars: () => [], getAllSidecars: () => [], getConnectedSidecars: () => [], ...(ownComputer ? computers : { listSidecars: () => [] }) },
  approvalManager, deferredExecutor: deferred, authorityEngine: authority, auditTrail: audit, emergencyController: emergency,
  wsService: { broadcastApprovalUpdate: () => {}, broadcast: () => {}, pendingVoiceConfirmationIds: () => [] }, isPostSetupServicesReady: () => true,
  briefPreparedOpportunities: prepared, briefOpportunityActivation: activation, briefCapabilities: capabilities, briefConversations: conversations, workflowChats: chats, briefTurnMemories: turnMemories, briefAttachments: attachments, briefWorkflowComposition: composition,
  briefDecisions: decisions, briefDecisionDocuments: documents, briefRecommendations: recommendations, briefGoalMeasurements: goals, briefOutcomes: outcomes,
  briefMemoryStream: memory, briefMemoryUsage: usage, briefMemoryForget: forget, briefWorkflowRemoval: removal, briefWorkflowContext: context, briefConnections: connections,
  briefProfileSettings: profile, onboardingNext: onboarding } as unknown as ApiContext;
if (!existsSync(join(directory, 'seeded'))) {
  if (story) seedStory(publishFlowVersion); else {
  const goal = createGoal('Make weekly planning easier', 'objective', { status: 'active' });
  createGoal('Review the weekly brief', 'key_result', { parent_id: goal.id, status: 'active' });
  createGoal('Finish initial setup', 'objective', { status: 'completed' });
  createFact(createEntity('person', 'Local Owner').id, 'preferred_editor', 'Notepad', { source: 'manual' });
  createWorkItem({ title: 'Review the local integration report', goalId: goal.id });
  const flow = createFlow(); createDraftVersion({ flowId: flow.id, displayName: 'Existing local draft', trigger: { name: 'trigger', type: 'EMPTY' } }); }
  saveUserSection('onboarding', { setup_completed_at: 42, tutorial_completed_at: hostedUi ? 42 : null,
    ...(hostedUi ? { setup_skipped_profile: true } : {}) });
  writeFileSync(join(directory, 'seeded'), 'Only synthetic local data.');
}
if (story) { sampleModels(config); setUsageDatabase(db); }
if (story && !existsSync(join(directory, 'story-seeded'))) {
  writeFileSync(join(directory, 'story-seeded'), 'Only synthetic local data.');
  seedUsage(db);
  for (const flow of db.query<{ id: string; version: string; name: string }, []>('SELECT f.id AS id, v.id AS version, v.display_name AS name FROM flow f JOIN flow_version v ON v.id = f.published_version_id').all())
    seedRuns(db, flow.id, flow.version, flow.name === 'Monday brief' ? ['collect', 'urgent', 'short', 'brief'] : ['notes', 'ready'], flow.name === 'Monday brief' ? 9 : 17, flow.name === 'Monday brief' ? 7 : 1);
  void seedConversation(chat, attachments).catch(error => console.log('[sample] conversation:', String(error).slice(0, 300)));
}
if (!story && !existsSync(join(directory, 'agents-seeded'))) {
  const store = new NotchAgentStore(db), now = Date.now();
  for (const [index, [name, sentence, rung]] of ([['Tony', 'Every Monday at 9:00, send Sam the numbers.', 'asks first'],
    ['Mara', 'An agent that replies to new leads.', 'tells you after']] as const).entries()) {
    const flow = createFlow(); createDraftVersion({ flowId: flow.id, displayName: sentence, trigger: { name: 'trigger', type: 'EMPTY' } });
    store.add({ flowId: flow.id, name, rung, sentence, madeAt: now + index, rungAt: now, askedAt: 0, toldRun: '' });
  }
  writeFileSync(join(directory, 'agents-seeded'), 'Only synthetic local data.');
}
if (!story && !existsSync(join(directory, 'opportunity-seeded'))) { const suggestion = seedOpportunity(); prepared.ensure(suggestion); await prepared.idle(); writeFileSync(join(directory, 'opportunity-seeded'), suggestion); }
if (hostedUi) config.onboarding = loadUserSection('onboarding') as typeof config.onboarding;
const raw = { ...createApiRoutes(ctx), ...createWorkflowRoutes({ pieceRegistry: catalog, briefCapabilities: capabilities, briefWorkflowContext: context, sharedPiecesDir: null }) } as Record<string, Record<string, (req: Request) => Response | Promise<Response>>>;
const routes: Record<string, any> = {};
for (const [path, handlers] of Object.entries(raw)) routes[path] = Object.fromEntries(Object.entries(handlers).map(([method, handle]) => [method, async (req: Request) => {
  if (!authorize(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!['GET', 'HEAD'].includes(req.method) && req.headers.get('origin') && req.headers.get('origin') !== origin) return new Response(null, { status: 403 });
  try { return await handle(req); } catch (error) { console.error(path, error); return Response.json({ error: 'Local integration service unavailable' }, { status: 503 }); }
}]));
if (story) {
  // A hosted workspace shows a bill and a usage meter. Here both are made up, and the rest stays a computer of one's own.
  const host = routes['/api/brief/host']?.GET as ((req: Request) => Promise<Response>) | undefined;
  if (host) routes['/api/brief/host'].GET = async (req: Request) => { const answer = await host(req); return answer.ok ? Response.json({ ...await answer.json() as object, installMode: 'hosted' }) : answer; };
  for (const [path, body] of [['/api/billing', sampleBill], ['/api/llm/budget', sampleMeter]] as const)
    routes[path] = { GET: (req: Request) => authorize(req) ? Response.json(body()) : Response.json({ error: 'Unauthorized' }, { status: 401 }) };
}
// Stands in for the notch: the same door it asks through, so what it is told shows in Pillow's chat.
const notch = notchAskDeps({ db, sidecars: { onEvent() {} }, config: () => config, llm: () => llm, transport: () => chat, attachments: () => attachments });
routes['/__local/notch'] = { POST: async (req: Request) => {
  if (!authorize(req) || req.headers.get('origin') !== origin) return new Response(null, { status: 401 });
  const { text, remember } = await req.json() as { text: string; remember?: string };
  const id = crypto.randomUUID();
  if (remember) return Response.json(await notch.remember!(remember, text, id));
  const door = notch.turns()!, ref = { conversationId: door.conversation(), turnId: `notch-${id}`, requestId: `notch-typed-${id}` };
  await door.submit({ ...ref, text });
  return Response.json(ref);
} };
routes['/__local/session/:key'] = { GET: (req: Request & { params: { key: string } }) => req.params.key === bootstrap
  ? new Response(null, { status: 302, headers: { Location: hostedUi ? '/' : '/?brief=1#/brief/today', 'Set-Cookie': `${PANEL_SESSION_COOKIE}=${sessions.create('local-enrolled-device').id}; HttpOnly; SameSite=Strict; Path=/` } })
  : new Response(null, { status: 404 }) };
const localSockets = new Set<import('bun').ServerWebSocket<{ sessionId: string }>>(), localActionResults: unknown[] = [];
routes['/__local/room-action'] = { POST: (req: Request) => {
  if (!authorize(req) || req.headers.get('origin') !== origin) return new Response(null, { status: 403 });
  const resultId = crypto.randomUUID();
  for (const socket of localSockets) socket.send(JSON.stringify({ type: 'notification', timestamp: Date.now(), payload: {
    source: 'room_action', room: 'settings', action: 'switch_tab', args: { tab: 'llm' }, resultFrom: 'dashboard', resultId, expiresInMs: 10000 } }));
  return Response.json({ resultId });
} };
routes['/__local/state'] = { GET: (req: Request) => authorize(req) ? Response.json({ modelCalls, localActionResults, flows: db.query('SELECT id,status FROM flow').all(), runs: db.query('SELECT id,status FROM flow_run').all(), sockets: server.pendingWebSockets, capabilities: capabilities.snapshot() }) : new Response(null, { status: 401 }) };
routes['/'] = hostedUi ? () => new Response(Bun.file(join(productionUi, 'index.html'))) : html;
const server = Bun.serve<{ sessionId: string }>({ hostname: '127.0.0.1', port, routes, development: false,
  fetch(req, server) {
    const pathname = new URL(req.url).pathname;
    if (hostedUi && req.method === 'GET' && /^\/[\w.-]+\.(js|css|svg)$/.test(pathname))
      return new Response(Bun.file(join(productionUi, pathname.slice(1))));
    if (req.method === 'GET' && /^\/app-icons\/[\w-]+\.webp$/.test(pathname)) {
      const icon = Bun.file(join(import.meta.dir, '../../ui/public', pathname));
      return icon.exists().then(found => found ? new Response(icon, { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } }) : new Response('Not found', { status: 404 }));
    }
    if (new URL(req.url).pathname === '/ws' && authorize(req)) {
      const id = getCookie(req, PANEL_SESSION_COOKIE)!;
      if (server.upgrade(req, { data: { sessionId: id } })) return;
    }
    return new Response('Not found', { status: 404 });
  }, websocket: {
    open(socket) { localSockets.add(socket); sessions.socketOpened((socket.data as any).sessionId, socket); },
    async message(socket, raw) { try { const frame = JSON.parse(String(raw)); if (frame.type === 'room_action_result') localActionResults.push(frame.payload); else await chat.handle(frame, socket, capabilities); } catch {} },
    close(socket) { localSockets.delete(socket); chat.detach(socket); sessions.socketClosed((socket.data as any).sessionId, socket); },
  } });
const stop = async () => { await workflowWorker.stop(); await engine.shutdown(); await sandbox.stop(); activation.stop(); await prepared.close(); await activation.idle(); await triggers.stop(); assembly.stop(); composition.stop(); chat.stop(); removal.stop(); await Promise.all([assembly.idle(), composition.idle(), chat.idle()]); server.stop(true); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
console.log(`Local integration listening on ${origin}. Bootstrap URL saved in the isolated data directory.`);
