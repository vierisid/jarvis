import { beforeAll, beforeEach, afterEach, afterAll, test, expect } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { initWorkflowDb, closeWorkflowDb, getWorkflowDb } from '../../../../src/workflows/db';
import { createWorkItem, decideWorkItem, getWorkItem } from '../../../../src/goals/work-items';
import { DecisionQueue } from '../../../../src/brief/decisions';
import { createDecisionRoutes } from '../../../../src/brief/decision-routes';
import { BriefCapabilities } from '../../../../src/brief/capabilities';
import { ApprovalManager } from '../../../../src/authority/approval';
import { DeferredExecutor } from '../../../../src/authority/deferred-executor';
import { AuditTrail } from '../../../../src/authority/audit';
import { createHostTransport } from './http';
import { maintenanceRoom } from './maintenance';
let React: typeof import('react'), createRoot: typeof import('react-dom/client').createRoot;
let Input: typeof import('./InputDialog'), Commands: typeof import('./canonical-commands');
let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
beforeAll(async () => {
  GlobalRegistrator.register({ url: 'http://localhost:3198/' });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import('react'); ({ createRoot } = await import('react-dom/client'));
  Input = await import('./InputDialog'); Commands = await import('./canonical-commands');
});
beforeEach(() => { closeWorkflowDb(); initWorkflowDb(':memory:'); host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); closeWorkflowDb(); });
afterAll(() => GlobalRegistrator.unregister());
const button = (name: string) => [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.querySelector('.brief-button__label')?.textContent || b.textContent)?.trim() === name)!;
async function click(name: string) { expect(button(name)).toBeTruthy(); await React.act(async () => button(name).click()); }
test('intent resolution requires an in-app reason, reaches the canonical queue once and re-reads its result', async () => {
  const item = createWorkItem({ title: 'Local decision' });
  const approvals = new ApprovalManager(), deferred = new DeferredExecutor(approvals, new AuditTrail());
  const queue = new DecisionQueue(getWorkflowDb(), { approvalManager: approvals, deferredExecutor: deferred });
  const caps = new BriefCapabilities([{ id: 'decisions', provider: queue }], ['decisions']);
  const routes = createDecisionRoutes(caps, (value, status = 200) => Response.json(value, { status }), queue);
  let writes = 0, changed = 0;
  const transport = createHostTransport((async (path: string, init: RequestInit) => {
    writes++;
    const request = Object.assign(new Request('http://localhost' + path, init), { params: { id: path.split('/').at(-2)! } });
    return routes['/api/brief/decisions/:id/resolve']!.POST!(request);
  }) as unknown as typeof fetch);
  const read = async () => { const response = await queue.read({}); return response.state === 'ready' ? response.data.items : []; };
  await React.act(async () => root.render(<><Input.InputHost /><Commands.PendingDecisions http={transport} read={read} enabled changed={() => changed++} /></>));
  expect(await read()).toHaveLength(1);
  await click('Accept next step'); expect(writes).toBe(0); expect(button('Continue').disabled).toBe(true);
  await click('Cancel'); expect(writes).toBe(0); expect(getWorkItem(item.id)?.status).toBe('proposed');
  await click('Accept next step');
  const input = document.querySelector('textarea')!;
  await React.act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Reviewed the isolated integration fixture'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await click('Continue');
  expect(writes).toBe(1); expect(changed).toBe(1); expect(getWorkItem(item.id)?.status).toBe('ready');
  expect(host.textContent).toContain('Decision updated: ready');
  transport.stop();
});
test('scope cancellation closes a pending input without submitting and the next prompt still works', async () => {
  await React.act(async () => root.render(<Input.InputHost />));
  const abort = new AbortController(); let answer!: Promise<string | null>;
  await React.act(async () => { answer = Input.inputDialog('Local run input', '{}', abort.signal); });
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await React.act(async () => abort.abort()); expect(await answer).toBeNull();
  await React.act(async () => { answer = Input.inputDialog('Second input', 'retained'); });
  await click('Continue'); expect(await answer).toBe('retained');
});
test('canonical maintenance rooms retain the owner, while native panels and reset links retain their separate owner', () => {
  expect(maintenanceRoom('http://localhost/?brief=0&briefMaintenance=1&settingsTab=llm#/_room_settings')).toBe('settings');
  for (const hash of ['#/_panel_settings', '#/_task_123', '#/_answer_123', '#/_room_missing', '#/'])
    expect(maintenanceRoom('http://localhost/?briefMaintenance=1' + hash)).toBeNull();
  expect(maintenanceRoom('http://localhost/?briefMaintenance=1&onboarding=reset#/_room_settings')).toBeNull();
  expect(maintenanceRoom('http://localhost/#/_room_settings')).toBeNull();
});


