import { useHumanInputCount } from './HumanInputs';
import { NeedsYouContext, isHeldNote } from './needs-you';
import React, { useContext, useState } from 'react';
import { StoredNoticesContext } from '../navigation/StoredNoticesContext';
import { isBriefCapabilityEnabled } from '../../../../src/brief/capabilities';
import { PendingDecisions, ForgetMemory } from './canonical-commands';
import type { BriefRoomRegistry, BriefShellPort, BriefReadState } from '../contracts';
import { BRIEF_ROOMS } from '../rooms/registry';
import { GoalsController } from '../goals/controller';
import { GoalsRoom } from '../goals/GoalsRoom';
import type { GoalPath } from '../goals/model';
import { DecisionsController } from '../decisions/controller';
import { DecisionsRoom } from '../decisions/DecisionsRoom';
import type { DecisionView } from '../decisions/model';
import { OpportunitiesController } from '../opportunities/controller';
import { OpportunitiesRoom } from '../opportunities/OpportunitiesRoom';
import type { FinishedOpportunity } from '../opportunities/model';
import { MemoryController } from '../memory/stream/controller';
import { MemoryDetailController } from '../memory/detail/controller';
import { MemoryExperience } from '../memory/detail/MemoryExperience';
import { recentRunsSource } from '../today/activity/read';
import { GettingStartedJourney } from '../today/getting-started/GettingStarted';
import { useBriefProjection } from '../reconciliation/react';
import type { BriefReconciliationClient } from '../reconciliation/client';
import { ReadFailure, type Snapshot, type Source } from '../reconciliation/resource';
import { outcomesSource } from '../reconciliation/sources';
import { createDomainPorts } from './domain-ports';
import type { HostTransport } from './http';
import { AWARENESS_OFF_TEXT } from './http';

// A background refresh of a previously empty queue does not replace the setup hero.
// Failed reads still use the explicit unavailable state, and real cached decisions stay primary.
export function todayDecisionSnapshot<T>(state: Snapshot<T>): Snapshot<T> {
  return state.state === 'stale' && state.data === null && state.asOf !== null && state.refreshing && state.reason === null
    ? { ...state, state: 'empty' } : state;
}
/** Exported for its test: how a domain port's read becomes a reconciled source. */
export function source<T>(domains: Source<T>['domains'], capability: Source<T>['capability'], read: () => Promise<BriefReadState<T>>): Source<T> {
  return { domains, capability, read: async signal => {
    const value = await read(); signal.throwIfAborted();
    if (value.status === 'empty') return { data: null, empty: true, asOf: Date.now() };
    // Awareness off (#1314): say so, and clear what was shown before rather than keep it as stale.
    if (value.status === 'unavailable' && value.reason === AWARENESS_OFF_TEXT) throw new ReadFailure(AWARENESS_OFF_TEXT, true);
    if (value.status !== 'ready') throw new ReadFailure('source_unavailable');
    return { data: value.data, empty: false, asOf: Date.now() };
  } };
}
/**
 * True when Needs you should drop the document room (and its all-clear) for a
 * plain heading over the permission list. Only a settled document read may be
 * replaced: loading or failed reads keep the room so its own status shows. A
 * permission count of null means unknown (loading or failed) and is never clear.
 */
