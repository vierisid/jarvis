/**
 * Vision Ledger: the awareness vision calls granted, kept in the database.
 *
 * The escalation gate (intelligence.ts) holds its cooldowns in memory, so a
 * brain restart reopened them: every fresh brain's first capture counted as
 * an app switch and bought a vision call (6 of 11 in the Windows test of
 * 11 Dec 2026, owner decision AW1). The gate now reads its last call times
 * from here when it starts, and writes each claim here.
 */

import type { Database } from 'bun:sqlite';

export type VisionKind = 'ambient' | 'signal';

/** How long rows are kept: the longest window anything reads, with room. */
const KEEP_MS = 2 * 86_400_000;

export class VisionLedger {
  constructor(private db: () => Database, private now = Date.now) {
    this.db().run(`CREATE TABLE IF NOT EXISTS awareness_vision_calls (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL
    )`);
    this.db().run('CREATE INDEX IF NOT EXISTS idx_awareness_vision_calls_at ON awareness_vision_calls(at)');
  }

  /** Record a granted call; the id gives it back (release). */
  record(at: number, kind: VisionKind): number {
    this.db().run('DELETE FROM awareness_vision_calls WHERE at <= ?', [this.now() - KEEP_MS]);
    return Number(this.db().run('INSERT INTO awareness_vision_calls(at, kind) VALUES (?, ?)', [at, kind]).lastInsertRowid);
  }

  /** A call granted but never made (its image could not be fetched). */
  release(id: number): void {
    this.db().run('DELETE FROM awareness_vision_calls WHERE id = ?', [id]);
  }

  /** The last call of any kind, and the last ambient one; 0 when none. */
  lastCalls(): { cloud: number; ambient: number } {
    const row = this.db().query<{ cloud: number | null; ambient: number | null }, []>(
      `SELECT MAX(at) AS cloud, MAX(CASE WHEN kind = 'ambient' THEN at END) AS ambient FROM awareness_vision_calls`).get();
    return { cloud: row?.cloud ?? 0, ambient: row?.ambient ?? 0 };
  }

  /** Calls granted after `since`. */
  countSince(since: number): number {
    return this.db().query<{ n: number }, [number]>('SELECT COUNT(*) AS n FROM awareness_vision_calls WHERE at > ?').get(since)?.n ?? 0;
  }
}
