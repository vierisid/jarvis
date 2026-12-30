import { ConnectionsController } from "./controller";
import type { CatalogService, ConnectionItem, ConnectionsPort, WorkspaceData } from "./model";

export const CONNECTION_EXAMPLES = ["ready", "empty", "stale", "unavailable", "read-only", "long", "partial"] as const;
export type ConnectionExample = (typeof CONNECTION_EXAMPLES)[number];
export const CONNECTION_SCOPE = "d27-disposable-preview";
const catalog: CatalogService[] = [
  { id: "gmail", name: "Gmail", icon: "mail", description: "Connect your email account.", kind: "native_service", target: { kind: "google", flow: "oauth" } },
  { id: "calendar", name: "Google Calendar", icon: "calendar", description: "Bring your calendar into your workspace.", kind: "native_service", target: { kind: "google", flow: "oauth" } },
  { id: "notion", name: "Notion", icon: "document", description: "Connect the pages your team works with.", kind: "workflow_connection",
    target: { kind: "piece_credentials", pieceName: "notion", pieceVersion: "1.0.0", authType: "SECRET_TEXT" } },
  { id: "telegram", name: "Telegram", icon: "message", description: "Message Pillow from Telegram.", kind: "channel", target: { kind: "channel", channel: "telegram" } },
];
function item(id: string, name: string, kind: ConnectionItem["identity"]["kind"], account: string | null, authenticated: boolean | null, serviceId: string | null = null): ConnectionItem {
  return {
    identity: { sourceId: id, kind, accountId: kind === "device" ? id : account, availability: "ready", authenticated,
      permissions: { canInspect: true, canConnect: kind !== "device", canRevoke: true } },
    name, icon: catalog.find((s) => s.id === serviceId)?.icon ?? "monitor", accountLabel: account,
    detail: kind === "device" ? "Preview desktop" : null, setupServiceId: serviceId, device: kind === "device" ? { updateLabel: null } : null,
  };
}
/** Sample accounts, apart from the live reader. Nothing here can be set up. */
export function makeConnectionsFixture(example: ConnectionExample = "ready", delay = 0) {
  const laptop = item("preview-laptop", "Travel laptop", "device", null, null);
  laptop.identity.availability = "unavailable";
  const data: WorkspaceData = {
    connections: [
      item("preview-desktop", "Pillow desktop", "device", null, null),
      laptop,
      item("google", "Gmail", "native_service", "alex.morgan@northwind.example", true, "gmail"),
      item("google-calendar", "Google Calendar", "native_service", "alex.morgan@northwind.example", true, "calendar"),
      item("notion-project", "Notion", "workflow_connection", "Northwind workspace", false, "notion"),
    ],
    catalog: structuredClone(catalog),
    addComputer: "enrollment",
  };
  if (example === "empty") data.connections = [];
  if (example === "read-only") for (const row of data.connections) { row.identity.permissions.canConnect = false; row.identity.permissions.canRevoke = false; }
  if (example === "long") {
    data.connections[0]!.name = "Northwind desktop used for the international editorial and production planning workspace";
    data.connections[2]!.accountLabel = "alex.morgan.extended.account.name@international-production-northwind.example";
    data.catalog[0]!.description = "Connect the account you use for long-running production planning, international client correspondence and Northwind’s shared editorial work.";
  }
  if (example === "partial") data.unavailableSources = ["google", "accounts"];
  const port: ConnectionsPort = {
    source: "fixture",
    scopeId: CONNECTION_SCOPE,
    async read() {
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
      return example === "unavailable" ? { state: "unavailable" } : { state: example === "stale" ? "stale" : "ready", data: structuredClone(data) };
    },
  };
  return { controller: new ConnectionsController(port), port, data };
}
