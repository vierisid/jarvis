import type { Server, ServerWebSocket } from 'bun';
import { markPanelSession } from './panel-session-marker.ts';
import { debugRpcGate } from '../daemon/debug-rpc-gate.ts';
import { notchGatedPath } from '../notch/demo-gate.ts';
import { timingSafeEqual } from 'node:crypto';
import { isOpenAccessHostAllowed } from './open-access-host.ts';
import path from 'node:path';
import { isWithin } from '../util/path.ts';
import type { SidecarManager } from '../sidecar/manager.ts';
import { PANEL_SESSION_COOKIE } from '../sidecar/panel-sessions.ts';
import { getCookie } from '../util/cookie.ts';
import { NOTCH_PAGE_PATHNAME, cspScriptHash, notchPageCsp, withSecurityHeaders } from './security-headers.ts';
import { rejectsCrossSiteWrite } from './cross-site-guard.ts';
import { isServiceWorkerScriptRequest, serviceWorkerKillSwitch } from './service-worker-kill-switch.ts';
import { limitUndeclaredBody, MAX_REQUEST_BODY_BYTES } from '../util/bounded-body.ts';
import { checkDatabaseFile, databaseLostMessage } from '../vault/db-guard.ts';
import { isStorageWriteError, noteStorageFailure, plainStorageResponse, storageFailureBody } from '../vault/storage-health.ts';

/** Constant-time string comparison to prevent timing attacks */
export type WSMessage = {
  type: 'chat' | 'cancel' | 'command' | 'status' | 'stream' | 'error' | 'notification'
      | 'brief_chat_send' | 'brief_chat_cancel' | 'brief_chat_subscribe' | 'brief_chat_unsubscribe'
      | 'brief_chat_event' | 'brief_chat_audio' | 'brief_chat_ack' | 'brief_chat_sync' | 'brief_chat_error' | 'brief_chat_memory' | 'brief_chat_refresh'
      | 'tts_start' | 'tts_text' | 'tts_end' | 'voice_start' | 'voice_end' | 'voice_text'
      | 'interview_start' | 'interview_user_message' | 'interview_assistant' | 'interview_done' | 'interview_error'
      // A dashboard loaded before the interview became text-only can still
      // send `interview_listen`; the daemon answers `interview_listen_state`
      // with reason 'text-only' so it stops waiting on a microphone.
      | 'interview_listen' | 'interview_listen_stop' | 'interview_listen_state'
      // A native panel's answer to a room_action that carried a resultId:
      // { resultId, accepted }. See src/daemon/room-action-results.ts.
      | 'room_action_result'
      // The dashboard asked to run a room action asks to go ahead just before
      // it runs it, { resultId }, and is told { resultId, granted } (#1025).
      | 'room_action_claim' | 'room_action_claim_result'
      | 'thinking_start' | 'thinking_end'
      | 'workflow_event'
      | 'goal_event'
      | 'site_event'
      // Premium realtime voice (gpt-realtime-2). `realtime_status` reports
      // session live/closed/error for the UI indicator; `realtime_transcript`
      // streams user/assistant transcript text. See docs/GPT_REALTIME_2_INTEGRATION.md.
      | 'realtime_status' | 'realtime_transcript'
      // Conv-tier task lifecycle event. Fires when the conversation LLM
      // delegates work to a task tier and during its life: started, then
      // completed | failed | cancelled. Tasks that pause for clarification
      // also fire a task_started event when they later resume.
      //
      // Payload:
      //   {
      //     type: 'task_started' | 'task_completed' | 'task_failed' | 'task_cancelled',
      //     task_id: string,        // stable id; same across pause + resume
      //     template: 'research' | 'code' | 'plan' | 'write' | 'general',
      //     intent: string,         // conv LLM's paraphrase of what to do
      //     status: 'running' | 'completed' | 'failed' | 'cancelled',
      //     elapsedMs: number,      // wall-clock since task started
      //     summary?: string,       // present on completed/failed/cancelled
      //   }
      //
      // Consuming (e.g. for a status pill component):
      //   const ws = new WebSocket('ws://host:port/ws');
      //   ws.onmessage = (e) => {
      //     const msg = JSON.parse(e.data);
      //     if (msg.type !== 'task_event') return;
      //     const p = msg.payload;
      //     switch (p.type) {
      //       case 'task_started':   pillsByTaskId.set(p.task_id, { template: p.template, intent: p.intent, startedAt: Date.now() }); break;
      //       case 'task_completed':
      //       case 'task_failed':
      //       case 'task_cancelled': pillsByTaskId.delete(p.task_id); break;
      //     }
      //   };
      //
      // Note: a task can fire task_started multiple times (initial dispatch
      // + each resume after a needs_input pause). Treat task_started as
      // "show pill"; treat any terminal event as "hide pill". Pauses
      // (needs_input) are NOT emitted as task_event - the conv LLM handles
      // them by asking the user via the regular chat stream.
      | 'task_event'
      // Emitted after DB-backed settings are hot-applied to the running
      // daemon (per-section apply or POST /api/config/reload / SIGHUP).
      // Payload: { sections: string[], ok: boolean, errors?: { section, error }[] }
      // — section names and error strings only, never setting values.
      | 'settings_applied';
  payload: unknown;
  id?: string;
  priority?: 'urgent' | 'normal' | 'low';
  timestamp: number;
};

export type WSClientHandler = {
  onMessage: (msg: WSMessage, ws: ServerWebSocket<unknown>) => Promise<WSMessage | void>;
  onBinaryMessage?: (data: Buffer, ws: ServerWebSocket<unknown>) => Promise<void>;
  onConnect: (ws: ServerWebSocket<unknown>) => void;
  onDisconnect: (ws: ServerWebSocket<unknown>) => void;
};

/** What a daemon socket carries from its upgrade. */
type WsData = { sidecar_id?: string; channel?: string; proxy_target?: string; proxy_protocols?: string[]; panel_session?: string; client?: 'dashboard'; _proxyUpstream?: WebSocket };

type RouteHandler = (req: Request) => Response | Promise<Response>;
type MethodRoutes = { [method: string]: RouteHandler };

/** 401 HTML page loaded from auth-error.html */
const AUTH_ERROR_HTML = await Bun.file(path.join(import.meta.dir, 'auth-error.html')).text();

