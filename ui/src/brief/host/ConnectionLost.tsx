import React, { useEffect, useState } from 'react';
/** How long Pillow must stay unreachable before the page says so: a brief blip stays silent. */
export const CONNECTION_GRACE_MS = 4000;
/**
 * `down` is the live evidence that the dashboard cannot reach Pillow (socket
 * closed and a read failing). Returns true only once it has held for the whole
 * grace period, and false again the moment either signal recovers.
 */
export function useConnectionLost(down: boolean, graceMs = CONNECTION_GRACE_MS): boolean {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (!down) { setLost(false); return; }
    const timer = window.setTimeout(() => setLost(true), graceMs);
    return () => window.clearTimeout(timer);
  }, [down, graceMs]);
  return down && lost;
}
export function ConnectionLostBanner({ retry }: { retry(): void }) {
  return <aside className="brief-banner brief-connection-banner" role="status" aria-label="Connection to Pillow">
    <p><strong>Pillow is not reachable.</strong> Your work is safe; this page will reconnect on its own.</p>
    <button type="button" className="brief-act" onClick={retry}>Retry</button>
  </aside>;
}
