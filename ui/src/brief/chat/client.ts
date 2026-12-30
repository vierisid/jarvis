import { DraftAttachments, attachmentApi, type AttachmentApi } from './attachments';
import { isBriefCapabilityEnabled } from '../../../../src/brief/capabilities';
import type { BriefChatEvent, BriefSendTurn, BriefTurnRef } from '../../../../src/brief/contracts';
import { uuid } from '../../lib/uuid';
import type { WebSocketChatAdapter, WSMessage } from '../../hooks/useWebSocket';
import type { ConversationTabs } from '../../../../src/vault/conversation-lifecycle';
import { ChatApiError, conversationApi, isMessagePage, type ConversationApi } from './api';
import { ConversationStore, type ChatSnapshot, type StoragePort } from './store';

export interface ChatClientState {
  attachmentsEnabled: boolean;
  progressEnabled: boolean;
  mode: 'disabled' | 'loading' | 'scoped' | 'legacy' | 'unavailable';
  reason: string | null;
  error: string | null;
  connected: boolean;
  pending: number;
  pendingSends: BriefTurnRef[];
}
const canUseChat = (value: unknown) => (['conversations', 'chatTransport', 'chatState'] as const).every(id => isBriefCapabilityEnabled(value, id));
const activeTurn = (state: string) => state === 'queued' || state === 'running';

