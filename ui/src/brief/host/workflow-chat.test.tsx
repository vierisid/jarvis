import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { Root } from 'react-dom/client';
import { BriefConversationClient } from '../chat/client';
import { BriefCapabilities } from '../../../../src/brief/capabilities';
import { initDatabase, getDb, closeDb } from '../../../../src/vault/schema';
import { ConversationRepository } from '../../../../src/vault/conversation-lifecycle';
import { ChatTurnRepository } from '../../../../src/vault/chat-turns';
import type { BriefRoute } from '../contracts';
import { createHostTransport } from './http';
GlobalRegistrator.register({ url: 'http://localhost:4399/' });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
class QuietSocket { static OPEN = 1; static CONNECTING = 0; readyState = 0; close() {} send() {} addEventListener() {} removeEventListener() {} }
const realSocket = globalThis.WebSocket; globalThis.WebSocket = QuietSocket as never;
const React = await import('react'), { createRoot } = await import('react-dom/client');
afterAll(() => { globalThis.WebSocket = realSocket; GlobalRegistrator.unregister(); });
let host: HTMLElement, root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
const act = (fn: () => unknown) => React.act(async () => { await fn(); });
const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await act(() => Bun.sleep(5)); expect(done()).toBe(true); };

test('a workflow a reply made can be opened from under it, and one that is gone shows nothing', async () => {
  const { WorkflowCard } = await import('./WorkflowCard'); let opened = 0;
  const trigger = { name: 'trigger', type: 'PIECE_TRIGGER', settings: { pieceName: 'schedule', triggerName: 'cron', input: { cron_expression: '0 9 * * 1' } } };
  const transport = { json: async (path: string) => { if (path.endsWith('gone')) throw new Error('404'); return { flow: { status: 'DISABLED' }, latestDraft: { displayName: 'Weekly brief', trigger } }; } } as any;
  await act(() => root.render(<><WorkflowCard flowId="weekly" transport={transport} open={() => { opened++; }} /><WorkflowCard flowId="gone" transport={transport} open={() => {}} /></>));
  const cards = host.querySelectorAll('button'); expect(cards).toHaveLength(1);
  expect(cards[0]!.textContent).toContain('Weekly brief'); expect(host.textContent).toContain('Not on yet');
  await act(() => cards[0]!.click()); expect(opened).toBe(1);
});

