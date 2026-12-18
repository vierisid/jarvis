import type { BriefRoomId } from '../contracts';

/** Pages that open inside the settings panel instead of taking over the window. */
export const PANEL_ROOMS = { authority: 'Authority', 'connected-workspace': 'Connections', profile: 'About you' } as const satisfies Partial<Record<BriefRoomId, string>>;
export type PanelRoom = keyof typeof PANEL_ROOMS;
