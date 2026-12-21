/**
 * Context Tracker — Screen Context Analysis
 *
 * Maintains current screen context, detects app changes, stuck states,
 * error patterns, and manages activity sessions.
 */

import { AWARENESS_ACTIVITY_SCHEMA_VERSION, type SessionEndedEvent } from './activity-events.ts';
import type { AwarenessConfig } from '../config/types.ts';
import type { ScreenContext, AwarenessEvent } from './types.ts';
import { createSession, incrementSessionCaptureCount, updateSession } from '../vault/awareness.ts';
import { StruggleDetector } from './struggle-detector.ts';

// A capture gap longer than this starts a new session.
const IDLE_RETURN_MS = 5 * 60 * 1000;

// The longest time with Jarvis itself in front that is paused rather than
// counted: past it the time is idle, as it was before (review 7b X7).
const OWN_FRONT_PAUSE_MS = 30 * 60 * 1000;

// The closing boundary: none after a word that ends in ':' or '!' (TypeError:,
// npm ERR!), where \b would need a letter next and so never matched (review 3 B1).
// Strong error indicators — always trigger (rare in normaloutput)
const STRONG_ERROR_PATTERN = /\b(traceback|segfault|SIGSEGV|SIGABRT|panic|undefined is not|cannot read prop|stack overflow|out of memory|unhandled rejection|uncaught exception|TypeError:|ReferenceError:|SyntaxError:|RangeError:|ModuleNotFoundError|ImportError|FileNotFoundError|PermissionError|ConnectionRefusedError|ECONNREFUSED|ENOTFOUND|EPERM|Build failed|Compilation error|npm ERR!)(?:(?<=[:!])|\b)/i;

// Weaker indicators — only trigger when accompanied by stack trace context
const WEAK_ERROR_PATTERN = /\b(error|exception|failed|fatal|crash|denied|refused|timeout|ENOENT|EACCES|ECONNREFUSED)\b/i;

// Context that confirms a weak error is real (error codes, build output, HTTP
// errors, etc.). Stack frames ("at fn (file.js:12:3)") are told apart in
// code, token by token (frameSpans), not here: a pattern for them backtracked
// polynomially on a long token after "at" (review 7b X1). Every alternative
// here is a literal or a bounded run, so a test is linear in the line. No `throw `:
// it marks source code, not an error on screen (review 7b X5).
const ERROR_CONFIRM_PATTERN = /(?:\bline \d+|\.ts:\d+|\.js:\d+|\.py:\d+|\.go:\d+|exit code|status [45]\d{2}|Traceback|^\s+\^|command not found|No such file|permission denied|cannot find module|Module not found|Compilation failed|Build failed|ERR!|npm ERR|error\[\w+\]|✗|✘|returned non-zero|Process exited)/gmi;

// Test runners' FAIL and FAILED, in capitals only: case-insensitive, the weak
// word "failed" confirmed itself ("Your payment failed", review 7 V3).
const UPPER_FAIL_PATTERN = /\bFAIL(?:ED)?\b/g;

// fail/failed in any case, which confirms a weak word that labels its line
// ("Error: connection failed while compiling", a terminal line): on that
// line only, never the word itself, and not for a weak word in the middle of
// a line (console.error('save failed') in source code, review 7b X5).
const SAME_LINE_FAIL_PATTERN = /\bFAIL(?:ED)?\b/gi;

// JARVIS own log lines — filter these out from error detection
const JARVIS_LOG_PREFIX = /\[(CaptureEngine|ObserverManager|file-watcher|clipboard|processes|notifications|email|calendar|Daemon|ServiceRegistry|AgentService|WSService|OCREngine|Awareness|DesktopController|Executor|HealthMonitor|ChannelManager|TelegramAdapter|BackgroundAgent|WebSocketServer|EventReactor|Orchestrator|ChannelService|ObserverService)\]/;