test('host Run skips empty scheduled input, retains webhook cancellation and sends one version-bound request', async () => {
  const { createWorkflowRooms } = await import('./workflow-rooms');
  const { makeRunsFixture, RUN_SCOPE, RUN_CAPABILITY } = await import('../workflows/runs/fixtures');
  for (const kind of ['schedule', 'webhook']) {
    const fixture = makeRunsFixture(), payloads: any[] = []; let prompts = 0;
    const { scopeId, flowId, versionId } = RUN_SCOPE;
    const version = { id: versionId, flowId, state: 'LOCKED', displayName: 'Calendar digest',
      trigger: { name: 'trigger', type: 'PIECE_TRIGGER', settings: { pieceName: kind, input: { cron_expression: '0 8 * * 1-5', timezone: 'Europe/Rome' } },
        nextAction: { name: 'read', type: 'PIECE', settings: { input: { goal: 'Read today’s calendar' } } } } };
    const transport = createHostTransport((async (input: any, init: any = {}) => {
      const path = String(input), signal = new AbortController().signal;
      if (init.method === 'POST') {
        const body = JSON.parse(init.body); payloads.push(body);
        return Response.json(await fixture.port.start!( { ...RUN_SCOPE, requestId: body.brief.requestId } ));
      }
      if (path.endsWith('/versions/' + versionId)) return Response.json(version);
      if (path.includes('/inspection?')) return Response.json({ status: 'ready', data: { ...RUN_SCOPE } });
      if (path.endsWith('/runs')) return Response.json(await fixture.port.list(null, signal));
      if (path.includes('/runs/')) return Response.json(await fixture.port.detail(path.split('/').at(-1)!, signal));
      if (path === '/api/workflows/' + flowId) return Response.json({ flow: { id: flowId, status: 'ENABLED', publishedVersionId: versionId }, published: version });
      throw Error('Unexpected fixture path ' + path);
    }) as typeof fetch);
    const stored = new Map<string, string>();
    const workflows = createWorkflowRooms({ scopeId, transport, capabilities: () => RUN_CAPABILITY,
      storage: { getItem: k => stored.get(k) ?? null, setItem: (k, v) => { stored.set(k, v); } }, dirty() {},
      runInput: async () => { prompts++; return null; } });
    const shell = { mode: 'live', route: { room: 'workflow-runs', selection: { flowId, versionId } },
      theme: 'dark', sidebar: 'expanded', chatOpen: false, navigate() {}, setTheme() {}, setSidebar() {}, setChatOpen() {} } as any;
    const Room = workflows.rooms['workflow-runs']!.Body!;
    try {
      await React.act(async () => root.render(<Room shell={shell} />));
      await React.act(async () => { button('Run now').click(); await new Promise(r => setTimeout(r, 400)); });
      expect(prompts).toBe(kind === 'schedule' ? 0 : 1);
      expect(payloads).toHaveLength(kind === 'schedule' ? 1 : 0);
      if (kind === 'schedule') {
        expect(payloads[0].payload).toEqual({});
        expect(payloads[0].brief).toMatchObject({ scopeId, versionId });
        expect(fixture.stats().requests).toBe(1);
      }
    } finally {
      await React.act(async () => root.render(null));
      workflows.retire(); fixture.controller.retire(); transport.stop();
    }
  }
});


test('permission cards preserve selection and settle only the selected request once', async () => {
  let rows: any[] = ['one', 'two'].map(id => ({ decisionId: 'approval:' + id, revision: 'revision-' + id, kind: 'permission',
    title: 'Review browser_navigate. This action needs review.', state: 'pending', review: { toolName: 'browser_navigate', reason: 'Approval required', origin: 'https://calendar.example' },
    supportedActions: ['approve_permission', 'reject_permission', 'inspect'] }));
  const writes: any[] = [];
  const transport = createHostTransport((async (path, init) => {
    const body = JSON.parse(String(init?.body)); writes.push({ path, body });
    const id = decodeURIComponent(String(path).split('/').at(-2)!);
    rows = rows.filter(row => row.decisionId !== id);
    return Response.json({ decisionId: id, revision: 'settled', state: 'approved' });
  }) as typeof fetch);
  await React.act(async () => root.render(<Commands.PendingDecisions http={transport} read={async () => rows} enabled changed={() => {}} selection="two" />));
  expect(host.querySelectorAll('.brief-decision-choice')).toHaveLength(2);
  expect(host.querySelector('article.brief-decision-detail')).not.toBeNull();
  await click('Grant permission');
  expect(writes).toHaveLength(1); expect(writes[0].path).toContain('approval%3Atwo');
  expect(writes[0].body).toMatchObject({ revision: 'revision-two', action: 'approve_permission' });
  expect(host.querySelectorAll('.brief-decision-choice')).toHaveLength(1);
  await click('Deny permission'); expect(writes[1].body.action).toBe('reject_permission');
  transport.stop();
});

test('with nothing chosen, the first request a person can answer is selected, not an inspect-only row before it (G-10)', async () => {
  const dead = { decisionId: 'effect:dead', revision: 'r1', kind: 'recovery', state: 'dispatching', title: 'Dispatching effect', supportedActions: ['inspect'] };
  const live = { decisionId: 'approval:live', revision: 'r2', kind: 'permission', state: 'pending', title: 'Send the report', supportedActions: ['approve_permission', 'reject_permission', 'inspect'] };
  const http = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  await React.act(async () => root.render(<Commands.PendingDecisions http={http} read={async () => [dead as any, live as any]} enabled changed={() => {}} />));
  expect(host.querySelectorAll('.brief-decision-choice')).toHaveLength(2);
  expect(host.querySelector('[aria-pressed="true"]')?.textContent).toContain('Send the report');
  expect(button('Grant permission')).toBeTruthy();
  // Choosing the inspect-only row still opens it.
  await React.act(async () => (host.querySelector('[aria-pressed="false"]') as HTMLButtonElement).click());
  expect(host.querySelector('[aria-pressed="true"]')?.textContent).toContain('Dispatching effect');
  http.stop();
});

