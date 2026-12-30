import React, { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, CircleStop, Clock3, Workflow, X } from 'lucide-react';
import { isBriefCapabilityEnabled } from '../../../../src/brief/capabilities';
import { BriefSwitch } from '../components/controls';
import type { FlowStepNode } from '../../v2/rooms/workflows/useWorkflowEditor';
import { STEP_ICONS } from '../../v2/rooms/workflows/WorkspaceStep';
import { describeStepCard } from '../../v2/rooms/workflows/workspace-card';
import type { WorkflowManagementController } from '../workflows/manage-list/controller';
import type { HostTransport } from './http';
import './workflow-card.css';

type Read = Pick<HostTransport, 'json'>;
interface Version { id?: string; displayName: string; trigger: FlowStepNode }
interface Detail { flow: { status?: string } | null; latestDraft?: Version | null; published?: Version | null }
const versionOf = (detail: Detail | null) => detail?.latestDraft ?? detail?.published ?? null;
/** The steps on the main line, the trigger first. What a branch holds is read on the workflow's own page. */
export function outline(trigger: FlowStepNode) {
  const steps: { key: string; icon: keyof typeof STEP_ICONS; text: string }[] = [];
  for (let step: FlowStepNode | undefined = trigger; step; step = step.nextAction) {
    const card = describeStepCard(step, []);
    steps.push({ key: step.name, icon: card.icon, text: card.kind === 'Trigger' && card.text ? card.text : card.title });
  }
  return steps;
}
const SHOWN = 5;
/** What a workflow does, one step under the other. A long one shows its beginning and says how much follows. */
export function WorkflowOutline({ trigger }: { trigger: FlowStepNode }) {
  const steps = useMemo(() => outline(trigger), [trigger]), shown = steps.length > SHOWN ? steps.slice(0, SHOWN - 1) : steps, rest = steps.length - shown.length;
  if (steps.length < 2) return null;
  return <ol className="brief-outline" aria-label="Steps">
    {shown.map(step => { const Icon = STEP_ICONS[step.icon]; return <li key={step.key}><span aria-hidden="true"><Icon size={16} strokeWidth={1.65} /></span>{step.text}</li>; })}
    {rest > 0 && <li className="brief-outline-rest"><span aria-hidden="true" />{rest} more {rest === 1 ? 'step' : 'steps'}</li>}
  </ol>;
}
function useDetail(flowId: string, transport: Read, stamp: unknown) {
  const [detail, setDetail] = useState<Detail | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void transport.json(`/api/workflows/${encodeURIComponent(flowId)}`, { signal: abort.signal }).then(value => { if (!abort.signal.aborted) setDetail(value as Detail); })
      .catch(() => { /* Deleted since, or offline: the reply above still says what happened. */ });
    return () => abort.abort();
  }, [flowId, transport, stamp]);
  return detail;
}
/** The steps of a workflow that was prepared but not accepted yet. Nothing shows while they cannot be read. */
export function PreparedSteps({ flowId, transport }: { flowId: string; transport: Read }) {
  const version = versionOf(useDetail(flowId, transport, ''));
  return version ? <WorkflowOutline trigger={version.trigger} /> : null;
}

const nothing = () => () => {};
/**
 * A workflow Pillow made or changed, under the reply that did it: what it does, whether it is on, and the way to it.
 * Only the last reply about a workflow shows it whole. An earlier one keeps its name, because its steps may have changed since.
 */
