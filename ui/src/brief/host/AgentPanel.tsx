import React from 'react';
import { Activity, ArrowUpRight, Briefcase, CalendarClock, ChevronLeft, ChevronRight, CircleDot, GitBranch, Laptop, ShieldCheck, UserRound, X, type LucideIcon } from 'lucide-react';
import type { BriefNamedAgent } from '../../../../src/brief/contracts';
import { PanelEdge, usePanelWidth } from '../components/panel-edge/PanelEdge';
import { PANEL_ROOMS, type PanelRoom } from './agent-rooms';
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
/** A page inside the panel needs a little more room than a list of rows. */
const ROOM_MIN = 380;

/** What is known about the open agent, and the pages that change it. Those open right here, with a way back. */
export function AgentPanel({ agent, room, page, openRoom, leaveRoom, openWorkflow, close }: {
  agent: BriefNamedAgent | null; room: PanelRoom | null; page: React.ReactNode;
  openRoom(room: PanelRoom): void; leaveRoom(): void; openWorkflow(flowId: string): void; close(): void;
}) {
  const [width, setWidth] = usePanelWidth('settings', PANEL), min = room ? ROOM_MIN : PANEL.min;
  // Runs arrive newest first; the dots read left to right, oldest first.
  const runs = agent ? agent.runs.slice(0, 6).reverse() : [];
  const name = agent?.name ?? 'Pillow';
  return <aside className="brief-agent-panel" aria-label={room ? PANEL_ROOMS[room] : `${name} settings`} style={{ width: Math.max(min, width) }}>
    <PanelEdge label="Settings width" side="left" width={Math.max(min, width)} initial={PANEL.initial} min={min} max={PANEL.max} onResize={setWidth} />
    <header>
      {room && <button type="button" className="brief-agent-panel-back" aria-label="Back to settings" autoFocus onClick={leaveRoom}><ChevronLeft size={16} strokeWidth={1.65} aria-hidden="true" /></button>}
      <h2>{room ? PANEL_ROOMS[room] : 'Settings'}</h2>
      <button type="button" className="brief-agent-panel-close" aria-label="Close settings" onClick={close}><X size={16} strokeWidth={1.65} aria-hidden="true" /></button></header>
    {room ? <div key={room} className="brief-agent-panel-body brief-agent-panel-page">{page}</div> : <div className="brief-agent-panel-body">
      <div className="brief-agent-panel-who"><AgentAvatar agentId={agent?.agentId ?? null} /><strong>{name}</strong></div>
      {agent ? <>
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
      </> : <>
        <h3>Set up</h3>
        <ul>
          <Row icon={ShieldCheck} label={PANEL_ROOMS.authority} onOpen={() => openRoom('authority')} />
          <Row icon={Laptop} label={PANEL_ROOMS['connected-workspace']} onOpen={() => openRoom('connected-workspace')} />
          <Row icon={UserRound} label={PANEL_ROOMS.profile} onOpen={() => openRoom('profile')} />
        </ul>
      </>}
    </div>}
  </aside>;
}
