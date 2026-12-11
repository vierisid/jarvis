/**
 * Awareness Service — Orchestrator
 *
 * Wires together ContextTracker, Intelligence, SuggestionEngine,
 * ContextGraph, and Analytics into a single service. Consumes pushed
 * events from sidecar observers (screen_capture, context_changed,
 * idle_detected). OCR runs in the sidecar; the brain receives ocr_text
 * inline on the event.
 */

import { captureMayBeKept } from './capture-guard.ts';
import { AWARENESS_OFF_MESSAGE, awarenessHeldLlm, awarenessHistoryVisible } from './history-guard.ts';
import type { Service, ServiceStatus } from '../daemon/services.ts';
import { DEFAULT_CONFIG, type JarvisConfig, type AwarenessConfig } from '../config/types.ts';
import type { LLMManager } from '../llm/manager.ts';
import type { AwarenessEvent, LiveContext, DailyReport, Suggestion, SessionSummary, WeeklyReport, BehavioralInsight } from './types.ts';
import type { SuggestionType, SuggestionRow } from './types.ts';
import type { SidecarEvent } from '../sidecar/protocol.ts';
import type { AwarenessActivityEvent } from './activity-events.ts';

import { ContextTracker } from './context-tracker.ts';
import { AwarenessIntelligence } from './intelligence.ts';
import { SuggestionEngine } from './suggestion-engine.ts';
import { ContextGraph } from './context-graph.ts';
import { BehaviorAnalytics } from './analytics.ts';
import {
  createCapture,
  getCapturesForSession,
  getSession,
  updateSession,
  updateCaptureRetention,
  deleteCapturesBefore,
  markSuggestionDelivered,
  markSuggestionDismissed,
  markSuggestionActedOn,
  getRecentSuggestions,
  captureGapCapFor,
} from '../vault/awareness.ts';
import { createObservation } from '../vault/observations.ts';
import { getUpcoming } from '../vault/commitments.ts';
import { generateId, getDb } from '../vault/schema.ts';
import { VisionLedger } from './vision-ledger.ts';
import type { Database } from 'bun:sqlite';
import { pruneOpportunityObservations } from '../vault/opportunity-observations.ts';
import { OpportunityDelivery, type DeliverOpportunity } from './opportunity-delivery.ts';
import { screenIssueKey } from '../failures/interruptions.ts';
import { isDesktopEnabled } from '../actions/tools/desktop-guard.ts';

let visionLedgerFailureSaid = false;

/**
 * The vision calls kept in the database (AW1); none when it is not open yet
 * (tests). Any other failure (the database busy at start, a full disk, read
 * only) is said once: the cooldowns and the daily cap then live in memory
 * only, and a restart can buy a look again (review 7 V7).
 */
export function visionLedger(db: () => Database = getDb): VisionLedger | null {
  try { return new VisionLedger(db); } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/not initialized/i.test(msg) && !visionLedgerFailureSaid) {
      visionLedgerFailureSaid = true;
      console.error(`[Awareness] the vision call ledger could not be made (${msg}); vision cooldowns and the daily cap are kept in memory only until a restart.`);
    }
    return null;
  }
}

export class AwarenessService implements Service {
  name = 'awareness';
  private _status: ServiceStatus = 'stopped';

  private config: AwarenessConfig;
  private contextTracker: ContextTracker;
  private intelligence: AwarenessIntelligence;
  private suggestionEngine: SuggestionEngine;
  private contextGraph: ContextGraph;
  private analytics: BehaviorAnalytics;
  private llm: LLMManager;
  private eventCallback: ((event: AwarenessEvent) => void) | null;
  private fetchCapture: ((sidecarId: string, path: string) => Promise<Buffer | null>) | null;
  private cleanupSidecarCaptures: ((cutoffMs: number) => Promise<void>) | null;
  private enabled: boolean;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private opportunityDelivery: OpportunityDelivery | null;
  private runRequested = false;
  private lifecycle: Promise<void> = Promise.resolve();
  private sessionSummariesInFlight = new Set<string>();

