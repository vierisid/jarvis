import type { BriefConnection } from "../../../../src/brief/contracts";
import type { ConnectionSetupTarget } from "../../../../src/brief/connected-workspace-contracts";
import { isHostedConnectionProvider } from "../../../../src/integrations/connection-providers";

export const ICONS = [
  "mail",
  "calendar",
  "document",
  "message",
  "monitor",
  "service",
] as const;
export type ServiceIcon = (typeof ICONS)[number];
export interface ConnectionItem {
  identity: BriefConnection;
  observedStatus?:
    | "connected"
    | "disconnected"
    | "configured"
    | "reconnect_required"
    | "installed"
    | "unavailable"
    | "unknown";
  name: string;
  icon: ServiceIcon;
  accountLabel: string | null;
  detail: string | null;
  setupServiceId: string | null;
  device: { updateLabel: string | null } | null;
}
export interface CatalogService {
  /** Retained for account repair, hidden from the new-app picker. */
  existingOnly?: boolean;
  id: string;
  name: string;
  icon: ServiceIcon;
  description: string;
  kind: "native_service" | "channel" | "workflow_connection";
  /** Which form sets this up. */
  target: ConnectionSetupTarget;
}
export interface WorkspaceData {
  connections: ConnectionItem[];
  catalog: CatalogService[];
  /** How another computer is added here: with a one-time command, or by signing in on it. Null where it cannot be. */
  addComputer: "enrollment" | "hosted_sign_in" | null;
  unavailableSources?: string[];
}
export type Failure = { state: "unavailable" | "unsupported" | "error" };
export type WorkspaceRead =
  { state: "ready" | "stale"; data: WorkspaceData } | Failure;
/** Reads the list. Each setup form saves its own details and then asks for the list again. */
export interface ConnectionsPort {
  source: "fixture" | "live";
  scopeId: string;
  read(signal: AbortSignal): Promise<WorkspaceRead>;
}
export const connectionKey = (identity: BriefConnection) =>
  JSON.stringify([identity.kind, identity.sourceId, identity.accountId]);
const record = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const label = (v: unknown, max = 320): v is string =>
  typeof v === "string" &&
  !!v.trim() &&
  v.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(v);
