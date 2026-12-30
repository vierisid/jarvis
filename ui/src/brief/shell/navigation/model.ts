import type { BillingSnapshot } from "../../../v2/billing/useBilling";
import type { BriefReadState, BriefRoomId, BriefRoute, BriefViewPort } from "../../contracts";
import { isBriefCapabilityEnabled } from "../../../../../src/brief/capabilities";

export interface BriefAccount {
  name: string | null;
  plan: BriefReadState<string>;
}
export interface BriefNavigationData {
  workspaceName: string | null;
  account: BriefAccount;
  connection: "connected" | "reconnecting" | "offline" | "unknown";
  /** Do not infer hosting from a healthy socket. */
  hosting: "hosted" | "self" | "unknown";
  badges: Partial<Record<"workflows" | "opportunities" | "needs-you", number>>;
  /** Supplied by the room's real view, never a source ID used as a title. */
  objectTitle?: string;
}
export interface BriefNavigationBinding {
  capabilities: unknown;
  view: BriefViewPort<BriefNavigationData>;
}

export const UNKNOWN_NAVIGATION: BriefNavigationData = {
  workspaceName: null, account: { name: null, plan: { status: "unavailable", reason: "Plan unavailable" } },
  connection: "unknown", hosting: "unknown", badges: {},
};

/** F-25 must prove the legacy/update/emergency paths before live activation.
 * Explicit fixtures are allowed only in the isolated development preview. */
export function canMountNavigation(mode: "live" | "preview", binding?: BriefNavigationBinding): boolean {
  return !!binding && (mode === "preview" || (binding.view.source === "live"
    && isBriefCapabilityEnabled(binding.capabilities, "navigationCompatibility")));
}

export function navigationData(view: BriefViewPort<BriefNavigationData>): BriefNavigationData {
  const state = view.state;
  if (state.status === "ready") return state.data;
  if (state.status === "stale") return {
    ...state.data, connection: "unknown", badges: {},
    account: { ...state.data.account, plan: { status: "unavailable", reason: "Plan unavailable" } },
  };
  return UNKNOWN_NAVIGATION;
}

/** Pure adapter for the existing shared /api/billing reader. No second fetch,
 * hard-coded plan tier, customer email, or mock billing model enters the shell. */
export function planFromBilling(billing: BillingSnapshot): BriefReadState<string> {
  if (billing.state === "self") return { status: "ready", data: "Self-hosted" };
  if (billing.state === "unknown") return { status: "loading" };
  if (billing.stale || billing.state !== "ready" || !billing.summary) return { status: "unavailable", reason: "Plan unavailable" };
  const plans = billing.summary.plans;
  if (!Array.isArray(plans) || plans.some(p => !p || typeof p.name !== "string" || !p.name.trim())) {
    return { status: "unavailable", reason: "Plan unavailable" };
  }
  return { status: "ready", data: plans.length ? plans.map(p => p.name.trim()).join(" + ") : "No active plan" };
}

export function planLabel(plan: BriefReadState<string>): string {
  return plan.status === "ready" ? plan.data : plan.status === "loading" ? "Loading plan…" : "Plan unavailable";
}
export function initials(name: string | null): string {
  return name?.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(p => [...p][0]).join("").toLocaleUpperCase() || "?";
}
export function badgeLabel(value: number | undefined): string | null {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value > 99 ? "99+" : String(value) : null;
}
export function connectionLabel(data: BriefNavigationData): string {
  const subject = data.hosting === "hosted" ? "Hosted brain" : "Pillow";
  return data.connection === "connected" ? `${subject} connected` : data.connection === "reconnecting" ? `${subject} reconnecting`
    : data.connection === "offline" ? `${subject} offline` : "Connection status unavailable";
}

/** Short visible word for a state that is not healthy; colour is never the only signal. */
export function connectionWord(connection: BriefNavigationData["connection"]): string {
  return connection === "reconnecting" ? "Reconnecting" : connection === "offline" ? "Offline" : connection === "unknown" ? "Status unavailable" : "";
}