const permissionRows = () => ['one', 'two'].map(id => ({ decisionId: 'approval:' + id, revision: 'revision-' + id, kind: 'permission',
  title: 'Review ' + id + '. This action needs review.', state: 'pending', review: { toolName: 'browser_navigate', reason: 'Approval required' },
  supportedActions: ['approve_permission', 'reject_permission', 'inspect'] }));
const idle = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
test('a link to a request that is no longer pending selects nothing and offers no Grant or Deny', async () => {
  const rows = permissionRows();
  await React.act(async () => root.render(<Commands.PendingDecisions http={idle} read={async () => rows as any} enabled changed={() => {}} selection="already-granted" />));
  expect(host.textContent).toContain('This request was already answered or no longer exists.');
  expect(host.querySelectorAll('.brief-decision-choice')).toHaveLength(2);
  expect(host.querySelector('article.brief-decision-detail')).toBeNull();
  expect(host.querySelector('[aria-pressed="true"]')).toBeNull();
  expect(button('Grant permission')).toBeUndefined();
  expect(button('Deny permission')).toBeUndefined();
  const navigated: any[] = [];
  await React.act(async () => root.render(<Commands.PendingDecisions http={idle} read={async () => rows as any} enabled changed={() => {}} selection="already-granted" navigate={r => navigated.push(r)} />));
  await React.act(async () => (host.querySelectorAll('.brief-decision-choice')[1] as HTMLElement).click());
  expect(host.textContent).not.toContain('already answered');
  expect(host.querySelector('article.brief-decision-detail')?.textContent).toContain('Review two');
  expect(navigated).toEqual([{ room: 'needs-you', selection: {} }]);
});
test('a link to a pending request selects it, and no link selects the first', async () => {
  const rows = permissionRows();
  await React.act(async () => root.render(<Commands.PendingDecisions http={idle} read={async () => rows as any} enabled changed={() => {}} selection="two" />));
  expect(host.querySelector('article.brief-decision-detail')?.textContent).toContain('Review two');
  expect(host.textContent).not.toContain('already answered');
  await React.act(async () => root.render(<Commands.PendingDecisions http={idle} read={async () => rows as any} enabled changed={() => {}} key="no-link" />));
  expect(host.querySelector('article.brief-decision-detail')?.textContent).toContain('Review one');
});
test('the other decisions list stays quiet when the named request is in the document list', async () => {
  await React.act(async () => root.render(<Commands.PendingDecisions http={idle} read={async () => permissionRows() as any} enabled changed={() => {}} selection="elsewhere" elsewhere />));
  expect(host.textContent).not.toContain('already answered');
  expect(host.querySelector('article.brief-decision-detail')).toBeNull();
});
test('reopening the same stale link after picking a card shows the message again, not the picked or first request', async () => {
  const rows = permissionRows();
  let selection: string | undefined = 'already-granted';
  const draw = () => React.act(async () => root.render(<Commands.PendingDecisions http={idle} read={async () => rows as any} enabled changed={() => {}} selection={selection}
    navigate={r => { selection = (r.selection as { approvalId?: string }).approvalId; void draw(); }} />));
  await draw();
  await React.act(async () => (host.querySelectorAll('.brief-decision-choice')[1] as HTMLElement).click());
  expect(selection).toBeUndefined();
  expect(host.querySelector('article.brief-decision-detail')?.textContent).toContain('Review two');
  selection = 'already-granted'; await draw();
  expect(host.textContent).toContain('This request was already answered or no longer exists.');
  expect(host.querySelector('article.brief-decision-detail')).toBeNull();
  expect(button('Grant permission')).toBeUndefined();
});
test('a browser click card leads with what will be clicked and where, with the generic action as subtitle', async () => {
  const row = { decisionId: 'approval:c', revision: 'r', kind: 'permission', state: 'pending', title: 'Review browser_click on element [5]. Business effect unknown.',
    review: { toolName: 'browser_click', reason: 'Approval required', origin: 'https://mail.example', element: 'button "Send" [5]' },
    supportedActions: ['approve_permission', 'reject_permission', 'inspect'] };
  const transport = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  await React.act(async () => root.render(<Commands.PendingDecisions http={transport} read={async () => [row as any]} enabled changed={() => {}} />));
  expect(host.querySelector('.brief-decision-choice .brief-row-title')?.textContent).toBe('On https://mail.example: click button "Send" [5]');
  expect(host.querySelector('.brief-decision-subtitle')?.textContent).toBe('Interact with the browser');
  expect(host.querySelector('.brief-decision-document')?.textContent).toContain('Business effect unknown');
  expect(host.querySelector('details')?.textContent ?? '').not.toContain('Business effect unknown');
  transport.stop();
});


test('a desktop workflow card leads with the computer and lists every value with its source (#1314)', async () => {
  const row = { decisionId: 'approval:d', revision: 'r', kind: 'permission', state: 'pending', title: 'On "Studio PC (pc-1)": act on an app control',
    review: { toolName: 'desktop_click', reason: 'Approval required', computer: 'Studio PC (pc-1)', window: 'Untitled - Notepad', element: '"Text editor" [3]',
      values: [{ name: 'action', value: '"set_value"', source: 'agent' }, { name: 'value', value: '"A poem"', source: 'run_data' }] },
    supportedActions: ['approve_permission', 'reject_permission', 'inspect'] };
  const transport = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  await React.act(async () => root.render(<Commands.PendingDecisions http={transport} read={async () => [row as any]} enabled changed={() => {}} />));
  expect(host.querySelector('.brief-decision-choice .brief-row-title')?.textContent).toBe('On Studio PC (pc-1): act on an app control');
  const doc = host.querySelector('.brief-decision-document')!.textContent!;
  for (const text of ['Studio PC (pc-1)', 'Untitled - Notepad', 'action (chosen by the agent)', '"set_value"', 'value (from run data)', '"A poem"']) expect(doc).toContain(text);
  transport.stop();
});