export function onlyOtherDecisions(all: Pick<Snapshot<readonly DecisionView[]>, 'state' | 'data' | 'refreshing' | 'reason'>, otherCount: number | null): boolean {
  const settled = all.state === 'ready' || all.state === 'empty' || (all.state === 'stale' && all.refreshing && all.reason === null);
  if (!settled || all.data?.some(row => row.actions.length > 0)) return false;
  return otherCount === null || otherCount > 0 || !!all.data?.length;
}
/** A day id is a calendar date in the owner's timezone, so its weekday is read as a plain date in the user's locale. */
export function dayLabels(id: string): { label: string; title: string } {
  const at = Date.parse(`${id}T12:00:00Z`);
  if (!Number.isFinite(at)) return { label: id, title: id };
  return { label: new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(at),
    title: new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' }).format(at) };
}
/** Whether the document list may hold the request a link names: only actionable rows are shown there, and an unsettled read may still hold it. */
export function namedInDocuments(all: Pick<Snapshot<readonly DecisionView[]>, 'state' | 'data'>, approvalId: string | undefined): boolean {
  if (!(all.state === 'ready' || all.state === 'empty' || all.state === 'stale')) return true;
  return !!approvalId && !!all.data?.some(row => row.actions.length > 0 && row.paper.decision.approval?.approvalId === approvalId);
}
/** The document rows Today may count: a settled read (an empty queue is []) or cached rows; otherwise unknown. */
export function settledDocuments<T>(state: Snapshot<readonly T[]>): readonly T[] | null {
  if (state.data) return state.state === 'ready' || state.state === 'stale' ? state.data : null;
  return todayDecisionSnapshot(state).state === 'empty' ? [] : null;
}
export function createDataRooms(host: { scopeId: string; transport: HostTransport; capabilities(): unknown;
  storage: Storage; reconciliation: BriefReconciliationClient; createGoal(): void }) {
  const { scopeId, transport, reconciliation } = host;
  const setup = new GettingStartedJourney(transport, host.storage, scopeId);
  const ports = createDomainPorts(scopeId, transport, host.storage);
  const goals = new GoalsController(ports.goals, () => goalRead.refresh()), decisions = new DecisionsController('live', scopeId, { ...ports.decisions, read: async () => { const result = await ports.decisions.read(); if (result.status !== 'ready') return result; const data = result.data.filter(row => row.actions.length > 0); return data.length ? { status: 'ready', data } : { status: 'empty' }; } }),
    opportunities = new OpportunitiesController('live', scopeId, ports.opportunities), memory = new MemoryController(ports.memory);
  const detail = new MemoryDetailController(ports.detail, () => { void memory.refresh(); });
  const goalRead = reconciliation.projection(source<readonly GoalPath[]>(['goals'], 'goalMeasurements', ports.goals.read));
  const decisionRead = reconciliation.projection(source<readonly DecisionView[]>(['decisions', 'today'], 'decisions', ports.decisions.read));
  const opportunityRead = reconciliation.projection(source<readonly FinishedOpportunity[]>(['opportunities'], 'preparedOpportunities', ports.opportunities.read));
  const initialGoalRead = reconciliation.projection<true>({ domains: ['goals'], capability: 'goalMeasurements', read: async signal => {
    const value = await transport.json('/api/brief/initial-goal', { signal });
    if (value?.state !== 'unplanned' && value?.state !== 'none') throw new ReadFailure('initial_goal_unavailable');
    return { data: value.state === 'unplanned' ? true : null, empty: value.state !== 'unplanned', asOf: Date.now() };
  } });
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const outcomes = reconciliation.projection(outcomesSource(timezone, (url, signal) => transport.json(url, { signal })));
  const recentRuns = reconciliation.projection(recentRunsSource((url, signal) => transport.json(url, { signal })));
  const recommendations = reconciliation.projection<any>({ domains: ['goals', 'decisions'], capability: 'recommendations', read: async signal => {
    const value = await transport.json('/api/brief/recommendations', { signal });
    if (value !== null && (typeof value.recommendationId !== 'string' || typeof value.revision !== 'string' || !value.plan)) throw new ReadFailure('recommendation_unavailable');
    return { data: value, empty: value === null, asOf: Date.now() };
  } });
  const base = () => ({ source: 'live' as const, scopeId, capabilities: host.capabilities() });
  function Goal({ shell }: { shell: BriefShellPort }) { return <GoalsRoom shell={shell} binding={{ ...base(), controller: goals, onCreate: host.createGoal }} />; }
  function Memory({ shell }: { shell: BriefShellPort }) { return <><MemoryExperience shell={shell} binding={{ stream: { ...base(), controller: memory }, detail }} /><ForgetMemory detail={detail} http={transport} capabilities={host.capabilities()} scopeId={scopeId} storage={host.storage} changed={() => void memory.refresh()} /></>; }
  function NeedsYou({ shell }: { shell: BriefShellPort }) {
    const all = useBriefProjection(decisionRead);
    const humanPending = useHumanInputCount(), shared = useContext(NeedsYouContext);
    const stored = useContext(StoredNoticesContext);
    const [ownCount, setOtherCount] = useState<number | null>(null);
    // With the workspace around, its read decides; the list reports its own count only when rendered alone.
    const otherCount = shared ? shared.others?.filter(row => !isHeldNote(row)).length ?? null : ownCount;
    const onlyOther = onlyOtherDecisions(all, otherCount === null ? null : otherCount + humanPending);
    const count = shared?.count ?? 0;
    // A link's request may sit in either list; only when neither has it is it gone.
    const elsewhere = namedInDocuments(all, shell.route.selection.approvalId);
    return <>{onlyOther ? <><header className="brief-page-head"><h1>Inbox</h1></header>{stored.list}</> : <DecisionsRoom shell={shell} binding={{ ...base(), controller: decisions }} />}
      {shared && count > 0 && <p className="brief-needs-count" role="status">{count} waiting for you.</p>}
      {shared?.inbox}
      <PendingDecisions onCount={setOtherCount} elsewhere={elsewhere} selection={shell.route.selection.approvalId} navigate={shell.navigate} http={transport} read={ports.otherDecisions} enabled={isBriefCapabilityEnabled(host.capabilities(), 'decisions')} changed={() => { decisionRead.refresh(); void decisions.refresh(); }} />
      <OpportunitiesRoom shell={shell} binding={{ ...base(), controller: opportunities }} embedded /></>;
  }
  const rooms: BriefRoomRegistry = {
    // The home page is the conversation. The old page behind it (stack, time saved, goal card) was never visible, so it no longer mounts.
    today: { ...BRIEF_ROOMS.today, Body: () => null }, goals: { ...BRIEF_ROOMS.goals, Body: Goal }, 'completed-goals': { ...BRIEF_ROOMS['completed-goals'], Body: Goal },
    'needs-you': { ...BRIEF_ROOMS['needs-you'], Body: NeedsYou },
    opportunities: { ...BRIEF_ROOMS.opportunities, Body: NeedsYou },
    memory: { ...BRIEF_ROOMS.memory, Body: Memory }, 'memory-detail': { ...BRIEF_ROOMS['memory-detail'], Body: Memory },
  };
  return { rooms, setup, goals, decisions, opportunities, memory, detail, ports, decisionRead,
    refresh() { goalRead.refresh(); initialGoalRead.refresh(); decisionRead.refresh(); opportunityRead.refresh(); outcomes.refresh(); recentRuns.refresh(); recommendations.refresh(); void goals.refresh(); void decisions.refresh(); void opportunities.refresh(); void memory.refresh(); },
    retire() { setup.retire(); goals.retire(); decisions.retire(); opportunities.retire(); memory.retire(); detail.retire(); } };
}
