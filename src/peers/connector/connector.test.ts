import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  type Harness,
  startHarness,
  tempRoot,
} from '@collab-mcp/connector-core/testing';
import { newId } from '@collab-mcp/protocol';
import { ARRIVAL_NOTIFICATION } from './arrivals.ts';
import { jarvisProfile } from './profile.ts';
import { createJarvisMcpServer } from './server.ts';

const SENDER = 'AAAAAAAAAAAAAAAAAAAAAA';

let root: { dir: string; done(): void };
let harnesses: Harness[] = [];
beforeEach(() => {
  root = tempRoot();
});
afterEach(async () => {
  for (const h of harnesses) await h.close();
  harnesses = [];
  root.done();
});

interface Started extends Harness {
  notices: { method: string; params: Record<string, unknown> }[];
}

async function harness(): Promise<Started> {
  const h = await startHarness(root.dir, {
    profile: jarvisProfile,
    clientName: 'jarvis',
    envFor: () => ({ COLLAB_INTERACTIVE: '1' }),
    createServer: (o) => createJarvisMcpServer(o),
  });
  harnesses.push(h);
  const notices: Started['notices'] = [];
  h.client.fallbackNotificationHandler = async (n) => {
    notices.push({
      method: n.method,
      params: (n.params ?? {}) as Record<string, unknown>,
    });
  };
  return Object.assign(h, { notices });
}

async function deliver(
  h: Harness,
  text: string,
  kind: 'message' | 'task_request' = 'message',
) {
  const rt = await h.rt();
  const itemId = newId();
  const threadId = newId();
  const payload =
    kind === 'message'
      ? { kind, threadId, text }
      : {
          kind,
          taskId: newId(),
          threadId,
          title: 'Do it',
          instructions: text,
          deliveryClass: 'durable' as const,
        };
  rt.store.db.transaction((tx) => {
    rt.session.inbox.insert(
      tx,
      {
        senderDeviceId: SENDER,
        itemId,
        payload: payload as never,
        deliveryClass: 'durable',
        createdMs: Date.now(),
        policyEffect: kind === 'task_request' ? 'ask' : 'allow',
        policyResultCheck: kind === 'task_request',
        needsDialog: kind === 'task_request',
      },
      Date.now(),
    );
  });
  rt.dispatcher.receive(
    {
      itemId,
      threadId,
      kind: kind === 'task_request' ? 'task' : 'message',
      senderDeviceId: SENDER,
    },
    kind === 'task_request'
      ? { effect: 'ask', resultCheck: true }
      : { effect: 'allow', resultCheck: false },
  );
  return itemId;
}

async function until(ok: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await Bun.sleep(20);
}

describe('collab-jarvis mcp', () => {
  test('says that a message arrived, with identifiers only', async () => {
    const h = await harness();
    const itemId = await deliver(h, 'SECRET-CONTENT-must-never-appear');
    await until(() => h.notices.length > 0);
    const arrivals = h.notices.filter((n) => n.method === ARRIVAL_NOTIFICATION);
    expect(arrivals).toEqual([
      {
        method: ARRIVAL_NOTIFICATION,
        params: { kind: 'message', item_id: itemId, needs_approval: 'false' },
      },
    ]);
    expect(JSON.stringify(h.notices)).not.toContain('SECRET');
  });

  test('says that a task waits for approval', async () => {
    const h = await harness();
    const itemId = await deliver(h, 'do the thing', 'task_request');
    await until(() => h.notices.length > 0);
    expect(h.notices.filter((n) => n.method === ARRIVAL_NOTIFICATION)).toEqual([
      {
        method: ARRIVAL_NOTIFICATION,
        params: { kind: 'task', item_id: itemId, needs_approval: 'true' },
      },
    ]);
  });

  test('the shared tools are there', async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    const names = tools.map((t) => t.name);
    for (const name of ['account', 'contacts', 'send_message', 'inbox']) {
      expect(names).toContain(name);
    }
  });
});

describe('jarvisProfile', () => {
  test("reads only collab's own variables", () => {
    const env = jarvisProfile.readEnv({
      COLLAB_INTERACTIVE: '1',
      CLAUDE_CODE_SESSION_ID: 'x',
      CLAUDE_PROJECT_DIR: '/tmp',
    });
    expect(env.interactive).toBe(true);
    expect(env.sessionId).toBeUndefined();
    expect(env.projectDir).toBeUndefined();
  });
});