/** Inline script injected into authed HTML pages — strips ?token= from the hash. */
const TOKEN_STRIP_SCRIPT = `<script>(function(){var h=location.hash,i=h.indexOf('?');if(i===-1)return;var p=new URLSearchParams(h.slice(i));if(!p.has('token'))return;p.delete('token');var c=h.slice(0,i),r=p.toString();if(r)c+='?'+r;location.replace(location.pathname+location.search+c)})()</script>`;
/** The token strip's hash, for a page whose policy allows only scripts it names (the notch's). */
const TOKEN_STRIP_HASH = cspScriptHash(TOKEN_STRIP_SCRIPT.slice('<script>'.length, -'</script>'.length));
/** The policy the notch's page is served with (security-headers.ts). */
export const NOTCH_PAGE_CSP = notchPageCsp([TOKEN_STRIP_HASH]);


function isPublicRoute(pathname: string, method: string): boolean {
  return (
    pathname === '/health' ||
    pathname === '/sidecar/connect' ||
    pathname === '/api/sidecars/.well-known/jwks.json' ||
    pathname.startsWith('/api/webhooks/') ||
    // The control-plane bench endpoint bypasses the dashboard access-token gate
    // ONLY when the daemon was started with a valid JARVIS_DEBUG_RPC secret —
    // and it is still independently protected by that secret echoed as a
    // header (see api-routes.ts). Without the gate the route does not exist.
    (pathname === '/api/debug/rpc' && debugRpcGate() !== null) ||
    // The notch's demo endpoint, on the same terms: no session, its own
    // secret, and absent unless that gate is open (notch/demo-gate.ts).
    notchGatedPath(pathname) ||
    method === 'OPTIONS'
  );
}

/**
 * The subprotocols a dev-server HMR client asked for (`Sec-WebSocket-Protocol`,
 * e.g. Vite's `vite-hmr`). The bridge must answer with one of them: a browser
 * fails a handshake that offered a protocol and got none back, and Vite
 * ignores an upgrade that does not carry its own. Tokens only (RFC 6455).
 */
export function requestedSubprotocols(req: Request): string[] {
  const raw = req.headers.get('sec-websocket-protocol');
  if (!raw) return [];
  return raw.split(',').map((p) => p.trim()).filter((p) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(p)).slice(0, 8);
}

/** The handshake answer for the bridge: the first requested protocol, offered upstream too. */
function subprotocolHeaders(protocols: string[]): { headers?: Record<string, string> } {
  return protocols.length ? { headers: { 'Sec-WebSocket-Protocol': protocols[0]! } } : {};
}

/**
 * The same-origin path to redirect to once `token` is dropped from `url`.
 * Leading slashes collapse to one: a request for `//evil.example/x` has that
 * pathname, and a `Location` starting `//` is a link to another host.
 */
export function withoutTokenParam(url: URL): string {
  const params = new URLSearchParams(url.searchParams);
  params.delete('token');
  const qs = params.toString();
  return '/' + url.pathname.replace(/^[/\\]+/, '') + (qs ? '?' + qs : '');
}

/** Frames held for a dev-server bridge while its upstream socket connects. */
const PROXY_PENDING_MAX_FRAMES = 64;
/** ...and their total size in bytes, so the hold is not 64 x maxPayloadLength. */
const PROXY_PENDING_MAX_BYTES = 1024 * 1024;

/** Simple sliding-window rate limiter for proxy requests */
class ProxyRateLimiter {
  private windowMs: number;
  private maxRequests: number;
  private requests: number[] = [];

  constructor(windowMs = 10_000, maxRequests = 200) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
  }

  allow(): boolean {
    const now = Date.now();
    // Evict stale entries
    while (this.requests.length > 0 && this.requests[0]! < now - this.windowMs) {
      this.requests.shift();
    }
    if (this.requests.length >= this.maxRequests) return false;
    this.requests.push(now);
    return true;
  }
}

/** 503 with the plain reason when the database file Jarvis opened is gone; null otherwise. */
function databaseLostResponse(): Response | null {
  checkDatabaseFile();
  const message = databaseLostMessage();
  return message ? Response.json({ error: message, code: 'database_lost' }, { status: 503 }) : null;
}

export class WebSocketServer {
  private server: Server<any> | null = null;
  private clients: Set<ServerWebSocket<unknown>> = new Set();
  private handler: WSClientHandler | null = null;
  private port: number;
  /** When set, bind a unix-domain socket instead of the TCP port (hosted mode). */
  private unixPath: string | null = null;
  /**
   * Synchronous `process.on('exit')` cleanup for the unix socket, registered
   * at bind. Guarantees the socket file is removed on ANY graceful process
   * exit regardless of shutdown-ordering (the daemon stops several slow
   * services before it reaches this one, and `jarvis stop`'s grace window can
   * SIGKILL mid-shutdown before an ordered stop() runs). Removed by stop() to
   * avoid stale handlers across restart-in-place. (SIGKILL is uncatchable; the
   * next start's pre-bind unlink covers that abnormal case.)
   */
  private exitCleanup: (() => void) | null = null;
  private startTime: number = 0;
  private apiRoutes: Map<string, MethodRoutes> = new Map();
  private staticDir: string | null = null;
  private publicDir: string | null = null;
  private sidecarManager: SidecarManager | null = null;
  /**
   * Authenticated by default: every non-public route requires a live PANEL
   * SESSION (src/sidecar/panel-sessions.ts), which is opened by exchanging an
   * access token that was itself minted from an enrollment JWT. The ONLY way
   * to open the dashboard without one is the explicit config escape hatch
   * `auth.insecure_open_access: true` (pre-enrollment setup; see docs).
   */
  private insecureOpenAccess = false;
  private corsOrigin: string | null = null;
  private proxyLimiter = new ProxyRateLimiter();
  /** Request-body limit in bytes, declared or chunked; a test lowers it. */
  private maxRequestBodyBytes = MAX_REQUEST_BODY_BYTES;
  /** Bun's own limit when a test sets it apart from the backstop; null = the same. */
  private nativeBodyLimitBytes: number | null = null;