const nullable = (v: unknown) => v === null || label(v);
const kinds = [
  "device",
  "native_service",
  "channel",
  "workflow_connection",
  "library_piece",
];
/** Copies only the known fields of a form's target, or null when there is no form for it. */
function readTarget(value: unknown): ConnectionSetupTarget | null {
  if (!record(value)) return null;
  switch (value.kind) {
    case "google": return ["oauth", "manual_client", "hosted_browser"].includes(value.flow) ? { kind: "google", flow: value.flow } : null;
    case "hosted_integration": return isHostedConnectionProvider(value.provider) ? { kind: "hosted_integration", provider: value.provider } : null;
    case "channel": return value.channel === "telegram" || value.channel === "discord" ? { kind: "channel", channel: value.channel } : null;
    case "piece_credentials": return label(value.pieceName) && label(value.pieceVersion) && label(value.authType)
      ? { kind: "piece_credentials", pieceName: value.pieceName, pieceVersion: value.pieceVersion, authType: value.authType } : null;
    default: return null;
  }
}
export function readWorkspace(value: unknown): WorkspaceData | null {
  if (
    !record(value) ||
    !Array.isArray(value.connections) ||
    !Array.isArray(value.catalog) ||
    value.connections.length > 5000 ||
    value.catalog.length > 2000
  )
    return null;
  const connections: ConnectionItem[] = [],
    catalog: CatalogService[] = [],
    seen = new Set<string>();
  for (const row of value.connections) {
    const i = row?.identity,
      p = i?.permissions,
      d = row?.device;
    if (
      !record(i) ||
      !kinds.includes(i.kind) ||
      !label(i.sourceId) ||
      !nullable(i.accountId) ||
      !["ready", "unavailable", "unknown"].includes(i.availability) ||
      !(i.authenticated === null || typeof i.authenticated === "boolean") ||
      !record(p) ||
      ![p.canInspect, p.canConnect, p.canRevoke].every(
        (v) => typeof v === "boolean",
      ) ||
      (row.observedStatus !== undefined &&
        ![
          "connected",
          "disconnected",
          "configured",
          "reconnect_required",
          "installed",
          "unavailable",
          "unknown",
        ].includes(row.observedStatus)) ||
      !label(row.name) ||
      !ICONS.includes(row.icon) ||
      !nullable(row.accountLabel) ||
      !nullable(row.detail) ||
      !nullable(row.setupServiceId) ||
      !(
        d === null ||
        (i.kind === "device" &&
          record(d) &&
          nullable(d.updateLabel))
      )
    )
      return null;
    const identity: BriefConnection = {
      sourceId: i.sourceId,
      kind: i.kind,
      accountId: i.accountId,
      availability: i.availability,
      authenticated: i.authenticated,
      permissions: {
        canInspect: p.canInspect,
        canConnect: p.canConnect,
        canRevoke: p.canRevoke,
      },
    };
    const key = connectionKey(identity);
    if (seen.has(key)) return null;
    seen.add(key);
    // Deliberately copy only public fields. Extra provider fields never enter the view state.
    connections.push({
      identity,
      ...(row.observedStatus ? { observedStatus: row.observedStatus } : {}),
      name: row.name,
      icon: row.icon,
      accountLabel: row.accountLabel,
      detail: row.detail,
      setupServiceId: row.setupServiceId,
      device:
        d === null
          ? null
          : { updateLabel: d.updateLabel },
    });
  }
  seen.clear();
  for (const row of value.catalog) {
    if (
      !record(row) ||
      !label(row.id) ||
      (row.observedStatus !== undefined &&
        ![
          "connected",
          "disconnected",
          "configured",
          "reconnect_required",
          "installed",
          "unavailable",
          "unknown",
        ].includes(row.observedStatus)) ||
      !label(row.name) ||
      !label(row.description, 1000) ||
      !ICONS.includes(row.icon) ||
      !["native_service", "channel", "workflow_connection"].includes(
        row.kind,
      ) ||
      !readTarget(row.target) ||
      (row.existingOnly !== undefined && typeof row.existingOnly !== "boolean") ||
      seen.has(row.id)
    )
      return null;
    seen.add(row.id);
    catalog.push({
      id: row.id,
      name: row.name,
      icon: row.icon,
      description: row.description,
      kind: row.kind,
      target: readTarget(row.target)!,
      ...(row.existingOnly ? { existingOnly: true } : {}),
    });
  }
  if (
    value.unavailableSources !== undefined &&
    (!Array.isArray(value.unavailableSources) ||
      value.unavailableSources.length > 5 ||
      !value.unavailableSources.every(
        (s: unknown) =>
          typeof s === "string" &&
          ["devices", "google", "channels", "pieces", "accounts"].includes(s),
      ))
  )
    return null;
  return {
    connections,
    catalog,
    addComputer: ["enrollment", "hosted_sign_in"].includes(value.addComputer) ? value.addComputer : null,
    ...(value.unavailableSources
      ? { unavailableSources: [...value.unavailableSources] }
      : {}),
  };
}
/** An account whose key is stored but has not been used yet. */
export const SAVED_NOT_CHECKED = "Saved, not checked yet";
export function connectionStatus(
  item: ConnectionItem,
  stale = false,
): { text: string; tone: "good" | "quiet" | "warn" } {
  if (stale) return { text: "Status needs refresh", tone: "quiet" };
  const i = item.identity;
  if (i.kind === "device")
    return i.availability === "ready"
      ? { text: "Connected", tone: "good" }
      : {
          text: i.availability === "unavailable" ? "Offline" : "Status unknown",
          tone: "quiet",
        };
  if (i.kind === "library_piece")
    return {
      text:
        i.availability === "ready"
          ? "Not set up"
          : "Library unavailable",
      tone: "quiet",
    };
  if (item.observedStatus === "configured")
    return { text: SAVED_NOT_CHECKED, tone: "quiet" };
  if (item.observedStatus === "unavailable")
    return { text: "Unavailable", tone: "quiet" };
  if (item.observedStatus === "disconnected")
    return { text: "Not connected", tone: "quiet" };
  if (i.availability === "ready" && i.authenticated === true)
    return { text: "Connected", tone: "good" };
  if (i.authenticated === false)
    return { text: "Reconnect needed", tone: "warn" };
  return {
    text: i.availability === "unavailable" ? "Unavailable" : "Not verified",
    tone: "quiet",
  };
}