test('a hostile element label cannot put another origin where the card names the page', async () => {
  const row = { decisionId: 'approval:h', revision: 'r', kind: 'permission', state: 'pending', title: 'Review browser_click on element [5].',
    review: { toolName: 'browser_click', reason: 'Approval required', origin: 'https://evil.example', element: 'button "Cancel\\" on https://yourbank.example" [5]' },
    supportedActions: ['approve_permission', 'reject_permission', 'inspect'] };
  const transport = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  await React.act(async () => root.render(<Commands.PendingDecisions http={transport} read={async () => [row as any]} enabled changed={() => {}} />));
  const heading = host.querySelector('.brief-decision-choice .brief-row-title')!.textContent!;
  expect(heading.startsWith('On https://evil.example: click button "Cancel\\"')).toBe(true);
  transport.stop();
});


test('notification permission renders the reviewed message, destination and occurrence context', async () => {
  const transport = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  const row = { decisionId: 'approval:notice', revision: 'r', kind: 'permission', state: 'pending', title: 'Send daily check-in',
    review: { toolName: 'workflow_notify', reason: 'Permission required', workflowName: 'Daily priorities', requestedAt: Date.UTC(2026, 10, 4, 8),
      message: 'What are your priorities?\nWhat is blocking you?', channels: ['dashboard'], fallback: 'desktop' }, supportedActions: ['approve_permission', 'reject_permission', 'inspect'] };
  await React.act(async () => root.render(<Commands.PendingDecisions http={transport} read={async () => [row as any]} enabled changed={() => {}} />));
  expect(host.textContent).toContain('Daily priorities'); expect(host.textContent).toContain('What is blocking you?');
  expect(host.textContent).toContain('dashboard'); expect(host.textContent).toContain('If no dashboard is open: desktop notification');
  expect(host.querySelector('time')?.dateTime).toBe('2026-11-04T08:00:00.000Z');
  transport.stop();
});

test('a governed email card lists its recipients, subject, body and attachments (G-1)', async () => {
  const transport = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  const row = { decisionId: 'approval:mail', revision: 'r', kind: 'permission', state: 'pending', title: 'send_email is above this agent\'s authority level',
    review: { toolName: 'piece:smtp/send-email', reason: 'Permission required', workflowName: 'Invoices',
      action: { fields: [{ label: 'To', value: 'alice@example.test' }, { label: 'Subject', value: 'Q4 invoice' }, { label: 'Bcc', value: 'secret@example.test' },
        { label: 'Body', value: 'pay 1000 EUR\nthanks', text: true, cut: true }, { label: 'Attachments', value: 'invoice.pdf (21 bytes)' }], more: 2 } },
    supportedActions: ['approve_permission', 'reject_permission', 'inspect'] };
  await React.act(async () => root.render(<Commands.PendingDecisions http={transport} read={async () => [row as any]} enabled changed={() => {}} />));
  const doc = host.querySelector('.brief-decision-document')!.textContent!;
  for (const text of ['What will happen', 'To', 'alice@example.test', 'Subject', 'Q4 invoice', 'Bcc', 'secret@example.test', 'pay 1000 EUR', 'invoice.pdf (21 bytes)', '2 more fields are not shown.']) expect(doc).toContain(text);
  // Each value in its own field under its label; the body framed as quoted text and marked as its beginning only.
  const action = host.querySelector('.brief-decision-action')!;
  expect([...action.querySelectorAll('dt')].map(dt => dt.textContent)).toEqual(['To', 'Subject', 'Bcc', 'Body (beginning only)', 'Attachments']);
  const quoted = action.querySelectorAll('dd.brief-decision-quoted');
  expect(quoted).toHaveLength(1);
  expect(quoted[0]!.textContent).toBe('pay 1000 EUR\nthanks');
  transport.stop();
});

// #1314 follow-up: a screen-derived permission held while screen awareness is off says so.
test('a held permission says it is held while screen awareness is off, in the list and on the card', async () => {
  const transport = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  const held = 'Held while screen awareness is off: this request came from what was on your screen. Turn screen awareness back on to approve it; it is still waiting.';
  const row = { decisionId: 'approval:held', revision: 'r', kind: 'permission', state: 'pending', title: 'Send a reply', awarenessHeld: held,
    review: { toolName: 'send_email', reason: 'Approval required' }, supportedActions: ['approve_permission', 'reject_permission', 'inspect'] };
  await React.act(async () => root.render(<Commands.PendingDecisions http={transport} read={async () => [row as any]} enabled changed={() => {}} />));
  expect(host.querySelector('.brief-decision-hint')?.textContent).toBe('Held while screen awareness is off.');
  expect(host.querySelector('.brief-decision-document [role="note"]')?.textContent).toBe(held);
  transport.stop();
});

test('permission list reports its real count to suppress the unrelated document empty state', async () => {
  const counts: (number | null)[] = [];
  const http = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  await React.act(async () => root.render(<Commands.PendingDecisions http={http} read={async () => [{ decisionId: 'request', revision: 'r', title: 'Review fixture', kind: 'permission', state: 'pending', supportedActions: ['inspect'] } as any]} enabled changed={() => {}} onCount={count => counts.push(count)} />));
  expect(counts.at(-1)).toBe(1);
  expect(host.textContent).toContain('Review fixture');
});

