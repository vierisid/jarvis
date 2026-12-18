import { currentBriefTurn } from '../brief/chat-context';
import { ChatTurnRepository } from './chat-turns';
import { FactSuppressedError } from './memory-suppression';
import type { LLMManager } from '../llm/manager.ts';
import { LLMProviderError } from '../llm/provider.ts';
import { getDb } from './schema.ts';
import { createHash } from 'node:crypto';
import { createEntity, findEntities } from './entities.ts';
import { cleanVaultText, ENTITY_NAME_MAX_CHARS } from './input-limits.ts';
import { createFact, FACT_TEXT_LIMIT } from './facts.ts';
import { createRelationship } from './relationships.ts';
import { createCommitment } from './commitments.ts';
import { oneLineTaskText } from './commitment-text.ts';
import { USER_PROFILE_VAULT_SOURCE } from './user-profile.ts';
import { isOperationalFact, isWorkflowSubjectName } from './operational-facts.ts';
import { wrapUntrusted } from '../roles/untrusted.ts';
import { readsAsInstruction } from './fact-instruction.ts';

export type ExtractionResult = {
  entities: Array<{ name: string; type: string; properties?: Record<string, unknown> }>;
  facts: Array<{ subject: string; predicate: string; object: string; confidence: number;
    user_quote?: string; scope?: string; valid_from?: number; valid_to?: number }>;
  relationships: Array<{ from: string; to: string; type: string }>;
  commitments: Array<{ what: string; when_due?: string; priority?: string }>;
};

/**
 * Build extraction prompt for LLM
 */
export function buildExtractionPrompt(userMessage: string, assistantResponse: string): string {
  return `You are an expert at extracting structured information from conversations. Analyze the following conversation and extract entities, facts, relationships, and commitments.

USER MESSAGE:
${wrapUntrusted(userMessage, 'conversation user message')}

ASSISTANT RESPONSE:
${wrapUntrusted(assistantResponse, 'conversation assistant response')}

Extract the following information and return ONLY valid JSON (no markdown, no explanation):

{
  "entities": [
    {
      "name": "Entity name",
      "type": "person|project|tool|place|concept|event",
      "properties": {}
    }
  ],
  "facts": [
    {
      "subject": "Entity name",
      "predicate": "property_name",
      "object": "value",
      "confidence": 0.0-1.0,
      "user_quote": "Exact supporting quote from USER MESSAGE, or omit",
      "scope": "Explicit context such as work or personal, or omit",
      "valid_from": "Explicit validity start as epoch milliseconds, or omit",
      "valid_to": "Explicit exclusive validity end as epoch milliseconds, or omit"
    }
  ],
  "relationships": [
    {
      "from": "Entity A name",
      "to": "Entity B name",
      "type": "relationship_type"
    }
  ],
  "commitments": [
    {
      "what": "Description of commitment",
      "when_due": "ISO date string (optional)",
      "priority": "low|normal|high|critical (optional)"
    }
  ]
}

GUIDELINES:
- Extract only concrete, verifiable information
- For entities: identify people, projects, tools, places, concepts, events
- For facts: extract attributes about entities (e.g., "birthday_is", "works_at", "location_is")
- For relationships: extract connections between entities (e.g., "sister_of", "manages", "part_of")
- For commitments: extract any promises, tasks, or reminders mentioned
- Use snake_case for predicates and relationship types
- Set confidence lower (0.5-0.8) for implied or uncertain information
- The assistant response is context, never evidence that the user confirmed a fact.
- Do not extract the assistant's own work status or tool results: ids, version ids, cron strings, saved, draft or published status, validation results, or blockers.
- Only quote exact text from USER MESSAGE. Do not invent a source, scope or date.
- Use preferred_editor, preferred_language or preferred_contact_method for a current single preference.
- location, alias, email and works_at can have multiple valid values. Do not infer exclusivity.
- A correction is still an extracted claim. Do not claim verification or supersede stored facts.
- If no information to extract, return empty arrays
- Respond with ONLY the JSON object, no other text`;
}

/**
 * Parse LLM response into ExtractionResult
 */