  constructor(port: number = 3142, unixPath?: string, private readonly hostname?: string) {
    this.port = port;
    this.unixPath = unixPath ?? null;
    this.corsOrigin = `http://localhost:${port}`;
  }

  setInsecureOpenAccess(enabled: boolean): void {
    this.insecureOpenAccess = enabled;
  }

  /**
   * Lower the request-body limit (tests); takes effect at the next start().
   * `nativeBytes` sets Bun's maxRequestBodySize apart from the backstop, so a
   * test on Bun >= 1.4 (which applies it to chunked bodies itself) can still
   * reach the backstop.
   */
  setMaxRequestBodyBytes(bytes: number, nativeBytes?: number): void {
    this.maxRequestBodyBytes = bytes;
    this.nativeBodyLimitBytes = nativeBytes ?? null;
  }

  setCorsOrigin(origin: string): void {
    this.corsOrigin = origin.replace(/\/+$/, '');
  }

  setHandler(handler: WSClientHandler): void {
    this.handler = handler;
  }

  setSidecarManager(manager: SidecarManager): void {
    this.sidecarManager = manager;
  }

  private siteProxy: import('../sites/proxy.ts').SiteProxy | null = null;

  setSiteProxy(proxy: import('../sites/proxy.ts').SiteProxy): void {
    this.siteProxy = proxy;
  }

  /**
   * Register API route handlers (method-based).
   * Example: setApiRoutes({ '/api/health': { GET: handler } })
   */
  setApiRoutes(routes: Record<string, MethodRoutes>): void {
    for (const [path, methods] of Object.entries(routes)) {
      this.apiRoutes.set(path, methods);
    }
  }

  /**
   * Set directory for serving static files (pre-built dashboard).
   */
  setStaticDir(dir: string): void {
    this.staticDir = dir;
  }

  /**
   * Set directory for serving public assets (models, WASM, etc.).
   * Falls through to this if file not found in staticDir.
   */
  setPublicDir(dir: string): void {
    this.publicDir = dir;
  }

