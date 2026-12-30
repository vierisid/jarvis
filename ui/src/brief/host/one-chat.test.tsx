import { afterAll, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { BriefConversationClient } from '../chat/client';
import { BriefCapabilities } from '../../../../src/brief/capabilities';
import { initDatabase, getDb, closeDb } from '../../../../src/vault/schema';
import { ConversationRepository } from '../../../../src/vault/conversation-lifecycle';
import type { BriefRoute } from '../contracts';
GlobalRegistrator.register({ url: 'http://localhost:4398/' });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
/** Never connects or closes by itself: the test opens the connection. */
class QuietSocket { static OPEN = 1; static CONNECTING = 0; readyState = 0; close() {} send() {} addEventListener() {} removeEventListener() {} }
const realSocket = globalThis.WebSocket; globalThis.WebSocket = QuietSocket as never;
afterAll(() => { globalThis.WebSocket = realSocket; GlobalRegistrator.unregister(); });

test('the page decides which chat is open, and nothing can be typed until it is that one', async () => {
  const React = await import('react'), { createRoot } = await import('react-dom/client');
  const { HostConversation } = await import('./conversation'), { BriefConversationProvider } = await import('../chat/provider');
  initDatabase(':memory:', { quiet: true }); const repository = new ConversationRepository(getDb());
  const enabled = ['conversations', 'chatTransport', 'chatState'] as const;
  const capabilities = new BriefCapabilities(enabled.map(id => ({ id, provider: { readiness: () => 'ready' as const } })), enabled).snapshot();
  let hold: Promise<void> | null = null, fail = false; const opened: string[] = [];
  const client = new BriefConversationClient({ capabilities: async () => capabilities, tabs: async () => repository.tabs(),
    create: async () => repository.create(), tab: async (id, open) => repository.setOpen(id, open), select: async id => repository.activate(id),
    history: async (id, cursor) => repository.messages(id, { cursor: cursor ?? undefined }),
    openAgent: async owner => { opened.push(owner); await hold; if (fail) throw new Error('down'); return owner === 'pillow' ? repository.openForPillow() : repository.openForAgent(owner, 'Weekly report'); } });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const act = (fn: () => unknown) => React.act(async () => { await fn(); });
  const Page = ({ route }: { route: BriefRoute }) => <BriefConversationProvider enabled client={client}>
    <HostConversation host={{} as never} route={route} next={<p>Waiting for you</p>} /></BriefConversationProvider>;
  const at = (room: BriefRoute['room'], flowId?: string) => act(() => root.render(<Page route={{ room, selection: flowId ? { flowId } : {} }} />));
  const box = () => host.querySelector('textarea')!, owner = () => { const { activeId, conversations } = client.store.getSnapshot(); return activeId && conversations[activeId]!.conversation.agentId; };
  const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await act(() => Bun.sleep(5)); };
  try {
    await at('today'); await until(() => client.getSnapshot().mode === 'scoped');
    await act(() => client.adapter.onOpen({ readyState: 1, send: () => {} } as unknown as WebSocket)); await until(() => owner() === 'pillow');
    expect(owner()).toBe('pillow'); expect(box().disabled).toBe(false); expect(host.textContent).toContain('Waiting for you');
    let release!: () => void; hold = new Promise(resolve => { release = resolve; });
    await at('workflow', 'flow-1'); expect(owner()).toBe('pillow'); expect(box().disabled).toBe(true);
    await act(() => release()); hold = null; await act(() => Bun.sleep(5));
    expect(owner()).toBe('flow-1'); expect(box().disabled).toBe(false); expect(box().getAttribute('placeholder')).toBe('Describe the change');
    expect(host.textContent).not.toContain('Waiting for you');
    // The runs of the same workflow keep the same chat.
    await at('workflow-runs', 'flow-1'); expect(opened).toEqual(['pillow', 'flow-1']);
    fail = true; await at('workflow', 'flow-2'); await act(() => Bun.sleep(5));
    expect(box().disabled).toBe(true); expect(host.textContent).toContain('This chat could not be opened.');
    fail = false; await act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Try again')!.click()); await act(() => Bun.sleep(5));
    expect(owner()).toBe('flow-2');
  } finally { await act(() => root.unmount()); client.stop(); closeDb(); host.remove(); }
});
