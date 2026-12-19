import React, { useState } from 'react';
import { Search } from 'lucide-react';
import type { useBriefConversation } from '../chat/provider';
import type { useNamedAgents } from '../chat/agents';
import { BriefBrand } from '../styles/BriefBrand';
import { mainAgentRow, messageTime } from '../shell/navigation/model';
import './agent-list.css';

type Owner = Pick<ReturnType<typeof useBriefConversation>, 'state' | 'status' | 'current'>;
type Named = ReturnType<typeof useNamedAgents>;
const millis = (at: number) => at < 1e12 ? at * 1000 : at;

/** A named agent's own face: Pillow's exact shape in one of six colors, with two upright eyes. Pillow keeps its mark. */
export function AgentAvatar({ agentId, muted = false }: { agentId: string | null; muted?: boolean }) {
  if (!agentId) return <span className="brief-mark brief-agent-avatar" aria-hidden="true"><BriefBrand /></span>;
  let tone = 0; for (const letter of agentId) tone = (tone + letter.charCodeAt(0)) % 6;
  return <span className="brief-agent-avatar brief-agent-face" data-tone={tone} data-muted={muted} aria-hidden="true">
    <svg viewBox="0 0 100 76" aria-hidden="true">
      <path d="M38 0H87A13 13 0 0 1 100 13V38A38 38 0 0 1 62 76H38A38 38 0 0 1 0 38A38 38 0 0 1 38 0Z" fill="currentColor" />
      <rect x="35.2" y="25.68" width="12.6" height="24.64" rx="6.3" fill="#FFFFFF" />
      <rect x="52.2" y="25.68" width="12.6" height="24.64" rx="6.3" fill="#FFFFFF" />
    </svg>
  </span>;
}

/** Pillow first, then the agents it made. One agent is one chat: a row opens it. */
export function AgentList({ owner, named }: { owner: Owner; named: Named }) {
  const [query, setQuery] = useState('');
  const activeAgent = named.agentOf(owner.current?.conversation);
  const thread = named.pillow ? owner.state.conversations[named.pillow.conversationId] ?? null : null;
  const pillow = mainAgentRow({ current: thread, state: { activeId: thread ? named.pillow!.conversationId : null }, status: owner.status });
  const rows = [
    { id: 'pillow', agentId: null as string | null, name: 'Pillow', state: '', muted: false, selected: !activeAgent,
      preview: thread && (pillow.time || thread.messages.length || Object.keys(thread.turns).length) ? pillow.preview : 'Your main agent', time: pillow.time,
      open: () => { void named.openPillow().catch(() => {}); } },
    ...named.agents.map(agent => ({ id: agent.agentId, agentId: agent.agentId as string | null, name: agent.name,
      state: agent.status === 'on' || agent.status === 'paused' ? '' : agent.status, muted: agent.status === 'unavailable',
      selected: activeAgent?.agentId === agent.agentId, preview: agent.lastMessage?.text || agent.job,
      // What it is doing matters more than when it last spoke: a paused agent says so there.
      time: agent.status === 'paused' ? 'Paused' : agent.lastMessage ? messageTime(millis(agent.lastMessage.at)) : undefined,
      open: () => { void named.open(agent.agentId).catch(() => {}); } })),
  ];
  const wanted = query.trim().toLocaleLowerCase();
  const shown = wanted ? rows.filter(row => `${row.name} ${row.preview}`.toLocaleLowerCase().includes(wanted)) : rows;
  return <nav className="brief-agent-list" aria-label="Agents">
    <label className="brief-agent-search"><Search size={16} strokeWidth={1.65} aria-hidden="true" />
      <input type="search" placeholder="Search" aria-label="Search agents" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <ul>{shown.map(row => <li key={row.id}>
      <button type="button" className="brief-agent-row" aria-pressed={row.selected} aria-label={[row.name, row.state, row.preview, row.time].filter(Boolean).join(', ')}
        onClick={() => { if (!row.selected) row.open(); }}>
        <AgentAvatar agentId={row.agentId} muted={row.muted} />
        <span className="brief-agent-copy">
          <span className="brief-agent-line"><span className="brief-agent-name">{row.name}</span>{row.time && <span className="brief-agent-time">{row.time}</span>}</span>
          <span className="brief-agent-preview">{row.preview}</span>
        </span>
      </button>
    </li>)}</ul>
    {!shown.length && <p className="brief-agent-none">No agents match <button type="button" onClick={() => setQuery('')}>Clear</button></p>}
  </nav>;
}
