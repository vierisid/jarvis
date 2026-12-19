import type { BriefConnection } from "../../../../src/brief/contracts";
import type { SidecarInfo } from "../../v2/rooms/settings/useSettingsData";

/** Whether a computer in the list has an update, from the latest computer read; null means not read yet. */
export function deviceDetails(snapshot: () => readonly SidecarInfo[] | null) {
  return (identity: BriefConnection) => {
    const row = identity.kind === "device" ? snapshot()?.find(sc => `device:${sc.id}` === identity.sourceId && sc.id === identity.accountId) : undefined;
    return row ? { updateLabel: row.update_available ? `Update ${row.latest_version ?? "available"}` : null } : null;
  };
}
