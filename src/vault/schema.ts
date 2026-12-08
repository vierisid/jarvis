import { describeOpenFailure } from "./db-guard.ts";
import { ensureMemoryForgetSchema } from './memory-forget-schema';
import { ensureMemoryUseSchema } from './memory-use-schema';
import { ensureOutcomeSchema } from './outcome-schema';
import { ensureGoalMeasurementSchema } from './goal-measurement-schema';
import { ensureDecisionDocumentSchema } from '../authority/decision-document-schema';
import { Database } from "bun:sqlite";
import { ensureSuggestionSchema } from './suggestion-schema.ts';
import { ensureGoalEventSchema } from './goal-event-schema.ts';
import { ensureFactSchema } from './fact-schema.ts';
import { ensureConversationSchema } from './conversation-schema.ts';
import { ensureChatTurnSchema } from './chat-turn-schema.ts';
import { ensureChatAttachmentSchema } from './chat-attachment-schema.ts';

let dbInstance: Database | null = null;

/**
 * Generate a short unique ID for database records
 */
export function generateId(): string {
  return crypto.randomUUID();
}

/**
 * Get the current database instance (singleton)
 * @throws Error if database has not been initialized
 */
export function getDb(): Database {
  if (!dbInstance) {
    throw new Error(
      "Database not initialized. Call initDatabase() first."
    );
  }
  return dbInstance;
}

/**
 * Close the database connection
 */
export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

/**
 * Initialize the SQLite database with all required tables
 * @param dbPath - Path to the database file. Defaults to :memory: for testing
 * @param opts.quiet - Suppress the stdout init log. CLIs whose stdout is
 *   machine-readable (jarvis enroll/sidecars/revoke) set this so the token
 *   or JSON is the ONLY thing on stdout.
 * @returns Database instance
 */
export function initDatabase(dbPath: string = ":memory:", opts?: { quiet?: boolean }): Database {
  try {
    // Close existing connection if any
    closeDb();

    // Create new database connection
    dbInstance = new Database(dbPath, { create: true });

    // Enable WAL mode for better concurrency
    dbInstance.exec("PRAGMA journal_mode=WAL");

    // Enable foreign key constraints
    dbInstance.exec("PRAGMA foreign_keys=ON");

    // Wait rather than fail on a locked write. This file is written by MORE
    // than the daemon: `jarvis enroll` and `jarvis revoke` run in their own
    // processes against the same WAL database. Without a busy timeout a
    // collision surfaces as an immediate SQLITE_BUSY throw, and a write that
    // is swallowed by a best-effort path (panel_sessions teardown) would leave
    // a row on disk that a later start reads back as a live session.
    dbInstance.exec("PRAGMA busy_timeout=5000");

    // Create all tables
    createTables(dbInstance);

    if (!opts?.quiet) console.log(`Database initialized at: ${dbPath}`);
    return dbInstance;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A damaged or read-only file gets plain words and the restore command.
    const plain = describeOpenFailure(message, dbPath);
    if (plain) throw plain;
    throw new Error(`Failed to initialize database: ${message}`);
  }
}

/** Upgrade text-only plans without inventing goal, execution or completion claims. */
function backfillPlannedWork(db: Database): void {
  const plans = db.query<{ id: string; actions_planned: string | null; created_at: number }, []>(
    "SELECT id, actions_planned, created_at FROM goal_check_ins WHERE type = 'morning_plan'",
  ).all();
  const exists = db.query('SELECT work_id FROM commitment_work WHERE plan_id = ? AND action_index = ?');
  db.transaction(() => {
    for (const plan of plans) {
      let actions: unknown;
      try { actions = JSON.parse(plan.actions_planned ?? '[]'); } catch { continue; }
      if (!Array.isArray(actions)) continue;
      for (const [index, title] of actions.entries()) {
        if (typeof title !== 'string' || !title.trim() || exists.get(plan.id, index)) continue;
        const id = generateId();
        db.run(
          "INSERT INTO commitments (id, what, priority, status, created_from, created_at) VALUES (?, ?, 'normal', 'pending', ?, ?)",
          [id, title, `goal_check_in:${plan.id}`, plan.created_at],
        );
        db.run(
          'INSERT INTO commitment_work (work_id, plan_id, action_index, updated_at) VALUES (?, ?, ?, ?)',
          [id, plan.id, index, plan.created_at],
        );
      }
    }
  })();
}

/**
 * Create all database tables and indexes
 */
