import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { QueuedDecision } from '../../../../src/brief/decision-contracts';
import type { NextStepsProps } from './NextSteps';

let React: typeof import('react'), createRoot: typeof import('react-dom/client').createRoot, NextSteps: typeof import('./NextSteps').NextSteps;
let DecisionsController: typeof import('../decisions/controller').DecisionsController, OpportunitiesController: typeof import('../opportunities/controller').OpportunitiesController;
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, props: NextStepsProps;
let sent: { path: string; body: any }[], told: string[], reloads: number, answer: (path: string) => Promise<any>;
beforeAll(async () => {
  GlobalRegistrator.register({ url: 'http://localhost:4397/' }); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import('react'); ({ createRoot } = await import('react-dom/client')); ({ NextSteps } = await import('./NextSteps'));
  ({ DecisionsController } = await import('../decisions/controller')); ({ OpportunitiesController } = await import('../opportunities/controller'));
});
const on = { supported: true, ready: true, enabled: true, state: 'ready', reason: null };
const row = (id: string, more: Partial<QueuedDecision>): QueuedDecision => ({ decisionId: id, revision: 'r1', kind: 'intent', title: id, state: 'pending', refs: [], relatedTruncated: false,
  supportedActions: ['accept_intent', 'reject_intent'], placement: 0, createdAt: 1000, ...more } as QueuedDecision);
beforeEach(() => {
  sent = []; told = []; reloads = 0; answer = async path => ({ decisionId: decodeURIComponent(path.split('/')[4]!), state: 'done', revision: 'r2' });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  props = { capabilities: { contractVersion: 1, asOf: 1, capabilities: { decisions: on, preparedOpportunities: on, opportunityActivation: on } },
    http: { json: async (path: string, init?: RequestInit) => { sent.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null }); return answer(path); } } as never,
    decisions: new DecisionsController('fixture', 'scope', { read: async () => ({ status: 'empty' }), act: async () => { throw Error(); }, recover: async () => null } as never, 0),
    opportunities: new OpportunitiesController('fixture', 'scope', { read: async () => ({ status: 'empty' }), act: async () => { throw Error(); }, recover: async () => null } as never),
    others: [], reloadOthers: () => { reloads++; }, requests: [], refreshRequests: async () => {}, messages: [], markRead: () => {}, voice: [],
    tell: async text => { told.push(text); }, openAll: () => {} };
});
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
afterAll(() => GlobalRegistrator.unregister());
const show = (more: Partial<NextStepsProps> = {}) => React.act(async () => { props = { ...props, ...more }; root.render(<NextSteps {...props} />); });
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent === name || b.getAttribute('aria-label') === name)!;
const click = (name: string) => React.act(async () => { button(name).click(); });
const say = async (text: string, open = 'Change') => {
  await click(open);
  const input = host.querySelector<HTMLInputElement>('input[type="text"]')!;
  await React.act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await React.act(async () => { input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
};
const heading = () => host.querySelector('h3')?.textContent;

test('nothing waiting shows nothing', async () => {
  await show(); expect(host.innerHTML).toBe('');
  // An approved step on its way and a note about held runs ask nothing of the person.
  await show({ others: [row('a', { kind: 'permission', state: 'awaiting_execution', supportedActions: [] }), row('b', { kind: 'held', supportedActions: [] })] });
  expect(host.innerHTML).toBe('');
});

test('accepting a suggested step answers it and has Pillow do it; a workflow\'s own step runs by itself', async () => {
  await show({ others: [row('Call the bank', {})] });
  expect(host.textContent).toContain('Next step'); expect(heading()).toBe('Call the bank');
  await click('Accept');
  expect(sent).toEqual([{ path: '/api/brief/decisions/Call%20the%20bank/resolve', body: { revision: 'r1', action: 'accept_intent', reason: 'Accepted in the chat with Pillow.' } }]);
  expect(told).toEqual(['Go ahead with this next step: Call the bank']); expect(reloads).toBe(1);
  await show({ others: [row('Post the update', { workflow: { flowId: 'f', name: 'Updates' } as never })] }); await click('Accept');
  expect(told).toHaveLength(1);
});

test('a permission takes no reason, and one line offers no more than yes and no', async () => {
  const permission = row('Send the email', { kind: 'permission', supportedActions: ['approve_permission', 'reject_permission'] });
  await show({ others: [permission] }); await click('Allow');
  expect(sent[0]!.body).toEqual({ revision: 'r1', action: 'approve_permission' }); expect(told).toEqual([]);
  // Someone who wants something else types it in the message box right under it.
  await show({ others: [{ ...permission, decisionId: 'second' }] });
  expect(button('Change')).toBeUndefined(); expect(host.querySelector('input')).toBeNull();
});

test('an answer that did not arrive is said, sends nothing to Pillow, and can be given again', async () => {
  answer = async () => { throw Error('offline'); };
  await show({ others: [row('Call the bank', {})] }); await click('Accept');
  expect(host.querySelector('[role="status"]')!.textContent).toContain('could not be confirmed'); expect(told).toEqual([]);
  expect(button('Accept').disabled).toBe(false);
});

test('one at a time: the one in view stays while others arrive, and the next takes its place when it is gone', async () => {
  const [a, b, c] = ['One', 'Two', 'Three'].map(id => row(id, {})) as [QueuedDecision, QueuedDecision, QueuedDecision];
  await show({ others: [a, b] }); expect(host.textContent).toContain('1/2');
  await click('Next'); expect(heading()).toBe('Two');
  await show({ others: [c, a, b] }); expect(heading()).toBe('Two'); expect(host.textContent).toContain('3/3');
  await show({ others: [c, a] }); expect(heading()).toBe('One');
  await click('Next'); expect(heading()).toBe('Three');
});

test('permissions come first, messages are read or answered, and accepted steps wait at the end', async () => {
  const read: string[] = [];
  await show({ others: [row('Idea', {}), row('Taken on', { supportedActions: ['mark_done', 'not_doing'] }), row('Allow me', { kind: 'permission', supportedActions: ['approve_permission', 'reject_permission'] })],
    messages: [{ id: 'n1', title: 'Stand-up', text: 'Starts at 9:00', timestamp: 1000, read: false } as never], markRead: id => { read.push(id); } });
  const order = [heading()]; for (let i = 0; i < 3; i++) { await click('Next'); order.push(heading()); }
  expect(order).toEqual(['Allow me', 'Idea', 'Stand-up', 'Taken on']);
  await click('Mark done'); expect(sent.at(-1)!.body).toMatchObject({ action: 'mark_done', reason: 'Marked done in the chat with Pillow.' });
  await click('Previous'); await say('Move it to 10'); expect(told.at(-1)).toBe('About the message "Stand-up": Move it to 10'); expect(read).toEqual(['n1']);
});