test('permission list reports an unknown count while it cannot read, and zero when the capability is off', async () => {
  const counts: (number | null)[] = [];
  const http = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  await React.act(async () => root.render(<Commands.PendingDecisions http={http} read={async () => { throw Error('down'); }} enabled changed={() => {}} onCount={count => counts.push(count)} />));
  expect(counts.at(-1)).toBeNull(); expect(host.textContent).toContain('Decision status is unavailable');
  await React.act(async () => root.render(<Commands.PendingDecisions http={http} read={async () => []} enabled={false} changed={() => {}} onCount={count => counts.push(count)} />));
  expect(counts.at(-1)).toBe(0);
});

test('the permission list takes exactly the rows without document actions, so it and DecisionsRoom never overlap', async () => {
  const { createDomainPorts } = await import('./domain-ports');
  const rows = [
    { decisionId: 'approval:a', revision: 'r', kind: 'permission', supportedActions: ['inspect'] },
    { decisionId: 'work:w', revision: 'r', kind: 'intent', supportedActions: ['inspect'] },
    { decisionId: 'approval:c', revision: 'r', kind: 'permission', supportedActions: ['approve_permission', 'inspect'] },
    { decisionId: 'decision:d', revision: 'r', kind: 'permission', supportedActions: ['approve_permission', 'inspect'] },
  ];
  const http = createHostTransport((async (path: string) => {
    if (path.startsWith('/api/brief/decisions?')) return Response.json({ state: 'ready', data: { items: rows, nextCursor: null } });
    const id = decodeURIComponent(path.split('/')[4]!);
    return Response.json({ decision: { decisionId: id, revision: 'r' }, actions: id === 'decision:d' ? ['approve'] : [] });
  }) as unknown as typeof fetch);
  const ports = createDomainPorts('scope', http, { setItem() {} });
  expect((await ports.otherDecisions()).map(row => row.decisionId)).toEqual(['approval:a', 'work:w', 'approval:c']);
  http.stop();
});

test('approved items waiting to run leave the asking list for a separate In progress group, and raw tool ids never show', async () => {
  const http = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  const base = { revision: 'r', kind: 'permission', supportedActions: ['inspect'], createdAt: Date.now() - 5 * 60_000 };
  const rows = [
    { ...base, decisionId: 'approval:a', state: 'awaiting_execution', title: 'Send notification: Hello', review: { toolName: 'send_message', reason: '', workflowName: 'Morning reminder' } },
    { ...base, decisionId: 'effect:b', kind: 'recovery', state: 'failed', title: 'workflow_ask' },
    { ...base, decisionId: 'effect:c', kind: 'recovery', state: 'blocked', title: 'read_file' },
  ];
  await React.act(async () => root.render(<Commands.PendingDecisions http={http} read={async () => rows as any} enabled changed={() => {}} />));
  await React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
  const asking = host.querySelector('ul[aria-label="Requests to review"]')!, running = host.querySelector('ul[aria-label="In progress"]')!;
  expect(asking.textContent).not.toContain('Send notification');
  expect(asking.textContent).toContain('A workflow step that asks the AI failed');
  expect(asking.textContent).toContain('Reading a file was blocked');
  expect(running.textContent).toContain('Send notification: Hello');
  expect(running.textContent).toContain('Morning reminder');
  expect(running.textContent).toContain('5 min ago');
  expect(host.textContent).not.toContain('workflow_ask'); expect(host.textContent).not.toContain('read_file');
  http.stop();
});

test('an allowed permission card whose outcome is unknown shows its state, not a request for permission', async () => {
  const http = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  const row = { decisionId: 'approval:done', revision: 'r', kind: 'permission', state: 'unknown', title: 'Send report', supportedActions: ['inspect'] };
  await React.act(async () => root.render(<Commands.PendingDecisions http={http} read={async () => [row as any]} enabled changed={() => {}} />));
  expect(host.textContent).not.toContain('permission is needed'); expect(host.textContent).not.toContain('needs your permission');
  expect(host.textContent).not.toContain('Allowing this request'); expect(host.textContent).toContain('Result not known');
  http.stop();
});


test('manual run JSON stays open with the exact text until corrected; cancellation never dispatches', async () => {
  await React.act(async () => root.render(<Input.InputHost />));
  let result: Record<string, unknown> | null | undefined;
  await React.act(async () => { void Input.manualRunInput().then(value => { result = value; }); });
  const enter = async (text: string) => { const area = document.querySelector('textarea')!;
    await React.act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(area, text); area.dispatchEvent(new Event('input', { bubbles: true })); }); };
  for (const invalid of ['{"customer":', '[]', 'null', 'false', '42', '"text"']) {
    await enter(invalid); await click('Continue');
    expect(result).toBeUndefined(); expect(document.querySelector('textarea')?.value).toBe(invalid);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('JSON object');
    expect(document.querySelector('textarea')?.getAttribute('aria-invalid')).toBe('true');
  }
  await enter('{"price":0,"active":false,"nested":{"id":"customer"}}'); await click('Continue');
  expect(result).toEqual({ price: 0, active: false, nested: { id: 'customer' } });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  for (const cancel of ['Cancel', 'Escape']) {
    result = undefined;
    await React.act(async () => { void Input.manualRunInput().then(value => { result = value; }); });
    await enter('{broken'); await click('Continue');
    if (cancel === 'Cancel') await click('Cancel');
    else await React.act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(result).toBeNull(); expect(document.querySelector('[role="dialog"]')).toBeNull();
  }
});

