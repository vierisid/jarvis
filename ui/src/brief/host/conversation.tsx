import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useConversationHeaderSlot, useConversationShell } from '../shell/navigation/header-slot';
import { usePebbleWorkspace } from '../shell/pebble-layout/PebbleLayout';
import { PanelEdge, usePanelOpen, usePanelWidth } from '../components/panel-edge/PanelEdge';
import { useBriefConversation } from '../chat/provider';
import { ConversationComposer } from '../chat/composer/ConversationComposer';
import { bindConversationComposer } from '../chat/composer/model';
import { ConversationMessages } from '../chat/message/ConversationMessages';
import { bindConversationMessages } from '../chat/message/model';
import { AttachButton } from '../chat/attachment-fan/AttachButton';
import { bindAttachmentPicker } from '../chat/attachment-fan/model';
import { DraftFiles } from './DraftFiles';
import type { PanelRoom } from './agent-rooms';
import { useNamedAgents } from '../chat/agents';
import { useTurnMemories } from '../chat/memories';
import { AgentAvatar, AgentList } from './AgentList';
import { AgentPanel } from './AgentPanel';
import { PanelLeft, PanelRight } from 'lucide-react';
import { BriefTooltip } from '../components/controls';
import type { DashboardOwner } from './owner';

/** The computer's own file window, for everything that can be attached. */
function pickFile(signal: AbortSignal): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input'); input.type = 'file'; input.hidden = true;
    input.accept = '.txt,.md,.csv,.json,.pdf,image/png,image/jpeg';
    const finish = (value: File | null) => { signal.removeEventListener('abort', abort); input.remove(); resolve(value); };
    const abort = () => finish(null); signal.addEventListener('abort', abort, { once: true });
    input.onchange = () => finish(input.files?.[0] ?? null); input.oncancel = () => finish(null);
    if (signal.aborted) finish(null); else { document.body.append(input); input.click(); }
  });
}
const LIST = { initial: 280, min: 220, max: 420 };
/** The width back and forward take on the frame, before the list's own button. */
const ARROWS = 58;
const NARROW = '(max-width: 899px)';
function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(NARROW); if (!query) return;
    const changed = () => setNarrow(query.matches);
    query.addEventListener('change', changed); return () => query.removeEventListener('change', changed);
  }, []);
  return narrow;
}
export function HostConversation({ host }: { host: DashboardOwner }) {
  const owner = useBriefConversation(), id = useId(), shell = useConversationShell();
  const slot = useConversationHeaderSlot(), named = useNamedAgents(), memories = useTurnMemories();
  const [settings, setSettings] = useState(false), [room, setRoom] = useState<PanelRoom | null>(null), toggle = useRef<HTMLButtonElement>(null);
  // The list of agents keeps its width and whether it is open. In a narrow window it lies over the chat, and only while asked for.
  const [listWidth, setListWidth] = usePanelWidth('agents', LIST), [listOpen, setListOpen] = usePanelOpen('agents', true);
  const narrow = useNarrow(), [peek, setPeek] = useState(false);
  const listed = narrow ? peek : listOpen, showList = narrow ? setPeek : setListOpen;
  const ready = owner.status.mode === 'scoped' && owner.status.connected;
  const current = owner.current?.conversation, activeAgent = named.agentOf(current);
  const { openPillow } = named;
  // The dashboard always opens on Pillow, whatever was open last time. Once per load: coming back from another page keeps the open agent.
  const opened = useRef(false);
  useEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true; void openPillow().catch(() => {});
  }, [ready, openPillow]);
  // An agent that was let go while its chat was open hands the page back to Pillow.
  const orphan = !!current?.agentId && current.agentId !== 'pillow' && !activeAgent && opened.current;
  useEffect(() => { if (orphan) void openPillow().catch(() => {}); }, [orphan, current?.agentId, openPillow]);
  useEffect(() => { setPeek(false); }, [current?.conversationId, narrow]);
  /** Unsaved answers in About you are asked about before the page that holds them goes away. */
  const leaveRoom = async () => {
    if (room === 'profile' && !await host.account.profile.requestLeave()) return false;
    setRoom(null); return true;
  };
  const closeSettings = async () => { if (await leaveRoom()) { setSettings(false); toggle.current?.focus(); } };
  const escape = useRef(() => {}); escape.current = () => { void (room ? leaveRoom() : closeSettings()); };
  useEffect(() => {
    if (!settings) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) escape.current(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [settings]);
  const name = activeAgent?.name ?? 'Pillow', waiting = owner.status.mode === 'scoped' && !owner.state.activeId;
  const Page = room ? host.rooms[room]?.Body : undefined;
  // One agent is one chat, so the header only says whose it is.
  const bar = <header className="brief-agent-header" data-small={!slot}>
    <AgentAvatar agentId={activeAgent?.agentId ?? null} /><h1 id={`${id}-agent`}>{name}</h1>
    {slot && <BriefTooltip label="Settings" disabled={settings}>
      <button type="button" ref={toggle} className="brief-agent-settings-toggle" aria-label="Settings" aria-expanded={settings}
        onClick={() => { if (settings) void closeSettings(); else setSettings(true); }}>
        <PanelRight size={16} strokeWidth={1.65} aria-hidden="true" /></button>
    </BriefTooltip>}
  </header>;
  return <div className="brief-agents-layout">{slot && <>
    {/* On the frame: the list's button ends where the list does, and the open chat's name starts where the chat does. */}
    {createPortal(<><div className="brief-agents-bar" data-open={listed && !narrow} style={{ width: listed && !narrow ? listWidth - ARROWS : undefined }}>
      <BriefTooltip label={listed ? 'Hide agents' : 'Show agents'}>
        <button type="button" className="brief-strip-button" aria-label={listed ? 'Hide agents' : 'Show agents'} aria-expanded={listed} aria-controls={`${id}-list`} onClick={() => showList(!listed)}>
          <PanelLeft size={16} strokeWidth={1.65} aria-hidden="true" /></button>
      </BriefTooltip></div>{bar}</>, slot)}
    <div className="brief-agent-side" id={`${id}-list`} data-open={listed} data-over={narrow} style={{ width: listed ? listWidth : 0 }}>
      <div className="brief-agent-side-clip" inert={!listed}><div style={{ width: listWidth }}><AgentList owner={owner} named={named} /></div></div>
      <PanelEdge label="Agents width" side="right" width={listWidth} {...LIST} onResize={setListWidth} closing={{ open: listed, closed: 0, onOpen: showList }} />
    </div>
  </>}<div className="brief-host-conversation">
    {!slot && bar}
    {waiting ? <>
      {/* Still opening: the page keeps its shape and says nothing. A failure gets one quiet line. */}
      <div className="brief-messages" aria-busy={!owner.status.error}>{owner.status.error &&
        <p className="brief-message-unavailable" role="status">{name} could not be opened. <button type="button" disabled={owner.status.pending > 0}
          onClick={() => void openPillow().catch(() => {})}>Try again</button></p>}</div>
      <div className="brief-composer" aria-hidden="true"><div className="brief-composer-surface"><textarea disabled rows={1} placeholder={`Message ${name}`} /></div></div>
    </> : <>
      <ConversationMessages mode="live" panelId={id} labelledBy={`${id}-agent`} binding={bindConversationMessages(owner, 'live')}
        avatar={<AgentAvatar agentId={activeAgent?.agentId ?? null} />} memories={memories}
        openMemory={factId => { void host.navigation.open(() => ({ target: { kind: 'brief', route: { room: 'memory-detail', selection: { factId } } }, message: null })); }}
        empty={{ avatar: <AgentAvatar agentId={activeAgent?.agentId ?? null} />, name, line: activeAgent ? activeAgent.job : 'Your main agent' }} />
      <ConversationDraft owner={owner} agentName={activeAgent?.name} />
    </>}
  </div>{slot && settings && <AgentPanel agent={activeAgent} room={room} page={Page && shell ? <Page shell={shell} /> : null} openRoom={setRoom}
    leaveRoom={() => void leaveRoom()} close={() => void closeSettings()}
    openWorkflow={flowId => { void host.navigation.open(() => ({ target: { kind: 'brief', route: { room: 'workflow', selection: { flowId } } }, message: null })); }} />}</div>;
}

