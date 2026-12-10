import { describe, expect, it, beforeEach } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initDatabase, closeDb } from '../vault/schema.ts';
import {
  setUsageDatabase,
  recordUsage,
  queryUsage,
  listUsageDistinctValues,
  localDateSql,
} from './usage.ts';
import type { Tier } from './tiers.ts';

function seed() {
  const samples: Array<{
    msAgo: number;
    tier: Tier;
    model: string;
    subsystem: string;
    provider: string;
    in: number;
    out: number;
    cacheRead?: number;
    cacheWrite?: number;
    latency: number;
    err?: string;
  }> = [
    { msAgo: 0,           tier: 'conversation', model: 'gpt-4o-mini',  subsystem: 'conv_orchestrator',   provider: 'openai',    in: 100, out: 50,  cacheRead: 60, latency: 800 },
    { msAgo: 60_000,      tier: 'medium',       model: 'claude-sonnet',subsystem: 'chat_orchestrator',   provider: 'anthropic', in: 500, out: 200, cacheRead: 300, cacheWrite: 150, latency: 2400 },
    { msAgo: 120_000,     tier: 'low',          model: 'llama3',       subsystem: 'voice_intent',        provider: 'ollama',    in: 200, out: 80,  latency: 5000 },
    { msAgo: 180_000,     tier: 'low',          model: 'llama3',       subsystem: 'vault_extractor',     provider: 'ollama',    in: 250, out: 100, latency: 4800 },
    { msAgo: 240_000,     tier: 'conversation', model: 'gpt-4o-mini',  subsystem: 'conv_orchestrator',   provider: 'openai',    in: 110, out: 55,  latency: 700, err: 'auth' },
    { msAgo: 8 * 86400000,tier: 'medium',       model: 'claude-sonnet',subsystem: 'task_research',       provider: 'anthropic', in: 800, out: 300, latency: 3500 }, // > 7 days ago
  ];
  for (const s of samples) {
    recordUsage({
      tier: s.tier,
      resolved_tier: s.tier,
      subsystem: s.subsystem,
      provider: s.provider,
      model: s.model,
      input_tokens: s.in,
      output_tokens: s.out,
      cache_read_input_tokens: s.cacheRead,
      cache_creation_input_tokens: s.cacheWrite,
      latency_ms: s.latency,
      error_code: s.err,
    });
  }
}