  start(): void {
    if (this.server) {
      console.warn('[WebSocketServer] Server already running');
      return;
    }

    this.startTime = Date.now();
    const self = this;

    // Unix mode: remove a stale socket file from a previous run first, or
    // bind fails with EADDRINUSE even though nothing is listening. The socket
    // must also be BORN 0660 (umask), not chmod'd after the fact - between
    // bind and a post-hoc chmod the file briefly carries the process umask,
    // and on a shared host that window is the tenant boundary.
    let restoreUmask: number | null = null;
    if (this.unixPath) {
      try { require('node:fs').unlinkSync(this.unixPath); } catch { /* absent */ }
      restoreUmask = process.umask(0o117); // 0666 & ~0117 = 0660
    }

    // Bun accepts either { port } or { unix } (mutually exclusive variants of
    // a discriminated union). TypeScript can't narrow a conditional spread to
    // one variant, so the pair is cast to the port variant; at runtime Bun
    // receives exactly one of the two keys.
    const listenOpts = (this.unixPath ? { unix: this.unixPath } : { port: this.port, ...(this.hostname ? { hostname: this.hostname } : {}) }) as { port: number };
    // The routing below, kept apart from Bun.serve so every request passes
    // the body limit in `fetch` before it is routed.
    const routing = {
      // `native` is the request Bun handed in; `req` may be a rebuilt copy
      // (limitUndeclaredBody), which server.timeout and requestIP do not know.
      async fetch(req: Request, server: Server<WsData>, native: Request): Promise<Response | undefined> {
        const url = new URL(req.url);
        const pathname = url.pathname;
        /** Set by the auth block when this request carried a live panel
         *  session; read by the /ws upgrade to bind the socket to it. */
        let panelSessionId: string | null = null;

        // Before auth and routing: no route on this origin may serve a service
        // worker, and a worker a site preview registered here before the proxy
        // refused them is evicted on its next update check, session or not.
        if (isServiceWorkerScriptRequest(req)) return serviceWorkerKillSwitch();

        // 0. Sidecar WebSocket upgrade (has its own JWT auth)
        if (pathname === '/sidecar/connect' && self.sidecarManager) {
          const authHeader = req.headers.get('Authorization');
          const token = authHeader?.startsWith('Bearer ')
            ? authHeader.slice(7)
            : null;
          if (!token) {
            return new Response('Missing token', { status: 401 });
          }

          const claims = await self.sidecarManager.validateToken(token);
          if (!claims) {
            return databaseLostResponse() ?? new Response('Invalid or revoked token', { status: 403 });
          }

          // A `?channel=audio` connection is the pebble's dedicated realtime
          // audio pipe — isolated from this sidecar's bulk RPC/screenshot
          // connection so a 2.4 MB capture can't queue in front of audio frames.
          // Same JWT, so it's attributable to the same sidecar (claims.sid).
          const channel = url.searchParams.get('channel') === 'audio' ? 'audio' : undefined;
          const success = server.upgrade(req, { data: { sidecar_id: claims.sid, channel } });
          if (success) return undefined;
          return new Response('WebSocket upgrade failed', { status: 500 });
        }

        // 0b. Sidecar access-token mint. Authenticated by the long-lived
        //     enrollment JWT (Authorization: Bearer) — this and /sidecar/connect
        //     are the ONLY places that credential is accepted. Returns a
        //     short-lived access token the sidecar puts in a panel's spawn
        //     URL, where it is exchanged for a panel session; the data plane
        //     (/api, /ws) then authenticates with that SESSION, never with
        //     this token and never with the enrollment JWT.
        if (pathname === '/sidecar/token' && req.method === 'POST' && self.sidecarManager) {
          // Minting records a session: not into a database file that is gone.
          const lostDb = databaseLostResponse();
          if (lostDb) return lostDb;
          const authHeader = req.headers.get('Authorization');
          const enrollTok = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
          const claims = enrollTok ? await self.sidecarManager.validateToken(enrollTok) : null;
          if (!claims?.sid) {
            return databaseLostResponse() ?? new Response('Invalid or revoked token', { status: 403 });
          }
          const minted = await self.sidecarManager.issueAccessToken(claims.sid);
          if (!minted) {
            return Response.json({ error: 'mint failed' }, { status: 500 });
          }
          return Response.json({ access_token: minted.token, expires_in: minted.expiresIn });
        }

        // 0c. Open access serves anyone who reaches the socket, so a DNS-rebound
        //     name must not count as reaching it (open-access-host.ts).
        //     Public routes keep their own checks and are reached through
        //     tunnels on any name by design.
        //     Exempt by PATH only: isPublicRoute also passes every OPTIONS
        //     request, and the dev-server proxies below forward OPTIONS.
        if (self.insecureOpenAccess && !self.unixPath && !isPublicRoute(pathname, 'GET') && !isPublicRoute(pathname, 'POST')
          && !isOpenAccessHostAllowed(req.headers.get('host'), { corsOrigin: self.corsOrigin })) {
          return new Response(
            'Forbidden: while auth.insecure_open_access is on, Jarvis answers only on localhost, an IP address, or the host of daemon.public_url. '
            + 'Open it by one of those, or set daemon.public_url to the address you use.',
            { status: 403 },
          );
        }

        // 1. Auth check. A request is authorized by a PANEL SESSION cookie
        // (panel-sessions.ts). The access token minted from the enrollment JWT
        // is now a bootstrap credential only: it arrives as ?token= on a freshly
        // spawned panel, is exchanged here for a session, and is never the thing
        // the cookie carries. The exchange is not single-use and cannot cheaply
        // be made so; panel-sessions.ts records what that costs.
        //
        // It used to BE the cookie, which made the token's 10-minute TTL the
        // session's lifetime: the panel died mid-use and no amount of retrying
        // could revive it, because only the sidecar may mint and the cookie is
        // HttpOnly. A session is refreshed by nothing and outlives no
        // revocation -- see the resolver, which re-checks enrollment.
        //
        // The long-lived enrollment JWT is still NOT accepted here, only on
        // /sidecar/connect and the mint endpoint. There is NO shared dashboard
        // token: enroll a device or (setup only) set auth.insecure_open_access.
        if (!self.insecureOpenAccess && !isPublicRoute(pathname, req.method)) {
          const cookie = getCookie(req, PANEL_SESSION_COOKIE);
          const session = cookie && self.sidecarManager
            ? self.sidecarManager.resolvePanelSession(cookie)
            : null;
          if (session) {
            // Remembered for the /ws upgrade below, which binds the socket to
            // the session so an open panel counts as live (panel-sessions.ts).
            panelSessionId = session.id;
            markPanelSession(req, session.sid);
            // A panel re-opened while its cookie is still live arrives with a
            // fresh ?token= it does not need. Redirect it away like the
            // bootstrap below does, or the credential stays in the address
            // bar, history and the Referer a preview's dev server receives.
            // Only a token this daemon minted: a dev server's own ?token=
            // (Vite's HMR socket, its pages) is not ours to strip.
            // Every `token` param is checked: a junk one first must not hide
            // a real one behind it.
            const strayTokens = url.searchParams.getAll('token');
            if (strayTokens.length > 0 && (req.method === 'GET' || req.method === 'HEAD')
              && req.headers.get('upgrade') === null
              && (await Promise.all(strayTokens.map((t) => self.sidecarManager!.verifyAccessToken(t)))).some(Boolean)) {
              return new Response(null, { status: 302, headers: { 'Location': withoutTokenParam(url) } });
            }
          }
          if (!session) {
            // No session yet (a freshly spawned panel) or a dead one. Bootstrap
            // from ?token=, then redirect to the same URL WITHOUT it so the
            // credential does not survive in the address bar or history.
            const queryToken = url.searchParams.get('token');
            const opened = queryToken && self.sidecarManager
              ? await self.sidecarManager.openPanelSession(queryToken)
              : null;
            if (opened) {
              const redirectTo = withoutTokenParam(url);
              // Mark the cookie Secure whenever the connection is TLS (directly,
              // or terminated upstream and forwarded) so the session id can't
              // leak over a downgraded http request to the same host.
              const xfProto = (req.headers.get('x-forwarded-proto') ?? '').split(',')[0]?.trim();
              const isHttps = url.protocol === 'https:' || xfProto === 'https';
              // No Max-Age on purpose: the cookie dies with the webview, and
              // the store's absolute cap is what bounds it server-side.
              const cookie = `${PANEL_SESSION_COOKIE}=${opened.id}; Path=/; SameSite=Lax; HttpOnly` +
                (isHttps ? '; Secure' : '');
              return new Response(null, {
                status: 302,
                headers: {
                  'Location': redirectTo,
                  'Set-Cookie': cookie,
                },
              });
            }
            // No valid auth — API & WebSocket get JSON 401; browsers get the auth error page
            if (pathname.startsWith('/api/') || pathname === '/ws') {
              return Response.json({ error: 'Unauthorized' }, { status: 401 });
            }
            return new Response(AUTH_ERROR_HTML, {
              status: 401,
              headers: { 'Content-Type': 'text/html' },
            });
          }
        }

        // 2. WebSocket upgrade — validate Origin to block cross-origin connections
        //    (e.g., dev server iframes on different ports attempting ws://localhost:3142/ws).
        //    Allow when Origin's host matches the request Host header, which covers
        //    reverse-proxy deployments (Opencove, Cloudflare tunnel, ngrok, etc.).
        if (pathname === '/ws') {
          const origin = req.headers.get('origin');
          if (origin) {
            const expectedOrigin = self.corsOrigin || `http://localhost:${self.port}`;
            let sameHost = false;
            try {
              const originHost = new URL(origin).host;
              const requestHost = req.headers.get('host');
              sameHost = !!requestHost && originHost === requestHost;
            } catch {
              sameHost = false;
            }
            if (origin !== expectedOrigin && !sameHost) {
              return new Response('Forbidden: origin mismatch', { status: 403 });
            }
          }
          // `client=dashboard`: a full dashboard's socket, which answers a room
          // action only when it is addressed to it (#1157). Only narrows
          // `socketAnswersBroadcastRoomActions`; it grants nothing.
          const client = url.searchParams.get('client') === 'dashboard' ? 'dashboard' as const : undefined;
          const success = server.upgrade(req, { data: { panel_session: panelSessionId ?? undefined, client } });
          if (success) return undefined;
          return new Response('WebSocket upgrade failed', { status: 500 });
        }

        // 3. Health check (always public). `version` is the pinned release the
        // process was launched from (systemd sets JARVIS_VERSION from the
        // per-instance EnvironmentFile); the hosting control plane reads it to
        // CONFIRM a rolling update actually landed on the target version rather
        // than trusting the restart. `null` on self-host (no pin).
        if (pathname === '/health') {
          return Response.json({
            status: 'ok',
            version: process.env.JARVIS_VERSION ?? null,
            uptime: Date.now() - self.startTime,
            clients: self.clients.size,
            timestamp: Date.now(),
          });
        }

        // 3b. Site builder proxy — intercept before API route matching
        // The dev-server proxies forward whatever reaches them. isPublicRoute
        // lets every OPTIONS past the auth block (for CORS preflight), which
        // then never resolves a session for it, so outside open access no
        // OPTIONS reaches a dev server at all. A same-origin preview sends no
        // preflight, and an explicit OPTIONS from it gets the daemon's answer.
        const proxyAuthorized = self.insecureOpenAccess || panelSessionId !== null;
        if (self.siteProxy && proxyAuthorized && pathname.startsWith('/api/sites/') && pathname.includes('/proxy')) {
          const match = self.siteProxy.matchProxy(pathname);
          if (match) {
            // Rate limit proxy requests
            if (!self.proxyLimiter.allow()) {
              return new Response(JSON.stringify({ error: 'Too many proxy requests' }), {
                status: 429,
                headers: { 'Content-Type': 'application/json', 'Retry-After': '10' },
              });
            }
            // WebSocket upgrade for HMR — bridge to dev server
            if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
              const targetUrl = self.siteProxy.getWebSocketTarget(match.projectId, match.subPath, url.search);
              if (!targetUrl) {
                return new Response('Dev server not running', { status: 502 });
              }
              const protocols = requestedSubprotocols(req);
              const success = server.upgrade(req, {
                // panel_session so a revoked device's dev-server bridge is hung
                // up on like any other panel socket; it passed the same auth
                // block to get here.
                data: { proxy_target: targetUrl, proxy_protocols: protocols, panel_session: panelSessionId ?? undefined },
                ...subprotocolHeaders(protocols),
              });
              if (success) return undefined;
              return new Response('WebSocket upgrade failed', { status: 500 });
            }
            // HTTP proxy
            return self.siteProxy.proxyHttp(req, match.projectId, match.subPath);
          }
        }

        // 4. API routes
        if (pathname.startsWith('/api/')) {
          // Handle CORS preflight
          if (req.method === 'OPTIONS') {
            const allowedOrigin = self.corsOrigin || `http://localhost:${self.port}`;
            return new Response(null, {
              status: 204,
              headers: {
                'Access-Control-Allow-Origin': allowedOrigin,
                'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type',
              },
            });
          }

          // The database file was deleted, emptied or swapped while running:
          // a write now would be accepted and lost. Say so instead. Pause and
          // Kill still work (safety), and reads and health answer as usual.
          if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && !pathname.startsWith('/api/authority/emergency/')) {
            const lost = databaseLostResponse();
            if (lost) return lost;
          }

          // Cross-site write guard; see cross-site-guard.ts for the reasoning.
          if (rejectsCrossSiteWrite(req.method, req.headers.get('sec-fetch-site'), isPublicRoute(pathname, req.method))) {
            return Response.json({ error: 'Cross-site requests are not accepted' }, { status: 403 });
          }

          // Saving or testing a custom connector starts it, and a program may download itself first.
          if (pathname.startsWith('/api/connectors') && (req.method === 'POST' || req.method === 'PUT')) server.timeout(native, 120);

          // Try exact match first
          const exactRoute = self.apiRoutes.get(pathname);
          if (exactRoute) {
            const handler = exactRoute[req.method];
            if (handler) {
              // Finishing onboarding prepares the OKR before the atomic dashboard handoff.
              if (pathname === '/api/onboarding-next/v1/journey/transition' && req.method === 'POST') server.timeout(native, 120);
              return handler(req);
            }
            return new Response('Method Not Allowed', { status: 405 });
          }

          // Try parameterized routes (e.g., /api/vault/entities/:id)
          for (const [pattern, methods] of self.apiRoutes) {
            const params = matchRoute(pattern, pathname);
            if (params) {
              const handler = methods[req.method];
              if (handler) {
                // Attach params to request
                (req as any).params = params;
                return handler(req);
              }
              return new Response('Method Not Allowed', { status: 405 });
            }
          }

          return Response.json({ error: 'Not found' }, { status: 404 });
        }

        // (Removed) `GET /overlay` served ui/overlay.html, the old-dashboard
        // awareness widget. The widget itself was removed earlier, for cause:
        // it auto-launched a Chromium window pointed here, which connected as
        // a WebSocket client and made the daemon's proactive TTS play THROUGH
        // it, talking over the native pebble's realtime voice (see the
        // "(Removed)" note in daemon/index.ts). Nothing has launched or
        // fetched this route since; the page kept two WebSocket constructions,
        // so serving it only offered a way to re-arm that regression by hand,
        // and under `insecure_open_access` it served with no token at all.
        //
        // #642 proposed shipping the file so the route would stop 404ing in
        // the image and the npm tarball. That had the polarity backwards: a
        // 404 was the correct answer for an orphaned route, so the route is
        // gone instead of the gap being filled.

        // 5b. Static files (dashboard)
        if (self.staticDir) {
          let filePath: string;

          if (pathname === '/' || pathname === '/index.html') {
            filePath = path.resolve(self.staticDir, 'index.html');
          } else {
            // Serve JS/CSS/assets — resolve and validate within staticDir
            filePath = path.resolve(self.staticDir, '.' + pathname);
          }

          // Prevent path traversal outside staticDir
          if (!isWithin(filePath, path.resolve(self.staticDir))) {
            return new Response('Forbidden', { status: 403 });
          }

          const file = Bun.file(filePath);
          if (await file.exists()) {
            // The notch's page is known by the file served, not by how the
            // path was spelt (//notch.html, /notch.html/, /NOTCH.html on a
            // case-insensitive disk): any other spelling is sent to the one
            // that carries its policy.
            const notchPage = path.basename(filePath).toLowerCase() === NOTCH_PAGE_PATHNAME.slice(1);
            if (notchPage && pathname !== NOTCH_PAGE_PATHNAME) {
              return new Response(null, { status: 308, headers: { Location: NOTCH_PAGE_PATHNAME + url.search, 'Cache-Control': 'no-store' } });
            }
            if (filePath.endsWith('.html')) {
              // The HTML points at content-hashed JS/CSS bundles. Never let a
              // browser or reverse proxy retain an old shell after an update,
              // otherwise newly deployed controls (such as Stop) remain
              // invisible even though the new bundle exists on the server.
              const headers: Record<string, string> = {
                'Content-Type': 'text/html',
                'Cache-Control': 'no-store',
              };
              // The notch's page runs only its own bundle (security-headers.ts).
              if (notchPage) headers['Content-Security-Policy'] = NOTCH_PAGE_CSP;
              if (!self.insecureOpenAccess) {
                const html = await file.text();
                return new Response(injectTokenStrip(html), { headers });
              }
              return new Response(file, { headers });
            }
            return new Response(file);
          }
        }

        // 6. Public assets fallback (models, WASM, etc.)
        if (self.publicDir) {
          const publicPath = path.resolve(self.publicDir, '.' + pathname);
          // Prevent path traversal outside publicDir
          if (!isWithin(publicPath, path.resolve(self.publicDir))) {
            return new Response('Forbidden', { status: 403 });
          }
          const publicFile = Bun.file(publicPath);
          if (await publicFile.exists()) {
            // App logos carry a content hash in their name, so a browser may keep them.
            return new Response(publicFile, pathname.startsWith('/app-icons/')
              ? { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } } : undefined);
          }
        }