test('a run a reply started says how it went, shows the ones before it, and opens', async () => {
  const { RunCard } = await import('./WorkflowCard'); const went: string[] = [];
  const run = (id: string, status: string, failure?: string) => ({ id, flowId: 'weekly', status, startTime: 1_000, finishTime: status === 'RUNNING' ? null : 13_000, failure: failure ? { headline: failure } : null });
  const runs: Record<string, unknown> = { good: run('good', 'SUCCEEDED'), bad: run('bad', 'FAILED', 'The mail account is signed out.') };
  const transport = { json: async (path: string) => {
    if (path.includes('/runs?')) return { items: [runs.bad, runs.good] };
    if (path.startsWith('/api/workflow-runs/')) { const found = runs[path.split('/').at(-1)!]; if (!found) throw new Error('404'); return found; }
    return { flow: { status: 'ENABLED' }, published: { displayName: 'Weekly brief', trigger: { name: 'trigger', type: 'EMPTY', settings: {} } } };
  } } as any;
  const open = (flowId: string, runId: string) => { went.push(`${flowId}/${runId}`); };
  await act(() => root.render(<><RunCard runId="good" transport={transport} open={open} /><RunCard runId="bad" transport={transport} open={open} /><RunCard runId="gone" transport={transport} open={open} /></>));
  await until(() => host.querySelectorAll('button').length === 2);
  const [good, bad] = [...host.querySelectorAll('button')];
  expect(good!.textContent).toContain('Finished'); expect(good!.textContent).toContain('12 s');
  expect(bad!.textContent).toContain('The mail account is signed out.');
  expect(good!.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Last 2 runs: finished, failed');
  await act(() => bad!.click()); expect(went).toEqual(['weekly/bad']);
});

test('the page shows what the chat beside it changed: the same draft again, or the new draft of a workflow that is on', async () => {
  const { createWorkflowRooms } = await import('./workflow-rooms'), { BriefConversationProvider } = await import('../chat/provider');
  const { makeCanvasFixture } = await import('../workflows/canvas/fixtures'), { RUN_CAPABILITY } = await import('../workflows/runs/fixtures');
  initDatabase(':memory:', { quiet: true }); const repository = new ConversationRepository(getDb()), turns = new ChatTurnRepository(getDb());
  const enabled = ['conversations', 'chatTransport', 'chatState'] as const;
  const capabilities = new BriefCapabilities(enabled.map(id => ({ id, provider: { readiness: () => 'ready' as const } })), enabled).snapshot();
  const client = new BriefConversationClient({ capabilities: async () => capabilities, tabs: async () => repository.tabs(), create: async () => repository.create(),
    tab: async (id, open) => repository.setOpen(id, open), select: async id => repository.activate(id), history: async (id, cursor) => repository.messages(id, { cursor: cursor ?? undefined }),
    openAgent: async owner => repository.openForAgent(owner, 'Meeting') });
  const fixture = makeCanvasFixture(), flowId = 'meeting', scopeId = 'scope', base = fixture.snapshot().version;
  const ask = (name: string) => ({ name, type: 'PIECE', displayName: name, settings: { pieceName: '@jarvispieces/piece-jarvis-ask', actionName: 'ask', input: { prompt: name } } });
  let version: any = { ...base, state: 'DRAFT', updated: 1, trigger: { name: 'trigger', type: 'EMPTY', nextAction: ask('First step') } }, draft = true;
  const transport = createHostTransport((async (input: any, init: any = {}) => {
    const path = String(input);
    if (path === '/api/workflows/meeting') return Response.json({ flow: { id: flowId, status: draft ? 'DISABLED' : 'ENABLED' }, latestDraft: draft ? version : null, published: draft ? null : version });
    if (path.includes('/versions/')) return Response.json(version);
    if (path.includes('/inspection?')) return Response.json({ status: 'ready', data: { scopeId, flowId, versionId: version.id } });
    return fixture.request(input, init);
  }) as typeof fetch);
  const rooms = createWorkflowRooms({ scopeId, transport, capabilities: () => RUN_CAPABILITY, storage: localStorage, dirty() {}, runInput: async () => null });
  const went: BriefRoute[] = [];
  const shell = { mode: 'live', route: { room: 'workflow', selection: { flowId, versionId: version.id } }, theme: 'light', sidebar: 'expanded', chatOpen: false,
    navigate: (route: BriefRoute) => { went.push(route); }, setTheme() {}, setSidebar() {}, setChatOpen() {} } as any;
  const Room = rooms.rooms.workflow!.Body!;
  const sent: any[] = [], receive = (type: string, payload: unknown, id?: string) => client.adapter.onMessage({ type, payload, id, timestamp: 1 } as never);
  let turn = 0;
  const say = async () => {
    const conversationId = client.store.getSnapshot().activeId!, input = { conversationId, turnId: `turn-${++turn}`, requestId: `request-${turn}`, text: 'Change it', speak: false };
    await act(() => { turns.accept(input).events.forEach(event => receive('brief_chat_event', event));
      for (const event of [turns.start(input), turns.text(input, 'Done'), turns.finish(input, 'completed')]) if (event) receive('brief_chat_event', event); });
  };
  try {
    await act(() => root.render(<BriefConversationProvider enabled client={client}><Room shell={shell} /></BriefConversationProvider>));
    await until(() => client.getSnapshot().mode === 'scoped');
    await act(() => client.adapter.onOpen({ readyState: 1, send: (data: string) => { sent.push(JSON.parse(data)); } } as unknown as WebSocket));
    await act(() => client.openAgent(flowId));
    await until(() => sent.some(frame => frame.type === 'brief_chat_subscribe'));
    const subscribe = sent.findLast(frame => frame.type === 'brief_chat_subscribe'), snapshot = turns.snapshot(subscribe.payload.conversationId, 0);
    await act(() => receive('brief_chat_sync', { ...snapshot, subscribed: true }, subscribe.id));
    await until(() => !!host.textContent?.includes('First step'));
    version = { ...version, updated: 2, trigger: { ...version.trigger, nextAction: ask('Second thought') } };
    await say(); await until(() => !!host.textContent?.includes('Second thought'));
    expect(host.textContent).not.toContain('First step'); expect(went).toEqual([]);
    // Nothing changed: nothing is read again or moved.
    await say(); await act(() => Bun.sleep(20)); expect(went).toEqual([]);
    version = { ...version, id: 'draft-2', updated: 3 };
    await say(); await until(() => went.length > 0);
    expect(went).toEqual([{ room: 'workflow-draft', selection: { flowId, versionId: 'draft-2' } }]);
  } finally { await act(() => root.render(null)); rooms.retire(); transport.stop(); client.stop(); closeDb(); }
});
