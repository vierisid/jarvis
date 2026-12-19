import type { ConnectedWorkspaceResult, ConnectedWorkspaceSnapshot, ConnectionSetupAction } from "../../../../src/brief/connected-workspace-contracts";
import type { BriefConnection } from "../../../../src/brief/contracts";
import { readWorkspace, type ConnectionItem, type ConnectionsPort, type WorkspaceData } from "./model";

const sourceNames = ["devices", "google", "channels", "pieces", "accounts"] as const;
const icon = (kind: BriefConnection["kind"]): ConnectionItem["icon"] =>
  kind === "device" ? "monitor" : kind === "channel" ? "message" : "service";

/** What a service does when the catalog has no description of its own. */
export function serviceDescription({ target, label }: Pick<ConnectionSetupAction, "target" | "label">): string {
  switch (target.kind) {
    case "google": return "Pillow reads your mail and calendar.";
    case "channel": return `Message Pillow from ${label}.`;
    case "hosted_integration": return "Sign in with your account in your browser.";
    default: return "Use your account in workflows.";
  }
}

/** What the page shows, or null when the answer belongs to another workspace or cannot be trusted. */
export function projectF22(
  snapshot: ConnectedWorkspaceSnapshot,
  scopeId: string,
  details?: (identity: BriefConnection) => ConnectionItem["device"],
): WorkspaceData | null {
  if (
    snapshot?.contractVersion !== 1 ||
    snapshot.scopeId !== scopeId ||
    !Number.isFinite(snapshot.asOf) ||
    !Array.isArray(snapshot.rows) ||
    !Array.isArray(snapshot.setup) ||
    snapshot.rows.length > 5000 ||
    snapshot.setup.length > 2000 ||
    !sourceNames.every((s) => ["ready", "unavailable"].includes(snapshot.sources?.[s])) ||
    new Set(snapshot.rows.map((r) => r.sourceId)).size !== snapshot.rows.length ||
    snapshot.rows.some((r) => !r.serviceId || !r.status) ||
    snapshot.setup.some((a) => !a.verifies?.serviceId || !a.target?.kind)
  )
    return null;
  const device = snapshot.setup.find((a) => a.target.kind === "device")?.target;
  return readWorkspace({
    connections: snapshot.rows.map((r) => ({
      identity: r,
      observedStatus: r.status,
      name:
        r.kind === "workflow_connection"
          ? (snapshot.setup.find((a) => a.id === r.setupActionId)?.label ??
            snapshot.rows.find((p) => p.kind === "library_piece" && p.serviceId === r.serviceId)?.label ??
            r.serviceId)
          : r.label,
      icon: icon(r.kind),
      accountLabel: r.kind === "workflow_connection" ? r.label : null,
      detail: r.kind === "library_piece" ? "Installed, no account yet" : null,
      setupServiceId: r.setupActionId,
      device: r.kind === "device" ? (details?.(r) ?? { updateLabel: null }) : null,
    })),
    catalog: snapshot.setup
      .filter((a) => a.target.kind !== "device")
      .map((a) => ({
        id: a.id,
        ...(a.existingOnly === undefined ? {} : { existingOnly: a.existingOnly }),
        name: a.label,
        icon: icon(a.verifies.kind),
        kind: a.verifies.kind,
        target: a.target,
        description: serviceDescription(a),
      })),
    addComputer: device?.kind === "device" ? device.flow : null,
    unavailableSources: sourceNames.filter((s) => snapshot.sources[s] !== "ready"),
  });
}

export function createF22ConnectionsPort(
  scopeId: string,
  read: () => Promise<ConnectedWorkspaceResult>,
  details?: (identity: BriefConnection) => ConnectionItem["device"],
): ConnectionsPort {
  return {
    source: "live",
    scopeId,
    async read() {
      const result = await read();
      if (result.status !== "ready") return { state: result.status };
      const data = projectF22(result.data, scopeId, details);
      return data ? { state: "ready", data } : { state: "error" };
    },
  };
}
