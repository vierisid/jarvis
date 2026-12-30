/** One name for an app, however its source spells it: a setup action, a connection row or a workflow package. */
export function normalizeAppId(id: string): string {
  return id.replace(/^setup:/, "").replace(/^(native|piece|account|channel):/, "").replace(/^@(activepieces|jarvispieces)\/piece-/, "");
}
