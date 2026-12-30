import React, { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FileUp } from 'lucide-react';
import { usePebbleWorkspace } from '../shell/pebble-layout/PebbleLayout';
import { PILLOW, chatOwner } from '../shell/navigation/model';
import { useBriefConversation } from '../chat/provider';
import { ConversationComposer } from '../chat/composer/ConversationComposer';
import { bindConversationComposer } from '../chat/composer/model';
import { ConversationMessages } from '../chat/message/ConversationMessages';
import { bindConversationMessages } from '../chat/message/model';
import { AttachButton } from '../chat/attachment-fan/AttachButton';
import { FILE_ACCEPT, addFiles, bindAttachmentPicker } from '../chat/attachment-fan/model';
import { useDroppedFiles } from '../chat/files/useDroppedFiles';
import { DraftFiles } from './DraftFiles';
import { useTurnMemories } from '../chat/memories';
import { RunCard, WorkflowCard } from './WorkflowCard';
import { PillowFace } from '../components/face/PillowFace';
import type { BriefRoute } from '../contracts';
import type { DashboardOwner } from './owner';

/** The computer's own file window, for everything that can be attached. */
function pickFiles(signal: AbortSignal): Promise<readonly File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input'); input.type = 'file'; input.hidden = true; input.multiple = true; input.accept = FILE_ACCEPT;
    const finish = (value: readonly File[]) => { signal.removeEventListener('abort', abort); input.remove(); resolve(value); };
    const abort = () => finish([]); signal.addEventListener('abort', abort, { once: true });
    input.onchange = () => finish([...input.files ?? []]); input.oncancel = () => finish([]);
    if (signal.aborted) finish([]); else { document.body.append(input); input.click(); }
  });
}
/**
 * The chat with Pillow. There is one assistant: on its own page this is Pillow's one chat, and beside an open
 * workflow it is the chat about that workflow. The page decides which, so there is nothing to pick here.
 * `next` is what waits for the person, shown above the message box of Pillow's own chat.
 */
export function HostConversation({ host, route, next }: { host: DashboardOwner; route: BriefRoute; next?: ReactNode }) {
  const owner = useBriefConversation(), id = useId(), memories = useTurnMemories();
  const ready = owner.status.mode === 'scoped' && owner.status.connected, wanted = chatOwner(route), { client } = owner;
  const shown = owner.current?.conversation.agentId === wanted;
  const [failed, setFailed] = useState<string | null>(null), [attempt, retry] = useState(0);
  useEffect(() => {
    if (!ready || shown) return;
    let live = true; setFailed(null);
    void client.openAgent(wanted).catch(() => { if (live) setFailed(wanted); });
    return () => { live = false; };
  }, [ready, shown, wanted, client, attempt]);
  const about = wanted !== PILLOW, face = <PillowFace size={72} follow />;
  // Until the page's own chat is open nothing can be typed, so a message can never land in another one.
  const waiting = owner.status.mode === 'scoped' && !shown;
  const empty = shown && nothingSaid(owner);
  const go = (target: BriefRoute) => { void host.navigation.open(() => ({ target: { kind: 'brief', route: target }, message: null })); };
  return <div className="brief-host-conversation" data-about={about || undefined} data-empty={empty || undefined}>
    <h2 className="brief-sr-only" id={`${id}-name`}>{about ? 'Pillow, about this workflow' : 'Pillow'}</h2>
    {waiting ? <>
      <div className="brief-messages" aria-busy={failed !== wanted}>{failed === wanted &&
        <p className="brief-message-unavailable" role="status">This chat could not be opened. <button type="button" onClick={() => retry(n => n + 1)}>Try again</button></p>}</div>
      <div className="brief-composer" aria-hidden="true"><div className="brief-composer-surface"><textarea disabled rows={1} placeholder="Message Pillow" /></div></div>
    </> : <>
      <ConversationMessages mode="live" panelId={id} labelledBy={`${id}-name`} binding={bindConversationMessages(owner, 'live')} memories={memories}
        openMemory={factId => go({ room: 'memory-detail', selection: { factId } })}
        workflow={(flowId, { changed, latest }) => flowId === wanted ? null : <WorkflowCard flowId={flowId} transport={host.transport} changed={changed} whole={latest}
          management={host.workflow.management} capabilities={host.capabilities()} open={() => go({ room: 'workflow', selection: { flowId } })} />}
        run={runId => <RunCard runId={runId} transport={host.transport} open={(flowId, id) => go({ room: 'workflow-runs', selection: { flowId, runId: id } })} />}
        empty={about ? { avatar: null, name: 'What should change?', line: 'Say it in your own words, and Pillow changes the steps.' }
          : { avatar: face, name: 'What needs doing?', line: '' }} />
      {!about && next}
      <ConversationDraft owner={owner} about={about} />
    </>}
  </div>;
}