  constructor(
    jarvisConfig: JarvisConfig,
    llm: LLMManager,
    eventCallback?: (event: AwarenessEvent) => void,
    googleAuth?: { isAuthenticated(): boolean; getAccessToken(): Promise<string> } | null,
    fetchCapture?: (sidecarId: string, path: string) => Promise<Buffer | null>,
    cleanupSidecarCaptures?: (cutoffMs: number) => Promise<void>,
    deliverOpportunity?: DeliverOpportunity,
  ) {
    const cfg = jarvisConfig.awareness!;
    this.config = cfg;
    this.llm = llm;
    this.eventCallback = eventCallback ?? null;
    this.fetchCapture = fetchCapture ?? null;
    this.cleanupSidecarCaptures = cleanupSidecarCaptures ?? null;
    this.enabled = cfg.enabled;
    this.opportunityDelivery = deliverOpportunity ? new OpportunityDelivery(deliverOpportunity) : null;

    // How much elapsed time a single gap between captures may account for.
    // Derived from the sampling interval so a slowly-sampling install does not
    // silently report a fraction of the time the user actually spent.
    const maxGapMs = captureGapCapFor(cfg.capture_interval_ms);

    this.contextTracker = new ContextTracker(cfg);
    // Screen analysis and session topics send what was read from the screen:
    // every such model call refuses once awareness is off, including one a
    // capture already in flight would make after its image fetch.
    this.intelligence = new AwarenessIntelligence(
      awarenessHeldLlm(llm),
      cfg.cloud_vision_enabled ? cfg.cloud_vision_cooldown_ms : Infinity,
      cfg.cloud_vision_enabled ? cfg.cloud_vision_ambient_cooldown_ms : Infinity,
      visionLedger(),
      cfg.cloud_vision_daily_cap ?? DEFAULT_CONFIG.awareness?.cloud_vision_daily_cap ?? Infinity,
    );
    this.suggestionEngine = new SuggestionEngine(cfg.suggestion_rate_limit_ms, {
      googleAuth: googleAuth ?? null,
      getUpcomingCommitments: () => getUpcoming(10, { excludeWorkItems: true }).map(c => ({
        what: c.what,
        when_due: c.when_due,
        priority: c.priority,
      })),
    }, maxGapMs);
    this.contextGraph = new ContextGraph();
    // Reports send app usage and session topics: held by the switch like the
    // screen analysis, a provider retry or fallback inside one call included.
    this.analytics = new BehaviorAnalytics(awarenessHeldLlm(llm), maxGapMs);
  }

  start(): Promise<void> {
    this.runRequested = this.enabled;
    return this.reconcileLifecycle();
  }

  stop(): Promise<void> {
    this.runRequested = false;
    return this.reconcileLifecycle();
  }

  private reconcileLifecycle(): Promise<void> {
    // Each request gets a turn after any in-flight shutdown. Read the latest
    // intent then, so a later disable or explicit daemon stop cancels a resume.
    const transition = this.lifecycle.then(() => this.runRequested ? this.startNow() : this.stopNow());
    // A failed transition must not poison later requests; its caller still sees the error.
    this.lifecycle = transition.catch(() => {});
    return transition;
  }

  private async startNow(): Promise<void> {
    if (this._status === 'running') return;
    if (!this.enabled) {
      console.log('[Awareness] Disabled by config');
      this._status = 'stopped';
      return;
    }

    this._status = 'starting';

    try {
      // Retention cleanup: prunes the DB and (in the future) signals the sidecar
      // to drop expired capture files. The sidecar now owns the on-disk store.
      this.cleanupTimer = setInterval(() => this.cleanupRetention(), 10 * 60 * 1000);

      this._status = 'running';
      this.opportunityDelivery?.start();
      console.log('[Awareness] Service started — listening for sidecar events (sidecar-side OCR + context tracking)');
    } catch (err) {
      this._status = 'error';
      console.error('[Awareness] Failed to start:', err instanceof Error ? err.message : err);
      throw err;
    }
  }

  private async stopNow(): Promise<void> {
    if (this._status === 'stopped') return;
    this._status = 'stopping';
    await this.opportunityDelivery?.stop();

    const ended = this.contextTracker.endCurrentSession();
    // Report the final session once, without starting model work during stop.
    if (ended) this.handleSessionEnd(ended, false);

    // Blinding awareness must not freeze the ledger at whatever it held: this
    // is the last prune until awareness runs again.
    try { pruneOpportunityObservations(); } catch { /* DB may already be closed */ }

    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }

    this._status = 'stopped';
    console.log('[Awareness] Service stopped');
  }

  status(): ServiceStatus {
    return this._status;
  }

  // ── Public API ──

  getLiveContext(): LiveContext {
    // What is on screen now is screen history too (#1314 review): empty while awareness is off.
    if (!awarenessHistoryVisible()) {
      return { currentApp: null, currentWindow: null, currentSession: null, recentApps: [], capturesLastHour: 0,
        suggestionsToday: 0, isRunning: this._status === 'running' };
    }
    return this.analytics.getLiveContext(this.contextTracker, this._status === 'running');
  }

  getUsageEstimate(): {
    capturesPerHour: number;
    estimatedVisionCallsPerHour: number;
    estimatedTokensPerHour: number;
    note: string;
  } {
    const capturesPerHour = Math.max(1, Math.round(3600000 / Math.max(this.config.capture_interval_ms, 1000)));
    if (!this.config.cloud_vision_enabled) {
      return {
        capturesPerHour,
        estimatedVisionCallsPerHour: 0,
        estimatedTokensPerHour: 0,
        note: 'Cloud vision is disabled, so awareness will not spend LLM vision tokens.',
      };
    }

    const estimatedVisionCallsPerHour = Math.max(
      1,
      Math.min(capturesPerHour, Math.round(3600000 / Math.max(this.config.cloud_vision_cooldown_ms, 1000)))
    );

    return {
      capturesPerHour,
      estimatedVisionCallsPerHour,
      estimatedTokensPerHour: estimatedVisionCallsPerHour * 1400,
      note: 'Worst case, assuming every cooldown window carries a locally detected error, stuck or struggle signal. ' +
        'With no such signal, vision only fires on an app switch at most once per ' +
        `${Math.round(this.config.cloud_vision_ambient_cooldown_ms / 60000)} minutes, and runs on the low tier.`,
    };
  }

  getCurrentSession() {
    if (!awarenessHistoryVisible()) return null;
    return this.contextTracker.getCurrentSession();
  }

  // The read methods hold recorded awareness back while it is off (#1314),
  // under the routes' own "awareness is off" answers: a list reads empty and
  // a report refuses, so a caller added later cannot read around the switch.
  getRecentSuggestionsList(limit?: number, type?: SuggestionType): SuggestionRow[] {
    if (!awarenessHistoryVisible()) return [];
    return getRecentSuggestions(limit, type);
  }

  dismissSuggestion(id: string): void {
    markSuggestionDismissed(id);
  }

  actOnSuggestion(id: string): void {
    markSuggestionActedOn(id);
  }

  async generateReport(date?: string): Promise<DailyReport> {
    if (!awarenessHistoryVisible()) throw new Error(AWARENESS_OFF_MESSAGE);
    const report = await this.analytics.generateDailyReport(date);
    // Turned off while the report was being written: it is not handed out.
    if (!awarenessHistoryVisible()) throw new Error(AWARENESS_OFF_MESSAGE);
    return report;
  }

  getSessionHistory(limit?: number): SessionSummary[] {
    if (!awarenessHistoryVisible()) return [];
    return this.analytics.getSessionHistory(limit);
  }

  async generateWeeklyReport(weekStart?: string): Promise<WeeklyReport> {
    if (!awarenessHistoryVisible()) throw new Error(AWARENESS_OFF_MESSAGE);
    const report = await this.analytics.generateWeeklyReport(weekStart);
    if (!awarenessHistoryVisible()) throw new Error(AWARENESS_OFF_MESSAGE);
    return report;
  }

  getBehavioralInsights(days?: number): BehavioralInsight[] {
    if (!awarenessHistoryVisible()) return [];
    return this.analytics.getBehavioralInsights(days);
  }

  toggle(enabled: boolean): void {
    this.enabled = enabled;
    (enabled ? this.start() : this.stop()).catch(err =>
      console.error('[Awareness] Error changing enabled state:', err)
    );
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  // ── Sidecar Event Handler ──

  async handleSidecarEvent(sidecarId: string, event: SidecarEvent): Promise<void> {
    if (!this.runRequested || this._status !== 'running') return;
    // The switch itself, not only this service's copy of it: the two can
    // differ while a start or stop is still settling.
    if (!awarenessHistoryVisible()) return;
    // desktop.enabled: false covers the desktop observers too (#905): what
    // the sidecar captures is dropped unread, as with awareness off.
    if (!isDesktopEnabled()) return;
    // Not kept while that machine looks away, never watches this app, or
    // Jarvis is asleep (awareness/capture-guard.ts).
    if (!captureMayBeKept(sidecarId, event)) return;

    try {
      switch (event.event_type) {
        case 'screen_capture':
          await this.handleScreenCapture(sidecarId, event);
          break;
        case 'context_changed':
          this.handleContextChanged(sidecarId, event);
          break;
        case 'idle_detected':
          this.handleIdleDetected(sidecarId, event);
          break;
      }
    } catch (err) {
      console.error(`[Awareness] Error handling ${event.event_type} from ${sidecarId}:`, err instanceof Error ? err.message : err);
    }
  }

  /**
   * Whether a capture's processing may go on. handleSidecarEvent asks the
   * switch when the capture arrives; this is read again after every await,
   * since awareness may have been turned off meanwhile.
   */
  private stillSeeing(): boolean {
    return this.runRequested && awarenessHistoryVisible() && isDesktopEnabled();
  }

  // ── Event Handlers ──

  private async handleScreenCapture(sidecarId: string, event: SidecarEvent): Promise<void> {
    const payload = event.payload as Record<string, unknown>;
    // Jarvis itself in front: no picture, only this mark. Its time is paused
    // (ContextTracker.pauseFor), not an app, a session change or idle.
    if (payload.own_front === true) {
      this.contextTracker.pauseFor(event.timestamp, sidecarId);
      return;
    }
    const pixelChangePct = (payload.pixel_change_pct as number) ?? 0;
    const captureId = String(payload.capture_id ?? generateId());
    const imagePath = String(payload.image_path ?? '');
    const ocrText = String(payload.ocr_text ?? '');
    const windowTitle = String(payload.window_title ?? '');
    const appName = String(payload.app_name ?? '');

    if (!imagePath) {
      return;
    }

    await this.processCaptureEvent({
      sidecarId,
      captureId,
      capturedAt: event.timestamp,
      pixelChangePct,
      imagePath,
      ocrText,
      appName,
      windowTitle,
    });
  }

  private handleContextChanged(sidecarId: string, event: SidecarEvent): void {
    const payload = event.payload as Record<string, unknown>;
    const toApp = String(payload.to_app ?? '');
    const toWindow = String(payload.to_window ?? '');

    // Metadata hint only. processCapture is the sole awareness transition producer.
    if (toApp || toWindow) {
      this.contextTracker.updateWindowInfo(toApp, toWindow, event.timestamp, sidecarId);
    }
  }

  private handleIdleDetected(_sidecarId: string, event: SidecarEvent): void {
    const payload = event.payload as Record<string, unknown>;
    const durationMs = (payload.duration_ms as number) ?? 0;
    const appName = String(payload.app_name ?? '');

    // Feed idle info to context tracker for stuck detection
    this.contextTracker.reportIdle(appName, durationMs);
  }

  // ── Retention ──

  // The sidecar owns capture files on its own filesystem. This method prunes
  // the brain-side DB rows and then asks each connected sidecar to drop files
  // older than the longest-tier retention cutoff.
  private cleanupRetention(): void {
    try {
      const now = Date.now();
      const fullCutoff = now - (this.config.retention.full_hours * 60 * 60 * 1000);
      const keyMomentCutoff = now - (this.config.retention.key_moment_hours * 60 * 60 * 1000);

      let fullDeleted = 0;
      let keyDeleted = 0;
      try {
        fullDeleted = deleteCapturesBefore(fullCutoff, 'full');
        keyDeleted = deleteCapturesBefore(keyMomentCutoff, 'key_moment');
        // The derived opportunity ledger outlives the capture tiers on purpose,
        // but only for its own 14-day window. Prune it here rather than leaving
        // it to suggestion evaluation, which stops the moment awareness does.
        pruneOpportunityObservations(now);
      } catch { /* DB may not be initialized in tests */ }

      if (fullDeleted > 0 || keyDeleted > 0) {
        console.log(`[Awareness] DB retention cleanup: ${fullDeleted} full, ${keyDeleted} key_moment captures deleted`);
      }

      // Tell sidecars to drop capture files older than the longest tier we
      // still keep DB rows for. Best-effort, fire-and-forget.
      if (this.cleanupSidecarCaptures) {
        this.cleanupSidecarCaptures(keyMomentCutoff).catch(err =>
          console.error('[Awareness] Sidecar capture cleanup failed:', err instanceof Error ? err.message : err)
        );
      }
    } catch (err) {
      console.error('[Awareness] Retention cleanup error:', err instanceof Error ? err.message : err);
    }
  }

  // ── Processing Pipeline ──

  private async processCaptureEvent(data: {
    sidecarId: string;
    captureId: string;
    capturedAt: number;
    pixelChangePct: number;
    imagePath: string;
    ocrText: string;
    appName: string;
    windowTitle?: string;
  }): Promise<void> {
    try {
      const ocrText = data.ocrText;

      // Retain this capture's predecessor even if another capture arrives while
      // the image fetch or model call is pending.
      const previousContext = this.contextTracker.getCurrentContext();
      const { context, events, isRedundant } = this.contextTracker.processCapture(
        data.captureId,
        ocrText,
        data.windowTitle,
        data.capturedAt,
        { appName: data.appName, sidecarId: data.sidecarId }
      );

      // The capture row itself is the activity ledger analytics measures time
      // from, so it is written unconditionally. Everything derived from it is
      // skipped when the capture carried no new information.
      createCapture({
        timestamp: context.timestamp,
        sessionId: context.sessionId,
        sidecarId: data.sidecarId,
        imagePath: data.imagePath,
        pixelChangePct: data.pixelChangePct,
        ocrText,
        appName: context.appName,
        windowTitle: context.windowTitle,
        url: context.url ?? undefined,
        filePath: context.filePath ?? undefined,
      });

      // Deliver the ended snapshot before any
      // asynchronous enrichment can fail, lag behind another capture or stop.
      for (const event of events) {
        if (event.type === 'session_ended') this.handleSessionEnd(event);
      }

      // Per-capture bookkeeping derived from the capture's *content*. A
      // redundant capture repeats content we already indexed and logged, and
      // this is what dominates awareness's write volume, so it is skipped.
      // Note this deliberately does not skip the rest of the pipeline:
      // suggestions include time-based nudges (a commitment coming due, a
      // calendar event, a break) that have nothing to do with whether the
      // screen changed — a user reading a static page must still get them.
      if (!isRedundant) {
        this.contextGraph.linkCaptureToEntities(context);

        const keyMomentEventTypes = ['error_detected', 'stuck_detected', 'context_changed'];
        if (events.some(e => keyMomentEventTypes.includes(e.type))) {
          try { updateCaptureRetention(data.captureId, 'key_moment'); } catch { /* best-effort */ }
        }

        try {
          createObservation('screen_capture', {
            captureId: data.captureId,
            appName: context.appName,
            windowTitle: context.windowTitle,
            ocrPreview: ocrText.slice(0, 200),
          });
        } catch { /* observation storage is best-effort */ }
      }

      let cloudAnalysis: string | undefined;
      const escalation = this.config.cloud_vision_enabled && this.fetchCapture
        ? this.intelligence.claimEscalation(context, events)
        : null;

      if (escalation) {
        const imageBuffer = await this.fetchCapture!(data.sidecarId, data.imagePath).catch(err => {
          console.error('[Awareness] fetch_capture failed:', err instanceof Error ? err.message : err);
          return null;
        });

        // The switch was read when this capture arrived; awareness may have
        // been turned off while the image was on its way. Nothing was sent.
        if (!this.stillSeeing()) {
          this.intelligence.releaseEscalation(escalation.token);
          return;
        }

        if (!imageBuffer) {
          // Nothing was billed, so hand the cooldown back rather than letting
          // a missing file swallow the next real signal.
          this.intelligence.releaseEscalation(escalation.token);
        } else {
          const base64 = imageBuffer.toString('base64');
          const struggleEvent = events.find(e => e.type === 'struggle_detected');

          if (escalation.kind === 'struggle' && struggleEvent) {
            cloudAnalysis = await this.intelligence.analyzeStruggle(
              base64,
              context,
              String(struggleEvent.data.appCategory ?? 'general'),
              (struggleEvent.data.signals as Array<{ name: string; score: number; detail: string }>) ?? [],
              String(struggleEvent.data.ocrPreview ?? context.ocrText.slice(0, 500)),
              escalation.token,
            );
          } else if (escalation.kind === 'delta') {
            cloudAnalysis = await this.intelligence.analyzeDelta(
              base64,
              context,
              previousContext,
              escalation.token,
            );
          } else {
            cloudAnalysis = await this.intelligence.analyzeGeneral(base64, context, escalation.token);
          }
        }
      }

      // 7. Suggestion evaluation. Awareness may have gone off during the
      // analysis: what it read is not turned into a suggestion or an event.
      if (!this.stillSeeing()) return;
      const suggestion = await this.suggestionEngine.evaluate(context, events, cloudAnalysis);
      if (!this.stillSeeing()) return;
      if (suggestion) {
        if (!suggestion.context?.opportunity) {
          try { markSuggestionDelivered(suggestion.id, 'websocket'); } catch { /* ignore */ }
        }

        // Q-19: the issue this suggestion is about, so it and the daemon's
        // researched fix share one interruption.
        const issue = suggestion.type === 'error' || suggestion.type === 'struggle'
          ? screenIssueKey(suggestion.type, String(suggestion.context?.appName ?? ''), String(suggestion.context?.errorText ?? ''))
          : null;
        const suggestionEvent: AwarenessEvent = {
          type: 'suggestion_ready',
          data: {
            id: suggestion.id,
            type: suggestion.type,
            title: suggestion.title,
            body: suggestion.body,
            ...(issue ? { issueKey: issue } : {}),
            ...(suggestion.context?.opportunity ? { opportunityId: suggestion.id } : {}),
          },
          timestamp: Date.now(),
        };
        events.push(suggestionEvent);
      }

      // 8. Emit the remaining events (session end was delivered above)
      for (const event of events) {
        if (event.type !== 'session_ended') this.eventCallback?.(event);
      }
      if (suggestion?.context?.opportunity) void this.opportunityDelivery?.flush();
    } catch (err) {
      console.error('[Awareness] Pipeline error:', err instanceof Error ? err.message : err);
    }
  }

  private handleSessionEnd(event: AwarenessActivityEvent<'session_ended'>, summarize = true): void {
    try { this.eventCallback?.(event); }
    catch (err) {
      console.error('[Awareness] Session-end listener failed:', err instanceof Error ? err.message : err);
    }
    if (summarize) void this.inferSessionTopic(event.data);
  }

  /**
   * Asynchronously infer topic and summary for a completed session via LLM.
   */
  private async inferSessionTopic(data: { sessionId: string | null; apps: readonly string[] }): Promise<void> {
    const { sessionId, apps } = data;
    if (!sessionId || this.sessionSummariesInFlight.has(sessionId)) return;
    // Claim before the first await. Persisted summaries also suppress a replay
    // after service recreation; a failed attempt releases its in-flight claim.
    this.sessionSummariesInFlight.add(sessionId);
    try {
      const session = getSession(sessionId);
      if (!session || session.ended_at === null || session.summary !== null) return;

      const startedAt = session.started_at;
      const endedAt = session.ended_at;
      const durationMinutes = Math.round((endedAt - startedAt) / 60000);

      if (durationMinutes < 2) return;

      const captures = getCapturesForSession(sessionId);
      const sampleOcrTexts = captures
        .filter(c => c.ocr_text && c.ocr_text.length > 20)
        .slice(0, 5)
        .map(c => c.ocr_text!);

      if (sampleOcrTexts.length === 0) return;
      // Session topics send screen text: none starts, and none is stored from
      // a call that was refused part way, once awareness is off.
      if (!this.stillSeeing()) return;

      const { topic, summary } = await this.intelligence.summarizeSession(
        [...apps],
        session.capture_count,
        durationMinutes,
        sampleOcrTexts
      );

      if (!this.stillSeeing()) return;
      // A later writer may have supplied a summary while the model was busy.
      if (getSession(sessionId)?.summary !== null) return;
      updateSession(sessionId, { topic, summary });
      console.log(`[Awareness] Session topic: "${topic}" (${durationMinutes}min, ${apps.join(', ')})`);
    } catch (err) {
      console.error('[Awareness] Topic inference error:', err instanceof Error ? err.message : err);
    } finally {
      this.sessionSummariesInFlight.delete(sessionId);
    }
  }
}
