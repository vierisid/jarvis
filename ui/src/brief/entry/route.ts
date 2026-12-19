import { BRIEF_ROOM_IDS, type BriefRoute, type BriefSelection, type ConnectionsSection } from "../contracts";

export type BriefEntryRoute = { kind: "legacy" } | { kind: "preview" } | { kind: "moved" } | { kind: "brief"; route: BriefRoute };
const IDS: ReadonlySet<string> = new Set(BRIEF_ROOM_IDS);
const SELECTION_KEYS = ["flowId", "versionId", "runId", "goalId", "factId", "approvalId", "workItemId", "opportunityId", "inputId", "section", "open"] as const;
const SECTIONS: ReadonlySet<string> = new Set<ConnectionsSection>(["apps", "phone", "ai", "computers"]);

export function resolveBriefEntry(href: string): BriefEntryRoute {
  const url = new URL(href, "http://localhost");
  // Keep the existing reset/resume owner. Never mount a second reset handler.
  if (url.searchParams.has("onboarding")) return { kind: "legacy" };
  const flag = url.searchParams.get("brief");
  if (flag === "preview" && url.hash === "#/_brief_preview") return { kind: "preview" };
  if (flag !== "1" || !url.hash.startsWith("#/brief/")) return { kind: "legacy" };
  const [room, query = ""] = url.hash.slice("#/brief/".length).split("?");
  if (!room || !IDS.has(room)) return { kind: "moved" };
  const params = new URLSearchParams(query);
  const selection: BriefSelection = {};
  for (const key of SELECTION_KEYS) {
    const value = params.get(key);
    if (!value) continue;
    if (key === "section") {
      if (SECTIONS.has(value)) selection.section = value as ConnectionsSection;
    } else {
      selection[key] = value;
    }
  }
  return { kind: "brief", route: { room: room as BriefRoute["room"], selection } };
}

export function briefHash(route: BriefRoute): string {
  const query = new URLSearchParams();
  for (const key of SELECTION_KEYS) {
    const value = route.selection[key];
    if (value) query.set(key, value);
  }
  const suffix = query.toString();
  return `#/brief/${route.room}${suffix ? `?${suffix}` : ""}`;
}

export function legacyHref(href: string, hash = "#/"): string {
  const url = new URL(href, "http://localhost");
  // Explicit opt-out also overrides an eventual default-on release.
  url.searchParams.set("brief", "0");
  url.hash = hash;
  return url.toString();
}