function createTables(db: Database): void {
  // Entities table: people, places, projects, tools, concepts
  db.run(`
    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      properties TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      source TEXT,
      CHECK(type IN ('person', 'project', 'tool', 'place', 'concept', 'event'))
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(type)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_entities_name ON entities(name)
  `);

  // Facts table: atomic pieces of knowledge with confidence
  db.run(`
    CREATE TABLE IF NOT EXISTS facts (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      predicate TEXT NOT NULL,
      object TEXT NOT NULL,
      confidence REAL DEFAULT 1.0,
      source TEXT,
      created_at INTEGER NOT NULL,
      verified_at INTEGER,
      CHECK(confidence >= 0.0 AND confidence <= 1.0)
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_facts_subject ON facts(subject_id)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_facts_predicate ON facts(predicate)
  `);
  ensureFactSchema(db);
  ensureMemoryForgetSchema(db);

  // Relationships table: edges between entities
  db.run(`
    CREATE TABLE IF NOT EXISTS relationships (
      id TEXT PRIMARY KEY,
      from_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      to_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      properties TEXT,
      created_at INTEGER NOT NULL
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_rel_from ON relationships(from_id)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_rel_to ON relationships(to_id)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_rel_type ON relationships(type)
  `);

  // Commitments table: things the AI promised to do
  db.run(`
    CREATE TABLE IF NOT EXISTS commitments (
      id TEXT PRIMARY KEY,
      what TEXT NOT NULL,
      when_due INTEGER,
      context TEXT,
      priority TEXT DEFAULT 'normal' CHECK(priority IN ('low','normal','high','critical')),
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','active','completed','failed','escalated')),
      retry_policy TEXT,
      created_from TEXT,
      assigned_to TEXT,
      created_at INTEGER NOT NULL,
      completed_at INTEGER,
      result TEXT,
      sort_order INTEGER DEFAULT 0,
      scope_id TEXT,
      started_at INTEGER
    )
  `);

  // Migration: add sort_order to existing databases
  try { db.run('ALTER TABLE commitments ADD COLUMN sort_order INTEGER DEFAULT 0'); } catch {}

  // Migration: the tool scope of the turn that created this commitment (#571).
  // A commitment is the one in-scope tool whose whole effect is to schedule a
  // LATER turn, and the scope is per-turn, so the executor's turn never
  // carried it. Recording it is the half that can be done safely today; see
  // daemon/commitment-executor.ts for why the executor does not yet RUN under
  // it and what that would take.
  try { db.run('ALTER TABLE commitments ADD COLUMN scope_id TEXT'); } catch {}

  // Migration: when the executor took this commitment to run it. Set once, in
  // the same statement that decides who runs it (claimCommitmentRun), so a
  // commitment is run at most once: not after it was closed or cancelled, and
  // not a second time after a crash in the middle of its run.
  try { db.run('ALTER TABLE commitments ADD COLUMN started_at INTEGER'); } catch {}

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_commitments_status ON commitments(status)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_commitments_due ON commitments(when_due)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_commitments_sort ON commitments(status, sort_order)
  `);

  // Observations table: raw events from the observation layer
  db.run(`
    CREATE TABLE IF NOT EXISTS observations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      data TEXT NOT NULL,
      processed INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      CHECK(processed IN (0, 1))
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_obs_type ON observations(type)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_obs_processed ON observations(processed)
  `);

  // Vectors table: embeddings for semantic search
  db.run(`
    CREATE TABLE IF NOT EXISTS vectors (
      id TEXT PRIMARY KEY,
      ref_type TEXT,
      ref_id TEXT,
      embedding BLOB,
      model TEXT,
      created_at INTEGER NOT NULL
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_vectors_ref ON vectors(ref_type, ref_id)
  `);

  // Agent messages table: inter-agent communication
  db.run(`
    CREATE TABLE IF NOT EXISTS agent_messages (
      id TEXT PRIMARY KEY,
      from_agent TEXT NOT NULL,
      to_agent TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('task','report','question','escalation')),
      content TEXT NOT NULL,
      priority TEXT DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
      requires_response INTEGER DEFAULT 0,
      deadline INTEGER,
      created_at INTEGER NOT NULL,
      CHECK(requires_response IN (0, 1))
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_msg_to ON agent_messages(to_agent)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_msg_from ON agent_messages(from_agent)
  `);

  // Personality state table
  db.run(`
    CREATE TABLE IF NOT EXISTS personality_state (
      id TEXT PRIMARY KEY DEFAULT 'default',
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);

  // Conversations table: context tracking
  db.run(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      agent_id TEXT,
      channel TEXT,
      started_at INTEGER NOT NULL,
      last_message_at INTEGER NOT NULL,
      message_count INTEGER DEFAULT 0,
      metadata TEXT,
      sender TEXT,
      CHECK(message_count >= 0)
    )
  `);
  // Migration: whose conversation this is within its channel (#884), for
  // external channels, where each sender has their own. A column, not a key
  // in `metadata`: an index or a WHERE over json_extract throws on a single
  // malformed metadata value, which would stop the daemon starting, or stop
  // every message on the channel being answered.
  try { db.run('ALTER TABLE conversations ADD COLUMN sender TEXT'); } catch { /* already present */ }

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_conversations_agent ON conversations(agent_id)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_conversations_channel ON conversations(channel)
  `);

  // One conversation per channel sender (#884), looked up on every inbound
  // message by sender and recency. Without this the lookup scanned every
  // conversation the channel ever had, which anyone who can message the bot
  // grows: 42ms per message at 200k rows, measured.
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_conversations_sender
      ON conversations(channel, sender, last_message_at)
  `);

  // Conversation messages table: individual chat messages
  db.run(`
    CREATE TABLE IF NOT EXISTS conversation_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
      content TEXT NOT NULL,
      tool_calls TEXT,
      created_at INTEGER NOT NULL
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_conv_msg_conv ON conversation_messages(conversation_id)
  `);

  // Messages the owner forwarded from a channel (#1155): someone else's
  // words, framed as outside content whenever a later turn reads them back.
  // A table of its own, not a column: every message read stays the same shape.
  db.run(`
    CREATE TABLE IF NOT EXISTS conversation_forwards (
      message_id TEXT PRIMARY KEY REFERENCES conversation_messages(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE
    )
  `);
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_conv_forwards_conv ON conversation_forwards(conversation_id)
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_conv_msg_time ON conversation_messages(created_at)
  `);

  ensureConversationSchema(db);
  ensureChatTurnSchema(db);
  ensureMemoryUseSchema(db);
  ensureChatAttachmentSchema(db);

  // Content pipeline: items moving through creation stages
  db.run(`
    CREATE TABLE IF NOT EXISTS content_items (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT DEFAULT '',
      content_type TEXT NOT NULL DEFAULT 'blog'
        CHECK(content_type IN ('youtube','blog','twitter','instagram','tiktok','linkedin','podcast','newsletter','short_form','other')),
      stage TEXT NOT NULL DEFAULT 'idea'
        CHECK(stage IN ('idea','research','outline','draft','assets','review','scheduled','published')),
      tags TEXT,
      scheduled_at INTEGER,
      published_at INTEGER,
      published_url TEXT,
      created_by TEXT DEFAULT 'user',
      sort_order INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_content_stage ON content_items(stage)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_content_type ON content_items(content_type)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_content_sort ON content_items(stage, sort_order)`);

  // Content pipeline: per-stage notes from user or JARVIS
  db.run(`
    CREATE TABLE IF NOT EXISTS content_stage_notes (
      id TEXT PRIMARY KEY,
      content_id TEXT NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
      stage TEXT NOT NULL
        CHECK(stage IN ('idea','research','outline','draft','assets','review','scheduled','published')),
      note TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'user',
      created_at INTEGER NOT NULL
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_stage_notes_content ON content_stage_notes(content_id)`);

  // Content pipeline: file/image attachments (files stored on disk)
  db.run(`
    CREATE TABLE IF NOT EXISTS content_attachments (
      id TEXT PRIMARY KEY,
      content_id TEXT NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      disk_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      label TEXT,
      created_at INTEGER NOT NULL
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_attachments_content ON content_attachments(content_id)`);

  ensureDecisionDocumentSchema(db);

  // Authority: Approval requests
  db.run(`
    CREATE TABLE IF NOT EXISTS approval_requests (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      tool_arguments TEXT NOT NULL,
      action_category TEXT NOT NULL,
      urgency TEXT NOT NULL DEFAULT 'normal'
        CHECK(urgency IN ('urgent', 'normal')),
      reason TEXT NOT NULL,
      context TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending', 'approved', 'denied', 'expired', 'executed')),
      decided_at INTEGER,
      decided_by TEXT,
      executed_at INTEGER,
      execution_result TEXT,
      created_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_approval_status ON approval_requests(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_approval_agent ON approval_requests(agent_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_approval_category ON approval_requests(action_category)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_approval_created ON approval_requests(created_at)`);
  // Migration: 'inline' requests are executed by the authority gate that is
  // blocked waiting on them (result flows back to the conversation); the
  // approve endpoints only flip the status. 'deferred' keeps the legacy
  // execute-on-approve behavior.
  try { db.run(`ALTER TABLE approval_requests ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'deferred'`); } catch {}
  // Migration (Q-08): who the request was asked for -- the agent's role,
  // level and profile, as JSON -- so permissions are judged again, as that
  // agent, when the approved call runs. A row from before has none; it is
  // refused at execution and asked for again.
  try { db.run(`ALTER TABLE approval_requests ADD COLUMN principal TEXT`); } catch {}
  // Migration (#1314 follow-up): where the request came from. `screen` marks
  // one raised by a screen-derived background turn, held while screen
  // awareness is off (authority/approval-provenance.ts). Null on every other
  // row, and on rows from before, which are not held.
  try { db.run(`ALTER TABLE approval_requests ADD COLUMN provenance TEXT`); } catch {}
  // Migration: execution claim and receipt. The claim columns record that one
  // executor took the approved request before dispatch, so a second caller or
  // a restarted daemon cannot run it again. `execution_outcome` qualifies the
  // receipt (committed, failed, blocked) or, after a restart, the reconciled
  // state of an approved row that never got one (not_started, unknown) and
  // the user's resolution of it (closed). Old rows read as unclaimed.
  //
  // The columns and the one-time closure below go in together or not at all.
  // They are separate writes, and a crash between them would leave a database
  // with the columns but no closure, which the next boot reads as already
  // migrated: every pre-upgrade approved row would then reconcile to
  // `not_started` and the dashboard would offer to run months-old arguments.
  // SQLite rolls DDL back with the rest of a transaction, so the marker for
  // "already migrated" (the columns existing) can never outlive the closure.
  const approvalColumns = (db.query(`PRAGMA table_info(approval_requests)`).all() as Array<{ name: string }>)
    .map((column) => column.name);
  const receiptsIntroduced = !approvalColumns.includes('execution_outcome');
  db.transaction(() => {
    try { db.run(`ALTER TABLE approval_requests ADD COLUMN execution_claimed_at INTEGER`); } catch {}
    try { db.run(`ALTER TABLE approval_requests ADD COLUMN execution_claimed_by TEXT`); } catch {}
    try { db.run(`ALTER TABLE approval_requests ADD COLUMN execution_boot_id TEXT`); } catch {}
    try { db.run(`ALTER TABLE approval_requests ADD COLUMN execution_outcome TEXT`); } catch {}
    try { db.run(`ALTER TABLE approval_requests ADD COLUMN resolved_at INTEGER`); } catch {}
    try { db.run(`ALTER TABLE approval_requests ADD COLUMN resolved_by TEXT`); } catch {}
    try { db.run(`ALTER TABLE approval_requests ADD COLUMN resolution_note TEXT`); } catch {}
    // Rows approved before receipts existed cannot be told apart: the old code
    // wrote no claim, so whether one of them ran is unknowable. They are closed
    // once, here, rather than offered as runnable with months-old arguments on
    // the first boot after the upgrade. Only rows approved from now on are
    // reconciled at startup.
    if (!receiptsIntroduced) return;
    const closed = db.run(
      `UPDATE approval_requests
         SET execution_outcome = 'closed', resolved_at = ?, resolved_by = 'migration',
             resolution_note = 'Approved before execution receipts existed; whether it ran is unknown, so it was not run again'
       WHERE status = 'approved' AND execution_mode != 'workflow'`,
      [Date.now()]
    ).changes;
    // Say so once, on stderr, so the closure is not an invisible state change.
    // Stdout belongs to the CLIs that parse it; this runs in whichever process
    // opens the vault first after the upgrade, daemon or CLI.
    if (closed > 0) {
      console.warn(`[Vault] Closed ${closed} approval(s) that were approved before execution receipts existed. Whether they ran is unknown, so none were run again; they read as closed in Authority.`);
    }
  })();

  // Authority: Audit trail
  db.run(`
    CREATE TABLE IF NOT EXISTS audit_trail (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      action_category TEXT NOT NULL,
      authority_decision TEXT NOT NULL
        CHECK(authority_decision IN ('allowed', 'denied', 'approval_required')),
      approval_id TEXT,
      executed INTEGER NOT NULL DEFAULT 0,
      execution_time_ms INTEGER,
      created_at INTEGER NOT NULL,
      CHECK(executed IN (0, 1))
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_audit_agent ON audit_trail(agent_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_audit_category ON audit_trail(action_category)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_trail(created_at)`);
  // Migration: tag the resolution channel ('click' | 'voice' | 'system' | null).
  // Useful forensics if a voice misfire ever resolves something it shouldn't.
  // Column is nullable so existing rows remain valid; new rows specify it.
  try { db.run(`ALTER TABLE audit_trail ADD COLUMN channel TEXT`); } catch {}
  // The ledger stays append-only: a side effect writes several rows over its life
  // (asked, decided, settled). These columns link the rows to one entry and say
  // how it ended, so the owner reads one entry per effect, not one per row.
  //   effect_id   the workflow effect a row belongs to, when it belongs to one
  //   outcome     how the effect ended, on the row that settles it
  //   decided_by  the device or session that made the decision, on a decision row
  //   entry_key   effect_id, else approval_id, else the row's own id
  for (const column of ['effect_id', 'outcome', 'decided_by', 'entry_key']) {
    try { db.run(`ALTER TABLE audit_trail ADD COLUMN ${column} TEXT`); } catch {}
  }
  // #957: a sent email's provider ids (Gmail message and thread, an SMTP
  // Message-ID), on its receipt row. Only ids: recipients and subject stay on
  // the workflow effect, which the audit view joins through effect_id.
  for (const column of ['provider_message_id', 'provider_thread_id']) {
    try { db.run(`ALTER TABLE audit_trail ADD COLUMN ${column} TEXT`); } catch {}
  }
  db.run(`UPDATE audit_trail SET entry_key = COALESCE(effect_id, approval_id, id) WHERE entry_key IS NULL`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_audit_entry ON audit_trail(entry_key)`);

  // Authority: Approval patterns (for learning)
  db.run(`
    CREATE TABLE IF NOT EXISTS approval_patterns (
      id TEXT PRIMARY KEY,
      action_category TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      consecutive_approvals INTEGER NOT NULL DEFAULT 0,
      last_approval_at INTEGER NOT NULL,
      suggestion_sent INTEGER NOT NULL DEFAULT 0,
      UNIQUE(action_category, tool_name)
    )
  `);

  // ── Awareness (M13): Screen captures, sessions, suggestions ──

  db.run(`
    CREATE TABLE IF NOT EXISTS screen_captures (
      id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL,
      session_id TEXT,
      sidecar_id TEXT,
      image_path TEXT,
      pixel_change_pct REAL,
      ocr_text TEXT,
      app_name TEXT,
      window_title TEXT,
      url TEXT,
      file_path TEXT,
      retention_tier TEXT NOT NULL DEFAULT 'full'
        CHECK(retention_tier IN ('full', 'key_moment', 'metadata_only')),
      created_at INTEGER NOT NULL
    )
  `);
  // OCR moved to sidecar; thumbnails are no longer generated. Re-added as a
  // nullable column below (~line 448) in the same boot, so a rolled-back reader
  // still finds thumbnail_path.
  try { db.run('ALTER TABLE screen_captures DROP COLUMN thumbnail_path'); } catch { /* expand-contract-ok: re-added nullable below */ }
  // Track which sidecar owns the capture file so the brain can route
  // fetch_capture RPCs correctly (sidecars may run on different hosts).
  try { db.run('ALTER TABLE screen_captures ADD COLUMN sidecar_id TEXT'); } catch { /* already present */ }
  db.run(`CREATE INDEX IF NOT EXISTS idx_captures_timestamp ON screen_captures(timestamp)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_captures_session ON screen_captures(session_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_captures_retention ON screen_captures(retention_tier)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_captures_app ON screen_captures(app_name)`);

  // Migration: thumbnail_path was added to the schema after the table was
  // created on existing installs. CREATE TABLE IF NOT EXISTS is a no-op
  // when the table exists, so older databases miss the column and every
  // capture insert fails with "no column named thumbnail_path". ALTER
  // adds it; the try/catch silently swallows the "duplicate column" error
  // on subsequent runs.
  try { db.run('ALTER TABLE screen_captures ADD COLUMN thumbnail_path TEXT'); } catch { /* already present */ }

  db.run(`
    CREATE TABLE IF NOT EXISTS awareness_sessions (
      id TEXT PRIMARY KEY,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      topic TEXT,
      apps TEXT,
      project_context TEXT,
      action_types TEXT,
      entity_links TEXT,
      summary TEXT,
      capture_count INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_started ON awareness_sessions(started_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_topic ON awareness_sessions(topic)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS awareness_suggestions (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK(type IN ('error', 'stuck', 'automation', 'knowledge', 'schedule', 'break', 'general')),
      trigger_capture_id TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      context TEXT,
      delivered INTEGER DEFAULT 0,
      delivered_at INTEGER,
      delivery_channel TEXT,
      dismissed INTEGER DEFAULT 0,
      acted_on INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      CHECK(delivered IN (0, 1)),
      CHECK(dismissed IN (0, 1)),
      CHECK(acted_on IN (0, 1))
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_suggestions_type ON awareness_suggestions(type)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_suggestions_created ON awareness_suggestions(created_at)`);

  // C6: bounded observation ledger survives short capture retention. Proposals
  // extend suggestion identity so C7 can attach drafts without another ID map.
  db.run(`CREATE TABLE IF NOT EXISTS opportunity_observations (
    capture_id TEXT NOT NULL, kind TEXT NOT NULL, observed_at INTEGER NOT NULL,
    app TEXT NOT NULL, cue TEXT NOT NULL, PRIMARY KEY (capture_id, kind)
  )`);
  // Q-11: nullable for old writers; never backfill structured evidence from cue-only rows.
  try { db.run('ALTER TABLE opportunity_observations ADD COLUMN routine_evidence TEXT'); } catch { /* already present */ }
  db.run(`CREATE INDEX IF NOT EXISTS idx_opportunity_observations_time ON opportunity_observations(observed_at)`);
  db.run(`CREATE TABLE IF NOT EXISTS opportunity_hypotheses (
    suggestion_id TEXT PRIMARY KEY REFERENCES awareness_suggestions(id) ON DELETE CASCADE,
    pattern_key TEXT NOT NULL UNIQUE, hypothesis TEXT NOT NULL,
    validation TEXT, created_at INTEGER NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS opportunity_feedback (
    id TEXT PRIMARY KEY, opportunity_id TEXT NOT NULL REFERENCES opportunity_hypotheses(suggestion_id) ON DELETE CASCADE,
    request_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('validate', 'dismiss', 'outcome')),
    payload TEXT NOT NULL, work_ref TEXT, created_at INTEGER NOT NULL,
    UNIQUE(opportunity_id, request_id), UNIQUE(opportunity_id, work_ref)
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS opportunity_delivery (
    opportunity_id TEXT PRIMARY KEY REFERENCES opportunity_hypotheses(suggestion_id) ON DELETE CASCADE,
    delivered_at INTEGER, channel TEXT, next_attempt_at INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0, unconfirmed_at INTEGER
  )`);
  // Q-19: a transport may have taken it without confirming. Never retried.
  try { db.run('ALTER TABLE opportunity_delivery ADD COLUMN unconfirmed_at INTEGER'); } catch {}
  // Q-19: a chat turn that failed after it may have acted. Nothing else keeps
  // its failure, and Today shows it until the person dismisses it.
  db.run(`CREATE TABLE IF NOT EXISTS chat_failure (
    key TEXT PRIMARY KEY, failure TEXT NOT NULL, at INTEGER NOT NULL
  )`);
  // Old delivered flags were written before the notification callback. They
  // cannot establish delivery; recover unacknowledged proposals conservatively.
  db.run(`INSERT OR IGNORE INTO opportunity_delivery (opportunity_id)
    SELECT suggestion_id FROM opportunity_hypotheses`);

  // ── Workflows (M14): Automation engine ──

  db.run(`
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      authority_level INTEGER NOT NULL DEFAULT 3,
      authority_approved INTEGER NOT NULL DEFAULT 0,
      approved_at INTEGER,
      approved_by TEXT,
      tags TEXT,
      current_version INTEGER NOT NULL DEFAULT 1,
      execution_count INTEGER NOT NULL DEFAULT 0,
      last_executed_at INTEGER,
      last_success_at INTEGER,
      last_failure_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK(enabled IN (0, 1)),
      CHECK(authority_approved IN (0, 1))
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_workflows_enabled ON workflows(enabled)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_workflows_updated ON workflows(updated_at)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS workflow_versions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      definition TEXT NOT NULL,
      changelog TEXT,
      created_by TEXT NOT NULL DEFAULT 'user',
      created_at INTEGER NOT NULL,
      UNIQUE(workflow_id, version)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_wv_workflow ON workflow_versions(workflow_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_wv_version ON workflow_versions(workflow_id, version)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS workflow_executions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      trigger_type TEXT NOT NULL,
      trigger_data TEXT,
      status TEXT NOT NULL DEFAULT 'running'
        CHECK(status IN ('running', 'completed', 'failed', 'cancelled', 'paused')),
      variables TEXT,
      error_message TEXT,
      started_at INTEGER NOT NULL,
      completed_at INTEGER,
      duration_ms INTEGER
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_we_workflow ON workflow_executions(workflow_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_we_status ON workflow_executions(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_we_started ON workflow_executions(started_at)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS workflow_step_results (
      id TEXT PRIMARY KEY,
      execution_id TEXT NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      node_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending', 'running', 'completed', 'failed', 'skipped', 'waiting')),
      input_data TEXT,
      output_data TEXT,
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER,
      completed_at INTEGER,
      duration_ms INTEGER
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_wsr_execution ON workflow_step_results(execution_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_wsr_node ON workflow_step_results(node_id)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS workflow_variables (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(workflow_id, key)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_wvar_workflow ON workflow_variables(workflow_id)`);

  // ── M16: Goal Pursuit ─────────────────────────────────────────────

  db.run(`
    CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY,
      parent_id TEXT REFERENCES goals(id) ON DELETE CASCADE,
      level TEXT NOT NULL
        CHECK(level IN ('objective', 'key_result', 'milestone', 'task', 'daily_action')),
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      success_criteria TEXT DEFAULT '',
      time_horizon TEXT NOT NULL DEFAULT 'quarterly'
        CHECK(time_horizon IN ('life', 'yearly', 'quarterly', 'monthly', 'weekly', 'daily')),
      score REAL NOT NULL DEFAULT 0.0,
      score_reason TEXT,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('draft', 'active', 'paused', 'completed', 'failed', 'killed')),
      health TEXT NOT NULL DEFAULT 'on_track'
        CHECK(health IN ('on_track', 'at_risk', 'behind', 'critical')),
      deadline INTEGER,
      started_at INTEGER,
      estimated_hours REAL,
      actual_hours REAL NOT NULL DEFAULT 0,
      authority_level INTEGER NOT NULL DEFAULT 3,
      tags TEXT,
      dependencies TEXT,
      escalation_stage TEXT NOT NULL DEFAULT 'none'
        CHECK(escalation_stage IN ('none', 'pressure', 'root_cause', 'suggest_kill')),
      escalation_started_at INTEGER,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_goals_parent ON goals(parent_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_goals_status ON goals(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_goals_level ON goals(level)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_goals_health ON goals(health)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_goals_deadline ON goals(deadline)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS goal_progress (
      id TEXT PRIMARY KEY,
      goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
      type TEXT NOT NULL
        CHECK(type IN ('manual', 'auto_detected', 'review', 'system')),
      score_before REAL NOT NULL,
      score_after REAL NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'user',
      created_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_gprog_goal ON goal_progress(goal_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_gprog_created ON goal_progress(created_at)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS goal_check_ins (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL
        CHECK(type IN ('morning_plan', 'evening_review')),
      summary TEXT NOT NULL DEFAULT '',
      goals_reviewed TEXT,
      actions_planned TEXT,
      actions_completed TEXT,
      created_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_gci_type ON goal_check_ins(type)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_gci_created ON goal_check_ins(created_at)`);

  ensureGoalEventSchema(db);
  ensureGoalMeasurementSchema(db);
  ensureOutcomeSchema(db);

  // Additive review audit: the exact bounded inputs and rejected score proposals.
  db.run(`CREATE TABLE IF NOT EXISTS goal_review_evidence (
    check_in_id TEXT PRIMARY KEY REFERENCES goal_check_ins(id) ON DELETE CASCADE,
    record TEXT NOT NULL
  )`);

  // A work item extends a commitment: its public ID is the commitment ID.
  // Workflow IDs remain durable references even if run history is deleted.
  // No workflow-table FK: independent goal rhythms also run without that schema.
  db.run(`
    CREATE TABLE IF NOT EXISTS commitment_work (
      work_id TEXT PRIMARY KEY REFERENCES commitments(id) ON DELETE CASCADE,
      plan_id TEXT REFERENCES goal_check_ins(id),
      action_index INTEGER,
      goal_id TEXT,
      mode TEXT NOT NULL DEFAULT 'manual' CHECK(mode IN ('manual', 'workflow')),
      workflow_id TEXT,
      workflow_version_id TEXT,
      input TEXT NOT NULL DEFAULT '{}',
      decision TEXT,
      run_id TEXT UNIQUE,
      blocker TEXT,
      result_check TEXT,
      updated_at INTEGER NOT NULL,
      UNIQUE(plan_id, action_index)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_work_plan ON commitment_work(plan_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_work_goal ON commitment_work(goal_id)`);
  backfillPlannedWork(db);

  // Sidecars table: enrolled sidecar processes
  db.run(`
    CREATE TABLE IF NOT EXISTS sidecars (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      token_id TEXT NOT NULL UNIQUE,
      enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT,
      status TEXT NOT NULL DEFAULT 'enrolled'
        CHECK(status IN ('enrolled', 'revoked')),
      hostname TEXT,
      os TEXT,
      platform TEXT,
      capabilities TEXT
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_sidecars_name ON sidecars(name)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_sidecars_token_id ON sidecars(token_id)`);

  // Panel webview sessions (src/sidecar/panel-sessions.ts). Persisted rather
  // than held only in memory because the brain is RESTARTED routinely -- every
  // hosted update does `systemctl restart` on the instance unit -- and an
  // in-memory-only session would strand every open panel on a permanent 401
  // that nothing in the page could recover from. That is the same failure this
  // whole change exists to remove, arriving from a different direction: the
  // access-token cookie it replaces survived a restart, because the key that
  // signs it is loaded from disk.
  //
  // Times are epoch ms (not the datetime('now') text the older tables use), so
  // an age check is integer arithmetic instead of string parsing on the
  // authentication path.
  //
  // ON DELETE CASCADE (foreign_keys is ON above) is what makes this table
  // self-cleaning across PROCESSES: `jarvis revoke` deletes the sidecars row
  // from its own process, which the daemon only learns about by looking, and
  // the cascade closes that device's panel rows in the same transaction rather
  // than leaving them to be read back as live sessions on the next start.
  // Nothing legitimate inserts without an enrolled row -- openPanelSession
  // checks enrollment first -- so the constraint refuses no real create except
  // in one harmless race: a CLI revoke landing between that check and the
  // INSERT fails the FK, which the store's best-effort persist swallows,
  // leaving an in-memory session that the next request refuses anyway.
  db.run(`
    CREATE TABLE IF NOT EXISTS panel_sessions (
      id TEXT PRIMARY KEY,
      sidecar_id TEXT NOT NULL REFERENCES sidecars(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_panel_sessions_sidecar ON panel_sessions(sidecar_id)`);
  // Sidecar's own (brain-decoupled) version, reported on register. Added later;
  // ALTER in try/catch is the migration pattern used throughout this file.
  try { db.run('ALTER TABLE sidecars ADD COLUMN version TEXT'); } catch { /* already present */ }
  // IANA timezone reported by the sidecar on register (hosted brains run on
  // UTC VPSs; the hosting server reads this for follow-the-night scheduling).
  try { db.run('ALTER TABLE sidecars ADD COLUMN timezone TEXT'); } catch { /* already present */ }

  // Settings table: key-value store for dashboard-managed configuration
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);

  // Backfill for the first-run dashboard intro (removed with the pebble follower on
  // 8 December 2026; nothing reads the flag now, and this is harmless): a
  // brain that has ALREADY had a sidecar connect is not a first run, so pre-set
  // the flag rather than popping an unannounced window on an established
  // install's next connect. A fresh brain has an empty sidecars table, inserts
  // nothing, and lets the first real connection claim the intro. Runs at DB
  // open — before any connection can be served — and INSERT OR IGNORE keeps it
  // idempotent across daemon restarts. Must stay after the sidecars table above
  // so the subquery resolves.
  db.run(`
    INSERT OR IGNORE INTO settings (key, value)
    SELECT 'sidecar.dashboard_intro_shown', '1'
    WHERE EXISTS (SELECT 1 FROM sidecars WHERE last_seen_at IS NOT NULL)
  `);

  // Documents table: vault-stored documents created by JARVIS
  db.run(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      format TEXT NOT NULL DEFAULT 'markdown'
        CHECK(format IN ('markdown', 'plain', 'html', 'json', 'csv', 'code')),
      tags TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_documents_format ON documents(format)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_documents_updated ON documents(updated_at)`);

  // Webapp templates: per-app browser navigation instructions
  db.run(`
    CREATE TABLE IF NOT EXISTS webapp_templates (
      id TEXT PRIMARY KEY,
      app_name TEXT NOT NULL UNIQUE,
      domains TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK(enabled IN (0, 1))
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_webapp_app_name ON webapp_templates(app_name)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_webapp_enabled ON webapp_templates(enabled)`);

  // Migration: add keywords column to webapp_templates for DBs created before it existed
  const webappCols = db.prepare("PRAGMA table_info(webapp_templates)").all() as { name: string }[];
  if (!webappCols.some((c) => c.name === 'keywords')) {
    db.run(`ALTER TABLE webapp_templates ADD COLUMN keywords TEXT NOT NULL DEFAULT '[]'`);
  }

  // Skills: parameterized, verified, replayable procedures. The structural-
  // runtime replacement for markdown webapp_templates: steps address elements
  // by durable SemanticRef and carry postconditions. `match`, `params`, and
  // `steps` are JSON blobs (see src/skills/types.ts). `content_mac` binds the
  // reviewed content to the row (see src/vault/skills.ts); a row without one
  // is listed but never run.
  db.run(`
    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      app TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      match_json TEXT NOT NULL DEFAULT '{}',
      params_json TEXT NOT NULL DEFAULT '[]',
      steps_json TEXT NOT NULL DEFAULT '[]',
      provenance TEXT NOT NULL DEFAULT 'authored'
        CHECK(provenance IN ('recorded', 'authored', 'marketplace')),
      version INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      content_mac TEXT,
      success_count INTEGER NOT NULL DEFAULT 0,
      run_count INTEGER NOT NULL DEFAULT 0,
      verified_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK(enabled IN (0, 1))
    )
  `);
  // Migration: sign rows written by a pre-release build of this table.
  try { db.run('ALTER TABLE skills ADD COLUMN content_mac TEXT'); } catch {}
  db.run(`CREATE INDEX IF NOT EXISTS idx_skills_name ON skills(name)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_skills_enabled ON skills(enabled)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_skills_app ON skills(app)`);

  // Recent objects: cross-device LRU of palette picks. The dashboard primarily
  // reads `picked_at` desc and dedupes on (object_type, object_id) so the same
  // pick repeated bumps the timestamp instead of accumulating rows.
  // Capped externally — the API trims to 50 most-recent on insert.
  db.run(`
    CREATE TABLE IF NOT EXISTS recent_objects (
      id TEXT PRIMARY KEY,
      object_type TEXT NOT NULL,
      object_id TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT,
      meta TEXT,
      picked_at INTEGER NOT NULL,
      UNIQUE(object_type, object_id)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_recent_objects_picked ON recent_objects(picked_at DESC)`);

  // Agent activity history (Phase 6.3 — Agents Room).
  // Persisted snapshot of `subAgentEvents` so the dashboard can show a
  // per-agent activity timeline that survives reload. Today these events
  // only stream over WS — empty state on first paint after a refresh
  // wasn't acceptable for a "what's this agent doing" Room.
  // Bounded growth: trimmed externally on insert (most recent 1000 per
  // agent kept). `data` is JSON-stringified payload.
  db.run(`
    CREATE TABLE IF NOT EXISTS agent_activity (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      event_type TEXT NOT NULL CHECK(event_type IN ('text', 'tool_call', 'done')),
      data TEXT,
      task_id TEXT,
      timestamp INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_agent_activity_agent_id ON agent_activity(agent_id, timestamp DESC)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_agent_activity_timestamp ON agent_activity(timestamp DESC)`);

  // Notifications a workflow sent to the dashboard, kept so one sent while no
  // dashboard was open is still there on the next visit. Bounded on insert
  // (newest 200, at most 30 days): see dashboard-notifications.ts.
  db.run(`
    CREATE TABLE IF NOT EXISTS dashboard_notifications (
      id TEXT PRIMARY KEY,
      message TEXT NOT NULL,
      priority TEXT NOT NULL CHECK(priority IN ('urgent', 'normal', 'low')),
      workflow_id TEXT,
      run_id TEXT,
      created_at INTEGER NOT NULL,
      read_at INTEGER
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_dashboard_notifications_created ON dashboard_notifications(created_at DESC)`);

  // LLM usage tracking: every chatTier/streamTier call appends one row so
  // future cost analysis can attribute consumption to a subsystem (chat,
  // heartbeat, voice_intent, extractor, suggestion_engine, ...) on a given
  // tier and model. No caps or enforcement at this layer.
  db.run(`
    CREATE TABLE IF NOT EXISTS llm_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      tier TEXT NOT NULL,
      resolved_tier TEXT NOT NULL,
      subsystem TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
      cache_creation_input_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      error_code TEXT
    )
  `);
  // Migration: cache token columns for DBs created before prompt caching landed.
  try { db.run(`ALTER TABLE llm_usage ADD COLUMN cache_read_input_tokens INTEGER NOT NULL DEFAULT 0`); } catch { /* already present */ }
  try { db.run(`ALTER TABLE llm_usage ADD COLUMN cache_creation_input_tokens INTEGER NOT NULL DEFAULT 0`); } catch { /* already present */ }
  db.run(`CREATE INDEX IF NOT EXISTS idx_llm_usage_ts ON llm_usage(ts DESC)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_llm_usage_subsystem ON llm_usage(subsystem, ts DESC)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_llm_usage_tier ON llm_usage(tier, ts DESC)`);

  // Conv-tier delegated tasks. The TaskRegistry mirrors mutations here so
  // paused (needs_input) tasks survive daemon restarts: the user's eventual
  // clarification reply can still resume the saved conversation buffer. Tasks
  // that were mid-flight (running/queued) at shutdown are reconciled to
  // failed on boot because the LLM call doesn't survive a process restart.
  db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      tier TEXT NOT NULL,
      template TEXT NOT NULL,
      intent TEXT NOT NULL,
      original_message TEXT,
      subsystem TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      result_json TEXT,
      question TEXT,
      paused_conversation TEXT,
      context_key TEXT
    )
  `);
  // Migration: WHICH CHAT created this task (#571) -- `site:<projectId>` for a
  // project-scoped site chat, null for the ordinary main chat. A task can
  // pause on ask_for_clarification and be resumed after a daemon restart, at
  // which point this row is the only memory it has of where it came from. A
  // chat identity, not a policy: the scope a resumed task RUNS under always
  // comes from the live turn, and this is only ever compared for equality, so
  // an unrecognised key refuses rather than widening.
  try { db.run('ALTER TABLE tasks ADD COLUMN context_key TEXT'); } catch { /* already present */ }
  db.run(`CREATE INDEX IF NOT EXISTS idx_tasks_status_updated ON tasks(status, updated_at DESC)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks(updated_at DESC)`);
  ensureSuggestionSchema(db);
}
