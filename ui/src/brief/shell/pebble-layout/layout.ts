/** Dimensions describe the workspace below its header, not the browser/reading column. */
export const PEBBLE_SIZE = 44;
export const PEBBLE_SPLIT_MIN = 960;
export function pebbleGeometry(width: number, height: number) {
  const single = width < PEBBLE_SPLIT_MIN;
  const inset = width < 600 ? 18 : 26;
  const panelWidth = single ? Math.max(0, width - inset * 2) : Math.min(447, Math.max(360, width - 600));
  return { single, inset, panelWidth, panelHeight: Math.max(0, height - inset * 2),
    reservedWidth: single ? 0 : panelWidth + inset };
}
/** A chat that stands beside a page: a column when both fit, otherwise the lower half of the window. */
export const DOCK_BESIDE_MIN = 860;
export function dockGeometry(width: number, height: number) {
  const beside = width >= DOCK_BESIDE_MIN, panelWidth = beside ? Math.min(420, Math.max(340, Math.round(width * .33))) : width;
  return { single: false, inset: 0, panelWidth, panelHeight: beside ? height : Math.round(height * .5), reservedWidth: beside ? panelWidth : 0 };
}