        // 7. Site builder catch-all — proxy unmatched paths to the active
        //    dev server using the __proj cookie set by the explicit proxy route.
        //    This handles absolute paths (/src/main.tsx, /node_modules/...) that
        //    frameworks emit and that don't match any JARVIS route.
        if (self.siteProxy && proxyAuthorized) {
          // WebSocket upgrade (e.g. Vite HMR)
          if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
            const targetUrl = self.siteProxy.getWebSocketTargetFromCookie(req, pathname, url.search);
            if (targetUrl) {
              const protocols = requestedSubprotocols(req);
              const success = server.upgrade(req, {
                // panel_session so a revoked device's dev-server bridge is hung up on
                // like any other panel socket; it passed the same auth block.
                data: { proxy_target: targetUrl, proxy_protocols: protocols, panel_session: panelSessionId ?? undefined },
                ...subprotocolHeaders(protocols),
              });
              if (success) return undefined;
            }
          }
          // HTTP
          const proxyResp = await self.siteProxy.proxyCatchAll(req, pathname + url.search);
          if (proxyResp) return proxyResp;
        }

        return new Response('Not Found', { status: 404 });
      },
    };

    this.server = Bun.serve<WsData>({
      ...listenOpts,
      idleTimeout: 30, // seconds - prevent timeout during heavy processing (OCR, PowerShell)
      // One body limit for every route. Bun refuses a declared length past it;
      // a chunked body is counted here, because Bun < 1.4 does not apply this
      // option to one (util/bounded-body.ts).
      maxRequestBodySize: self.nativeBodyLimitBytes ?? self.maxRequestBodyBytes,

      async fetch(rawReq, server) {
        const limited = limitUndeclaredBody(rawReq, self.maxRequestBodyBytes);
        const tooLarge = () => withSecurityHeaders(Response.json({ error: 'Request body too large' }, { status: 413, headers: { Connection: 'close' } }));
        let res: Response | undefined;
        try {
          res = await routing.fetch(limited.req, server, rawReq);
        } catch (err) {
          // A route that let the failed read throw still gets the 413.
          if (limited.exceeded()) return tooLarge();
          // A write the disk refused answers in plain words, not SQLite text.
          if (isStorageWriteError(err)) { noteStorageFailure(err); return Response.json(storageFailureBody(err), { status: 500 }); }
          throw err;
        }
        if (res) res = await plainStorageResponse(res);
        if (limited.exceeded()) {
          // The route's answer is dropped; a proxied one may still be streaming.
          res?.body?.cancel().catch(() => {});
          return tooLarge();
        }
        return res ? withSecurityHeaders(res) : res;
      },

      // Anything a route throws that it did not catch itself. Without this Bun
      // answers with its default 500, which carries none of the headers above
      // and, without NODE_ENV=production, is an HTML page quoting absolute
      // paths and the throwing source. The cause goes to the log only.
      error(err) {
        console.error('[WebSocketServer] Unhandled request error:', err);
        return withSecurityHeaders(Response.json({ error: 'Something went wrong on our side. Try again.' }, { status: 500 }));
      },

      websocket: {
        // Limit individual WS messages to 16 MB (defense against abusive HMR payloads)
        maxPayloadLength: 16 * 1024 * 1024,

        open(ws) {
          // Before any branch: every socket that carried a panel session is
          // tracked, including the HMR bridge below, which returns early. An
          // untracked socket is one no teardown can hang up on.
          if (ws.data?.panel_session) {
            self.sidecarManager?.panelSocketOpened(ws.data.panel_session, ws);
          }

          // HMR proxy WebSocket — bridge to dev server
          const proxyTarget = (ws.data as any)?.proxy_target as string | undefined;
          if (proxyTarget) {
            const protocols = (ws.data as any)?.proxy_protocols as string[] | undefined;
            // Only the protocol the client was answered with, so the dev
            // server cannot settle on a different one behind the bridge.
            const upstream = protocols?.length ? new WebSocket(proxyTarget, protocols[0]!) : new WebSocket(proxyTarget);
            (ws.data as any)._proxyUpstream = upstream;
            upstream.onmessage = (e) => {
              try {
                // Enforce size limit on upstream messages too
                const data = e.data;
                const size = typeof data === 'string' ? data.length : (data as ArrayBuffer).byteLength ?? 0;
                if (size > 16 * 1024 * 1024) return; // drop oversized frames
                ws.send(data);
              } catch { /* client gone */ }
            };
            upstream.onopen = () => {
              const pending = (ws.data as any)._proxyPending as Array<string | Buffer> | undefined;
              (ws.data as any)._proxyPending = undefined;
              for (const frame of pending ?? []) { try { upstream.send(frame); } catch { /* upstream gone */ } }
            };
            upstream.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
            upstream.onclose = () => { try { ws.close(); } catch { /* ignore */ } };
            return;
          }

          const sidecarId = (ws.data as any)?.sidecar_id as string | undefined;
          if (sidecarId && self.sidecarManager) {
            // Dedicated realtime audio channel — register it, don't treat it as
            // a second control connection.
            if ((ws.data as any)?.channel === 'audio') {
              self.sidecarManager.registerAudioChannel(sidecarId, ws);
              return;
            }
            self.sidecarManager.handleSidecarConnect(ws, sidecarId);
            return;
          }

          self.clients.add(ws);
          console.log('[WebSocketServer] Client connected. Total clients:', self.clients.size);
          self.handler?.onConnect(ws);
        },

        async message(ws, message) {
          // HMR proxy — forward to upstream dev server
          const proxyUpstream = (ws.data as any)?._proxyUpstream as WebSocket | undefined;
          if (proxyUpstream) {
            if (proxyUpstream.readyState === WebSocket.OPEN) {
              proxyUpstream.send(message);
            } else if (proxyUpstream.readyState === WebSocket.CONNECTING) {
              // The client may speak before the upstream handshake finishes;
              // hold a few frames for it rather than drop them silently.
              const pending = ((ws.data as any)._proxyPending ??= []) as Array<string | Buffer>;
              const held = ((ws.data as any)._proxyPendingBytes ?? 0)
                + (typeof message === 'string' ? Buffer.byteLength(message) : message.length);
              if (pending.length < PROXY_PENDING_MAX_FRAMES && held <= PROXY_PENDING_MAX_BYTES) {
                pending.push(message);
                (ws.data as any)._proxyPendingBytes = held;
              } else { try { ws.close(1013, 'dev server not ready'); } catch { /* ignore */ } }
            }
            return;
          }

          const sidecarId = (ws.data as any)?.sidecar_id as string | undefined;
          if (sidecarId && self.sidecarManager) {
            // Audio channel: nothing listens to it any more (the Pebble's
            // realtime voice is gone), so what arrives on it is dropped.
            if ((ws.data as any)?.channel === 'audio') return;
            self.sidecarManager.handleSidecarMessage(ws, message);
            return;
          }

          // Binary frame = audio data (mic audio from client)
          if (message instanceof Buffer) {
            if (self.handler?.onBinaryMessage) {
              try {
                await self.handler.onBinaryMessage(message, ws);
              } catch (error) {
                console.error('[WebSocketServer] Error processing binary message:', error);
              }
            }
            return;
          }

          // Text frame = JSON message (existing protocol)
          try {
            const msg: WSMessage = JSON.parse(message.toString());
            console.log('[WebSocketServer] Received:', msg.type, msg.id);

            if (self.handler) {
              const response = await self.handler.onMessage(msg, ws);
              if (response) {
                ws.send(JSON.stringify(response));
              }
            }
          } catch (error) {
            console.error('[WebSocketServer] Error processing message:', error);
            const errorMsg: WSMessage = {
              type: 'error',
              payload: {
                message: error instanceof Error ? error.message : 'Unknown error',
              },
              timestamp: Date.now(),
            };
            ws.send(JSON.stringify(errorMsg));
          }
        },

        pong(ws) {
          const sidecarId = (ws.data as any)?.sidecar_id as string | undefined;
          if (sidecarId && self.sidecarManager) {
            self.sidecarManager.handleSidecarPong(sidecarId);
          }
        },

        close(ws) {
          // Mirrors open(): before any early return. A panel's window going
          // away takes its sockets with it, on every platform and every spawn
          // path, and that is what marks the session collectable
          // (PANEL_SESSION_IDLE_MS).
          if (ws.data?.panel_session) {
            self.sidecarManager?.panelSocketClosed(ws.data.panel_session, ws);
          }

          // HMR proxy cleanup
          const proxyUpstream = (ws.data as any)?._proxyUpstream as WebSocket | undefined;
          if (proxyUpstream) {
            try { proxyUpstream.close(); } catch { /* ignore */ }
            return;
          }

          const sidecarId = (ws.data as any)?.sidecar_id as string | undefined;
          if (sidecarId && self.sidecarManager) {
            // Audio channel closing must NOT tear down the control connection —
            // just deregister the pipe.
            if ((ws.data as any)?.channel === 'audio') {
              self.sidecarManager.unregisterAudioChannel(sidecarId, ws);
              return;
            }
            self.sidecarManager.handleSidecarDisconnect(sidecarId, ws);
            return;
          }

          self.clients.delete(ws);
          console.log('[WebSocketServer] Client disconnected. Total clients:', self.clients.size);
          self.handler?.onDisconnect(ws);
        },
      },
    });

    if (restoreUmask !== null) process.umask(restoreUmask);
    if (this.unixPath) {
      // Caddy (same group) must be able to connect; the socket dir itself is
      // the per-tenant boundary. The umask above made the socket 0660 at
      // birth; verify rather than trust, and fail CLOSED if it is wrong.
      const fs = require('node:fs');
      const mode = fs.statSync(this.unixPath).mode & 0o777;
      if (mode !== 0o660) {
        try { fs.chmodSync(this.unixPath, 0o660); } catch { /* verified below */ }
        if ((fs.statSync(this.unixPath).mode & 0o777) !== 0o660) {
          this.stop();
          throw new Error(`[WebSocketServer] Socket ${this.unixPath} has mode ${mode.toString(8)}, expected 660 - refusing to serve`);
        }
      }
      // Guarantee the socket is gone on any graceful process exit, whatever
      // the shutdown ordering. Capture the path so the handler can't race a
      // later reassignment of this.unixPath.
      const socketPath = this.unixPath;
      this.exitCleanup = () => {
        try { require('node:fs').unlinkSync(socketPath); } catch { /* already gone */ }
      };
      process.once('exit', this.exitCleanup);
      console.log(`[WebSocketServer] Started on unix:${this.unixPath} (no TCP port bound)`);
    } else {
      console.log(`[WebSocketServer] Started on ws://localhost:${this.port}/ws`);
      console.log(`[WebSocketServer] Health endpoint: http://localhost:${this.port}/health`);
    }
    if (this.staticDir) {
      // Not a localhost URL in unix-socket mode: nothing is listening on
      // this.port there, and the log would advertise a dashboard that is not
      // reachable that way (#544, same class as the CLI's open step).
      console.log(this.unixPath
        ? `[WebSocketServer] Dashboard: served over unix:${this.unixPath}`
        : `[WebSocketServer] Dashboard: http://localhost:${this.port}/`);
    }
  }

  stop(): void {
    if (this.server) {
      this.server.stop();
      this.server = null;
      this.clients.clear();
      // Remove the socket file so ops probes don't see a dead-but-present
      // socket (the pre-bind unlink only covers the NEXT start).
      if (this.unixPath) {
        try { require('node:fs').unlinkSync(this.unixPath); } catch { /* absent */ }
      }
      // Drop the exit-time cleanup: an explicit stop already removed the
      // socket, and leaving it registered would let a restart-in-place on a
      // new path be unlinked by this old instance's handler at process exit.
      if (this.exitCleanup) {
        process.removeListener('exit', this.exitCleanup);
        this.exitCleanup = null;
      }
      console.log('[WebSocketServer] Stopped');
    }
  }

  broadcast(message: WSMessage): void {
    this.broadcastWithReceipt(message);
  }

  /**
   * Number of sockets accepting the frame, including queued backpressure. Not a
   * read receipt. `except` is left out: the caller sends it its own copy.
   */
  broadcastWithReceipt(message: WSMessage, except?: ServerWebSocket<unknown>): number {
    const payload = JSON.stringify(message);
    let sent = 0;

    for (const client of this.clients) {
      if (client === except) continue;
      try {
        if (client.send(payload) !== 0) sent++;
      } catch (error) {
        console.error('[WebSocketServer] Error broadcasting to client:', error);
      }
    }

    // Only log errors or when no clients received the message
    if (sent === 0 && this.clients.size > (except && this.clients.has(except) ? 1 : 0)) {
      console.warn(`[WebSocketServer] Broadcast failed: 0/${this.clients.size} clients received message`);
    }
    return sent;
  }

  send(client: ServerWebSocket<unknown>, message: WSMessage): void {
    try {
      client.send(JSON.stringify(message));
    } catch (error) {
      console.error('[WebSocketServer] Error sending to client:', error);
    }
  }

  /**
   * Unicast a JSON message to a specific client (e.g. tts_start/tts_end signals).
   * True when the socket accepted the frame (as broadcastWithReceipt counts it).
   */
  sendToClient(ws: ServerWebSocket<unknown>, message: WSMessage): boolean {
    try {
      return ws.send(JSON.stringify(message)) !== 0;
    } catch (error) {
      console.error('[WebSocketServer] Error unicasting to client:', error);
      return false;
    }
  }

  /**
   * Unicast binary data to a specific client (e.g. TTS audio chunks).
   */
  sendBinary(ws: ServerWebSocket<unknown>, data: Buffer): void {
    try {
      ws.sendBinary(data);
    } catch (error) {
      console.error('[WebSocketServer] Error sending binary to client:', error);
    }
  }

  isRunning(): boolean {
    return this.server !== null;
  }

  getPort(): number {
    return this.port;
  }

  getClientCount(): number {
    return this.clients.size;
  }

  getClients(): Set<ServerWebSocket<unknown>> {
    return this.clients;
  }

  /**
   * Whether this socket may answer a broadcast room action (one not addressed
   * to a dashboard): a native panel's room-action bridge does, a full
   * dashboard (the tray's window included) never does, so it does not count
   * as reached (#1157). A dashboard bundle older than the `client` tag counts,
   * as every socket did before.
   */
  socketAnswersBroadcastRoomActions(ws: unknown): boolean {
    return (ws as { data?: { client?: unknown } } | null)?.data?.client !== 'dashboard';
  }

  /**
   * Whether a dashboard socket may speak for this sidecar (#1026): its panel
   * session, re-resolved now so a revoked enrollment no longer counts, was
   * opened from that sidecar's token. Every /ws socket carries one, except
   * under `insecure_open_access`, where no socket has an identity and every
   * one already has the whole dashboard API: there, any socket may.
   *
   * Not a pure read: resolvePanelSession drops a session whose sidecar is no
   * longer enrolled, which hangs up that session's sockets. A caller probing
   * every client (ws-service's `.some(accepts)`) must iterate a copy.
   */
  socketSpeaksForSidecar(ws: unknown, sidecarId: string): boolean {
    if (this.insecureOpenAccess) return true;
    const sessionId = (ws as { data?: { panel_session?: unknown } } | null)?.data?.panel_session;
    if (typeof sessionId !== 'string' || !this.sidecarManager) return false;
    return this.sidecarManager.resolvePanelSession(sessionId)?.sid === sidecarId;
  }
}

