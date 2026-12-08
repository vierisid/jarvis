/**
 * The pebble's short confirmation for a fast-path turn (#964): shown in the
 * bubble and mirrored to the dashboard, never spoken.
 *
 * One copy, used by every fast path in src/daemon/index.ts. A turn can be
 * cancelled at any await before or during the confirmation (the user presses
 * the summon key again, the mic is blocked, the sidecar goes away). Whoever
 * cancels it puts the pebble in its next state themselves (`idle`, `muted`),
 * so a cancelled confirmation must not touch the pebble at all:
 *
 * - cancelled before it starts: no bubble and no heartbeat.
 * - cancelled during the hold: the canceller's state stands, so no `idle`.
 *
 * NO IMPORTS: everything live is passed in, so this is testable without the
 * daemon.
 */

export type ConfirmationCtrl = { readonly cancelled: boolean };

export interface SpeakConfirmationDeps {
  setState: (sidecarId: string, state: string, text?: string) => Promise<void>;
  /** Mirror the text to the dashboard, and only there (#1026). Errors are swallowed. */
  heartbeat: (text: string) => void;
  /** Wait while the bubble is read. */
  hold: (ms: number) => Promise<void>;
  /** The text was shown for this turn (not cancelled first), so the turn can be remembered (#1157). */
  spoken?: (ctrl: ConfirmationCtrl, text: string) => void;
}

export type SpeakConfirmation = (
  sidecarId: string,
  text: string,
  ctrl: ConfirmationCtrl,
) => Promise<void>;

/** How long the bubble stays up for a confirmation of this length. */
export function confirmationHoldMs(text: string): number {
  return Math.max(800, text.length * 60);
}

export function makeSpeakConfirmation(deps: SpeakConfirmationDeps): SpeakConfirmation {
  return async (sidecarId, text, ctrl) => {
    // Checked before anything reaches the pebble: see the header.
    if (ctrl.cancelled) return;
    await deps.setState(sidecarId, 'speaking', text);
    deps.spoken?.(ctrl, text);
    if (!ctrl.cancelled) {
      try { deps.heartbeat(text); } catch { /* ignore */ }
    }
    if (ctrl.cancelled) return;
    await deps.hold(confirmationHoldMs(text));
    if (!ctrl.cancelled) await deps.setState(sidecarId, 'idle', '');
  };
}
