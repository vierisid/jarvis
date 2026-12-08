/**
 * The pebble's native room panels: the command palette's room pick, which
 * opens a room panel on a sidecar's machine from a key someone else supplied
 * (the body of POST /api/palette/pick). The panel bookkeeping and the sidecar RPC
 * stay in index.ts and come in as deps, so this can be driven in tests.
 */

import { pebbleRoom } from './pebble-intents.ts';

export type PebblePanelEntry = { id: string; key: string; title: string };

export type PebbleRoomDeps = {
  dispatchRPC: (sidecarId: string, method: string, params: Record<string, unknown>) => Promise<unknown>;
  dashboardURL: (key: string) => string;
  boundsForRoom: (key: string, fallbackW: number, fallbackH: number) => { x: number; y: number; w: number; h: number };
  trackPanel: (sidecarId: string, entry: PebblePanelEntry) => void;
};

const panelId = (result: unknown): string =>
  (result && typeof result === 'object' && 'id' in (result as object))
    ? String((result as { id?: unknown }).id ?? '') : '';

/**
 * The sidecar no longer has that window: panels.go's ErrPanelUnknown ("panel
 * not found", from close/focus/set_window_state on an id it does not hold)
 * or errPanelWindowClosed ("window already closed", an id whose window is
 * gone). A panel.closed event that never arrived leaves such an id tracked;
 * a caller that sees this drops it rather than keep sending to it (#1157).
 */
export function isGonePanelError(err: unknown): boolean {
  return /panel not found|unknown panel|window already closed/i.test(String(err));
}

export type PalettePickDeps = PebbleRoomDeps & {
  /** The sidecar whose palette is open, else the first connected one. */
  pickSidecar: () => string | null;
  closePalette: (sidecarId: string) => Promise<void>;
};

/**
 * The palette's room pick. It reuses the same panel.spawn path that voice
 * "open workflows" uses, so the room shows up tracked exactly the same way.
 */
export function makePalettePick(deps: PalettePickDeps) {
  return async ({ kind, key }: { kind: string; key: unknown }): Promise<void> => {
    if (kind !== 'room') return; // object picks not yet wired in panel mode
    // The key is the POST body's, any JSON value; pebbleRoom only answers for
    // a string, and the typeof narrows it for the calls below.
    const meta = pebbleRoom(key);
    if (!meta || typeof key !== 'string') {
      console.warn(`[palette] pick: unknown room "${String(key)}"`);
      return;
    }
    const sidecarId = deps.pickSidecar();
    if (!sidecarId) return;
    // Close palette before spawning the room so the focus doesn't
    // bounce. Spawn returns an `id` we track for window-mgmt
    // commands.
    await deps.closePalette(sidecarId);
    try {
      const result = await deps.dispatchRPC(sidecarId, 'panel.spawn', {
        url: deps.dashboardURL(key),
        title: meta.title,
        bounds: deps.boundsForRoom(key, meta.w, meta.h),
        resizable: true,
        always_on_top: meta.alwaysOnTop ?? false,
        multi_instance: false,
      });
      const id = panelId(result);
      if (id) deps.trackPanel(sidecarId, { id, key, title: meta.title });
    } catch (err) {
      console.warn(`[palette] panel.spawn(${key}) from pick failed:`, err);
    }
  };
}
