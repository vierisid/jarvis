import { EmergencyStatusBanner, EmergencyStatusContext, useEmergencyStatus } from './EmergencyStatus';
import { StorageStatusBanner, useStorageStatus } from './StorageStatus';
import { humanRequestNeedsAttention } from '../../../../src/workflows/runtime/human-input-contract';
import { HumanInputsContext, HumanInputInbox, useHumanInputQueue, hasLocalDraft } from './HumanInputs';
import { NeedsYouContext, documentDecisionCount, listedNoticeCount, needsYouCount, settledNeedsYouCount, useOtherDecisions } from './needs-you';
import { settledDocuments } from './data-rooms';
import { isBriefCapabilityEnabled } from '../../../../src/brief/capabilities';
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DashboardEntry, BriefHost } from '../entry/DashboardEntry';
import { resolveReleaseEntry } from '../entry/release-route';
import { resolveBriefEntry, briefHash } from '../entry/route';
import { isDevToolsEnabled } from '../../v2/devtools';
import { AppShellV2 } from '../../v2/AppShellV2';
import { OnboardingGate, BriefOnboardingHost } from '../../v2/onboarding/OnboardingGate';
import { RoomActionBusProvider } from '../../v2/rooms/useRoomActionBus';
import { RoomActionBridge } from '../../v2/shell/RoomActionBridge';
import { BriefConversationProvider, useBriefConversation } from '../chat/provider';
import { HostConversation } from './conversation';
import { NextSteps } from './NextSteps';
import { ConnectionLostBanner, useConnectionLost } from './ConnectionLost';
import { createDashboardOwner, readHost, type DashboardOwner, type HostDescriptor } from './owner';
import { createHostTransport } from './http';
import { useBriefProjection } from '../reconciliation/react';
import { AGENT_ROOM, PILLOW, UNKNOWN_NAVIGATION, chatOwner, planFromBilling } from '../shell/navigation/model';
import { useBilling } from '../../v2/billing/useBilling';
import type { BriefRoute, BriefShellPort } from '../contracts';
import { useNotificationCenter } from '../../hooks/useNotificationCenter';
import { AttentionRoutes } from '../navigation/AttentionRoutes';
import { StoredNoticesContext } from '../navigation/StoredNoticesContext';
import { ReminderToast, useReminderToast } from './ReminderToast';
import { dashboardAttentionSnapshot } from '../navigation/notifications';
import { ViewHost } from '../../onboarding-next/host/ViewHost';
import { createSession, type Session } from '../../onboarding-next/host/session';
import { createTransport } from '../../onboarding-next/host/transport';
import { readProfile } from '../account/profile/model';
import { createLiveOnboardingAdapters } from '../../onboarding-next/host/live-adapters';
import { viewModules } from '../../onboarding-next/host/generated/catalog';
import { createResultCanvas, ProviderSetup, tutorialRenderer, TutorialPebble } from '../../onboarding-next/host/renderers';
import { parseJourney } from '../../onboarding-next/host/policy';
import { openExternal, openedOrHandedOff } from '../../v2/onboarding/external-open';
import { ConfirmHost, confirmDialog } from '../../v2/ui/ConfirmDialog';
import { ClarifierCard } from '../../v2/thread/ClarifierCard';
import { RepeatBackCard } from '../../v2/thread/RepeatBackCard';
import { maintenanceRoom } from './maintenance';
import { getRoomBody } from '../../v2/rooms/RoomBodyRegistry';
import { LiveDataProvider } from '../../v2/shell/LiveDataContext';
import type { RoomKey } from '../../v2/router';
import { InputHost, manualRunInput } from './InputDialog';
import './host.css';
import { BackForwardContext, useBackForward, placeOf } from '../shell/navigation/BackForward';
import { resolveHostedEntry, useHostedEntry } from './hosted-entry';