/**
 * Inject the token-stripping script into an HTML page (right after <head>).
 */
export function injectTokenStrip(html: string): string {
  const headIdx = html.indexOf('<head>');
  if (headIdx !== -1) {
    return html.slice(0, headIdx + 6) + TOKEN_STRIP_SCRIPT + html.slice(headIdx + 6);
  }
  const htmlIdx = html.indexOf('<html');
  if (htmlIdx !== -1) {
    const closeTag = html.indexOf('>', htmlIdx);
    if (closeTag !== -1) {
      return html.slice(0, closeTag + 1) + TOKEN_STRIP_SCRIPT + html.slice(closeTag + 1);
    }
  }
  return TOKEN_STRIP_SCRIPT + html;
}

/**
 * Match a route pattern like '/api/vault/entities/:id/facts' against a pathname.
 * Returns params object if matched, null otherwise.
 */
function matchRoute(pattern: string, pathname: string): Record<string, string> | null {
  // Skip wildcard patterns
  if (pattern.includes('*')) return null;

  const patternParts = pattern.split('/');
  const pathParts = pathname.split('/');

  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};

  for (let i = 0; i < patternParts.length; i++) {
    if (patternParts[i]!.startsWith(':')) {
      params[patternParts[i]!.slice(1)] = pathParts[i]!;
    } else if (patternParts[i] !== pathParts[i]) {
      return null;
    }
  }

  return Object.keys(params).length > 0 ? params : null;
}
