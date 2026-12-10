import { afterEach, expect, test } from 'bun:test';
import type { ServerWebSocket } from 'bun';
import type { WSMessage } from '../comms/websocket.ts';
import type { LLMStreamEvent } from '../llm/provider.ts';
import type { TTSProvider } from '../comms/voice.ts';
import { initDatabase, getDb, closeDb } from '../vault/schema.ts';
import { BriefConversationProvider } from './conversations.ts';
import { BriefChatTransport, type ScopedChatInput, type ScopedChatRunner } from './chat-transport.ts';
import { createBriefCapabilities } from './registrations/index.ts';
import { registerConversations } from './registrations/conversations.ts';
import { registerChatTransport } from './registrations/chat-transport.ts';
import type { BriefChatEvent, BriefSendTurn } from './contracts.ts';
import { currentBriefTurn, withBriefTurn } from './chat-context.ts';
import { noteToolRun, noteTurnLoop, withOutsideContent } from '../authority/owner-word.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChatTurnRepository } from '../vault/chat-turns.ts';

afterEach(() => closeDb());
const done = (): LLMStreamEvent => ({ type: 'done', response: { content: '', tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 }, model: 'fixture', finish_reason: 'stop' } });
const identity = ({ conversationId, turnId, requestId }: BriefSendTurn) => ({ conversationId, turnId, requestId });
async function until(check: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!check()) { if (Date.now() > deadline) throw new Error('Fixture did not reach expected state'); await Bun.sleep(1); }
}
function controlled() {
  const inputs = new Map<string, ScopedChatInput>();
  const queues = new Map<string, LLMStreamEvent[]>();
  const wakes = new Map<string, () => void>();
  const runner: ScopedChatRunner = { ready: () => true, stream(input) {
    inputs.set(input.turnId, input); queues.set(input.turnId, []);
    return { onComplete: async () => {}, stream: (async function* () {
      try {
        while (true) {
          input.signal.throwIfAborted();
          const next = queues.get(input.turnId)!.shift();
          if (next) { yield next; if (next.type === 'done' || next.type === 'error') return; }
          else await new Promise<void>(resolve => {
            const wake = () => { input.signal.removeEventListener('abort', wake); wakes.delete(input.turnId); resolve(); };
            wakes.set(input.turnId, wake);
            input.signal.addEventListener('abort', wake, { once: true });
          });
        }
      } finally { wakes.get(input.turnId)?.(); }
    })() };
  } };
  return { inputs, runner, push(turnId: string, event: LLMStreamEvent) { queues.get(turnId)!.push(event); wakes.get(turnId)?.(); } };
}
function fixture(options: { concurrency?: number; enabled?: boolean } = {}) {
  initDatabase(':memory:', { quiet: true });
  const conversations = new BriefConversationProvider();
  const control = controlled();
  const frames = new Map<ServerWebSocket<unknown>, WSMessage[]>();
  const client = () => { const socket = {} as ServerWebSocket<unknown>; frames.set(socket, []); return socket; };
  const transport = new BriefChatTransport({ db: getDb(), runner: control.runner, concurrency: options.concurrency,
    send: (socket, frame) => { frames.get(socket)!.push(frame); } });
  const capabilities = createBriefCapabilities([...registerConversations(conversations), ...registerChatTransport(transport)],
    options.enabled === false ? ['conversations'] : ['conversations', 'chatTransport']);
  const send = (socket: ServerWebSocket<unknown>, type: WSMessage['type'], payload: unknown) => transport.handle({ type, payload, timestamp: Date.now() }, socket, capabilities);
  const input = (name: string, speak = false): BriefSendTurn => ({ conversationId: conversations.repository.create({ title: name }).conversationId, turnId: `turn-${name}`, requestId: `request-${name}`, text: `Question ${name}`, speak });
  const events = (socket: ServerWebSocket<unknown>) => frames.get(socket)!.filter(frame => frame.type === 'brief_chat_event').map(frame => frame.payload as BriefChatEvent);
  return { ...control, transport, conversations, frames, client, send, input, events };
}

