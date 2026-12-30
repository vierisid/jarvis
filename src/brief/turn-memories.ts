import type { Database } from 'bun:sqlite';
import type { BriefTurnMemory } from './contracts.ts';
import type { MemoryStream } from './memory-stream.ts';
import type { ConversationRepository } from '../vault/conversation-lifecycle.ts';
import { turnSourceRef } from '../vault/extractor.ts';

/** How many of a conversation's latest finished turns are looked at. */
const TURNS = 100;

/**
 * What Pillow saved to memory from each turn of a chat. Read from the facts' own evidence, never kept a second
 * time: a fact the owner forgets, corrects or that the Memory page hides is gone from the chat as well.
 */
export class TurnMemories {
  constructor(private readonly db: Database, private readonly conversations: ConversationRepository,
    private readonly memory: Pick<MemoryStream, 'sentences'>) {}

  list(conversationId: string): BriefTurnMemory[] {
    this.conversations.get(conversationId);
    return this.read(conversationId, null);
  }
  saved(conversationId: string, turnId: string): boolean { return this.read(conversationId, turnId).length > 0; }

  private read(conversationId: string, turnId: string | null): BriefTurnMemory[] {
    const turns = this.db.query<{ turnId: string; input: string; reply: string }, [string, string | null, string | null, number]>(`
      SELECT t.turn_id AS turnId, t.input, m.content AS reply FROM brief_chat_turns t JOIN conversation_messages m ON m.id = t.assistant_message_id
      WHERE t.conversation_id = ? AND (? IS NULL OR t.turn_id = ?) AND t.state = 'completed'
      ORDER BY t.created_at DESC, t.turn_id LIMIT ?`).all(conversationId, turnId, turnId, TURNS);
    if (!turns.length) return [];
    const byRef = new Map(turns.map(turn => [turnSourceRef({ conversationId, turnId: turn.turnId }, turn.input, turn.reply), turn.turnId]));
    // Only the turn a fact was first recorded in saved it. A later mention is evidence, not a new memory.
    const rows = this.db.query<{ factId: string; ref: string; at: number }, [string]>(`
      SELECT f.id AS factId, e.source_ref AS ref, f.created_at AS at FROM fact_evidence e JOIN facts f ON f.id = e.fact_id
      WHERE e.source = 'llm_extraction' AND e.source_ref IN (SELECT value FROM json_each(?))
        AND e.recorded_at = f.created_at AND f.status != 'superseded'
      ORDER BY f.created_at, f.id`).all(JSON.stringify([...byRef.keys()]));
    const sentences = this.memory.sentences(rows.map(row => row.factId));
    return rows.flatMap(row => {
      const sentence = sentences.get(row.factId);
      return sentence ? [{ turnId: byRef.get(row.ref)!, factId: row.factId, sentence, at: row.at }] : [];
    });
  }
}