describe('queryUsage', () => {
  beforeEach(() => {
    closeDb();
    const db = initDatabase(':memory:');
    setUsageDatabase(() => db);
    seed();

    // Backdate rows so the timestamps span multiple periods.
    const now = Date.now();
    const offsets = [0, 60_000, 120_000, 180_000, 240_000, 8 * 86400000];
    for (let i = 0; i < offsets.length; i++) {
      db.run(`UPDATE llm_usage SET ts = ? WHERE id = ?`, [now - offsets[i]!, i + 1]);
    }
  });

  it('totals include all rows in the default 30-day window', () => {
    const r = queryUsage({}, 'model');
    expect(r.total.calls).toBe(6);
    expect(r.total.input_tokens).toBe(100 + 500 + 200 + 250 + 110 + 800);
    expect(r.total.errors).toBe(1);
  });

  it('totals and grouped rows include cache token sums', () => {
    const r = queryUsage({}, 'model');
    expect(r.total.cache_read_input_tokens).toBe(60 + 300);
    expect(r.total.cache_creation_input_tokens).toBe(150);

    const grouped = queryUsage({ providers: ['anthropic'] }, 'subsystem');
    const chatRow = grouped.rows.find((x) => x.key === 'chat_orchestrator');
    expect(chatRow?.cache_read_input_tokens).toBe(300);
    expect(chatRow?.cache_creation_input_tokens).toBe(150);
  });

  it('raw rows expose cache token columns (defaulting to 0)', () => {
    const r = queryUsage({ tiers: ['low'] }, 'none');
    expect(r.raw).toBeDefined();
    for (const row of r.raw!) {
      expect(row.cache_read_input_tokens).toBe(0);
      expect(row.cache_creation_input_tokens).toBe(0);
    }
  });

  it('filters by tier', () => {
    const r = queryUsage({ tiers: ['conversation'] }, 'model');
    expect(r.total.calls).toBe(2);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.key).toBe('gpt-4o-mini');
    expect(r.rows[0]!.calls).toBe(2);
  });

  it('filters by subsystem', () => {
    const r = queryUsage({ subsystems: ['voice_intent', 'vault_extractor'] }, 'subsystem');
    expect(r.total.calls).toBe(2);
    expect(r.rows.map((x) => x.key).sort()).toEqual(['vault_extractor', 'voice_intent']);
  });

  it('filters by date range', () => {
    const now = Date.now();
    // 7-day window excludes the 8-day-old row.
    const r = queryUsage({ fromMs: now - 7 * 86400000, toMs: now });
    expect(r.total.calls).toBe(5);
  });

  it('group by date returns one row per day', () => {
    const r = queryUsage({}, 'date');
    // Rows from today and 8 days ago should produce 2 distinct date buckets.
    expect(r.rows.length).toBeGreaterThanOrEqual(2);
  });

  it('errors_only=true returns only failures', () => {
    const r = queryUsage({ errorsOnly: true }, 'model');
    expect(r.total.calls).toBe(1);
    expect(r.total.errors).toBe(1);
  });

  it('group by none returns raw rows', () => {
    const r = queryUsage({ tiers: ['low'] }, 'none');
    expect(r.rows).toEqual([]);
    expect(r.raw).toBeDefined();
    expect(r.raw!.length).toBe(2);
    // Newest first
    expect(r.raw![0]!.ts).toBeGreaterThan(r.raw![1]!.ts);
  });

  it('listUsageDistinctValues returns sorted unique values', () => {
    const distinct = listUsageDistinctValues();
    expect(distinct.tiers).toEqual(['conversation', 'low', 'medium']);
    expect(distinct.models).toContain('claude-sonnet');
    expect(distinct.models).toContain('gpt-4o-mini');
    expect(distinct.subsystems).toContain('voice_intent');
    expect(distinct.providers.sort()).toEqual(['anthropic', 'ollama', 'openai']);
    expect(distinct.earliest_ts).toBeDefined();
    expect(distinct.latest_ts).toBeDefined();
  });

  it('returns empty result when DB has no rows', () => {
    closeDb();
    const db = initDatabase(':memory:');
    setUsageDatabase(() => db);
    const r = queryUsage({}, 'model');
    expect(r.total.calls).toBe(0);
    expect(r.rows).toEqual([]);
  });
});

describe('llm_usage cache column migration', () => {
  it('ALTER path adds cache columns to a legacy-shaped table and inserts succeed', async () => {
    const { Database } = await import('bun:sqlite');
    // mkdtemp, not a Date.now() filename: two runs in the same millisecond
    // would collide, and a crash left the stray .db behind. The whole dir goes
    // in the finally below.
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-usage-migration-'));
    const path = join(dir, 'usage.db');

    // Simulate a DB created before prompt caching landed: legacy llm_usage
    // without the cache columns.
    const legacy = new Database(path);
    legacy.run(`
      CREATE TABLE llm_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        tier TEXT NOT NULL,
        resolved_tier TEXT NOT NULL,
        subsystem TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        error_code TEXT
      )
    `);
    legacy.run(
      `INSERT INTO llm_usage (ts, tier, resolved_tier, subsystem, provider, model, input_tokens, output_tokens, latency_ms)
       VALUES (?, 'low', 'low', 'legacy', 'stub', 'stub', 10, 5, 100)`,
      [Date.now()],
    );
    legacy.close();

    closeDb();
    const db = initDatabase(path);
    setUsageDatabase(() => db);
    try {
      recordUsage({
        tier: 'low',
        resolved_tier: 'low',
        subsystem: 'post_migration',
        provider: 'stub',
        model: 'stub',
        input_tokens: 20,
        output_tokens: 10,
        cache_read_input_tokens: 15,
        cache_creation_input_tokens: 5,
        latency_ms: 50,
      });
      const r = queryUsage({}, 'subsystem');
      expect(r.total.calls).toBe(2);
      expect(r.total.cache_read_input_tokens).toBe(15);
      expect(r.total.cache_creation_input_tokens).toBe(5);
      // Legacy row reads back with defaulted cache columns.
      const legacyRow = r.rows.find((x) => x.key === 'legacy');
      expect(legacyRow?.cache_read_input_tokens).toBe(0);
    } finally {
      closeDb();
      setUsageDatabase(() => null);
      rmSync(dir, { recursive: true, force: true });
    }
    // 30s, explicit. This test runs ~50ms locally (loaded or not) but timed out
    // at bun's default 5s on a CI runner: unlike its siblings it opens a REAL
    // on-disk SQLite database and runs the full schema migration through it, so
    // it is at the mercy of the runner's disk rather than its CPU. The budget is
    // for a stalled fsync, not for slow logic — if this ever approaches 30s,
    // something is genuinely wrong rather than merely slow.
  }, 30_000);
});