/** HTTP mutations are serialized. Streams/history always address their captured conversation ID. */
export class BriefConversationClient {
  readonly store: ConversationStore;
  readonly attachments: DraftAttachments;
  private state: ChatClientState = { attachmentsEnabled: false, progressEnabled: false, mode: 'disabled', reason: null, error: null, connected: false, pending: 0, pendingSends: [] };
  private listeners = new Set<() => void>();
  private lifetime = new AbortController();
  private generation = 0;
  private socket: WebSocket | null = null;
  private syncRequests = new Map<string, { id: string; after: number }>();
  private subscriptions = new Set<string>();
  private checkpoints = new Map<string, number>();
  private historyRequests = new Map<string, symbol>();
  private outbox = new Map<string, BriefSendTurn>();
  private queue: Promise<unknown> = Promise.resolve();
  readonly adapter: WebSocketChatAdapter;
  constructor(private readonly api: ConversationApi = conversationApi(), storage?: StoragePort, files: AttachmentApi = attachmentApi()) {
    this.store = new ConversationStore(storage);
    this.attachments = new DraftAttachments(this.store, files, () => this.state.mode === 'scoped' && this.state.attachmentsEnabled,
      id => [...this.outbox.values()].some(input => input.attachmentIds?.includes(id)));
    this.adapter = {
      onOpen: socket => { void this.openSocket(socket); },
      onClose: () => { this.socket = null; this.syncRequests.clear(); this.subscriptions.clear(); this.patch({ connected: false }); },
      onMessage: frame => this.receive(frame),
    };
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private patch(patch: Partial<ChatClientState>) { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  async listClosed(cursor: string | null, signal: AbortSignal) {
    const workspaceId = this.store.getSnapshot().workspaceId, generation = this.generation;
    if (this.state.mode !== 'scoped' || !workspaceId || !this.api.closed) throw new Error('Closed chats are unavailable.');
    const requestSignal = AbortSignal.any([signal, this.lifetime.signal]);
    const page = await this.api.closed(cursor, requestSignal);
    if (requestSignal.aborted || generation !== this.generation) throw new Error('Closed chat loading was interrupted.');
    if (workspaceId !== this.store.getSnapshot().workspaceId || page.items.some(row => row.workspaceId !== workspaceId))
      throw new Error('Closed chats belong to a different workspace.');
    return page;
  }
  async start() {
    this.stop();
    this.lifetime = new AbortController(); const generation = this.generation;
    this.patch({ mode: 'loading', reason: null, error: null });
    try {
      const capabilities = await this.api.capabilities(this.lifetime.signal);
      if (generation !== this.generation) return;
      this.patch({ attachmentsEnabled: isBriefCapabilityEnabled(capabilities, 'chatAttachments'), progressEnabled: isBriefCapabilityEnabled(capabilities, 'chatProgress') });
      if (!canUseChat(capabilities)) { this.patch({ mode: 'legacy', reason: 'Conversation tabs are not enabled on this backend.' }); return; }
      const tabs = await this.api.tabs(this.lifetime.signal);
      if (generation !== this.generation) return;
      if (this.store.getSnapshot().workspaceId !== tabs.workspaceId) { this.checkpoints.clear(); this.outbox.clear(); this.publishOutbox(); }
      this.store.restoreTabs(tabs); this.patch({ mode: 'scoped' });
      for (const id of this.store.getSnapshot().order) await this.attachments.restore(id, this.lifetime.signal);
    } catch (error) {
      if (generation !== this.generation) return;
      this.failedDiscovery(error);
    }
  }
  stop() {
    this.attachments.stop();
    this.generation++; this.lifetime.abort(); this.socket = null;
    this.syncRequests.clear(); this.subscriptions.clear();
    for (const id of this.historyRequests.keys()) this.store.setHistoryState(id, 'error', 'Earlier message loading was interrupted.');
    this.historyRequests.clear(); this.queue = Promise.resolve();
    this.patch({ mode: 'disabled', connected: false, pending: 0, attachmentsEnabled: false, progressEnabled: false });
  }
  private failedDiscovery(error: unknown) {
    if (error instanceof ChatApiError && (error.status === 404 || error.status === 501)) this.patch({ mode: 'legacy', reason: 'This backend supports single chat only.', connected: false });
    else this.patch({ mode: 'unavailable', reason: 'Conversation state could not be loaded. Retry when the backend is available.', connected: false });
  }
  private async openSocket(socket: WebSocket) {
    const generation = this.generation;
    this.socket = socket; this.syncRequests.clear(); this.subscriptions.clear();
    try {
      // Recheck readiness on each actual connection, never on room/theme renders.
      const capabilities = await this.api.capabilities(this.lifetime.signal);
      if (generation !== this.generation || this.socket !== socket) return;
      this.patch({ attachmentsEnabled: isBriefCapabilityEnabled(capabilities, 'chatAttachments'), progressEnabled: isBriefCapabilityEnabled(capabilities, 'chatProgress') });
      if (!canUseChat(capabilities)) { this.patch({ mode: 'legacy', reason: 'Conversation tabs are no longer enabled.', connected: false }); return; }
      const restore = this.queue.then(async () => {
        if (generation !== this.generation || this.socket !== socket) return;
        const tabs = await this.api.tabs(this.lifetime.signal);
        if (generation !== this.generation || this.socket !== socket) return;
        this.store.restoreTabs(tabs); this.patch({ connected: true, error: null });
        for (const id of this.store.getSnapshot().order) this.sync(id, this.checkpoints.get(id) ?? 0);
      });
      this.queue = restore.catch(() => {});
      await restore;
    } catch (error) {
      if (generation === this.generation && this.socket === socket) this.failedDiscovery(error);
    }
  }
  private sendFrame(type: string, payload: unknown, id = uuid()) {
    if (!this.socket || this.socket.readyState !== 1) throw new Error('Chat is disconnected.');
    this.socket.send(JSON.stringify({ type, payload, id, timestamp: Date.now() }));
    return id;
  }
  private restoreTabs(tabs: ConversationTabs) {
    this.store.restoreTabs(tabs);
    if (!this.state.connected) return;
    const open = new Set(this.store.getSnapshot().order);
    for (const id of new Set([...this.subscriptions, ...this.syncRequests.keys()])) if (!open.has(id)) {
      this.sendFrame('brief_chat_unsubscribe', { conversationId: id });
      this.subscriptions.delete(id); this.syncRequests.delete(id);
    }
    for (const id of open) if (!this.subscriptions.has(id)) this.sync(id, this.checkpoints.get(id) ?? 0);
  }
  private sync(id: string, after: number) {
    if (!this.state.connected || this.syncRequests.has(id) || !this.store.getSnapshot().order.includes(id)) return;
    const requestId = uuid(); this.syncRequests.set(id, { id: requestId, after });
    try { this.sendFrame('brief_chat_subscribe', { conversationId: id, afterSequence: after }, requestId); }
    catch { this.syncRequests.delete(id); this.store.setError(id, 'Conversation could not be synchronized.'); }
  }
  private receive(frame: WSMessage): boolean {
    if (!frame.type.startsWith('brief_chat_')) {
      // Proactive notices belong to the dashboard notification owner, not a conversation.
      if (frame.type === 'chat' && frame.payload?.source === 'proactive') return false;
      // Scoped sockets must never adopt the old global chat/voice stream as a tab's content.
      return ['chat', 'stream', 'status', 'thinking_start', 'thinking_end', 'realtime_transcript', 'tts_start', 'tts_text', 'tts_end'].includes(frame.type);
    }
    const payload = frame.payload;
    if (!payload || typeof payload.conversationId !== 'string') return true;
    const id = payload.conversationId;
    if (!this.store.getSnapshot().conversations[id]) return true;
    if (frame.type === 'brief_chat_event' && isChatEvent(payload)) {
      if (this.store.applyEvent(payload, frame.timestamp)) this.sync(id, this.store.getSnapshot().conversations[id]!.sequence);
      if (payload.payload.kind === 'message' || payload.payload.kind === 'terminal') this.accepted(payload.requestId);
      if (payload.payload.kind === 'message' && payload.payload.message.role === 'user'
        && this.store.getSnapshot().conversations[id]?.conversation.title === 'New chat') {
        // Read the canonical title without changing selection, drafts or subscriptions.
        void this.mutate(async signal => {
          const tabs = await this.api.tabs(signal);
          if (!signal.aborted) for (const conversation of tabs.tabs) this.store.putConversation(conversation);
        }).catch(() => {});
      }
    } else if (frame.type === 'brief_chat_memory') {
      for (const listener of this.memoryListeners) listener(id);
    } else if (frame.type === 'brief_chat_refresh') {
      // Written outside a turn, such as a fact told on the notch. A sync already on its way brings it too.
      if (this.subscriptions.has(id) && !this.syncRequests.has(id)) this.sync(id, this.checkpoints.get(id) ?? 0);
    } else if (frame.type === 'brief_chat_sync') {
      const pending = this.syncRequests.get(id);
      if (!pending || frame.id !== pending.id) return true;
      if (!isSnapshot(payload) || payload.nextSequence < pending.after || (payload.hasMore && payload.nextSequence <= pending.after)) {
        this.syncRequests.delete(id); this.store.setError(id, 'Invalid conversation synchronization response.'); return true;
      }
      this.syncRequests.delete(id); this.store.applySnapshot(payload); this.store.setError(id, null);
      // The turn list is bounded; replay still proves acceptance for older pending sends.
      for (const event of payload.events) {
        if (event.payload.kind === 'message' || event.payload.kind === 'terminal') this.accepted(event.requestId);
      }
      for (const turn of payload.turns) this.accepted(turn.requestId);
      if (payload.hasMore) this.sync(id, payload.nextSequence);
      else {
        this.subscriptions.add(id); this.checkpoints.set(id, payload.nextSequence);
        // An uncertain send keeps its original identity. It can never become a second model turn.
        for (const input of this.outbox.values()) if (input.conversationId === id) this.sendFrame('brief_chat_send', input, input.requestId);
      }
    } else if (frame.type === 'brief_chat_ack' && typeof payload.requestId === 'string') {
      // Duplicate send acknowledgments may have no replay; restore canonical message IDs.
      if (payload.duplicate) this.sync(id, 0);
    } else if (frame.type === 'brief_chat_error') {
      if (typeof payload.requestId === 'string') { this.outbox.delete(payload.requestId); this.publishOutbox(); }
      const pending = this.syncRequests.get(id);
      if (pending?.id === frame.id) this.syncRequests.delete(id);
      this.store.setError(id, typeof payload.message === 'string' ? payload.message : 'Conversation request failed.');
    }
    return true;
  }
  private accepted(requestId: string) {
    const input = this.outbox.get(requestId);
    if (input) { this.store.acceptDraft(input.conversationId, input.text); this.store.acceptAttachments(input.conversationId, input.attachmentIds ?? []); }
    this.outbox.delete(requestId);
    this.publishOutbox();
  }
  private publishOutbox() {
    this.patch({ pendingSends: [...this.outbox.values()].map(({ conversationId, turnId, requestId }) => ({ conversationId, turnId, requestId })) });
  }
  private mutate<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const generation = this.generation, signal = this.lifetime.signal;
    this.patch({ pending: this.state.pending + 1, error: null });
    const result = this.queue.then(async () => {
      if (generation !== this.generation || signal.aborted || this.state.mode !== 'scoped') throw new Error('Conversation state is not available.');
      try { return await operation(signal); }
      catch (error) {
        if (generation === this.generation) {
          this.patch({ error: error instanceof Error ? error.message : 'Conversation change failed.' });
          // Recover partial metadata writes without discarding drafts or any history.
          try { const tabs = await this.api.tabs(signal); if (generation === this.generation) this.restoreTabs(tabs); } catch { /* Keep the last known state and visible failure. */ }
        }
        throw error;
      }
    }).finally(() => { if (generation === this.generation) this.patch({ pending: this.state.pending - 1 }); });
    this.queue = result.catch(() => {}); return result;
  }
  ensureActive = () => this.mutate(async signal => {
    const active = this.store.getSnapshot().activeId;
    if (active) return active;
    const conversation = await (this.api.ensureActive?.(signal) ?? this.api.create(signal));
    if (signal.aborted) throw new Error('Conversation opening interrupted.');
    this.store.putConversation(conversation, true); this.sync(conversation.conversationId, 0);
    return conversation.conversationId;
  });
  add = () => this.mutate(async signal => {
    const conversation = await this.api.create(signal); if (signal.aborted) throw new Error('Conversation request was interrupted.');
    this.store.putConversation(conversation, true); this.sync(conversation.conversationId, 0); return conversation.conversationId;
  });
  select = (id: string | null) => this.mutate(async signal => {
    const tabs = await this.api.select(id, signal); if (!signal.aborted) this.restoreTabs(tabs);
  });
  close = (id: string) => this.mutate(async signal => {
    const state = this.store.getSnapshot(); if (!state.order.includes(id)) return;
    const next = state.activeId === id ? this.store.adjacent(id) : state.activeId;
    // Persist the neighbor before closing so F-02's first-tab fallback cannot replace it.
    if (state.activeId === id) await this.api.select(next, signal);
    const conversation = await this.api.tab(id, false, signal); if (signal.aborted) return;
    this.attachments.close(id);
    this.store.putConversation(conversation); this.store.select(next);
    this.syncRequests.delete(id); this.subscriptions.delete(id);
    if (this.state.connected) this.sendFrame('brief_chat_unsubscribe', { conversationId: id });
  });
  reopen = (id: string) => this.mutate(async signal => {
    const conversation = await this.api.tab(id, true, signal);
    await this.api.select(id, signal); if (signal.aborted) return;
    this.store.putConversation(conversation, true); this.sync(id, 0);
    await this.attachments.restore(id, signal);
  });
  private memoryListeners = new Set<(conversationId: string) => void>();
  /** Told when a finished turn left something new in memory. */
  onMemory = (listener: (conversationId: string) => void) => { this.memoryListeners.add(listener); return () => { this.memoryListeners.delete(listener); }; };
  listMemories = async (id: string) => this.state.mode === 'scoped' && this.api.memories ? this.api.memories(id, this.lifetime.signal) : [];
  /** Selects the one chat of an owner: "pillow", or a workflow's id. The backend makes it the first time and reopens it after that. */
  openAgent = (agentId: string) => this.mutate(async signal => {
    if (!this.api.openAgent) throw new Error('Agent chats are not available on this backend.');
    const conversation = await this.api.openAgent(agentId, signal), id = conversation.conversationId;
    if (signal.aborted) throw new Error('Conversation opening interrupted.');
    this.store.putConversation(conversation, true);
    if (!this.subscriptions.has(id)) { this.sync(id, this.checkpoints.get(id) ?? 0); await this.attachments.restore(id, signal); }
    return id;
  });
  /** Open a chat with these words in its message box, after what was already being written there. Nothing is sent. */
  async draft(agentId: string, text: string): Promise<string> {
    const id = await this.openAgent(agentId), own = this.store.getSnapshot().conversations[id]?.draft ?? '';
    this.store.setDraft(id, own.trim() ? `${own}\n\n${text}` : text);
    return id;
  }
  /** Open a chat and say something in it from another page. The text is that chat's draft until it is accepted,
   * so it is never lost: a chat that is busy, or already has a message being written, only gets it as a draft. */
  async ask(agentId: string, text: string): Promise<'sent' | 'drafted'> {
    const id = await this.openAgent(agentId), chat = () => this.store.getSnapshot().conversations[id];
    const own = chat()?.draft ?? '', free = !own.trim() && !chat()?.attachments.length;
    this.store.setDraft(id, own.trim() ? `${own}\n\n${text}` : text);
    if (!free) return 'drafted';
    // A chat that was just opened is still catching up; send as soon as it has.
    for (const stop = Date.now() + 5_000; Date.now() < stop && !this.lifetime.signal.aborted; await new Promise(done => setTimeout(done, 50))) {
      if (!this.subscriptions.has(id) || this.syncRequests.has(id)) continue;
      try { this.send(id, text); return 'sent'; } catch { return 'drafted'; }
    }
    return 'drafted';
  }
  async loadOlder(id: string) {
    const chat = this.store.getSnapshot().conversations[id];
    if (!chat || this.state.mode !== 'scoped' || this.historyRequests.has(id) || (chat.history.state === 'ready' && chat.history.cursor === null)) return;
    const token = Symbol(), generation = this.generation;
    this.historyRequests.set(id, token); this.store.setHistoryState(id, 'loading');
    try {
      const page = await this.api.history(id, chat.history.cursor, this.lifetime.signal);
      if (generation === this.generation && this.historyRequests.get(id) === token) this.store.applyHistory(id, page);
    } catch {
      if (generation === this.generation && this.historyRequests.get(id) === token) this.store.setHistoryState(id, 'error', 'Earlier messages could not be loaded.');
    } finally { if (this.historyRequests.get(id) === token) this.historyRequests.delete(id); }
  }
  send(id: string, text: string): BriefTurnRef {
    const chat = this.store.getSnapshot().conversations[id];
    if (this.state.mode !== 'scoped' || !this.state.connected || !this.store.getSnapshot().order.includes(id) || !this.subscriptions.has(id) || this.syncRequests.has(id)) throw new Error('Wait for this conversation to synchronize.');
    const files = chat?.attachments ?? [];
    if ((!text.trim() && !files.length) || new TextEncoder().encode(text).length > 65_536) throw new Error('Enter a message of at most 65,536 bytes.');
    if (files.length && !this.state.attachmentsEnabled) throw new Error('Attachment sending is not available on this backend.');
    if (files.some(file => file.state !== 'ready')) throw new Error('Finish or remove failed attachment uploads before sending.');
    if (Object.values(chat?.turns ?? {}).some(turn => activeTurn(turn.state)) || [...this.outbox.values()].some(turn => turn.conversationId === id)) throw new Error('This conversation already has an active turn.');
    const input = { conversationId: id, turnId: uuid(), requestId: uuid(), text, speak: false, ...(files.length ? { attachmentIds: files.map(file => file.attachmentId) } : {}) };
    this.store.dismissError(id);
    this.outbox.set(input.requestId, input);
    this.publishOutbox();
    try { this.sendFrame('brief_chat_send', input, input.requestId); }
    catch (error) { this.outbox.delete(input.requestId); this.publishOutbox(); throw error; }
    // Keep the draft until canonical acceptance. A failed/uncertain request must not erase it.
    return input;
  }
  cancel(ref: BriefTurnRef) {
    if (this.state.mode !== 'scoped') throw new Error('Conversation state is not available.');
    this.sendFrame('brief_chat_cancel', ref, ref.requestId);
  }
}

function isChatEvent(value: unknown): value is BriefChatEvent {
  const v = value as BriefChatEvent;
  if (!v || typeof v.conversationId !== 'string' || typeof v.turnId !== 'string' || typeof v.requestId !== 'string'
    || typeof v.eventId !== 'string' || !Number.isSafeInteger(v.sequence) || v.sequence < 1 || !v.payload) return false;
  const p = v.payload;
  switch (p.kind) {
    case 'message': return !!p.message && p.message.conversationId === v.conversationId && p.message.turnId === v.turnId && p.message.requestId === v.requestId && typeof p.message.messageId === 'string' && typeof p.message.content === 'string' && Number.isFinite(p.message.createdAt) && ['user', 'assistant', 'system'].includes(p.message.role);
    case 'delta': return typeof p.messageId === 'string' && typeof p.text === 'string';
    case 'status': return activeTurn(p.state);
    case 'terminal': return ['completed', 'failed', 'cancelled'].includes(p.state)
      && (p.error === undefined || (!!p.error && typeof p.error.code === 'string' && typeof p.error.message === 'string'));
    case 'activity': return !!p.activity && typeof p.activity.activityId === 'string' && typeof p.activity.summary === 'string' && ['started', 'completed', 'failed'].includes(p.activity.phase) && Array.isArray(p.activity.refs);
    case 'approval': return typeof p.approvalId === 'string' && typeof p.status === 'string';
    default: return false;
  }
}
function isSnapshot(value: unknown): value is ChatSnapshot {
  const v = value as ChatSnapshot;
  return !!v && Number.isSafeInteger(v.sequence) && v.sequence >= 0 && Number.isSafeInteger(v.nextSequence) && v.nextSequence >= 0
    && v.nextSequence <= v.sequence && typeof v.hasMore === 'boolean' && v.subscribed === !v.hasMore
    && isMessagePage(v.messages, v.conversationId) && Array.isArray(v.events) && v.events.every(e => isChatEvent(e) && e.conversationId === v.conversationId && e.sequence <= v.sequence)
    && Array.isArray(v.turns) && v.turns.every(t => t && t.conversationId === v.conversationId && typeof t.turnId === 'string' && typeof t.requestId === 'string'
      && ['queued', 'running', 'completed', 'failed', 'cancelled'].includes(t.state) && Number.isFinite(t.createdAt));
}
