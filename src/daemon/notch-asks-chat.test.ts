/** The notch and the dashboard talk in one conversation: Pillow's. */
import { afterEach, expect, test } from 'bun:test';
import { BriefChatTransport, type ScopedChatInput } from '../brief/chat-transport.ts';
import { createBriefCapabilities } from '../brief/registrations/index.ts';
import { registerConversations } from '../brief/registrations/conversations.ts';
import { BriefConversationProvider } from '../brief/conversations.ts';
import { registerChatTransport } from '../brief/registrations/chat-transport.ts';
import type { JarvisConfig } from '../config/types.ts';
import type { LLMManager } from '../llm/manager.ts';
import { closeDb, getDb, initDatabase } from '../vault/schema.ts';
import { notchAskDeps } from './notch-asks.ts';

afterEach(() => closeDb());
const done = { type: 'done' as const, response: { content: '', tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 }, model: 'x', finish_reason: 'stop' as const } };

async function setup() {
  initDatabase(':memory:', { quiet: true });
  const seen: ScopedChatInput[] = [], frames: { type: string; payload: any }[] = [];
  const transport = new BriefChatTransport({
    db: getDb(), send: (_client, message) => { frames.push(message as never); },
    runner: { ready: () => true, stream: (input) => {
      seen.push(input);
      return { stream: (async function* () { yield { type: 'text' as const, text: `Reply to ${input.text}` }; yield done; })(), onComplete: async () => {} };
    } },
  });
  const deps = notchAskDeps({ db: getDb(), sidecars: { onEvent() {} }, config: () => ({}) as JarvisConfig, llm: () => ({ chatTier: async () => ({ content: JSON.stringify({ subject: 'Anna', type: 'person', predicate: 'prefers', object: 'calls' }) }) }) as unknown as LLMManager, transport: () => transport, attachments: () => null });
  const pillow = transport.repository.conversations.openForPillow().conversationId;
  const caps = createBriefCapabilities([...registerConversations(new BriefConversationProvider(getDb())), ...registerChatTransport(transport)], ['conversations', 'chatTransport']);
  const client = {} as never;
  const dashboard = (type: string, payload: unknown) => transport.handle({ type, payload, id: crypto.randomUUID(), timestamp: 0 } as never, client, caps);
  await dashboard('brief_chat_subscribe', { conversationId: pillow, afterSequence: 0 });
  return { transport, deps, door: deps.turns()!, seen, frames, pillow, dashboard };
}

test('what is asked on the notch shows live in Pillow\'s chat, and each side knows what the other was told', async () => {
  const h = await setup();
  expect(h.door.conversation()).toBe(h.pillow);
  await h.door.submit({ conversationId: h.pillow, turnId: 'notch-a1', requestId: 'notch-typed-a1', text: 'from the notch' });
  await h.transport.idle();
  expect(h.frames.filter((frame) => frame.type === 'brief_chat_event').map((frame) => frame.payload.payload.kind)).toContain('terminal');
  await h.dashboard('brief_chat_send', { conversationId: h.pillow, turnId: 'd1', requestId: 'r1', text: 'from the dashboard' });
  await h.transport.idle();
  expect(h.seen.map((input) => input.text)).toEqual(['from the notch', 'from the dashboard']);
  expect(h.transport.repository.history({ conversationId: h.pillow, turnId: 'd1', requestId: 'r1' }).map((message) => message.content))
    .toEqual(['from the notch', 'Reply to from the notch']);
});

test('the notch stays in the same chat after a quiet day', async () => {
  const h = await setup();
  getDb().run('UPDATE conversations SET last_message_at = ? WHERE id = ?', [Date.now() - 24 * 60 * 60_000, h.pillow]);
  expect(h.door.conversation()).toBe(h.pillow);
});

test('a line written outside a turn tells an open dashboard to read the chat again', async () => {
  const h = await setup();
  h.door.mark!({ conversationId: h.pillow, turnId: 'notch-a1', requestId: 'notch-typed-a1' }, 'Stopped before the end.');
  expect(h.frames.at(-1)).toMatchObject({ type: 'brief_chat_refresh', payload: { conversationId: h.pillow } });
  await h.dashboard('brief_chat_subscribe', { conversationId: h.pillow, afterSequence: 0 });
  expect(JSON.stringify(h.frames.at(-1)!.payload.messages)).toContain('Stopped before the end.');
});

test('what the notch is told to remember is in Pillow\'s chat, and an open dashboard reads it at once', async () => {
  const h = await setup();
  expect(await h.deps.remember!('Anna prefers calls', 'Remember that Anna prefers calls.', 'ask1')).toMatchObject({ ok: true });
  expect(h.frames.at(-1)).toMatchObject({ type: 'brief_chat_refresh', payload: { conversationId: h.pillow } });
  expect(h.transport.repository.conversations.messages(h.pillow).items.map((message) => message.content))
    .toEqual(['Remember that Anna prefers calls.', 'Remembered: Anna prefers calls.']);
});
