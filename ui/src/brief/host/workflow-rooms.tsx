import type { Flow } from '../../v2/rooms/workflows/useWorkflowsData';
import React, { useEffect, useRef, useState } from 'react';
import type { BriefRoomRegistry, BriefShellPort } from '../contracts';
import { BRIEF_ROOMS } from '../rooms/registry';
import { PageState } from '../components/PageState';
import { WorkflowsHome } from '../workflows/WorkflowsHome';
import { readWorkflowPages } from '../workflows/manage-list/pages';
import { useOptionalBriefConversation } from '../chat/provider';
import { BY_HAND } from '../shell/navigation/BackForward';
import { PILLOW } from '../shell/navigation/model';
import { WorkflowCanvasRoom } from '../workflows/canvas/WorkflowCanvasRoom';
import { WorkflowManagementController } from '../workflows/manage-list/controller';
import { WorkflowManagementRoom } from '../workflows/manage-list/WorkflowManagementRoom';
import { WorkflowRunsController } from '../workflows/runs/controller';
import { WorkflowRunsRoom } from '../workflows/runs/WorkflowRunsRoom';
import { briefRunsPort } from '../workflows/runs/read';
import type { ManualRunRequest, ManualRunResult } from '../workflows/runs/model';
import { WorkflowContextController } from '../workflows/context/controller';
import { WorkflowContextRoom } from '../workflows/context/WorkflowContextRoom';
import { WorkflowViewHeader } from '../workflows/runs/WorkflowViewHeader';
import type { InspectionSelection } from '../../../../src/brief/workflow-context-contracts';
import { isBriefCapabilityEnabled } from '../../../../src/brief/capabilities';
import type { HostTransport } from './http';
import { post, RequestError } from './http';
import { manualTriggerFields, needsManualRunInput } from '../../v2/rooms/workflows/trigger-kinds';

/** The workflow and its version were read, but no run has the selected id. */
class RunNotFound extends Error {}

