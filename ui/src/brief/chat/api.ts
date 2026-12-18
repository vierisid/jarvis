import type { BriefConversation, BriefNamedAgent, BriefPage, BriefTurnMemory } from '../../../../src/brief/contracts';
import type { ConversationMessage } from '../../../../src/vault/conversations';
import type { ConversationTabs } from '../../../../src/vault/conversation-lifecycle';

export class ChatApiError extends Error {
  constructor(readonly status: number) { super(`Conversation request failed (${status}).`); }
}
export interface ConversationApi {
  capabilities(signal: AbortSignal): Promise<unknown>;
  tabs(signal: AbortSignal): Promise<ConversationTabs>;
  closed?(cursor: string | null, signal: AbortSignal): Promise<BriefPage<BriefConversation>>;
  ensureActive?(signal: AbortSignal): Promise<BriefConversation>;
  create(signal: AbortSignal): Promise<BriefConversation>;
  tab(id: string, open: boolean, signal: AbortSignal): Promise<BriefConversation>;
  select(id: string | null, signal: AbortSignal): Promise<ConversationTabs>;
  agents?(signal: AbortSignal): Promise<BriefNamedAgent[]>;
  memories?(id: string, signal: AbortSignal): Promise<BriefTurnMemory[]>;
  openAgent?(agentId: string, signal: AbortSignal): Promise<BriefConversation>;
  history(id: string, cursor: string | null, signal: AbortSignal): Promise<BriefPage<ConversationMessage>>;
}
export function conversationApi(fetcher: (input: string, init: RequestInit) => Promise<Response> = (input, init) => fetch(input, init)): ConversationApi {
  const base = '/api/brief/conversations';
  const request = async (path: string, signal: AbortSignal, method = 'GET', body?: unknown) => {
    const response = await fetcher(path, { signal, method, credentials: 'same-origin', cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    if (!response.ok) throw new ChatApiError(response.status);
    return response.json();
  };
  const conversation = (value: unknown): BriefConversation => {
    if (!isConversation(value)) throw new Error('Invalid conversation response.');
    return value;
  };
  const tabs = (value: unknown): ConversationTabs => {
    const v = value as ConversationTabs;
    if (!v || typeof v.workspaceId !== 'string' || typeof v.revision !== 'string'
      || !(v.activeConversationId === null || typeof v.activeConversationId === 'string')
      || !Array.isArray(v.tabs) || v.tabs.length > 50 || !v.tabs.every(c => isConversation(c) && c.workspaceId === v.workspaceId && c.tab.open)
      || new Set(v.tabs.map(c => c.conversationId)).size !== v.tabs.length
      || (v.activeConversationId !== null && !v.tabs.some(c => c.conversationId === v.activeConversationId))) throw new Error('Invalid conversation tabs response.');
    return v;
  };
  return {
    capabilities: signal => request('/api/brief/capabilities', signal),
    tabs: async signal => tabs(await request(`${base}/tabs`, signal)),
    closed: async (cursor, signal) => {
      const page = await request(`${base}?closed=true&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, signal);
      if (!page || !(page.nextCursor === null || typeof page.nextCursor === 'string') || !Array.isArray(page.items)
        || page.items.length > 50 || !page.items.every((row: unknown) => isConversation(row) && !row.tab.open)
        || new Set(page.items.map((row: BriefConversation) => row.conversationId)).size !== page.items.length)
        throw new Error('Invalid closed conversations response.');
      return page;
    },
    ensureActive: async signal => conversation(await request(base, signal, 'POST', { ensureActive: true })),
    create: async signal => conversation(await request(base, signal, 'POST', {})),
    tab: async (id, open, signal) => conversation(await request(`${base}/${encodeURIComponent(id)}/tab`, signal, 'PATCH', { open })),
    select: async (id, signal) => tabs(await request(`${base}/active`, signal, 'PUT', { conversationId: id })),
    agents: async signal => {
      const value = await request('/api/brief/agents', signal) as { agents?: unknown };
      if (!value || !Array.isArray(value.agents) || !value.agents.every(isNamedAgent)) throw new Error('Invalid agents response.');
      return value.agents;
    },
    memories: async (id, signal) => {
      const value = await request(`/api/brief/conversations/${encodeURIComponent(id)}/memories`, signal) as { memories?: unknown };
      if (!value || !Array.isArray(value.memories) || !value.memories.every(v => v && [v.turnId, v.factId, v.sentence].every(text => typeof text === 'string' && text) && Number.isFinite(v.at))) throw new Error('Invalid memories response.');
      return value.memories;
    },
    openAgent: async (agentId, signal) => {
      const opened = conversation(await request(`/api/brief/agents/${encodeURIComponent(agentId)}/conversation`, signal, 'POST', {}));
      if (opened.agentId !== agentId || !opened.tab.open) throw new Error('Invalid agent conversation response.');
      return opened;
    },
    history: async (id, cursor, signal) => {
      const page = await request(`${base}/${encodeURIComponent(id)}/messages?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, signal);
      if (!isMessagePage(page, id)) throw new Error('Invalid conversation history response.');
      return page;
    },
  };
}
function isConversation(value: unknown): value is BriefConversation {
  const v = value as BriefConversation;
  return !!v && typeof v.conversationId === 'string' && v.conversationId.length > 0 && typeof v.workspaceId === 'string'
    && typeof v.title === 'string' && typeof v.revision === 'string' && !!v.tab && typeof v.tab.open === 'boolean' && Number.isSafeInteger(v.tab.order);
}
function isNamedAgent(value: unknown): value is BriefNamedAgent {
  const v = value as BriefNamedAgent;
  return !!v && [v.agentId, v.name, v.job, v.sentence].every(text => typeof text === 'string') && !!v.agentId && !!v.name
    && ['asks first', 'tells you after', 'acts alone'].includes(v.trust) && ['on', 'paused', 'resting', 'unavailable'].includes(v.status)
    && (v.schedule === null || typeof v.schedule === 'string') && (v.conversationId === null || typeof v.conversationId === 'string')
    && Array.isArray(v.runs) && v.runs.every(run => run && ['ok', 'bad', 'open'].includes(run.end) && Number.isFinite(run.at))
    && (v.lastMessage === null || (!!v.lastMessage && typeof v.lastMessage.text === 'string' && Number.isFinite(v.lastMessage.at)));
}
export function isMessagePage(value: unknown, id: string): value is BriefPage<ConversationMessage> {
  const v = value as BriefPage<ConversationMessage>;
  return !!v && (v.nextCursor === null || typeof v.nextCursor === 'string') && Array.isArray(v.items) && v.items.every(row => row
    && row.conversation_id === id && typeof row.id === 'string' && ['user', 'assistant', 'system'].includes(row.role)
    && typeof row.content === 'string' && Number.isFinite(row.created_at));
}
