import type { LibraryEntry } from "../../v2/rooms/workflows/useLibrary";
import {
  connectionKey,
  connectionStatus,
  type CatalogService,
  type ConnectionItem,
  type ServiceIcon,
} from "./model";

export const APP_CATEGORIES = [
  { id: "PRODUCTIVITY", label: "Productivity" },
  { id: "COMMUNICATION", label: "Communication" },
  { id: "CONTENT_AND_FILES", label: "Documents" },
  { id: "ARTIFICIAL_INTELLIGENCE", label: "AI" },
  { id: "DEVELOPER_TOOLS", label: "Developer tools" },
  { id: "SALES_AND_CRM", label: "Sales & CRM" },
  { id: "MARKETING", label: "Marketing" },
  { id: "BUSINESS_INTELLIGENCE", label: "Analytics" },
  { id: "CUSTOMER_SUPPORT", label: "Customer support" },
  { id: "FORMS_AND_SURVEYS", label: "Forms & surveys" },
  { id: "COMMERCE", label: "Commerce" },
  { id: "PAYMENT_PROCESSING", label: "Payments" },
  { id: "ACCOUNTING", label: "Accounting" },
  { id: "HUMAN_RESOURCES", label: "HR" },
  { id: "OTHER", label: "More apps" },
] as const;

export type AppCategoryId = (typeof APP_CATEGORIES)[number]["id"];

const CATEGORY_SET = new Set<string>(APP_CATEGORIES.map((c) => c.id));

const GENERIC_CATALOG_DESCRIPTIONS = new Set([
  "Configure credentials in the existing service form. Saved credentials still need authentication verification.",
  "Open Google settings to configure access or continue in your browser.",
  "Connect your account securely in your browser.",
  "Configure this service in its existing settings.",
]);

export function normalizeAppId(id: string): string {
  return id
    .replace(/^setup:piece:/, "")
    .replace(/^setup:account:/, "")
    .replace(/^setup:/, "")
    .replace(/^@activepieces\/piece-/, "")
    .replace(/^@jarvispieces\/piece-/, "");
}

function mapCategory(raw?: readonly string[]): AppCategoryId {
  if (!raw?.length) return "OTHER";
  for (const c of raw) {
    if (c === "UNIVERSAL_AI") return "ARTIFICIAL_INTELLIGENCE";
    if (CATEGORY_SET.has(c)) return c as AppCategoryId;
  }
  return "OTHER";
}

function inferCategoryFromService(service: CatalogService): AppCategoryId {
  const id = normalizeAppId(service.id);
  if (id === "google" || id === "gmail" || service.icon === "mail") return "COMMUNICATION";
  if (service.icon === "calendar" || service.icon === "document") return "PRODUCTIVITY";
  if (service.icon === "message") return "COMMUNICATION";
  return "PRODUCTIVITY";
}

export interface AppDirectoryItem {
  id: string;
  name: string;
  description: string;
  icon: ServiceIcon;
  iconUrl: string | null;
  category: AppCategoryId;
  tier: "verified" | "community" | "native";
  setupService: CatalogService | null;
  libraryEntry: LibraryEntry | null;
  connection: ConnectionItem | null;
  connectionState: ReturnType<typeof connectionStatus> | null;
  reconnectKey: string | null;
}