// URL pattern in text
const URL_PATTERN = /https?:\/\/[^\s<>"{}|\\^`[\]]+/;

// File path patterns
const FILE_PATH_PATTERN = /(?:\/[\w.-]+){2,}(?:\.\w+)?|[A-Z]:\\[\w\\.-]+/;

/** How many lines above and below a weak error word its confirmation may be. */
const CONFIRM_LINES_ABOVE = 2;
const CONFIRM_LINES_BELOW = 20;
/** How many lines above and below a capital FAIL/FAILED confirms (review 7b X4). */
const FAIL_LINES = 3;

/** The longest token after "at" read as a stack frame's place: longer is no file:line. */
const FRAME_TOKEN_MAX = 300;

type Span = [start: number, end: number];

/**
 * Whether a token after "at" is a stack frame's place: a file with a line,
 * "src/app.ts:12:5", "/x/y.js:4", "C:\x\y.js:1:2", "node:internal/x:9", or
 * "fn(Bar.java:42)". It needs a path separator or a file extension before
 * ":line", so "at noon, 15:58" is none. Plain string work on a bounded token.
 */
function frameToken(token: string): boolean {
  if (token.length === 0 || token.length > FRAME_TOKEN_MAX) return false;
  let t = token.replace(/[),;]+$/, '');
  const paren = t.lastIndexOf('(');
  if (paren >= 0) t = t.slice(paren + 1);
  const m = /:(\d+)(?::\d+)?$/.exec(t);
  if (!m) return false;
  const place = t.slice(0, m.index);
  if (place.length === 0 || /[\s()]/.test(place)) return false;
  return /[\/\\]/.test(place) || /\.[A-Za-z]\w*$/.test(place);
}

