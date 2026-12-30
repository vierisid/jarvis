import React, { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Bell, ChevronLeft, ChevronRight, FileText, Lightbulb, MessageCircleQuestion, Mic, type LucideIcon } from 'lucide-react';
import type { DecisionAction, QueuedDecision } from '../../../../src/brief/decision-contracts';
import { humanRequestNeedsAttention, type HumanRequest } from '../../../../src/workflows/runtime/human-input-contract';
import { isBriefCapabilityEnabled } from '../../../../src/brief/capabilities';
import type { NotificationItem } from '../../hooks/useNotificationCenter';
import { confirmDialog } from '../../v2/ui/ConfirmDialog';
import type { DecisionsController } from '../decisions/controller';
import { actionLabel, decisionId, type DecisionView, type DocumentAction } from '../decisions/model';
import type { OpportunitiesController } from '../opportunities/controller';
import { APPROVE_LABEL, approvalBlock, type FinishedOpportunity } from '../opportunities/model';
import { DecisionDetails, decisionIcon, decisionTitle, resolveDecision } from './canonical-commands';
import { HumanInputForm } from './HumanInputs';
import { askedAt, isHeldNote, isInProgress, relativeTime, workflowLabel } from './needs-you';
import type { HostTransport } from './http';
import { PreparedSteps } from './WorkflowCard';
import './next-steps.css';

export interface NextStepsProps {
  http: HostTransport; capabilities: unknown;
  decisions: DecisionsController; opportunities: OpportunitiesController;
  others: readonly QueuedDecision[] | null; reloadOthers(): void;
  requests: readonly HumanRequest[]; refreshRequests(): Promise<void>;
  /** Unread messages workflows sent the person. */
  messages: readonly NotificationItem[]; markRead(id: string): void;
  /** Voice confirmations, as their own cards. */
  voice: readonly { id: string; card: ReactNode }[];
  /** Says something to Pillow in this chat. */
  tell(text: string): Promise<unknown>;
  /** The full list, with history. `approvalId` opens one request there, for example to edit a draft. */
  openAll(approvalId?: string): void;
}
interface Step { key: string; icon: LucideIcon; kind: string; card: ReactNode }

/** An intent keeps the reason it was answered with. Without words from the person it says how it was answered. */
const REASONS: Partial<Record<DecisionAction, string>> = { accept_intent: 'Accepted in the chat with Pillow.', reject_intent: 'Rejected in the chat with Pillow.',
  mark_done: 'Marked done in the chat with Pillow.', not_doing: 'Dropped in the chat with Pillow.' };
const VERBS: Partial<Record<DecisionAction, string>> = { accept_intent: 'Accept', reject_intent: 'Reject', approve_permission: 'Allow', reject_permission: 'Deny',
  execute_once: 'Run it once', close_without_running: 'Close without running', mark_done: 'Mark done', not_doing: 'Not doing this' };
const YES: readonly DecisionAction[] = ['approve_permission', 'accept_intent', 'execute_once', 'mark_done'];
const NO: readonly DecisionAction[] = ['reject_permission', 'reject_intent', 'not_doing', 'close_without_running'];