export function buildAppDirectory({
  catalog,
  connections,
  libraryEntries,
}: {
  catalog: readonly CatalogService[];
  connections: readonly ConnectionItem[];
  libraryEntries: readonly LibraryEntry[];
}): AppDirectoryItem[] {
  const byNormId = new Map<string, AppDirectoryItem>();

  const bestConnectionFor = (normId: string, setupId?: string) => {
    const matches = connections.filter((c) => {
      if (c.identity.kind === "device" || c.identity.kind === "channel") return false;
      if (setupId && c.setupServiceId === setupId) return true;
      return normalizeAppId(c.identity.sourceId.replace(/^(native|piece|account):/, "")) === normId;
    });
    return (
      matches.find((c) => c.identity.kind !== "library_piece") ??
      matches[0] ??
      null
    );
  };

  for (const entry of libraryEntries) {
    if (entry.withdrawn) continue;
    const normId = normalizeAppId(entry.id);
    const conn = bestConnectionFor(normId);
    const status = conn ? connectionStatus(conn, false) : null;
    byNormId.set(normId, {
      id: entry.id,
      name: entry.displayName,
      description: entry.description || entry.npmPackage,
      icon: "service",
      iconUrl: entry.iconUrl ?? null,
      category: mapCategory(entry.categories),
      tier: entry.tier,
      setupService: null,
      libraryEntry: entry,
      connection: conn,
      connectionState: status,
      reconnectKey:
        conn && conn.identity.kind !== "library_piece"
          ? connectionKey(conn.identity)
          : null,
    });
  }

  for (const service of catalog) {
    if (service.existingOnly || service.kind === "channel") continue;
    const normId = normalizeAppId(service.id);
    const existing = byNormId.get(normId);
    const conn = bestConnectionFor(normId, service.id);
    const status = conn ? connectionStatus(conn, false) : null;
    const cleanDescription =
      existing && GENERIC_CATALOG_DESCRIPTIONS.has(service.description)
        ? existing.description
        : service.description;

    if (existing) {
      existing.setupService = service;
      existing.icon = service.icon;
      if (cleanDescription) existing.description = cleanDescription;
      if (conn) {
        existing.connection = conn;
        existing.connectionState = status;
        existing.reconnectKey =
          conn.identity.kind !== "library_piece" ? connectionKey(conn.identity) : null;
      }
    } else {
      byNormId.set(normId, {
        id: service.id,
        name: service.name,
        description: cleanDescription,
        icon: service.icon,
        iconUrl: null,
        category: inferCategoryFromService(service),
        tier: "native",
        setupService: service,
        libraryEntry: null,
        connection: conn,
        connectionState: status,
        reconnectKey:
          conn && conn.identity.kind !== "library_piece"
            ? connectionKey(conn.identity)
            : null,
      });
    }
  }

  const items = [...byNormId.values()];
  items.sort((a, b) => {
    const rank = (item: AppDirectoryItem) =>
      item.tier === "native" ? 0 : item.tier === "verified" ? 1 : 2;
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    return a.name.localeCompare(b.name);
  });
  return items;
}

export function groupAppsByCategory(items: readonly AppDirectoryItem[]) {
  const buckets = new Map<AppCategoryId, AppDirectoryItem[]>();
  for (const c of APP_CATEGORIES) buckets.set(c.id, []);
  for (const item of items) {
    buckets.get(item.category)?.push(item);
  }
  return APP_CATEGORIES.map((cat) => ({
    ...cat,
    items: buckets.get(cat.id) ?? [],
  })).filter((cat) => cat.items.length > 0);
}

export function searchAppDirectory(
  items: readonly AppDirectoryItem[],
  query: string,
): AppDirectoryItem[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...items];
  const scored: { item: AppDirectoryItem; score: number }[] = [];
  for (const item of items) {
    const name = item.name.toLocaleLowerCase();
    const id = item.id.toLocaleLowerCase();
    const desc = item.description.toLocaleLowerCase();
    const pkg = item.libraryEntry?.npmPackage.toLocaleLowerCase() ?? "";
    let score = 0;
    if (name === q || id === q) score = 100;
    else if (name.startsWith(q) || id.startsWith(q)) score = 70;
    else if (name.includes(q) || id.includes(q)) score = 50;
    else if (desc.includes(q) || pkg.includes(q)) score = 25;
    if (score === 0) continue;
    if (item.setupService) score += 10;
    if (item.tier === "native" || item.tier === "verified") score += 5;
    scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.map((s) => s.item);
}