test('a manual trigger that declares fields asks for them in a form, with JSON as an advanced option', async () => {
  await React.act(async () => root.render(<Input.InputHost />));
  let result: Record<string, unknown> | null | undefined;
  await React.act(async () => { void Input.manualRunInput(undefined, ['customer', 'amount']).then(value => { result = value; }); });
  expect(document.querySelector('textarea')).toBeNull();
  const boxes = [...document.querySelectorAll('input')] as HTMLInputElement[];
  expect(boxes.length).toBe(2);
  expect(document.body.textContent).toContain('customer'); expect(document.body.textContent).toContain('amount');
  const type = async (box: HTMLInputElement, text: string) => React.act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(box, text); box.dispatchEvent(new Event('input', { bubbles: true })); });
  await type(boxes[0]!, 'acme');
  await click('Advanced: JSON');
  expect(document.querySelector('textarea')!.value).toBe('{"customer":"acme","amount":""}');
  await click('Use the form');
  expect((document.querySelectorAll('input')[0] as HTMLInputElement).value).toBe('acme');
  await type(document.querySelectorAll('input')[1] as HTMLInputElement, '12');
  await click('Continue');
  expect(result).toEqual({ customer: 'acme', amount: '12' });
});

test('a declared field named like an Object.prototype member starts empty and is sent', async () => {
  await React.act(async () => root.render(<Input.InputHost />));
  let result: Record<string, unknown> | null | undefined;
  await React.act(async () => { void Input.manualRunInput(undefined, ['toString', 'constructor']).then(value => { result = value; }); });
  const boxes = [...document.querySelectorAll('input')] as HTMLInputElement[];
  expect(boxes.map(box => box.value)).toEqual(['', '']);
  await click('Advanced: JSON');
  expect(document.querySelector('textarea')!.value).toBe('{"toString":"","constructor":""}');
  await click('Use the form');
  await click('Continue');
  expect(result).toEqual({ toString: '', constructor: '' });
});

test('publishing from the existing canvas route reloads authoritative state and enables Run without navigation', async () => {
  const { createWorkflowRooms } = await import('./workflow-rooms');
  const { makeCanvasFixture } = await import('../workflows/canvas/fixtures');
  const { RUN_CAPABILITY } = await import('../workflows/runs/fixtures');
  const fixture = makeCanvasFixture(); let published = false, reads = 0, publications = 0;
  const flowId = 'meeting', versionId = fixture.versionId, scopeId = 'scope';
  const transport = createHostTransport((async (input: any, init: any = {}) => {
    const path = String(input), version = { ...fixture.snapshot().version, state: published ? 'LOCKED' : 'DRAFT' };
    if (path.endsWith('/publish')) { publications++; published = true; return Response.json({ version: { ...version, state: 'LOCKED' } }); }
    if (path === '/api/workflows/meeting') { reads++; return Response.json({ flow: { id: flowId }, latestDraft: published ? null : version, published: published ? version : null, uiMeta: fixture.snapshot().uiMeta }); }
    if (path.endsWith('/versions/' + versionId)) return Response.json(version);
    if (path.includes('/inspection?')) return Response.json({ status: 'ready', data: { scopeId, flowId, versionId } });
    return fixture.request(input, init);
  }) as typeof fetch);
  const rooms = createWorkflowRooms({ scopeId, transport, capabilities: () => RUN_CAPABILITY,
    storage: localStorage, dirty() {}, runInput: async () => null });
  const shell = { mode: 'live', route: { room: 'workflow', selection: { flowId, versionId } },
    theme: 'dark', sidebar: 'expanded', chatOpen: false, navigate() {}, setTheme() {}, setSidebar() {}, setChatOpen() {} } as any;
  const Room = rooms.rooms.workflow!.Body!;
  try {
    await React.act(async () => root.render(<Room shell={shell} />));
    // One main action at a time: there is nothing to run until the draft is turned on.
    expect(button('Run workflow')).toBeUndefined(); const before = reads;
    await click('Turn on');
    expect(publications).toBe(1); expect(reads).toBeGreaterThan(before);
    expect(button('Run workflow').disabled).toBe(false);
    expect(button('Turn on')).toBeUndefined(); expect(button('Edit by hand')).toBeTruthy();
  } finally { rooms.retire(); transport.stop(); }
});