/** One thing at a time above the message box: a question, a permission, a draft or an idea, each with a yes, a no, and room to say what instead. */
export function NextSteps(props: NextStepsProps) {
  const { decisions, opportunities, capabilities } = props;
  const documents = useSyncExternalStore(decisions.subscribe, decisions.snapshot, decisions.snapshot);
  const ideas = useSyncExternalStore(opportunities.subscribe, opportunities.snapshot, opportunities.snapshot);
  const decide = isBriefCapabilityEnabled(capabilities, 'decisions'), propose = isBriefCapabilityEnabled(capabilities, 'preparedOpportunities');
  const enable = propose && isBriefCapabilityEnabled(capabilities, 'opportunityActivation');
  useEffect(() => { decisions.setAccess(decide); if (decide && decisions.snapshot().read.status === 'loading') void decisions.refresh(); }, [decisions, decide]);
  useEffect(() => { opportunities.setAccess(propose, enable); if (propose && opportunities.snapshot().read.status === 'loading') void opportunities.refresh(); }, [opportunities, propose, enable]);

  const rows = (decide && props.others || []).filter(row => !isHeldNote(row) && !isInProgress(row) && row.supportedActions.some(action => action !== 'inspect'));
  const queued = (row: QueuedDecision): Step => ({ key: `row:${row.decisionId}`, icon: decisionIcon(row),
    kind: row.supportedActions.includes('mark_done') ? 'Accepted step' : row.kind === 'intent' ? 'Next step' : row.kind === 'permission' ? 'Permission needed' : 'Needs a decision',
    card: <QueuedStep key={row.decisionId} row={row} {...props} /> });
  const steps: Step[] = [
    ...props.voice.map(item => ({ key: `voice:${item.id}`, icon: Mic, kind: 'Did Pillow hear this right?', card: item.card })),
    ...props.requests.filter(humanRequestNeedsAttention).map(request => ({ key: `ask:${request.id}:${request.generation ?? 0}`, icon: MessageCircleQuestion,
      kind: `${request.workflowName} is asking`, card: <HumanInputForm key={request.id} request={request} http={props.http} changed={props.refreshRequests} /> })),
    ...rows.filter(row => row.kind !== 'intent').map(queued),
    ...(decide ? documents.rows : []).map(view => ({ key: `doc:${decisionId(view)}`, icon: FileText, kind: 'Draft to approve', card: <DocumentStep key={decisionId(view)} view={view} {...props} /> })),
    ...rows.filter(row => row.kind === 'intent' && !row.supportedActions.includes('mark_done')).map(queued),
    ...props.messages.map(item => ({ key: `note:${item.id}`, icon: Bell, kind: 'From a workflow', card: <MessageStep key={item.id} item={item} {...props} /> })),
    ...(propose ? ideas.rows : []).map(item => ({ key: `idea:${item.proposal.proposalId}`, icon: Lightbulb, kind: 'Pillow has an idea', card: <IdeaStep key={item.proposal.proposalId} item={item} {...props} /> })),
    ...rows.filter(row => row.supportedActions.includes('mark_done')).map(queued),
  ];
  // The item in view stays in view while others come and go. When it is answered, the one that takes its place is next.
  const [at, setAt] = useState<{ key: string; index: number }>({ key: '', index: 0 }), [open, setOpen] = useState(true);
  if (!steps.length) return null;
  const found = steps.findIndex(step => step.key === at.key), index = found >= 0 ? found : Math.min(at.index, steps.length - 1), step = steps[index]!;
  const go = (by: number) => { const next = (index + by + steps.length) % steps.length; setAt({ key: steps[next]!.key, index: next }); setOpen(true); };
  return <section className="brief-next" aria-label="Waiting for you" onFocusCapture={() => { if (at.key !== step.key) setAt({ key: step.key, index }); }}>
    <header>
      <button type="button" className="brief-next-title" aria-expanded={open} onClick={() => setOpen(!open)}>{step.kind}</button>
      {steps.length > 1 && <>
        {steps.length > 2 && <button type="button" className="brief-next-all" onClick={() => props.openAll()}>See all</button>}
        <div className="brief-next-pager"><button type="button" aria-label="Previous" onClick={() => go(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <span aria-live="polite" aria-label={`${index + 1} of ${steps.length}`}>{index + 1}/{steps.length}</span>
          <button type="button" aria-label="Next" onClick={() => go(1)}><ChevronRight size={16} aria-hidden="true" /></button></div>
      </>}
    </header>
    {open && <div className="brief-next-body">{step.card}</div>}
  </section>;
}

interface Choice { label: string; run(): void; disabled?: boolean }
/** Yes and no beside the question, and "Change" for a line to say what should happen instead. Enter in that line answers no and passes the words on. */
function Answer({ title, sub, children, yes, no, more = [], instead, ask = 'What should Pillow do instead?', change = 'Change', busy, note }: {
  title: string; sub?: ReactNode; children?: ReactNode; yes?: Choice; no?: Choice; more?: Choice[]; instead?(text: string): Promise<boolean>; ask?: string; change?: string; busy: boolean; note?: ReactNode;
}) {
  // With nothing more to read it is one line, and a person who wants something else just types it below.
  const [text, setText] = useState(''), [writing, setWriting] = useState(false), long = !!children || more.length > 0 || change !== 'Change';
  const submit = async (event: FormEvent) => { event.preventDefault(); const words = text.trim(); if (words && !busy && instead && await instead(words)) setText(''); };
  return <article className="brief-next-item" aria-label={title} data-long={long || undefined}>
    <div className="brief-next-read"><h3>{title}</h3>{sub && <p className="brief-next-sub">{sub}</p>}{children}</div>
    <form className="brief-next-answer" onSubmit={event => void submit(event)}>
      {more.map(choice => <button key={choice.label} type="button" className="brief-act" data-kind="plain" disabled={busy || choice.disabled} onClick={choice.run}>{choice.label}</button>)}
      {instead && long && <button type="button" className="brief-act" data-kind="plain" aria-expanded={writing} disabled={busy} onClick={() => setWriting(!writing)}>{change}</button>}
      {no && <button type="button" className="brief-act" disabled={busy || no.disabled} onClick={no.run}>{no.label}</button>}
      {yes && <button type="button" className="brief-act" data-kind="yes" disabled={busy || yes.disabled} onClick={yes.run}>{yes.label}</button>}
      {instead && writing && <span className="brief-next-instead"><input type="text" autoFocus aria-label={ask} placeholder={ask} maxLength={2000} value={text} disabled={busy} onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') setWriting(false); }} />
        <button type="submit" className="brief-act" disabled={busy || !text.trim()}>Send</button></span>}
    </form>
    {note && <p className="brief-next-note" role="status">{note}</p>}
  </article>;
}
/** The answer went through but the message to Pillow did not: the person has to know, because nothing else will happen. */
const NOT_TOLD = 'Your answer is saved, but Pillow did not get the message. Send it in the chat.';

function QueuedStep({ row, http, reloadOthers, tell }: NextStepsProps & { row: QueuedDecision }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState(''), title = decisionTitle(row), at = askedAt(row);
  const can = (options: readonly DecisionAction[]) => options.find(action => row.supportedActions.includes(action)) as Exclude<DecisionAction, 'inspect'> | undefined;
  const yes = can(YES), no = can(NO), finishing = yes === 'mark_done';
  const answer = async (action: Exclude<DecisionAction, 'inspect'>, words = ''): Promise<boolean> => {
    if (busy) return false;
    setBusy(true); setNote('');
    try {
      if (action === 'execute_once' && !await confirmDialog(`Run this once: ${title}?`)) return false;
      await resolveDecision(http, row, action, REASONS[action] && (words || REASONS[action]));
    } catch { setNote('This answer could not be confirmed. Check what it says now before answering again.'); setBusy(false); reloadOthers(); return false; }
    // A step nobody else carries out is Pillow's to do once it is accepted. A workflow's own step runs by itself.
    const say = action === 'accept_intent' && !row.workflow ? `Go ahead with this next step: ${title}` : words && no === action && !finishing ? `I said no to "${title}". Instead: ${words}` : '';
    let told = true;
    if (say) await tell(say).catch(() => { told = false; });
    setNote(told ? '' : NOT_TOLD); setBusy(false); reloadOthers(); return true;
  };
  return <Answer title={title} sub={(row.workflow || row.review || row.awarenessHeld) && <>{row.workflow && workflowLabel(row)}{at ? <>{row.workflow && ' · '}<time dateTime={new Date(at).toISOString()}>{relativeTime(at)}</time></> : null}</>} busy={busy} note={note}
    yes={yes && { label: VERBS[yes]!, run: () => void answer(yes) }} no={no && { label: VERBS[no]!, run: () => void answer(no) }}
    instead={finishing ? words => answer('mark_done', words) : no && (words => answer(no, words))} ask={finishing ? 'What shows it is done?' : undefined} change={finishing ? 'Add a note' : undefined}>
    {(row.review || row.awarenessHeld) && <DecisionDetails item={row} />}
  </Answer>;
}

function DocumentStep({ view, decisions, tell, openAll }: NextStepsProps & { view: DecisionView }) {
  const id = decisionId(view), attempt = decisions.snapshot().attempts.get(id), document = view.document, [note, setNote] = useState('');
  const title = document?.kind === 'email' ? document.subject || 'Email without a subject' : document?.kind === 'calendar' ? document.title : view.paper.title;
  const act = async (action: DocumentAction, words = '') => {
    setNote(''); await decisions.act(id, action);
    if (decisions.snapshot().attempts.get(id)?.state !== 'confirmed') return false;
    if (words) await tell(`I said no to the draft "${title}". Instead: ${words}`).catch(() => setNote(NOT_TOLD));
    return true;
  };
  const choice = (action: DocumentAction): Choice | undefined => view.actions.includes(action)
    ? { label: actionLabel(view, action), run: () => void act(action), disabled: !decisions.canAct(id, action) } : undefined;
  const unknown = attempt?.state === 'unknown', approvalId = view.paper.decision.approval?.approvalId;
  return <Answer title={title} busy={attempt?.state === 'sending' || !!attempt?.checking} yes={choice('approve') ?? choice('reopen')} no={choice('reject')}
    sub={document?.kind === 'email' ? `Email to ${[...document.to, ...document.cc, ...document.bcc].join(', ')}` : document?.kind === 'calendar' ? `${new Date(document.start).toLocaleString()} to ${new Date(document.end).toLocaleString()}` : undefined}
    more={[...(unknown ? [{ label: 'Check again', run: () => void decisions.recover(id) }] : []), ...(view.editable && approvalId ? [{ label: 'Edit', run: () => openAll(approvalId) }] : [])]}
    instead={view.actions.includes('reject') ? words => act('reject', words) : undefined}
    note={note || (unknown ? 'This answer could not be confirmed yet.' : attempt?.state === 'refused' ? attempt.reason : view.reason)}>
    {document && <p className="brief-next-draft">{document.kind === 'email' ? document.body : [document.description, document.location, document.attendees.join(', ')].filter(Boolean).join('\n')}</p>}
  </Answer>;
}

function IdeaStep({ item, opportunities, tell, http }: NextStepsProps & { item: FinishedOpportunity }) {
  const id = item.proposal.proposalId, attempt = opportunities.snapshot().attempts.get(id), blocked = approvalBlock(item), [note, setNote] = useState('');
  const unknown = attempt?.state === 'unknown';
  const instead = async (words: string) => {
    setNote(''); await opportunities.act(id, 'dismiss');
    if (opportunities.snapshot().attempts.get(id)?.state !== 'receipt') return false;
    await tell(`I said no to the idea "${item.title}". Instead: ${words}`).catch(() => setNote(NOT_TOLD));
    return true;
  };
  return <Answer title={item.title} sub={item.goalTitle ?? undefined} busy={attempt?.state === 'sending' || !!attempt?.checking}
    yes={{ label: APPROVE_LABEL, run: () => void opportunities.act(id, 'approve'), disabled: !opportunities.canAct(id, 'approve') }}
    no={{ label: 'Dismiss', run: () => void opportunities.act(id, 'dismiss'), disabled: !opportunities.canAct(id, 'dismiss') }}
    more={unknown ? [{ label: 'Check again', run: () => void opportunities.recover(id) }] : []} instead={instead}
    note={note || (unknown ? 'This answer could not be confirmed yet.' : attempt?.state === 'refused' ? attempt.reason : blocked)}>
    {item.observation && <p>{item.observation}</p>}
    {item.schedule && <p className="brief-next-sub">{item.schedule}</p>}
    {item.proposal.workflow && <PreparedSteps flowId={item.proposal.workflow.flowId} transport={http} />}
  </Answer>;
}

function MessageStep({ item, markRead, tell }: NextStepsProps & { item: NotificationItem }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState('');
  const reply = async (words: string) => {
    setBusy(true); setNote('');
    try { await tell(`About the message "${item.title}": ${words}`); markRead(item.id); return true; }
    catch { setNote('Your reply was not sent. Try again.'); return false; } finally { setBusy(false); }
  };
  return <Answer title={item.title} sub={<time dateTime={new Date(item.timestamp).toISOString()}>{relativeTime(item.timestamp)}</time>} busy={busy} note={note}
    yes={{ label: 'Got it', run: () => markRead(item.id) }} instead={reply} ask="Or reply to Pillow">
    {item.text && <p className="brief-next-draft">{item.text}</p>}
  </Answer>;
}
