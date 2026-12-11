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

/**
 * How far ahead of now a row may be stamped and still be believed. Further
 * than this, the clock was ahead when it was written (a wrong RTC, an NTP
 * fix, a VM resume): such a row would hold the cooldown and count until real
 * time caught up with it, so it is left out and pruned (review 7 V7).
 */
const FUTURE_SLACK_MS = 60_000;

export class VisionLedger {
  constructor(private db: () => Database, private now = Date.now) {
    this.db().run(`CREATE TABLE IF NOT EXISTS awareness_vision_calls (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL
    )`);
    this.db().run('CREATE INDEX IF NOT EXISTS idx_awareness_vision_calls_at ON awareness_vision_calls(at)');
  }

  /** Record a granted call; the id gives it back (release). */
  record(at: number, kind: VisionKind): number {
    this.db().run('DELETE FROM awareness_vision_calls WHERE at <= ? OR at > ?', [this.now() - KEEP_MS, this.now() + FUTURE_SLACK_MS]);
    return Number(this.db().run('INSERT INTO awareness_vision_calls(at, kind) VALUES (?, ?)', [at, kind]).lastInsertRowid);
  }

  /**
   * A call granted but never made (its image could not be fetched, or nothing
   * was sent). By id and stamp: a row id can be reused once its row is gone
   * (no AUTOINCREMENT, and record() prunes future rows), and a release must
   * not delete the later claim's row (review 7b X3).
   */
  release(id: number, at: number): void {
    this.db().run('DELETE FROM awareness_vision_calls WHERE id = ? AND at = ?', [id, at]);
  }

  /** The last call of any kind, and the last ambient one; 0 when none. */
  lastCalls(): { cloud: number; ambient: number } {
    const row = this.db().query<{ cloud: number | null; ambient: number | null }, [number]>(
      `SELECT MAX(at) AS cloud, MAX(CASE WHEN kind = 'ambient' THEN at END) AS ambient FROM awareness_vision_calls
      WHERE at <= ?`).get(this.now() + FUTURE_SLACK_MS);
    return { cloud: row?.cloud ?? 0, ambient: row?.ambient ?? 0 };
  }

  /** Calls granted after `since`. */
  countSince(since: number): number {
    return this.db().query<{ n: number }, [number, number]>('SELECT COUNT(*) AS n FROM awareness_vision_calls WHERE at > ? AND at <= ?')
      .get(since, this.now() + FUTURE_SLACK_MS)?.n ?? 0;
  }
}
