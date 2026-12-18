import { afterAll, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { PanelRoom } from './agent-rooms';
GlobalRegistrator.register({ url: 'http://localhost:4398/' });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => GlobalRegistrator.unregister());

test('setup pages open inside the panel with a way back, and earlier chats are gone', async () => {
  const React = await import('react'), { createRoot } = await import('react-dom/client'), { AgentPanel } = await import('./AgentPanel');
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host); let closed = 0;
  function Harness() {
    const [room, setRoom] = React.useState<PanelRoom | null>(null);
    return <AgentPanel agent={null} room={room} page={<p>Page of {room}</p>} openRoom={setRoom} leaveRoom={() => setRoom(null)} openWorkflow={() => {}} close={() => { closed++; }} />;
  }
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
  const click = (name: string) => React.act(async () => button(name).click());
  await React.act(async () => root.render(<Harness />));
  expect(host.textContent).not.toContain('Earlier chats'); expect(host.querySelector('[aria-label="Back to settings"]')).toBeNull();
  for (const [name, room] of [['Authority', 'authority'], ['Connections', 'connected-workspace'], ['About you', 'profile']] as const) {
    await click(name); expect(host.querySelector('h2')!.textContent).toBe(name); expect(host.textContent).toContain(`Page of ${room}`);
    await click('Back to settings'); expect(host.querySelector('h2')!.textContent).toBe('Settings');
  }
  await click('Close settings'); expect(closed).toBe(1);
  await React.act(async () => root.unmount()); host.remove();
});
