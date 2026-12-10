/**
 * A commitment the extractor finds after a turn is stamped with that turn's
 * scope, as the row the `commitments` tool wrote inside the turn is (#571), so
 * the same promise said in a project chat is one commitment, not two that both
 * run (review of the R10-5 fix, 10 December 2026).
 */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { AgentService } from './agent-service';
import { withTurnScopeId } from '../actions/tools/turn-scope-store';
import { createCommitment } from '../vault/commitments';
import { closeDb, getDb, initDatabase } from '../vault/schema';
import type { JarvisConfig } from '../config/types';
import type { LLMProvider, LLMResponse } from '../llm/provider';
import type { TurnToolScope } from '../actions/tools/tool-scope';

beforeEach(() => { initDatabase(':memory:', { quiet: true }); });
afterEach(() => { closeDb(); });

test('in a project chat, the tool row and the extracted row for the same promise are one commitment', async () => {
  const due = Math.floor((Date.now() + 3_600_000) / 60_000) * 60_000 + 5_000;
  const extraction = JSON.stringify({ entities: [], facts: [], relationships: [], commitments: [{ what: 'Send the report', when_due: new Date(due + 10_000).toISOString(), priority: 'normal' }] });
  const answer: LLMResponse = { content: extraction, model: 'fixture', tool_calls: [], finish_reason: 'stop', usage: { input_tokens: 0, output_tokens: 0 } };
  const provider: LLMProvider = {
    name: 'fixture', listModels: async () => [], chat: async () => answer,
    async *stream() { yield { type: 'done', response: answer }; },
  };
  const service = new AgentService({} as JarvisConfig);
  const manager = service.getLLMManager();
  manager.registerProvider(provider);
  manager.setTierMap({ low: { provider: 'fixture' }, medium: { provider: 'fixture' } });

  // The row the model wrote with the tool, inside the scoped turn.
  const tool = withTurnScopeId('project_site_chat', () => createCommitment('send the report', { when_due: due, created_from: 'jarvis' }));
  expect(tool.scope_id).toBe('project_site_chat');
  // The extraction after the turn, as the turn starts it.
  const scope = { id: 'project_site_chat' } as TurnToolScope;
  await (service as unknown as { extractKnowledge(user: string, reply: string, scope?: TurnToolScope | null): Promise<void> })
    .extractKnowledge('remind me to send the report at five', 'I will send the report at five.', scope);

  const rows = getDb().query('SELECT id, scope_id FROM commitments').all() as { id: string; scope_id: string | null }[];
  expect(rows).toEqual([{ id: tool.id, scope_id: 'project_site_chat' }]);
});