test('a run id that no run has says the run was not found, not that the version is unavailable', async () => {
  const { createWorkflowRooms } = await import('./workflow-rooms');
  const { makeCanvasFixture } = await import('../workflows/canvas/fixtures');
  const { RUN_CAPABILITY } = await import('../workflows/runs/fixtures');
  const fixture = makeCanvasFixture(), flowId = 'meeting', versionId = fixture.versionId;
  let inspection = 404;
  const transport = createHostTransport((async (input: any, init: any = {}) => {
    const path = String(input), version = { ...fixture.snapshot().version, state: 'LOCKED' };
    if (path === '/api/workflows/meeting') return Response.json({ flow: { id: flowId }, latestDraft: null, published: version, uiMeta: fixture.snapshot().uiMeta });
    if (path.endsWith('/versions/' + versionId)) return Response.json(version);
    if (path.includes('/inspection?')) return inspection === 404 ? Response.json({ code: 'not_found' }, { status: 404 }) : Response.json({ code: 'unavailable' }, { status: 503 });
    return fixture.request(input, init);
  }) as typeof fetch);
  const rooms = createWorkflowRooms({ scopeId: 'scope', transport, capabilities: () => RUN_CAPABILITY,
    storage: localStorage, dirty() {}, runInput: async () => null });
  const shell = (runId: string) => ({ mode: 'live', route: { room: 'workflow-runs', selection: { flowId, versionId, runId } },
    theme: 'dark', sidebar: 'expanded', chatOpen: false, navigate() {}, setTheme() {}, setSidebar() {}, setChatOpen() {} }) as any;
  const Room = rooms.rooms['workflow-runs']!.Body!;
  try {
    await React.act(async () => root.render(<Room shell={shell('no-such-run')} />));
    expect(document.body.textContent).toContain('This run was not found.');
    expect(document.body.textContent).not.toContain('version is unavailable');
    inspection = 503;
    await React.act(async () => root.render(<Room shell={shell('another-run')} />));
    expect(document.body.textContent).toContain('This workflow version is unavailable.');
  } finally { rooms.retire(); transport.stop(); }
});

test('a missing run on a healthy draft says the run was not found and offers no discard', async () => {
  const { createWorkflowRooms } = await import('./workflow-rooms');
  const { makeCanvasFixture } = await import('../workflows/canvas/fixtures');
  const { RUN_CAPABILITY } = await import('../workflows/runs/fixtures');
  const fixture = makeCanvasFixture(), flowId = 'meeting', versionId = fixture.versionId;
  const transport = createHostTransport((async (input: any, init: any = {}) => {
    const path = String(input), version = fixture.snapshot().version;
    if (path === '/api/workflows/meeting') return Response.json({ flow: { id: flowId }, latestDraft: version, published: null, uiMeta: fixture.snapshot().uiMeta });
    if (path.endsWith('/versions/' + versionId)) return Response.json(version);
    if (path.includes('/inspection?')) return Response.json({ code: 'not_found' }, { status: 404 });
    return fixture.request(input, init);
  }) as typeof fetch);
  const rooms = createWorkflowRooms({ scopeId: 'scope', transport, capabilities: () => RUN_CAPABILITY,
    storage: localStorage, dirty() {}, runInput: async () => null });
  const shell = { mode: 'live', route: { room: 'workflow-runs', selection: { flowId, versionId, runId: 'no-such-run' } },
    theme: 'dark', sidebar: 'expanded', chatOpen: false, navigate() {}, setTheme() {}, setSidebar() {}, setChatOpen() {} } as any;
  const Room = rooms.rooms['workflow-runs']!.Body!;
  try {
    expect(fixture.snapshot().version.state).toBe('DRAFT');
    await React.act(async () => root.render(<Room shell={shell} />));
    expect(document.body.textContent).toContain('This run was not found.');
    expect(document.body.textContent).not.toContain('you can throw it away');
    expect([...document.querySelectorAll('button')].some(b => b.textContent?.includes('Discard this draft'))).toBe(false);
  } finally { rooms.retire(); transport.stop(); }
});

test('an earlier version opened from run history is read only: no Run, no new draft from it, and a way to the current version', async () => {
  const { createWorkflowRooms } = await import('./workflow-rooms');
  const { makeRunsFixture, RUN_SCOPE, RUN_CAPABILITY } = await import('../workflows/runs/fixtures');
  const { makeCanvasFixture } = await import('../workflows/canvas/fixtures');
  const { scopeId, flowId } = RUN_SCOPE, older = 'meeting-v2', current = RUN_SCOPE.versionId;
  const runs = makeRunsFixture(), canvas = makeCanvasFixture(), writes: string[] = [], opened: any[] = [];
  const olderRun = [...runs.records.values()].find(r => r.versionId === older)!;
  const version = (id: string) => ({ ...canvas.snapshot().version, id, flowId, state: 'LOCKED', displayName: 'Calendar digest' });
  const transport = createHostTransport((async (input: any, init: any = {}) => {
    const path = String(input), signal = new AbortController().signal;
    if (init.method && init.method !== 'GET') { writes.push(path); throw Error('No write expected: ' + path); }
    if (path === '/api/workflows/' + flowId) return Response.json({ flow: { id: flowId }, latestDraft: null, published: version(current), uiMeta: canvas.snapshot().uiMeta });
    if (path.endsWith('/versions/' + older)) return Response.json(version(older));
    if (path.includes('/inspection?')) return Response.json({ status: 'ready', data: { scopeId, flowId, versionId: new URL('http://x' + path).searchParams.get('versionId') } });
    if (path.endsWith('/runs')) return Response.json(await runs.port.list(null, signal));
    if (path.includes('/runs/')) return Response.json(await runs.port.detail(path.split('/').at(-1)!, signal));
    return canvas.request(input, init);
  }) as typeof fetch);
  const rooms = createWorkflowRooms({ scopeId, transport, capabilities: () => RUN_CAPABILITY,
    storage: localStorage, dirty() {}, runInput: async () => ({}) });
  const shell = (room: string, selection: Record<string, string>) => ({ mode: 'live', route: { room, selection },
    theme: 'dark', sidebar: 'expanded', chatOpen: false, navigate: (r: any) => opened.push(r), setTheme() {}, setSidebar() {}, setChatOpen() {} }) as any;
  try {
    const Runs = rooms.rooms['workflow-runs']!.Body!;
    await React.act(async () => root.render(<Runs shell={shell('workflow-runs', { flowId, versionId: older, runId: olderRun.runId })} />));
    await React.act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(host.textContent).toContain('earlier version of this workflow, shown read only');
    expect(button('Run workflow')).toBeUndefined();
    await click('Open current version');
    expect(opened.at(-1)).toEqual({ room: 'workflow-runs', selection: { flowId, versionId: current } });
    await React.act(async () => root.render(null));
    const Canvas = rooms.rooms.workflow!.Body!;
    await React.act(async () => root.render(<Canvas shell={shell('workflow', { flowId, versionId: older })} />));
    await React.act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(host.textContent).toContain('Earlier version (read only)');
    expect(button('Edit workflow')).toBeUndefined(); expect(button('Run workflow')).toBeUndefined();
    expect(button('Save and turn on')).toBeUndefined();
    await click('Open current version');
    expect(opened.at(-1)).toEqual({ room: 'workflow', selection: { flowId, versionId: current } });
    expect(writes).toEqual([]);
  } finally { await React.act(async () => root.render(null)); rooms.retire(); runs.controller.retire(); transport.stop(); }
});