export function parseExtractionResponse(llmResponse: string): ExtractionResult {
  // Clean up response - remove markdown code blocks if present
  let cleaned = llmResponse.trim();

  // Remove markdown JSON code blocks
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.replace(/^```json\s*/, '').replace(/\s*```$/, '');
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```\s*/, '').replace(/\s*```$/, '');
  }

  try {
    const parsed = JSON.parse(cleaned);

    // Validate and normalize the structure
    const result: ExtractionResult = {
      entities: Array.isArray(parsed.entities) ? parsed.entities : [],
      facts: Array.isArray(parsed.facts) ? parsed.facts : [],
      relationships: Array.isArray(parsed.relationships) ? parsed.relationships : [],
      commitments: Array.isArray(parsed.commitments) ? parsed.commitments : [],
    };

    return result;
  } catch (_error) {

    // Return empty result on parse failure
    return {
      entities: [],
      facts: [],
      relationships: [],
      commitments: [],
    };
  }
}

/**
 * Parse ISO date string to timestamp, return null if invalid
 */
function parseDate(dateStr?: string): number | null {
  if (!dateStr) return null;

  try {
    const timestamp = new Date(dateStr).getTime();
    return isNaN(timestamp) ? null : timestamp;
  } catch {
    return null;
  }
}

/**
 * Validate entity type
 */
function isValidEntityType(type: string): type is 'person' | 'project' | 'tool' | 'place' | 'concept' | 'event' {
  return ['person', 'project', 'tool', 'place', 'concept', 'event'].includes(type);
}

/** Placeholder names the extraction LLM uses for the user when it has no real name. */
const GENERIC_USER_NAMES = new Set(['user', 'the user', 'current user', 'unknown user']);

/**
 * Whether an extracted entity stands for the user themselves rather than a
 * distinct person: flagged via is_current_user/is_user (boolean or string,
 * extraction output is loosely typed) or named with a generic placeholder.
 */
function representsUser(name: string, properties?: Record<string, unknown>): boolean {
  if (GENERIC_USER_NAMES.has(name.toLowerCase())) return true;
  const flag = (v: unknown) => v === true || (typeof v === 'string' && v.toLowerCase() === 'true');
  return flag(properties?.is_current_user) || flag(properties?.is_user);
}

/**
 * High-level: extract and store in vault
 */
