import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { BriefChatTransport } from './chat-transport.ts';
import { createBriefCapabilities } from './registrations/index.ts';
import { registerConversations } from './registrations/conversations.ts';
import { registerChatTransport } from './registrations/chat-transport.ts';
import { createConversationRoutes } from './conversation-routes.ts';
import { BriefConversationProvider } from './conversations.ts';
import { MemoryForget } from './memory-forget.ts';
import { MemoryStream } from './memory-stream.ts';
import { TurnMemories } from './turn-memories.ts';
import { MemoryUsageLedger } from '../vault/memory-usage.ts';
import { closeDb, initDatabase } from '../vault/schema.ts';
import { extractAndStore } from '../vault/extractor.ts';
import { LLMManager } from '../llm/manager.ts';

let db: Database, conversations: BriefConversationProvider, memories: TurnMemories;
beforeEach(() => {
  db = initDatabase(':memory:', { quiet: true });
  conversations = new BriefConversationProvider(db);
  const usage = new MemoryUsageLedger(db, () => true); usage.start();
  memories = new TurnMemories(db, conversations.repository, new MemoryStream(db, usage, new MemoryForget(db, () => true), () => true));
});
afterEach(() => closeDb());

/** One turn through the real transport and the real extractor. Only the model's answer is made up. */
async function say(conversationId: string, text: string, value: string): Promise<{ turnId: string; frames: string[] }> {
  const llm = new LLMManager();
  llm.registerProvider({ name: 'fake', async chat() { return { content: JSON.stringify({ entities: [{ name: 'Sam', type: 'person' }],
    facts: [{ subject: 'Sam', predicate: 'prefers', object: value, confidence: 0.9, user_quote: text }], relationships: [], commitments: [] }),
    tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 }, model: 'fake', finish_reason: 'stop' }; },
    async *stream() {}, async listModels() { return ['fake']; } });
  llm.setTierMap({ low: { provider: 'fake', model: 'fake' }, medium: { provider: 'fake', model: 'fake' } });
  const frames: string[] = [], turnId = crypto.randomUUID(), socket = {} as never;
  let settled!: () => void; const finished = new Promise<void>(resolve => { settled = resolve; });
  const transport = new BriefChatTransport({ db, send: (_socket, frame) => { frames.push(frame.type); },
    remembered: (id, turn) => { const saved = memories.saved(id, turn); setTimeout(settled); return saved; },
    runner: { ready: () => true, stream: () => ({ onComplete: async reply => { await extractAndStore(text, reply, llm); },
      stream: (async function* () { yield { type: 'text', text: 'Noted.' } as const;
        yield { type: 'done', response: { content: 'Noted.', tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 }, model: 'fake', finish_reason: 'stop' } } as const; })() }) } });
  const capabilities = createBriefCapabilities([...registerConversations(conversations), ...registerChatTransport(transport)], ['conversations', 'chatTransport']);
  const send = (type: string, payload: unknown) => transport.handle({ type, payload, id: crypto.randomUUID(), timestamp: Date.now() } as never, socket, capabilities);
  await send('brief_chat_subscribe', { conversationId, afterSequence: 0 });
  await send('brief_chat_send', { conversationId, turnId, requestId: crypto.randomUUID(), text });
  await finished;
  return { turnId, frames };
}

test('a saved fact belongs to the turn that first saved it, and its chat is told', async () => {
  const { conversationId } = conversations.repository.create();
  const first = await say(conversationId, 'Remember that Sam prefers short emails', 'short emails');
  expect(memories.list(conversationId)).toEqual([{ turnId: first.turnId, factId: expect.any(String), sentence: 'Sam prefers short emails', at: expect.any(Number) }]);
  expect(first.frames.at(-1)).toBe('brief_chat_memory');
  await Bun.sleep(2);
  const again = await say(conversationId, 'As I said, Sam prefers short emails', 'short emails');
  expect(memories.list(conversationId).map(memory => memory.turnId)).toEqual([first.turnId]);
  expect(again.frames).not.toContain('brief_chat_memory');
  expect(memories.list(conversations.repository.create().conversationId)).toEqual([]);
});

test('a fact that leaves memory leaves the chat', async () => {
  const { conversationId } = conversations.repository.create();
  await say(conversationId, 'Remember that Sam prefers short emails', 'short emails');
  db.run('DELETE FROM facts');
  expect(memories.list(conversationId)).toEqual([]);
});

test('the route needs the conversations capability and a conversation that exists', async () => {
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  const { conversationId } = conversations.repository.create();
  const call = (routes: ReturnType<typeof createConversationRoutes>, id: string) =>
    routes['/api/brief/conversations/:id/memories'].GET(Object.assign(new Request('http://local/'), { params: { id } }));
  const capabilities = createBriefCapabilities(registerConversations(conversations), ['conversations']);
  const routes = createConversationRoutes(capabilities, json, conversations, memories);
  expect(await (await call(routes, conversationId)).json()).toEqual({ memories: [] });
  expect((await call(routes, 'missing')).status).toBe(404);
  expect((await call(createConversationRoutes(capabilities, json, conversations), conversationId)).status).toBe(501);
  expect((await call(createConversationRoutes(createBriefCapabilities(), json, conversations, memories), conversationId)).status).toBe(501);
});