export function WorkflowCard({ flowId, transport, open, changed = false, whole = true, management, capabilities }: {
  flowId: string; transport: Read; open: () => void; changed?: boolean; whole?: boolean;
  management?: WorkflowManagementController; capabilities?: unknown;
}) {
  const list = useSyncExternalStore(management?.subscribe ?? nothing, () => management?.getSnapshot() ?? null, () => null);
  const row = list?.rows.find(item => item.item.flowId === flowId), [again, setAgain] = useState(0), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  const detail = useDetail(flowId, transport, `${row?.item.revision}:${row?.item.activation}:${again}`), version = versionOf(detail);
  const can = !!management && isBriefCapabilityEnabled(capabilities, 'workflowRemoval');
  useEffect(() => { if (whole && can) { management!.setAccess(true); void management!.load(); } }, [management, can, whole]);
  // The list was read before this workflow existed.
  const missing = whole && can && list?.read.status !== 'loading' && !!version && !row;
  useEffect(() => { if (missing) void management!.refresh(); }, [missing, management]);
  if (!detail || !version) return null;
  const on = detail.flow?.status === 'ENABLED', blocked = !on && row?.item.readiness.state === 'blocked', steps = outline(version.trigger).length - 1;
  const state = on ? 'On' : 'Not on yet';
  const head = <><span className="brief-object-tile" aria-hidden="true"><Workflow size={18} strokeWidth={1.65} /></span>
    <span className="brief-object-text"><strong>{version.displayName}</strong>
      <span>{whole ? [changed ? 'Changed workflow' : 'Workflow', steps > 0 && `${steps} ${steps === 1 ? 'step' : 'steps'}`].filter(Boolean).join(' · ') : `Workflow · ${state}`}</span></span></>;
  if (!whole) return <button type="button" className="brief-object" onClick={open}>{head}<ChevronRight size={16} strokeWidth={1.65} aria-hidden="true" /></button>;
  const turn = async (next: boolean) => {
    setBusy(true); setNote('');
    try {
      // A draft goes live by being published, the same as "Turn on" on its own page. After that the switch only turns it on and off.
      if (next && detail.latestDraft?.id) await transport.json(`/api/workflows/${encodeURIComponent(flowId)}/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versionId: detail.latestDraft.id }) });
      else await management!.activate(flowId, next);
      await management!.refresh();
    } catch { setNote('It could not be turned on. Open it to see what is missing.'); }
    setBusy(false); setAgain(value => value + 1);
  };
  const said = note || (row?.phase === 'uncertain' || row?.phase === 'idle' ? row.message : '') || (blocked ? row!.item.readiness.reason : '');
  return <section className="brief-object-card" aria-label={`Workflow: ${version.displayName}`}>
    <button type="button" className="brief-object" onClick={open}>{head}<ArrowUpRight size={16} strokeWidth={1.65} aria-hidden="true" /></button>
    <WorkflowOutline trigger={version.trigger} />
    <footer>{blocked ? <><p><i className="brief-object-waits" aria-hidden="true" />{said || 'Needs setup'}</p><button type="button" className="brief-act" data-kind="primary" onClick={open}>Finish setup</button></>
      : <><p role="status">{said || (on ? 'On' : state)}</p>{can && row && <BriefSwitch label={`Turn on ${version.displayName}`} checked={on} disabled={busy || row.phase !== 'idle'} onCheckedChange={next => void turn(next)} />}</>}</footer>
  </section>;
}

interface Run { id: string; flowId: string; status: string; startTime: number | null; finishTime: number | null; failure?: { headline?: string } | null }
const GOING = new Set(['QUEUED', 'RUNNING', 'PAUSED']);
const ended = (run: Pick<Run, 'status'>) => GOING.has(run.status) ? 'going' : run.status === 'SUCCEEDED' ? 'done' : run.status === 'STOPPED' ? 'stopped' : 'failed';
const WORDS = { going: 'Running', done: 'Finished', stopped: 'Stopped', failed: 'Failed' } as const;
const ICONS = { going: Clock3, done: Check, stopped: CircleStop, failed: X } as const;
export function runTook(run: Pick<Run, 'startTime' | 'finishTime'>): string {
  if (run.startTime === null || run.finishTime === null || run.finishTime < run.startTime) return '';
  const seconds = Math.max(1, Math.round((run.finishTime - run.startTime) / 1000));
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}
/** One run a reply started: how it went, how long it took, and how the ones before it went. */
export function RunCard({ runId, transport, open }: { runId: string; transport: Read; open: (flowId: string, runId: string) => void }) {
  const [shown, setShown] = useState<{ run: Run; name: string; last: Run[] } | null>(null), [look, setLook] = useState(0);
  useEffect(() => {
    const abort = new AbortController(), signal = abort.signal; let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const run = await transport.json(`/api/workflow-runs/${encodeURIComponent(runId)}`, { signal }) as Run, flow = encodeURIComponent(run.flowId);
      const [detail, runs] = await Promise.all([transport.json(`/api/workflows/${flow}`, { signal }) as Promise<Detail>, transport.json(`/api/workflows/${flow}/runs?limit=6`, { signal }) as Promise<{ items: Run[] }>]);
      const version = versionOf(detail); if (signal.aborted || !version) return;
      setShown({ run, name: version.displayName, last: [...runs.items].reverse() });
      // It is watched for as long as a person is likely to watch it. After that its own page has the result.
      if (GOING.has(run.status) && look < 60) timer = setTimeout(() => setLook(look + 1), look < 10 ? 1500 : 5000);
    })().catch(() => { /* Removed since, or offline: the reply still says it was started. */ });
    return () => { abort.abort(); clearTimeout(timer); };
  }, [runId, transport, look]);
  if (!shown) return null;
  const { run, name, last } = shown, state = ended(run), Icon = ICONS[state], at = run.startTime ? new Date(run.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const line: ReactNode = state === 'failed' && run.failure?.headline ? run.failure.headline : [`${WORDS[state]}${at && ` ${at}`}`, runTook(run)].filter(Boolean).join(' · ');
  return <button type="button" className="brief-object" data-run={state} onClick={() => open(run.flowId, run.id)}>
    <span className="brief-object-tile" aria-hidden="true"><Icon size={18} strokeWidth={1.65} /></span>
    <span className="brief-object-text"><strong>{name}</strong><span role="status">{line}</span></span>
    {last.length > 1 && <span className="brief-run-dots" role="img" aria-label={`Last ${last.length} runs: ${last.map(item => WORDS[ended(item)].toLowerCase()).join(', ')}`}>{last.map(item => <i key={item.id} data-run={ended(item)} />)}</span>}
    <ChevronRight size={16} strokeWidth={1.65} aria-hidden="true" />
  </button>;
}
