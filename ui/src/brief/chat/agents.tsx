import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { BriefConversation, BriefNamedAgent } from '../../../../src/brief/contracts';
import type { BriefConversationClient } from './client';
import { useBriefConversation } from './provider';

const REFRESH_MS = 30_000;
/** Same word as PILLOW_AGENT on the server. */
const PILLOW = 'pillow';
const none: BriefNamedAgent[] = [];

/** One list per chat client, read again only while something on screen shows it. */
export class NamedAgentList {
  private agents = none;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private request = 0;
  constructor(private readonly client: Pick<BriefConversationClient, 'listAgents'>) {}
  getSnapshot = () => this.agents;
  private tick = () => { if (document.visibilityState === 'visible') void this.refresh(); };
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.timer = setInterval(this.tick, REFRESH_MS); document.addEventListener('visibilitychange', this.tick);
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) { clearInterval(this.timer); document.removeEventListener('visibilitychange', this.tick); }
    };
  };
  /** A failed read keeps the agents that are shown; an older answer never replaces a newer one. */
  async refresh(): Promise<void> {
    const request = ++this.request;
    try {
      const agents = await this.client.listAgents();
      if (request !== this.request || JSON.stringify(agents) === JSON.stringify(this.agents)) return;
      this.agents = agents;
      for (const listener of this.listeners) listener();
    } catch { /* The next read tries again. */ }
  }
}
const lists = new WeakMap<BriefConversationClient, NamedAgentList>();
function listFor(client: BriefConversationClient): NamedAgentList {
  let list = lists.get(client);
  if (!list) lists.set(client, list = new NamedAgentList(client));
  return list;
}

/** The owner's named agents, each with the latest message this window knows of. */
export function useNamedAgents() {
  const { client, state, status } = useBriefConversation();
  const list = listFor(client);
  const listed = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot);
  useEffect(() => { if (status.mode === 'scoped') void list.refresh(); }, [list, status.mode, status.connected]);
  const agents = useMemo(() => listed.map(agent => {
    const row = agent.conversationId ? state.conversations[agent.conversationId]?.messages.findLast(message => message.role !== 'system' && message.content.trim()) : undefined;
    return !row || (agent.lastMessage && agent.lastMessage.at > row.created_at) ? agent
      : { ...agent, lastMessage: { role: row.role as 'user' | 'assistant', text: row.content.replace(/\s+/g, ' ').trim().slice(0, 160), at: row.created_at } };
  }), [listed, state.conversations]);
  const open = useCallback(async (agentId: string) => { await client.openAgent(agentId); await list.refresh(); }, [client, list]);
  /** Null for a chat with Pillow itself, and for one whose agent was let go. */
  const agentOf = useCallback((conversation: Pick<BriefConversation, 'agentId'> | null | undefined): BriefNamedAgent | null =>
    conversation?.agentId ? agents.find(agent => agent.agentId === conversation.agentId) ?? null : null, [agents]);
  /** Pillow's own one conversation, or null until it is first opened. */
  const pillow = useMemo(() => Object.values(state.conversations).find(chat => chat.conversation.agentId === PILLOW)?.conversation ?? null, [state.conversations]);
  const openPillow = useCallback(async () => { await client.openAgent(PILLOW); }, [client]);
  return { agents, open, agentOf, pillow, openPillow };
}
