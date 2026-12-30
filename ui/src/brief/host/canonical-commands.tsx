import { confirmDialog } from '../../v2/ui/ConfirmDialog';
import { inputDialog } from './InputDialog';
import React, { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { AppWindow, Bell, ChevronDown, Globe, ListChecks, Mail, RotateCcw, ShieldCheck } from 'lucide-react';
import { NeedsYouContext, askedAt, isHeldNote, isInProgress, pendingByWorkflow, plainDecisionTitle, relativeTime, siblingNote, useOtherDecisions, workflowLabel } from './needs-you';
import type { QueuedDecision, DecisionAction } from '../../../../src/brief/decision-contracts';
import { isBriefCapabilityEnabled } from '../../../../src/brief/capabilities';
import type { MemoryDetailController } from '../memory/detail/controller';
import { BriefButton } from '../components/controls';
import { post, type HostTransport } from './http';
import type { BriefRoute } from '../contracts';
import '../decisions/decisions.css';
import './host.css';

const labels: Record<DecisionAction, string> = { accept_intent: 'Accept next step', reject_intent: 'Reject next step',
  approve_permission: 'Grant permission', reject_permission: 'Deny permission', execute_once: 'Execute once', close_without_running: 'Close without running', mark_done: 'Mark done', not_doing: 'Not doing this', inspect: 'Inspect' };
/**
 * A browser permission card's heading names what the call will do, from the
 * subject captured when the card was raised: the element a click lands on and
 * the page's origin when known. The generic kind of action is its subtitle.
 */
export function browserCardTitle(r: Pick<QueuedDecision, 'review'>): { heading: string; kind: string } | null {
  const review = r.review;
  // A desktop card (#1314) names the computer first: Pillow knows it, the window title is the app's.
  if (review?.toolName.startsWith('desktop_') && review.computer) {
    const verb: Record<string, string> = { desktop_launch_app: 'open an app', desktop_focus_window: 'bring a window to the front', desktop_click: 'act on an app control' };
    return verb[review.toolName] ? { heading: `On ${review.computer}: ${verb[review.toolName]}`, kind: 'Use an app on your computer' } : null;
  }
  if (!review?.toolName.startsWith('browser_')) return null;
  // The browser-reported origin goes FIRST: the element label is page text,
  // so nothing it says can sit where the origin is read.
  const on = (action: string) => review.origin ? `On ${review.origin}: ${action}` : action.charAt(0).toUpperCase() + action.slice(1);
  switch (review.toolName) {
    case 'browser_click': return { heading: on(`click ${review.element ?? 'an element'}`), kind: 'Interact with the browser' };
    case 'browser_scroll': return { heading: on('scroll the page'), kind: 'Scroll the browser page' };
    case 'browser_type': return { heading: on(`type into ${review.element ?? 'an element'}`), kind: 'Type in the browser' };
    case 'browser_hover': return { heading: on(`hover over ${review.element ?? 'an element'}`), kind: 'Interact with the browser' };
    case 'browser_press_key': return { heading: on('press a key'), kind: 'Press a key in the browser' };
    case 'browser_navigate': return { heading: review.origin ? `Open ${review.origin}` : 'Open a browser page', kind: 'Open a browser page' };
    case 'browser_snapshot': return { heading: on('read the page'), kind: 'Read the browser page' };
    case 'browser_screenshot': return { heading: on('view the page'), kind: 'View the browser' };
    default: return null;
  }
}

/** Only a card that can still be allowed asks for permission; an allowed, expired or unknown one shows its state. */
const asksPermission = (row: QueuedDecision) => row.kind === 'permission' && row.supportedActions.includes('approve_permission');
/** One plain word or two for where a request stands. An unlisted state keeps its own name, never a guess. */
const STATE_WORDS: Record<string, string> = { proposed: 'Suggested', pending: 'Waiting', deferred: 'Set aside', dispatching: 'Being carried out',
  running: 'In progress', failed: 'Failed', blocked: 'Blocked', expired: 'Expired', verified: 'Done', committed: 'Done', unknown: 'Result not known' };
function decisionState(row: QueuedDecision): { word: string; tone?: string } {
  if (row.supportedActions.includes('mark_done')) return { word: 'Accepted', tone: 'busy' };
  if (row.supportedActions.some(a => a !== 'inspect')) return { word: 'Needs your answer', tone: 'wait' };
  if (isInProgress(row)) return { word: 'In progress', tone: 'busy' };
  const word = STATE_WORDS[row.state] ?? row.state.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
  return { word, tone: word === 'Failed' || word === 'Blocked' ? 'bad' : word === 'Done' ? 'good' : undefined };
}
export function decisionIcon(row: QueuedDecision) {
  const tool = row.review?.toolName ?? '';
  if (tool.startsWith('browser_')) return Globe;
  if (tool.startsWith('desktop_')) return AppWindow;
  if (tool === 'workflow_notify') return Bell;
  if (/mail/i.test(tool)) return Mail;
  return row.kind === 'intent' ? ListChecks : row.kind === 'recovery' ? RotateCcw : ShieldCheck;
}
/** A reason that only says "approval required" tells the reader nothing the row does not. */
const addsReason = (row: QueuedDecision) => !!row.review?.reason && row.review.reason !== row.title && !/^(approval|permission) required\.?$/i.test(row.review.reason);
/** Everything a person should read before answering a request. The list and the card in the chat show the same. */
export function DecisionDetails({ item }: { item: QueuedDecision }) {
  const review = item.review, card = browserCardTitle(item);
  return (
      <div className="brief-decision-document">
        {card && card.kind !== card.heading && <p className="brief-decision-subtitle">{card.kind}</p>}
        {item.awarenessHeld && <p role="note">{item.awarenessHeld}</p>}
        {card && item.title !== card.heading && <p>{item.title}</p>}
        {isInProgress(item) ? <p>Approved. Waiting for the workflow to run it.</p>
          : !item.supportedActions.some(a => a !== 'inspect') && <p>There is nothing to answer here.</p>}
        {review && <dl className="brief-decision-options">
          {review.message !== undefined && <div><dt>Message</dt><dd className="brief-decision-text">{review.message}</dd></div>}
          {review.message !== undefined && <div><dt>Destination</dt><dd>{review.channels?.join(', ')}
            {review.fallback === 'desktop' && <><br />If no dashboard is open: desktop notification</>}</dd></div>}
          {review.origin && <div><dt>Website</dt><dd>{review.origin}</dd></div>}
          {review.element && <div><dt>Element</dt><dd>{review.element}</dd></div>}
          {(review.computer || review.target) && <div><dt>Computer</dt><dd>{review.computer || review.target}</dd></div>}
          {review.window && <div><dt>Window</dt><dd>{review.window}</dd></div>}
          {review.requestedAt != null && <div><dt>Run started</dt><dd><time dateTime={new Date(review.requestedAt).toISOString()}>{new Date(review.requestedAt).toLocaleString()}</time></dd></div>}
        </dl>}
        {review?.values && review.values.length > 0 && <><h3>Values</h3>
          <dl className="brief-decision-options">{review.values.map(v => <div key={v.name}>
            <dt>{v.name}{v.source === 'run_data' ? ' (from run data)' : v.source === 'agent' ? ' (chosen by the agent)' : ''}</dt>
            <dd className="brief-decision-text">{v.value}</dd></div>)}</dl></>}
        {review?.action && review.action.fields.length > 0 && <><h3>What will happen</h3>
          {/* Values are the run's text: each in its own field, a body framed as quoted text, so none can read as the card's own words. */}
          <dl className="brief-decision-options brief-decision-action">{review.action.fields.map((f, i) => <div key={`${f.label}-${i}`}>
            <dt>{f.label}{f.cut ? (f.text ? ' (beginning only)' : ' (shortened)') : ''}</dt>
            <dd className={f.text ? 'brief-decision-quoted' : undefined}>{f.value}</dd></div>)}</dl>
          {review.action.more > 0 && <p>{review.action.more} more {review.action.more === 1 ? 'field is' : 'fields are'} not shown.</p>}</>}
        {review?.toolName.startsWith('browser_') && <p>The browser uses a separate Pillow profile. If the site asks you to sign in, complete sign-in in that browser before starting a new run.</p>}
        {asksPermission(item) && <p>Allowing this request does not change your Authority settings or confirm that the workflow has completed.</p>}
        {addsReason(item) && <details className="brief-decision-more"><summary>Request details</summary><p>{review!.reason}</p></details>}
      </div>
  );
}
export const decisionTitle = (row: QueuedDecision) => browserCardTitle(row)?.heading ?? plainDecisionTitle(row);
/** Sends one answer. Throws when the outcome is not certain; an intent needs a reason, a permission takes none. */
export async function resolveDecision(http: HostTransport, row: QueuedDecision, action: Exclude<DecisionAction, 'inspect'>, reason?: string): Promise<string> {
  const result = await http.json(`/api/brief/decisions/${encodeURIComponent(row.decisionId)}/resolve`, post({ revision: row.revision, action, ...(reason ? { reason } : {}) }));
  if (result.decisionId !== row.decisionId || typeof result.state !== 'string' || typeof result.revision !== 'string') throw Error();
  return result.state;
}
/** Non-document F12 decisions retain their own action and result contract. */
/** What a link names that is not in the list: never another request's Grant/Deny. */
export const REQUEST_GONE = 'This request was already answered or no longer exists.';
/**
 * `selection` is the approval a link names. When it is not pending, nothing is selected and `REQUEST_GONE` shows,
 * unless `elsewhere` says the other decisions list is still loading or holds it.
 */
export function PendingDecisions({ http, read, enabled, changed, selection, elsewhere, navigate, onCount }: { onCount?(count: number | null): void; elsewhere?: boolean; selection?: string; navigate?(route: BriefRoute): void; http: HostTransport; read(): Promise<QueuedDecision[]>; enabled: boolean; changed(): void }) {
  // The workspace normally owns the reading so the sidebar and Today count the same rows; alone, this list reads for itself.
  const shared = useContext(NeedsYouContext), own = useOtherDecisions(read, enabled, !!shared);
  const source = shared ? { rows: shared.others, failed: shared.failed, reload: shared.reload, clear: shared.clear } : own;
  const rows = source.rows;
  const [message, setMessage] = useState(''), [pending, setPending] = useState(false);
  const [folded, setFolded] = useState<string | null>(null);
  const [selected, select] = useState<string | null>(null), [chosenFor, setChosenFor] = useState<string>();
  // A link names its request until the founder picks one on purpose.
  const named = selection && chosenFor !== selection ? 'approval:' + selection : null;
  // Once the route drops the id, a later link to the same request names it again.
  useEffect(() => { if (!selection) setChosenFor(undefined); else setFolded(null); }, [selection]);
  // null while loading or failed: an unknown permission list is not an empty one.
  // Held runs (a workflow's runs waiting behind its card limit) are a note, not decisions: never counted.
  useEffect(() => { onCount?.(enabled ? rows ? rows.filter(r => !isHeldNote(r)).length : null : 0); }, [rows, enabled, onCount]);
  useEffect(() => { if (source.failed) setMessage('Decision status is unavailable. Reconnect before acting.'); }, [source.failed]);
  const list = React.useRef<HTMLElement>(null), restoreFocus = React.useRef(false);
  useEffect(() => {
    if (restoreFocus.current && rows) {
      list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
      restoreFocus.current = false;
    }
  }, [rows]);
  const act = async (row: QueuedDecision, action: DecisionAction) => {
    if (pending || !enabled || action === 'inspect') return;
    setPending(true);
    try {
      const intent = action === 'accept_intent' || action === 'reject_intent' || action === 'mark_done' || action === 'not_doing';
      const reason = intent ? await inputDialog(action === 'mark_done' ? 'What shows this is done?' : action === 'not_doing' ? 'Why are you not doing this?' : 'Reason for this decision', '', http.signal) : null;
      if (intent && !reason?.trim()) return;
      if (action === 'execute_once' && !await confirmDialog(`Execute this action once: ${row.title}?`)) return;
      const state = await resolveDecision(http, row, action, reason ?? undefined);
      setMessage(action === 'mark_done' ? 'Marked done.' : action === 'not_doing' ? 'Dropped. You are not doing this step.' : `Decision updated: ${state.replaceAll('_', ' ')}.`); restoreFocus.current = true; release(); changed(); source.reload();
    } catch { setMessage('Outcome is unconfirmed. Recheck the saved decision before making another choice.'); source.clear(); }
    finally { setPending(false); }
  };
  if (!enabled) return null;
  // Approved items waiting to run are not asking anything of the user: they sit in their own group below.
  // Held runs are a note under the lists, never selectable.
  const held = rows?.filter(isHeldNote) ?? [], asks = rows?.filter(r => !isHeldNote(r)) ?? [];
  const asking = asks.filter(r => !isInProgress(r)), running = asks.filter(isInProgress);
  const row = named ? asks.find(r => r.decisionId === named) : asks.find(r => r.decisionId === selected)
    // With nothing chosen, the first request a person can answer (G-10), not a row that can only be inspected.
    ?? asking.find(r => r.supportedActions.some(a => a !== 'inspect')) ?? asking[0] ?? running[0];
  const gone = !!named && !!rows && !row && !elsewhere;
  const release = () => { if (selection) { setChosenFor(selection); navigate?.({ room: 'needs-you', selection: {} }); } };
  const choose = (id: string) => { setFolded(null); select(id); release(); };
  const title = decisionTitle;
  const actions = row?.supportedActions.filter(a => a !== 'inspect') ?? [];
  const primary = actions.find(a => ['approve_permission', 'accept_intent', 'execute_once', 'mark_done'].includes(a));
  const repeats = pendingByWorkflow(asking);
  const details = (item: QueuedDecision) => {
    return <article className="brief-decision-detail" aria-label={title(item)}>
      <DecisionDetails item={item} />
      {(actions.length > 0 || (item.run && navigate)) && <div className="brief-decision-actions">
        {[...(primary ? [primary] : []), ...actions.filter(a => a !== primary)].map(action => <button key={action} type="button" className="brief-act"
          data-kind={action === primary ? 'primary' : undefined} disabled={pending} onClick={() => void act(item, action)}>{labels[action]}</button>)}
        <span className="brief-decision-gap" />
        {item.run && navigate && <button type="button" className="brief-act" data-kind="plain" onClick={() => navigate({ room: 'workflow-runs', selection: { flowId: item.run!.flowId, versionId: item.run!.versionId, runId: item.run!.runId } })}>Open workflow</button>}
      </div>}
    </article>;
  };
  const line = (item: QueuedDecision) => {
    const at = askedAt(item), note = isInProgress(item) ? null : siblingNote(item.review?.workflowName ? repeats.get(item.review.workflowName) : undefined);
    const open = item.decisionId === row?.decisionId && item.decisionId !== folded, state = decisionState(item), Icon = decisionIcon(item);
    return <li key={item.decisionId}>
      <button className="brief-row brief-decision-choice" type="button" aria-pressed={open} aria-expanded={open} disabled={pending}
        onClick={() => open ? setFolded(item.decisionId) : choose(item.decisionId)}>
        <Icon aria-hidden="true" />
        <span className="brief-row-copy">
          <span className="brief-row-title">{title(item)}</span>
          <span className="brief-row-sub">{workflowLabel(item)}{at ? <> · <time dateTime={new Date(at).toISOString()}>{relativeTime(at)}</time></> : null}</span>
          {item.awarenessHeld && <span className="brief-row-sub brief-decision-hint">Held while screen awareness is off.</span>}
          {note && <span className="brief-row-sub">{note}</span>}
        </span>
        <span className="brief-state" data-tone={state.tone}>{state.word}</span>
        <ChevronDown className="brief-decision-chevron" aria-hidden="true" />
      </button>
      {open && details(item)}
    </li>;
  };
  return <section ref={list} className="brief-decision-inbox" aria-label="Other decisions">
    {gone && <p className="brief-decision-notice" role="status">{REQUEST_GONE}</p>}
    {!!asking.length && <div className="brief-group"><ul className="brief-list" aria-label="Requests to review">{asking.map(line)}</ul></div>}
    {!!running.length && <div className="brief-group"><h2 className="brief-group-label">In progress</h2>
      <ul className="brief-list" aria-label="In progress">{running.map(line)}</ul></div>}
    {held.map(item => <p key={item.decisionId} className="brief-page-note">{item.title}</p>)}
    {message && <p className="brief-decision-notice" role="status">{message}</p>}
    {rows === null && <button type="button" className="brief-act" disabled={pending} onClick={source.reload}>Recheck decisions</button>}
  </section>;
}
/** F19 deletes only after a fresh scoped revision and explicit local confirmation. */
export function ForgetMemory({ detail, http, capabilities, storage, scopeId, changed }: { detail: MemoryDetailController; http: HostTransport;
  capabilities: unknown; storage: Pick<Storage, 'setItem'>; scopeId: string; changed(): void }) {
  const state = useSyncExternalStore(detail.subscribe, detail.snapshot, detail.snapshot), [pending, setPending] = useState(false), [message, setMessage] = useState('');
  const item = state.read.state === 'ready' ? state.read.data.item : null;
  useEffect(() => setMessage(''), [state.factId]);
  const forget = async () => {
    if (!item || pending || !detail.canLeave()) return;
    setPending(true);
    try {
      const path = `/api/brief/memory/${encodeURIComponent(item.factId)}`;
      const source = await http.json(path + '/forget'), current = await http.json(path);
      if (source.state !== 'ready' || source.factId !== item.factId || current.state !== 'ready' || current.data.revision !== item.revision) throw Error();
      if (!await confirmDialog(`Forget this memory: “${item.sentence}”?\n\nThis removes the selected fact, every earlier version it replaced, and their evidence from future recall. Original messages, source documents, other facts and backups remain.`)) return;
      const command = { requestId: crypto.randomUUID(), expectedRevision: source.revision, confirmed: true };
      storage.setItem(`brief:forget:v1:${scopeId}:${item.factId}`, JSON.stringify(command));
      const result = await http.json(path + '/forget', post(command));
      if (result.state !== 'forgotten' || result.receipt?.factId !== item.factId || result.receipt.requestId !== command.requestId || result.receipt.revision !== source.revision) throw Error();
      setMessage('Memory forgotten. Original messages and source documents remain.'); changed(); await detail.reload();
    } catch { setMessage('Could not confirm forgetting. Reload the fact to check its current state.'); }
    finally { setPending(false); }
  };
  return <div className="brief-memory-forget">{item?.permissions.canForget && isBriefCapabilityEnabled(capabilities, 'memoryForget') && !state.panel && <BriefButton className="brief-act" data-kind="danger" disabled={pending} onClick={() => void forget()}>Forget this memory</BriefButton>}{message && <p role="status">{message}</p>}</div>;
}