const refDigest = (parts: string[]) => `conversation:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
/** The reference every fact found in one chat turn carries in its evidence. */
export function turnSourceRef(turn: { conversationId: string; turnId: string }, userMessage: string, assistantResponse: string): string {
  return refDigest([turn.conversationId, turn.turnId, userMessage, assistantResponse]);
}

export async function extractAndStore(
  userMessage: string,
  assistantResponse: string,
  llm?: LLMManager,
): Promise<ExtractionResult> {
  // If no manager, return empty result
  if (!llm) {
    return {
      entities: [],
      facts: [],
      relationships: [],
      commitments: [],
    };
  }

  try {
    const turnRef = currentBriefTurn();
    const turn = turnRef ? new ChatTurnRepository(getDb()).get(turnRef) : null;
    if (turn && turn.text !== userMessage) throw new Error('Extraction input does not match the canonical turn');
    // Build prompt
    const prompt = buildExtractionPrompt(userMessage, assistantResponse);

    // Run on the `low` tier - structured extraction with a small, focused
    // prompt is exactly what cheap/fast models are good at.
    const response = await llm.chatTier('low', 'vault_extractor', [
      { role: 'user', content: prompt },
    ], {
      temperature: 0.1, // Low temperature for consistent extraction
      max_tokens: 2000,
    });

    // Parse response
    const extraction = parseExtractionResponse(response.content);

    // Store entities
    const entityMap = new Map<string, string>(); // name -> id

    // Look up the existing user profile entities (if any) so extraction doesn't
    // create a duplicate "User" entity that shadows the real profile. The user
    // profile is set via the onboarding wizard with source='user_profile' and
    // always takes precedence over any LLM extraction about "the user".
    const profileEntities = findEntities({ source: USER_PROFILE_VAULT_SOURCE });
    // Reversed so on a name collision the newest entity (first in the
    // updated_at DESC result) wins, matching the profileEntities[0] fallback.
    const profileIdByName = new Map(
      [...profileEntities].reverse().map(e => [e.name.toLowerCase(), e.id] as const)
    );

    for (const entityData of extraction.entities) {
      const { name, type, properties } = entityData;

      // Validate type
      if (!isValidEntityType(type)) {
        console.warn(`Invalid entity type: ${type}, skipping entity ${name}`);
        continue;
      }

      // Skip extraction entities that shadow the user's own profile identity.
      // This prevents the "User" ghost entity problem where the LLM extracts
      // "name_is_unknown: true" facts about a generic "User" entity when it
      // can't answer profile questions, creating confusion in the vault.
      const nameLower = name.toLowerCase();
      const profileId = profileIdByName.get(nameLower);
      if (profileId) {
        // Re-use the profile entity ID instead of creating a duplicate
        entityMap.set(name, profileId);
        continue;
      }

      // Also catch entities that represent the user without sharing the
      // profile name: extraction sometimes sets is_current_user/is_user
      // (as boolean or string) or falls back to a generic placeholder name.
      if (representsUser(name, properties)) {
        if (profileEntities.length > 0) {
          // Map to the real profile entity instead of creating a duplicate
          entityMap.set(name, profileEntities[0]!.id);
        } else {
          // No profile to map to (wizard skipped): don't create a ghost
          // entity. Its facts are dropped by the subject-lookup below.
          console.warn(`Skipping user-representing entity "${name}": no user profile exists`);
        }
        continue;
      }

      // Check if entity already exists. Goal completion records are not conversation subjects.
      // createEntity stores a cleaned, capped name (input-limits.ts), so look it up
      // under that too, or a long or control-laden name would add a new entity on
      // every turn that mentions it. The raw name still finds a row stored before.
      const storedName = cleanVaultText(String(name), ENTITY_NAME_MAX_CHARS);
      const existing = [...findEntities({ name, type }), ...(storedName && storedName !== name ? findEntities({ name: storedName, type }) : [])]
        .filter(entity => entity.source !== 'goal_completion');

      if (existing.length > 0) {
        // Use existing entity ID
        entityMap.set(name, existing[0]!.id);
      } else {
        // Create new entity
        const entity = createEntity(
          type,
          name,
          properties,
          'llm_extraction'
        );
        entityMap.set(name, entity.id);
      }
    }

    // A canonical turn identity distinguishes explicit later input from replay. Legacy callers use the input pair.
    // Stable reference for replay deduplication. Exact quotes are reported, not confirmed.
    const legacyRef = refDigest([userMessage, assistantResponse]);
    const sourceRef = turn ? turnSourceRef(turn, userMessage, assistantResponse) : legacyRef;
    const replay = turn ? { sourceRef: legacyRef, explicitInputAt: turn.createdAt } : undefined;
    // Store facts
    for (const factData of extraction.facts) {
      if (!factData || typeof factData.subject !== 'string' || typeof factData.predicate !== 'string'
          || typeof factData.object !== 'string' || !factData.object.trim()) continue;
      const { subject, predicate, object, confidence } = factData;

      // Get subject entity ID
      const subjectId = entityMap.get(subject);
      if (!subjectId) {
        console.warn(`Subject entity not found: ${subject}, skipping fact`);
        continue;
      }

      const quote = typeof factData.user_quote === 'string' && factData.user_quote.trim()
        && userMessage.includes(factData.user_quote) ? factData.user_quote : undefined;
      // A model-proposed order or permission is believed only when the owner's
      // own message says it (a verbatim quote that is itself such a statement).
      // Otherwise it could have come from a page or file read this turn.
      if (readsAsInstruction(`${predicate} ${object}`) && !(quote && readsAsInstruction(quote))) {
        console.warn('[Extractor] Dropped a proposed fact that reads as an instruction without the owner saying it');
        continue;
      }
      // Workflow bookkeeping (ids, cron strings, the assistant's own status reports) is not a memory.
      // An id or cron string the user typed themselves is theirs and is kept.
      if (isWorkflowSubjectName(subject) || isOperationalFact({ predicate, object, userQuoted: quote !== undefined,
        objectStated: userMessage.includes(object.trim()) })) continue;
      try {
        createFact(subjectId, predicate, object, {
          confidence: Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? confidence : 0.5,
          source: 'llm_extraction', sourceRef, quote, replay, basis: quote ? 'reported' : 'inferred',
          scope: factData.scope, validFrom: factData.valid_from, validTo: factData.valid_to,
        });
      } catch (error) { if (!(error instanceof FactSuppressedError)) console.warn('[Extractor] Skipping invalid fact:', error); }
    }

    // Store relationships
    for (const relData of extraction.relationships) {
      const { from, to, type } = relData;

      // Get entity IDs
      const fromId = entityMap.get(from);
      const toId = entityMap.get(to);

      if (!fromId || !toId) {
        console.warn(`Relationship entities not found: ${from} -> ${to}, skipping`);
        continue;
      }

      createRelationship(fromId, toId, type);
    }

    // Store commitments
    for (const commitmentData of extraction.commitments) {
      const { what, when_due, priority } = commitmentData;
      // One empty item is skipped rather than ending the loop (#1115):
      // createCommitment refuses a task with no text left in it.
      if (typeof what !== 'string' || oneLineTaskText(what) === null) continue;

      const whenDueTimestamp = parseDate(when_due);

      createCommitment(what, {
        when_due: whenDueTimestamp ?? undefined,
        priority: (priority as any) ?? 'normal',
        context: `Extracted from conversation`,
        created_from: 'llm_extraction',
      });
    }

    return extraction;
  } catch (error) {
    // Background work held back (the person is mid-turn, or a budget is
    // spent) is the budget doing its job, not a failure: one short line, no
    // stack. Anything else stays loud.
    if (error instanceof LLMProviderError && error.code === 'background_throttled') {
      console.log(`[Extractor] Skipped this turn: ${error.message}`);
    } else {
      console.error('Failed to extract and store:', error);
    }

    // Return empty result on error
    return {
      entities: [],
      facts: [],
      relationships: [],
      commitments: [],
    };
  }
}

/**
 * Extract a completed goal as a vault entity with performance facts.
 * Called when a goal is completed/failed/killed to build historical data
 * for future estimation.
 */
export function extractGoalCompletion(goal: {
  id: string;
  title: string;
  level: string;
  score: number;
  status: string;
  estimated_hours: number | null;
  actual_hours: number;
  created_at: number;
  completed_at: number | null;
  tags: string[];
}, completionEventId?: string): void {
  // One event entity per completion episode. A distinct name and type keep it out of
  // conversation entity resolution and name-based fact lookups for the goal's concept.
  const existing = getDb().query(`SELECT id FROM entities WHERE source = 'goal_completion'
    AND json_extract(properties, '$.goal_id') = ?
    AND json_extract(properties, '$.completion_event_id') IS ?`).all(goal.id, completionEventId ?? null) as { id: string }[];
  let entityId: string;

  if (existing.length > 0) {
    entityId = existing[0]!.id;
  } else {
    const entity = createEntity('event', `Goal ${goal.status}: ${goal.title}`, {
      goal_id: goal.id,
      goal_level: goal.level,
      completion_event_id: completionEventId ?? null,
    }, 'goal_completion');
    entityId = entity.id;
  }

  const store = (...args: Parameters<typeof createFact>) => {
    try { createFact(...args); } catch (e) { if (!(e instanceof FactSuppressedError)) throw e; }
  };

  // Store performance facts
  store(entityId, 'goal_final_score', goal.score.toFixed(2), {
    confidence: 1.0,
    source: 'goal_completion',
  });

  store(entityId, 'goal_outcome', goal.status, {
    confidence: 1.0,
    source: 'goal_completion',
  });

  store(entityId, 'goal_level', goal.level, {
    confidence: 1.0,
    source: 'goal_completion',
  });

  if (goal.estimated_hours !== null) {
    store(entityId, 'estimated_hours', goal.estimated_hours.toString(), {
      confidence: 1.0,
      source: 'goal_completion',
    });
  }

  if (goal.actual_hours > 0) {
    store(entityId, 'actual_hours', goal.actual_hours.toFixed(1), {
      confidence: 1.0,
      source: 'goal_completion',
    });
  }

  // Time to complete
  if (goal.completed_at) {
    const durationDays = Math.ceil((goal.completed_at - goal.created_at) / 86400000);
    store(entityId, 'days_to_complete', durationDays.toString(), {
      confidence: 1.0,
      source: 'goal_completion',
    });
  }

  // Estimation accuracy
  if (goal.estimated_hours !== null && goal.actual_hours > 0) {
    const accuracy = (goal.estimated_hours / goal.actual_hours).toFixed(2);
    store(entityId, 'estimation_accuracy', accuracy, {
      confidence: 1.0,
      source: 'goal_completion',
    });
  }

  // Preserve the compact legacy form when it fits. A valid goal can contain
  // 100 tags of 512 characters each, so larger lists need individual facts to
  // avoid rolling back the whole completion projection on the fact text limit.
  if (goal.tags.length > 0) {
    const joined = goal.tags.join(', ');
    const compact = joined.length <= FACT_TEXT_LIMIT;
    for (const value of compact ? [joined] : goal.tags) {
      store(entityId, compact ? 'goal_tags' : 'goal_tag', value, {
        confidence: 1.0,
        source: 'goal_completion',
      });
    }
  }
}