/** Feedback belongs to the mounted workspace/chat, including late upload completions. */
interface DraftProps {
  owner: Pick<ReturnType<typeof useBriefConversation>, 'client' | 'state' | 'status' | 'current'>;
  /** The chat beside a workflow, which offers changes to it instead of things to start with. */
  about?: boolean;
}
export function ConversationDraft(props: DraftProps) {
  return <ScopedConversationDraft key={JSON.stringify([props.owner.state.workspaceId, props.owner.state.activeId])} {...props} />;
}
const nothingSaid = ({ current }: Pick<ReturnType<typeof useBriefConversation>, 'current'>) =>
  !!current && !current.messages.length && !Object.keys(current.turns).length && current.history.state === 'ready';
/** Shown with the empty state. Choosing one fills the message box; nothing is sent. */
const starters = (texts: string[]) => texts.map(text => ({ id: text, label: text, text }));
const STARTERS = starters(['Draft replies to emails waiting for me', 'Summarise what I missed today', 'Set up a weekly report']);
const CHANGES = starters(['Explain what this does', 'Run it at another time', 'Ask me before it sends anything']);
function ScopedConversationDraft({ owner, about = false }: DraftProps) {
  const [message, setMessage] = useState('');
  // A closed chat must not keep listening: the microphone belongs to the chat that is in view.
  const visible = usePebbleWorkspace().open, files = owner.client.attachments, chat = owner.state.activeId;
  const action = async (run: () => Promise<unknown>) => { try { await run(); setMessage(''); } catch { setMessage('The attachment change could not be confirmed.'); } };
  const adding = useRef(new AbortController());
  useEffect(() => { const mine = adding.current = new AbortController(); return () => mine.abort(); }, []);
  const canAdd = visible && owner.status.mode === 'scoped' && owner.status.connected && owner.status.attachmentsEnabled;
  const over = useDroppedFiles(canAdd, dropped => { const { signal } = adding.current; setMessage('');
    void addFiles(owner.client, dropped, signal).catch(error => { if (!signal.aborted) setMessage((error as Error).message); }); });
  const label = about ? 'Message Pillow about this workflow' : 'Message Pillow';
  return <>
    {over && <div className="brief-drop" role="status"><FileUp size={24} strokeWidth={1.65} aria-hidden="true" /><strong>Drop to add to your message</strong><span>Text, CSV, PDF, PNG or JPEG</span></div>}
    <DraftFiles conversationId={chat ?? ''} files={owner.current?.attachments ?? []} retry={file => void action(() => files.retry(chat!, file))} remove={file => void action(() => files.remove(chat!, file))} />
    <p className="brief-draft-note" role="status">{message}</p>
    <ConversationComposer mode="live" binding={bindConversationComposer(owner, 'live')} label={label} placeholder={about ? 'Describe the change' : label} dictation={visible}
      suggestions={nothingSaid(owner) ? about ? CHANGES : STARTERS : undefined}
      attachmentControl={<AttachButton picker={bindAttachmentPicker(owner.client, pickFiles)} onFeedback={setMessage} />} />
  </>;
}