export interface WorkflowHost {
  scopeId: string; transport: HostTransport; capabilities(): unknown;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  dirty(key: string, value: boolean): void;
  /** Collect explicit manual input; null means the user cancelled before dispatch. */
  runInput(fields?: string[]): Promise<Record<string, unknown> | null>;
  /** Ask a yes or no question before an action; false means the person said no. */
  confirm?(message: string): Promise<boolean>;
}
/** Controllers belong to the authenticated host, never to room renders. */
export function createWorkflowRooms(host: WorkflowHost) {
  const { scopeId, transport } = host;
  const management = new WorkflowManagementController(scopeId, 'live', {
    read: async signal => {
      const v = await readWorkflowPages(path => transport.json(path, { signal }));
      if (!['ready', 'empty'].includes(v.state ?? '') || v.data?.scopeId !== scopeId) throw new Error('Workflow list unavailable');
      return { status: 'ready', data: v.data };
    },
    change: command => transport.json('/api/brief/workflows/commands', post(command)),
    reconcile: command => transport.json(`/api/brief/workflows/requests/${encodeURIComponent(command.requestId)}`),
  });
  const selections = new Map<string, { runs: WorkflowRunsController; context: WorkflowContextController }>();
  // On/off is the workflow's state, not this version's identity: it is not part of
  // the key, so one controller (and its request journal) serves the version either way.
  /** `superseded`: a locked version that is no longer the published one. Its runs and
   * context stay readable and a pending request can still be checked, but no new run
   * starts on it from here: a run opened from history must not re-run old steps. */
  function controllers(flowId: string, versionId: string, editable: boolean, needsInput: boolean = true, inputFields: string[] = [], superseded: boolean = false) {
    const key = JSON.stringify([flowId, versionId, editable, superseded]); let value = selections.get(key);
    if (value) return value;
    const base = `/api/brief/workflows/${encodeURIComponent(flowId)}`;
    const scope = { scopeId, flowId, versionId };
    const journal = `brief:manual-run:pending:v1:${scopeId}:${flowId}:${versionId}`;
    let pending: ManualRunRequest | undefined;
    try { const stored = JSON.parse(host.storage.getItem(journal) ?? 'null');
      if (stored?.scopeId === scopeId && stored.flowId === flowId && stored.versionId === versionId && typeof stored.requestId === 'string') pending = stored;
    } catch { /* Invalid local state cannot supply an execution identity. */ }
    // Clear only this request's own entry; another window may have journaled a newer one.
    const clear = (requestId: string) => { try {
      if (JSON.parse(host.storage.getItem(journal) ?? 'null')?.requestId === requestId) host.storage.setItem(journal, 'null');
    } catch { /* The lock stays until a check answers. */ } };
    // F-21's keyset reader owns run history (#1100); this host adds only the explicit
    // Run start and a reload-safe journal of an unconfirmed request.
    const read = briefRunsPort(scope, transport.request);
    const runs = new WorkflowRunsController(scope, {
      list: read.list, detail: read.detail,
      ...(!editable ? { ...(!superseded ? { start: async (request: ManualRunRequest): Promise<ManualRunResult> => {
        // A turned-off workflow can still be run by hand, but only on purpose. Read
        // its state now: it may have been turned off in another window since this
        // room loaded. Without an answer nothing is sent.
        const off = await transport.json(`/api/workflows/${encodeURIComponent(flowId)}`).then(
          (detail: { flow?: { id?: unknown; status?: unknown } } | null) =>
            detail?.flow?.id === flowId && typeof detail.flow.status === 'string' ? detail.flow.status !== 'ENABLED' : null,
          () => null);
        if (off === null) return { status: 'rejected', requestId: request.requestId, message: 'No run started: could not check whether this workflow is on. Try again.' };
        runs.setWorkflowOff(off);
        if (off && !(await host.confirm?.('This workflow is turned off.\nRun it once anyway? It will stay off afterwards.')))
          return { status: 'not_submitted', requestId: request.requestId };
        const payload = needsInput ? await host.runInput(inputFields) : {};
        if (payload === null || transport.signal.aborted || !isBriefCapabilityEnabled(host.capabilities(), 'workflowContext')) return { status: 'not_submitted', requestId: request.requestId };
        // Persist the identity before dispatch, or do not dispatch at all. One
        // outstanding request per version: never overwrite another window's.
        try {
          if (typeof JSON.parse(host.storage.getItem(journal) ?? 'null')?.requestId === 'string')
            return { status: 'rejected', requestId: request.requestId, message: 'No run started: another window has a run request waiting. Reload to check it first.' };
        } catch { /* An unreadable slot holds no request identity. */ }
        try { host.storage.setItem(journal, JSON.stringify(request)); }
        catch { return { status: 'rejected', requestId: request.requestId, message: 'No run started: this device could not record the request. Try again.' }; }
        const response = await transport.request(`/api/workflows/${encodeURIComponent(flowId)}/run`, post({ brief: { scopeId, versionId, requestId: request.requestId }, payload }));
        if (response.ok) return await response.json();
        // null when the body cannot be read: fail closed, it might have said request_conflict.
        const code = await response.json().then((body: { code?: unknown } | null) => body?.code, () => null);
        // request_conflict means a run was already accepted under this ID: never "no run".
        if ([400, 403, 404, 409, 422].includes(response.status) && code !== 'request_conflict' && code !== null)
          return { status: 'rejected', requestId: request.requestId, message: 'No run started. Review workflow readiness and Authority, then try again.' };
        // Anything else is uncertain: the controller locks Run until an explicit check.
        return { status: 'uncertain', requestId: request.requestId };
      } } : {}), reconcile: read.reconcile } : {}),
    }, editable ? undefined : pending);
    // The journal is cleared only when this controller settles its own request: a
    // validated acceptance, a definite refusal, or a check that found no record.
    // Ordinary emits never clear it, so another window's pending journal survives.
    let held = runs.getSnapshot();
    runs.subscribe(() => {
      const state = runs.getSnapshot(), was = held; held = state;
      if (was.request && ['pending', 'uncertain', 'checking'].includes(was.submission)
        && (state.submission === 'accepted' || (state.submission === 'idle' && state.request === null))) clear(was.request.requestId);
    });
    const context = new WorkflowContextController(scope, { read: async (_scope, query, signal) => {
      const params = new URLSearchParams({ versionId });
      if (query.basis === 'recorded') params.set('runId', query.runId);
      const v = await transport.json(base + '/inspection?' + params, { signal });
      if (v.status !== 'ready' || v.data?.scopeId !== scopeId) throw new Error('Context unavailable');
      return { status: 'ready', data: v.data.context };
    } });
    value = { runs, context }; selections.set(key, value); return value;
  }
  function Home({ shell }: { shell: BriefShellPort }) {
    const talk = useOptionalBriefConversation();
    return <WorkflowsHome shell={shell} workflows={{ source: 'live', scopeId, capabilities: host.capabilities(), controller: management }}
      pillow={{ scopeId, connected: talk?.status.mode === 'scoped' && talk.status.connected, ask: text => talk ? talk.client.ask(PILLOW, text) : Promise.reject(new Error('No chat')) }} />;
  }
  function Management({ shell }: { shell: BriefShellPort }) {
    return <WorkflowManagementRoom shell={shell} binding={{ source: 'live', scopeId, capabilities: host.capabilities(), controller: management }} />;
  }
  function Selected({ shell }: { shell: BriefShellPort }) {
    const { flowId, versionId, runId } = shell.route.selection;
    const [selection, setSelection] = useState<{ flowId: string; versionId: string; title: string; flow: Flow; editable: boolean; needsInput: boolean; inputFields: string[]; updated: number; supersededBy: string | null; inspection: InspectionSelection } | null>(null);
    const quietly = useRef(false), unsaved = useRef(false);
    const [error, setError] = useState<false | 'unavailable' | 'run-missing'>(false), [revision, retry] = useState(0);
    // A draft that was found but could not be opened (a broken graph): the one thing that can be done with it is discard it.
    const [brokenDraft, setBrokenDraft] = useState<string | null>(null);
    const [discarding, setDiscarding] = useState<'idle' | 'asking' | 'working' | 'failed'>('idle');
    useEffect(() => {
      const abort = new AbortController();
      // A change made by chat is read again behind what is on screen; everything else starts from a clean page.
      if (!quietly.current) setSelection(null);
      quietly.current = false; setError(false); setBrokenDraft(null); setDiscarding('idle');
      let draftSeen: string | null = null;
      void (async () => {
        if (!flowId) throw new Error('Select a workflow');
        const detail = await transport.json(`/api/workflows/${encodeURIComponent(flowId)}`, { signal: abort.signal });
        if (detail.flow?.id !== flowId) throw new Error('Workflow changed');
        const version = versionId ? await transport.json(`/api/workflows/${encodeURIComponent(flowId)}/versions/${encodeURIComponent(versionId)}`, { signal: abort.signal })
          : detail.latestDraft ?? detail.published;
        if (version?.state === 'DRAFT' && version.flowId === flowId && typeof version.id === 'string') draftSeen = version.id;
        if (!version || version.flowId !== flowId || !['DRAFT', 'LOCKED'].includes(version.state)) throw new Error('Version unavailable');
        if (shell.route.room === 'workflow-draft' && version.state !== 'DRAFT') throw new Error('Draft changed');
        const params = new URLSearchParams({ versionId: version.id }); if (runId) params.set('runId', runId);
        // The workflow and version were just read, so a 404 here is the run that is missing.
        const value = await transport.json(`/api/brief/workflows/${encodeURIComponent(flowId)}/inspection?${params}`, { signal: abort.signal })
          .catch((e: unknown) => { throw runId && e instanceof RequestError && e.status === 404 ? new RunNotFound() : e; });
        if (value.status !== 'ready' || value.data?.scopeId !== scopeId || value.data.flowId !== flowId || value.data.versionId !== version.id) throw new Error('Inspection unavailable');
        if (abort.signal.aborted) return;
        // A run opened from history carries the version it ran on (#1398); once another
        // version is published that one is shown read only, never run or copied into a draft.
        const published = typeof detail.published?.id === 'string' ? detail.published.id as string : null;
        const supersededBy = version.state === 'LOCKED' && published && published !== version.id ? published : null;
        const editable = version.state === 'DRAFT', needsInput = needsManualRunInput(version.trigger), inputFields = manualTriggerFields(version.trigger);
        controllers(flowId, version.id, editable, needsInput, inputFields, !!supersededBy).runs.setWorkflowOff(typeof detail.flow?.status === 'string' && detail.flow.status !== 'ENABLED');
        setSelection({ flowId, versionId: version.id, title: version.displayName, updated: Number(version.updated) || 0, flow: detail.flow, editable, needsInput, inputFields, supersededBy, inspection: value.data });
      })().catch((e: unknown) => { if (!abort.signal.aborted) { setError(e instanceof RunNotFound ? 'run-missing' : 'unavailable'); setBrokenDraft(e instanceof RunNotFound ? null : draftSeen); } });
      return () => abort.abort();
    }, [flowId, versionId, runId, shell.route.room, revision]);
    // Part of the address, so going back leads from the editor to the steps.
    const byHand = shell.route.selection.open === BY_HAND, hand = byHand ? { open: BY_HAND } : {};
    const edit = (on: boolean) => { const { open: _open, ...rest } = shell.route.selection; shell.navigate({ room: shell.route.room, selection: on ? { ...rest, open: BY_HAND } : rest }); };
    // The chat beside this page changes the workflow. When Pillow has finished a turn, show what it is now.
    const talk = useOptionalBriefConversation(), chat = talk?.current?.conversation.agentId === flowId ? talk?.current : null;
    const finished = chat ? Object.values(chat.turns).filter(turn => turn.state !== 'queued' && turn.state !== 'running').length : 0;
    const latest = useRef({ selection, finished }); latest.current.selection = selection;
    useEffect(() => {
      const before = latest.current.finished, open = latest.current.selection; latest.current.finished = finished;
      if (finished <= before || !open || open.flowId !== flowId || open.supersededBy) return;
      if (shell.route.room === 'workflow-runs' || shell.route.room === 'workflow-context') { for (const [id, value] of selections) if (JSON.parse(id)[0] === flowId) void value.runs.refresh(); return; }
      const abort = new AbortController();
      void transport.json(`/api/workflows/${encodeURIComponent(flowId)}`, { signal: abort.signal }).then(detail => {
        const now = detail?.latestDraft ?? detail?.published;
        // Edits made by hand and not saved yet stay as they are; saving them says that the workflow changed.
        if (abort.signal.aborted || !now?.id || unsaved.current) return;
        if (now.id !== open.versionId) shell.navigate({ room: now.state === 'DRAFT' ? 'workflow-draft' : 'workflow', selection: { flowId, versionId: now.id, ...hand } });
        else if (Number(now.updated) !== open.updated || detail.flow?.status !== open.flow.status) { quietly.current = true; retry(value => value + 1); }
      }).catch(() => { /* The page keeps what it shows; opening it again reads it. */ });
      return () => abort.abort();
    }, [finished, flowId]);
    const discard = async () => {
      if (!flowId || !brokenDraft) return;
      setDiscarding('working');
      try {
        await transport.json(`/api/workflows/${encodeURIComponent(flowId)}/versions/${encodeURIComponent(brokenDraft)}/discard`, post({}));
        shell.navigate({ room: 'workflows', selection: {} });
      } catch { setDiscarding('failed'); }
    };
    if (!selection) return <section className="brief-page"><PageState kind={error ? 'error' : 'loading'}
      title={error === 'run-missing' ? 'This run was not found.' : error ? 'This workflow version is unavailable. Your selected IDs are retained.' : 'Loading workflow…'}
      action={<>
        {error && <button type="button" className="brief-act" onClick={() => retry(v => v + 1)}>Check again</button>}
        {error && brokenDraft && discarding !== 'asking' && <button type="button" className="brief-act" onClick={() => setDiscarding('asking')} disabled={discarding === 'working'}>Discard this draft</button>}
        {discarding === 'asking' && <><button type="button" className="brief-act" data-kind="danger" onClick={() => void discard()}>Yes, discard it</button><button type="button" className="brief-act" onClick={() => setDiscarding('idle')}>Keep it</button></>}
      </>}>
      {error && brokenDraft && discarding === 'idle' ? 'If this draft cannot be opened, you can throw it away. Anything published stays as it is.' : null}
      {discarding === 'failed' ? "The draft could not be discarded. It may be what a turned-on workflow runs, have runs recorded, or be the workflow's only version, which is removed with the workflow from All workflows. Turn the workflow off or try again." : null}
      {discarding === 'asking' ? 'Discard this draft for good? Its steps cannot be brought back.' : null}
    </PageState></section>;
    const { runs, context } = controllers(selection.flowId, selection.versionId, selection.editable, selection.needsInput, selection.inputFields, !!selection.supersededBy);
    const binding = { source: 'live' as const, scopeId, flowId: selection.flowId, versionId: selection.versionId, title: selection.title, capabilities: host.capabilities(),
      ...(selection.supersededBy ? { supersededBy: selection.supersededBy } : {}) };
    if (shell.route.room === 'workflow-runs') return <WorkflowRunsRoom shell={shell} binding={{ ...binding, controller: runs }} />;
    if (shell.route.room === 'workflow-context') return <WorkflowContextRoom shell={shell} binding={{ ...binding, controller: context, runs,
      openSource: source => {
        const room = source.kind === 'goal' ? 'goals' : source.kind === 'fact' ? 'memory-detail' : source.kind === 'workflow' ? 'workflow' : source.kind === 'rule' ? 'authority' : 'connected-workspace';
        shell.navigate({ room, selection: source.kind === 'goal' ? { goalId: source.id } : source.kind === 'fact' ? { factId: source.id } : source.kind === 'workflow' ? { flowId: source.id } : {} });
      } }} />;
    return <WorkflowCanvasRoom shell={shell} binding={{ ...binding, request: transport.request,
      readOnly: !selection.editable, revision: selection.updated, byHand: { on: byHand, set: edit },
      permissions: selection.flow,
      permissionsChanged: async () => {
        const detail = await transport.json(`/api/workflows/${encodeURIComponent(selection.flowId)}`);
        if (detail.flow?.id !== selection.flowId) throw Error('Workflow changed');
        setSelection(current => current?.flowId === selection.flowId && current.versionId === selection.versionId
          ? { ...current, flow: detail.flow } : current);
      },
      ...(selection.supersededBy ? {} : !selection.editable ? { run: async () => {
        await runs.start(); const state = runs.getSnapshot();
        if (state.submission === 'accepted' && state.selectedId) shell.navigate({ room: 'workflow-runs', selection: { flowId: selection.flowId, versionId: selection.versionId, runId: state.selectedId } });
        return { ok: state.submission === 'accepted', message: state.message };
      }, edit: async () => {
        const base = `/api/workflows/${encodeURIComponent(selection.flowId)}`;
        const detail = await transport.json(base);
        const version = detail.latestDraft ?? await (async () => {
          const current = await transport.json(`${base}/versions/${encodeURIComponent(selection.versionId)}`);
          return transport.json(base + '/versions', post({ displayName: current.displayName, trigger: current.trigger, ...(current.uiMeta ? { uiMeta: current.uiMeta } : {}) }));
        })();
        if (!version?.id || version.flowId !== selection.flowId || version.state !== 'DRAFT') throw Error('Draft unavailable');
        shell.navigate({ room: 'workflow-draft', selection: { flowId: selection.flowId, versionId: version.id, open: BY_HAND } });
      } } : { publish: async () => {
        const { version } = await transport.json(`/api/workflows/${encodeURIComponent(selection.flowId)}/publish`, post({ versionId: selection.versionId }));
        if (!version || version.id !== selection.versionId || version.state !== 'LOCKED') throw Error('Publication unconfirmed');
        // The selected IDs may not change when publishing from All workflows.
        // Re-read the locked version before offering Run or further editing.
        retry(value => value + 1);
        shell.navigate({ room: 'workflow', selection: { flowId: selection.flowId, versionId: selection.versionId } });
      } }),
      onDirtyChange: dirty => { unsaved.current = dirty; host.dirty(`workflow:${selection.flowId}:${selection.versionId}`, dirty); } }} />;
  }
  const rooms: BriefRoomRegistry = {
    workflows: { ...BRIEF_ROOMS.workflows, Body: Home }, 'all-workflows': { ...BRIEF_ROOMS['all-workflows'], Body: Management },
    ...Object.fromEntries(['workflow', 'workflow-preview', 'workflow-draft', 'workflow-runs', 'workflow-context'].map(id => [id, { ...BRIEF_ROOMS[id as keyof typeof BRIEF_ROOMS], Body: Selected }])),
  };
  return { rooms, management, controllers, refresh() { void management.refresh(); for (const value of selections.values()) void value.runs.refresh(); },
    retire() { management.retire(); for (const value of selections.values()) { value.runs.retire(); value.context.retire(); } selections.clear(); } };
}
