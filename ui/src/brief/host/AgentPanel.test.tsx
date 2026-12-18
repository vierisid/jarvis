import { afterAll, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { BriefNamedAgent } from '../../../../src/brief/contracts';
GlobalRegistrator.register({ url: 'http://localhost:4398/' });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => GlobalRegistrator.unregister());

test('agent panel shows agent details and workflow link without app settings', async () => {
  const React = await import('react'), { createRoot } = await import('react-dom/client'), { AgentPanel } = await import('./AgentPanel');
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  let closed = 0; const opened: string[] = [];
  const agent: BriefNamedAgent = {
    agentId: 'flow-tony',
    name: 'Tony',
    sentence: 'Every Monday at 9:00, send Sam the numbers.',
    job: 'Every Monday at 9:00, send Sam the numbers.',
    schedule: 'Mondays at 9:00',
    status: 'paused',
    trust: 'asks first',
    runs: [{ end: 'ok', at: 1000 }],
    conversationId: 'conv-tony',
    lastMessage: null,
  };
  await React.act(async () => root.render(<AgentPanel agent={agent} openWorkflow={id => opened.push(id)} close={() => { closed++; }} />));
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)?.trim() === name)!;
  expect(host.querySelector('h2')!.textContent).toBe('Details');
  expect(host.textContent).toContain('Tony');
  expect(host.textContent).toContain('Every Monday at 9:00, send Sam the numbers.');
  expect(host.textContent).not.toContain('Set up');
  expect(host.textContent).not.toContain('Authority');
  expect(host.textContent).not.toContain('About you');
  await React.act(async () => button('Open workflow').click());
  expect(opened).toEqual(['flow-tony']);
  await React.act(async () => button('Close details').click());
  expect(closed).toBe(1);
  await React.act(async () => root.unmount()); host.remove();
});
