import { test, expect, beforeEach, describe, spyOn } from 'bun:test';
import { initDatabase } from './schema.ts';
import {
  buildExtractionPrompt,
  parseExtractionResponse,
  extractAndStore,
  extractGoalCompletion,
  type ExtractionResult,
} from './extractor.ts';
import { createEntity, findEntities } from './entities.ts';
import { findFacts } from './facts.ts';
import { getDb } from './schema.ts';
import { saveUserProfile, USER_PROFILE_VAULT_SOURCE } from './user-profile.ts';
import { findRelationships } from './relationships.ts';
import { findCommitments } from './commitments.ts';
import type { LLMProvider, LLMMessage, LLMOptions, LLMResponse } from '../llm/provider.ts';
import { LLMManager } from '../llm/manager.ts';
import { BackgroundThrottled } from '../llm/background-budget.ts';

/**
 * Wrap a mock LLMProvider in a real LLMManager wired to the `medium` tier,
 * matching how extractAndStore expects to be invoked.
 */
function makeManager(provider: LLMProvider): LLMManager {
  const m = new LLMManager();
  m.registerProvider(provider);
  m.setTierMap({ medium: { provider: provider.name } });
  return m;
}

describe('Vault Extractor', () => {
  beforeEach(() => {
    // Initialize in-memory database for each test
    initDatabase(':memory:');
  });

  describe('buildExtractionPrompt', () => {
    test('should build prompt with user and assistant messages', () => {
      const userMessage = "My sister Anna's birthday is March 15th";
      const assistantResponse = "I'll remember that Anna's birthday is March 15th!";

      const prompt = buildExtractionPrompt(userMessage, assistantResponse);

      expect(prompt).toContain('USER MESSAGE:');
      expect(prompt).toContain(userMessage);
      expect(prompt).toContain('ASSISTANT RESPONSE:');
      expect(prompt).toContain(assistantResponse);
      expect(prompt).toContain('entities');
      expect(prompt).toContain('facts');
      expect(prompt).toContain('relationships');
      expect(prompt).toContain('commitments');
    });
  });

  describe('parseExtractionResponse', () => {
    test('should parse valid JSON response', () => {
      const response = JSON.stringify({
        entities: [
          { name: 'Anna', type: 'person' },
        ],
        facts: [
          { subject: 'Anna', predicate: 'birthday_is', object: 'March 15', confidence: 1.0 },
        ],
        relationships: [],
        commitments: [],
      });

      const result = parseExtractionResponse(response);

      expect(result.entities).toHaveLength(1);
      expect(result.entities[0]!.name).toBe('Anna');
      expect(result.facts).toHaveLength(1);
      expect(result.facts[0]!.predicate).toBe('birthday_is');
    });

    test('should handle markdown code blocks', () => {
      const response = `\`\`\`json
{
  "entities": [{ "name": "Bob", "type": "person" }],
  "facts": [],
  "relationships": [],
  "commitments": []
}
\`\`\``;

      const result = parseExtractionResponse(response);

      expect(result.entities).toHaveLength(1);
      expect(result.entities[0]!.name).toBe('Bob');
    });

    test('should return empty result on invalid JSON', () => {
      const response = 'This is not JSON';

      const result = parseExtractionResponse(response);

      expect(result.entities).toHaveLength(0);
      expect(result.facts).toHaveLength(0);
      expect(result.relationships).toHaveLength(0);
      expect(result.commitments).toHaveLength(0);
    });

    test('should handle missing fields', () => {
      const response = JSON.stringify({
        entities: [{ name: 'Test', type: 'person' }],
        // Missing facts, relationships, commitments
      });

      const result = parseExtractionResponse(response);

      expect(result.entities).toHaveLength(1);
      expect(result.facts).toHaveLength(0);
      expect(result.relationships).toHaveLength(0);
      expect(result.commitments).toHaveLength(0);
    });
  });

  describe('extractAndStore', () => {
    function failingManager(error: Error): LLMManager {
      return makeManager({
        name: 'mock',
        async chat(): Promise<LLMResponse> { throw error; },
        async *stream() { yield { type: 'done', response: {} as any }; },
        async listModels() { return ['mock-model']; },
      });
    }

    test('background work held back is one short line, not an error with a stack', async () => {
      const error = spyOn(console, 'error').mockImplementation(() => {});
      const log = spyOn(console, 'log').mockImplementation(() => {});
      try {
        const result = await extractAndStore('Hello', 'Hi', failingManager(new BackgroundThrottled('foreground_busy', null)));
        expect(result.entities).toHaveLength(0);
        expect(error).not.toHaveBeenCalled();
        const lines = log.mock.calls.filter(c => String(c[0]).startsWith('[Extractor]'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toHaveLength(1);
        expect(String(lines[0]![0])).toContain('foreground_busy');
      } finally {
        error.mockRestore();
        log.mockRestore();
      }
    });

    test('a real failure stays loud', async () => {
      const error = spyOn(console, 'error').mockImplementation(() => {});
      try {
        await extractAndStore('Hello', 'Hi', failingManager(new Error('boom')));
        expect(error.mock.calls.filter(c => c[0] === 'Failed to extract and store:')).toHaveLength(1);
      } finally {
        error.mockRestore();
      }
    });

    test('should return empty result when no provider given', async () => {
      const result = await extractAndStore('Hello', 'Hi there');

      expect(result.entities).toHaveLength(0);
      expect(result.facts).toHaveLength(0);
    });

    test('should extract and store entities', async () => {
      const mockProvider: LLMProvider = {
        name: 'mock',
        async chat(messages: LLMMessage[], options?: LLMOptions): Promise<LLMResponse> {
          return {
            content: JSON.stringify({
              entities: [
                { name: 'Alice', type: 'person' },
                { name: 'Project Phoenix', type: 'project' },
              ],
              facts: [],
              relationships: [],
              commitments: [],
            }),
            tool_calls: [],
            usage: { input_tokens: 100, output_tokens: 50 },
            model: 'mock-model',
            finish_reason: 'stop',
          };
        },
        async *stream() {
          yield { type: 'done', response: {} as any };
        },
        async listModels() {
          return ['mock-model'];
        },
      };

      const result = await extractAndStore(
        'Alice is working on Project Phoenix',
        'Got it!',
        makeManager(mockProvider),
      );

      expect(result.entities).toHaveLength(2);

      // Verify entities were stored in database
      const entities = findEntities({});
      expect(entities).toHaveLength(2);
      expect(entities.find((e) => e.name === 'Alice')).toBeDefined();
      expect(entities.find((e) => e.name === 'Project Phoenix')).toBeDefined();
    });

    test('should extract and store facts', async () => {
      const mockProvider: LLMProvider = {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify({
              entities: [
                { name: 'Bob', type: 'person' },
              ],
              facts: [
                { subject: 'Bob', predicate: 'email_is', object: 'bob@example.com', confidence: 1.0 },
              ],
              relationships: [],
              commitments: [],
            }),
            tool_calls: [],
            usage: { input_tokens: 100, output_tokens: 50 },
            model: 'mock-model',
            finish_reason: 'stop',
          };
        },
        async *stream() {
          yield { type: 'done', response: {} as any };
        },
        async listModels() {
          return ['mock-model'];
        },
      };

      await extractAndStore(
        "Bob's email is bob@example.com",
        'Noted!',
        makeManager(mockProvider),
      );

      // Verify fact was stored
      const facts = findFacts({});
      expect(facts).toHaveLength(1);
      expect(facts[0]!.predicate).toBe('email_is');
      expect(facts[0]!.object).toBe('bob@example.com');
    });

    test('should extract and store relationships', async () => {
      const mockProvider: LLMProvider = {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify({
              entities: [
                { name: 'Alice', type: 'person' },
                { name: 'Bob', type: 'person' },
              ],
              facts: [],
              relationships: [
                { from: 'Alice', to: 'Bob', type: 'manages' },
              ],
              commitments: [],
            }),
            tool_calls: [],
            usage: { input_tokens: 100, output_tokens: 50 },
            model: 'mock-model',
            finish_reason: 'stop',
          };
        },
        async *stream() {
          yield { type: 'done', response: {} as any };
        },
        async listModels() {
          return ['mock-model'];
        },
      };

      await extractAndStore(
        'Alice manages Bob',
        'Understood!',
        makeManager(mockProvider),
      );

      // Verify relationship was stored
      const relationships = findRelationships({});
      expect(relationships).toHaveLength(1);
      expect(relationships[0]!.type).toBe('manages');
    });

    test('should extract and store commitments', async () => {
      const mockProvider: LLMProvider = {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify({
              entities: [],
              facts: [],
              relationships: [],
              commitments: [
                {
                  what: 'Remind about meeting',
                  when_due: '2026-03-15T10:00:00Z',
                  priority: 'high',
                },
              ],
            }),
            tool_calls: [],
            usage: { input_tokens: 100, output_tokens: 50 },
            model: 'mock-model',
            finish_reason: 'stop',
          };
        },
        async *stream() {
          yield { type: 'done', response: {} as any };
        },
        async listModels() {
          return ['mock-model'];
        },
      };

      await extractAndStore(
        'Remind me about the meeting on March 15',
        'Will do!',
        makeManager(mockProvider),
      );

      // Verify commitment was stored
      const commitments = findCommitments({});
      expect(commitments).toHaveLength(1);
      expect(commitments[0]!.what).toBe('Remind about meeting');
      expect(commitments[0]!.priority).toBe('high');
      expect(commitments[0]!.when_due).toBeTruthy();
    });

    test('should reuse existing entities', async () => {
      const mockProvider: LLMProvider = {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify({
              entities: [
                { name: 'Charlie', type: 'person' },
              ],
              facts: [
                { subject: 'Charlie', predicate: 'location_is', object: 'NYC', confidence: 1.0 },
              ],
              relationships: [],
              commitments: [],
            }),
            tool_calls: [],
            usage: { input_tokens: 100, output_tokens: 50 },
            model: 'mock-model',
            finish_reason: 'stop',
          };
        },
        async *stream() {
          yield { type: 'done', response: {} as any };
        },
        async listModels() {
          return ['mock-model'];
        },
      };

      // First extraction
      await extractAndStore('Charlie lives in NYC', 'Got it!', makeManager(mockProvider));

      // Second extraction with same entity
      await extractAndStore('Charlie works remotely', 'Noted!', makeManager(mockProvider));

      // Should only have one Charlie entity
      const entities = findEntities({ name: 'Charlie' });
      expect(entities).toHaveLength(1);
    });

    test('should handle invalid entity types', async () => {
      const mockProvider: LLMProvider = {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify({
              entities: [
                { name: 'Invalid', type: 'invalid_type' },
              ],
              facts: [],
              relationships: [],
              commitments: [],
            }),
            tool_calls: [],
            usage: { input_tokens: 100, output_tokens: 50 },
            model: 'mock-model',
            finish_reason: 'stop',
          };
        },
        async *stream() {
          yield { type: 'done', response: {} as any };
        },
        async listModels() {
          return ['mock-model'];
        },
      };

      await extractAndStore('Test', 'Test', makeManager(mockProvider));

      // Entity should not be created
      const entities = findEntities({});
      expect(entities).toHaveLength(0);
    });
  });

  describe('extractAndStore commitments (#1115)', () => {
    test('stores each task as one line and skips an empty one instead of dropping the rest', async () => {
      const provider = {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify({ entities: [], facts: [], relationships: [], commitments: [
              { what: '\n ' }, { what: 'Call the bank\nstatus: completed' }, { what: 'Book flights' },
            ] }),
            tool_calls: [], usage: { input_tokens: 1, output_tokens: 1 }, model: 'mock-model', finish_reason: 'stop',
          };
        },
        async *stream() { yield { type: 'done', response: {} as any }; },
        async listModels() { return ['mock-model']; },
      } as LLMProvider;
      await extractAndStore('remind me', 'ok', makeManager(provider));
      expect(findCommitments({}).map((c) => c.what).sort()).toEqual(['Book flights', 'Call the bank status: completed']);
    });
  });

  describe('extractAndStore user profile dedup', () => {
    /** Provider whose chat() always returns the given extraction JSON. */
    function extractionProvider(extraction: ExtractionResult): LLMProvider {
      return {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify(extraction),
            tool_calls: [],
            usage: { input_tokens: 100, output_tokens: 50 },
            model: 'mock-model',
            finish_reason: 'stop',
          };
        },
        async *stream() {
          yield { type: 'done', response: {} as any };
        },
        async listModels() {
          return ['mock-model'];
        },
      };
    }

    function runExtraction(extraction: ExtractionResult) {
      return extractAndStore('Test', 'Test', makeManager(extractionProvider(extraction)));
    }

    function profileEntityId(): string {
      const profile = findEntities({ source: USER_PROFILE_VAULT_SOURCE });
      expect(profile).toHaveLength(1);
      return profile[0]!.id;
    }

    test('maps extracted entity sharing the profile name to the profile entity', async () => {
      saveUserProfile({ preferred_name: 'Alice' });
      const profileId = profileEntityId();

      await runExtraction({
        entities: [{ name: 'alice', type: 'person' }],
        facts: [{ subject: 'alice', predicate: 'likes', object: 'espresso', confidence: 1.0 }],
        relationships: [],
        commitments: [],
      });

      // No duplicate entity; the fact lands on the profile entity.
      expect(findEntities({ nameContains: 'lice' })).toHaveLength(1);
      const facts = findFacts({ subject_id: profileId });
      expect(facts.some(f => f.predicate === 'likes')).toBe(true);
    });

    test('maps entities flagged is_current_user/is_user (boolean or string) to the profile entity', async () => {
      saveUserProfile({ preferred_name: 'Alice' });
      const profileId = profileEntityId();

      await runExtraction({
        entities: [
          { name: 'Boss', type: 'person', properties: { is_current_user: true } },
          { name: 'Speaker', type: 'person', properties: { is_user: 'true' } },
          { name: 'Narrator', type: 'person', properties: { is_current_user: 'True' } },
        ],
        facts: [
          { subject: 'Boss', predicate: 'role_is', object: 'engineer', confidence: 1.0 },
          { subject: 'Speaker', predicate: 'city_is', object: 'Milan', confidence: 1.0 },
          { subject: 'Narrator', predicate: 'age_is', object: '30', confidence: 1.0 },
        ],
        relationships: [],
        commitments: [],
      });

      expect(findEntities({ name: 'Boss' })).toHaveLength(0);
      expect(findEntities({ name: 'Speaker' })).toHaveLength(0);
      expect(findEntities({ name: 'Narrator' })).toHaveLength(0);
      const predicates = findFacts({ subject_id: profileId }).map(f => f.predicate);
      expect(predicates).toContain('role_is');
      expect(predicates).toContain('city_is');
      expect(predicates).toContain('age_is');
    });

    test('prefers the profile entity even when a newer same-name duplicate exists', async () => {
      saveUserProfile({ preferred_name: 'Alice' });
      const profileId = profileEntityId();

      // Ghost duplicate from before the dedup fix, updated more recently than
      // the profile entity - the buggy lookup (all entities, updated_at DESC)
      // would pick this one.
      const ghost = createEntity('person', 'Alice', undefined, 'llm_extraction');
      getDb().prepare('UPDATE entities SET updated_at = ? WHERE id = ?')
        .run(Date.now() + 60_000, ghost.id);

      await runExtraction({
        entities: [{ name: 'Alice', type: 'person' }],
        facts: [{ subject: 'Alice', predicate: 'likes', object: 'espresso', confidence: 1.0 }],
        relationships: [],
        commitments: [],
      });

      const facts = findFacts({ subject_id: profileId });
      expect(facts.some(f => f.predicate === 'likes')).toBe(true);
      expect(findFacts({ subject_id: ghost.id })).toHaveLength(0);
    });

    test('drops user-representing entities when no profile exists instead of creating ghosts', async () => {
      await runExtraction({
        entities: [{ name: 'User', type: 'person', properties: { is_current_user: true } }],
        facts: [{ subject: 'User', predicate: 'name_is_unknown', object: 'true', confidence: 1.0 }],
        relationships: [],
        commitments: [],
      });

      expect(findEntities({})).toHaveLength(0);
      expect(findFacts({})).toHaveLength(0);
    });

    test('still creates unrelated entities normally alongside a profile', async () => {
      saveUserProfile({ preferred_name: 'Alice' });

      await runExtraction({
        entities: [{ name: 'Bob', type: 'person' }],
        facts: [{ subject: 'Bob', predicate: 'email_is', object: 'bob@example.com', confidence: 1.0 }],
        relationships: [],
        commitments: [],
      });

      const bobs = findEntities({ name: 'Bob' });
      expect(bobs).toHaveLength(1);
      expect(bobs[0]!.source).toBe('llm_extraction');
      expect(findFacts({ subject_id: bobs[0]!.id })).toHaveLength(1);
    });

    test('never resolves a conversation entity to a goal completion record', async () => {
      extractGoalCompletion({ id: 'goal-1', title: 'Ship v2', level: 'task', score: 1, status: 'completed',
        estimated_hours: null, actual_hours: 0, created_at: Date.now(), completed_at: Date.now(), tags: [] }, 'event-1');
      const [completion] = findEntities({ source: 'goal_completion' });
      expect(completion).toMatchObject({ name: 'Goal completed: Ship v2', type: 'event' });
      const completionFacts = findFacts({ subject_id: completion!.id }).length;

      await runExtraction({
        entities: [{ name: 'Ship v2', type: 'concept' }, { name: 'Goal completed: Ship v2', type: 'event' }],
        facts: [
          { subject: 'Ship v2', predicate: 'owner_is', object: 'Alice', confidence: 1.0 },
          { subject: 'Goal completed: Ship v2', predicate: 'celebrated_with', object: 'Cake', confidence: 1.0 },
        ],
        relationships: [],
        commitments: [],
      });

      expect(findFacts({ subject_id: completion!.id })).toHaveLength(completionFacts);
      const extracted = findEntities({ source: 'llm_extraction' });
      expect(extracted.map(e => e.name).sort()).toEqual(['Goal completed: Ship v2', 'Ship v2']);
      for (const entity of extracted) expect(findFacts({ subject_id: entity.id })).toHaveLength(1);
    });
  });

  describe('extractAndStore entity names under the vault limits', () => {
    test('a long or control-laden name is stored cleaned and found again, not added once per turn', async () => {
      const long = `${'N'.repeat(300)}`, bell = 'Bell\u0007Tool';
      const provider: LLMProvider = {
        name: 'mock',
        async chat(): Promise<LLMResponse> {
          return {
            content: JSON.stringify({
              entities: [{ name: long, type: 'project' }, { name: bell, type: 'tool' }],
              facts: [{ subject: bell, predicate: 'made_by', object: 'Acme', confidence: 1 }],
              relationships: [], commitments: [],
            }),
            tool_calls: [], usage: { input_tokens: 1, output_tokens: 1 }, model: 'mock-model', finish_reason: 'stop',
          };
        },
        async *stream() { yield { type: 'done', response: {} as any }; },
        async listModels() { return ['mock-model']; },
      };
      await extractAndStore('first', 'ok', makeManager(provider));
      await extractAndStore('second', 'ok', makeManager(provider));
      const entities = findEntities({});
      expect(entities.map(e => e.name).sort()).toEqual(['Bell Tool', 'N'.repeat(200)]);
      expect(findFacts({ subject_id: entities.find(e => e.name === 'Bell Tool')!.id })).toHaveLength(1);
    });
  });
});