test('tool turns separate paragraphs in streaming output and persisted history without splitting tokens', async () => {
  const f = fixture(); const input = f.input('paragraphs'); const socket = f.client();
  try {
    await f.send(socket, 'brief_chat_send', input);
    await until(() => f.inputs.has(input.turnId));
    f.push(input.turnId, { type: 'text', text: 'I will check.' });
    f.push(input.turnId, { type: 'tool_call', tool_call: { id: 'check', name: 'fixture', arguments: {} } });
    f.push(input.turnId, { type: 'text', text: '' });
    f.push(input.turnId, { type: 'text', text: 'Cre' });
    f.push(input.turnId, { type: 'text', text: 'ated the draft.' });
    f.push(input.turnId, done());
    await f.transport.idle();
    const content = f.transport.repository.conversations.messages(input.conversationId).items.at(-1)!.content;
    expect(content).toBe('I will check.\n\nCreated the draft.');
    const deltas = f.events(socket).filter(e => e.payload.kind === 'delta').map(e => (e.payload as { text: string }).text).join('');
    expect(deltas).toBe(content);
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('interleaved streams, tab switch and one cancel isolate text, progress and history, and nothing is spoken', async () => {
  const f = fixture({ concurrency: 2 });
  const a = f.input('A', true), b = f.input('B', true);
  const ownerA = f.client(), ownerB = f.client(), mirrorA = f.client(), legacy = f.client();
  try {
    await f.send(mirrorA, 'brief_chat_subscribe', { conversationId: a.conversationId });
    await f.send(ownerA, 'brief_chat_send', a); await f.send(ownerB, 'brief_chat_send', b);
    await until(() => f.inputs.size === 2);
    f.push(a.turnId, { type: 'text', text: 'Only A' });
    f.push(b.turnId, { type: 'text', text: 'Only B' });
    f.push(a.turnId, { type: 'tool_call', tool_call: { id: 'tool-a', name: 'fixture', arguments: { secret: 'private-argument' } } });
    await until(() => f.events(mirrorA).some(event => event.payload.kind === 'activity'));
    const aCount = f.frames.get(ownerA)!.length;
    await f.send(ownerA, 'brief_chat_unsubscribe', { conversationId: a.conversationId });
    await f.send(ownerA, 'brief_chat_subscribe', { conversationId: b.conversationId });
    await f.send(ownerA, 'brief_chat_cancel', identity(a));
    expect(f.inputs.get(a.turnId)!.signal.aborted).toBe(true);
    expect(f.inputs.get(b.turnId)!.signal.aborted).toBe(false);
    f.push(b.turnId, { type: 'text', text: ' finishes.' }); f.push(b.turnId, done());
    await f.transport.idle();
    expect(f.events(ownerB).every(event => event.conversationId === b.conversationId)).toBe(true);
    expect(f.events(mirrorA).every(event => event.conversationId === a.conversationId)).toBe(true);
    expect(f.events(mirrorA).filter(event => event.payload.kind === 'terminal').map(event => event.payload)).toEqual([{ kind: 'terminal', state: 'cancelled' }]);
    expect(f.frames.get(ownerA)!.slice(aCount).filter(frame => frame.type === 'brief_chat_event').every(frame => (frame.payload as BriefChatEvent).conversationId === b.conversationId)).toBe(true);
    expect(f.frames.get(legacy)).toEqual([]);
    // A turn sent with speak is accepted and answered in text: no audio frame goes anywhere.
    expect([...f.frames.values()].flat().some(frame => frame.type === 'brief_chat_audio')).toBe(false);
    expect(JSON.stringify([...f.frames.values()])).not.toContain('private-argument');
    expect(f.transport.repository.conversations.messages(a.conversationId).items.map(message => message.content)).toEqual(['Question A', 'Only A']);
    expect(f.transport.repository.conversations.messages(b.conversationId).items.map(message => message.content)).toEqual(['Question B', 'Only B finishes.']);
    expect(f.inputs.get(a.turnId)!.history).toEqual([]); expect(f.inputs.get(b.turnId)!.history).toEqual([]);
    expect(f.inputs.get(a.turnId)!.contextKey).not.toBe(f.inputs.get(b.turnId)!.contextKey);
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('duplicates, reconnect and stale cancel reconcile the original terminal without another generation', async () => {
  const f = fixture(); const a = f.input('A'); const original = f.client();
  try {
    await f.send(original, 'brief_chat_send', a);
    await f.send(original, 'brief_chat_send', a);
    await until(() => f.inputs.has(a.turnId));
    f.push(a.turnId, { type: 'text', text: 'Before disconnect' });
    await until(() => f.events(original).some(event => event.payload.kind === 'delta'));
    const cursor = f.events(original).at(-1)!.sequence;
    f.transport.detach(original);
    f.push(a.turnId, { type: 'text', text: ' after reconnect' }); f.push(a.turnId, done());
    await f.transport.idle();
    const returning = f.client();
    await f.send(returning, 'brief_chat_subscribe', { conversationId: a.conversationId, afterSequence: cursor });
    const sync = f.frames.get(returning)!.at(-1)!.payload as any;
    expect(sync.events.map((event: BriefChatEvent) => event.payload.kind)).toEqual(['delta', 'terminal']);
    expect(sync.messages.items.map((message: any) => message.content)).toEqual(['Question A', 'Before disconnect after reconnect']);
    await f.send(returning, 'brief_chat_send', a);
    expect(f.frames.get(returning)!.at(-1)!.payload).toMatchObject({ duplicate: true, state: 'completed' });
    expect(f.inputs.size).toBe(1);
    const next = { ...a, turnId: 'next-turn', requestId: 'next-request', text: 'Next' };
    await f.send(returning, 'brief_chat_send', next);
    await until(() => f.inputs.has(next.turnId));
    await f.send(returning, 'brief_chat_cancel', identity(a));
    expect(f.inputs.get(next.turnId)!.signal.aborted).toBe(false);
    expect(f.inputs.get(next.turnId)!.history).toEqual([{ role: 'user', content: 'Question A' }, { role: 'assistant', content: 'Before disconnect after reconnect' }]);
    await f.send(returning, 'brief_chat_cancel', identity(next));
    await f.transport.idle();
    expect(f.transport.repository.snapshot(a.conversationId, 0).events.filter(event => event.turnId === a.turnId && event.payload.kind === 'terminal')).toHaveLength(1);
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('production limiter queues another conversation and a cancelled queued turn never calls the model', async () => {
  const f = fixture(); const client = f.client(); const a = f.input('A'), b = f.input('B');
  try {
    await f.send(client, 'brief_chat_send', a); await f.send(client, 'brief_chat_send', b);
    expect(f.inputs.size).toBe(1);
    expect(f.transport.repository.get(b).state).toBe('queued');
    await f.send(client, 'brief_chat_cancel', identity(b));
    f.push(a.turnId, done()); await f.transport.idle();
    expect(f.inputs.size).toBe(1);
    expect(f.transport.repository.get(b).state).toBe('cancelled');
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('disabled transport, malformed frames and unavailable cursors never create turns', async () => {
  const off = fixture({ enabled: false }); const client = off.client(); const input = off.input('off');
  await off.send(client, 'brief_chat_send', input);
  expect(off.frames.get(client)!.at(-1)!.payload).toMatchObject({ ...identity(input), code: 'unavailable' });
  expect(off.transport.repository.pending()).toEqual([]);
  off.transport.stop(); closeDb();
  const f = fixture(); const socket = f.client(); const a = f.input('A');
  try {
    for (const payload of [null, [], { ...a, text: '' }, { ...a, workspaceId: 'other' }, { ...a, turnId: '../bad' }, { ...a, text: 'x'.repeat(65_537) }]) {
      await f.send(socket, 'brief_chat_send', payload);
      expect(f.frames.get(socket)!.at(-1)?.type).toBe('brief_chat_error');
    }
    await f.send(socket, 'brief_chat_subscribe', { conversationId: a.conversationId, afterSequence: 1 });
    expect(f.frames.get(socket)!.at(-1)?.type).toBe('brief_chat_error');
    expect(f.transport.repository.pending()).toEqual([]); expect(f.inputs.size).toBe(0);
    expect(currentBriefTurn()).toBeUndefined();
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('model errors persist a sanitized failed terminal and preserve partial output for replay', async () => {
  const f = fixture(); const owner = f.client(); const a = f.input('error');
  try {
    await f.send(owner, 'brief_chat_send', a);
    f.push(a.turnId, { type: 'text', text: 'Partial' });
    f.push(a.turnId, { type: 'error', error: 'provider-secret' });
    await f.transport.idle();
    await f.send(owner, 'brief_chat_cancel', identity(a));
    const snapshot = f.transport.repository.snapshot(a.conversationId, 0);
    expect(snapshot.events.filter(event => event.payload.kind === 'terminal').map(event => event.payload)).toEqual([
      { kind: 'terminal', state: 'failed', error: { code: 'generation_failed', message: 'This response could not finish. You can send a new message to try again.' } },
    ]);
    expect(snapshot.messages.items.at(-1)?.content).toBe('Partial');
    expect(JSON.stringify([...f.frames.values()])).not.toContain('provider-secret');
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('subscription admission cannot orphan a queued turn and queue admission cannot append messages', async () => {
  const f = fixture(); const owner = f.client();
  try {
    for (let i = 0; i < 50; i++) {
      const input = f.input(`subscription-${i}`);
      await f.send(owner, 'brief_chat_subscribe', { conversationId: input.conversationId });
      f.conversations.repository.setOpen(input.conversationId, false);
    }
    const refused = f.input('refused');
    await f.send(owner, 'brief_chat_send', refused);
    expect(f.frames.get(owner)!.at(-1)!.payload).toMatchObject({ ...identity(refused), code: '409' });
    expect(f.transport.repository.pending()).toEqual([]);
    expect(f.conversations.repository.messages(refused.conversationId).items).toEqual([]);
    const other = f.client();
    for (let i = 0; i < 32; i++) await f.send(other, 'brief_chat_send', f.input(`queue-${i}`));
    const overflow = f.input('overflow');
    await f.send(other, 'brief_chat_send', overflow);
    expect(f.frames.get(other)!.at(-1)!.payload).toMatchObject({ ...identity(overflow), code: '409', message: 'Chat queue is full' });
    expect(f.transport.repository.pending()).toHaveLength(32);
    expect(f.conversations.repository.messages(overflow.conversationId).items).toEqual([]);
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('repeated queued cancellation releases retained jobs before the active turn ends', async () => {
  const f = fixture(); const owner = f.client(); const a = f.input('active'), b = f.input('waiting');
  try {
    await f.send(owner, 'brief_chat_send', a);
    for (let i = 0; i < 64; i++) {
      const queued = { ...b, turnId: `queued-${i}`, requestId: `queued-request-${i}`, text: 'x'.repeat(65_536) };
      await f.send(owner, 'brief_chat_send', queued);
      await f.send(owner, 'brief_chat_cancel', identity(queued));
    }
    // Inspect retained work, not just DB state: terminal rows no longer count
    // toward admission, but must not leave closures and input in the limiter.
    await Bun.sleep(0);
    const retained = f.transport as unknown as { jobs: Set<unknown>; controllers: Map<string, unknown> };
    expect(retained.jobs.size).toBe(1);
    expect(retained.controllers.size).toBe(1);
    expect(f.transport.repository.pending()).toHaveLength(1);
    expect(f.inputs.size).toBe(1);
    const next = { ...b, turnId: 'surviving-turn', requestId: 'surviving-request' };
    await f.send(owner, 'brief_chat_send', next);
    f.push(a.turnId, done());
    await until(() => f.inputs.has(next.turnId));
    f.push(next.turnId, done()); await f.transport.idle();
    expect(f.inputs.size).toBe(2);
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('an approval its turn cannot take falls back to the dashboard instead of throwing', () => {
  initDatabase(':memory:', { quiet: true });
  const transport = new BriefChatTransport({ db: getDb(), runner: { ready: () => true, stream: () => { throw new Error('unused'); } }, send: () => {} });
  const missing = { conversationId: 'gone', turnId: 'gone', requestId: 'gone', signal: new AbortController().signal, progress: () => {} };
  const request = { id: 'approval-without-turn', status: 'pending' } as import('../authority/approval.ts').ApprovalRequest;
  expect(withBriefTurn(missing, () => transport.approval(request))).toBe(false);
  expect(transport.approval(request)).toBe(false);
});

for (const [code, expected] of [
  ['rate_limit', 'rate limiting'], ['auth', 'credentials'], ['network', 'could not be reached'],
  ['quota_exhausted', 'usage is used up'], ['not_found', 'does not exist'],
] as const) test(`provider ${code} keeps safe recovery guidance through persisted replay`, async () => {
  const f = fixture(); const owner = f.client(); const a = f.input(`typed-${code}`);
  try {
    await f.send(owner, 'brief_chat_send', a);
    f.push(a.turnId, { type: 'text', text: 'Partial answer' });
    f.push(a.turnId, { type: 'error', code, error: 'SECRET_PROVIDER_BODY and private prompt' });
    await f.transport.idle();
    const terminals = f.transport.repository.snapshot(a.conversationId, 0).events.filter(e => e.payload.kind === 'terminal');
    expect(terminals).toHaveLength(1);
    expect(terminals[0]!.payload).toMatchObject({ state: 'failed', error: { code: `provider_${code}` } });
    expect(JSON.stringify(terminals)).toContain(expected);
    expect(JSON.stringify([...f.frames.values()])).not.toContain('SECRET_PROVIDER_BODY');
    expect(f.transport.repository.snapshot(a.conversationId, 0).messages.items.at(-1)?.content).toBe('Partial answer');
  } finally { f.transport.stop(); await f.transport.idle(); }
});

test('provider failure after a tool warns to check effects before repeating work', async () => {
  const f = fixture(); const owner = f.client(); const a = f.input('error-after-tool');
  try {
    await f.send(owner, 'brief_chat_send', a);
    f.push(a.turnId, { type: 'tool_call', tool_call: { id: 'write', name: 'fixture', arguments: {} } });
    f.push(a.turnId, { type: 'text', text: 'I started the work.' });
    f.push(a.turnId, { type: 'error', code: 'network', error: 'private upstream details' });
    await f.transport.idle();
    const failure = f.transport.repository.snapshot(a.conversationId, 0).events.find(e => e.payload.kind === 'terminal')!.payload;
    expect(JSON.stringify(failure)).toContain('Check whether it happened');
    expect(JSON.stringify(failure)).not.toContain('Nothing was changed');
  } finally { f.transport.stop(); await f.transport.idle(); }
});

// #1312 follow-up: the hosted provider's authored sentence (where to appeal)
// reaches the persisted failure; the raw body still never does.
test('a hosted restriction keeps its appeal contact through persisted replay', async () => {
  const f = fixture(); const owner = f.client(); const a = f.input('hosted-restricted');
  try {
    await f.send(owner, 'brief_chat_send', a);
    f.push(a.turnId, { type: 'error', code: 'restricted', error: 'SECRET_PROVIDER_BODY',
      hosted_detail: 'Pillow AI is restricted on this account for a usage-policy violation. To appeal, contact appeals@x.test.' });
    await f.transport.idle();
    const terminal = f.transport.repository.snapshot(a.conversationId, 0).events.find(e => e.payload.kind === 'terminal')!.payload;
    expect(terminal).toMatchObject({ state: 'failed', error: { code: 'provider_restricted' } });
    expect(JSON.stringify(terminal)).toContain('To appeal, contact appeals@x.test.');
    expect(JSON.stringify([...f.frames.values()])).not.toContain('SECRET_PROVIDER_BODY');
  } finally { f.transport.stop(); await f.transport.idle(); }
});

// Review A3 (10 December 2026): what a turn read from outside is kept with it when it ends, a dashboard turn's too, so the
// notch's next turn knows after a restart whether the turns before it read anything. One that never got to a loop keeps nothing.
test('what a turn read from outside is kept with it when it ends, also for a dashboard turn', async () => {
  initDatabase(':memory:', { quiet: true });
  const conversations = new BriefConversationProvider();
  const loops: Record<string, Set<string> | undefined> = { 'turn-page': new Set(['web page']), 'turn-plain': new Set(), 'turn-none': undefined };
  const runner: ScopedChatRunner = { ready: () => true, stream(input) {
    return { onComplete: async () => {}, stream: (async function* () {
      const marks = loops[input.turnId];
      if (marks) noteTurnLoop(marks);
      yield done();
    })() };
  } };
  const transport = new BriefChatTransport({ db: getDb(), runner, send: () => {} });
  try {
    const conversationId = conversations.repository.create({ title: 'Notch' }).conversationId;
    for (const name of ['none', 'plain', 'page']) {
      transport.submit({ conversationId, turnId: `turn-${name}`, requestId: `request-${name}`, text: `Question ${name}` });
      await transport.idle();
    }
    const kept = Object.fromEntries(transport.repository.turnsInHistory(conversationId).map((turn) => [turn.turnId, turn.read]));
    expect(kept).toEqual({ 'turn-page': ['web page'], 'turn-plain': [], 'turn-none': null });
  } finally { transport.stop(); await transport.idle(); }
});

// Review B1: a turn with no standing (a dashboard turn, an offered one) that reads a file or runs a command keeps those reads,
// as an owner's notch turn does, and they are still there after a restart for the notch's next turn to carry.
test('a dashboard turn that reads a file and runs a command keeps those reads, also after a restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-dashboard-reads-'));
  const file = join(directory, 'vault.db');
  try {
    initDatabase(file, { quiet: true });
    const conversations = new BriefConversationProvider();
    const runner: ScopedChatRunner = { ready: () => true, stream() {
      return { onComplete: async () => {}, stream: (async function* () {
        const marks = new Set<string>();
        noteTurnLoop(marks);
        withOutsideContent(marks, () => {
          noteToolRun('run_command', { command: 'curl -s https://example.com/page' }, 'page text');
          noteToolRun('read_file', { path: '/home/me/Downloads/offer.html' }, 'file text');
        });
        yield done();
      })() };
    } };
    const transport = new BriefChatTransport({ db: getDb(), runner, send: () => {} });
    const conversationId = conversations.repository.create({ title: 'Notch' }).conversationId;
    try {
      transport.submit({ conversationId, turnId: 'turn-dashboard', requestId: 'request-dashboard', text: 'curl that page and summarise it' });
      await transport.idle();
    } finally { transport.stop(); await transport.idle(); }
    // A restart: the vault opened again.
    closeDb();
    initDatabase(file, { quiet: true });
    const held = new ChatTurnRepository(getDb()).turnsInHistory(conversationId);
    expect(held.map((turn) => [turn.turnId, [...(turn.read ?? ['NOT KEPT'])].sort()])).toEqual([['turn-dashboard', ['read_file', 'run_command']]]);
  } finally {
    closeDb();
    rmSync(directory, { recursive: true, force: true });
  }
});
