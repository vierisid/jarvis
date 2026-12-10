/**
 * Baseline browser-hardening headers for every HTTP response the daemon sends.
 *
 * The dashboard is served to a logged-in browser whose session cookie is
 * SameSite=Lax, which is also sent to a page on another loopback port. Without
 * a framing policy that page could frame the dashboard and overlay its approve
 * buttons (clickjacking).
 *
 * The only first-party iframe is the site preview, which loads this same
 * origin. The desktop app and the Pebble window load the URL directly in a
 * native window, not in a frame. So `'self'` is every ancestor the product
 * needs.
 *
 * Deliberately no script-src / default-src policy here: that needs its own
 * pass over the bundle so it cannot break the UI. The notch's page has had
 * that pass and carries its own (notchPageCsp below).
 *
 * A header the route (or a proxied dev server) already set is left alone.
 */
/**
 * The notch's page (ui/notch.html, src/notch/routes.ts NOTCH_PAGE_PATH) gets
 * a full policy of its own (owner, 10 Dec 2026, R8-2): the window that holds
 * the native bridge runs only its own bundle. What the built page loads:
 * its script and stylesheet from this origin; the fonts and the CSS noise as
 * data: URLs inside that stylesheet; app icons and the installed card's mark
 * as data: PNGs; fetches to this origin only (the drop upload and the
 * sign-in HEAD). No WebSocket, worker, frame, media or other site. The
 * only inline script is the server's own token strip, allowed by its hash.
 * The desktop app's injected bridge (webview Init/Bind/Eval) is not page
 * script and is not governed by this.
 */
export const NOTCH_PAGE_PATHNAME = '/notch.html';

/** The CSP source for an inline script's exact text. */
export function cspScriptHash(source: string): string {
  return `'sha256-${new Bun.CryptoHasher('sha256').update(source).digest('base64')}'`;
}

export function notchPageCsp(inlineScriptHashes: readonly string[]): string {
  return [
    "default-src 'none'",
    `script-src 'self'${inlineScriptHashes.map((h) => ` ${h}`).join('')}`,
    "style-src 'self'",
    "font-src 'self' data:",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join('; ');
}

const FRAMING: ReadonlyArray<readonly [string, string]> = [
  ['Content-Security-Policy', "frame-ancestors 'self'"],
  ['X-Frame-Options', 'SAMEORIGIN'],
];

const BASELINE: ReadonlyArray<readonly [string, string]> = [
  ...FRAMING,
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'same-origin'],
];

/**
 * Responses relayed from a site dev server (sites/proxy.ts). They are the
 * user's own page, so they get the framing policy (they are on the dashboard
 * origin) but not the page-behaviour headers: a Referrer-Policy would change
 * what the previewed site sends to third parties (embeds such as YouTube
 * refuse a request with no Referer), and nosniff would refuse a script a
 * plain static server labels text/plain. The dev server's own values pass.
 */
const relayed = new WeakSet<Response>();

export function markRelayedResponse(res: Response): Response {
  relayed.add(res);
  return res;
}

export function withSecurityHeaders(res: Response): Response {
  if (res.status === 101) return res; // WebSocket upgrade, nothing to harden
  const wanted = relayed.has(res) ? FRAMING : BASELINE;
  const apply = (h: Headers) => {
    for (const [name, value] of wanted) if (!h.has(name)) h.set(name, value);
  };
  try {
    apply(res.headers);
    return res;
  } catch {
    // Immutable headers: rebuild around the body. A status the Response
    // constructor refuses (0 from Response.error()) is a network error the
    // browser never renders, so it goes out as it came.
    if (res.status < 200 || res.status > 599) return res;
    const headers = new Headers(res.headers);
    apply(headers);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
}
