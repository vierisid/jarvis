import React from 'react';
import { Activity, ArrowUpRight, Briefcase, CalendarClock, ChevronRight, CircleDot, GitBranch, ShieldCheck, X, type LucideIcon } from 'lucide-react';
import type { BriefNamedAgent } from '../../../../src/brief/contracts';
import { PanelEdge, usePanelWidth } from '../components/panel-edge/PanelEdge';
import { AgentAvatar } from './AgentList';

const STATUS = { on: 'On', paused: 'Paused', resting: 'Resting', unavailable: 'Unavailable' } as const;
const TRUST = { 'asks first': 'Asks first', 'tells you after': 'Tells you after', 'acts alone': 'Acts alone' } as const;
const END = { ok: 'finished', bad: 'failed', open: 'still open' } as const;

/** The one row every group uses. A row that opens here has a chevron, one that leaves for another page an arrow; a fact is plain text. */
function Row({ icon: Icon, label, value, onOpen, leaves = false, children }: {
  icon: LucideIcon; label: string; value?: string; onOpen?: () => void; leaves?: boolean; children?: React.ReactNode;
}) {
  const Go = leaves ? ArrowUpRight : ChevronRight;
  const body = <><Icon size={16} strokeWidth={1.65} aria-hidden="true" /><span className="brief-agent-panel-label">{label}</span>
    {value && <span className="brief-agent-panel-value" title={value}>{value}</span>}{children}
    {onOpen && <Go className="brief-agent-panel-chevron" size={16} strokeWidth={1.65} aria-hidden="true" />}</>;
  return <li>{onOpen ? <button type="button" onClick={onOpen}>{body}</button> : <div>{body}</div>}</li>;
}

const PANEL = { initial: 320, min: 280, max: 560 };

/** Agent-specific details for a named workflow agent (job, schedule, status, runs, workflow link). */
export function AgentPanel({ agent, openWorkflow, close }: {
  agent: BriefNamedAgent; openWorkflow(flowId: string): void; close(): void;
}) {
  const [width, setWidth] = usePanelWidth('settings', PANEL);
  // Runs arrive newest first; the dots read left to right, oldest first.
  const runs = agent.runs.slice(0, 6).reverse();
  return <aside className="brief-agent-panel" aria-label={`${agent.name} details`} style={{ width }}>
    <PanelEdge label="Agent details width" side="left" width={width} {...PANEL} onResize={setWidth} />
    <header>
      <h2>Details</h2>
      <button type="button" className="brief-agent-panel-close" aria-label="Close details" onClick={close}><X size={16} strokeWidth={1.65} aria-hidden="true" /></button>
    </header>
    <div className="brief-agent-panel-body">
      <div className="brief-agent-panel-who"><AgentAvatar agentId={agent.agentId} /><strong>{agent.name}</strong></div>
      <h3>About</h3>
      <ul>
        <Row icon={Briefcase} label="Job" value={agent.job} />
        <Row icon={CalendarClock} label="Runs" value={agent.schedule ?? 'When something happens'} />
        <Row icon={CircleDot} label="Status" value={STATUS[agent.status]} />
        <Row icon={ShieldCheck} label="How freely it acts" value={TRUST[agent.trust]} />
        {!!runs.length && <Row icon={Activity} label="Last runs">
          <span className="brief-agent-runs" role="img" aria-label={`Oldest first: ${runs.map(run => END[run.end]).join(', ')}`}>
            {runs.map((run, index) => <i key={index} data-end={run.end} />)}</span></Row>}
      </ul>
      <h3>Workflow</h3>
      <ul><Row icon={GitBranch} label="Open workflow" leaves onOpen={() => openWorkflow(agent.agentId)} /></ul>
    </div>
  </aside>;
}