/** The spans on `line` (offset `base` in the text) that look like stack frames. */
function frameSpans(line: string, base: number, out: Span[]): void {
  const at = /\bat\s+/g;
  for (let m = at.exec(line); m; m = at.exec(line)) {
    // The function name, then the place, or the place alone: two tokens at most.
    let pos = at.lastIndex;
    for (let n = 0; n < 2 && pos < line.length; n++) {
      let end = pos;
      while (end < line.length && end - pos <= FRAME_TOKEN_MAX && !/\s/.test(line[end]!)) end++;
      if (frameToken(line.slice(pos, end).replace(/^\(/, ''))) { out.push([base + m.index, base + end]); break; }
      while (end < line.length && /\s/.test(line[end]!)) end++;
      pos = end;
    }
  }
}

/**
 * What a capture's text says about errors, worked out once per capture in
 * time linear in the text (review 7b X1): its lines, each line's confirming
 * spans, and counts over the lines so a window of lines is asked in O(1).
 */
class ErrorScreen {
  readonly starts: number[] = [];
  /** Per line, the confirming spans on it (ERROR_CONFIRM_PATTERN, stack frames), or none. */
  readonly confirms: Array<Span[] | undefined> = [];
  /** Per line, the capital FAIL/FAILED spans on it, or none. */
  readonly fails: Array<Span[] | undefined> = [];
  /** Per line, the fail/failed spans on it in any case, or none. */
  readonly lineFails: Array<Span[] | undefined> = [];
  /** confirmBefore[i]: how many of lines 0..i-1 have a confirming span; failBefore the same for FAIL. */
  private confirmBefore: number[] = [0];
  private failBefore: number[] = [0];

  constructor(readonly text: string) {
    let start = 0;
    for (;;) {
      this.starts.push(start);
      const nl = text.indexOf('\n', start);
      const line = text.slice(start, nl < 0 ? text.length : nl);
      const i = this.starts.length - 1;
      const confirms: Span[] = [];
      for (const m of line.matchAll(ERROR_CONFIRM_PATTERN)) confirms.push([start + m.index!, start + m.index! + m[0].length]);
      frameSpans(line, start, confirms);
      const fails: Span[] = [];
      for (const m of line.matchAll(UPPER_FAIL_PATTERN)) fails.push([start + m.index!, start + m.index! + m[0].length]);
      if (confirms.length) this.confirms[i] = confirms;
      if (fails.length) this.fails[i] = fails;
      const lineFails: Span[] = [];
      for (const m of line.matchAll(SAME_LINE_FAIL_PATTERN)) lineFails.push([start + m.index!, start + m.index! + m[0].length]);
      if (lineFails.length) this.lineFails[i] = lineFails;
      this.confirmBefore.push(this.confirmBefore[i]! + (confirms.length ? 1 : 0));
      this.failBefore.push(this.failBefore[i]! + (fails.length ? 1 : 0));
      if (nl < 0) break;
      start = nl + 1;
    }
  }

  /** The line holding offset `index`, searching up from `from` (matches come in order). */
  lineAt(index: number, from = 0): number {
    let lo = from, hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= index) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  lineEnd(i: number): number {
    return i + 1 < this.starts.length ? this.starts[i + 1]! - 1 : this.text.length;
  }

  /**
   * Whether a weak error word at `index` (`length` long, on line `line`) is
   * confirmed: by a confirming span from 2 lines above it to 20 below (owner
   * AW2, review 7 V2: bun test and soft-wrapped Node errors put the frame
   * several lines below the message; anywhere on the screen, a mail subject
   * and a clock made an error), or by a capital FAIL/FAILED within 3 lines (a
   * runner's summary sits by its failure; further off it is another mail or
   * chat row, review 7b X4). No confirmation may be the word itself: "permission
   * denied" does not confirm its "denied", nor "Compilation failed" its
   * "failed" (X4).
   */
  confirmed(index: number, length: number, line: number): boolean {
    return this.within(this.confirms, this.confirmBefore, index, length, line, CONFIRM_LINES_ABOVE, CONFIRM_LINES_BELOW)
      || this.within(this.fails, this.failBefore, index, length, line, FAIL_LINES, FAIL_LINES)
      || (this.labelsLine(index, length, line) && !!this.lineFails[line]?.some(([s, e]) => e <= index || s >= index + length));
  }

  /** Whether the weak word at `index` opens its line as a label: "Error:", "error :". */
  private labelsLine(index: number, length: number, line: number): boolean {
    if (this.text.slice(this.starts[line]!, index).trim() !== '') return false;
    return /^\s*:/.test(this.text.slice(index + length, index + length + 8));
  }

  /** Whether a span of `spans` from `above` lines above `line` to `below` below is not the word at index..index+length. */
  private within(spans: Array<Span[] | undefined>, before: number[], index: number, length: number, line: number, above: number, below: number): boolean {
    const from = Math.max(0, line - above);
    const to = Math.min(this.starts.length - 1, line + below);
    const own = spans[line];
    const others = before[to + 1]! - before[from]! - (own ? 1 : 0);
    if (others > 0) return true;
    return !!own && own.some(([s, e]) => e <= index || s >= index + length);
  }

  /**
   * Every error on screen: each match of `pattern` that `accept` takes,
   * keyed by its own line (or up to 80 characters each side of it on a long
   * line), so what changes on other lines does not make it a new error. The
   * key is lower case, with whitespace collapsed and digits as '#', so OCR
   * jitter in a count, a line number or a clock does not either (review W6).
   */
  errorLines(pattern: RegExp, accept: (index: number, length: number, line: number) => boolean = () => true): Array<{ key: string; text: string; index: number; line: number }> {
    const out: Array<{ key: string; text: string; index: number; line: number }> = [];
    const keys = new Set<string>();
    let line = 0;
    for (const m of this.text.matchAll(new RegExp(pattern.source, 'gi'))) {
      const idx = m.index ?? 0;
      line = this.lineAt(idx, line);
      if (!accept(idx, m[0].length, line)) continue;
      const key = this.text
        .slice(Math.max(this.starts[line]!, idx - 80), Math.min(this.lineEnd(line), idx + m[0].length + 80))
        .toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
      if (keys.has(key)) continue;
      keys.add(key);
      out.push({ key, text: m[0], index: idx, line: this.starts[line]! });
    }
    return out;
  }
}

export class ContextTracker {
  private config: AwarenessConfig;
  private currentContext: ScreenContext | null = null;
  private previousContext: ScreenContext | null = null;
  private currentSessionId: string | null = null;
  private currentSessionApps: Set<string> = new Set();
  private currentSessionLastObservedAt = 0;
  private sameWindowSince: number = 0;
  private lastOcrTextHash: string = '';
  private lastActivityTimestamp: number = 0;
  private lastErrorText: string = '';
  private lastErrorTimestamp: number = 0;
  /** Per app, the error lines (errorLines keys) already reported and still on screen. */
  private seenErrorKeys = new Map<string, Set<string>>();
  /** The machine (sidecar id) of the last capture: the one whose clocks own_front pauses. */
  private lastCaptureSource = '';
  /** Where the current own_front pause began (the last activity before it); 0 when none. */
  private pauseStartedAt = 0;
  private stuckReported: boolean = false;
  /** Full-text OCR hash, used only for redundancy (see processCapture). */
  private lastFullOcrHash: string = '';
  // Explicit window events are hints, never edits to a processed capture.
  // Scope metadata to its source so another computer cannot supply its title.
  private pendingWindowInfo = new Map<string, { appName: string; windowTitle: string; timestamp: number }>();
  private capturedWindowInfo = new Map<string, { appName: string; windowTitle: string; timestamp: number }>();
  private struggleDetector: StruggleDetector;

  constructor(config: AwarenessConfig) {
    this.config = config;
    this.struggleDetector = new StruggleDetector({
      graceMs: config.struggle_grace_ms ?? 120_000,
      cooldownMs: config.struggle_cooldown_ms ?? 180_000,
    });
  }

  /**
   * Process a new screen capture. Returns the context and any detected events.
   */
  processCapture(captureId: string, ocrText: string, rawWindowTitle?: string, capturedAt?: number,
    source: { appName?: string; sidecarId?: string } = {}): {
    context: ScreenContext;
    events: AwarenessEvent[];
    /**
     * True when this capture told us nothing new: same window, byte-identical
     * OCR text, no events. The sidecar only sends captures whose pixels moved,
     * so these are cursor blinks, clocks and video frames — real screen churn
     * with no change in what the user is doing. Callers skip the derived
     * writes (entity graph, observation log, suggestion eval) for these.
     */
    isRedundant: boolean;
  } {
    const now = capturedAt ?? Date.now();
    const events: AwarenessEvent[] = [];
    const priorFullOcrHash = this.lastFullOcrHash;
    const fullOcrHash = simpleHash(ocrText, ocrText.length);

    const sourceKey = source.sidecarId ?? '';
    const pending = this.pendingWindowInfo.get(sourceKey);
    const hint = pending && pending.timestamp <= now ? pending : undefined;
    // A capture supersedes hints up to its timestamp, including conflicting
    // hints. Future hints wait for a later capture instead of changing history.
    if (hint) this.pendingWindowInfo.delete(sourceKey);
    // Hints can be partial too. Combine only non-conflicting supplied fields,
    // then fill remaining gaps from a compatible confirmed snapshot.
    const usableHint = hint &&
      (!source.appName || !hint.appName || source.appName === hint.appName) &&
      (!rawWindowTitle || !hint.windowTitle || rawWindowTitle === hint.windowTitle) ? hint : undefined;
    const observedApp = source.appName || usableHint?.appName;
    const observedTitle = rawWindowTitle || usableHint?.windowTitle;
    const last = this.capturedWindowInfo.get(sourceKey);
    const fallback = last &&
      (!observedApp || observedApp === last.appName) &&
      (!observedTitle || observedTitle === last.windowTitle) ? last : undefined;
    const parsed = this.parseWindowInfo(ocrText, observedTitle || fallback?.windowTitle);
    // Native app identity is authoritative. Title parsing is a legacy fallback.
    const appName = observedApp || fallback?.appName || parsed.appName;
    const { windowTitle, url, filePath } = parsed;

    // Detect context change
    const isAppChange = this.currentContext !== null &&
      (this.currentContext.appName !== appName || this.currentContext.windowTitle !== windowTitle);

    const isSignificantChange = isAppChange || this.currentContext === null;

    // A narrower signal than isSignificantChange: the *application* changed,
    // not just its window title. Title churn (browser tabs, editor files,
    // media players) makes isSignificantChange true on nearly every capture,
    // which is useless as a "something happened" gate.
    const isAppSwitch = this.currentContext === null ||
      this.currentContext.appName !== appName;

    // Session management
    const idleGap = this.lastActivityTimestamp > 0 ? (now - this.lastActivityTimestamp) : 0;
    const isIdleReturn = idleGap > IDLE_RETURN_MS;

    if (isAppChange || isIdleReturn || !this.currentSessionId) {
      // Close before replacing the session, including a return to the same
      // window after a capture gap. A repeated close produces no second event.
      // After a capture gap the session ended somewhere inside the gap, so
      // count at most the idle threshold of it (as activity analytics caps a
      // long gap) instead of stretching it to the returning capture.
      const closeAt = isIdleReturn ? Math.min(now, this.currentSessionLastObservedAt + IDLE_RETURN_MS) : now;
      const ended = this.endCurrentSession(closeAt);
      if (ended) events.push(ended);

      // Start new session
      const session = createSession({ startedAt: now, apps: [appName] });
      this.currentSessionId = session.id;
      this.currentSessionApps = new Set([appName]);
      this.currentSessionLastObservedAt = now;
      events.push({
        type: 'session_started',
        data: { sessionId: session.id, appName },
        timestamp: now,
      });
    }

    // Captures keep their source timestamps and processing order. A late
    // observation must not move this session's end bound backward.
    this.currentSessionLastObservedAt = Math.max(this.currentSessionLastObservedAt, now);

    // Track app in current session
    if (this.currentSessionId && appName) {
      this.currentSessionApps.add(appName);
      incrementSessionCaptureCount(this.currentSessionId);
    }

    // Context change event
    if (isAppChange) {
      events.push({
        type: 'context_changed',
        schemaVersion: AWARENESS_ACTIVITY_SCHEMA_VERSION,
        data: {
          fromApp: this.currentContext?.appName ?? 'unknown',
          toApp: appName,
          fromWindow: this.currentContext?.windowTitle ?? '',
          toWindow: windowTitle,
        },
        timestamp: now,
      });
      this.sameWindowSince = now;
      this.lastOcrTextHash = '';
      this.stuckReported = false;
      this.struggleDetector.reset();
    }

    // Track same-window duration for stuck detection
    if (!isAppChange && this.currentContext) {
      // Same window — check if stuck
      if (this.sameWindowSince === 0) {
        this.sameWindowSince = now;
      }

      const sameWindowDuration = now - this.sameWindowSince;
      const ocrHash = simpleHash(ocrText);
      const textUnchanged = ocrHash === this.lastOcrTextHash;

      // Fire once per stuck episode, not once per capture. Without this the
      // event repeats on every capture for as long as the window stays put,
      // and because stuck is an escalation signal that means a billed vision
      // call every cooldown — indefinitely, for a screen that is merely
      // showing a video or a progress bar.
      if (sameWindowDuration > this.config.stuck_threshold_ms && textUnchanged) {
        if (!this.stuckReported) {
          this.stuckReported = true;
          events.push({
            type: 'stuck_detected',
            data: {
              windowTitle,
              appName,
              durationMs: sameWindowDuration,
              ocrPreview: ocrText.slice(0, 200),
            },
            timestamp: now,
          });
        }
      } else if (!textUnchanged) {
        // The user did something — the next stall is a new episode.
        this.stuckReported = false;
      }

      this.lastOcrTextHash = ocrHash;
    } else {
      this.sameWindowSince = now;
      this.lastOcrTextHash = simpleHash(ocrText);
      this.stuckReported = false;
    }

    // Struggle detection (behavioral analysis beyond simple stuck)
    const struggleResult = this.struggleDetector.evaluate(ocrText, appName, windowTitle, now);
    if (struggleResult) {
      events.push({
        type: 'struggle_detected',
        data: {
          appName,
          windowTitle,
          appCategory: struggleResult.appCategory,
          compositeScore: struggleResult.compositeScore,
          signals: struggleResult.signals,
          durationMs: struggleResult.durationMs,
          ocrPreview: ocrText.slice(0, 500),
        },
        timestamp: now,
      });
    }

    // Error detection in OCR text
    // First, filter out lines that are JARVIS's own log output
    const filteredOcrText = ocrText
      .split('\n')
      .filter(line => !JARVIS_LOG_PREFIX.test(line))
      .join('\n');

    // Strong lines, and weak ones confirmed nearby, keyed as one set per
    // capture (review 3 B2): a new weak error below a strong one is new, and
    // an old weak one is not new when a strong one above it scrolls away. A
    // line with a strong word is keyed by that word only.
    const screen = new ErrorScreen(filteredOcrText);
    const strongLines = screen.errorLines(STRONG_ERROR_PATTERN);
    const strongLineStarts = new Set(strongLines.map(e => e.line));
    // Weak errors only fire with confirming context (stack trace, etc.) near
    // them (ErrorScreen.confirmed; owner decision AW2, 11 Dec 2026): anywhere on the
    // screen, a mail subject with "error" in it and a clock elsewhere made an
    // error.
    const weakLines = screen.errorLines(WEAK_ERROR_PATTERN, (idx, len, line) => screen.confirmed(idx, len, line))
      .filter(e => !strongLineStarts.has(e.line));

    // Fire once per error on screen, as stuck fires once per stall: an error
    // still showing is not a new one. It used to come back every 30 s for as
    // long as it stayed, each time a vision call with a full screenshot
    // (Windows test, 11 Dec 2026). Every error line on screen is keyed, so a
    // new one below an old one in the scrollback is new (review W4). An
    // error is forgotten when a capture of the same app, whatever its title
    // (terminals retitle themselves, W5), has text without it; an empty text
    // is no reading at all (OCR off or failed), so it ends nothing.
    const seen = this.seenErrorKeys.get(appName);
    const onScreen = [...strongLines, ...weakLines];
    if (seen && (onScreen.length || ocrText.trim())) {
      const present = new Set(onScreen.map(e => e.key));
      for (const key of seen) if (!present.has(key)) seen.delete(key);
    }
    const fresh = onScreen.find(e => !seen?.has(e.key));
    if (fresh) {
      // Don't re-fire the same error text within 30 seconds.
      const sameError = fresh.text.toLowerCase() === this.lastErrorText.toLowerCase();
      const cooldownExpired = (now - this.lastErrorTimestamp) > 30_000;
      if (!sameError || cooldownExpired) {
        const errorContext = filteredOcrText.slice(Math.max(0, fresh.index - 100), fresh.index + 200);
        events.push({
          type: 'error_detected',
          data: {
            errorText: fresh.text,
            errorContext: errorContext.trim(),
            appName,
            windowTitle,
          },
          timestamp: now,
        });

        this.lastErrorText = fresh.text;
        this.lastErrorTimestamp = now;
        const keys = seen ?? new Set<string>();
        for (const e of onScreen) keys.add(e.key);
        this.seenErrorKeys.set(appName, keys);
      }
    }

    // Build context object
    const context: ScreenContext = {
      captureId,
      timestamp: now,
      appName,
      windowTitle,
      url,
      filePath,
      ocrText,
      sessionId: this.currentSessionId!,
      isSignificantChange,
      isAppSwitch,
    };

    // Update state
    this.previousContext = this.currentContext;
    this.currentContext = context;
    this.capturedWindowInfo.set(sourceKey, { appName, windowTitle, timestamp: now });
    this.lastActivityTimestamp = now;
    this.lastCaptureSource = sourceKey;
    this.pauseStartedAt = 0;

    // Hashed in full, not through simpleHash: that one samples the first 2000
    // characters, which for an IDE sidebar, a persistent nav or a long
    // document header is fixed chrome. Treating those captures as redundant
    // would drop the body the user is actually reading out of the entity graph
    // and the observation log.
    const isRedundant = !isAppChange &&
      priorFullOcrHash !== '' &&
      priorFullOcrHash === fullOcrHash &&
      events.length === 0;
    this.lastFullOcrHash = fullOcrHash;

    return { context, events, isRedundant };
  }

  getCurrentContext(): ScreenContext | null {
    return this.currentContext;
  }

  getPreviousContext(): ScreenContext | null {
    return this.previousContext;
  }

  getCurrentSession(): { id: string; topic: string | null; startedAt: number } | null {
    if (!this.currentSessionId) return null;
    return {
      id: this.currentSessionId,
      topic: null, // Topic set later by intelligence layer
      startedAt: this.sameWindowSince || Date.now(),
    };
  }

  /**
   * Cache an explicit context event until a capture confirms the observation.
   * Only processCapture compares/commits snapshots and emits context_changed;
   * repeating a hint before or after that capture cannot create a second event.
   */
  updateWindowInfo(appName: string, windowTitle: string, timestamp = Date.now(), sidecarId?: string): void {
    const sourceKey = sidecarId ?? '';
    const captured = this.capturedWindowInfo.get(sourceKey);
    const pending = this.pendingWindowInfo.get(sourceKey);
    if (captured && timestamp <= captured.timestamp) return;
    if (pending && timestamp < pending.timestamp) return;
    this.pendingWindowInfo.set(sourceKey, { appName, windowTitle, timestamp });
  }

  /**
   * Report idle/stuck state from sidecar idle_detected event.
   */
  reportIdle(appName: string, durationMs: number): void {
    // The struggle detector already handles stuck detection from processCapture,
    // but this provides an external signal from the sidecar's window observer.
    // We can use it to supplement the stuck detection threshold.
    if (this.currentContext && durationMs > 0) {
      this.sameWindowSince = Date.now() - durationMs;
    }
  }

  /**
   * Jarvis itself was in front at `timestamp` (the desktop app's own_front
   * mark). That time is paused, not counted (review 7 V4/V5): the time since
   * the last activity is taken out of the same-window clock (no time stuck),
   * and the activity clock moves to now (no idle gap, so no session ends).
   * On return the timers go on from where they were.
   */
  pauseFor(timestamp: number, sidecarId = ''): void {
    // Only the machine the clocks are about pauses them: Jarvis in front on
    // another one says nothing about this screen (review 7b X7).
    if (sidecarId !== this.lastCaptureSource) return;
    if (this.lastActivityTimestamp <= 0) return;
    // At most OWN_FRONT_PAUSE_MS: past that, as for a machine left alone,
    // the time counts as idle as it did before the pause existed (X7).
    if (this.pauseStartedAt === 0) this.pauseStartedAt = this.lastActivityTimestamp;
    const until = Math.min(timestamp, this.pauseStartedAt + OWN_FRONT_PAUSE_MS);
    if (until <= this.lastActivityTimestamp) return;
    const paused = until - this.lastActivityTimestamp;
    if (this.sameWindowSince > 0) this.sameWindowSince += paused;
    this.lastActivityTimestamp = until;
  }

  endCurrentSession(timestamp = Date.now()): SessionEndedEvent | null {
    if (!this.currentSessionId) return null;
    const endedAt = Math.max(timestamp, this.currentSessionLastObservedAt);
    const event: SessionEndedEvent = Object.freeze({
      type: 'session_ended',
      schemaVersion: AWARENESS_ACTIVITY_SCHEMA_VERSION,
      data: Object.freeze({
        sessionId: this.currentSessionId,
        apps: Object.freeze(Array.from(this.currentSessionApps)),
      }),
      timestamp: endedAt,
    });
    try {
      // Persist the same snapshot in one write. Ending must not erase an
      // already stored topic/summary, and event/row timestamps must agree.
      updateSession(event.data.sessionId, { apps: [...event.data.apps], ended_at: endedAt });
    } catch { /* DB may already be closed during shutdown */ }
    this.currentSessionId = null;
    this.currentSessionApps.clear();
    this.currentSessionLastObservedAt = 0;
    return event;
  }

  /**
   * Parse window title and OCR text to extract app name, URL, file path.
   */
  private parseWindowInfo(ocrText: string, rawWindowTitle?: string): {
    appName: string;
    windowTitle: string;
    url: string | null;
    filePath: string | null;
  } {
    const windowTitle = rawWindowTitle || '';

    // Extract app name from window title (typically "Content - AppName" or "AppName - Content")
    let appName = 'Unknown';
    if (windowTitle) {
      const parts = windowTitle.split(/\s[-–—]\s/);
      if (parts.length >= 2) {
        // Last part is usually the app name
        appName = parts[parts.length - 1]!.trim();
      } else {
        appName = windowTitle.trim();
      }
    }

    // Extract URL from OCR text or window title
    const urlMatch = (windowTitle + ' ' + ocrText).match(URL_PATTERN);
    const url = urlMatch ? urlMatch[0] : null;

    // Extract file path from window title
    const fileMatch = windowTitle.match(FILE_PATH_PATTERN);
    const filePath = fileMatch ? fileMatch[0] : null;

    return { appName, windowTitle, url, filePath };
  }
}

/**
 * Simple string hash for quick comparison (not cryptographic).
 */
function simpleHash(str: string, sampleLength: number = 2000): string {
  let hash = 0;
  const sample = str.slice(0, sampleLength);
  for (let i = 0; i < sample.length; i++) {
    const char = sample.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0; // Convert to 32bit integer
  }
  return hash.toString(36);
}