describe('recordUsage resilience', () => {
  it('swallows a throwing resolver (mirrors production "() => getDb()" with no DB initialized)', () => {
    // The production wiring uses `() => getDb()` which throws when the DB
    // isn't initialized. recordUsage MUST stay best-effort and not propagate
    // - otherwise every chatTier/streamTier call in a test that didn't init
    // the DB would crash. Regression for the CI failure we hit on the first
    // pass of realtime usage tracking.
    closeDb();
    setUsageDatabase(() => { throw new Error('Database not initialized'); });

    // Silence the expected "[LLMUsage] Failed to record usage" warning; the
    // assertion below proves the swallow path fired, not the log line.
    const origWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => warnings.push(args);
    try {
      expect(() => recordUsage({
        tier: 'low',
        resolved_tier: 'low',
        subsystem: 'test',
        provider: 'stub',
        model: 'stub',
        input_tokens: 1,
        output_tokens: 1,
        latency_ms: 1,
      })).not.toThrow();
    } finally {
      console.warn = origWarn;
      // Reset to a no-op so the resolver doesn't leak into other test files.
      setUsageDatabase(() => null);
    }
    expect(warnings.length).toBe(1);
    expect(String(warnings[0]![0])).toContain('Failed to record usage');
  });
});

// Review 3 H3: the day buckets follow the process zone (the owner's, set at
// daemon start), which SQLite's 'localtime' does not see.
describe('usage day buckets', () => {
  it('count days in the process zone, across a change of the clock', () => {
    const was = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      closeDb();
      const db = initDatabase(':memory:');
      setUsageDatabase(() => db);
      const at = [
        Date.UTC(2026, 11, 10, 3, 0), // 9 Dec, 22:00 in New York (winter, UTC-5)
        Date.UTC(2026, 11, 10, 6, 0), // 10 Dec, 01:00 in New York
        Date.UTC(2026, 6, 10, 3, 30), // 9 Jul, 23:30 in New York (summer, UTC-4)
        Date.UTC(2026, 6, 10, 4, 30), // 10 Jul, 00:30 in New York
      ];
      for (const ts of at) {
        recordUsage({ tier: 'low', resolved_tier: 'low', subsystem: 's', provider: 'p', model: 'm', input_tokens: 1, output_tokens: 1, latency_ms: 1 });
        db.run('UPDATE llm_usage SET ts = ? WHERE id = (SELECT MAX(id) FROM llm_usage)', [ts]);
      }
      const r = queryUsage({ fromMs: Date.UTC(2026, 5, 1), toMs: Date.UTC(2026, 11, 31) }, 'date');
      expect(r.rows.map((row) => [row.key, row.calls])).toEqual([
        ['2026-12-10', 1], ['2026-12-09', 1], ['2026-07-10', 1], ['2026-07-09', 1],
      ]);
      // An hour-wide window right on the clock change still splits at midnight.
      expect(localDateSql(Date.UTC(2026, 2, 8, 6, 30), Date.UTC(2026, 2, 8, 7, 30))).toContain('CASE WHEN ts < ');
    } finally {
      closeDb();
      setUsageDatabase(() => null);
      if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
    }
  });
});