export type NavRoom = "today" | "workflows" | "opportunities" | "needs-you" | "goals" | "memory" | "connected-workspace" | "authority";
/** The landing route: the chat with Pillow, with everything that waits for the person inside it. */
export const AGENT_ROOM: NavRoom = "today";
/** A row of the menu: a page with its own icon, or Settings at the foot. */
export type MenuRoom = NavRoom | "settings";
export const PRIMARY_NAV: readonly NavRoom[] = ["workflows", "connected-workspace"];
/** Pillow's own chat, as the server names it. */
export const PILLOW = "pillow";
const BESIDE_CHAT: readonly BriefRoomId[] = ["workflow", "workflow-draft", "workflow-runs", "workflow-context"];
/** Whose chat a page shows: an open workflow has its own beside it, every other page belongs to Pillow's. */
export function chatOwner(route: BriefRoute): string {
  return BESIDE_CHAT.includes(route.room) && route.selection.flowId || PILLOW;
}
/** The menu of Settings. Two pages about one thing share an entry, and show as tabs above the page. */
export const SETTINGS_SECTIONS: readonly { label: string; pages: readonly BriefRoomId[]; behind?: readonly BriefRoomId[] }[] = [
  // `behind`: a page that belongs to the entry and is opened from it, without a tab. An old link to Profile opens General.
  { label: "General", pages: ["settings"], behind: ["profile"] }, { label: "AI model", pages: ["ai"] }, { label: "Authority", pages: ["authority"], behind: ["activity"] },
  { label: "Memory", pages: ["memory", "goals"] }, { label: "Billing", pages: ["billing"] },
];
/** Only a hosted plan has something to pay for, so elsewhere the page for it is not listed unless it is open. */
export function sectionPages(pages: readonly BriefRoomId[], hosting: BriefNavigationData["hosting"], open: BriefRoomId): readonly BriefRoomId[] {
  return pages.filter(page => page !== "billing" || hosting === "hosted" || open === "billing");
}
/** Pages that share one row of the menu, in tab order. The row opens the first. */
export const PAGE_GROUPS: Partial<Record<MenuRoom, readonly BriefRoomId[]>> = {
  settings: SETTINGS_SECTIONS.flatMap(section => [...section.pages, ...section.behind ?? []]),
};

export const NAV_LABELS: Record<MenuRoom, string> = {
  today: "Pillow", workflows: "Workflows", opportunities: "Opportunities", "needs-you": "Inbox",
  goals: "Goals", memory: "Memory", "connected-workspace": "Connections", authority: "Authority", settings: "Settings",
};
const PAGES_WITH_CHILDREN: readonly string[] = ["today", "workflows", "opportunities", "needs-you", "goals", "memory", "connected-workspace", "authority"];
export function parentRoom(room: BriefRoomId): NavRoom | null {
  // The full list is a page behind the chat: the chat itself shows one item at a time.
  if (room === "opportunities" || room === "needs-you") return "today";
  if (room === "workflow" || room.startsWith("workflow-") || room === "all-workflows") return "workflows";
  if (room === "completed-goals") return "goals";
  if (room === "memory-detail") return "memory";
  return PAGES_WITH_CHILDREN.includes(room) ? room as NavRoom : null;
}
/** The menu row a page belongs to, so the row stays marked on every page behind it. */
export function menuRoom(room: BriefRoomId): MenuRoom | null {
  const page = (parentRoom(room) ?? room) as BriefRoomId;
  for (const row of Object.keys(PAGE_GROUPS) as MenuRoom[]) if (PAGE_GROUPS[row]!.includes(page)) return row;
  return parentRoom(room);
}
/** The pages shown as tabs above this one, or null when it stands alone or is a detail page. */
export function pageTabs(room: BriefRoomId): readonly BriefRoomId[] | null {
  const pages = SETTINGS_SECTIONS.find(section => section.pages.includes(room))?.pages ?? null;
  return pages && pages.length > 1 ? pages : null;
}
/** A tab carries its page's own title, so the tab and the heading under it agree. */
export function tabLabel(room: BriefRoomId, title: string | undefined): string {
  return room === "settings" ? "General" : title?.trim() || room;
}
export function navigationRoute(room: BriefRoomId, current: BriefRoute): BriefRoute {
  // Clicking the selected destination is a no-op: never discard its selected object.
  return current.room === room ? current : { room, selection: {} };
}

/** The adapter only declares real parents as links. Workspace is orientation,
 * not the removed workspace selector. Object titles come from the room. */
export function breadcrumbs(route: BriefRoute, title: string, objectTitle?: string) {
  const parent = parentRoom(route.room);
  return {
    parent: parent && parent !== route.room ? { label: NAV_LABELS[parent], route: { room: parent, selection: {} } as BriefRoute } : null,
    current: objectTitle?.trim() || title,
  };
}