test('an accepted step can be marked done from Needs you with the founder\'s own words, and says so', async () => {
  const item = createWorkItem({ title: 'Ship the shortlist' });
  decideWorkItem(item.id, { outcome: 'accepted', reason: 'Yes' });
  const approvals = new ApprovalManager(), deferred = new DeferredExecutor(approvals, new AuditTrail());
  const queue = new DecisionQueue(getWorkflowDb(), { approvalManager: approvals, deferredExecutor: deferred });
  const caps = new BriefCapabilities([{ id: 'decisions', provider: queue }], ['decisions']);
  const routes = createDecisionRoutes(caps, (value, status = 200) => Response.json(value, { status }), queue);
  const transport = createHostTransport((async (path: string, init: RequestInit) => {
    const request = Object.assign(new Request('http://localhost' + path, init), { params: { id: path.split('/').at(-2)! } });
    return routes['/api/brief/decisions/:id/resolve']!.POST!(request);
  }) as unknown as typeof fetch);
  const read = async () => { const response = await queue.read({}); return response.state === 'ready' ? response.data.items : []; };
  await React.act(async () => root.render(<><Input.InputHost /><Commands.PendingDecisions http={transport} read={read} enabled changed={() => {}} /></>));
  expect(host.textContent).not.toContain('Needs your review'); expect(host.textContent).toContain('Accepted');
  expect(button('Not doing this')).toBeTruthy();
  await click('Mark done');
  const input = document.querySelector('textarea')!;
  await React.act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Sent it to Anna'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await click('Continue');
  expect(getWorkItem(item.id)).toMatchObject({ status: 'verified', resultCheck: { verdict: 'passed', summary: 'Sent it to Anna' } });
  expect(host.textContent).toContain('Marked done.');
  transport.stop();
});

test('held runs show as one plain sentence and never count as something that needs the owner', async () => {
  const counts: (number | null)[] = [];
  const http = createHostTransport((async () => Response.json({})) as unknown as typeof fetch);
  const sentence = '21 more runs of Morning reminder are waiting. Answer a request above to let the next one ask.';
  const rows = [
    { decisionId: 'approval:a', revision: 'r', kind: 'permission', state: 'pending', title: 'Send notification: hi', supportedActions: ['approve_permission', 'inspect'] },
    { decisionId: 'held:f', revision: 'r', kind: 'held', state: 'pending', title: sentence, held: { workflowName: 'Morning reminder', count: 21 }, supportedActions: ['inspect'] },
  ];
  await React.act(async () => root.render(<Commands.PendingDecisions http={http} read={async () => rows as any} enabled changed={() => {}} onCount={count => counts.push(count)} />));
  expect(counts.at(-1)).toBe(1);
  expect(host.textContent).toContain(sentence);
  expect(host.querySelectorAll('.brief-decision-choice')).toHaveLength(1);
  http.stop();
});

test('a held group is never read as a decision by the document list, and the permission list still receives it as a note', async () => {
  const { createDomainPorts } = await import('./domain-ports');
  const rows = [
    { decisionId: 'approval:a', revision: 'r', kind: 'permission', supportedActions: ['approve_permission', 'inspect'] },
    { decisionId: 'held:f', revision: 'r', kind: 'held', supportedActions: ['inspect'] },
  ];
  const asked: string[] = [];
  const http = createHostTransport((async (path: string) => {
    if (path.startsWith('/api/brief/decisions?')) return Response.json({ state: 'ready', data: { items: rows, nextCursor: null } });
    const id = decodeURIComponent(path.split('/')[4]!); asked.push(id);
    return Response.json({ decision: { decisionId: id, revision: 'r', title: 'x', kind: 'permission' }, actions: [], state: 'pending', options: null });
  }) as unknown as typeof fetch);
  const ports = createDomainPorts('scope', http, { setItem() {} });
  expect((await ports.otherDecisions()).map(row => row.decisionId)).toEqual(['approval:a', 'held:f']);
  const read = await ports.decisions.read();
  expect(read.status === 'ready' ? read.data.map(view => view.paper.decision.decisionId) : []).toEqual(['approval:a']);
  expect(read.status === 'ready' && read.data[0]!.paper.queueCount).toBe(1);
  expect(asked).not.toContain('held:f');
  http.stop();
});
