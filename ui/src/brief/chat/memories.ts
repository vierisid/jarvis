import { useEffect, useState } from 'react';
import type { BriefTurnMemory } from '../../../../src/brief/contracts';
import { useBriefConversation } from './provider';

const none: Readonly<Record<string, readonly BriefTurnMemory[]>> = {};

/** What Pillow saved to memory in the open chat, by the turn that saved it. */
export function useTurnMemories(): Readonly<Record<string, readonly BriefTurnMemory[]>> {
  const { client, state, status } = useBriefConversation();
  const id = state.activeId, ready = status.mode === 'scoped' && status.connected;
  const [loaded, setLoaded] = useState<{ id: string | null; turns: typeof none }>({ id: null, turns: none });
  useEffect(() => {
    if (!id || !ready) return;
    let latest = 0, over = false;
    const read = async () => {
      const request = ++latest;
      try {
        const memories = await client.listMemories(id);
        if (over || request !== latest) return;
        const turns: Record<string, BriefTurnMemory[]> = {};
        for (const memory of memories) (turns[memory.turnId] ??= []).push(memory);
        setLoaded({ id, turns });
      } catch { /* What is shown stays; the next save or reconnect reads again. */ }
    };
    void read();
    const stop = client.onMemory(changed => { if (changed === id) void read(); });
    return () => { over = true; stop(); };
  }, [client, id, ready]);
  return loaded.id === id ? loaded.turns : none;
}