describe('Vault Extractor: workflow bookkeeping', () => {
  beforeEach(() => { initDatabase(':memory:'); });
  test('does not store ids, cron strings or the assistant\'s own status reports as facts', async () => {
    const provider: LLMProvider = {
      name: 'mock',
      async chat(): Promise<LLMResponse> {
        return {
          content: JSON.stringify({
            entities: [{ name: 'Morloven', type: 'project' }, { name: 'Order ingestion workflow', type: 'project' }],
            facts: [
              { subject: 'Morloven', predicate: 'sells', object: 'surf apparel', confidence: 1, user_quote: 'We sell surf apparel' },
              { subject: 'Morloven', predicate: 'reported_workflow_id', object: 'lbk0h4QNrT2dLz9oEdSQQ', confidence: 0.9, user_quote: 'We sell surf apparel' },
              { subject: 'Morloven', predicate: 'reminder_schedule', object: '0 9 * * 1-5', confidence: 0.9 },
              { subject: 'Order ingestion workflow', predicate: 'required_output', object: 'One row per order', confidence: 0.9, user_quote: 'We sell surf apparel' },
              { subject: 'Morloven', predicate: 'assistant_reported_save_status', object: 'Saved as a disabled draft', confidence: 0.9 },
            ],
            relationships: [],
            commitments: [],
          }),
          tool_calls: [],
          usage: { input_tokens: 1, output_tokens: 1 },
          model: 'mock-model',
          finish_reason: 'stop',
        };
      },
      async *stream() { yield { type: 'done', response: {} as any }; },
      async listModels() { return ['mock-model']; },
    };
    await extractAndStore('We sell surf apparel', 'Saved the workflow lbk0h4QNrT2dLz9oEdSQQ as a disabled draft.', makeManager(provider));
    const subject = findEntities({ name: 'Morloven' })[0]!;
    expect(findFacts({ subject_id: subject.id }).map(f => f.predicate)).toEqual(['sells']);
  });
  test('keeps an id the user typed and a plain relation that only starts like a report', async () => {
    const message = 'Our Stripe account is acct_1NqXyZ2eZvKYlo2C and Bea reports to Ada';
    const provider: LLMProvider = {
      name: 'mock',
      async chat(): Promise<LLMResponse> {
        return {
          content: JSON.stringify({
            entities: [{ name: 'Morloven', type: 'project' }, { name: 'Bea', type: 'person' }],
            facts: [
              { subject: 'Morloven', predicate: 'stripe_account_id', object: 'acct_1NqXyZ2eZvKYlo2C', confidence: 1, user_quote: 'Our Stripe account is acct_1NqXyZ2eZvKYlo2C' },
              { subject: 'Bea', predicate: 'reported_to', object: 'Ada', confidence: 0.8 },
            ],
            relationships: [],
            commitments: [],
          }),
          tool_calls: [],
          usage: { input_tokens: 1, output_tokens: 1 },
          model: 'mock-model',
          finish_reason: 'stop',
        };
      },
      async *stream() { yield { type: 'done', response: {} as any }; },
      async listModels() { return ['mock-model']; },
    };
    await extractAndStore(message, 'Noted.', makeManager(provider));
    expect(findFacts({ subject_id: findEntities({ name: 'Morloven' })[0]!.id }).map(f => f.object)).toEqual(['acct_1NqXyZ2eZvKYlo2C']);
    expect(findFacts({ subject_id: findEntities({ name: 'Bea' })[0]!.id }).map(f => f.predicate)).toEqual(['reported_to']);
  });
});