/** A distinct local bundle supplies integration=true. URL/storage never supply it. */
export function DashboardRoot({ integration = false }: { integration?: boolean }) {
  const [href, setHref] = useState(() => window.location.href), current = useRef(href);
  const [devtools] = useState(isDevToolsEnabled);
  const internalEntry = resolveReleaseEntry(href, 'off', devtools);
  const reviewing = devtools && internalEntry.kind !== 'legacy';
  // Document-start choice, from the URL the document opened on: navigation must
  // never swap the mounted root (and its socket and drafts) for the loading screen.
  // A reloaded Brief maintenance link also needs the descriptor, so a hosted Brief
  // install keeps the room inside Brief instead of stranding the tab on legacy.
  const [startsInMaintenance] = useState(() => !integration && !reviewing && maintenanceRoom(href) !== null);
  const [needsHostedEntry] = useState(() => !integration && !reviewing && (startsInMaintenance || resolveReleaseEntry(href, 'released').kind !== 'legacy'));
  const hosted = useHostedEntry(needsHostedEntry);
  const guard = useRef<DashboardOwner | null>(null), epoch = useRef(0);
  useEffect(() => {
    const changed = (event: Event) => {
      const next = window.location.href;
      if (next === current.current) return;
      const mine = ++epoch.current;
      if (event.isTrusted && guard.current?.hasUnsaved()) {
        window.history.replaceState(null, '', current.current);
        void guard.current.canLeave(new AbortController().signal).then(ok => {
          if (ok && mine === epoch.current) { window.history.pushState(null, '', next); current.current = next; setHref(next); }
        });
      } else { current.current = next; setHref(next); }
    };
    const unload = (e: BeforeUnloadEvent) => { if (guard.current?.hasUnsaved()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('hashchange', changed); window.addEventListener('popstate', changed); window.addEventListener('beforeunload', unload);
    return () => { window.removeEventListener('hashchange', changed); window.removeEventListener('popstate', changed); window.removeEventListener('beforeunload', unload); };
  }, []);
  const initialDescriptor = needsHostedEntry && hosted.state.status === 'ready' ? hosted.state.descriptor : null;
  const entry = integration ? resolveBriefEntry(href) : reviewing ? internalEntry : resolveHostedEntry(href, initialDescriptor);
  const legacy = <AppShellV2 sharedRoomActions />;
  const lastRoute = useRef<BriefRoute>({ room: 'today', selection: {} });
  if (entry.kind === 'brief') lastRoute.current = entry.route;
  const productionBrief = initialDescriptor?.dashboard === 'brief';
  // Brief's maintenance links keep the Brief owner mounted, as in local integration.
  const retained = integration || devtools || productionBrief ? maintenanceRoom(href) : null;
  // A maintenance link already rendered legacy before the hosted default; a failed
  // read keeps that rather than blocking a self-hosted maintenance room on reconnect.
  const fallback = startsInMaintenance && hosted.state.status === 'unavailable';
  if (needsHostedEntry && hosted.state.status !== 'ready' && !fallback) return <main className="brief-root brief-foundation">
    <h1>{hosted.state.status === 'unavailable' ? 'Dashboard unavailable' : 'Opening your workspace…'}</h1>
    {hosted.state.status === 'unavailable' && <><p>Your saved work is retained.</p><button onClick={hosted.retry}>Reconnect</button></>}
  </main>;
  if (entry.kind === 'moved' && !reviewing && !integration) return <main className="brief-root brief-foundation">
    <h1>This view is not part of Brief</h1><p>Your saved work is retained.</p><a href="#/brief/today">Open your dashboard</a>
  </main>;
  return <RoomActionBusProvider><ConfirmHost /><InputHost />{entry.kind === 'brief' || retained
    ? <ConnectedDashboard route={entry.kind === 'brief' ? entry.route : lastRoute.current} retained={retained} integration={integration} initialDescriptor={initialDescriptor} legacy={legacy} installGuard={owner => { guard.current = owner; }} />
    : <DashboardEntry legacy={legacy} />}</RoomActionBusProvider>;
}
export function ConnectedDashboard({ route, retained = null, integration = false, initialDescriptor = null, legacy, installGuard = () => {} }: {
  route: BriefRoute; retained?: RoomKey | null; integration?: boolean; initialDescriptor?: HostDescriptor | null; legacy: ReactNode; installGuard?(owner: DashboardOwner | null): void;
}) {
  const [descriptor, setDescriptor] = useState<HostDescriptor | null>(initialDescriptor), [error, setError] = useState(false), [attempt, retry] = useState(0);
  useEffect(() => {
    if (initialDescriptor) return;
    const http = createHostTransport(); setError(false);
    void http.json('/api/brief/host').then(value => { if (!http.signal.aborted) setDescriptor(readHost(value)); }).catch(() => { if (!http.signal.aborted) setError(true); });
    return () => http.stop();
  }, [attempt, initialDescriptor]);
  if (!descriptor) return <main className="brief-root brief-foundation"><h1>{error ? 'Dashboard unavailable' : 'Opening your workspace…'}</h1>
    {error && <><p>Your saved work is retained.</p><button onClick={() => retry(n => n + 1)}>Reconnect</button></>}</main>;
  return <OwnedDashboard key={JSON.stringify([descriptor.scopeId, descriptor.workspaceId])} {...{ descriptor, route, retained, integration, legacy, installGuard }} />;
}
function OwnedDashboard({ descriptor, route, retained, integration, legacy, installGuard }: {
  descriptor: HostDescriptor; route: BriefRoute; retained: RoomKey | null; integration: boolean; legacy: ReactNode; installGuard(owner: DashboardOwner | null): void;
}) {
  const [, changed] = useState(0), [revoked, revoke] = useState(false), [ended, setEnded] = useState(false), [message, explain] = useState(''), [open, setOpen] = useState(false);
  const session = useRef<Session | null>(null), shell = useRef<BriefShellPort | null>(null), reveal = useRef<(id: string) => void>(() => { throw Error('Conversation unavailable'); });
  const [host] = useState(() => createDashboardOwner(descriptor, { storage: window.localStorage, changed: () => changed(n => n + 1),
    unauthorized: () => revoke(true), sessionEnded: () => setEnded(true), explain, confirm: text => confirmDialog(text),
    runInput: fields => manualRunInput(undefined, fields),
    revealConversationItem: id => reveal.current(id), replayTutorial: async () => {
      if (!session.current) return { state: 'unavailable' };
      try {
        const transport = createTransport(host.transport.request);
        const signal = host.transport.signal, journey = parseJourney(await transport.call('journey.read', {}, signal));
        const result = await transport.call('tour.command', { type: 'replay', sessionId: journey.journeyId, revision: journey.revision, requestId: crypto.randomUUID() }, signal) as any;
        if (result.availability !== 'ready' || result.snapshot?.active !== true) return { state: 'unknown' };
        await session.current.refresh(); return { state: 'replayed' };
      } catch { return { state: 'unknown' }; }
    },
  }));
  useEffect(() => { installGuard(host); return () => { installGuard(null); host.retire(); }; }, [host]);
  const [onboarding] = useState(() => {
    if (!integration) return null;
    const transport = createTransport(host.transport.request);
    return createSession({ enabled: true, integration: true, modules: viewModules, transport,
      adapters: createLiveOnboardingAdapters({ transport, storage: window.localStorage, available: host.active,
        readInterviewFacts: async signal => {
          const value = await host.transport.json('/api/brief/profile-settings', { signal });
          if (value.status !== 'ready' || value.data?.contractVersion !== 1) throw Error('Profile unavailable');
          const profile = readProfile(value.data.profile);
          if (!profile) throw Error('Profile unavailable');
          return profile.interviewFacts ?? [];
        },
        workspace: () => ({ roomId: shell.current?.route.room ?? route.room, selectedObject: null,
          theme: shell.current?.theme ?? (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'), sidebar: shell.current?.sidebar ?? 'expanded',
          chat: { open: shell.current?.chatOpen ?? false, conversationId: host.chat.store.getSnapshot().activeId } }),
        tour: { renderer: tutorialRenderer, pebble: { isolation: 'tutorial-sandbox', Surface: TutorialPebble } },
        Canvas: createResultCanvas(host.transport, dirty => host.setWorkflowDirty('onboarding-result', dirty)), Setup: ProviderSetup,
        openGoogle: value => { const url = new URL(value); if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid Google destination');
          if (!openedOrHandedOff(openExternal(url.href))) throw Error('Could not open Google'); },
        openWorkflow: async (selection, room = 'workflow-draft') => { const result = await host.navigation.open(() => ({ target: { kind: 'brief', route: { room, selection } }, message: null })); if (result.state !== 'opened') throw Error('Workflow unavailable'); },
      }) });
  });
  useEffect(() => { session.current = onboarding; if (onboarding) void onboarding.start(); return () => { session.current = null; onboarding?.dispose(); }; }, [onboarding]);
  useEffect(() => { explain(''); }, [route.room, route.selection.factId, route.selection.flowId]);
  // After the session ended the edits stay on screen. Once none are left (saved elsewhere or discarded)
  // there is nothing to keep the page for, so it falls back to the reconnect page.
  useEffect(() => {
    if (!ended) return;
    const timer = window.setInterval(() => { if (!host.hasUnsaved()) { host.retire(); revoke(true); } }, 1000);
    return () => window.clearInterval(timer);
  }, [ended, host]);
  if (revoked) return <main className="brief-root brief-foundation"><h1>Reconnect to your workspace</h1><p>Your session, workspace or dashboard setting changed. Reload to continue, signing in again if asked.</p><button onClick={() => window.location.reload()}>Reload</button></main>;
  const content = (result: ReactNode | null = null) => <BriefConversationProvider enabled chatVisible={open || (!result && (route.room === AGENT_ROOM || chatOwner(route) !== PILLOW))} client={host.chat} reconciliation={host.reconciliation}>
    <Workspace host={host} route={result && onboarding?.state().journey?.draft ? { room: 'workflow-draft', selection: onboarding.state().journey!.draft! } : route}
      retained={retained} open={open} setOpen={setOpen} reveal={reveal} shellRef={shell} message={message} sessionEnded={ended}
      beforeNavigate={result ? async () => {
        if (!onboarding || !await host.canLeave(host.transport.signal)) return false;
        const state = onboarding.state(), journey = state.journey;
        if (state.busy || state.blocked || !journey) return false;
        await onboarding.act(onboarding.key(), 'finish', { scopeId: journey.scopeId, journeyId: journey.journeyId, jobId: journey.jobId });
        return onboarding.state().mode === 'complete';
      } : undefined}>{result}</Workspace>
  </BriefConversationProvider>;
  return <div className="jarvis-v2-root"><BriefOnboardingHost>{onboarding
    ? <ViewHost session={onboarding} renderWorkspace={content} legacy={integration ? <main><h1>Local onboarding is unavailable</h1><p>Inspect the local integration diagnostics, then reload.</p></main> : legacy} />
    : <OnboardingGate brief={host.onboarding}>{content()}</OnboardingGate>}</BriefOnboardingHost></div>;
}
/** The session ended with edits unsaved: they stay on screen, and this says how to get them saved. */
function SessionEndedBanner() {
  return <aside className="brief-banner brief-session-banner" data-tone="bad" role="alert">
    <p><strong>Your session ended.</strong> Your edits are still on this page, and a copy is kept in this tab. Sign in again to save them: reload, then open Pillow again if asked.</p>
    <button type="button" className="brief-act" onClick={() => window.location.reload()}>Reload and sign in</button>
  </aside>;
}
function Workspace({ host, route, retained, open, setOpen, reveal, shellRef, message, sessionEnded, children, beforeNavigate }: { host: DashboardOwner; route: BriefRoute; retained: RoomKey | null; open: boolean; setOpen(value: boolean): void; sessionEnded: boolean;
  reveal: React.MutableRefObject<(id: string) => void>; shellRef: React.MutableRefObject<BriefShellPort | null>; message: string; children?: ReactNode; beforeNavigate?(): Promise<boolean> }) {
  const owner = useBriefConversation(), billing = useBilling({ refreshOnMount: false, enabled: host.descriptor().installMode === 'hosted' }); useBriefProjection(host.refresh);
  const profile = useSyncExternalStore(host.account.profile.subscribe, host.account.profile.snapshot, host.account.profile.snapshot);
  const notices = useNotificationCenter(owner);
  const toast = useReminderToast(notices.items);
  // Retry and every socket open or close read the status again at once: a socket that
  // comes back before the next poll must not show a stale "status unavailable" notice.
  const [retries, setRetries] = useState(0);
  const emergency = useEmergencyStatus(host.transport, `${owner.emergencyRevision}:${owner.isConnected}:${retries}`);
  const storageProblem = useStorageStatus(host.transport);
  const humanInputs = useHumanInputQueue(host.transport, isBriefCapabilityEnabled(host.capabilities(), 'decisions'));
  // Pending requests are counted by the server, whatever page is listed; the rest are the settled ones that still need attention.
  const humanListedPending = humanInputs.requests.filter(r => r.status === 'pending').length;
  const humanPending = humanInputs.requests.filter(r => r.status !== 'pending' && (humanRequestNeedsAttention(r) || hasLocalDraft(r))).length
    + Math.max(humanInputs.pendingTotal ?? 0, humanListedPending);
  // The one derivation of "needs you": Today, the sidebar badge and the room all read it.
  const decisionsOn = isBriefCapabilityEnabled(host.capabilities(), 'decisions');
  const documents = useBriefProjection(host.data.decisionRead);
  // Each read fetches one document per row: poll at full rate only while the room is open.
  const others = useOtherDecisions(host.data.ports.otherDecisions, decisionsOn, false, route.room === 'needs-you' || route.room === AGENT_ROOM ? 10_000 : 60_000);
  // Counted from the same snapshot the room lists, plus the voice confirmation cards it shows,
  // so nothing is counted that the room hides (disconnected, filtered) and nothing listed goes uncounted.
  const noticeCount = listedNoticeCount(dashboardAttentionSnapshot(owner.isConnected, notices.items, host.capabilities())) + owner.clarifiers.length + owner.repeatBacks.length;
  const needsCount = needsYouCount({ documents: documentDecisionCount(documents.data), others: others.rows, humanInputs: humanPending, notices: noticeCount });
  // What Today's all-clear may read: the same number, but only once every source is read. With decisions
  // off the other list is never read and holds nothing; live approvals are then counted among the notices.
  const settledCount = settledNeedsYouCount(needsCount, { documents: settledDocuments(documents) !== null,
    others: !decisionsOn || (others.rows !== null && !others.failed), humanInputs: !!humanInputs.loaded && !humanInputs.error, notices: owner.isConnected });
  // Socket closed and the status read failing: Pillow cannot be reached. Counts read
  // from before the outage are then stale, so they are hidden rather than shown as current.
  const lost = useConnectionLost(!owner.isConnected && emergency === 'unavailable');
  // Reconnect the socket now instead of after its backoff, and read again what the outage left stale.
  const retryConnection = () => { window.dispatchEvent(new Event('jarvis:ws-reconnect')); setRetries(n => n + 1);
    void host.reconciliation.refresh(); void humanInputs.refresh(); };
  const [attentionMessage, setAttentionMessage] = useState('');
  const resolveAttention = async (kind: 'clarifier' | 'repeat-back', id: string, decision: 'confirm' | 'cancel') => {
    try {
      const response = await host.transport.request(`/api/voice/${kind}/${encodeURIComponent(id)}/${decision}`, { method: 'POST' });
      if (!response.ok) throw Error();
      setAttentionMessage('Response received. Waiting for the updated confirmation status.');
    } catch { setAttentionMessage('The response could not be confirmed. Reconnect to check its status before trying again.'); }
  };
  reveal.current = id => {
    if (![...owner.clarifiers, ...owner.repeatBacks].some(item => item.id === id)) throw Error('Conversation item unavailable');
    void host.navigation.open(() => ({ target: { kind: 'brief', route: { room: 'needs-you', selection: {} } }, message: null }));
  };
  useEffect(() => {
    if (owner.roomNavRequest && !owner.roomActionRequests.some(request => request.ts === owner.roomNavRequest?.ts))
      void host.navigation.intent(owner.roomNavRequest.key, false);
  }, [owner.roomNavRequest?.ts]);
  const inbox = <HumanInputInbox queue={humanInputs} http={host.transport} focusId={route.room === 'needs-you' ? route.selection.inputId : undefined} />;
  // A reminder a workflow sent is for the founder: unread ones lead the Needs you room, the rest stay below.
  // The lead list sits in the decisions room, which is not shown with decisions off: then they stay in one list.
  const isNewStored = (item: { stored?: boolean; unread: boolean }) => decisionsOn && item.stored === true && item.unread;
  const storedNew = notices.items.filter(isNewStored);
  const attentionFor = (items: typeof notices.items, heading?: string) => <AttentionRoutes snapshot={dashboardAttentionSnapshot(owner.isConnected, items, host.capabilities())}
    navigation={host.navigation} roomAvailable={host.available} markRead={identity => notices.markRead(identity.id)} heading={heading} />;
  const storedNotices = { count: storedNew.length, list: storedNew.length ? attentionFor(storedNew, 'New messages from your workflows') : null };
  const attention = <>{attentionFor(notices.items.filter(item => !isNewStored(item)), storedNew.length ? 'Earlier notifications' : undefined)}
    <section aria-label="Voice confirmations">{owner.clarifiers.map(item => <ClarifierCard key={item.id} {...item}
      onConfirm={() => void resolveAttention('clarifier', item.id, 'confirm')} onCancel={() => void resolveAttention('clarifier', item.id, 'cancel')} />)}
      {owner.repeatBacks.map(item => <RepeatBackCard key={item.id} {...item}
        onConfirm={() => void resolveAttention('repeat-back', item.id, 'confirm')} onCancel={() => void resolveAttention('repeat-back', item.id, 'cancel')} />)}
      {attentionMessage && <p role="status">{attentionMessage}</p>}
    </section></>;
  // Stable wrapper type retains the selected decision while attention changes.
  const latest = useRef(attention); latest.current = attention;
  const rooms = useMemo(() => { const Body = host.rooms['needs-you']!.Body!;
    return { ...host.rooms, 'needs-you': { ...host.rooms['needs-you']!, Body: ({ shell }: { shell: BriefShellPort }) => <><Body shell={shell} />{latest.current}</> } };
  }, [host]);
  const RetainedBody = retained ? getRoomBody(retained) : null;
  const goTo = (next: BriefRoute) => { void host.navigation.open(() => ({ target: { kind: 'brief', route: next }, message: null })); };
  const place = retained || children ? null : placeOf(route);
  const backForward = useBackForward(place, target => host.navigation.open(() => ({ target: { kind: 'brief', route: target.route }, message: null })));
  // What waits for the person, one at a time inside the chat. The Inbox page behind it keeps the full list and the history.
  const next = lost || sessionEnded ? null : <NextSteps http={host.transport} capabilities={host.capabilities()} decisions={host.data.decisions} opportunities={host.data.opportunities}
    others={others.rows} reloadOthers={others.reload} requests={humanInputs.requests} refreshRequests={humanInputs.refresh}
    messages={storedNew} markRead={id => notices.markRead(id)} voice={[
      ...owner.clarifiers.map(item => ({ id: item.id, card: <ClarifierCard {...item} onConfirm={() => void resolveAttention('clarifier', item.id, 'confirm')} onCancel={() => void resolveAttention('clarifier', item.id, 'cancel')} /> })),
      ...owner.repeatBacks.map(item => ({ id: item.id, card: <RepeatBackCard {...item} onConfirm={() => void resolveAttention('repeat-back', item.id, 'confirm')} onCancel={() => void resolveAttention('repeat-back', item.id, 'cancel')} /> }))]}
    tell={async text => { await owner.send(text); }} openAll={approvalId => goTo({ room: 'needs-you', selection: approvalId ? { approvalId } : {} })} />;
  return <BackForwardContext.Provider value={children || retained ? null : backForward}><StoredNoticesContext.Provider value={storedNotices}><EmergencyStatusContext.Provider value={emergency}><HumanInputsContext.Provider value={{ pending: humanPending }}><NeedsYouContext.Provider value={{ count: needsCount, settled: settledCount, lost, others: others.rows, failed: others.failed, reload: others.reload, clear: others.clear, inbox }}><RoomActionBridge requests={owner.roomActionRequests} ack={owner.ackRoomActionRequests}
    forceIdle={() => {}} wsRef={owner.wsRef} beforeDispatch={async request => {
      if (!host.active()) return false;
      const result = await host.navigation.intent(request.room, true);
      return result.state === 'opened' && host.active();
    }} />{/* Always mounted: a message put into a live region that already exists is announced; one that arrives with its element often is not. */}<p className="brief-root brief-host-notice" role="alert">{message}</p>
    <BriefHost route={route} rooms={rooms} notice={<><StorageStatusBanner problem={storageProblem} />{sessionEnded ? <SessionEndedBanner /> : lost ? <ConnectionLostBanner retry={retryConnection} /> : <EmergencyStatusBanner state={!owner.isConnected && emergency === 'unavailable' ? 'loading' : emergency} open={() => host.navigation.open(() => ({ target: { kind: 'brief', route: { room: 'authority', selection: {} } }, message: null }))} />}{!lost && !sessionEnded && !!humanPending && route.room !== 'needs-you' && route.room !== AGENT_ROOM && <aside className="brief-banner brief-human-banner" data-tone="wait" role="status"><p><strong>{humanPending} workflow {humanPending === 1 ? 'request needs' : 'requests need'} your answer.</strong></p><button type="button" className="brief-act" onClick={() => goTo({ room: AGENT_ROOM, selection: {} })}>Answer</button></aside>}</>} visibility={{ open, setOpen }} guardShell={base => { shellRef.current = base;
      const guarded = host.guardShell(base);
      return beforeNavigate ? { ...guarded, navigate: next => { void beforeNavigate().then(ok => { if (ok) guarded.navigate(next); }); } } : guarded;
    }}
      navigation={{ capabilities: host.capabilities(), view: { source: 'live', state: { status: 'ready', data: {
        ...UNKNOWN_NAVIGATION, workspaceName: null, hosting: host.descriptor().installMode,
        connection: lost ? 'offline' : owner.isConnected ? 'connected' : owner.status.mode === 'loading' ? 'reconnecting' : 'offline',
        account: { name: profile.base?.answers.preferred_name ?? null, plan: planFromBilling(billing) },
        badges: { 'needs-you': lost ? undefined : needsCount || undefined },
      } } } }} conversation={{ source: 'live', content: <HostConversation host={host} route={route} next={next} /> }}>
      {children ?? (RetainedBody && <LiveDataProvider value={{ approvals: owner.approvals, clarifiers: owner.clarifiers, repeatBacks: owner.repeatBacks,
        notices: owner.notices, taskEvents: owner.taskEvents, contentEvents: owner.contentEvents, agentActivity: owner.agentActivity,
        settingsEvents: owner.settingsEvents, latestAssistantReply: null }}>
        <section className="brief-maintenance"><button onClick={() => void host.navigation.open(() => ({ target: { kind: 'brief', route }, message: null }))}>Back to workspace</button>
          <RetainedBody key={retained} mode="expanded" />
        </section>
      </LiveDataProvider>)}
    </BriefHost>
    {route.room !== 'needs-you' && route.room !== AGENT_ROOM && toast.notice && <ReminderToast notice={toast.notice} onDismiss={() => { notices.markRead(toast.notice!.id); toast.hide(); }}
      onView={() => { toast.hide(); void host.navigation.open(() => ({ target: { kind: 'brief', route: { room: 'needs-you', selection: {} } }, message: null })); }} />}
  </NeedsYouContext.Provider></HumanInputsContext.Provider></EmergencyStatusContext.Provider></StoredNoticesContext.Provider></BackForwardContext.Provider>;
}