/** Feedback belongs to the mounted workspace/chat, including late upload completions. */
interface DraftProps {
  owner: Pick<ReturnType<typeof useBriefConversation>, 'client' | 'state' | 'status' | 'current'>;
  /** A named agent's chat: the message box is addressed to it and offers no starters. */
  agentName?: string;
}
export function ConversationDraft(props: DraftProps) {
  return <ScopedConversationDraft key={JSON.stringify([props.owner.state.workspaceId, props.owner.state.activeId])} {...props} />;
}
/** Shown with the empty state. Choosing one fills the message box; nothing is sent. */
const STARTERS = [
  { id: 'replies', label: 'Draft replies to emails waiting for me', text: 'Draft replies to emails waiting for me' },
  { id: 'missed', label: 'Summarise what I missed today', text: 'Summarise what I missed today' },
  { id: 'report', label: 'Set up a weekly report', text: 'Set up a weekly report' },
] as const;
function ScopedConversationDraft({ owner, agentName }: DraftProps) {
  const [message, setMessage] = useState('');
  // A closed chat must not keep listening: the microphone belongs to the chat that is in view.
  const visible = usePebbleWorkspace().open, files = owner.client.attachments, chat = owner.state.activeId;
  const action = async (run: () => Promise<unknown>) => { try { await run(); setMessage(''); } catch { setMessage('The attachment change could not be confirmed.'); } };
  return <>
    <DraftFiles files={owner.current?.attachments ?? []} retry={file => void action(() => files.retry(chat!, file))} remove={file => void action(() => files.remove(chat!, file))} />
    <p className="brief-draft-note" role="status">{message}</p>
    <ConversationComposer mode="live" binding={bindConversationComposer(owner, 'live')} label={`Message ${agentName ?? 'Pillow'}`} placeholder={`Message ${agentName ?? 'Pillow'}`} dictation={visible}
      suggestions={!agentName && owner.current && !owner.current.messages.length && !Object.keys(owner.current.turns).length && owner.current.history.state === 'ready' ? STARTERS : undefined}
      attachmentControl={<AttachButton picker={bindAttachmentPicker(owner.client, pickFile)} onFeedback={setMessage} />} />
  </>;
}
